-- Local-only coverage for Google Play prepaid order snapshots and server-only entitlement RPCs.
-- Requires migrations through 202612020015; never run against production.
begin;
select plan(32);

select tests.create_supabase_user('google_play_owner', 'google-play-owner@example.com');
select tests.create_supabase_user('google_play_admin', 'google-play-admin@example.com');
update public.profiles set is_platform_admin = true where id = tests.get_supabase_uid('google_play_admin');

select is((select enabled from public.payment_provider_settings where provider = 'google_play'), false,
  'Google Play provider remains disabled by default');
select tests.authenticate_as('google_play_owner');
select throws_ok($$select public.create_billing_order('google_play', 'starter', '94000000-0000-4000-8000-000000000001')$$,
  'P0001', 'PROVIDER_DISABLED', 'Google Play checkout is blocked until the Worker enables the provider');
select is(has_function_privilege('authenticated', 'public.set_google_play_provider_setting_by_worker(uuid,boolean,jsonb)', 'EXECUTE'), false,
  'Authenticated clients cannot execute the Worker-only Google Play setting RPC');
select is(has_function_privilege('service_role', 'public.set_google_play_provider_setting_by_worker(uuid,boolean,jsonb)', 'EXECUTE'), true,
  'The service role alone can execute the Worker-only Google Play setting RPC');

select tests.authenticate_as('google_play_admin');
select throws_ok($$select public.set_payment_provider_setting('google_play', true, '{}'::jsonb)$$,
  'P0001', 'GOOGLE_PLAY_REQUIRES_WORKER_READINESS', 'Browser admin cannot bypass Google Play runtime readiness');
select throws_ok($$select public.set_google_play_provider_setting_by_worker(tests.get_supabase_uid('google_play_admin'), true, '{}'::jsonb)$$,
  '42501', 'permission denied for function set_google_play_provider_setting_by_worker', 'Browser JWT cannot call the service-role Google Play setting RPC');
select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$select public.set_google_play_provider_setting_by_worker(tests.get_supabase_uid('google_play_admin'), true, '{}'::jsonb)$$,
  'Worker may enable Google Play for an active Super Admin after runtime readiness checks');
select is((select enabled from public.payment_provider_settings where provider = 'google_play'), true,
  'Worker readiness gate stores the requested Google Play state');

select set_config('role', 'authenticated', true);
select tests.authenticate_as('google_play_owner');
select set_config('test.google_play_order', public.create_billing_order(
  'google_play', 'starter', '94000000-0000-4000-8000-000000000002')::text, true);
select is(current_setting('test.google_play_order')::jsonb ->> 'productCode', 'starter',
  'The server returns the requested catalog product code');
select is(current_setting('test.google_play_order')::jsonb ->> 'amountIdr', '19000',
  'The server owns the final Starter price');
select is(current_setting('test.google_play_order')::jsonb ->> 'googlePlayProductId', 'starter',
  'The server snapshots the configured Play product ID');
select is(current_setting('test.google_play_order')::jsonb ->> 'googlePlayBasePlanId', 'prepaid-2m',
  'The server snapshots the configured prepaid base-plan ID');
