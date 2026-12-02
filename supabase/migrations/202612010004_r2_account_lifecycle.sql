-- R2 migration support, suspended-account enforcement, and 30-day deletion lifecycle.
-- New media objects live in Cloudflare R2; legacy Supabase Storage is purged by Worker.

create type public.account_deletion_status as enum ('scheduled', 'processing', 'failed', 'completed', 'cancelled');

create table public.account_deletions (
  user_id uuid primary key,
  status public.account_deletion_status not null default 'scheduled',
  requested_at timestamptz not null default now(),
  purge_after timestamptz not null,
  next_attempt_at timestamptz not null,
  media_purged_at timestamptz,
  completed_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  last_error_code text check (last_error_code is null or char_length(last_error_code) <= 64),
  updated_at timestamptz not null default now()
);

create index account_deletions_due_idx on public.account_deletions(status, next_attempt_at, purge_after);
alter table public.account_deletions enable row level security;
create policy "account_deletions_select_self_or_admin" on public.account_deletions
for select to authenticated using (user_id = auth.uid() or public.is_platform_admin());
revoke all on public.account_deletions from anon;
revoke insert, update, delete on public.account_deletions from authenticated;
grant select on public.account_deletions to authenticated;
grant select, insert, update, delete on public.account_deletions to service_role;

-- Suspension must block every tenant capability, not only platform administration.
create or replace function public.is_active_account()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.account_status = 'active' from public.profiles p where p.id = auth.uid()), false);
$$;

