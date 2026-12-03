-- Per-account Super Admin configuration: effective event quota and feature overrides.
-- Global flags always remain the platform-wide kill switch; account overrides can only
-- disable a feature or enable it while its global master flag is enabled.

alter table public.subscriptions
  add column event_limit_override integer
  check (event_limit_override is null or event_limit_override between 1 and 10000);

create table public.account_feature_overrides (
  owner_id uuid not null references public.profiles(id) on delete cascade,
  feature_key text not null check (feature_key in (
    'theme_gallery', 'premium_themes', 'guest_export', 'team_management',
    'event_creation', 'guest_sync', 'public_submissions'
  )),
  enabled boolean not null,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (owner_id, feature_key)
);
alter table public.account_feature_overrides enable row level security;
create policy account_feature_overrides_admin_all on public.account_feature_overrides for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());
revoke all on public.account_feature_overrides from public, anon, authenticated, service_role;

create or replace function public.is_feature_enabled_for_user(p_owner_id uuid, p_feature text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_override boolean;
begin
  if p_owner_id is null or p_feature is null or p_feature not in (
    'theme_gallery', 'premium_themes', 'guest_export', 'team_management',
    'event_creation', 'guest_sync', 'public_submissions'
  ) then return false; end if;
  if auth.uid() is not null and p_owner_id <> auth.uid() and not public.is_platform_admin() then return false; end if;
  if not public.is_feature_enabled(p_feature) then return false; end if;
  select o.enabled into v_override from public.account_feature_overrides o
  where o.owner_id = p_owner_id and o.feature_key = p_feature;
  return coalesce(v_override, true);
end;
$$;

create or replace function public.is_feature_enabled_for_event(p_event_id uuid, p_feature text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select public.is_feature_enabled(p_feature) and coalesce(o.enabled, true)
    from public.events e
    left join public.account_feature_overrides o on o.owner_id = e.owner_id and o.feature_key = p_feature
    where e.id = p_event_id
      and p_feature in ('theme_gallery', 'premium_themes', 'guest_export', 'team_management', 'event_creation', 'guest_sync', 'public_submissions')
      and (auth.uid() is null or public.can_access_event(e.id))
  ), false);
$$;

