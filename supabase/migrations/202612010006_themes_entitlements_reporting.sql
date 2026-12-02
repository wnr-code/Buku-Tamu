-- Theme presentation, server-side entitlements/feature flags, and privacy-safe diagnostics.
-- Requires the BukuTamu schema through 202612010005. Do not apply to an unrelated events schema.

alter table public.events add column if not exists theme_id text not null default 'clean-ivory';
update public.events set theme_id = case event_type
  when 'Pernikahan' then 'royal-gold'
  when 'Khitanan' then 'islamic-emerald'
  when 'Aqiqah' then 'soft-pastel'
  else 'clean-ivory'
end;
alter table public.events drop constraint if exists events_theme_valid;
alter table public.events add constraint events_theme_valid check (theme_id in (
  'royal-gold', 'blush-romance', 'burgundy-heritage',
  'islamic-emerald', 'sky-blue-joy', 'little-prince',
  'soft-pastel', 'botanical-bloom', 'islamic-olive',
  'clean-ivory', 'earth-tone', 'modern-green',
  'black-luxury', 'modern-navy', 'executive-mono'
));

alter table public.subscriptions drop constraint if exists subscriptions_plan_valid;
alter table public.subscriptions add constraint subscriptions_plan_valid check (plan_code in ('free', 'pro', 'premium'));

-- Future one-time purchases/grants; no payment provider is integrated here.
create table public.entitlement_grants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  product_code text not null check (product_code in ('premium_themes', 'premium_lifetime')),
  status text not null default 'active' check (status in ('active', 'refunded', 'revoked')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  external_reference text check (external_reference is null or char_length(external_reference) <= 160),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint entitlement_grants_valid_period check (expires_at is null or expires_at > starts_at)
);
create index entitlement_grants_owner_active_idx on public.entitlement_grants(owner_id, status, expires_at);
alter table public.entitlement_grants enable row level security;
create policy "entitlement_grants_select_self_or_admin" on public.entitlement_grants for select to authenticated
using (public.is_active_account() and (owner_id = auth.uid() or public.is_platform_admin()));
revoke all on public.entitlement_grants from anon;
revoke insert, update, delete on public.entitlement_grants from authenticated;
grant select on public.entitlement_grants to authenticated;
grant select, insert, update, delete on public.entitlement_grants to service_role;

insert into public.platform_settings(key, value, description) values
  ('feature:theme_gallery', '{"enabled":true}'::jsonb, 'Allow event theme selection'),
  ('feature:premium_themes', '{"enabled":true}'::jsonb, 'Allow premium theme entitlements'),
  ('feature:guest_export', '{"enabled":true}'::jsonb, 'Allow authorized guest exports'),
  ('feature:team_management', '{"enabled":true}'::jsonb, 'Allow staff invitation management'),
  ('feature:event_creation', '{"enabled":true}'::jsonb, 'Allow new event creation'),
  ('feature:guest_sync', '{"enabled":true}'::jsonb, 'Allow staff guest synchronization'),
  ('feature:public_submissions', '{"enabled":true}'::jsonb, 'Allow public guest submissions'),
  ('feature:error_reporting', '{"enabled":true}'::jsonb, 'Allow privacy-safe error diagnostics')
on conflict (key) do nothing;

