-- Server-owned payment catalog, Midtrans Snap checkout, verified payment ledger,
-- time-limited guest licenses, and atomic offline attendee reservations.
-- Final Google Play product/base-plan IDs are recorded locally; Play checkout remains disabled
-- until the products are registered and server-side purchase verification is implemented.

create table public.billing_products (
  product_code text primary key check (product_code in ('free', 'starter', 'basic', 'standard', 'plus', 'pro', 'unlimited')),
  display_name text not null check (char_length(display_name) between 1 and 80),
  price_idr bigint not null check (price_idr >= 0),
  currency text not null default 'IDR' check (currency = 'IDR'),
  guest_limit integer,
  duration_months integer,
  purchasable boolean not null default false,
  active boolean not null default true,
  google_play_product_id text,
  google_play_base_plan_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint billing_products_guest_limit_valid check (guest_limit is null or guest_limit > 0),
  constraint billing_products_duration_valid check (duration_months is null or duration_months between 1 and 36),
  constraint billing_products_free_valid check (
    (product_code = 'free' and price_idr = 0 and guest_limit = 50 and duration_months is null and not purchasable)
    or (product_code <> 'free' and price_idr > 0 and duration_months is not null and purchasable)
  ),
  constraint billing_products_play_mapping_valid check (
    (google_play_product_id is null and google_play_base_plan_id is null)
    or (google_play_product_id ~ '^[A-Za-z0-9._-]{1,100}$'
      and google_play_base_plan_id ~ '^[A-Za-z0-9._-]{1,100}$')
  )
);

insert into public.billing_products(product_code, display_name, price_idr, guest_limit, duration_months, purchasable,
  google_play_product_id, google_play_base_plan_id)
values
  ('free', 'Free', 0, 50, null, false, null, null),
  ('starter', 'Starter', 19000, 200, 2, true, 'starter', 'prepaid-2m'),
  ('basic', 'Basic', 29000, 350, 2, true, 'basic', 'prepaid-2m'),
  ('standard', 'Standard', 49000, 850, 2, true, 'standard', 'prepaid-2m'),
  ('plus', 'Plus', 99999, 1500, 2, true, 'plus', 'prepaid-2m'),
  ('pro', 'Pro', 149000, 3000, 3, true, 'pro', 'prepaid-3m'),
  ('unlimited', 'Unlimited', 500000, null, 6, true, 'unlimited', 'prepaid-6m')
on conflict (product_code) do update set
  display_name = excluded.display_name,
  price_idr = excluded.price_idr,
  currency = excluded.currency,
  guest_limit = excluded.guest_limit,
  duration_months = excluded.duration_months,
  purchasable = excluded.purchasable,
  google_play_product_id = excluded.google_play_product_id,
  google_play_base_plan_id = excluded.google_play_base_plan_id,
  updated_at = now();

alter table public.billing_products enable row level security;
revoke all on public.billing_products from public, anon, authenticated;
grant select, insert, update, delete on public.billing_products to service_role;

create table public.billing_orders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles(id) on delete set null,
  provider text not null check (provider in ('midtrans', 'google_play')),
  product_code text not null references public.billing_products(product_code),
  product_name_snapshot text not null,
  amount_idr bigint not null check (amount_idr > 0),
  currency text not null default 'IDR' check (currency = 'IDR'),
  guest_limit_snapshot integer,
  duration_months_snapshot integer not null check (duration_months_snapshot between 1 and 36),
  idempotency_key uuid not null,
  external_order_id text not null unique check (char_length(external_order_id) between 1 and 50),
  status text not null default 'created' check (status in ('created', 'pending', 'paid', 'failed', 'expired', 'refunded', 'revoked', 'review_required')),
  provider_transaction_id text,
  provider_status text,
  provider_status_code text,
  provider_fraud_status text,
  snap_token text,
  snap_redirect_url text,
  paid_at timestamptz,
  license_expires_at timestamptz,
  checkout_claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint billing_orders_guest_limit_valid check (guest_limit_snapshot is null or guest_limit_snapshot > 0),
  constraint billing_orders_idempotency_unique unique(owner_id, provider, idempotency_key),
  constraint billing_orders_provider_status_valid check (
    (provider = 'midtrans' and provider_status is null or provider = 'midtrans' and provider_status ~ '^[a-z_]{1,40}$')
    or (provider = 'google_play' and provider_status is null or provider = 'google_play' and provider_status ~ '^[A-Z_]{1,64}$')
  ),
  constraint billing_orders_snap_session_valid check (
    (snap_token is null and snap_redirect_url is null)
    or (provider = 'midtrans' and snap_token is not null and char_length(snap_token) between 8 and 512
      and snap_redirect_url ~ '^https://app([.]sandbox)?[.]midtrans[.]com/snap/v2/vtweb/')
  )
);
create index billing_orders_owner_created_idx on public.billing_orders(owner_id, created_at desc);
create index billing_orders_status_idx on public.billing_orders(provider, status, updated_at desc);
alter table public.billing_orders enable row level security;
create policy billing_orders_admin_select on public.billing_orders for select to authenticated using (public.is_platform_admin());
revoke all on public.billing_orders from public, anon, authenticated;
grant select on public.billing_orders to authenticated;
grant select, insert, update, delete on public.billing_orders to service_role;

