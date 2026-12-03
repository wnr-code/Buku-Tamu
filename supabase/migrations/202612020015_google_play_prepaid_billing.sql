-- Google Play prepaid checkout, server-side purchase verification, and authenticated RTDN.
-- Product IDs, base-plan IDs, prices, quotas, and durations remain the final catalog values
-- recorded in 202612020012_midtrans_guest_quota_checkout.sql.

alter table public.billing_products
  drop constraint billing_products_play_mapping_valid,
  add constraint billing_products_play_mapping_valid check (
    (google_play_product_id is null and google_play_base_plan_id is null)
    or (google_play_product_id is not null and google_play_base_plan_id is not null
      and google_play_product_id ~ '^[A-Za-z0-9._-]{1,100}$'
      and google_play_base_plan_id ~ '^[A-Za-z0-9._-]{1,100}$')
  );

alter table public.billing_orders
  add column google_play_product_id_snapshot text,
  add column google_play_base_plan_id_snapshot text,
  add column google_play_account_id text,
  add column google_play_purchase_token_hash text,
  add column google_play_expiry_time timestamptz;

alter table public.billing_orders
  add constraint billing_orders_google_play_snapshot_valid check (
    (provider = 'google_play'
      and google_play_product_id_snapshot is not null
      and google_play_base_plan_id_snapshot is not null
      and google_play_account_id is not null
      and google_play_product_id_snapshot ~ '^[A-Za-z0-9._-]{1,100}$'
      and google_play_base_plan_id_snapshot ~ '^[A-Za-z0-9._-]{1,100}$'
      and google_play_account_id ~ '^[0-9a-f]{32}$')
    or (provider <> 'google_play'
      and google_play_product_id_snapshot is null
      and google_play_base_plan_id_snapshot is null
      and google_play_account_id is null
      and google_play_purchase_token_hash is null
      and google_play_expiry_time is null)
  ) not valid,
  add constraint billing_orders_google_play_token_hash_valid check (
    google_play_purchase_token_hash is null or google_play_purchase_token_hash ~ '^[0-9a-f]{64}$'
  );
create unique index billing_orders_google_play_account_id_unique
  on public.billing_orders(google_play_account_id) where google_play_account_id is not null;
create unique index billing_orders_google_play_token_hash_unique
  on public.billing_orders(google_play_purchase_token_hash) where google_play_purchase_token_hash is not null;

