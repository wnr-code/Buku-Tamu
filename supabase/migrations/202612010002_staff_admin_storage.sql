-- Staff invitation lifecycle, privileged admin APIs, and private event media.

create or replace function public.invite_event_staff(
  p_event_id uuid,
  p_email text,
  p_display_name text default '',
  p_role public.staff_role default 'staff',
  p_can_manage_guests boolean default true,
  p_can_export boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_email text := lower(trim(p_email));
begin
  if auth.uid() is null or not public.is_event_owner(p_event_id) then raise exception 'NOT_AUTHORIZED'; end if;
  if v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'INVALID_EMAIL'; end if;
  if char_length(p_display_name) > 120 then raise exception 'NAME_TOO_LONG'; end if;
  insert into public.event_staff(event_id, invited_email, display_name, role, status, can_manage_guests, can_export, invited_by)
  values (p_event_id, v_email, left(trim(p_display_name), 120), p_role, 'invited', p_can_manage_guests, p_can_export, auth.uid())
  on conflict (event_id, invited_email) do update set
    display_name = excluded.display_name, role = excluded.role, status = 'invited', user_id = null,
    can_manage_guests = excluded.can_manage_guests, can_export = excluded.can_export,
    invited_by = auth.uid(), invited_at = now(), accepted_at = null
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.accept_pending_invitations()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer; v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if auth.uid() is null or v_email = '' then raise exception 'NOT_AUTHENTICATED'; end if;
  update public.event_staff es set user_id = auth.uid(), status = 'active', accepted_at = now()
  where es.invited_email = v_email and es.status = 'invited' and (es.user_id is null or es.user_id = auth.uid());
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.get_platform_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'active_events', (select count(*) from public.events where status = 'active'),
    'entries_this_month', (select count(*) from public.guests where created_at >= date_trunc('month', now())),
    'attendees_this_month', (select coalesce(sum(attendee_count), 0) from public.guests where created_at >= date_trunc('month', now()))
  );
end;
$$;

create or replace function public.list_platform_users(p_limit integer default 100, p_offset integer default 0)
returns table(id uuid, full_name text, account_status public.account_status, is_platform_admin boolean, created_at timestamptz, event_count bigint, guest_entry_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'INVALID_PAGINATION'; end if;
  return query
    select p.id, p.full_name, p.account_status, p.is_platform_admin, p.created_at,
      count(distinct e.id) as event_count, count(g.id) as guest_entry_count
    from public.profiles p
    left join public.events e on e.owner_id = p.id
    left join public.guests g on g.event_id = e.id
    group by p.id order by p.created_at desc limit p_limit offset p_offset;
end;
$$;

-- Admin status changes happen through an audited function, never through profile field edits.
create or replace function public.set_platform_account_status(p_user_id uuid, p_status public.account_status)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_user_id = auth.uid() and p_status = 'suspended' then raise exception 'CANNOT_SUSPEND_SELF'; end if;
  update public.profiles set account_status = p_status where id = p_user_id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (auth.uid(), 'platform.account_status_changed', 'profile', p_user_id::text, jsonb_build_object('status', p_status));
end;
$$;

revoke all on function public.invite_event_staff(uuid, text, text, public.staff_role, boolean, boolean) from public, anon;
revoke all on function public.accept_pending_invitations() from public, anon;
revoke all on function public.get_platform_overview() from public, anon;
revoke all on function public.list_platform_users(integer, integer) from public, anon;
revoke all on function public.set_platform_account_status(uuid, public.account_status) from public, anon;
grant execute on function public.invite_event_staff(uuid, text, text, public.staff_role, boolean, boolean), public.accept_pending_invitations() to authenticated;
grant execute on function public.get_platform_overview(), public.list_platform_users(integer, integer), public.set_platform_account_status(uuid, public.account_status) to authenticated;

-- Private bucket: public event photos are short-lived signed URLs issued by the Worker.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('event-media', 'event-media', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.valid_event_media_path(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_event_text text := (storage.foldername(p_name))[1]; v_event_id uuid;
begin
  if v_event_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return false; end if;
  v_event_id := v_event_text::uuid;
  return public.can_access_event(v_event_id);
end;
$$;

create policy "event_media_read_authorized" on storage.objects for select to authenticated
using (bucket_id = 'event-media' and public.valid_event_media_path(name));
create policy "event_media_insert_owner" on storage.objects for insert to authenticated
with check (
  bucket_id = 'event-media' and public.is_event_owner(((storage.foldername(name))[1])::uuid)
  and (storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
);
create policy "event_media_update_owner" on storage.objects for update to authenticated
using (bucket_id = 'event-media' and public.is_event_owner(((storage.foldername(name))[1])::uuid))
with check (bucket_id = 'event-media' and public.is_event_owner(((storage.foldername(name))[1])::uuid));
create policy "event_media_delete_owner" on storage.objects for delete to authenticated
using (bucket_id = 'event-media' and public.is_event_owner(((storage.foldername(name))[1])::uuid));
