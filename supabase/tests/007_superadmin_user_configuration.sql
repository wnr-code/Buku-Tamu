-- Per-user Super Admin configuration, quota enforcement, and override isolation.
begin;
select plan(32);

select tests.create_supabase_user('config_owner', 'config-owner@example.com');
select tests.create_supabase_user('config_other', 'config-other@example.com');
select tests.create_supabase_user('config_admin', 'config-admin@example.com');
select tests.create_supabase_user('config_target_admin', 'config-target-admin@example.com');
update public.profiles set is_platform_admin = true
where id in (tests.get_supabase_uid('config_admin'), tests.get_supabase_uid('config_target_admin'));

select tests.authenticate_as('config_admin');
select is((select email from public.search_platform_users('config-owner@example.com', 25, 0)
  where id = tests.get_supabase_uid('config_owner')), 'config-owner@example.com', 'Admin search returns the real Auth email');
select lives_ok(format('select public.set_platform_user_configuration(%L, %L, %L, %L, null, 3, %L::jsonb)',
  tests.get_supabase_uid('config_owner'), 'Nama Pemilik Baru', 'pro', 'active', '{"public_submissions": false}'), 'Admin can save a per-user plan, display name, quota, and feature override');
select is((select event_limit_override from public.search_platform_users('config-owner@example.com', 25, 0)
  where id = tests.get_supabase_uid('config_owner')), 3, 'Admin search returns the custom account quota');
select is(public.get_platform_user_configuration(tests.get_supabase_uid('config_owner')) ->> 'full_name', 'Nama Pemilik Baru', 'Admin reads the configured account display name');
select is(public.get_platform_user_configuration(tests.get_supabase_uid('config_owner')) #>> '{feature_overrides,public_submissions}', 'false', 'Admin reads per-account feature overrides');
select lives_ok(format('select public.set_account_feature_override(%L, %L, false)',
  tests.get_supabase_uid('config_owner'), 'event_creation'), 'Admin can disable a feature for one account');
select is((select override_enabled from public.list_account_feature_overrides(tests.get_supabase_uid('config_owner'))
  where feature_key = 'event_creation'), false, 'Admin sees the explicit account override');
select lives_ok(format('select public.set_platform_user_configuration(%L, %L, %L, %L, null, null, %L::jsonb)',
  tests.get_supabase_uid('config_other'), 'Petugas Premium Uji', 'premium', 'active', '{"premium_themes": false}'), 'Admin can apply a Premium package with an account feature restriction');

select tests.authenticate_as('config_owner');
select is(public.get_my_entitlement() ->> 'plan', 'pro', 'Configured plan reaches the user entitlement');
select is((public.get_my_entitlement() ->> 'eventLimit')::integer, 3, 'Custom event limit reaches the user entitlement');
select is((public.get_my_entitlement() ->> 'eventLimitOverride')::integer, 3, 'User entitlement identifies the configured quota override');
select is((public.get_my_feature_flags() ->> 'event_creation')::boolean, false, 'Account-level feature override is effective for its owner');
select throws_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000001'', ''Acara Satu'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''config-acara-satu'', true, ''modern-green'')', 'P0001', 'FEATURE_DISABLED', 'User-specific feature restrictions are enforced by the event RPC');
select throws_ok('select public.set_account_feature_override(auth.uid(), ''event_creation'', true)', 'P0001', 'NOT_AUTHORIZED', 'Tenant cannot change account feature overrides');
select throws_ok('select count(*) from public.account_feature_overrides', '42501', 'permission denied for table account_feature_overrides', 'Tenant cannot read administrative feature overrides');

select tests.authenticate_as('config_admin');
select lives_ok(format('select public.set_account_feature_override(%L, %L, null)',
  tests.get_supabase_uid('config_owner'), 'event_creation'), 'Admin can clear an override to inherit the platform setting');
select is((select override_enabled from public.list_account_feature_overrides(tests.get_supabase_uid('config_owner'))
  where feature_key = 'event_creation'), null, 'Cleared override is reported as inherited');
select lives_ok(format('select public.set_account_feature_override(%L, %L, true)',
  tests.get_supabase_uid('config_owner'), 'event_creation'), 'Admin can explicitly allow a feature under the platform default');
select lives_ok(format('select public.set_platform_feature(%L, false)', 'event_creation'), 'Admin can disable the platform-wide master flag');

select tests.authenticate_as('config_owner');
select is((public.get_my_feature_flags() ->> 'event_creation')::boolean, false, 'Platform master switch overrides a user allow-rule');
select throws_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000002'', ''Acara Diblokir'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''config-acara-blokir'', true, ''modern-green'')', 'P0001', 'FEATURE_DISABLED', 'Global feature kill switch remains enforced for the user');
select throws_ok(format('select public.set_platform_user_configuration(%L, %L, %L, %L, null, 3)',
  tests.get_supabase_uid('config_owner'), 'Tenant mencoba', 'free', 'active'), 'P0001', 'NOT_AUTHORIZED', 'Tenant cannot modify another account configuration');
select throws_ok('select * from public.search_platform_users(null, 25, 0)', 'P0001', 'NOT_AUTHORIZED', 'Tenant cannot search platform accounts');

select tests.authenticate_as('config_admin');
select lives_ok(format('select public.set_platform_feature(%L, true)', 'event_creation'), 'Admin can restore the global feature switch');
select tests.authenticate_as('config_owner');
select lives_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000001'', ''Acara Satu'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''config-acara-satu'', true, ''modern-green'')', 'Account with an explicit allow-rule can create events');
select lives_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000002'', ''Acara Dua'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''config-acara-dua'', true, ''modern-green'')', 'Custom event quota permits a second event');
select lives_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000003'', ''Acara Tiga'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''config-acara-tiga'', true, ''modern-green'')', 'Custom event quota permits the configured third event');
select throws_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000004'', ''Acara Empat'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''config-acara-empat'', true, ''modern-green'')', 'P0001', 'ACCOUNT_EVENT_LIMIT_REACHED', 'Custom event quota is enforced server-side');
select is((select count(*) from public.events where owner_id = auth.uid())::integer, 3, 'Rejected event does not leave a partial row');
insert into public.event_staff(event_id, user_id, invited_email, display_name, role, status, can_manage_guests, invited_by)
values ('a1000000-0000-4000-8000-000000000001', tests.get_supabase_uid('config_other'), 'config-other@example.com', 'Petugas Uji', 'staff', 'active', true, auth.uid());
select tests.authenticate_as('config_other');
select is((public.get_my_entitlement() ->> 'premium')::boolean, false, 'Account feature override can restrict Premium themes despite a Premium package');
select is(public.is_feature_enabled_for_event('a1000000-0000-4000-8000-000000000001', 'guest_sync'), true, 'Authorized event staff inherit the account feature setting');

select tests.authenticate_as('config_admin');
select throws_ok(format('select public.set_platform_user_configuration(%L, %L, %L, %L, null, null)',
  tests.get_supabase_uid('config_target_admin'), 'Admin', 'free', 'active'), 'P0001', 'PLATFORM_ADMIN_CONFIGURATION_PROTECTED', 'Admin account configuration is protected from tenant-style edits');
select * from finish();
rollback;
