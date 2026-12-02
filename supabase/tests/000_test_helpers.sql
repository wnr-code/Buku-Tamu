-- Local-only Supabase Auth helpers for disposable pgTAP databases.
-- This file is never a production migration and requires no remote dbdev install.
create schema if not exists tests;
grant usage on schema tests to anon, authenticated, service_role;

create or replace function tests.create_supabase_user(p_identifier text, p_email text default null)
returns uuid language plpgsql security definer set search_path = auth, pg_temp as $$
declare
  v_user_id uuid := gen_random_uuid();
begin
  insert into auth.users(id, email, raw_user_meta_data)
  values (
    v_user_id,
    coalesce(p_email, v_user_id::text || '@test.local'),
    jsonb_build_object('test_identifier', p_identifier)
  );
  return v_user_id;
end;
$$;

create or replace function tests.get_supabase_uid(p_identifier text)
returns uuid language plpgsql security definer set search_path = auth, pg_temp as $$
declare
  v_user_id uuid;
begin
  select u.id into v_user_id from auth.users u
  where u.raw_user_meta_data ->> 'test_identifier' = p_identifier
  limit 1;
  if v_user_id is null then raise exception 'Test user % not found', p_identifier; end if;
  return v_user_id;
end;
$$;

create or replace function tests.get_supabase_user(p_identifier text)
returns jsonb language sql security definer set search_path = auth, pg_temp as $$
  select jsonb_build_object('id', u.id, 'email', u.email, 'raw_user_meta_data', u.raw_user_meta_data)
  from auth.users u
  where u.raw_user_meta_data ->> 'test_identifier' = p_identifier
  limit 1;
$$;

create or replace function tests.authenticate_as(p_identifier text)
returns void language plpgsql set search_path = pg_temp as $$
declare
  v_user jsonb := tests.get_supabase_user(p_identifier);
begin
  if v_user is null or v_user ->> 'id' is null then raise exception 'Test user % not found', p_identifier; end if;
  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user ->> 'id', 'email', v_user ->> 'email', 'role', 'authenticated')::text,
    true
  );
end;
$$;

revoke all on all functions in schema tests from public;
grant execute on all functions in schema tests to anon, authenticated, service_role;

begin;
select plan(1);
select ok(true, 'Local Supabase Auth test helpers installed');
select * from finish();
rollback;
