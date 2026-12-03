-- Run with a disposable local Supabase database: supabase db test
-- These tests use two independent owners, staff, and an anonymous role.
begin;
select plan(17);

select tests.create_supabase_user('owner_a', 'owner-a@example.com');
select tests.create_supabase_user('owner_b', 'owner-b@example.com');
select tests.create_supabase_user('staff_a', 'staff-a@example.com');

select tests.authenticate_as('owner_a');
select public.create_owned_event('10000000-0000-0000-0000-000000000001', 'Acara A', 'Lainnya', 'Penyelenggara A', now(), '', '', 'acara-a-test', true, 'modern-green');
select public.create_owned_event('10000000-0000-0000-0000-000000000002', 'Acara A Kedua', 'Lainnya', 'Penyelenggara A', now(), '', '', 'acara-a-kedua-test', true, 'modern-green');
insert into public.event_staff(event_id, user_id, invited_email, status, can_manage_guests, can_export, invited_by)
values ('10000000-0000-0000-0000-000000000001', tests.get_supabase_uid('staff_a'), 'staff-a@example.com', 'active', true, false, tests.get_supabase_uid('owner_a'));
select set_config('test.owner_a_reservation', public.reserve_guest_quota(
  '10000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 2
) ->> 'reservationId', true);
insert into public.guests(id, event_id, idempotency_key, guest_name, attendee_count, input_method, quota_reservation_id, quota_device_id)
values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Tamu A', 2, 'staff',
  current_setting('test.owner_a_reservation')::uuid, '70000000-0000-0000-0000-000000000001');

select tests.authenticate_as('owner_b');
select public.create_owned_event('40000000-0000-0000-0000-000000000001', 'Acara B', 'Lainnya', 'Penyelenggara B', now(), '', '', 'acara-b-test', true, 'modern-green');
select set_config('test.owner_b_reservation', public.reserve_guest_quota(
  '40000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000002', 4
) ->> 'reservationId', true);
insert into public.guests(id, event_id, idempotency_key, guest_name, attendee_count, input_method, quota_reservation_id, quota_device_id)
values ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', 'Tamu B', 4, 'staff',
  current_setting('test.owner_b_reservation')::uuid, '80000000-0000-0000-0000-000000000001');

select results_eq('select count(*)::int from public.events', 'select 1::int', 'Owner B sees only their own event');
select results_eq('select count(*)::int from public.guests', 'select 1::int', 'Owner B sees only their own guest list');
select is((select count(*) from public.events where id = '10000000-0000-0000-0000-000000000001')::int, 0, 'Owner B cannot read Owner A event by id');
select is((select count(*) from public.guests where id = '20000000-0000-0000-0000-000000000001')::int, 0, 'Owner B cannot read Owner A guest by id');
select results_eq('with attempted as (update public.events set name = ''Dibajak'' where id = ''10000000-0000-0000-0000-000000000001'' returning id) select count(*)::int from attempted', 'select 0::int', 'Cross-tenant event update affects zero rows');
select throws_ok('insert into public.guests(event_id, idempotency_key, guest_name, attendee_count, input_method) values (''10000000-0000-0000-0000-000000000001'', gen_random_uuid(), ''Penyusup'', 1, ''staff'')', 'P0001', 'GUEST_QUOTA_RESERVATION_REQUIRED', 'Unreserved guest insert is rejected before it can bypass quota or tenant isolation');

select tests.authenticate_as('staff_a');
select results_eq('select count(*)::int from public.events', 'select 1::int', 'Staff sees exactly the invited event');
select results_eq('select count(*)::int from public.guests', 'select 1::int', 'Staff sees guests only on invited event');
select is((select public.can_export_event('10000000-0000-0000-0000-000000000001')), false, 'Staff export permission is false');
select is((select public.can_manage_event_guests('10000000-0000-0000-0000-000000000002')), false, 'Staff cannot manage another event of same owner');

select tests.authenticate_as('owner_a');
select throws_ok('update public.profiles set is_platform_admin = true where id = tests.get_supabase_uid(''owner_a'')', null, null, 'Normal owner cannot elevate platform admin through profile update');

reset role;
set role anon;
select throws_ok('select count(*) from public.events', null, null, 'Anonymous has no SELECT grant on events');
select throws_ok('select count(*) from public.guests', null, null, 'Anonymous has no SELECT grant on guests');
select throws_ok('insert into public.guests(event_id, idempotency_key, guest_name, attendee_count, input_method, created_by) values (''10000000-0000-0000-0000-000000000001'', gen_random_uuid(), ''Anon'', 1, ''self'', null)', null, null, 'Anonymous direct guest insert is forbidden; Worker is required');
reset role;

select tests.authenticate_as('owner_a');
select is((select public.can_manage_event_guests('10000000-0000-0000-0000-000000000001')), true, 'Owner can manage their guests');
select is((select public.can_export_event('10000000-0000-0000-0000-000000000001')), true, 'Owner can export their event');
select results_eq('select guest_name, attendee_count from public.guests where id = ''20000000-0000-0000-0000-000000000001''', 'select ''Tamu A''::text, 2::int', 'Owner reads intact original entry');

select * from finish();
rollback;