create table public.billing_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('midtrans', 'google_play')),
  event_key text not null check (event_key ~ '^[0-9a-f]{64}$'),
  order_id uuid references public.billing_orders(id) on delete set null,
  provider_transaction_id text,
  provider_status text not null check (char_length(provider_status) between 1 and 64),
  source text not null check (source in ('notification', 'status_reconciliation', 'play_verification', 'play_rtdn')),
  received_at timestamptz not null default now(),
  unique(provider, event_key)
);
create index billing_provider_events_order_idx on public.billing_provider_events(order_id, received_at desc);
alter table public.billing_provider_events enable row level security;
create policy billing_provider_events_admin_select on public.billing_provider_events for select to authenticated using (public.is_platform_admin());
revoke all on public.billing_provider_events from public, anon, authenticated;
grant select on public.billing_provider_events to authenticated;
grant select, insert, update, delete on public.billing_provider_events to service_role;

create table public.guest_quota_licenses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles(id) on delete set null,
  order_id uuid not null unique references public.billing_orders(id) on delete restrict,
  product_code text not null references public.billing_products(product_code),
  guest_limit integer,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'refunded', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guest_quota_license_limit_valid check (guest_limit is null or guest_limit > 0),
  constraint guest_quota_license_period_valid check (expires_at > starts_at)
);
create index guest_quota_licenses_owner_active_idx on public.guest_quota_licenses(owner_id, status, expires_at desc);
alter table public.guest_quota_licenses enable row level security;
create policy guest_quota_licenses_admin_select on public.guest_quota_licenses for select to authenticated using (public.is_platform_admin());
revoke all on public.guest_quota_licenses from public, anon, authenticated;
grant select on public.guest_quota_licenses to authenticated;
grant select, insert, update, delete on public.guest_quota_licenses to service_role;

create table public.guest_quota_reservations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid references public.events(id) on delete set null,
  device_id uuid not null,
  request_key uuid not null,
  reserved_units integer not null check (reserved_units between 1 and 1000),
  consumed_units integer not null default 0 check (consumed_units between 0 and reserved_units),
  status text not null default 'active' check (status in ('active', 'released')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  released_at timestamptz,
  unique(owner_id, device_id, request_key)
);
create index guest_quota_reservations_owner_active_idx on public.guest_quota_reservations(owner_id, status) where status = 'active';
alter table public.guest_quota_reservations enable row level security;
revoke all on public.guest_quota_reservations from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.guest_quota_reservations to service_role;

alter table public.guests
  add column quota_reservation_id uuid references public.guest_quota_reservations(id) on delete set null,
  add column quota_device_id uuid;
create index guests_quota_reservation_idx on public.guests(quota_reservation_id) where quota_reservation_id is not null;

create or replace function public.get_guest_quota_state(p_owner_id uuid)
returns table(product_code text, guest_limit integer, expires_at timestamptz, guest_usage bigint,
  guest_reserved bigint, guest_remaining bigint, guest_available bigint)
