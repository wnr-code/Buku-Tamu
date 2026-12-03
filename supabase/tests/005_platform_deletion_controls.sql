-- Disposable pgTAP coverage for Super Admin event/account deletion controls.
begin;
select plan(25);

select tests.create_supabase_user('deletion_owner', 'deletion-owner@example.com');
select tests.create_supabase_user('deletion_admin', 'deletion-admin@example.com');
select tests.create_supabase_user('deletion_other', 'deletion-other@example.com');
select tests.create_supabase_user('deletion_second_admin', 'deletion-second-admin@example.com');
create temporary table deletion_fixture(owner_id uuid, admin_id uuid, second_admin_id uuid);
insert into deletion_fixture values (
  tests.get_supabase_uid('deletion_owner'),
  tests.get_supabase_uid('deletion_admin'),
  tests.get_supabase_uid('deletion_second_admin')
);
grant select on deletion_fixture to authenticated, service_role;
update public.profiles set is_platform_admin = true where id in (
  tests.get_supabase_uid('deletion_admin'), tests.get_supabase_uid('deletion_second_admin')
);

select tests.authenticate_as('deletion_other');
select throws_ok('select public.list_platform_events(null, 100, 0)', 'P0001', 'NOT_AUTHORIZED', 'Regular user cannot list all tenant events');
select throws_ok('select public.delete_platform_event(''90000000-0000-0000-0000-000000000001'')', 'P0001', 'NOT_AUTHORIZED', 'Regular user cannot delete another tenant event');
select throws_ok('select public.schedule_platform_account_purge(''90000000-0000-0000-0000-000000000009'')', 'P0001', 'NOT_AUTHORIZED', 'Regular user cannot schedule account purge');

select tests.authenticate_as('deletion_owner');
select public.create_owned_event('90000000-0000-0000-0000-000000000001', 'Acara Hapus Admin', 'Lainnya', 'Penyelenggara', now(), '', '', 'acara-hapus-admin', true, 'modern-green');
select set_config('test.deletion_reservation', public.reserve_guest_quota(
  '90000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000004', '90000000-0000-0000-0000-000000000005', 1
) ->> 'reservationId', true);
insert into public.guests(id, event_id, idempotency_key, guest_name, attendee_count, input_method, created_by, quota_reservation_id, quota_device_id)
values ('90000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-000000000001',
  '90000000-0000-0000-0000-000000000003', 'Tamu Hapus', 1, 'staff', auth.uid(),
  current_setting('test.deletion_reservation')::uuid, '90000000-0000-0000-0000-000000000004');

select tests.authenticate_as('deletion_admin');
select results_eq(
  'select id from public.list_platform_events(null, 100, 0)',
  'select ''90000000-0000-0000-0000-000000000001''::uuid',
  'Admin can list tenant events with ownership metadata'
);
select lives_ok('select public.delete_platform_event(''90000000-0000-0000-0000-000000000001'')', 'Admin event deletion executes');
select is((select count(*) from public.events where id = '90000000-0000-0000-0000-000000000001')::int, 0, 'Event row is deleted');
select is((select count(*) from public.guests where event_id = '90000000-0000-0000-0000-000000000001')::int, 0, 'Guest entries cascade with event deletion');
select ok(exists(select 1 from public.audit_logs where action = 'platform.event_deleted' and entity_id = '90000000-0000-0000-0000-000000000001'), 'Event deletion writes an audit record');
select throws_ok('select public.delete_platform_event(''90000000-0000-0000-0000-000000000001'')', 'P0001', 'EVENT_NOT_FOUND', 'Repeated event deletion fails explicitly');
select throws_ok('select public.schedule_platform_account_purge((select admin_id from deletion_fixture))', 'P0001', 'CANNOT_PURGE_SELF', 'Admin cannot purge their own account');
select throws_ok('select public.schedule_platform_account_purge((select second_admin_id from deletion_fixture))', 'P0001', 'PLATFORM_ADMIN_REQUIRES_MANUAL_OFFBOARDING', 'Admin accounts require manual offboarding');
select lives_ok('select public.schedule_platform_account_purge((select owner_id from deletion_fixture))', 'Admin can schedule immediate user purge');
select is((select account_status from public.profiles where id = (select owner_id from deletion_fixture)), 'suspended'::public.account_status, 'Immediate purge scheduling suspends the user');
select ok((select purge_after <= now() and next_attempt_at <= now() from public.account_deletions where user_id = (select owner_id from deletion_fixture)), 'Purge is immediately due for Worker processing');
select throws_ok('select public.schedule_platform_account_purge(''90000000-0000-0000-0000-000000000099'')', 'P0001', 'ACCOUNT_NOT_FOUND', 'Missing account is rejected');
select tests.authenticate_as('deletion_owner');
select throws_ok('select public.request_account_deletion()', 'P0001', 'PURGE_ALREADY_STARTED', 'Target user cannot postpone an immediate purge through the legacy self-service RPC');
select tests.authenticate_as('deletion_admin');
select throws_ok('select public.set_platform_account_status((select owner_id from deletion_fixture), ''active'')', 'P0001', 'PURGE_ALREADY_STARTED', 'Admin cannot reactivate and cancel an immediate purge');
select throws_ok('select public.schedule_platform_account_purge((select owner_id from deletion_fixture))', 'P0001', 'PURGE_ALREADY_STARTED', 'Immediate purge cannot be scheduled twice');

reset role;
set role service_role;
update public.account_deletions set status = 'processing' where user_id = (select owner_id from deletion_fixture);
select tests.authenticate_as('deletion_admin');
select throws_ok('select public.schedule_platform_account_purge((select owner_id from deletion_fixture))', 'P0001', 'PURGE_ALREADY_STARTED', 'Started purge cannot be scheduled again');

reset role;
set role service_role;
select lives_ok('select public.mark_account_media_purged((select owner_id from deletion_fixture))', 'Worker can record verified empty media');
select lives_ok('select public.complete_account_purge((select owner_id from deletion_fixture))', 'Verified lifecycle completes the account purge');
select ok(tests.get_supabase_user('deletion_owner') is null, 'Supabase Auth user is actually deleted');
select is((select count(*) from public.profiles where id = (select owner_id from deletion_fixture))::int, 0, 'Profile and dependent tenant data are actually deleted');
select is((select status from public.account_deletions where user_id = (select owner_id from deletion_fixture))::text, 'completed', 'Non-identifying deletion tombstone records completion');
select ok(exists(select 1 from public.audit_logs where action = 'platform.account_purge_scheduled' and entity_id = (select owner_id from deletion_fixture)::text), 'Platform purge audit survives target account erasure');

select * from finish();
rollback;
