-- Free includes exactly one lifetime theme: Modern Green, universal across event types.
-- Previously free designs now require Premium; existing rows remain intact and resolve
-- to Modern Green for accounts without Premium. Guest records and stored preferences are not rewritten.

alter table public.events alter column theme_id set default 'modern-green';

create or replace function public.default_theme_for_event(p_event_type public.event_type)
returns text language sql immutable security definer set search_path = '' as $$
  select 'modern-green'::text;
$$;

create or replace function public.is_valid_theme_for_event(p_theme_id text, p_event_type public.event_type)
returns boolean language sql immutable security definer set search_path = '' as $$
  select case
    when p_theme_id in ('modern-green', 'clean-ivory') then true
    when p_theme_id in ('royal-gold', 'blush-romance', 'burgundy-heritage') then p_event_type = 'Pernikahan'
    when p_theme_id in ('islamic-emerald', 'sky-blue-joy', 'little-prince') then p_event_type = 'Khitanan'
    when p_theme_id in ('soft-pastel', 'botanical-bloom', 'islamic-olive') then p_event_type = 'Aqiqah'
    when p_theme_id = 'earth-tone' then p_event_type in ('Syukuran', 'Ulang tahun', 'Pengajian', 'Lainnya')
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
    and (v_event.theme_id = 'modern-green' or public.has_premium_entitlement(v_event.owner_id)) then
    return v_event.theme_id;
  end if;
  return public.default_theme_for_event(v_event.event_type);
end;
$$;

-- Authenticated event creation may use only the single Free theme. Other theme changes
-- must go through set_event_theme so Premium entitlement is checked server-side.
create or replace function public.protect_event_theme_write()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_valid_theme_for_event(new.theme_id, new.event_type) then raise exception 'INVALID_EVENT_THEME'; end if;
  if tg_op = 'INSERT' and new.theme_id <> 'modern-green'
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

create or replace function public.set_event_theme(p_event_id uuid, p_theme_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_event public.events;
begin
  if auth.uid() is null or not public.is_active_account() or not public.is_event_owner(p_event_id) then raise exception 'NOT_AUTHORIZED'; end if;
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found then raise exception 'EVENT_NOT_FOUND'; end if;
  if not public.is_feature_enabled_for_user(v_event.owner_id, 'theme_gallery') then raise exception 'FEATURE_DISABLED'; end if;
  if not public.is_valid_theme_for_event(p_theme_id, v_event.event_type) then raise exception 'INVALID_EVENT_THEME'; end if;
  if p_theme_id <> 'modern-green' and not public.has_premium_entitlement(v_event.owner_id) then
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