language plpgsql stable security definer set search_path = '' as $$
declare v_product text; v_limit integer; v_expires timestamptz; v_usage bigint; v_reserved bigint;
begin
  if p_owner_id is null then raise exception 'INVALID_OWNER'; end if;
  select l.product_code, l.guest_limit, l.expires_at into v_product, v_limit, v_expires
  from public.guest_quota_licenses l
  where l.owner_id = p_owner_id and l.status = 'active' and l.starts_at <= now() and l.expires_at > now()
  order by (l.guest_limit is null) desc, l.guest_limit desc nulls first, l.expires_at desc, l.created_at desc
  limit 1;
  if not found then v_product := 'free'; v_limit := 50; v_expires := null; end if;
  select coalesce(sum(g.attendee_count), 0)::bigint into v_usage
  from public.guests g join public.events e on e.id = g.event_id where e.owner_id = p_owner_id;
  select coalesce(sum(r.reserved_units - r.consumed_units), 0)::bigint into v_reserved
  from public.guest_quota_reservations r
  where r.owner_id = p_owner_id and r.status = 'active' and r.expires_at > now();
  return query select v_product, v_limit, v_expires, v_usage, v_reserved,
    case when v_limit is null then null else greatest(0::bigint, v_limit::bigint - v_usage) end,
    case when v_limit is null then null else greatest(0::bigint, v_limit::bigint - v_usage - v_reserved) end;
end;
$$;

create or replace function public.reserve_guest_quota(p_event_id uuid, p_device_id uuid, p_request_key uuid, p_units integer)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid(); v_owner uuid; v_existing public.guest_quota_reservations; v_limit integer;
  v_usage bigint; v_reserved bigint; v_available bigint; v_units integer; v_reservation public.guest_quota_reservations;
begin
  if v_user is null or not public.is_active_account() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_event_id is null or p_device_id is null or p_request_key is null or p_units is null or p_units < 1 or p_units > 1000 then raise exception 'INVALID_QUOTA_RESERVATION'; end if;
  select e.owner_id into v_owner from public.events e where e.id = p_event_id and public.can_manage_event_guests(e.id);
  if v_owner is null then raise exception 'NOT_AUTHORIZED'; end if;
  if not public.is_feature_enabled_for_event(p_event_id, 'guest_sync') then raise exception 'FEATURE_DISABLED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 612020));
  select * into v_existing from public.guest_quota_reservations r
  where r.owner_id = v_owner and r.device_id = p_device_id and r.request_key = p_request_key;
  if found and v_existing.status = 'active' and v_existing.expires_at > now() then
    return jsonb_build_object('reservationId', v_existing.id, 'units', v_existing.reserved_units,
      'consumedUnits', v_existing.consumed_units, 'remainingUnits', v_existing.reserved_units - v_existing.consumed_units);
  end if;
  select q.guest_limit into v_limit from public.get_guest_quota_state(v_owner) q;
  select q.guest_usage into v_usage from public.get_guest_quota_state(v_owner) q;
  select q.guest_reserved into v_reserved from public.get_guest_quota_state(v_owner) q;
  v_available := case when v_limit is null then p_units::bigint else greatest(0::bigint, v_limit::bigint - v_usage - v_reserved) end;
  if v_available < 1 then raise exception 'GUEST_QUOTA_EXHAUSTED'; end if;
  v_units := least(p_units::bigint, v_available)::integer;
  if v_existing.id is null then
    insert into public.guest_quota_reservations(owner_id, event_id, device_id, request_key, reserved_units, expires_at)
    values (v_owner, p_event_id, p_device_id, p_request_key, v_units, now() + interval '30 days') returning * into v_reservation;
  else
    update public.guest_quota_reservations set event_id = p_event_id,
      reserved_units = consumed_units + v_units, status = 'active', expires_at = now() + interval '30 days', released_at = null
    where id = v_existing.id returning * into v_reservation;
  end if;
  return jsonb_build_object('reservationId', v_reservation.id, 'units', v_reservation.reserved_units,
    'consumedUnits', v_reservation.consumed_units, 'remainingUnits', v_reservation.reserved_units - v_reservation.consumed_units);
end;
$$;

create or replace function public.release_guest_quota_reservation(p_reservation_id uuid, p_device_id uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_reservation public.guest_quota_reservations;
begin
  if v_user is null or not public.is_active_account() then raise exception 'NOT_AUTHORIZED'; end if;
  select * into v_reservation from public.guest_quota_reservations r
  where r.id = p_reservation_id and r.device_id = p_device_id;
  if not found or v_reservation.event_id is null or not public.can_manage_event_guests(v_reservation.event_id) then
    raise exception 'NOT_AUTHORIZED';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_reservation.owner_id::text, 612020));
  select * into v_reservation from public.guest_quota_reservations r where r.id = p_reservation_id for update;
  if not found or v_reservation.device_id <> p_device_id or v_reservation.event_id is null
    or not public.can_manage_event_guests(v_reservation.event_id) then raise exception 'NOT_AUTHORIZED'; end if;
  update public.guest_quota_reservations set status = 'released', released_at = now()
  where id = p_reservation_id and status = 'active';
  return found;
