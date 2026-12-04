-- Local-only assertions for explicit, audited Super Admin Google Play activation.
-- Requires migrations through 20261204005041; never run against production.
begin;
select plan(6);

select tests.create_supabase_user('play_audit_admin', 'play-audit-admin@example.com');
update public.profiles set is_platform_admin = true where id = tests.get_supabase_uid('play_audit_admin');

select ok(not has_function_privilege(
  'authenticated', 'public.set_google_play_provider_setting_by_worker(uuid,boolean,jsonb)', 'EXECUTE'),
  'Browser-authenticated users cannot call the Worker-only activation RPC');

select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$select public.set_google_play_provider_setting_by_worker(
  tests.get_supabase_uid('play_audit_admin'), true, '{}'::jsonb)$$,
  'Worker activates Google Play on behalf of an active Super Admin');
select is((select count(*)::int from public.audit_logs
  where actor_id = tests.get_supabase_uid('play_audit_admin')
    and action = 'platform.google_play_readiness_acknowledged'
    and entity_type = 'payment_provider' and entity_id = 'google_play'), 1,
  'Activation writes an actor-attributed readiness audit entry');
select is((select summary ->> 'readinessAcknowledged' from public.audit_logs
  where actor_id = tests.get_supabase_uid('play_audit_admin')
    and action = 'platform.google_play_readiness_acknowledged'
    and entity_type = 'payment_provider' and entity_id = 'google_play'
  order by created_at desc, id desc limit 1), 'true',
  'The audit entry records explicit readiness approval');

select lives_ok($$select public.set_google_play_provider_setting_by_worker(
  tests.get_supabase_uid('play_audit_admin'), false, '{}'::jsonb)$$,
  'Worker can disable Google Play through the same supported flow');
select is((select count(*)::int from public.audit_logs
  where actor_id = tests.get_supabase_uid('play_audit_admin')
    and action = 'platform.google_play_provider_disabled'
    and entity_type = 'payment_provider' and entity_id = 'google_play'), 1,
  'Deactivation is recorded separately in the audit log');

select * from finish();
rollback;
