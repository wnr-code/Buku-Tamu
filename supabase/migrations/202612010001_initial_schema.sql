-- BukuTamu initial multi-tenant schema
-- Apply through Supabase migrations. Never expose the service-role key to clients.
create extension if not exists pgcrypto;

create type public.event_status as enum ('active', 'completed', 'archived', 'disabled');
create type public.event_type as enum ('Pernikahan', 'Khitanan', 'Aqiqah', 'Ulang tahun', 'Pengajian', 'Syukuran', 'Lainnya');
create type public.input_method as enum ('staff', 'self');
create type public.staff_role as enum ('manager', 'staff', 'viewer');
create type public.staff_status as enum ('invited', 'active', 'revoked');
create type public.account_status as enum ('active', 'suspended');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  avatar_path text,
  is_platform_admin boolean not null default false,
  account_status public.account_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_name_length check (char_length(full_name) <= 120)
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null,
  event_type public.event_type not null default 'Lainnya',
  organizer text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz,
  location text not null default '',
  description text not null default '',
  public_slug text not null unique,
  status public.event_status not null default 'active',
  self_service_enabled boolean not null default true,
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint events_name_length check (char_length(name) between 2 and 140),
  constraint events_organizer_length check (char_length(organizer) <= 160),
  constraint events_location_length check (char_length(location) <= 500),
  constraint events_description_length check (char_length(description) <= 3000),
  constraint events_slug_format check (public_slug ~ '^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$'),
  constraint events_valid_time check (ends_at is null or ends_at > starts_at)
);

create table public.event_profiles (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  role_label text not null default '',
  photo_path text,
  show_on_public_page boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_profiles_name_length check (char_length(name) between 1 and 120),
  constraint event_profiles_role_length check (char_length(role_label) <= 80),
  constraint event_profiles_position_positive check (position >= 0)
);

create table public.event_staff (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  invited_email text not null,
  display_name text not null default '',
  role public.staff_role not null default 'staff',
  status public.staff_status not null default 'invited',
  can_manage_guests boolean not null default true,
  can_export boolean not null default false,
  invited_by uuid references public.profiles(id) on delete set null,
  invited_at timestamptz not null default now(),
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_staff_email_valid check (invited_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint event_staff_email_is_lower check (invited_email = lower(invited_email)),
  constraint event_staff_name_length check (char_length(display_name) <= 120),
  unique(event_id, invited_email)
);

create table public.guests (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  idempotency_key uuid not null unique,
  guest_name text not null,
  origin text not null default '',
  attendee_count integer not null,
  whatsapp text,
  wishes text,
  staff_notes text,
  input_method public.input_method not null,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  arrived_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guests_name_length check (char_length(guest_name) between 2 and 120),
  constraint guests_origin_length check (char_length(origin) <= 120),
  constraint guests_attendee_count_valid check (attendee_count between 1 and 100),
  constraint guests_whatsapp_length check (whatsapp is null or char_length(whatsapp) <= 24),
  constraint guests_wishes_length check (wishes is null or char_length(wishes) <= 1000),
  constraint guests_notes_length check (staff_notes is null or char_length(staff_notes) <= 1000),
  constraint guests_staff_identity check (
    (input_method = 'staff' and created_by is not null)
    or (input_method = 'self' and created_by is null)
  )
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  -- Audit references are intentionally plain UUIDs so cascade deletion does not erase/block history.
  owner_id uuid,
  event_id uuid,
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles(id) on delete cascade,
  plan_code text not null default 'free',
  status text not null default 'active',
  event_limit integer,
  storage_limit_bytes bigint,
  current_period_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscriptions_plan_valid check (plan_code in ('free', 'premium')),
  constraint subscriptions_status_valid check (status in ('active', 'trialing', 'past_due', 'cancelled')),
  constraint subscriptions_limits_positive check ((event_limit is null or event_limit > 0) and (storage_limit_bytes is null or storage_limit_bytes > 0))
);

create table public.platform_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  description text not null default '',
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create index events_owner_status_idx on public.events(owner_id, status);
create index events_starts_at_idx on public.events(starts_at);
create index event_profiles_event_position_idx on public.event_profiles(event_id, position);
create index event_staff_user_status_idx on public.event_staff(user_id, status) where user_id is not null;
create index event_staff_event_status_idx on public.event_staff(event_id, status);
create index guests_event_arrived_idx on public.guests(event_id, arrived_at desc);
create index guests_event_method_idx on public.guests(event_id, input_method);
create index guests_created_by_idx on public.guests(created_by) where created_by is not null;
create index audit_logs_owner_created_idx on public.audit_logs(owner_id, created_at desc);
create index audit_logs_event_created_idx on public.audit_logs(event_id, created_at desc);

-- Security-definer helpers avoid recursive RLS lookups. They return booleans only.
create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_platform_admin and p.account_status = 'active' from public.profiles p where p.id = auth.uid()), false);
$$;

