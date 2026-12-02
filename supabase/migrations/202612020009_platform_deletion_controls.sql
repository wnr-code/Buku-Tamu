-- Super Admin event listing, audited event deletion, and immediate account-purge scheduling.
-- Media objects are removed and verified by Cloudflare Worker before event deletion.

create or replace function public.list_platform_events(
  p_owner_id uuid default null,
  p_limit integer default 100,
  p_offset integer default 0
)
returns table(
  id uuid,
  owner_id uuid,
  owner_name text,
  name text,
  public_slug text,
  event_type public.event_type,
  starts_at timestamptz,
  status public.event_status,
  guest_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'INVALID_PAGINATION'; end if;
  return query
    select e.id, e.owner_id, p.full_name, e.name, e.public_slug, e.event_type, e.starts_at, e.status,
      (select count(*) from public.guests g where g.event_id = e.id) as guest_count
    from public.events e
    join public.profiles p on p.id = e.owner_id
    where p_owner_id is null or e.owner_id = p_owner_id
    order by e.starts_at desc, e.id
    limit p_limit offset p_offset;
end;
$$;

-- Called with the administrator JWT only after Worker has verified both object
-- stores empty. The audit row deliberately uses plain UUID references.
create or replace function public.delete_platform_event(p_event_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_event public.events;
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found then raise exception 'EVENT_NOT_FOUND'; end if;
  insert into public.audit_logs(owner_id, event_id, actor_id, action, entity_type, entity_id, summary)
  values (v_event.owner_id, v_event.id, auth.uid(), 'platform.event_deleted', 'event', v_event.id::text,
    jsonb_build_object('name', v_event.name, 'slug', v_event.public_slug));
  delete from public.events e where e.id = p_event_id;
end;
$$;

-- A due/immediate purge is irreversible even before Worker claims it. Keep the
-- existing 30-day cancellation window, but do not let older RPCs postpone it.
create or replace function public.request_account_deletion()
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_existing public.account_deletions; v_purge_after timestamptz;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if public.is_platform_admin() then raise exception 'PLATFORM_ADMIN_REQUIRES_MANUAL_OFFBOARDING'; end if;
  select * into v_existing from public.account_deletions where user_id = auth.uid();
  if found and (v_existing.status in ('processing', 'failed', 'completed')
    or (v_existing.status = 'scheduled' and v_existing.purge_after <= now())) then
    raise exception 'PURGE_ALREADY_STARTED';
  end if;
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
  select * into v_existing from public.account_deletions d where d.user_id = p_user_id;
  if found and (v_existing.status in ('processing', 'failed', 'completed')
    or (v_existing.status = 'scheduled' and v_existing.purge_after <= now())) then
    raise exception 'PURGE_ALREADY_STARTED';
  end if;
  if p_status = 'suspended' then
    if v_target_admin then raise exception 'PLATFORM_ADMIN_REQUIRES_MANUAL_OFFBOARDING'; end if;
    update public.profiles set account_status = 'suspended' where id = p_user_id;
    insert into public.account_deletions(user_id, status, purge_after, next_attempt_at)
    values (p_user_id, 'scheduled', now() + interval '30 days', now() + interval '30 days')
    on conflict (user_id) do update set status = 'scheduled', requested_at = now(), purge_after = now() + interval '30 days',
      next_attempt_at = excluded.purge_after, media_purged_at = null, completed_at = null, last_error_code = null, updated_at = now();
  else
    update public.profiles set account_status = 'active' where id = p_user_id;
    update public.account_deletions set status = 'cancelled', next_attempt_at = 'infinity'::timestamptz,
      last_error_code = null, updated_at = now() where user_id = p_user_id and status = 'scheduled';
  end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (auth.uid(), 'platform.account_status_changed', 'profile', p_user_id::text, jsonb_build_object('status', p_status));
end;
$$;

-- Suspend and enqueue immediately. Existing Worker lifecycle performs verified
-- R2/legacy media cleanup before deleting tenant data and the Supabase Auth user.
create or replace function public.schedule_platform_account_purge(p_user_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_target_admin boolean;
  v_existing public.account_deletions;
  v_purge_after timestamptz := now();
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_user_id = auth.uid() then raise exception 'CANNOT_PURGE_SELF'; end if;
  select p.is_platform_admin into v_target_admin from public.profiles p where p.id = p_user_id;
  if not found then raise exception 'ACCOUNT_NOT_FOUND'; end if;
  if v_target_admin then raise exception 'PLATFORM_ADMIN_REQUIRES_MANUAL_OFFBOARDING'; end if;
  select * into v_existing from public.account_deletions d where d.user_id = p_user_id;
  if found and (v_existing.status in ('processing', 'failed', 'completed')
    or (v_existing.status = 'scheduled' and v_existing.purge_after <= now())) then
    raise exception 'PURGE_ALREADY_STARTED';
  end if;

  update public.profiles set account_status = 'suspended', updated_at = now() where id = p_user_id;
  insert into public.account_deletions(user_id, status, purge_after, next_attempt_at)
  values (p_user_id, 'scheduled', v_purge_after, v_purge_after)
  on conflict (user_id) do update set status = 'scheduled', requested_at = now(), purge_after = excluded.purge_after,
    next_attempt_at = excluded.next_attempt_at, media_purged_at = null, completed_at = null,
    last_error_code = null, updated_at = now();

  -- Platform-owned evidence survives the target tenant's privacy erasure.
  insert into public.audit_logs(owner_id, actor_id, action, entity_type, entity_id, summary)
  values (null, auth.uid(), 'platform.account_purge_scheduled', 'platform_account', p_user_id::text,
    jsonb_build_object('immediate', true));
  return v_purge_after;
end;
$$;

revoke all on function public.list_platform_events(uuid, integer, integer) from public, anon;
revoke all on function public.delete_platform_event(uuid) from public, anon;
revoke all on function public.schedule_platform_account_purge(uuid) from public, anon;
grant execute on function public.list_platform_events(uuid, integer, integer) to authenticated;
grant execute on function public.delete_platform_event(uuid) to authenticated;
grant execute on function public.schedule_platform_account_purge(uuid) to authenticated;