select ok((current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId') ~ '^[0-9a-f]{32}$',
  'The server creates a non-PII per-order Play account identifier');
select tests.authenticate_as('google_play_admin');
select is((select google_play_product_id_snapshot from public.billing_orders
  where id = (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid), 'starter',
  'The order ledger retains the server-owned product snapshot');

select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$insert into public.billing_orders(id, owner_id, provider, product_code, product_name_snapshot, amount_idr,
  currency, guest_limit_snapshot, duration_months_snapshot, idempotency_key, external_order_id,
  google_play_product_id_snapshot, google_play_base_plan_id_snapshot, google_play_account_id)
  values ('94000000-0000-4000-8000-000000000003', tests.get_supabase_uid('google_play_owner'), 'google_play',
    'starter', 'Starter', 19000, 'IDR', 200, 2, '94000000-0000-4000-8000-000000000003',
    'TEST-GOOGLE-INVALID-SNAPSHOT', null, null, null)$$,
  '23514', null, 'The database rejects Google Play orders without a complete product/account snapshot');

select set_config('test.google_play_paid', public.apply_google_play_status(
  (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId', repeat('a', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_PENDING',
  repeat('a', 64), 'play_verification')::text, true);
select is(current_setting('test.google_play_paid')::jsonb ->> 'status', 'paid',
  'A server-verified active prepaid purchase marks the order paid');
select is((current_setting('test.google_play_paid')::jsonb ->> 'entitlementGranted')::boolean, true,
  'Only a verified active purchase grants quota entitlement');
select is((select count(*)::int from public.guest_quota_licenses
  where order_id = (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid), 1,
  'The verified order receives exactly one quota license');
select set_config('test.google_play_duplicate', public.apply_google_play_status(
  (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId', repeat('a', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_PENDING',
  repeat('a', 64), 'play_verification')::text, true);
select is((current_setting('test.google_play_duplicate')::jsonb ->> 'duplicate')::boolean, true,
  'Repeated server verification is idempotent');
select is((select count(*)::int from public.guest_quota_licenses
  where order_id = (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid), 1,
  'Repeated verification does not duplicate the quota license');
select throws_ok($$select public.apply_google_play_status(
  (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId', repeat('b', 64),
  'basic', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34568', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('b', 64), 'play_verification')$$,
  'P0001', 'GOOGLE_PLAY_ORDER_MISMATCH', 'A verified token for another Play product cannot grant this order');
select throws_ok($$select public.apply_google_play_status(
  (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId', repeat('c', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '1 month',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34569', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('c', 64), 'play_verification')$$,
  'P0001', 'GOOGLE_PLAY_EXPIRY_MISMATCH', 'A subscription expiry inconsistent with the server-owned duration is rejected');

select set_config('role', 'authenticated', true);
select tests.authenticate_as('google_play_owner');
select set_config('test.google_play_order_two', public.create_billing_order(
  'google_play', 'starter', '94000000-0000-4000-8000-000000000004')::text, true);
select ok((current_setting('test.google_play_order_two')::jsonb ->> 'googlePlayAccountId')
  <> (current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId'),
  'Each purchase order receives a distinct account identifier');
select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$select public.apply_google_play_status(
  (current_setting('test.google_play_order_two')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order_two')::jsonb ->> 'googlePlayAccountId', repeat('a', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('b', 64), 'play_verification')$$,
  'P0001', 'GOOGLE_PLAY_TOKEN_REUSED', 'The same purchase token cannot grant entitlement to a second order');
select is((public.flag_google_play_order_review(
  (current_setting('test.google_play_order_two')::jsonb ->> 'id')::uuid,
  'OFFER_NOT_SUPPORTED', repeat('e', 64), 'play_verification') ->> 'status'), 'review_required',
  'The database accepts an offer-review reason and keeps the order out of entitlement');

select set_config('test.google_play_revoked', public.apply_google_play_status(
  (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId', repeat('a', 64),
  'starter', 'prepaid-2m', 'revoked', 'SUBSCRIPTION_REVOKED_BY_RTDN', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('c', 64), 'play_rtdn')::text, true);
select is(current_setting('test.google_play_revoked')::jsonb ->> 'status', 'revoked',
  'Authenticated RTDN revocation updates the order');
select is((select status from public.guest_quota_licenses
  where order_id = (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid), 'revoked',
  'RTDN revocation removes the active license');
select set_config('test.google_play_late_active', public.apply_google_play_status(
  (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId', repeat('a', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('d', 64), 'play_verification')::text, true);
select is(current_setting('test.google_play_late_active')::jsonb ->> 'status', 'revoked',
  'A later active verification cannot reactivate a revoked order');
select is((select status from public.guest_quota_licenses
  where order_id = (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid), 'revoked',
  'A late active verification leaves the revoked license inactive');

select set_config('role', 'authenticated', true);
select tests.authenticate_as('google_play_owner');
select is((public.get_my_entitlement() ->> 'guestLimit')::int, 50,
  'After revocation the account falls back to the server-owned Free quota');
select tests.authenticate_as('google_play_admin');
select lives_ok($$select public.set_payment_provider_setting('google_play', false, '{}'::jsonb)$$,
  'An authenticated Super Admin can disable Google Play');
select is((select enabled from public.payment_provider_settings where provider = 'google_play'), false,
  'The provider is left disabled after the readiness test');

select * from finish();
rollback;