create or replace function public.create_billing_order(p_provider text, p_product_code text, p_idempotency_key uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_product public.billing_products;
  v_order public.billing_orders;
  v_id uuid;
  v_enabled boolean;
  v_owns_event boolean;
  v_is_staff boolean;
begin
  if auth.uid() is null or not public.is_active_account() then raise exception 'NOT_AUTHORIZED'; end if;
  select exists(select 1 from public.events e where e.owner_id = auth.uid()) into v_owns_event;
  select exists(select 1 from public.event_staff s where s.user_id = auth.uid() and s.status = 'active') into v_is_staff;
  if public.is_platform_admin() or (v_is_staff and not v_owns_event) then raise exception 'NOT_TENANT_OWNER'; end if;
  if p_provider is null or p_provider not in ('midtrans', 'google_play') then raise exception 'PROVIDER_CHECKOUT_NOT_IMPLEMENTED'; end if;
  if p_idempotency_key is null or p_product_code is null then raise exception 'INVALID_ORDER'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_provider || ':' || p_idempotency_key::text, 612021));
  select s.enabled into v_enabled from public.payment_provider_settings s where s.provider = p_provider;
  if coalesce(v_enabled, false) is not true then raise exception 'PROVIDER_DISABLED'; end if;
  select * into v_product from public.billing_products p
  where p.product_code = p_product_code and p.active and p.purchasable;
  if not found then raise exception 'PRODUCT_UNAVAILABLE'; end if;
  if p_provider = 'google_play'
    and (v_product.google_play_product_id is null or v_product.google_play_base_plan_id is null) then
    raise exception 'PRODUCT_UNAVAILABLE';
  end if;
  select o.* into v_order from public.billing_orders o
  where o.owner_id = auth.uid() and o.provider = p_provider and o.idempotency_key = p_idempotency_key;
  if found then
    if v_order.product_code <> p_product_code then raise exception 'IDEMPOTENCY_KEY_REUSED'; end if;
    return jsonb_build_object('id', v_order.id, 'provider', v_order.provider, 'productCode', v_order.product_code,
      'productName', v_order.product_name_snapshot, 'amountIdr', v_order.amount_idr, 'currency', v_order.currency,
      'externalOrderId', v_order.external_order_id, 'status', v_order.status,
      'googlePlayProductId', v_order.google_play_product_id_snapshot,
      'googlePlayBasePlanId', v_order.google_play_base_plan_id_snapshot,
      'googlePlayAccountId', v_order.google_play_account_id);
  end if;
  v_id := gen_random_uuid();
  insert into public.billing_orders(
    id, owner_id, provider, product_code, product_name_snapshot, amount_idr, currency,
    guest_limit_snapshot, duration_months_snapshot, idempotency_key, external_order_id,
    google_play_product_id_snapshot, google_play_base_plan_id_snapshot, google_play_account_id
  ) values (
    v_id, auth.uid(), p_provider, v_product.product_code, v_product.display_name, v_product.price_idr,
    v_product.currency, v_product.guest_limit, v_product.duration_months, p_idempotency_key,
    'BT-' || replace(v_id::text, '-', ''),
    case when p_provider = 'google_play' then v_product.google_play_product_id else null end,
    case when p_provider = 'google_play' then v_product.google_play_base_plan_id else null end,
    case when p_provider = 'google_play' then replace(gen_random_uuid()::text, '-', '') else null end
  ) returning * into v_order;
  return jsonb_build_object('id', v_order.id, 'provider', v_order.provider, 'productCode', v_order.product_code,
    'productName', v_order.product_name_snapshot, 'amountIdr', v_order.amount_idr, 'currency', v_order.currency,
    'externalOrderId', v_order.external_order_id, 'status', v_order.status,
    'googlePlayProductId', v_order.google_play_product_id_snapshot,
    'googlePlayBasePlanId', v_order.google_play_base_plan_id_snapshot,
    'googlePlayAccountId', v_order.google_play_account_id);
end;
$$;