end;
$$;

create or replace function public.enforce_guest_quota_on_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid; v_limit integer; v_usage bigint; v_reserved bigint; v_reservation public.guest_quota_reservations;
begin
  select e.owner_id into v_owner from public.events e where e.id = new.event_id;
  if v_owner is null then raise exception 'EVENT_NOT_FOUND'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 612020));
  select q.guest_limit into v_limit from public.get_guest_quota_state(v_owner) q;
  select q.guest_usage into v_usage from public.get_guest_quota_state(v_owner) q;
  if new.quota_reservation_id is not null then
    select * into v_reservation from public.guest_quota_reservations r where r.id = new.quota_reservation_id for update;
    if not found or v_reservation.owner_id <> v_owner or v_reservation.status <> 'active'
      or v_reservation.expires_at <= now() or new.quota_device_id is null
      or v_reservation.device_id <> new.quota_device_id then raise exception 'INVALID_QUOTA_RESERVATION'; end if;
    if v_reservation.reserved_units - v_reservation.consumed_units < new.attendee_count then raise exception 'GUEST_QUOTA_RESERVATION_EXHAUSTED'; end if;
    if v_limit is not null and v_usage + new.attendee_count > v_limit then raise exception 'GUEST_QUOTA_EXHAUSTED'; end if;
    update public.guest_quota_reservations set consumed_units = consumed_units + new.attendee_count
      where id = new.quota_reservation_id;
  elsif auth.role() = 'service_role' and new.input_method = 'self' then
    select coalesce(sum(r.reserved_units - r.consumed_units), 0)::bigint into v_reserved
    from public.guest_quota_reservations r
    where r.owner_id = v_owner and r.status = 'active' and r.expires_at > now();
    if v_limit is not null and v_usage + v_reserved + new.attendee_count > v_limit then raise exception 'GUEST_QUOTA_EXHAUSTED'; end if;
  else
    raise exception 'GUEST_QUOTA_RESERVATION_REQUIRED';
  end if;
  return new;
end;
$$;
drop trigger if exists guests_enforce_guest_quota on public.guests;
create trigger guests_enforce_guest_quota before insert on public.guests
for each row execute function public.enforce_guest_quota_on_insert();

create or replace function public.enforce_guest_quota_on_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_new_owner uuid; v_limit integer; v_usage bigint; v_reserved bigint;
begin
  if new.quota_reservation_id is distinct from old.quota_reservation_id
    or new.quota_device_id is distinct from old.quota_device_id then raise exception 'QUOTA_RESERVATION_IMMUTABLE'; end if;
  if new.event_id is distinct from old.event_id then
    select e.owner_id into v_owner from public.events e where e.id = old.event_id;
    select e.owner_id into v_new_owner from public.events e where e.id = new.event_id;
    if v_owner is null or v_new_owner is distinct from v_owner then raise exception 'INVALID_EVENT_OWNER'; end if;
  else
    select e.owner_id into v_owner from public.events e where e.id = new.event_id;
  end if;
  if v_owner is null then raise exception 'EVENT_NOT_FOUND'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 612020));
  select q.guest_limit into v_limit from public.get_guest_quota_state(v_owner) q;
  if v_limit is not null and new.attendee_count > old.attendee_count then
    select q.guest_usage into v_usage from public.get_guest_quota_state(v_owner) q;
    select q.guest_reserved into v_reserved from public.get_guest_quota_state(v_owner) q;
    if v_usage - old.attendee_count + new.attendee_count + v_reserved > v_limit then raise exception 'GUEST_QUOTA_EXHAUSTED'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guests_enforce_guest_quota_update on public.guests;
create trigger guests_enforce_guest_quota_update before update of attendee_count, event_id, quota_reservation_id, quota_device_id on public.guests
for each row execute function public.enforce_guest_quota_on_update();

