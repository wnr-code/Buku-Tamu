-- Local-only coverage for Google Play prepaid order snapshots and server-only entitlement RPCs.
-- Requires migrations through 202612030018; never run against production.
begin;
select plan(49);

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
  'Worker may enable Google Play for an active Super Admin through the audited activation flow');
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

select throws_ok($$select public.apply_google_play_status(
  (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId', repeat('f', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('f', 64), 'play_rtdn')$$,
  'P0001', 'INVALID_GOOGLE_PLAY_STATUS', 'Google Play state writes require an in-app Developer API verification');
select throws_ok($$insert into public.billing_provider_events(provider, event_key, order_id, provider_status, source)
  values ('google_play', repeat('8', 64),
    (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid, 'SUBSCRIPTION_STATE_ACTIVE', 'play_rtdn')$$,
  '23514', null, 'The billing event ledger rejects retired Google Play notification sources');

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
select throws_ok($$select public.apply_google_play_status(
  (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId', repeat('a', 64),
  'starter', 'prepaid-2m', 'revoked', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('6', 64), 'play_verification')$$,
  'P0001', 'INVALID_GOOGLE_PLAY_REVOCATION', 'The Worker cannot revoke from an active or ambiguous Developer API state');
select throws_ok($$select public.apply_google_play_status(
  (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_order')::jsonb ->> 'googlePlayAccountId', repeat('a', 64),
  'starter', 'prepaid-2m', 'revoked', 'SUBSCRIPTION_STATE_EXPIRED', null,
  now() - interval '1 minute', 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('5', 64), 'play_verification')$$,
  'P0001', 'INVALID_GOOGLE_PLAY_REVOCATION', 'The Developer API revoke fallback requires a future Play expiry');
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
  'starter', 'prepaid-2m', 'revoked', 'SUBSCRIPTION_STATE_EXPIRED', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('c', 64), 'play_verification')::text, true);
select is(current_setting('test.google_play_revoked')::jsonb ->> 'status', 'revoked',
  'A Developer API early-expiry result updates the order to revoked');
select is((select status from public.guest_quota_licenses
  where order_id = (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid), 'revoked',
  'The server-verified revoke removes the active license');
-- Simulate a stale entitlement row to verify terminal order reconciliation remains fail-closed.
update public.guest_quota_licenses set status = 'active', expires_at = now() + interval '1 month'
where order_id = (current_setting('test.google_play_order')::jsonb ->> 'id')::uuid;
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
  'A late active response cannot revive a stale license for a revoked order');

select set_config('role', 'authenticated', true);
select tests.authenticate_as('google_play_owner');
select set_config('test.google_play_early_revoke_order', public.create_billing_order(
  'google_play', 'starter', '94000000-0000-4000-8000-000000000006')::text, true);
select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_config('test.google_play_early_paid', public.apply_google_play_status(
  (current_setting('test.google_play_early_revoke_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_early_revoke_order')::jsonb ->> 'googlePlayAccountId', repeat('f', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34570', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('1', 64), 'play_verification')::text, true);
select is(current_setting('test.google_play_early_paid')::jsonb ->> 'status', 'paid',
  'The API-revocation scenario begins with a verified paid order');
select is((current_setting('test.google_play_early_paid')::jsonb ->> 'entitlementGranted')::boolean, true,
  'The API-revocation scenario begins with an active license');
select set_config('test.google_play_early_revoked', public.apply_google_play_status(
  (current_setting('test.google_play_early_revoke_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_early_revoke_order')::jsonb ->> 'googlePlayAccountId', repeat('f', 64),
  'starter', 'prepaid-2m', 'revoked', 'SUBSCRIPTION_STATE_EXPIRED', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34570', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('2', 64), 'play_verification')::text, true);
select is(current_setting('test.google_play_early_revoked')::jsonb ->> 'status', 'revoked',
  'Developer API EXPIRED state before the stored expiry revokes the order');
select is((select status from public.guest_quota_licenses
  where order_id = (current_setting('test.google_play_early_revoke_order')::jsonb ->> 'id')::uuid), 'revoked',
  'Developer API early revoke deactivates the previously active license');
select is((public.apply_google_play_status(
  (current_setting('test.google_play_early_revoke_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_early_revoke_order')::jsonb ->> 'googlePlayAccountId', repeat('f', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34570', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('3', 64), 'play_verification') ->> 'status'), 'revoked',
  'A later active Developer API response cannot restore a revoked license');
select is((select status from public.guest_quota_licenses
  where order_id = (current_setting('test.google_play_early_revoke_order')::jsonb ->> 'id')::uuid), 'revoked',
  'A late active response leaves the early-revoked license inactive');

select set_config('role', 'authenticated', true);
select tests.authenticate_as('google_play_owner');
select set_config('test.google_play_expiring_order', public.create_billing_order(
  'google_play', 'starter', '94000000-0000-4000-8000-000000000007')::text, true);
select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_config('test.google_play_expiry_paid', public.apply_google_play_status(
  (current_setting('test.google_play_expiring_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_expiring_order')::jsonb ->> 'googlePlayAccountId', repeat('9', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34571', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('7', 64), 'play_verification')::text, true);
select is(current_setting('test.google_play_expiry_paid')::jsonb ->> 'status', 'paid',
  'A separate order receives an active license before expiry reconciliation');
select set_config('test.google_play_expired', public.apply_google_play_status(
  (current_setting('test.google_play_expiring_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_expiring_order')::jsonb ->> 'googlePlayAccountId', repeat('9', 64),
  'starter', 'prepaid-2m', 'expired', 'SUBSCRIPTION_STATE_EXPIRED', now() - interval '1 minute',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34571', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('8', 64), 'play_verification')::text, true);
select is(current_setting('test.google_play_expired')::jsonb ->> 'status', 'expired',
  'A Developer API expired state updates the order');
select is((select status from public.guest_quota_licenses
  where order_id = (current_setting('test.google_play_expiring_order')::jsonb ->> 'id')::uuid), 'expired',
  'Expiry reconciliation marks the license expired instead of leaving it active');
select is((public.flag_google_play_order_review(
  (current_setting('test.google_play_expiring_order')::jsonb ->> 'id')::uuid,
  'PURCHASE_STATE_UNSUPPORTED', repeat('6', 64), 'play_verification') ->> 'status'), 'expired',
  'A review flag cannot reopen an already expired order');
-- Migration 015 could leave an active license on an order that had already been marked expired.
update public.guest_quota_licenses set status = 'active', expires_at = now() + interval '1 month'
where order_id = (current_setting('test.google_play_expiring_order')::jsonb ->> 'id')::uuid;
select is((public.apply_google_play_status(
  (current_setting('test.google_play_expiring_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_expiring_order')::jsonb ->> 'googlePlayAccountId', repeat('9', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34571', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('0', 64), 'play_verification') ->> 'status'), 'expired',
  'A later active response cannot restore a terminally expired purchase');
select is((public.apply_google_play_status(
  (current_setting('test.google_play_expiring_order')::jsonb ->> 'id')::uuid,
  current_setting('test.google_play_expiring_order')::jsonb ->> 'googlePlayAccountId', repeat('9', 64),
  'starter', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '2 months',
  now() - interval '1 minute', 'GPA.1234-5678-9012-34571', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('4', 64), 'play_verification') ->> 'entitlementGranted'), 'false',
  'A late active response grants no entitlement to an expired order');
select is((select status from public.guest_quota_licenses
  where order_id = (current_setting('test.google_play_expiring_order')::jsonb ->> 'id')::uuid), 'expired',
  'A terminal expiry reconciliation clears a stale active license from the older migration path');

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
