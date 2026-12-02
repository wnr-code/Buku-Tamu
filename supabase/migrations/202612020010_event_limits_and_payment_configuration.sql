-- Server-enforced Free quota and non-secret payment-provider configuration.
alter table public.subscriptions alter column event_limit set default 2;
update public.subscriptions set event_limit = 2 where plan_code = 'free' and event_limit is null;

create or replace function public.has_active_paid_entitlement(p_owner_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.subscriptions s where s.owner_id = p_owner_id and s.plan_code in ('pro', 'premium')
      and s.status in ('active', 'trialing') and (s.current_period_ends_at is null or s.current_period_ends_at > now()))
    or exists(select 1 from public.entitlement_grants g where g.owner_id = p_owner_id and g.status = 'active'
      and g.starts_at <= now() and (g.expires_at is null or g.expires_at > now()))
    or exists(select 1 from public.profiles p where p.id = p_owner_id and p.is_platform_admin and p.account_status = 'active');
$$;

create or replace function public.get_my_entitlement()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_subscription public.subscriptions; v_grant_end timestamptz; v_subscription_end timestamptz; v_period_end timestamptz; v_lifetime boolean; v_premium boolean; v_paid boolean;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into v_subscription from public.subscriptions s where s.owner_id = auth.uid();
  select max(g.expires_at) into v_grant_end from public.entitlement_grants g
  where g.owner_id = auth.uid() and g.status = 'active' and g.starts_at <= now() and (g.expires_at is null or g.expires_at > now());
  v_premium := public.has_premium_entitlement(auth.uid());
  v_paid := public.has_active_paid_entitlement(auth.uid());
  v_subscription_end := case when v_subscription.plan_code in ('pro', 'premium') and v_subscription.status in ('active', 'trialing')
    and (v_subscription.current_period_ends_at is null or v_subscription.current_period_ends_at > now())
    then v_subscription.current_period_ends_at end;
  v_lifetime := (v_subscription.current_period_ends_at is null and v_subscription.plan_code in ('pro', 'premium') and v_subscription.status in ('active', 'trialing'))
    or exists(select 1 from public.entitlement_grants g where g.owner_id = auth.uid() and g.status = 'active'
      and g.starts_at <= now() and g.expires_at is null)
    or exists(select 1 from public.profiles p where p.id = auth.uid() and p.is_platform_admin and p.account_status = 'active');
  v_period_end := greatest(v_subscription_end, v_grant_end);
  return jsonb_build_object(
    'plan', case when v_paid and v_subscription.plan_code = 'pro' and v_subscription.status in ('active', 'trialing')
      and (v_subscription.current_period_ends_at is null or v_subscription.current_period_ends_at > now()) then 'pro'
      when v_paid then 'premium' else coalesce(v_subscription.plan_code, 'free') end,
    'premium', v_premium,
    'status', coalesce(v_subscription.status, 'active'),
    'eventLimit', case when v_paid then null else 2 end,
    'currentPeriodEndsAt', case when v_paid then case when v_lifetime then null else v_period_end end
      else coalesce(v_subscription.current_period_ends_at, v_grant_end) end,
    'verifiedAt', now()
  );
end;
$$;

-- All tenant event creation goes through one transaction. The owner-scoped
-- advisory lock serializes concurrent browsers/devices without locking other tenants.
create or replace function public.create_owned_event(
  p_id uuid, p_name text, p_event_type public.event_type, p_organizer text,
  p_starts_at timestamptz, p_location text, p_description text,
  p_public_slug text, p_self_service_enabled boolean, p_theme_id text
) returns public.events language plpgsql volatile security definer set search_path = '' as $$
declare v_owner uuid := auth.uid(); v_limit integer; v_count integer; v_event public.events;
begin
  if v_owner is null or not public.is_active_account() then raise exception 'NOT_AUTHORIZED'; end if;
  if not public.is_feature_enabled('event_creation') then raise exception 'FEATURE_DISABLED'; end if;
  if p_id is null or length(trim(p_name)) < 2 or length(p_name) > 180 or length(p_public_slug) > 180 then raise exception 'INVALID_EVENT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 610202));
  v_limit := case when public.has_active_paid_entitlement(v_owner) then null else 2 end;
  select count(*) into v_count from public.events e where e.owner_id = v_owner;
  if v_limit is not null and v_count >= v_limit then raise exception 'FREE_EVENT_LIMIT_REACHED'; end if;
  insert into public.events(id, owner_id, name, event_type, organizer, starts_at, location, description, public_slug, self_service_enabled, theme_id)
  values (p_id, v_owner, trim(p_name), p_event_type, trim(p_organizer), p_starts_at, trim(p_location), trim(p_description), p_public_slug, coalesce(p_self_service_enabled, true), p_theme_id)
  returning * into v_event;
  return v_event;
