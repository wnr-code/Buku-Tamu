-- Run on a disposable local Supabase database with: supabase db test
begin;
select plan(14);

select tests.create_supabase_user('lifecycle_owner', 'lifecycle-owner@example.com');
select tests.create_supabase_user('lifecycle_admin', 'lifecycle-admin@example.com');
create temporary table lifecycle_fixture(owner_id uuid);
insert into lifecycle_fixture values (tests.get_supabase_uid('lifecycle_owner'));
grant select on lifecycle_fixture to authenticated, service_role;
update public.profiles set is_platform_admin = true where id = tests.get_supabase_uid('lifecycle_admin');

select tests.authenticate_as('lifecycle_owner');
select public.create_owned_event('70000000-0000-0000-0000-000000000001', 'Acara Lifecycle', 'Lainnya', 'Penyelenggara', now(), '', '', 'acara-lifecycle-test', true, 'modern-green');
select ok((select public.request_account_deletion()) > now() + interval '29 days', 'Self deletion schedules at least 29 days ahead');
select is((select account_status from public.profiles where id = (select owner_id from lifecycle_fixture)), 'suspended'::public.account_status, 'Deletion request suspends account');
select is((select status from public.account_deletions where user_id = (select owner_id from lifecycle_fixture)), 'scheduled'::public.account_deletion_status, 'Deletion job is scheduled');
select is((select count(*) from public.events)::int, 0, 'Suspended owner cannot read tenant events');
select throws_ok('select public.create_owned_event(''70000000-0000-0000-0000-000000000099'', ''Blocked'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''blocked-lifecycle'', true, ''modern-green'')', null, null, 'Suspended owner cannot create events');

select tests.authenticate_as('lifecycle_admin');
select public.set_platform_account_status((select owner_id from lifecycle_fixture), 'active');
select is((select account_status from public.profiles where id = (select owner_id from lifecycle_fixture)), 'active'::public.account_status, 'Admin can reactivate before purge starts');
select is((select status from public.account_deletions where user_id = (select owner_id from lifecycle_fixture)), 'cancelled'::public.account_deletion_status, 'Reactivation cancels scheduled job');
select public.set_platform_account_status((select owner_id from lifecycle_fixture), 'suspended');

reset role;
set role service_role;
update public.account_deletions set next_attempt_at = now() - interval '1 second' where user_id = (select owner_id from lifecycle_fixture) and status = 'scheduled';
select results_eq('select user_id from public.claim_account_deletions(10)', 'select owner_id from lifecycle_fixture', 'Worker atomically claims due deletion');

select tests.authenticate_as('lifecycle_admin');
select throws_ok('select public.set_platform_account_status((select owner_id from lifecycle_fixture), ''active'')', null, null, 'Claimed purge cannot be reactivated');

reset role;
set role service_role;
insert into public.audit_logs(owner_id, actor_id, action, entity_type, entity_id, summary)
values (tests.get_supabase_uid('lifecycle_admin'), (select owner_id from lifecycle_fixture), 'guest.updated', 'guest', 'external-tenant-guest', '{}'::jsonb);
select public.mark_account_media_purged((select owner_id from lifecycle_fixture));
select public.complete_account_purge((select owner_id from lifecycle_fixture));
select is((select count(*) from public.profiles where id = (select owner_id from lifecycle_fixture))::int, 0, 'Purge deletes profile and cascades tenant data');
select is((select count(*) from public.events where id = '70000000-0000-0000-0000-000000000001')::int, 0, 'Purge deletes owned events');
select ok(tests.get_supabase_user('lifecycle_owner') is null, 'Purge deletes Auth user');
select is((select status from public.account_deletions where user_id = (select owner_id from lifecycle_fixture)), 'completed'::public.account_deletion_status, 'Deletion tombstone survives as completed');
select ok(exists(select 1 from public.audit_logs where owner_id = tests.get_supabase_uid('lifecycle_admin') and entity_id = 'external-tenant-guest' and actor_id is null), 'Foreign tenant audit survives with an anonymized actor');

select * from finish();
rollback;