create or replace function public.is_event_owner(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select e.owner_id = auth.uid() from public.events e where e.id = p_event_id), false) or public.is_platform_admin();
$$;

create or replace function public.can_access_event(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_event_owner(p_event_id) or exists (
    select 1 from public.event_staff es
    where es.event_id = p_event_id and es.user_id = auth.uid() and es.status = 'active'
  );
$$;

create or replace function public.can_manage_event_guests(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_event_owner(p_event_id) or exists (
    select 1 from public.event_staff es
    where es.event_id = p_event_id and es.user_id = auth.uid() and es.status = 'active' and es.can_manage_guests
  );
$$;

create or replace function public.can_export_event(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_event_owner(p_event_id) or exists (
    select 1 from public.event_staff es
    where es.event_id = p_event_id and es.user_id = auth.uid() and es.status = 'active' and es.can_export
  );
$$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, is_platform_admin)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 120), false)
  on conflict (id) do nothing;
  insert into public.subscriptions (owner_id) values (new.id) on conflict (owner_id) do nothing;
  return new;
end;
$$;

create or replace trigger on_auth_user_created
after insert on auth.users for each row execute function public.handle_new_user();

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end;
$$;

create trigger profiles_set_updated_at before update on public.profiles for each row execute function public.set_updated_at();
create trigger events_set_updated_at before update on public.events for each row execute function public.set_updated_at();
create trigger event_profiles_set_updated_at before update on public.event_profiles for each row execute function public.set_updated_at();
create trigger event_staff_set_updated_at before update on public.event_staff for each row execute function public.set_updated_at();
create trigger guests_set_updated_at before update on public.guests for each row execute function public.set_updated_at();
create trigger subscriptions_set_updated_at before update on public.subscriptions for each row execute function public.set_updated_at();

create or replace function public.audit_guest_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_owner_id uuid; v_event_id uuid; v_entity_id uuid; v_action text;
begin
  v_event_id := coalesce(new.event_id, old.event_id);
  v_entity_id := coalesce(new.id, old.id)::text;
  v_action := case tg_op when 'INSERT' then 'guest.created' when 'UPDATE' then 'guest.updated' else 'guest.deleted' end;
  select e.owner_id into v_owner_id from public.events e where e.id = v_event_id;
  insert into public.audit_logs(owner_id, event_id, actor_id, action, entity_type, entity_id, summary)
  values (v_owner_id, v_event_id, auth.uid(), v_action, 'guest', v_entity_id, jsonb_build_object(
    'method', coalesce(new.input_method, old.input_method),
    'idempotency_key', coalesce(new.idempotency_key, old.idempotency_key)
  ));
  return coalesce(new, old);
end;
$$;

create trigger guests_audit_insert after insert on public.guests for each row execute function public.audit_guest_change();
create trigger guests_audit_update after update on public.guests for each row execute function public.audit_guest_change();
create trigger guests_audit_delete after delete on public.guests for each row execute function public.audit_guest_change();

alter table public.profiles enable row level security;
alter table public.events enable row level security;
alter table public.event_profiles enable row level security;
alter table public.event_staff enable row level security;
alter table public.guests enable row level security;
alter table public.audit_logs enable row level security;
alter table public.subscriptions enable row level security;
alter table public.platform_settings enable row level security;