create or replace function public.is_feature_enabled(p_feature text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if p_feature not in ('theme_gallery', 'premium_themes', 'guest_export', 'team_management', 'event_creation', 'guest_sync', 'public_submissions', 'error_reporting') then return false; end if;
  return coalesce((select coalesce((s.value ->> 'enabled')::boolean, true) from public.platform_settings s where s.key = 'feature:' || p_feature), true);
end;
$$;

create or replace function public.get_my_feature_flags()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  return jsonb_build_object(
    'theme_gallery', public.is_feature_enabled('theme_gallery'),
    'premium_themes', public.is_feature_enabled('premium_themes'),
    'guest_export', public.is_feature_enabled('guest_export'),
    'team_management', public.is_feature_enabled('team_management'),
    'event_creation', public.is_feature_enabled('event_creation'),
    'guest_sync', public.is_feature_enabled('guest_sync'),
    'public_submissions', public.is_feature_enabled('public_submissions'),
    'error_reporting', public.is_feature_enabled('error_reporting')
  );
end;
$$;

create or replace function public.has_premium_entitlement(p_owner_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_feature_enabled('premium_themes') and (
    exists(select 1 from public.subscriptions s where s.owner_id = p_owner_id and s.plan_code = 'premium'
      and s.status in ('active', 'trialing') and (s.current_period_ends_at is null or s.current_period_ends_at > now()))
    or exists(select 1 from public.entitlement_grants g where g.owner_id = p_owner_id and g.status = 'active'
      and g.starts_at <= now() and (g.expires_at is null or g.expires_at > now()))
    or exists(select 1 from public.profiles p where p.id = p_owner_id and p.is_platform_admin and p.account_status = 'active')
  );
$$;

create or replace function public.get_my_entitlement()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_subscription public.subscriptions; v_grant_end timestamptz; v_subscription_end timestamptz; v_period_end timestamptz; v_lifetime boolean; v_premium boolean;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into v_subscription from public.subscriptions s where s.owner_id = auth.uid();
  select max(g.expires_at) into v_grant_end from public.entitlement_grants g
  where g.owner_id = auth.uid() and g.status = 'active' and g.starts_at <= now() and (g.expires_at is null or g.expires_at > now());
  v_premium := public.has_premium_entitlement(auth.uid());
  v_subscription_end := case when v_subscription.plan_code = 'premium' and v_subscription.status in ('active', 'trialing')
    and (v_subscription.current_period_ends_at is null or v_subscription.current_period_ends_at > now())
    then v_subscription.current_period_ends_at end;
  v_lifetime := (v_subscription.current_period_ends_at is null and v_subscription.plan_code = 'premium' and v_subscription.status in ('active', 'trialing'))
    or exists(select 1 from public.entitlement_grants g where g.owner_id = auth.uid() and g.status = 'active'
      and g.starts_at <= now() and g.expires_at is null)
    or exists(select 1 from public.profiles p where p.id = auth.uid() and p.is_platform_admin and p.account_status = 'active');
  v_period_end := greatest(v_subscription_end, v_grant_end);
  return jsonb_build_object(
    'plan', case when v_premium then 'premium' else coalesce(v_subscription.plan_code, 'free') end,
    'premium', v_premium,
    'status', coalesce(v_subscription.status, 'active'),
    'currentPeriodEndsAt', case when v_premium then case when v_lifetime then null else v_period_end end
      else coalesce(v_subscription.current_period_ends_at, v_grant_end) end,
    'verifiedAt', now()
  );
end;
$$;

create or replace function public.default_theme_for_event(p_event_type public.event_type)
returns text language sql immutable security definer set search_path = '' as $$
  select case p_event_type
    when 'Pernikahan' then 'royal-gold'
    when 'Khitanan' then 'islamic-emerald'
    when 'Aqiqah' then 'soft-pastel'
    else 'clean-ivory'
  end;
$$;

create or replace function public.is_valid_theme_for_event(p_theme_id text, p_event_type public.event_type)
returns boolean language sql immutable security definer set search_path = '' as $$
  select case
    when p_theme_id = 'clean-ivory' then true
    when p_theme_id in ('royal-gold', 'blush-romance', 'burgundy-heritage') then p_event_type = 'Pernikahan'
    when p_theme_id in ('islamic-emerald', 'sky-blue-joy', 'little-prince') then p_event_type = 'Khitanan'
    when p_theme_id in ('soft-pastel', 'botanical-bloom', 'islamic-olive') then p_event_type = 'Aqiqah'
    when p_theme_id in ('earth-tone', 'modern-green') then p_event_type in ('Syukuran', 'Ulang tahun', 'Pengajian', 'Lainnya')
    when p_theme_id in ('black-luxury', 'modern-navy', 'executive-mono') then p_event_type = 'Acara formal'
    else false
  end;
$$;

create or replace function public.resolve_event_theme(p_event_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_event public.events;
begin
  select * into v_event from public.events e where e.id = p_event_id;
  if not found then return null; end if;
  if public.is_valid_theme_for_event(v_event.theme_id, v_event.event_type)
    and (v_event.theme_id in ('royal-gold', 'islamic-emerald', 'soft-pastel', 'clean-ivory') or public.has_premium_entitlement(v_event.owner_id)) then
    return v_event.theme_id;
  end if;
  return public.default_theme_for_event(v_event.event_type);
end;
$$;

create or replace function public.get_accessible_event_themes()
returns table(event_id uuid, theme_id text) language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_active_account() then raise exception 'NOT_AUTHORIZED'; end if;
  return query select e.id, public.resolve_event_theme(e.id) from public.events e
  where e.owner_id = auth.uid() or exists(select 1 from public.event_staff es
    where es.event_id = e.id and es.user_id = auth.uid() and es.status = 'active');
end;
$$;

-- Metadata updates cannot switch themes outside the entitlement-checking RPC.
create or replace function public.protect_event_theme_write()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_valid_theme_for_event(new.theme_id, new.event_type) then raise exception 'INVALID_EVENT_THEME'; end if;
  -- JWT users must use set_event_theme even when the SQL session itself is privileged.
  -- Administrative migrations/service sessions have no end-user UID and remain allowed.
  if tg_op = 'INSERT' and new.theme_id not in ('royal-gold', 'islamic-emerald', 'soft-pastel', 'clean-ivory')
    and auth.uid() is not null
    and coalesce(current_setting('bukutamu.theme_write', true), '') <> 'allowed' then
    raise exception 'THEME_INSERT_REQUIRES_RPC';
  end if;
  if tg_op = 'UPDATE' and new.theme_id is distinct from old.theme_id
    and auth.uid() is not null
    and coalesce(current_setting('bukutamu.theme_write', true), '') <> 'allowed' then
    raise exception 'THEME_UPDATE_REQUIRES_RPC';
  end if;
  return new;
end;
$$;
drop trigger if exists events_protect_theme_write on public.events;
create trigger events_protect_theme_write before insert or update of theme_id, event_type on public.events
for each row execute function public.protect_event_theme_write();

create or replace function public.set_event_theme(p_event_id uuid, p_theme_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_event public.events;
begin
  if auth.uid() is null or not public.is_active_account() or not public.is_event_owner(p_event_id) then raise exception 'NOT_AUTHORIZED'; end if;
  if not public.is_feature_enabled('theme_gallery') then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found then raise exception 'EVENT_NOT_FOUND'; end if;
  if not public.is_valid_theme_for_event(p_theme_id, v_event.event_type) then raise exception 'INVALID_EVENT_THEME'; end if;
  if p_theme_id not in ('royal-gold', 'islamic-emerald', 'soft-pastel', 'clean-ivory') and not public.has_premium_entitlement(v_event.owner_id) then
    raise exception 'PREMIUM_ENTITLEMENT_REQUIRED';
  end if;
  perform set_config('bukutamu.theme_write', 'allowed', true);
  update public.events set theme_id = p_theme_id, updated_at = now() where id = p_event_id;
  perform set_config('bukutamu.theme_write', '', true);
  insert into public.audit_logs(owner_id, event_id, actor_id, action, entity_type, entity_id, summary)
  values (v_event.owner_id, p_event_id, auth.uid(), 'event.theme_changed', 'event', p_event_id::text, jsonb_build_object('themeId', p_theme_id));
  return public.resolve_event_theme(p_event_id);
end;
$$;

-- Feature flags are managed only by active platform admins and audited.
create or replace function public.list_platform_feature_flags()
returns table(feature_key text, enabled boolean, description text, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  return query select s.key, coalesce((s.value ->> 'enabled')::boolean, true), s.description, s.updated_at
  from public.platform_settings s where s.key like 'feature:%' order by s.key;
end;
$$;

create or replace function public.set_platform_feature(p_feature text, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_feature not in ('theme_gallery', 'premium_themes', 'guest_export', 'team_management', 'event_creation', 'guest_sync', 'public_submissions', 'error_reporting') then raise exception 'INVALID_FEATURE'; end if;
  insert into public.platform_settings(key, value, updated_by, updated_at)
  values ('feature:' || p_feature, jsonb_build_object('enabled', p_enabled), auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = auth.uid(), updated_at = now();
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (auth.uid(), 'platform.feature_changed', 'feature', p_feature, jsonb_build_object('enabled', p_enabled));
end;
$$;

create or replace function public.set_account_entitlement(p_user_id uuid, p_plan_code text, p_status text default 'active', p_current_period_ends_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_plan_code not in ('free', 'pro', 'premium') or p_status not in ('active', 'trialing', 'past_due', 'cancelled') then raise exception 'INVALID_ENTITLEMENT'; end if;
  if not exists(select 1 from public.profiles p where p.id = p_user_id) then raise exception 'ACCOUNT_NOT_FOUND'; end if;
  insert into public.subscriptions(owner_id, plan_code, status, current_period_ends_at, updated_at)
  values (p_user_id, p_plan_code, p_status, p_current_period_ends_at, now())
  on conflict (owner_id) do update set plan_code = excluded.plan_code, status = excluded.status,
    current_period_ends_at = excluded.current_period_ends_at, updated_at = now();
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (auth.uid(), 'platform.entitlement_changed', 'profile', p_user_id::text,
    jsonb_build_object('plan', p_plan_code, 'status', p_status, 'currentPeriodEndsAt', p_current_period_ends_at));
end;
$$;

-- Existing platform list gains server-owned subscription metadata.
drop function public.list_platform_users(integer, integer);
create function public.list_platform_users(p_limit integer default 100, p_offset integer default 0)
returns table(id uuid, full_name text, account_status public.account_status, is_platform_admin boolean, created_at timestamptz,
  event_count bigint, guest_entry_count bigint, purge_after timestamptz, deletion_status public.account_deletion_status,
  plan_code text, subscription_status text, current_period_ends_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'INVALID_PAGINATION'; end if;
  return query
    select p.id, p.full_name, p.account_status, p.is_platform_admin, p.created_at,
      count(distinct e.id) as event_count, count(g.id) as guest_entry_count, d.purge_after, d.status,
      coalesce(s.plan_code, 'free'), coalesce(s.status, 'active'), s.current_period_ends_at
    from public.profiles p
    left join public.events e on e.owner_id = p.id
    left join public.guests g on g.event_id = e.id
    left join public.account_deletions d on d.user_id = p.id
    left join public.subscriptions s on s.owner_id = p.id
    group by p.id, d.purge_after, d.status, s.plan_code, s.status, s.current_period_ends_at
    order by p.created_at desc limit p_limit offset p_offset;
end;
$$;
revoke all on function public.list_platform_users(integer, integer) from public, anon;
grant execute on function public.list_platform_users(integer, integer) to authenticated;

-- Enforce selected feature flags below the UI.
create or replace function public.can_export_event(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_feature_enabled('guest_export') and (public.is_event_owner(p_event_id) or (public.is_active_account() and exists (
    select 1 from public.event_staff es where es.event_id = p_event_id and es.user_id = auth.uid() and es.status = 'active' and es.can_export
  )));
$$;

drop policy "events_insert_owner" on public.events;
create policy "events_insert_owner" on public.events for insert to authenticated
with check (owner_id = auth.uid() and public.is_active_account() and public.is_feature_enabled('event_creation'));
drop policy "guests_insert_staff" on public.guests;
create policy "guests_insert_staff" on public.guests for insert to authenticated with check (
  public.is_feature_enabled('guest_sync') and public.can_manage_event_guests(event_id) and input_method = 'staff' and created_by = auth.uid()
);

create or replace function public.invite_event_staff(
  p_event_id uuid, p_email text, p_display_name text default '', p_role public.staff_role default 'staff', p_can_manage_guests boolean default true, p_can_export boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_email text := lower(trim(p_email));
begin
  if not public.is_feature_enabled('team_management') then raise exception 'FEATURE_DISABLED'; end if;
  if auth.uid() is null or not public.is_event_owner(p_event_id) then raise exception 'NOT_AUTHORIZED'; end if;
  if v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'INVALID_EMAIL'; end if;
  if char_length(p_display_name) > 120 then raise exception 'NAME_TOO_LONG'; end if;
  insert into public.event_staff(event_id, invited_email, display_name, role, status, can_manage_guests, can_export, invited_by)
  values (p_event_id, v_email, left(trim(p_display_name), 120), p_role, 'invited', p_can_manage_guests, p_can_export, auth.uid())
  on conflict (event_id, invited_email) do update set display_name = excluded.display_name, role = excluded.role, status = 'invited', user_id = null,
    can_manage_guests = excluded.can_manage_guests, can_export = excluded.can_export, invited_by = auth.uid(), invited_at = now(), accepted_at = null
  returning id into v_id;
  return v_id;
end;
$$;

drop policy "event_staff_insert_owner" on public.event_staff;
create policy "event_staff_insert_owner" on public.event_staff for insert to authenticated
with check (public.is_feature_enabled('team_management') and public.is_event_owner(event_id) and invited_by = auth.uid());
drop policy "event_staff_update_owner" on public.event_staff;
create policy "event_staff_update_owner" on public.event_staff for update to authenticated
using (public.is_feature_enabled('team_management') and public.is_event_owner(event_id))
with check (public.is_feature_enabled('team_management') and public.is_event_owner(event_id));
drop policy "event_staff_delete_owner" on public.event_staff;
create policy "event_staff_delete_owner" on public.event_staff for delete to authenticated
using (public.is_feature_enabled('team_management') and public.is_event_owner(event_id));

-- One deduplicated row per sanitized error fingerprint. No guest form payloads or credentials.
create table public.error_reports (
  fingerprint text primary key check (fingerprint ~ '^[0-9a-f]{64}$'),
  error_name text not null check (char_length(error_name) <= 120),
  message text not null check (char_length(message) <= 600),
  stack text check (stack is null or char_length(stack) <= 5000),
  route text not null default '/' check (char_length(route) <= 240),
  platform text not null check (platform in ('web', 'pwa', 'android')),
  source text not null default 'window' check (char_length(source) <= 40),
  app_version text not null default 'unknown' check (char_length(app_version) <= 50),
  occurrences bigint not null default 1 check (occurrences > 0),
  status text not null default 'open' check (status in ('open', 'resolved')),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  github_issue_number bigint,
  github_issue_url text,
  github_sync_status text not null default 'pending' check (github_sync_status in ('pending', 'linked', 'failed', 'not_configured')),
  github_sync_error text check (github_sync_error is null or char_length(github_sync_error) <= 80),
  updated_at timestamptz not null default now()
);
create index error_reports_status_seen_idx on public.error_reports(status, last_seen_at desc);
alter table public.error_reports enable row level security;
create policy "error_reports_admin_select" on public.error_reports for select to authenticated using (public.is_platform_admin());
revoke all on public.error_reports from anon;
revoke insert, update, delete on public.error_reports from authenticated;
grant select on public.error_reports to authenticated;
grant select, insert, update, delete on public.error_reports to service_role;

create or replace function public.record_error_report(
  p_fingerprint text, p_error_name text, p_message text, p_stack text, p_route text,
  p_platform text, p_source text, p_app_version text
)
returns public.error_reports language plpgsql security definer set search_path = '' as $$
declare v_report public.error_reports;
begin
  if not public.is_feature_enabled('error_reporting') then raise exception 'FEATURE_DISABLED'; end if;
  if p_fingerprint !~ '^[0-9a-f]{64}$' or char_length(p_error_name) not between 1 and 120
    or char_length(p_message) not between 1 and 600 or char_length(coalesce(p_stack, '')) > 5000
    or char_length(p_route) > 240 or p_platform not in ('web', 'pwa', 'android')
    or char_length(p_source) > 40 or char_length(p_app_version) > 50 then raise exception 'INVALID_ERROR_REPORT'; end if;
  insert into public.error_reports(fingerprint, error_name, message, stack, route, platform, source, app_version)
  values (p_fingerprint, p_error_name, p_message, nullif(p_stack, ''), coalesce(nullif(p_route, ''), '/'), p_platform, p_source, p_app_version)
  on conflict (fingerprint) do update set occurrences = public.error_reports.occurrences + 1,
    last_seen_at = now(), updated_at = now(), status = 'open', message = excluded.message,
    stack = excluded.stack, app_version = excluded.app_version, source = excluded.source,
    github_sync_status = case when public.error_reports.github_issue_number is null then 'pending' else 'linked' end
  returning * into v_report;
  return v_report;
end;
$$;

create or replace function public.mark_error_github(p_fingerprint text, p_status text, p_issue_number bigint default null, p_issue_url text default null, p_error_code text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('pending', 'linked', 'failed', 'not_configured') then raise exception 'INVALID_GITHUB_STATUS'; end if;
  update public.error_reports set github_sync_status = p_status,
    github_issue_number = case when p_status = 'linked' then p_issue_number else github_issue_number end,
    github_issue_url = case when p_status = 'linked' then p_issue_url else github_issue_url end,
    github_sync_error = left(p_error_code, 80), updated_at = now()
  where fingerprint = p_fingerprint;
end;
$$;

create or replace function public.list_error_reports(p_limit integer default 100)
returns setof public.error_reports language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_limit < 1 or p_limit > 200 then raise exception 'INVALID_LIMIT'; end if;
  return query select * from public.error_reports order by status desc, last_seen_at desc limit p_limit;
end;
$$;

create or replace function public.set_error_report_state(p_fingerprint text, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_status not in ('open', 'resolved') then raise exception 'INVALID_ERROR_STATE'; end if;
  update public.error_reports set status = p_status, updated_at = now() where fingerprint = p_fingerprint;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (auth.uid(), 'platform.error_state_changed', 'error_report', p_fingerprint, jsonb_build_object('status', p_status));
end;
$$;

revoke all on function public.is_feature_enabled(text) from public, anon;
revoke all on function public.get_my_feature_flags(), public.get_my_entitlement() from public, anon;
revoke all on function public.default_theme_for_event(public.event_type), public.is_valid_theme_for_event(text, public.event_type) from public, anon;
revoke all on function public.set_event_theme(uuid, text), public.protect_event_theme_write() from public, anon;
revoke all on function public.has_premium_entitlement(uuid) from public, anon, authenticated;
revoke all on function public.get_accessible_event_themes() from public, anon;
revoke all on function public.resolve_event_theme(uuid) from public, anon, authenticated;
revoke all on function public.set_platform_feature(text, boolean) from public, anon;
revoke all on function public.list_platform_feature_flags() from public, anon;
revoke all on function public.set_account_entitlement(uuid, text, text, timestamptz) from public, anon;
revoke all on function public.record_error_report(text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.mark_error_github(text, text, bigint, text, text) from public, anon, authenticated;
revoke all on function public.list_error_reports(integer) from public, anon;
revoke all on function public.set_error_report_state(text, text) from public, anon;
grant execute on function public.is_feature_enabled(text), public.get_my_feature_flags(), public.get_my_entitlement(),
  public.default_theme_for_event(public.event_type), public.is_valid_theme_for_event(text, public.event_type), public.get_accessible_event_themes(),
  public.set_event_theme(uuid, text), public.list_platform_feature_flags(), public.set_platform_feature(text, boolean),
  public.set_account_entitlement(uuid, text, text, timestamptz), public.list_error_reports(integer), public.set_error_report_state(text, text) to authenticated;
grant execute on function public.has_premium_entitlement(uuid), public.resolve_event_theme(uuid), public.is_feature_enabled(text),
  public.record_error_report(text, text, text, text, text, text, text, text),
  public.mark_error_github(text, text, bigint, text, text) to service_role;
