-- Local-only assertions for retiring alternative payment integrations.
-- Requires migrations through 202612030018; never run against production.
begin;
select plan(14);

select tests.create_supabase_user('google_only_owner', 'google-only-owner@example.com');
select tests.create_supabase_user('google_only_admin', 'google-only-admin@example.com');
update public.profiles set is_platform_admin = true where id = tests.get_supabase_uid('google_only_admin');

select is((select count(*)::int from public.payment_provider_settings), 1,
  'Only one provider setting remains');
select is((select string_agg(provider, ',' order by provider) from public.payment_provider_settings), 'google_play',
  'Google Play is the only configurable payment provider');
select is((select enabled from public.payment_provider_settings where provider = 'google_play'), false,
  'Google Play remains disabled by default');
select ok((select pg_get_constraintdef(oid) ilike '%midtrans%'
  from pg_constraint where conrelid = 'public.billing_orders'::regclass and conname = 'billing_orders_provider_check'),
  'The historical ledger constraint remains compatible with retained legacy order rows');
select is((select count(*)::int from public.billing_products where active), 7,
  'The approved seven-product catalog is unchanged');

select tests.authenticate_as('google_only_owner');
select throws_ok($$select public.create_billing_order('google_play', 'starter', '95000000-0000-4000-8000-000000000001')$$,
  'P0001', 'PROVIDER_DISABLED', 'New Google Play checkout remains blocked by the disabled setting');
select throws_ok($$select public.create_billing_order('midtrans', 'starter', '95000000-0000-4000-8000-000000000002')$$,
  'P0001', 'PROVIDER_CHECKOUT_NOT_IMPLEMENTED', 'A retired provider cannot create a new order through the authenticated RPC');
select throws_ok($$select public.create_billing_order('xendit', 'starter', '95000000-0000-4000-8000-000000000003')$$,
  'P0001', 'PROVIDER_CHECKOUT_NOT_IMPLEMENTED', 'An unimplemented provider cannot create a new order');
select throws_ok($$select public.create_billing_order('trakteer', 'starter', '95000000-0000-4000-8000-000000000004')$$,
  'P0001', 'PROVIDER_CHECKOUT_NOT_IMPLEMENTED', 'A retired receipt provider cannot create an order');

select tests.authenticate_as('google_only_admin');
select throws_ok($$select public.set_payment_provider_setting('midtrans', false, '{}'::jsonb)$$,
  'P0001', 'INVALID_PROVIDER', 'Browser admin RPC rejects retired provider configuration');
select throws_ok($$select public.set_payment_provider_setting('google_play', true, '{}'::jsonb)$$,
  'P0001', 'GOOGLE_PLAY_REQUIRES_WORKER_READINESS', 'Browser admin RPC cannot enable Google Play without the Worker gate');

select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$insert into public.billing_orders(id, owner_id, provider, product_code, product_name_snapshot,
  amount_idr, currency, guest_limit_snapshot, duration_months_snapshot, idempotency_key, external_order_id)
  values ('95000000-0000-4000-8000-000000000010', tests.get_supabase_uid('google_only_owner'), 'midtrans',
    'starter', 'Starter', 19000, 'IDR', 200, 2, '95000000-0000-4000-8000-000000000010', 'TEST-RETIRED-ORDER')$$,
  'P0001', 'PAYMENT_PROVIDER_RETIRED', 'Service-role direct inserts cannot create new legacy-provider orders');
select throws_ok($$insert into public.billing_provider_events(provider, event_key, provider_status, source)
  values ('midtrans', repeat('a', 64), 'settlement', 'notification')$$,
  'P0001', 'PAYMENT_PROVIDER_RETIRED', 'New verification events are restricted to Google Play');
select throws_ok($$insert into public.payment_webhook_events(provider, external_id, payload_sha256, status, detail)
  values ('trakteer', 'retired-receipt-01', repeat('b', 64), 'review_required', 'legacy webhook retired')$$,
  'P0001', 'PAYMENT_PROVIDER_RETIRED', 'New legacy webhook receipts are rejected while history remains readable');

select set_config('role', 'authenticated', true);
select tests.authenticate_as('google_only_owner');
select * from finish();
rollback;