create or replace function public.get_billing_order_for_worker(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_order public.billing_orders;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NOT_AUTHORIZED'; end if;
  select * into v_order from public.billing_orders o where o.id = p_order_id;
  if not found then return null; end if;
  return jsonb_build_object('id', v_order.id, 'ownerId', v_order.owner_id, 'provider', v_order.provider,
    'productCode', v_order.product_code, 'productName', v_order.product_name_snapshot, 'amountIdr', v_order.amount_idr,
    'currency', v_order.currency, 'externalOrderId', v_order.external_order_id, 'status', v_order.status,
    'snapToken', v_order.snap_token, 'redirectUrl', v_order.snap_redirect_url,
    'guestLimit', v_order.guest_limit_snapshot, 'durationMonths', v_order.duration_months_snapshot,
    'paidAt', v_order.paid_at, 'licenseExpiresAt', v_order.license_expires_at,
    'providerTransactionId', v_order.provider_transaction_id, 'providerStatus', v_order.provider_status,
    'googlePlayProductId', v_order.google_play_product_id_snapshot,
    'googlePlayBasePlanId', v_order.google_play_base_plan_id_snapshot,
    'googlePlayAccountId', v_order.google_play_account_id,
    'createdAt', v_order.created_at,
    'googlePlayExpiryTime', v_order.google_play_expiry_time);
end;
$$;

create or replace function public.apply_google_play_status(
  p_order_id uuid,
  p_google_play_account_id text,
  p_purchase_token_hash text,
  p_product_id text,
  p_base_plan_id text,
  p_order_status text,
  p_provider_status text,
  p_expiry_time timestamptz,
  p_start_time timestamptz,
  p_transaction_id text,
  p_acknowledgement_state text,
  p_event_key text,
  p_source text
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_order public.billing_orders;
  v_entitlement public.guest_quota_licenses;
  v_inserted integer;
  v_existing_order uuid;
  v_expected_expiry timestamptz;
  v_status text;
  v_entitlement_granted boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NOT_AUTHORIZED'; end if;
  if p_order_id is null
    or p_google_play_account_id is null or p_google_play_account_id !~ '^[0-9a-f]{32}$'
    or p_purchase_token_hash is null or p_purchase_token_hash !~ '^[0-9a-f]{64}$'
    or p_product_id is null or p_product_id !~ '^[A-Za-z0-9._-]{1,100}$'
    or p_base_plan_id is null or p_base_plan_id !~ '^[A-Za-z0-9._-]{1,100}$'
    or p_order_status is null or p_order_status not in ('active', 'pending', 'failed', 'expired', 'revoked', 'review_required')
    or p_provider_status is null or p_provider_status !~ '^[A-Z_]{1,64}$'
    or (p_expiry_time is not null and not isfinite(p_expiry_time))
    or (p_start_time is not null and not isfinite(p_start_time))
    or (p_transaction_id is not null and p_transaction_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$')
    or p_acknowledgement_state is null or p_acknowledgement_state not in (
      'ACKNOWLEDGEMENT_STATE_UNSPECIFIED', 'ACKNOWLEDGEMENT_STATE_PENDING', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
    )
    or p_event_key is null or p_event_key !~ '^[0-9a-f]{64}$'
    or p_source is null or p_source not in ('play_verification', 'play_rtdn') then
    raise exception 'INVALID_GOOGLE_PLAY_STATUS';
  end if;
  if p_order_status = 'active'
    and (p_provider_status <> 'SUBSCRIPTION_STATE_ACTIVE' or p_expiry_time is null or p_start_time is null
      or p_expiry_time <= now() or p_start_time > now() + interval '5 minutes') then
    raise exception 'INVALID_GOOGLE_PLAY_ENTITLEMENT';
  end if;
  if p_order_status = 'revoked' and p_source <> 'play_rtdn' then raise exception 'INVALID_GOOGLE_PLAY_REVOCATION'; end if;

  select * into v_order from public.billing_orders o where o.id = p_order_id for update;
  if not found or v_order.provider <> 'google_play'
    or v_order.google_play_account_id <> p_google_play_account_id
    or v_order.google_play_product_id_snapshot <> p_product_id
    or v_order.google_play_base_plan_id_snapshot <> p_base_plan_id then
    raise exception 'GOOGLE_PLAY_ORDER_MISMATCH';
  end if;
  select o.id into v_existing_order from public.billing_orders o
    where o.provider = 'google_play' and o.google_play_purchase_token_hash = p_purchase_token_hash and o.id <> v_order.id;
  if found then raise exception 'GOOGLE_PLAY_TOKEN_REUSED'; end if;
  if p_order_status = 'active' then
    if p_start_time < v_order.created_at - interval '5 minutes' or p_start_time > now() + interval '5 minutes' then
      raise exception 'GOOGLE_PLAY_PURCHASE_TIME_MISMATCH';
    end if;
    v_expected_expiry := ((p_start_time at time zone 'UTC')
      + make_interval(months => v_order.duration_months_snapshot)) at time zone 'UTC';
    if abs(extract(epoch from (p_expiry_time - v_expected_expiry))) > 259200 then
      raise exception 'GOOGLE_PLAY_EXPIRY_MISMATCH';
    end if;
  end if;

  insert into public.billing_provider_events(provider, event_key, order_id, provider_transaction_id, provider_status, source)
  values ('google_play', p_event_key, v_order.id, p_transaction_id, p_provider_status, p_source)
  on conflict(provider, event_key) do nothing;
  get diagnostics v_inserted = row_count;

  update public.billing_orders set google_play_purchase_token_hash = p_purchase_token_hash,
    google_play_expiry_time = coalesce(p_expiry_time, google_play_expiry_time), updated_at = now()
  where id = v_order.id;

  if v_order.status in ('refunded', 'revoked') then
    v_status := v_order.status;
  elsif p_order_status = 'revoked' then
    update public.guest_quota_licenses set status = 'revoked', updated_at = now()
      where order_id = v_order.id and status = 'active';
    v_status := 'revoked';
    update public.billing_orders set status = v_status, provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id),
      provider_status = p_provider_status, updated_at = now() where id = v_order.id;
  elsif p_order_status = 'active' then
    insert into public.guest_quota_licenses(owner_id, order_id, product_code, guest_limit, starts_at, expires_at, status)
    values (v_order.owner_id, v_order.id, v_order.product_code, v_order.guest_limit_snapshot, p_start_time, p_expiry_time, 'active')
    on conflict(order_id) do update set
      expires_at = greatest(public.guest_quota_licenses.expires_at, excluded.expires_at),
      updated_at = now()
    where public.guest_quota_licenses.status = 'active';
    select * into v_entitlement from public.guest_quota_licenses l where l.order_id = v_order.id;
    v_status := case when v_entitlement.status = 'active' then 'paid' else 'revoked' end;
    update public.billing_orders set status = v_status, paid_at = coalesce(paid_at, v_entitlement.starts_at),
      license_expires_at = v_entitlement.expires_at, google_play_expiry_time = p_expiry_time,
      provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id),
      provider_status = p_provider_status, updated_at = now()
    where id = v_order.id;
  elsif v_order.status = 'paid' and p_order_status in ('pending', 'failed', 'review_required') then
    v_status := 'paid';
    update public.billing_orders set provider_status = p_provider_status,
      provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id), updated_at = now()
    where id = v_order.id;
  elsif p_order_status = 'pending' then
    v_status := 'pending';
    update public.billing_orders set status = v_status, provider_status = p_provider_status,
      provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id), updated_at = now()
    where id = v_order.id;
  elsif p_order_status in ('failed', 'expired') then
    v_status := p_order_status;
    update public.billing_orders set status = v_status, provider_status = p_provider_status,
      provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id), updated_at = now()
    where id = v_order.id;
  else
    v_status := 'review_required';
    update public.billing_orders set status = v_status, provider_status = p_provider_status,
      provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id), updated_at = now()
    where id = v_order.id;
  end if;

  select * into v_order from public.billing_orders o where o.id = p_order_id;
  select exists(select 1 from public.guest_quota_licenses l where l.order_id = v_order.id and l.status = 'active' and l.expires_at > now())
    into v_entitlement_granted;
  return jsonb_build_object('orderId', v_order.id, 'status', v_order.status,
    'entitlementGranted', v_entitlement_granted, 'licenseExpiresAt', v_order.license_expires_at,
    'duplicate', v_inserted = 0);