create or replace function public.get_account_event_limit(p_owner_id uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select case
    when s.event_limit_override is not null then s.event_limit_override
    when public.has_active_paid_entitlement(p_owner_id) then null
    else 2
  end
  from (select 1) as anchor
  left join public.subscriptions s on s.owner_id = p_owner_id;
$$;

create or replace function public.get_my_feature_flags()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  return jsonb_build_object(
    'theme_gallery', public.is_feature_enabled_for_user(auth.uid(), 'theme_gallery'),
    'premium_themes', public.is_feature_enabled_for_user(auth.uid(), 'premium_themes'),
    'guest_export', public.is_feature_enabled_for_user(auth.uid(), 'guest_export'),
    'team_management', public.is_feature_enabled_for_user(auth.uid(), 'team_management'),
    'event_creation', public.is_feature_enabled_for_user(auth.uid(), 'event_creation'),
    'guest_sync', public.is_feature_enabled_for_user(auth.uid(), 'guest_sync'),
    'public_submissions', public.is_feature_enabled_for_user(auth.uid(), 'public_submissions'),
    'error_reporting', public.is_feature_enabled('error_reporting')
  );
end;
$$;

create or replace function public.has_premium_entitlement(p_owner_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_feature_enabled('premium_themes')
    and coalesce((select o.enabled from public.account_feature_overrides o
      where o.owner_id = p_owner_id and o.feature_key = 'premium_themes'), true)
    and (
      exists(select 1 from public.subscriptions s where s.owner_id = p_owner_id and s.plan_code = 'premium'
        and s.status in ('active', 'trialing') and (s.current_period_ends_at is null or s.current_period_ends_at > now()))
      or exists(select 1 from public.entitlement_grants g where g.owner_id = p_owner_id and g.status = 'active'
        and g.starts_at <= now() and (g.expires_at is null or g.expires_at > now()))
      or exists(select 1 from public.profiles p where p.id = p_owner_id and p.is_platform_admin and p.account_status = 'active')
    );
$$;

create or replace function public.get_my_entitlement()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_subscription public.subscriptions;
  v_grant_end timestamptz;
  v_subscription_end timestamptz;
  v_period_end timestamptz;
  v_lifetime boolean;
  v_premium boolean;
  v_paid boolean;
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
    'eventLimit', public.get_account_event_limit(auth.uid()),
    'eventLimitOverride', v_subscription.event_limit_override,
    'currentPeriodEndsAt', case when v_paid then case when v_lifetime then null else v_period_end end
      else coalesce(v_subscription.current_period_ends_at, v_grant_end) end,
    'verifiedAt', now()
  );
end;
$$;

create or replace function public.create_owned_event(
  p_id uuid, p_name text, p_event_type public.event_type, p_organizer text,
  p_starts_at timestamptz, p_location text, p_description text,
  p_public_slug text, p_self_service_enabled boolean, p_theme_id text
) returns public.events language plpgsql volatile security definer set search_path = '' as $$
declare v_owner uuid := auth.uid(); v_limit integer; v_count integer; v_event public.events;
begin
  if v_owner is null or not public.is_active_account() then raise exception 'NOT_AUTHORIZED'; end if;
  if not public.is_feature_enabled_for_user(v_owner, 'event_creation') then raise exception 'FEATURE_DISABLED'; end if;
  if p_id is null or length(trim(p_name)) < 2 or length(p_name) > 180 or length(p_public_slug) > 180 then raise exception 'INVALID_EVENT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 610202));
  v_limit := public.get_account_event_limit(v_owner);
  select count(*) into v_count from public.events e where e.owner_id = v_owner;
  if v_limit is not null and v_count >= v_limit then raise exception 'ACCOUNT_EVENT_LIMIT_REACHED'; end if;
  insert into public.events(id, owner_id, name, event_type, organizer, starts_at, location, description, public_slug, self_service_enabled, theme_id)
  values (p_id, v_owner, trim(p_name), p_event_type, trim(p_organizer), p_starts_at, trim(p_location), trim(p_description), p_public_slug, coalesce(p_self_service_enabled, true), p_theme_id)
  returning * into v_event;
  return v_event;
end;
$$;

create or replace function public.set_event_theme(p_event_id uuid, p_theme_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_event public.events;
begin
  if auth.uid() is null or not public.is_active_account() or not public.is_event_owner(p_event_id) then raise exception 'NOT_AUTHORIZED'; end if;
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found then raise exception 'EVENT_NOT_FOUND'; end if;
  if not public.is_feature_enabled_for_user(v_event.owner_id, 'theme_gallery') then raise exception 'FEATURE_DISABLED'; end if;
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

create or replace function public.can_export_event(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_feature_enabled_for_event(p_event_id, 'guest_export') and (
    public.is_event_owner(p_event_id) or (public.is_active_account() and exists (
      select 1 from public.event_staff es where es.event_id = p_event_id and es.user_id = auth.uid()
        and es.status = 'active' and es.can_export
    ))
  );
$$;

create or replace function public.invite_event_staff(
  p_event_id uuid, p_email text, p_display_name text default '', p_role public.staff_role default 'staff',
  p_can_manage_guests boolean default true, p_can_export boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_email text := lower(trim(p_email));
begin
  if not public.is_feature_enabled_for_event(p_event_id, 'team_management') then raise exception 'FEATURE_DISABLED'; end if;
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

create or replace function public.search_platform_users(p_query text default '', p_limit integer default 25, p_offset integer default 0)
returns table(
  id uuid, full_name text, email text, account_status public.account_status, is_platform_admin boolean,
  created_at timestamptz, event_count bigint, guest_entry_count bigint, purge_after timestamptz, deletion_status text,
  plan_code text, subscription_status text, current_period_ends_at timestamptz,
  event_limit_override integer, effective_event_limit integer, total_count bigint
) language plpgsql stable security definer set search_path = '' as $$
declare v_query text := lower(trim(coalesce(p_query, '')));
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 or char_length(v_query) > 120 then
    raise exception 'INVALID_PAGINATION_OR_QUERY';
  end if;
  return query
    with user_metrics as (
      select e.owner_id, count(distinct e.id)::bigint as event_count, count(g.id)::bigint as guest_entry_count
      from public.events e left join public.guests g on g.event_id = e.id group by e.owner_id
    ), matched as (
      select p.id, p.full_name, coalesce(u.email, '')::text as email, p.account_status, p.is_platform_admin, p.created_at,
        coalesce(m.event_count, 0)::bigint as event_count, coalesce(m.guest_entry_count, 0)::bigint as guest_entry_count,
        d.purge_after, d.status::text as deletion_status, coalesce(s.plan_code, 'free') as plan_code,
        coalesce(s.status, 'active') as subscription_status, s.current_period_ends_at,
        s.event_limit_override, public.get_account_event_limit(p.id) as effective_event_limit
      from public.profiles p
      join auth.users u on u.id = p.id
      left join user_metrics m on m.owner_id = p.id
      left join public.account_deletions d on d.user_id = p.id
      left join public.subscriptions s on s.owner_id = p.id
      where v_query = '' or p.id::text like '%' || v_query || '%'
        or lower(p.full_name) like '%' || v_query || '%'
        or lower(coalesce(u.email, '')) like '%' || v_query || '%'
    )
    select m.id, m.full_name, m.email, m.account_status, m.is_platform_admin, m.created_at,
      m.event_count, m.guest_entry_count, m.purge_after, m.deletion_status, m.plan_code,
      m.subscription_status, m.current_period_ends_at, m.event_limit_override,
      m.effective_event_limit, count(*) over()::bigint
    from matched m order by m.created_at desc, m.id limit p_limit offset p_offset;
end;
$$;

create or replace function public.get_platform_user_configuration(p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if not exists(select 1 from public.profiles p where p.id = p_user_id and not p.is_platform_admin) then
    raise exception 'ACCOUNT_NOT_FOUND_OR_PROTECTED';
  end if;
  return (
    select jsonb_build_object(
      'full_name', p.full_name,
      'plan_code', coalesce(s.plan_code, 'free'),
      'status', coalesce(s.status, 'active'),
      'current_period_ends_at', s.current_period_ends_at,
      'event_limit_override', s.event_limit_override,
      'feature_overrides', coalesce((
        select jsonb_object_agg(o.feature_key, o.enabled)
        from public.account_feature_overrides o where o.owner_id = p.id
      ), '{}'::jsonb)
    )
    from public.profiles p
    left join public.subscriptions s on s.owner_id = p.id
    where p.id = p_user_id
  );
end;
$$;

create or replace function public.set_platform_user_configuration(
  p_user_id uuid, p_full_name text, p_plan_code text, p_status text default 'active',
  p_current_period_ends_at timestamptz default null, p_event_limit_override integer default null,
  p_feature_overrides jsonb default '{}'::jsonb
) returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_target_admin boolean;
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_user_id is null or p_plan_code is null or p_plan_code not in ('free', 'pro', 'premium')
    or p_status is null or p_status not in ('active', 'trialing', 'past_due', 'cancelled')
    or p_full_name is null or char_length(trim(p_full_name)) < 1 or char_length(trim(p_full_name)) > 120
    or (p_event_limit_override is not null and p_event_limit_override not between 1 and 10000) then
    raise exception 'INVALID_ACCOUNT_CONFIGURATION';
  end if;
  if p_feature_overrides is null or jsonb_typeof(p_feature_overrides) <> 'object' or length(p_feature_overrides::text) > 2000 then
    raise exception 'INVALID_ACCOUNT_CONFIGURATION';
  end if;
  if exists(select 1 from jsonb_each(p_feature_overrides) as item(key, value)
    where item.key not in ('theme_gallery', 'premium_themes', 'guest_export', 'team_management', 'event_creation', 'guest_sync', 'public_submissions')
      or jsonb_typeof(item.value) not in ('boolean', 'null')) then
    raise exception 'INVALID_ACCOUNT_CONFIGURATION';
  end if;
  select p.is_platform_admin into v_target_admin from public.profiles p where p.id = p_user_id for update;
  if not found then raise exception 'ACCOUNT_NOT_FOUND'; end if;
  if v_target_admin then raise exception 'PLATFORM_ADMIN_CONFIGURATION_PROTECTED'; end if;
  update public.profiles set full_name = trim(p_full_name), updated_at = now() where id = p_user_id;
  insert into public.subscriptions(owner_id, plan_code, status, current_period_ends_at, event_limit_override, updated_at)
  values (p_user_id, p_plan_code, p_status, p_current_period_ends_at, p_event_limit_override, now())
  on conflict (owner_id) do update set plan_code = excluded.plan_code, status = excluded.status,
    current_period_ends_at = excluded.current_period_ends_at, event_limit_override = excluded.event_limit_override, updated_at = now();
  delete from public.account_feature_overrides where owner_id = p_user_id;
  insert into public.account_feature_overrides(owner_id, feature_key, enabled, updated_by, updated_at)
  select p_user_id, item.key, (item.value #>> '{}')::boolean, auth.uid(), now()
  from jsonb_each(p_feature_overrides) as item(key, value)
  where jsonb_typeof(item.value) = 'boolean';
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (auth.uid(), 'platform.user_configuration_changed', 'profile', p_user_id::text,
    jsonb_build_object('nameChanged', true, 'plan', p_plan_code, 'subscriptionStatus', p_status,
      'currentPeriodEndsAt', p_current_period_ends_at, 'eventLimitOverride', p_event_limit_override,
      'featureOverrides', p_feature_overrides));
end;
$$;

create or replace function public.list_account_feature_overrides(p_user_id uuid)
returns table(feature_key text, override_enabled boolean, effective_enabled boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if not exists(select 1 from public.profiles p where p.id = p_user_id and not p.is_platform_admin) then
    raise exception 'ACCOUNT_NOT_FOUND_OR_PROTECTED';
  end if;
  return query
    select f.feature_key, o.enabled, public.is_feature_enabled_for_user(p_user_id, f.feature_key), o.updated_at
    from (values ('theme_gallery'), ('premium_themes'), ('guest_export'), ('team_management'),
      ('event_creation'), ('guest_sync'), ('public_submissions')) as f(feature_key)
    left join public.account_feature_overrides o on o.owner_id = p_user_id and o.feature_key = f.feature_key
    order by f.feature_key;
end;
$$;

create or replace function public.set_account_feature_override(p_user_id uuid, p_feature text, p_enabled boolean default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_feature is null or p_feature not in ('theme_gallery', 'premium_themes', 'guest_export', 'team_management',
    'event_creation', 'guest_sync', 'public_submissions') then raise exception 'INVALID_FEATURE'; end if;
  if not exists(select 1 from public.profiles p where p.id = p_user_id and not p.is_platform_admin) then
    raise exception 'ACCOUNT_NOT_FOUND_OR_PROTECTED';
  end if;
  if p_enabled is null then
    delete from public.account_feature_overrides where owner_id = p_user_id and feature_key = p_feature;
  else
    insert into public.account_feature_overrides(owner_id, feature_key, enabled, updated_by, updated_at)
    values (p_user_id, p_feature, p_enabled, auth.uid(), now())
    on conflict (owner_id, feature_key) do update set enabled = excluded.enabled, updated_by = auth.uid(), updated_at = now();
  end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (auth.uid(), 'platform.account_feature_changed', 'profile', p_user_id::text,
    jsonb_build_object('feature', p_feature, 'override', p_enabled));
end;
$$;

-- Global platform flags remain master kill switches, while owner-level rules are
-- enforced below the UI at the same RPC/RLS boundary as the related operation.
drop policy if exists events_insert_owner on public.events;
create policy events_insert_owner on public.events for insert to authenticated
with check (owner_id = auth.uid() and public.is_active_account() and public.is_feature_enabled_for_user(owner_id, 'event_creation'));

drop policy if exists guests_insert_staff on public.guests;
create policy guests_insert_staff on public.guests for insert to authenticated with check (
  public.is_feature_enabled_for_event(event_id, 'guest_sync')
  and public.can_manage_event_guests(event_id) and input_method = 'staff' and created_by = auth.uid()
);

drop policy if exists event_staff_insert_owner on public.event_staff;
create policy event_staff_insert_owner on public.event_staff for insert to authenticated
with check (public.is_feature_enabled_for_event(event_id, 'team_management') and public.is_event_owner(event_id) and invited_by = auth.uid());
drop policy if exists event_staff_update_owner on public.event_staff;
create policy event_staff_update_owner on public.event_staff for update to authenticated
using (public.is_feature_enabled_for_event(event_id, 'team_management') and public.is_event_owner(event_id))
with check (public.is_feature_enabled_for_event(event_id, 'team_management') and public.is_event_owner(event_id));
drop policy if exists event_staff_delete_owner on public.event_staff;
create policy event_staff_delete_owner on public.event_staff for delete to authenticated
using (public.is_feature_enabled_for_event(event_id, 'team_management') and public.is_event_owner(event_id));

revoke all on function public.is_feature_enabled_for_user(uuid, text) from public, anon;
revoke all on function public.is_feature_enabled_for_event(uuid, text) from public, anon;
revoke all on function public.get_account_event_limit(uuid) from public, anon, authenticated;
revoke all on function public.search_platform_users(text, integer, integer) from public, anon;
revoke all on function public.get_platform_user_configuration(uuid) from public, anon;
revoke all on function public.set_platform_user_configuration(uuid, text, text, text, timestamptz, integer, jsonb) from public, anon;
revoke all on function public.list_account_feature_overrides(uuid) from public, anon;
revoke all on function public.set_account_feature_override(uuid, text, boolean) from public, anon;
grant execute on function public.is_feature_enabled_for_user(uuid, text), public.is_feature_enabled_for_event(uuid, text) to authenticated;
grant execute on function public.search_platform_users(text, integer, integer),
  public.get_platform_user_configuration(uuid),
  public.set_platform_user_configuration(uuid, text, text, text, timestamptz, integer, jsonb),
  public.list_account_feature_overrides(uuid), public.set_account_feature_override(uuid, text, boolean) to authenticated;
grant execute on function public.is_feature_enabled_for_user(uuid, text), public.is_feature_enabled_for_event(uuid, text),
  public.get_account_event_limit(uuid) to service_role;