create or replace function public.create_billing_order(p_provider text, p_product_code text, p_idempotency_key uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_product public.billing_products; v_order public.billing_orders; v_id uuid; v_enabled boolean;
  v_owns_event boolean; v_is_staff boolean;
begin
  if auth.uid() is null or not public.is_active_account() then raise exception 'NOT_AUTHORIZED'; end if;
  select exists(select 1 from public.events e where e.owner_id = auth.uid()) into v_owns_event;
  select exists(select 1 from public.event_staff s where s.user_id = auth.uid() and s.status = 'active') into v_is_staff;
  if public.is_platform_admin() or (v_is_staff and not v_owns_event) then raise exception 'NOT_TENANT_OWNER'; end if;
  if p_provider is distinct from 'midtrans' then raise exception 'PROVIDER_CHECKOUT_NOT_IMPLEMENTED'; end if;
  if p_idempotency_key is null or p_product_code is null then raise exception 'INVALID_ORDER'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_provider || ':' || p_idempotency_key::text, 612021));
  select s.enabled into v_enabled from public.payment_provider_settings s where s.provider = p_provider;
  if coalesce(v_enabled, false) is not true then raise exception 'PROVIDER_DISABLED'; end if;
  select * into v_product from public.billing_products p
  where p.product_code = p_product_code and p.active and p.purchasable;
  if not found then raise exception 'PRODUCT_UNAVAILABLE'; end if;
  select o.* into v_order from public.billing_orders o
  where o.owner_id = auth.uid() and o.provider = p_provider and o.idempotency_key = p_idempotency_key;
  if found then
    if v_order.product_code <> p_product_code then raise exception 'IDEMPOTENCY_KEY_REUSED'; end if;
    return jsonb_build_object('id', v_order.id, 'provider', v_order.provider, 'productCode', v_order.product_code,
      'productName', v_order.product_name_snapshot, 'amountIdr', v_order.amount_idr, 'currency', v_order.currency,
      'externalOrderId', v_order.external_order_id, 'status', v_order.status);
  end if;
  v_id := gen_random_uuid();
  insert into public.billing_orders(id, owner_id, provider, product_code, product_name_snapshot, amount_idr, currency,
    guest_limit_snapshot, duration_months_snapshot, idempotency_key, external_order_id)
  values (v_id, auth.uid(), p_provider, v_product.product_code, v_product.display_name, v_product.price_idr,
    v_product.currency, v_product.guest_limit, v_product.duration_months, p_idempotency_key,
    'BT-' || replace(v_id::text, '-', '')) returning * into v_order;
  return jsonb_build_object('id', v_order.id, 'provider', v_order.provider, 'productCode', v_order.product_code,
    'productName', v_order.product_name_snapshot, 'amountIdr', v_order.amount_idr, 'currency', v_order.currency,
    'externalOrderId', v_order.external_order_id, 'status', v_order.status);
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
    'providerTransactionId', v_order.provider_transaction_id, 'providerStatus', v_order.provider_status);
end;
$$;

