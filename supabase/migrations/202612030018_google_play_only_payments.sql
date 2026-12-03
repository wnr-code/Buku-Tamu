-- Retire alternative payment integrations without deleting historical orders,
-- provider events, webhook receipts, licenses, or modifying the approved catalog.

-- Keep exactly one operational setting. Google Play starts disabled as requested;
-- historical event/financial rows remain in their original tables unchanged.
insert into public.payment_provider_settings(provider, enabled, public_config)
values ('google_play', false, '{}'::jsonb)
on conflict (provider) do update set enabled = false, updated_at = now();
delete from public.payment_provider_settings where provider <> 'google_play';

alter table public.payment_provider_settings
  drop constraint if exists payment_provider_settings_provider_check,
  add constraint payment_provider_settings_google_play_only
    check (provider = 'google_play');

-- Existing legacy orders/events remain queryable, but new rows and provider changes
-- are restricted to Google Play. Existing legacy order updates (e.g. owner deletion)
-- remain possible because these triggers only watch INSERT or provider changes.
create or replace function public.require_google_play_payment_provider()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.provider is distinct from 'google_play' then
    raise exception 'PAYMENT_PROVIDER_RETIRED';
  end if;
  return new;
end;
$$;

revoke all on function public.require_google_play_payment_provider() from public, anon, authenticated, service_role;
create trigger billing_orders_google_play_only_insert
  before insert on public.billing_orders
  for each row execute function public.require_google_play_payment_provider();
create trigger billing_orders_google_play_only_provider_update
  before update of provider on public.billing_orders
  for each row execute function public.require_google_play_payment_provider();
create trigger billing_provider_events_google_play_only_insert
  before insert on public.billing_provider_events
  for each row execute function public.require_google_play_payment_provider();
create trigger billing_provider_events_google_play_only_provider_update
  before update of provider on public.billing_provider_events
  for each row execute function public.require_google_play_payment_provider();

-- Trakteer receipt history is retained, while new webhook receipts are no longer accepted.
create or replace function public.reject_retired_payment_webhook_event()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'PAYMENT_PROVIDER_RETIRED';
end;
$$;

revoke all on function public.reject_retired_payment_webhook_event() from public, anon, authenticated, service_role;
create trigger payment_webhook_events_retired_insert
  before insert on public.payment_webhook_events
  for each row execute function public.reject_retired_payment_webhook_event();
create trigger payment_webhook_events_retired_provider_update
  before update of provider on public.payment_webhook_events
  for each row execute function public.reject_retired_payment_webhook_event();

-- Only Google Play orders can be created through the authenticated order RPC.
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
  if p_provider is distinct from 'google_play' then raise exception 'PROVIDER_CHECKOUT_NOT_IMPLEMENTED'; end if;
  if p_idempotency_key is null or p_product_code is null then raise exception 'INVALID_ORDER'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_provider || ':' || p_idempotency_key::text, 612021));
  select s.enabled into v_enabled from public.payment_provider_settings s where s.provider = 'google_play';
  if coalesce(v_enabled, false) is not true then raise exception 'PROVIDER_DISABLED'; end if;
  select * into v_product from public.billing_products p
  where p.product_code = p_product_code and p.active and p.purchasable;
  if not found then raise exception 'PRODUCT_UNAVAILABLE'; end if;
  if v_product.google_play_product_id is null or v_product.google_play_base_plan_id is null then
    raise exception 'PRODUCT_UNAVAILABLE';
  end if;
  select o.* into v_order from public.billing_orders o
  where o.owner_id = auth.uid() and o.provider = 'google_play' and o.idempotency_key = p_idempotency_key;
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
    v_id, auth.uid(), 'google_play', v_product.product_code, v_product.display_name, v_product.price_idr,
    v_product.currency, v_product.guest_limit, v_product.duration_months, p_idempotency_key,
    'BT-' || replace(v_id::text, '-', ''), v_product.google_play_product_id,
    v_product.google_play_base_plan_id, replace(gen_random_uuid()::text, '-', '')
  ) returning * into v_order;
  return jsonb_build_object('id', v_order.id, 'provider', v_order.provider, 'productCode', v_order.product_code,
    'productName', v_order.product_name_snapshot, 'amountIdr', v_order.amount_idr, 'currency', v_order.currency,
    'externalOrderId', v_order.external_order_id, 'status', v_order.status,
    'googlePlayProductId', v_order.google_play_product_id_snapshot,
    'googlePlayBasePlanId', v_order.google_play_base_plan_id_snapshot,
    'googlePlayAccountId', v_order.google_play_account_id);