end;
$$;

create or replace function public.flag_google_play_order_review(
  p_order_id uuid, p_provider_status text, p_event_key text, p_source text
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_order public.billing_orders;
  v_inserted integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NOT_AUTHORIZED'; end if;
  if p_order_id is null
    or p_provider_status is null or p_provider_status not in (
      'ACCOUNT_MISMATCH', 'PRODUCT_MISMATCH', 'BASE_PLAN_MISMATCH', 'OFFER_NOT_SUPPORTED', 'NOT_PREPAID',
      'PURCHASE_TIME_MISMATCH', 'EXPIRY_MISMATCH', 'PURCHASE_STATE_UNSUPPORTED', 'RTDN_PRODUCT_MISMATCH'
    )
    or p_event_key is null or p_event_key !~ '^[0-9a-f]{64}$'
    or p_source is null or p_source not in ('play_verification', 'play_rtdn') then
    raise exception 'INVALID_GOOGLE_PLAY_REVIEW';
  end if;
  select * into v_order from public.billing_orders o where o.id = p_order_id for update;
  if not found or v_order.provider <> 'google_play' then raise exception 'ORDER_NOT_FOUND'; end if;
  insert into public.billing_provider_events(provider, event_key, order_id, provider_transaction_id, provider_status, source)
  values ('google_play', p_event_key, v_order.id, null, p_provider_status, p_source)
  on conflict(provider, event_key) do nothing;
  get diagnostics v_inserted = row_count;
  if v_order.status not in ('refunded', 'revoked') then
    update public.billing_orders set status = 'review_required', provider_status = p_provider_status, updated_at = now()
      where id = v_order.id returning * into v_order;
  end if;
  return jsonb_build_object('orderId', v_order.id, 'status', v_order.status, 'duplicate', v_inserted = 0);
end;
$$;

-- Browser JWTs may disable Google Play, but can never bypass the Worker's server-readiness gate to enable it.
create or replace function public.set_payment_provider_setting(p_provider text, p_enabled boolean, p_public_config jsonb default '{}'::jsonb)
returns public.payment_provider_settings language plpgsql volatile security definer set search_path = '' as $$
declare v_row public.payment_provider_settings;
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_provider is null or p_provider not in ('trakteer', 'xendit', 'midtrans', 'google_play') then raise exception 'INVALID_PROVIDER'; end if;
  if p_public_config is null or jsonb_typeof(p_public_config) <> 'object' or length(p_public_config::text) > 8000 then raise exception 'INVALID_PROVIDER_CONFIG'; end if;
  if exists(select 1 from jsonb_object_keys(p_public_config) as config(key) where config.key not in ('profileUrl', 'note')) then raise exception 'INVALID_OR_SECRET_CONFIG_KEY'; end if;
  if exists(select 1 from jsonb_each(p_public_config) as config(key, value) where jsonb_typeof(config.value) <> 'string' or length(config.value #>> '{}') > 1000) then raise exception 'INVALID_PROVIDER_CONFIG_VALUE'; end if;
  if p_enabled and p_provider = 'midtrans' then raise exception 'MIDTRANS_REQUIRES_WORKER_READINESS'; end if;
  if p_enabled and p_provider = 'google_play' then raise exception 'GOOGLE_PLAY_REQUIRES_WORKER_READINESS'; end if;
  if p_enabled and p_provider <> 'trakteer' then raise exception 'PROVIDER_CHECKOUT_NOT_IMPLEMENTED'; end if;
  insert into public.payment_provider_settings(provider, enabled, public_config, updated_by, updated_at)
  values (p_provider, coalesce(p_enabled, false), p_public_config, auth.uid(), now())
  on conflict(provider) do update set enabled = excluded.enabled, public_config = excluded.public_config,
    updated_by = excluded.updated_by, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.set_google_play_provider_setting_by_worker(
  p_updated_by uuid, p_enabled boolean, p_public_config jsonb default '{}'::jsonb
) returns public.payment_provider_settings
language plpgsql volatile security definer set search_path = '' as $$
declare v_row public.payment_provider_settings;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'WORKER_ROLE_REQUIRED'; end if;
  if p_updated_by is null or not exists (
    select 1 from public.profiles p where p.id = p_updated_by
      and p.account_status = 'active' and p.is_platform_admin
  ) then raise exception 'NOT_AUTHORIZED'; end if;
  if p_public_config is null or jsonb_typeof(p_public_config) <> 'object' or length(p_public_config::text) > 8000 then raise exception 'INVALID_PROVIDER_CONFIG'; end if;
  if exists(select 1 from jsonb_object_keys(p_public_config) as config(key) where config.key not in ('profileUrl', 'note')) then raise exception 'INVALID_OR_SECRET_CONFIG_KEY'; end if;
  if exists(select 1 from jsonb_each(p_public_config) as config(key, value) where jsonb_typeof(config.value) <> 'string' or length(config.value #>> '{}') > 1000) then raise exception 'INVALID_PROVIDER_CONFIG_VALUE'; end if;
  insert into public.payment_provider_settings(provider, enabled, public_config, updated_by, updated_at)
  values ('google_play', coalesce(p_enabled, false), p_public_config, p_updated_by, now())
  on conflict(provider) do update set enabled = excluded.enabled, public_config = excluded.public_config,
    updated_by = excluded.updated_by, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.apply_google_play_status(uuid, text, text, text, text, text, text, timestamptz, timestamptz, text, text, text, text) from public, anon, authenticated;
revoke all on function public.flag_google_play_order_review(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.set_google_play_provider_setting_by_worker(uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.apply_google_play_status(uuid, text, text, text, text, text, text, timestamptz, timestamptz, text, text, text, text) to service_role;
grant execute on function public.flag_google_play_order_review(uuid, text, text, text) to service_role;
grant execute on function public.set_google_play_provider_setting_by_worker(uuid, boolean, jsonb) to service_role;

-- The raw purchase token and service-account JSON never enter Supabase; only a SHA-256 token digest is retained.