end;
$$;

revoke insert on public.events from authenticated;
revoke all on function public.create_owned_event(uuid, text, public.event_type, text, timestamptz, text, text, text, boolean, text) from public, anon;
grant execute on function public.create_owned_event(uuid, text, public.event_type, text, timestamptz, text, text, text, boolean, text) to authenticated;
revoke all on function public.has_active_paid_entitlement(uuid) from public, anon;
grant execute on function public.has_active_paid_entitlement(uuid) to authenticated;

-- Provider secrets belong in Cloudflare Worker secrets, never in these rows.
create table public.payment_provider_settings (
  provider text primary key check (provider in ('trakteer', 'xendit', 'midtrans', 'google_play')),
  enabled boolean not null default false,
  public_config jsonb not null default '{}'::jsonb check (jsonb_typeof(public_config) = 'object'),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.payment_provider_settings enable row level security;
create policy payment_provider_settings_admin_all on public.payment_provider_settings for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());
revoke all on public.payment_provider_settings from anon, authenticated;
grant select, insert, update, delete on public.payment_provider_settings to authenticated;
insert into public.payment_provider_settings(provider) values ('trakteer'), ('xendit'), ('midtrans'), ('google_play');

create table public.payment_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider = 'trakteer'),
  external_id text not null,
  payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null check (status in ('accepted', 'review_required', 'rejected', 'processing_error')),
  detail text not null default '' check (length(detail) <= 300),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique(provider, external_id)
);
alter table public.payment_webhook_events enable row level security;
create policy payment_webhook_events_admin_select on public.payment_webhook_events for select to authenticated using (public.is_platform_admin());
revoke all on public.payment_webhook_events from anon, authenticated;
grant select on public.payment_webhook_events to authenticated;
create index payment_webhook_events_received_idx on public.payment_webhook_events(received_at desc);

-- Never enable a provider unless Worker configuration and server verification are present.
create or replace function public.set_payment_provider_setting(p_provider text, p_enabled boolean, p_public_config jsonb default '{}'::jsonb)
returns public.payment_provider_settings language plpgsql volatile security definer set search_path = '' as $$
declare v_row public.payment_provider_settings;
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_provider not in ('trakteer', 'xendit', 'midtrans', 'google_play') then raise exception 'INVALID_PROVIDER'; end if;
  if p_public_config is null or jsonb_typeof(p_public_config) <> 'object' or length(p_public_config::text) > 8000 then raise exception 'INVALID_PROVIDER_CONFIG'; end if;
  if exists(select 1 from jsonb_object_keys(p_public_config) as config(key) where config.key not in ('profileUrl', 'note')) then raise exception 'INVALID_OR_SECRET_CONFIG_KEY'; end if;
  if exists(select 1 from jsonb_each(p_public_config) as config(key, value) where jsonb_typeof(config.value) <> 'string' or length(config.value #>> '{}') > 1000) then raise exception 'INVALID_PROVIDER_CONFIG_VALUE'; end if;
  if p_enabled and p_provider <> 'trakteer' then raise exception 'PROVIDER_CHECKOUT_NOT_IMPLEMENTED'; end if;
  insert into public.payment_provider_settings(provider, enabled, public_config, updated_by, updated_at)
  values (p_provider, coalesce(p_enabled, false), p_public_config, auth.uid(), now())
  on conflict(provider) do update set enabled = excluded.enabled, public_config = excluded.public_config, updated_by = excluded.updated_by, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.set_payment_provider_setting(text, boolean, jsonb) from public, anon;
grant execute on function public.set_payment_provider_setting(text, boolean, jsonb) to authenticated;
revoke insert, update, delete on public.payment_provider_settings from authenticated;
