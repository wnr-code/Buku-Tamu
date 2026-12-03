-- Remove obsolete notification-source values from the live billing ledger without rewriting deployed migrations.
-- Every Google Play state is applied only after Developer API verification.

update public.billing_provider_events
set source = 'play_verification'
where provider = 'google_play' and source <> 'play_verification';

alter table public.billing_provider_events
  drop constraint if exists billing_provider_events_source_check,
  add constraint billing_provider_events_source_check
    check (source in ('notification', 'status_reconciliation', 'play_verification'));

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
    or p_source is null or p_source <> 'play_verification' then
    raise exception 'INVALID_GOOGLE_PLAY_STATUS';
  end if;
  if p_order_status = 'active'
    and (p_provider_status <> 'SUBSCRIPTION_STATE_ACTIVE' or p_expiry_time is null or p_start_time is null
      or p_expiry_time <= now() or p_start_time > now() + interval '5 minutes') then
    raise exception 'INVALID_GOOGLE_PLAY_ENTITLEMENT';
  end if;
  if p_order_status = 'expired'
    and (p_provider_status not in ('SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_EXPIRED')
      or p_expiry_time is null or p_expiry_time > now()) then
    raise exception 'INVALID_GOOGLE_PLAY_EXPIRY';
  end if;
  if p_order_status = 'revoked' and not (
    (p_source = 'play_verification' and p_provider_status = 'SUBSCRIPTION_STATE_EXPIRED'
      and p_expiry_time is not null and p_expiry_time > now())
  ) then
    raise exception 'INVALID_GOOGLE_PLAY_REVOCATION';
  end if;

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
    update public.guest_quota_licenses set status = v_order.status, updated_at = now()
      where order_id = v_order.id and status = 'active';
    v_status := v_order.status;
  elsif p_order_status = 'revoked' then
    update public.guest_quota_licenses set status = 'revoked', updated_at = now()
      where order_id = v_order.id and status = 'active';
    v_status := 'revoked';
    update public.billing_orders set status = v_status, provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id),
      provider_status = p_provider_status, updated_at = now() where id = v_order.id;
  elsif v_order.status = 'expired' then
    -- Expiry is terminal for this purchase token; repair even legacy active licenses before returning.
    update public.guest_quota_licenses set status = 'expired', updated_at = now()
      where order_id = v_order.id and status = 'active';
    v_status := 'expired';
    update public.billing_orders set provider_status = p_provider_status,
      provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id), updated_at = now()
    where id = v_order.id;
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
  elsif p_order_status = 'expired' then
    update public.guest_quota_licenses set status = 'expired', updated_at = now()
      where order_id = v_order.id and status = 'active';
    v_status := 'expired';
    update public.billing_orders set status = v_status, provider_status = p_provider_status,
      provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id), updated_at = now()
    where id = v_order.id;
  elsif p_order_status = 'pending' then
    v_status := 'pending';
    update public.billing_orders set status = v_status, provider_status = p_provider_status,
      provider_transaction_id = coalesce(p_transaction_id, provider_transaction_id), updated_at = now()
    where id = v_order.id;
  elsif p_order_status = 'failed' then
    v_status := 'failed';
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

revoke all on function public.apply_google_play_status(uuid, text, text, text, text, text, text, timestamptz, timestamptz, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.apply_google_play_status(uuid, text, text, text, text, text, text, timestamptz, timestamptz, text, text, text, text)
  to service_role;

comment on function public.apply_google_play_status(uuid, text, text, text, text, text, text, timestamptz, timestamptz, text, text, text, text)
  is 'Applies only a server-verified Google Play Developer API state. Early-expired purchases can be revoked during re-verification; terminal states cannot restore entitlement.';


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
      'PURCHASE_TIME_MISMATCH', 'EXPIRY_MISMATCH', 'PURCHASE_STATE_UNSUPPORTED'
    )
    or p_event_key is null or p_event_key !~ '^[0-9a-f]{64}$'
    or p_source is null or p_source <> 'play_verification' then
    raise exception 'INVALID_GOOGLE_PLAY_REVIEW';
  end if;
  select * into v_order from public.billing_orders o where o.id = p_order_id for update;
  if not found or v_order.provider <> 'google_play' then raise exception 'ORDER_NOT_FOUND'; end if;
  insert into public.billing_provider_events(provider, event_key, order_id, provider_transaction_id, provider_status, source)
  values ('google_play', p_event_key, v_order.id, null, p_provider_status, p_source)
  on conflict(provider, event_key) do nothing;
  get diagnostics v_inserted = row_count;
  if v_order.status not in ('refunded', 'revoked', 'expired') then
    update public.billing_orders set status = 'review_required', provider_status = p_provider_status, updated_at = now()
      where id = v_order.id returning * into v_order;
  end if;
  return jsonb_build_object('orderId', v_order.id, 'status', v_order.status, 'duplicate', v_inserted = 0);
end;
$$;

revoke all on function public.flag_google_play_order_review(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.flag_google_play_order_review(uuid, text, text, text) to service_role;
