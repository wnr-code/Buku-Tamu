-- Disposable pgTAP coverage for unbounded package events and payment fail-closed rules.
-- Requires migrations through 202612030018; never run against production.
begin;
select plan(23);

select tests.create_supabase_user('quota_free', 'quota-free@example.com');
select tests.create_supabase_user('quota_other', 'quota-other@example.com');
select tests.create_supabase_user('quota_admin', 'quota-admin@example.com');
update public.profiles set is_platform_admin = true where id = tests.get_supabase_uid('quota_admin');

select tests.authenticate_as('quota_free');
select is(jsonb_typeof(public.get_my_entitlement() -> 'eventLimit'), 'null', 'Free entitlement has no package-level event cap');
select lives_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000001'', ''Acara Kuota Satu'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''quota-satu'', true, ''modern-green'')', 'First Free event succeeds');
select lives_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000002'', ''Acara Kuota Dua'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''quota-dua'', true, ''modern-green'')', 'Second Free event succeeds');
select lives_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000003'', ''Acara Kuota Tiga'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''quota-tiga'', true, ''modern-green'')', 'Third Free event succeeds because no package event cap was approved');
select is((select count(*) from public.events where owner_id = auth.uid())::int, 3, 'Free events remain available across the account');
select throws_ok('insert into public.events(id, name, event_type, starts_at, public_slug) values (''a1000000-0000-4000-8000-000000000004'', ''Bypass'', ''Lainnya'', now(), ''quota-bypass'')', null, null, 'Direct table insert cannot bypass quota RPC');

select tests.authenticate_as('quota_other');
select throws_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000002'', ''Curi ID'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''curi-id'', true, ''modern-green'')', null, null, 'Another tenant cannot reuse an existing event ID');
select is((select count(*) from public.events)::int, 0, 'Other tenant still cannot read quota user events');

select tests.authenticate_as('quota_admin');
select lives_ok(format('select public.set_account_entitlement(%L, %L)', tests.get_supabase_uid('quota_free'), 'pro'), 'Admin can activate Pro entitlement');
select tests.authenticate_as('quota_free');
select is(public.get_my_entitlement() ->> 'plan', 'pro', 'Active Pro remains a distinct plan');
select is(jsonb_typeof(public.get_my_entitlement() -> 'eventLimit'), 'null', 'Pro has no package-level event cap');
select tests.authenticate_as('quota_admin');
select lives_ok(format('select public.set_account_entitlement(%L, %L)', tests.get_supabase_uid('quota_free'), 'premium'), 'Admin can activate paid entitlement');
select lives_ok('select public.set_payment_provider_setting(''google_play'', false, ''{}''::jsonb)', 'Super Admin can save the sole Google Play setting while keeping checkout disabled');
select throws_ok('select public.set_payment_provider_setting(''xendit'', false, ''{}''::jsonb)', 'P0001', 'INVALID_PROVIDER', 'Retired provider configuration is rejected');
select throws_ok('select public.set_payment_provider_setting(''midtrans'', false, ''{}''::jsonb)', 'P0001', 'INVALID_PROVIDER', 'Retired provider configuration is rejected');
select throws_ok('select public.set_payment_provider_setting(''trakteer'', false, ''{}''::jsonb)', 'P0001', 'INVALID_PROVIDER', 'Retired provider configuration is rejected');
select throws_ok('select public.set_payment_provider_setting(''google_play'', true, ''{}''::jsonb)', 'P0001', 'GOOGLE_PLAY_REQUIRES_WORKER_READINESS', 'Play Billing cannot bypass the Worker readiness gate');
select throws_ok('select public.set_payment_provider_setting(''google_play'', false, ''{"server_key":"do-not-store"}''::jsonb)', 'P0001', 'INVALID_OR_SECRET_CONFIG_KEY', 'Secret-shaped provider configuration is rejected');

select tests.authenticate_as('quota_free');
select is(jsonb_typeof(public.get_my_entitlement() -> 'eventLimit'), 'null', 'Paid account receives unlimited event quota');
select lives_ok('select public.create_owned_event(''a1000000-0000-4000-8000-000000000005'', ''Acara Premium Empat'', ''Lainnya'', ''Penyelenggara'', now(), '''', '''', ''quota-premium-empat'', true, ''modern-green'')', 'Paid account can keep creating events without a package cap');
select is((select count(*) from public.payment_provider_settings)::int, 0, 'Regular tenant cannot read provider administration');
select is((select count(*) from public.payment_webhook_events)::int, 0, 'Regular tenant cannot read payment receipts');

select tests.authenticate_as('quota_other');
select throws_ok('select public.set_payment_provider_setting(''trakteer'', false, ''{}''::jsonb)', 'P0001', 'NOT_AUTHORIZED', 'Regular tenant cannot change provider configuration');

select * from finish();
rollback;
