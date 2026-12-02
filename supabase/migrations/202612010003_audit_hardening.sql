-- Audit sensitive event/staff changes without relying on the frontend.

create or replace function public.audit_event_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(new.id, old.id); v_owner uuid := coalesce(new.owner_id, old.owner_id); v_action text;
begin
  v_action := case tg_op when 'INSERT' then 'event.created' when 'UPDATE' then 'event.updated' else 'event.deleted' end;
  insert into public.audit_logs(owner_id, event_id, actor_id, action, entity_type, entity_id, summary)
  values (v_owner, v_id, auth.uid(), v_action, 'event', v_id::text, jsonb_build_object(
    'status', coalesce(new.status, old.status),
    'self_service_enabled', coalesce(new.self_service_enabled, old.self_service_enabled)
  ));
  return coalesce(new, old);
end;
$$;

create or replace function public.audit_staff_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_event uuid := coalesce(new.event_id, old.event_id); v_id uuid := coalesce(new.id, old.id); v_owner uuid; v_action text;
begin
  v_action := case tg_op when 'INSERT' then 'staff.created' when 'UPDATE' then 'staff.updated' else 'staff.deleted' end;
  select e.owner_id into v_owner from public.events e where e.id = v_event;
  insert into public.audit_logs(owner_id, event_id, actor_id, action, entity_type, entity_id, summary)
  values (v_owner, v_event, auth.uid(), v_action, 'event_staff', v_id::text, jsonb_build_object(
    'status', coalesce(new.status, old.status), 'role', coalesce(new.role, old.role),
    'can_manage_guests', coalesce(new.can_manage_guests, old.can_manage_guests),
    'can_export', coalesce(new.can_export, old.can_export)
  ));
  return coalesce(new, old);
end;
$$;

create trigger events_audit_insert after insert on public.events for each row execute function public.audit_event_change();
create trigger events_audit_update after update on public.events for each row execute function public.audit_event_change();
create trigger events_audit_delete after delete on public.events for each row execute function public.audit_event_change();
create trigger event_staff_audit_insert after insert on public.event_staff for each row execute function public.audit_staff_change();
create trigger event_staff_audit_update after update on public.event_staff for each row execute function public.audit_staff_change();
create trigger event_staff_audit_delete after delete on public.event_staff for each row execute function public.audit_staff_change();

-- Keep audit history append-only even for owners and platform admins through normal API roles.
revoke update, delete on public.audit_logs from authenticated, anon, service_role;