end;
$$;

-- User-facing status routes expose only Google Play orders. Legacy ledger rows stay
-- queryable to admins but cannot reappear as customer checkout/status options.
create or replace function public.get_my_billing_order(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_order public.billing_orders;
begin
  if auth.uid() is null or not public.is_active_account() then raise exception 'NOT_AUTHORIZED'; end if;
  select * into v_order from public.billing_orders o
    where o.id = p_order_id and o.owner_id = auth.uid() and o.provider = 'google_play';
  if not found then return null; end if;
  return jsonb_build_object('id', v_order.id, 'provider', 'google_play', 'productCode', v_order.product_code,
    'productName', v_order.product_name_snapshot, 'amountIdr', v_order.amount_idr, 'currency', v_order.currency,
    'status', v_order.status, 'createdAt', v_order.created_at, 'paidAt', v_order.paid_at,
    'licenseExpiresAt', v_order.license_expires_at, 'providerStatus', v_order.provider_status);
end;
$$;

-- The Worker no longer needs to load provider-specific checkout tokens or redirect URLs.
create or replace function public.get_billing_order_for_worker(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_order public.billing_orders;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NOT_AUTHORIZED'; end if;
  select * into v_order from public.billing_orders o where o.id = p_order_id and o.provider = 'google_play';
  if not found then return null; end if;
  return jsonb_build_object('id', v_order.id, 'ownerId', v_order.owner_id, 'provider', 'google_play',
    'productCode', v_order.product_code, 'productName', v_order.product_name_snapshot, 'amountIdr', v_order.amount_idr,
    'currency', v_order.currency, 'externalOrderId', v_order.external_order_id, 'status', v_order.status,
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

-- Browser JWTs may disable the sole provider but cannot enable it; the Worker checks
-- service-account/API readiness and the explicit operator acknowledgement before its RPC.
create or replace function public.set_payment_provider_setting(
  p_provider text, p_enabled boolean, p_public_config jsonb default '{}'::jsonb
) returns public.payment_provider_settings
language plpgsql volatile security definer set search_path = '' as $$
declare v_row public.payment_provider_settings;
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_provider is distinct from 'google_play' then raise exception 'INVALID_PROVIDER'; end if;
  if p_public_config is null or jsonb_typeof(p_public_config) <> 'object' or length(p_public_config::text) > 8000 then
    raise exception 'INVALID_PROVIDER_CONFIG';
  end if;
  if exists(select 1 from jsonb_object_keys(p_public_config) as config(key) where config.key not in ('profileUrl', 'note')) then
    raise exception 'INVALID_OR_SECRET_CONFIG_KEY';
  end if;
  if exists(select 1 from jsonb_each(p_public_config) as config(key, value)
    where jsonb_typeof(config.value) <> 'string' or length(config.value #>> '{}') > 1000) then
    raise exception 'INVALID_PROVIDER_CONFIG_VALUE';
  end if;
  if coalesce(p_enabled, false) then raise exception 'GOOGLE_PLAY_REQUIRES_WORKER_READINESS'; end if;
  insert into public.payment_provider_settings(provider, enabled, public_config, updated_by, updated_at)
  values ('google_play', false, p_public_config, auth.uid(), now())
  on conflict(provider) do update set enabled = false, public_config = excluded.public_config,
    updated_by = excluded.updated_by, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

-- Remove obsolete privileged RPCs. Ledger rows are deliberately not deleted.
drop function if exists public.attach_midtrans_snap_session(uuid, text, text);
drop function if exists public.apply_midtrans_status(uuid, text, text, text, text, text, text, text, text, text, text);
drop function if exists public.flag_midtrans_order_review(uuid, text, text, text, text, text);
drop function if exists public.set_midtrans_provider_setting_by_worker(uuid, boolean, jsonb);

comment on table public.billing_orders is
  'Payment order ledger. Historical provider rows are retained; new orders are restricted to Google Play.';
comment on table public.billing_provider_events is
  'Append-only payment verification history. Historical provider events are retained; new events are restricted to Google Play.';
comment on table public.payment_webhook_events is
  'Retained legacy receipt history. New writes are blocked after retirement of webhook-based providers.';