create policy "profiles_select_self_or_admin" on public.profiles for select to authenticated using (id = auth.uid() or public.is_platform_admin());
create policy "profiles_update_self_or_admin" on public.profiles for update to authenticated using (id = auth.uid() or public.is_platform_admin()) with check (id = auth.uid() or public.is_platform_admin());

create policy "events_select_authorized" on public.events for select to authenticated using (public.can_access_event(id));
create policy "events_insert_owner" on public.events for insert to authenticated with check (owner_id = auth.uid());
create policy "events_update_owner" on public.events for update to authenticated using (public.is_event_owner(id)) with check (public.is_event_owner(id));
create policy "events_delete_owner" on public.events for delete to authenticated using (public.is_event_owner(id));

create policy "event_profiles_select_authorized" on public.event_profiles for select to authenticated using (public.can_access_event(event_id));
create policy "event_profiles_insert_owner" on public.event_profiles for insert to authenticated with check (public.is_event_owner(event_id));
create policy "event_profiles_update_owner" on public.event_profiles for update to authenticated using (public.is_event_owner(event_id)) with check (public.is_event_owner(event_id));
create policy "event_profiles_delete_owner" on public.event_profiles for delete to authenticated using (public.is_event_owner(event_id));

create policy "event_staff_select_owner_or_self" on public.event_staff for select to authenticated using (public.is_event_owner(event_id) or user_id = auth.uid());
create policy "event_staff_insert_owner" on public.event_staff for insert to authenticated with check (public.is_event_owner(event_id) and invited_by = auth.uid());
create policy "event_staff_update_owner" on public.event_staff for update to authenticated using (public.is_event_owner(event_id)) with check (public.is_event_owner(event_id));
create policy "event_staff_delete_owner" on public.event_staff for delete to authenticated using (public.is_event_owner(event_id));

create policy "guests_select_authorized" on public.guests for select to authenticated using (public.can_access_event(event_id));
create policy "guests_insert_staff" on public.guests for insert to authenticated with check (
  public.can_manage_event_guests(event_id) and input_method = 'staff' and created_by = auth.uid()
);
create policy "guests_update_authorized" on public.guests for update to authenticated using (public.can_manage_event_guests(event_id)) with check (
  public.can_manage_event_guests(event_id) and input_method = 'staff'
);
create policy "guests_delete_authorized" on public.guests for delete to authenticated using (public.can_manage_event_guests(event_id));

create policy "audit_logs_select_owner_or_admin" on public.audit_logs for select to authenticated using (owner_id = auth.uid() or public.is_platform_admin());
create policy "subscriptions_select_owner_or_admin" on public.subscriptions for select to authenticated using (owner_id = auth.uid() or public.is_platform_admin());
create policy "platform_settings_admin_select" on public.platform_settings for select to authenticated using (public.is_platform_admin());
create policy "platform_settings_admin_insert" on public.platform_settings for insert to authenticated with check (public.is_platform_admin());
create policy "platform_settings_admin_update" on public.platform_settings for update to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());
create policy "platform_settings_admin_delete" on public.platform_settings for delete to authenticated using (public.is_platform_admin());

-- Table grants are still constrained by RLS. Anonymous users receive no tenant-table access.
revoke all on public.profiles, public.events, public.event_profiles, public.event_staff, public.guests, public.audit_logs, public.subscriptions, public.platform_settings from anon;
revoke all on public.audit_logs from authenticated;
grant select on public.audit_logs to authenticated;
revoke insert, delete on public.profiles from authenticated;
revoke update on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update(full_name, avatar_path, updated_at) on public.profiles to authenticated;
grant select, insert, update, delete on public.events, public.event_profiles, public.event_staff, public.guests to authenticated;
grant select on public.subscriptions to authenticated;
grant select, insert, update, delete on public.platform_settings to authenticated;

revoke all on function public.is_platform_admin() from public, anon;
revoke all on function public.is_event_owner(uuid) from public, anon;
revoke all on function public.can_access_event(uuid) from public, anon;
revoke all on function public.can_manage_event_guests(uuid) from public, anon;
revoke all on function public.can_export_event(uuid) from public, anon;
grant execute on function public.is_platform_admin(), public.is_event_owner(uuid), public.can_access_event(uuid), public.can_manage_event_guests(uuid), public.can_export_event(uuid) to authenticated;