create or replace function public.attach_midtrans_snap_session(p_order_id uuid, p_snap_token text, p_redirect_url text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_order public.billing_orders;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NOT_AUTHORIZED'; end if;
  if p_snap_token is null or char_length(p_snap_token) not between 8 and 512 or p_redirect_url is null or char_length(p_redirect_url) > 2048
    or p_redirect_url !~ '^https://app([.]sandbox)?[.]midtrans[.]com/snap/v2/vtweb/' then raise exception 'INVALID_SNAP_SESSION'; end if;
  select * into v_order from public.billing_orders o where o.id = p_order_id for update;
  if not found or v_order.provider <> 'midtrans' then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.status not in ('created', 'pending') then raise exception 'ORDER_NOT_OPEN'; end if;
  if v_order.snap_token is not null then
    return jsonb_build_object('token', v_order.snap_token, 'redirectUrl', v_order.snap_redirect_url);
  end if;
  update public.billing_orders set snap_token = p_snap_token, snap_redirect_url = p_redirect_url,
    status = 'pending', updated_at = now() where id = p_order_id returning * into v_order;
  return jsonb_build_object('token', v_order.snap_token, 'redirectUrl', v_order.snap_redirect_url);
end;
$$;

create or replace function public.get_my_billing_order(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_order public.billing_orders;
begin
  if auth.uid() is null or not public.is_active_account() then raise exception 'NOT_AUTHORIZED'; end if;
  select * into v_order from public.billing_orders o where o.id = p_order_id and o.owner_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object('id', v_order.id, 'provider', v_order.provider, 'productCode', v_order.product_code,
    'productName', v_order.product_name_snapshot, 'amountIdr', v_order.amount_idr, 'currency', v_order.currency,
    'status', v_order.status, 'createdAt', v_order.created_at, 'paidAt', v_order.paid_at,
    'licenseExpiresAt', v_order.license_expires_at, 'providerStatus', v_order.provider_status);
end;
$$;

create or replace function public.list_billing_products()
returns table(product_code text, display_name text, price_idr bigint, currency text, guest_limit integer,
  duration_months integer, google_play_product_id text, google_play_base_plan_id text)
language sql stable security definer set search_path = '' as $$
  select p.product_code, p.display_name, p.price_idr, p.currency, p.guest_limit,
    p.duration_months, p.google_play_product_id, p.google_play_base_plan_id
  from public.billing_products p where p.active order by p.price_idr, p.product_code;
$$;

create or replace function public.flag_midtrans_order_review(
  p_order_id uuid, p_external_order_id text, p_transaction_id text,
  p_provider_status text, p_event_key text, p_source text
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_order public.billing_orders; v_inserted integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NOT_AUTHORIZED'; end if;
  if p_order_id is null or p_external_order_id is null or p_external_order_id !~ '^[A-Za-z0-9._~-]{1,50}$'
    or p_transaction_id is null or p_transaction_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$'
    or p_provider_status is distinct from 'order_mismatch'
    or p_event_key is null or p_event_key !~ '^[0-9a-f]{64}$'
    or p_source is null or p_source not in ('notification', 'status_reconciliation') then raise exception 'INVALID_REVIEW_STATUS'; end if;
  select * into v_order from public.billing_orders o where o.id = p_order_id for update;
  if not found or v_order.provider <> 'midtrans' then raise exception 'ORDER_NOT_FOUND'; end if;
  insert into public.billing_provider_events(provider, event_key, order_id, provider_transaction_id, provider_status, source)
  values ('midtrans', p_event_key, v_order.id, p_transaction_id, p_provider_status, p_source)
  on conflict(provider, event_key) do nothing;
  get diagnostics v_inserted = row_count;
  if v_order.status not in ('refunded', 'revoked') then
    update public.billing_orders set status = 'review_required', provider_transaction_id = p_transaction_id,
      provider_status = p_provider_status, updated_at = now() where id = v_order.id returning * into v_order;
  end if;
  return jsonb_build_object('orderId', v_order.id, 'status', v_order.status, 'duplicate', v_inserted = 0);
end;
$$;

create or replace function public.apply_midtrans_status(
  p_order_id uuid, p_external_order_id text, p_transaction_id text, p_status_code text,
  p_gross_amount text, p_currency text, p_transaction_status text, p_fraud_status text,
  p_payment_type text, p_event_key text, p_source text
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_order public.billing_orders; v_status text; v_inserted integer; v_entitlement public.guest_quota_licenses;
  v_paid boolean; v_success boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NOT_AUTHORIZED'; end if;
  if p_order_id is null or p_external_order_id is null or p_external_order_id !~ '^[A-Za-z0-9._~-]{1,50}$'
    or p_transaction_id is null or p_transaction_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$'
    or p_status_code is null or p_status_code !~ '^[0-9]{3}$'
    or p_gross_amount is null or p_gross_amount !~ '^(0|[1-9][0-9]{0,11})([.][0-9]{1,2})?$'
    or p_currency is distinct from 'IDR' or p_transaction_status is null or p_transaction_status !~ '^[a-z_]{1,40}$'
    or (p_fraud_status is not null and p_fraud_status not in ('accept', 'deny', 'challenge'))
    or (p_payment_type is not null and p_payment_type !~ '^[a-z_]{1,40}$')
    or p_event_key is null or p_event_key !~ '^[0-9a-f]{64}$'
    or p_source is null or p_source not in ('notification', 'status_reconciliation') then raise exception 'INVALID_PROVIDER_STATUS'; end if;
  select * into v_order from public.billing_orders o where o.id = p_order_id for update;
  if not found or v_order.provider <> 'midtrans' or v_order.external_order_id <> p_external_order_id
    or p_gross_amount::numeric <> v_order.amount_idr::numeric or v_order.currency <> p_currency then
    raise exception 'PROVIDER_ORDER_MISMATCH';
  end if;
  insert into public.billing_provider_events(provider, event_key, order_id, provider_transaction_id, provider_status, source)
  values ('midtrans', p_event_key, v_order.id, p_transaction_id, p_transaction_status, p_source)
  on conflict(provider, event_key) do nothing;
  get diagnostics v_inserted = row_count;

  v_success := p_status_code = '200'
    and (p_transaction_status = 'settlement' or (p_transaction_status = 'capture' and p_payment_type = 'credit_card'))
    and (p_fraud_status is null or p_fraud_status = 'accept');
  v_paid := exists(select 1 from public.guest_quota_licenses l where l.order_id = v_order.id and l.status = 'active');

  if v_success and v_order.status not in ('refunded', 'revoked') then
    insert into public.guest_quota_licenses(owner_id, order_id, product_code, guest_limit, starts_at, expires_at, status)
    values (v_order.owner_id, v_order.id, v_order.product_code, v_order.guest_limit_snapshot, now(),
      now() + make_interval(months => v_order.duration_months_snapshot), 'active')
    on conflict(order_id) do nothing;
    select * into v_entitlement from public.guest_quota_licenses l where l.order_id = v_order.id;
    v_status := case when v_entitlement.status = 'active' then 'paid' else 'revoked' end;
    update public.billing_orders set status = v_status,
      paid_at = coalesce(paid_at, v_entitlement.starts_at), license_expires_at = v_entitlement.expires_at,
      provider_transaction_id = p_transaction_id, provider_status = p_transaction_status,
      provider_status_code = p_status_code, provider_fraud_status = p_fraud_status, updated_at = now()
    where id = v_order.id returning * into v_order;
  elsif v_order.status in ('refunded', 'revoked') then
    v_status := v_order.status;
  elsif p_transaction_status in ('refund', 'partial_refund') and v_paid then
    v_status := 'refunded';
    update public.guest_quota_licenses set status = 'refunded', updated_at = now() where order_id = v_order.id and status = 'active';
    update public.billing_orders set status = v_status, provider_transaction_id = p_transaction_id,
      provider_status = p_transaction_status, provider_status_code = p_status_code, provider_fraud_status = p_fraud_status, updated_at = now()
    where id = v_order.id returning * into v_order;
  elsif p_transaction_status in ('chargeback', 'partial_chargeback') and v_paid then
    v_status := 'revoked';
    update public.guest_quota_licenses set status = 'revoked', updated_at = now() where order_id = v_order.id and status = 'active';
    update public.billing_orders set status = v_status, provider_transaction_id = p_transaction_id,
      provider_status = p_transaction_status, provider_status_code = p_status_code, provider_fraud_status = p_fraud_status, updated_at = now()
    where id = v_order.id returning * into v_order;
  elsif p_transaction_status in ('deny', 'cancel', 'expire') and v_paid then
    v_status := 'revoked';
    update public.guest_quota_licenses set status = 'revoked', updated_at = now() where order_id = v_order.id and status = 'active';
    update public.billing_orders set status = v_status, provider_transaction_id = p_transaction_id,
      provider_status = p_transaction_status, provider_status_code = p_status_code, provider_fraud_status = p_fraud_status, updated_at = now()
    where id = v_order.id returning * into v_order;
  elsif v_order.status = 'paid' then
    v_status := 'paid';
  elsif p_transaction_status = 'expire' then
    v_status := 'expired';
  elsif p_transaction_status in ('deny', 'cancel', 'failure') or p_fraud_status = 'deny' then
    v_status := 'failed';
  elsif p_fraud_status = 'challenge' then
    v_status := 'review_required';
  elsif p_transaction_status in ('pending', 'authorize') then
    v_status := case when v_order.status = 'review_required' then 'review_required' else 'pending' end;
  else
    v_status := 'review_required';
  end if;

  if v_order.status <> v_status then
    update public.billing_orders set status = v_status, provider_transaction_id = p_transaction_id,
      provider_status = p_transaction_status, provider_status_code = p_status_code,
      provider_fraud_status = p_fraud_status, updated_at = now() where id = v_order.id returning * into v_order;
  end if;
  return jsonb_build_object('orderId', v_order.id, 'status', v_order.status,
    'entitlementGranted', exists(select 1 from public.guest_quota_licenses l where l.order_id = v_order.id and l.status = 'active'),
    'licenseExpiresAt', v_order.license_expires_at, 'duplicate', v_inserted = 0);
end;
$$;

-- Authenticated admins may update the non-sensitive Trakteer flag or disable any provider.
-- Midtrans enablement is reserved for the Worker-only RPC below, after runtime readiness checks.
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
  if p_enabled and p_provider <> 'trakteer' then raise exception 'PROVIDER_CHECKOUT_NOT_IMPLEMENTED'; end if;
  insert into public.payment_provider_settings(provider, enabled, public_config, updated_by, updated_at)
  values (p_provider, coalesce(p_enabled, false), p_public_config, auth.uid(), now())
  on conflict(provider) do update set enabled = excluded.enabled, public_config = excluded.public_config, updated_by = excluded.updated_by, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

-- This RPC is deliberately unavailable to browser/JWT roles. The Worker checks the active
-- Super Admin and MIDTRANS_SIGNATURE_CONFIG_VERIFIED, secrets, environment, and checkout readiness
-- before calling it with its service-role credential. Keep the operator id for audit history.
create or replace function public.set_midtrans_provider_setting_by_worker(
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
  values ('midtrans', coalesce(p_enabled, false), p_public_config, p_updated_by, now())
  on conflict(provider) do update set enabled = excluded.enabled, public_config = excluded.public_config, updated_by = excluded.updated_by, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

-- Return the existing subscription/event entitlement plus a shared, server-verified guest quota.
alter function public.get_my_entitlement() rename to get_my_entitlement_base;
revoke all on function public.get_my_entitlement_base() from public, anon, authenticated, service_role;
create or replace function public.get_my_entitlement()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_base jsonb; v_quota record;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  v_base := public.get_my_entitlement_base();
  select * into v_quota from public.get_guest_quota_state(auth.uid());
  return v_base || jsonb_build_object(
    'guestProductCode', v_quota.product_code,
    'guestLimit', v_quota.guest_limit,
    'guestUsage', v_quota.guest_usage,
    'guestReserved', v_quota.guest_reserved,
    'guestRemaining', v_quota.guest_remaining,
    'guestAvailable', v_quota.guest_available,
    'guestQuotaExpiresAt', v_quota.expires_at,
    'guestQuotaUnlimited', v_quota.guest_limit is null
  );
end;
$$;

revoke all on function public.get_guest_quota_state(uuid) from public, anon, authenticated;
revoke all on function public.reserve_guest_quota(uuid, uuid, uuid, integer) from public, anon;
revoke all on function public.release_guest_quota_reservation(uuid, uuid) from public, anon;
revoke all on function public.enforce_guest_quota_on_insert(), public.enforce_guest_quota_on_update() from public, anon, authenticated;
revoke all on function public.create_billing_order(text, text, uuid) from public, anon;
revoke all on function public.get_billing_order_for_worker(uuid) from public, anon, authenticated;
revoke all on function public.attach_midtrans_snap_session(uuid, text, text) from public, anon, authenticated;
revoke all on function public.get_my_billing_order(uuid) from public, anon;
revoke all on function public.list_billing_products() from public;
revoke all on function public.apply_midtrans_status(uuid, text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.flag_midtrans_order_review(uuid, text, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.set_payment_provider_setting(text, boolean, jsonb) from public, anon;
revoke all on function public.set_midtrans_provider_setting_by_worker(uuid, boolean, jsonb) from public, anon, authenticated;
revoke all on function public.get_my_entitlement() from public, anon;

grant execute on function public.reserve_guest_quota(uuid, uuid, uuid, integer) to authenticated;
grant execute on function public.release_guest_quota_reservation(uuid, uuid) to authenticated;
grant execute on function public.create_billing_order(text, text, uuid) to authenticated;
grant execute on function public.get_my_billing_order(uuid) to authenticated;
grant execute on function public.list_billing_products() to anon, authenticated, service_role;
grant execute on function public.get_my_entitlement() to authenticated;
grant execute on function public.get_billing_order_for_worker(uuid), public.attach_midtrans_snap_session(uuid, text, text),
  public.apply_midtrans_status(uuid, text, text, text, text, text, text, text, text, text, text),
  public.flag_midtrans_order_review(uuid, text, text, text, text, text) to service_role;
grant execute on function public.set_payment_provider_setting(text, boolean, jsonb) to authenticated;
grant execute on function public.set_midtrans_provider_setting_by_worker(uuid, boolean, jsonb) to service_role;

-- Keep raw provider payloads, Snap tokens, purchase tokens, and credentials out of logs and user-visible tables.