create or replace function public.is_event_owner(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (public.is_active_account() and coalesce((select e.owner_id = auth.uid() from public.events e where e.id = p_event_id), false))
    or public.is_platform_admin();
$$;

create or replace function public.can_access_event(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_event_owner(p_event_id) or (public.is_active_account() and exists (
    select 1 from public.event_staff es
    where es.event_id = p_event_id and es.user_id = auth.uid() and es.status = 'active'
  ));
$$;

create or replace function public.can_manage_event_guests(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_event_owner(p_event_id) or (public.is_active_account() and exists (
    select 1 from public.event_staff es
    where es.event_id = p_event_id and es.user_id = auth.uid() and es.status = 'active' and es.can_manage_guests
  ));
$$;

create or replace function public.can_export_event(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_event_owner(p_event_id) or (public.is_active_account() and exists (
    select 1 from public.event_staff es
    where es.event_id = p_event_id and es.user_id = auth.uid() and es.status = 'active' and es.can_export
  ));
$$;

drop policy "events_insert_owner" on public.events;
create policy "events_insert_owner" on public.events for insert to authenticated
with check (owner_id = auth.uid() and public.is_active_account());

drop policy "profiles_update_self_or_admin" on public.profiles;
create policy "profiles_update_active_self_or_admin" on public.profiles for update to authenticated
using (public.is_active_account() and (id = auth.uid() or public.is_platform_admin()))
with check (public.is_active_account() and (id = auth.uid() or public.is_platform_admin()));
drop policy "event_staff_select_owner_or_self" on public.event_staff;
create policy "event_staff_select_owner_or_self" on public.event_staff for select to authenticated
using (public.is_active_account() and (public.is_event_owner(event_id) or user_id = auth.uid()));
drop policy "audit_logs_select_owner_or_admin" on public.audit_logs;
create policy "audit_logs_select_owner_or_admin" on public.audit_logs for select to authenticated
using (public.is_active_account() and (owner_id = auth.uid() or public.is_platform_admin()));
drop policy "subscriptions_select_owner_or_admin" on public.subscriptions;
create policy "subscriptions_select_owner_or_admin" on public.subscriptions for select to authenticated
using (public.is_active_account() and (owner_id = auth.uid() or public.is_platform_admin()));

create or replace function public.accept_pending_invitations()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer; v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if auth.uid() is null or v_email = '' then raise exception 'NOT_AUTHENTICATED'; end if;
  if not public.is_active_account() then return 0; end if;
  update public.event_staff es set user_id = auth.uid(), status = 'active', accepted_at = now()
  where es.invited_email = v_email and es.status = 'invited' and (es.user_id is null or es.user_id = auth.uid());
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.is_active_account() from public, anon;
grant execute on function public.is_active_account() to authenticated;

drop function public.list_platform_users(integer, integer);
create function public.list_platform_users(p_limit integer default 100, p_offset integer default 0)
returns table(id uuid, full_name text, account_status public.account_status, is_platform_admin boolean, created_at timestamptz, event_count bigint, guest_entry_count bigint, purge_after timestamptz, deletion_status public.account_deletion_status)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'INVALID_PAGINATION'; end if;
  return query
    select p.id, p.full_name, p.account_status, p.is_platform_admin, p.created_at,
      count(distinct e.id) as event_count, count(g.id) as guest_entry_count, d.purge_after, d.status as deletion_status
    from public.profiles p
    left join public.events e on e.owner_id = p.id
    left join public.guests g on g.event_id = e.id
    left join public.account_deletions d on d.user_id = p.id
    group by p.id, d.purge_after, d.status order by p.created_at desc limit p_limit offset p_offset;
end;
$$;
revoke all on function public.list_platform_users(integer, integer) from public, anon;
grant execute on function public.list_platform_users(integer, integer) to authenticated;

-- A verified user may schedule only their own deletion. Existing outbox must be
-- synchronized by the client first; the server cannot inspect a device's outbox.
create or replace function public.request_account_deletion()
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_existing public.account_deletions; v_purge_after timestamptz;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if public.is_platform_admin() then raise exception 'PLATFORM_ADMIN_REQUIRES_MANUAL_OFFBOARDING'; end if;
  select * into v_existing from public.account_deletions where user_id = auth.uid();
  if found and v_existing.status in ('processing', 'failed', 'completed') then raise exception 'PURGE_ALREADY_STARTED'; end if;
  v_purge_after := now() + interval '30 days';
  update public.profiles set account_status = 'suspended' where id = auth.uid();
  insert into public.account_deletions(user_id, status, purge_after, next_attempt_at)
  values (auth.uid(), 'scheduled', v_purge_after, v_purge_after)
  on conflict (user_id) do update set status = 'scheduled', requested_at = now(), purge_after = excluded.purge_after,
    next_attempt_at = excluded.next_attempt_at, media_purged_at = null, completed_at = null, last_error_code = null, updated_at = now()
  returning purge_after into v_purge_after;
  return v_purge_after;
end;
$$;

create or replace function public.set_platform_account_status(p_user_id uuid, p_status public.account_status)
returns void language plpgsql security definer set search_path = '' as $$
declare v_existing public.account_deletions; v_target_admin boolean;
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_user_id = auth.uid() and p_status = 'suspended' then raise exception 'CANNOT_SUSPEND_SELF'; end if;
  select p.is_platform_admin into v_target_admin from public.profiles p where p.id = p_user_id;
  if not found then raise exception 'ACCOUNT_NOT_FOUND'; end if;
  select * into v_existing from public.account_deletions where user_id = p_user_id;
  if p_status = 'suspended' then
    if v_target_admin then raise exception 'PLATFORM_ADMIN_REQUIRES_MANUAL_OFFBOARDING'; end if;
    if found and v_existing.status in ('processing', 'failed', 'completed') then raise exception 'PURGE_ALREADY_STARTED'; end if;
    update public.profiles set account_status = 'suspended' where id = p_user_id;
    insert into public.account_deletions(user_id, status, purge_after, next_attempt_at)
    values (p_user_id, 'scheduled', now() + interval '30 days', now() + interval '30 days')
    on conflict (user_id) do update set status = 'scheduled', requested_at = now(), purge_after = now() + interval '30 days',
      next_attempt_at = excluded.purge_after, media_purged_at = null, completed_at = null, last_error_code = null, updated_at = now();
  else
    if found and v_existing.status in ('processing', 'failed') then raise exception 'PURGE_ALREADY_STARTED'; end if;
    update public.profiles set account_status = 'active' where id = p_user_id;
    update public.account_deletions set status = 'cancelled', next_attempt_at = 'infinity'::timestamptz,
      last_error_code = null, updated_at = now() where user_id = p_user_id and status = 'scheduled';
  end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (auth.uid(), 'platform.account_status_changed', 'profile', p_user_id::text, jsonb_build_object('status', p_status));
end;
$$;

-- Worker-only atomic claim. A stale processing job can be recovered after 15 minutes.
create or replace function public.claim_account_deletions(p_limit integer default 10)
returns table(user_id uuid, attempts integer) language plpgsql security definer set search_path = '' as $$
begin
  if p_limit < 1 or p_limit > 50 then raise exception 'INVALID_LIMIT'; end if;
  return query
  with due as (
    select d.user_id from public.account_deletions d
    where ((d.status in ('scheduled', 'failed') and d.next_attempt_at <= now())
      or (d.status = 'processing' and d.updated_at < now() - interval '15 minutes'))
    order by d.next_attempt_at for update skip locked limit p_limit
  ), claimed as (
    update public.account_deletions d set status = 'processing', attempts = d.attempts + 1,
      updated_at = now(), last_error_code = null
    from due where d.user_id = due.user_id returning d.user_id, d.attempts
  ) select claimed.user_id, claimed.attempts from claimed;
end;
$$;

create or replace function public.mark_account_media_purged(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.account_deletions set media_purged_at = coalesce(media_purged_at, now()),
    next_attempt_at = now(), updated_at = now()
  where user_id = p_user_id and status in ('processing', 'failed');
  if not found then raise exception 'DELETION_JOB_NOT_CLAIMED'; end if;
end;
$$;

create or replace function public.fail_account_purge(p_user_id uuid, p_error_code text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.account_deletions set status = 'failed', last_error_code = left(p_error_code, 64),
    next_attempt_at = now() + (least(3600, 60 * power(2, least(attempts, 6))) || ' seconds')::interval,
    updated_at = now()
  where user_id = p_user_id and status = 'processing';
  if not found then raise exception 'DELETION_JOB_NOT_PROCESSING'; end if;
end;
$$;

-- Called only after Worker verified R2 and legacy Supabase Storage are empty.
-- The deletion tombstone has no FK and survives Auth/profile deletion.
create or replace function public.complete_account_purge(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_job public.account_deletions; v_status public.account_status;
begin
  select * into v_job from public.account_deletions where user_id = p_user_id for update;
  if not found then raise exception 'DELETION_JOB_NOT_FOUND'; end if;
  if v_job.status = 'completed' then return; end if;
  if v_job.status not in ('processing', 'failed') or v_job.media_purged_at is null then raise exception 'MEDIA_NOT_VERIFIED'; end if;
  select p.account_status into v_status from public.profiles p where p.id = p_user_id;
  if v_status = 'active' then raise exception 'CANNOT_PURGE_ACTIVE_ACCOUNT'; end if;

  -- Preserve other tenants' audit evidence while removing this actor reference.
  update public.audit_logs set actor_id = null
  where actor_id = p_user_id and owner_id is distinct from p_user_id;
  delete from public.audit_logs where owner_id = p_user_id
    or (entity_type = 'profile' and entity_id = p_user_id::text);
  delete from public.event_staff where user_id = p_user_id;
  delete from public.profiles where id = p_user_id;
  delete from auth.users where id = p_user_id;

  update public.account_deletions set status = 'completed', completed_at = now(),
    next_attempt_at = 'infinity'::timestamptz, last_error_code = null, updated_at = now()
  where user_id = p_user_id;
end;
$$;

revoke all on function public.request_account_deletion() from public, anon;
revoke all on function public.claim_account_deletions(integer) from public, anon, authenticated;
revoke all on function public.mark_account_media_purged(uuid) from public, anon, authenticated;
revoke all on function public.fail_account_purge(uuid, text) from public, anon, authenticated;
revoke all on function public.complete_account_purge(uuid) from public, anon, authenticated;
grant execute on function public.request_account_deletion() to authenticated;
grant execute on function public.claim_account_deletions(integer), public.mark_account_media_purged(uuid),
  public.fail_account_purge(uuid, text), public.complete_account_purge(uuid) to service_role;
