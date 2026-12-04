-- Local-only coverage for the Google Play order ledger and account-wide attendee quota.
-- Requires migrations through 202612030018; never run against production.
begin;
select plan(49);

select tests.create_supabase_user('payment_quota_free', 'payment-quota-free@example.com');
select tests.create_supabase_user('payment_quota_overlap', 'payment-quota-overlap@example.com');
select tests.create_supabase_user('payment_quota_pro', 'payment-quota-pro@example.com');
select tests.create_supabase_user('payment_quota_verified', 'payment-quota-verified@example.com');
select tests.create_supabase_user('payment_quota_staff', 'payment-quota-staff@example.com');
select tests.create_supabase_user('payment_quota_staff_owner', 'payment-quota-staff-owner@example.com');
select tests.create_supabase_user('payment_quota_admin', 'payment-quota-admin@example.com');
update public.profiles set is_platform_admin = true where id = tests.get_supabase_uid('payment_quota_admin');

-- Paid rows below are fixtures for entitlement resolution only. The verified user is
-- intentionally left with a created order and receives no license until the RPC is called.
insert into public.billing_orders(id, owner_id, provider, product_code, product_name_snapshot, amount_idr, currency,
  guest_limit_snapshot, duration_months_snapshot, idempotency_key, external_order_id, status,
  google_play_product_id_snapshot, google_play_base_plan_id_snapshot, google_play_account_id)
values
  ('90000000-0000-4000-8000-000000000001', tests.get_supabase_uid('payment_quota_overlap'), 'google_play', 'plus', 'Plus', 99999, 'IDR', 1500, 2, '90000000-0000-4000-8000-000000000011', 'TEST-OVERLAP-PLUS', 'paid', 'plus', 'prepaid-2m', '00000000000000000000000000000001'),
  ('90000000-0000-4000-8000-000000000002', tests.get_supabase_uid('payment_quota_overlap'), 'google_play', 'pro', 'Pro', 149000, 'IDR', 3000, 3, '90000000-0000-4000-8000-000000000012', 'TEST-OVERLAP-PRO', 'paid', 'pro', 'prepaid-3m', '00000000000000000000000000000002'),
  ('90000000-0000-4000-8000-000000000003', tests.get_supabase_uid('payment_quota_overlap'), 'google_play', 'unlimited', 'Unlimited', 500000, 'IDR', null, 6, '90000000-0000-4000-8000-000000000013', 'TEST-OVERLAP-UNLIMITED', 'paid', 'unlimited', 'prepaid-6m', '00000000000000000000000000000003'),
  ('91000000-0000-4000-8000-000000000001', tests.get_supabase_uid('payment_quota_pro'), 'google_play', 'pro', 'Pro', 149000, 'IDR', 3000, 3, '91000000-0000-4000-8000-000000000011', 'TEST-PRO-ACTIVE', 'paid', 'pro', 'prepaid-3m', '00000000000000000000000000000004'),
  ('92000000-0000-4000-8000-000000000001', tests.get_supabase_uid('payment_quota_verified'), 'google_play', 'plus', 'Plus', 99999, 'IDR', 1500, 2, '92000000-0000-4000-8000-000000000011', 'TEST-VERIFIED-ORDER', 'created', 'plus', 'prepaid-2m', '00000000000000000000000000000005');
insert into public.guest_quota_licenses(owner_id, order_id, product_code, guest_limit, starts_at, expires_at, status)
values
  (tests.get_supabase_uid('payment_quota_overlap'), '90000000-0000-4000-8000-000000000001', 'plus', 1500, now() - interval '1 hour', now() + interval '2 months', 'active'),
  (tests.get_supabase_uid('payment_quota_overlap'), '90000000-0000-4000-8000-000000000002', 'pro', 3000, now() - interval '1 hour', now() + interval '3 months', 'active'),
  (tests.get_supabase_uid('payment_quota_overlap'), '90000000-0000-4000-8000-000000000003', 'unlimited', null, now() - interval '1 hour', now() + interval '6 months', 'active'),
  (tests.get_supabase_uid('payment_quota_pro'), '91000000-0000-4000-8000-000000000001', 'pro', 3000, now() - interval '1 hour', now() + interval '3 months', 'active');
insert into public.events(id, owner_id, name, event_type, organizer, starts_at, public_slug)
values ('a6000000-0000-4000-8000-000000000001', tests.get_supabase_uid('payment_quota_staff_owner'), 'Staff Purchase Test', 'Lainnya', 'Owner', now(), 'staff-purchase-test');
insert into public.event_staff(event_id, user_id, invited_email, display_name, role, status, can_manage_guests, invited_by)
values ('a6000000-0000-4000-8000-000000000001', tests.get_supabase_uid('payment_quota_staff'), 'payment-quota-staff@example.com', 'Petugas Paket', 'staff', 'active', true, tests.get_supabase_uid('payment_quota_staff_owner'));

select is((select count(*)::int from public.billing_products where active), 7, 'The final catalog contains Free and all six paid products');
select is((select coalesce(guest_limit::text, 'unlimited') || '/' || price_idr::text || '/' || coalesce(duration_months::text, 'selamanya') from public.billing_products where product_code = 'free'), '50/0/selamanya', 'Free remains fifty attendees with no expiry');
select is((select guest_limit::text || '/' || price_idr::text || '/' || duration_months::text from public.billing_products where product_code = 'starter'), '200/19000/2', 'Starter matches the final quota, price, and prepaid duration');
select is((select guest_limit::text || '/' || price_idr::text || '/' || duration_months::text from public.billing_products where product_code = 'basic'), '350/29000/2', 'Basic matches the final quota, price, and prepaid duration');
select is((select guest_limit::text || '/' || price_idr::text || '/' || duration_months::text from public.billing_products where product_code = 'standard'), '850/49000/2', 'Standard matches the final quota, price, and prepaid duration');
select is((select guest_limit::text || '/' || price_idr::text || '/' || duration_months::text from public.billing_products where product_code = 'plus'), '1500/99999/2', 'Plus matches the final quota, price, and prepaid duration');
select is((select guest_limit::text || '/' || price_idr::text || '/' || duration_months::text from public.billing_products where product_code = 'pro'), '3000/149000/3', 'Pro matches the final quota, price, and prepaid duration');
select is((select coalesce(guest_limit::text, 'unlimited') || '/' || price_idr::text || '/' || duration_months::text from public.billing_products where product_code = 'unlimited'), 'unlimited/500000/6', 'Unlimited matches the final price and prepaid duration');
select is((select string_agg(product_code || ':' || google_play_product_id || ':' || google_play_base_plan_id, ',' order by product_code)
  from public.billing_products where product_code <> 'free'),
  'basic:basic:prepaid-2m,plus:plus:prepaid-2m,pro:pro:prepaid-3m,standard:standard:prepaid-2m,starter:starter:prepaid-2m,unlimited:unlimited:prepaid-6m',
  'All final Google Play product and prepaid base-plan IDs are stored in the local catalog');

select tests.authenticate_as('payment_quota_free');
select is((public.get_my_entitlement() ->> 'guestLimit')::int, 50, 'Free account falls back to fifty attendees');
select lives_ok($$select public.create_owned_event('a1000000-0000-4000-8000-000000000001', 'Quota Event One', 'Lainnya', 'Owner', now(), '', '', 'quota-event-one', true, 'modern-green')$$, 'First quota event is created');
select lives_ok($$select public.create_owned_event('a1000000-0000-4000-8000-000000000002', 'Quota Event Two', 'Lainnya', 'Owner', now(), '', '', 'quota-event-two', true, 'modern-green')$$, 'Second quota event is created');
select set_config('test.reservation_one', (public.reserve_guest_quota('a1000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 30) ->> 'reservationId'), true);
select set_config('test.reservation_two_result', public.reserve_guest_quota('a1000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-000000000003', 30)::text, true);
select is((current_setting('test.reservation_two_result')::jsonb ->> 'units')::int, 20, 'Reservation grants only remaining account-wide capacity across events');
select set_config('test.reservation_two', (current_setting('test.reservation_two_result')::jsonb ->> 'reservationId'), true);
select lives_ok($$insert into public.guests(id, event_id, idempotency_key, guest_name, attendee_count, input_method, quota_reservation_id, quota_device_id)
  values ('a4000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001', 'Tamu Event Satu', 30, 'staff', current_setting('test.reservation_one')::uuid, 'a2000000-0000-4000-8000-000000000001')$$, 'First event consumes its reservation');
select lives_ok($$insert into public.guests(id, event_id, idempotency_key, guest_name, attendee_count, input_method, quota_reservation_id, quota_device_id)
  values ('a4000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000002', 'Tamu Event Dua', 20, 'staff', current_setting('test.reservation_two')::uuid, 'a2000000-0000-4000-8000-000000000003')$$, 'Second event consumes the partial cross-event reservation');
select is((public.get_my_entitlement() ->> 'guestUsage')::int, 50, 'Usage sums attendee_count across all events');
select is((public.get_my_entitlement() ->> 'guestAvailable')::int, 0, 'Active reservations and account-wide usage exhaust Free capacity');
select throws_ok($$select public.reserve_guest_quota('a1000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-000000000004', 1)$$, 'P0001', 'GUEST_QUOTA_EXHAUSTED', 'The server rejects allocations beyond the Free quota');
select throws_ok($$insert into public.guests(id, event_id, idempotency_key, guest_name, attendee_count, input_method)
  values ('a4000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000003', 'Unreserved Guest', 1, 'staff')$$, 'P0001', 'GUEST_QUOTA_RESERVATION_REQUIRED', 'A staff insert cannot bypass server-issued reservations');
select throws_ok($$update public.guests set attendee_count = 31 where id = 'a4000000-0000-4000-8000-000000000001'$$, 'P0001', 'GUEST_QUOTA_EXHAUSTED', 'Guest updates cannot increase account usage past the active limit');
select throws_ok($$update public.guests set quota_device_id = 'a2000000-0000-4000-8000-000000000099' where id = 'a4000000-0000-4000-8000-000000000001'$$, 'P0001', 'QUOTA_RESERVATION_IMMUTABLE', 'Consumed quota reservations cannot be reassigned after insert');
select lives_ok($$update public.guests set attendee_count = 19 where id = 'a4000000-0000-4000-8000-000000000002'$$, 'Reducing a guest count remains allowed at quota');
select is((public.get_my_entitlement() ->> 'guestUsage')::int, 49, 'Reducing attendee_count frees one account-wide unit');
select set_config('test.reservation_three', (public.reserve_guest_quota('a1000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000005', 'a3000000-0000-4000-8000-000000000005', 1) ->> 'reservationId'), true);
select throws_ok($$insert into public.guests(id, event_id, idempotency_key, guest_name, attendee_count, input_method, quota_reservation_id, quota_device_id)
  values ('a4000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000004', 'Wrong Device', 1, 'staff', current_setting('test.reservation_three')::uuid, 'a2000000-0000-4000-8000-000000000006')$$, 'P0001', 'INVALID_QUOTA_RESERVATION', 'Reservation cannot be used by a different device');
select is(public.release_guest_quota_reservation(current_setting('test.reservation_three')::uuid, 'a2000000-0000-4000-8000-000000000005'), true, 'Unused server allocation can be released');
select is((public.get_my_entitlement() ->> 'guestAvailable')::int, 1, 'Released reservation returns the unused quota');
select is((select count(*)::int from public.guests where event_id in ('a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002')), 2, 'Quota failures preserve previously recorded guest rows');

select tests.authenticate_as('payment_quota_overlap');
select is(public.get_my_entitlement() ->> 'guestProductCode', 'unlimited', 'Overlapping licenses select the highest active limit');
select is(public.get_my_entitlement() -> 'guestLimit', 'null'::jsonb, 'Unlimited is represented as an unbounded attendee quota');
select tests.authenticate_as('payment_quota_pro');
select is(public.get_my_entitlement() ->> 'guestProductCode', 'pro', 'Pro wins when it is the highest active license');
select is((public.get_my_entitlement() ->> 'guestLimit')::int, 3000, 'Pro quota is the final 3,000 attendees');

select tests.authenticate_as('payment_quota_verified');
select is((public.get_my_entitlement() ->> 'guestLimit')::int, 50, 'A created order alone grants no paid quota');
select tests.authenticate_as('payment_quota_staff');
select throws_ok($$select public.create_billing_order('google_play', 'plus', '93000000-0000-4000-8000-000000000001')$$, 'P0001', 'NOT_TENANT_OWNER', 'Event staff cannot buy an account license for an owner tenant');
select tests.authenticate_as('payment_quota_free');
select throws_ok($$select public.create_billing_order('google_play', 'plus', '93000000-0000-4000-8000-000000000002')$$, 'P0001', 'PROVIDER_DISABLED', 'Google Play checkout stays closed while its provider setting is disabled');
select is(has_function_privilege('authenticated', 'public.set_google_play_provider_setting_by_worker(uuid,boolean,jsonb)', 'EXECUTE'), false, 'Authenticated role has no SQL execute privilege for the Worker-only Google Play RPC');
select is(has_function_privilege('service_role', 'public.set_google_play_provider_setting_by_worker(uuid,boolean,jsonb)', 'EXECUTE'), true, 'Service role alone receives execute privilege for the Worker-only Google Play RPC');
select tests.authenticate_as('payment_quota_admin');
select throws_ok($$select public.set_payment_provider_setting('midtrans', true, '{}'::jsonb)$$, 'P0001', 'INVALID_PROVIDER', 'Authenticated admin RPC rejects a retired provider');
select throws_ok($$select public.set_google_play_provider_setting_by_worker(tests.get_supabase_uid('payment_quota_admin'), true, '{}'::jsonb)$$, '42501', 'permission denied for function set_google_play_provider_setting_by_worker', 'Browser JWT cannot call the service-role-only Google Play setting RPC');
select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$select public.set_google_play_provider_setting_by_worker(tests.get_supabase_uid('payment_quota_admin'), true, '{}'::jsonb)$$, 'Worker service-role RPC can enable Google Play for an active Super Admin after server readiness validation');
select set_config('role', 'authenticated', true);
select tests.authenticate_as('payment_quota_admin');
select lives_ok($$select public.set_payment_provider_setting('google_play', false, '{}'::jsonb)$$, 'Authenticated Super Admin can disable Google Play');

-- Apply a mocked but structurally valid Developer API response. Payment status is
-- idempotent, and a terminal verified refund/revoke cannot restore entitlement.
select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_config('test.play_start', (now() - interval '1 minute')::text, true);
select set_config('test.play_expiry', ((now() - interval '1 minute') + interval '2 months')::text, true);
select set_config('test.apply_paid', public.apply_google_play_status(
  '92000000-0000-4000-8000-000000000001', '00000000000000000000000000000005', repeat('a', 64),
  'plus', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', current_setting('test.play_expiry')::timestamptz,
  current_setting('test.play_start')::timestamptz, 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('b', 64), 'play_verification')::text, true);
select is(current_setting('test.apply_paid')::jsonb ->> 'status', 'paid', 'A server-verified active prepaid purchase pays the order');
select is((current_setting('test.apply_paid')::jsonb ->> 'entitlementGranted')::boolean, true, 'Only a verified active purchase grants quota entitlement');
select set_config('test.apply_duplicate', public.apply_google_play_status(
  '92000000-0000-4000-8000-000000000001', '00000000000000000000000000000005', repeat('a', 64),
  'plus', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', current_setting('test.play_expiry')::timestamptz,
  current_setting('test.play_start')::timestamptz, 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('b', 64), 'play_verification')::text, true);
select is((current_setting('test.apply_duplicate')::jsonb ->> 'duplicate')::boolean, true, 'Duplicate verified status is acknowledged idempotently');
select is((select count(*)::int from public.guest_quota_licenses where order_id = '92000000-0000-4000-8000-000000000001'), 1, 'Duplicate verification does not create another license');
select set_config('test.apply_revoke', public.apply_google_play_status(
  '92000000-0000-4000-8000-000000000001', '00000000000000000000000000000005', repeat('a', 64),
  'plus', 'prepaid-2m', 'revoked', 'SUBSCRIPTION_STATE_EXPIRED', current_setting('test.play_expiry')::timestamptz,
  current_setting('test.play_start')::timestamptz, 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('c', 64), 'play_verification')::text, true);
select is(current_setting('test.apply_revoke')::jsonb ->> 'status', 'revoked', 'A Google-verified early revoke deactivates the license');
select is((select status from public.guest_quota_licenses where order_id = '92000000-0000-4000-8000-000000000001'), 'revoked', 'Revocation is stored on the entitlement ledger');
select set_config('role', 'authenticated', true);
select tests.authenticate_as('payment_quota_verified');
select is((public.get_my_entitlement() ->> 'guestLimit')::int, 50, 'After revoke, entitlement falls back to Free 50 without deleting data');
select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((public.apply_google_play_status(
  '92000000-0000-4000-8000-000000000001', '00000000000000000000000000000005', repeat('a', 64),
  'plus', 'prepaid-2m', 'active', 'SUBSCRIPTION_STATE_ACTIVE', current_setting('test.play_expiry')::timestamptz,
  current_setting('test.play_start')::timestamptz, 'GPA.1234-5678-9012-34567', 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  repeat('d', 64), 'play_verification') ->> 'status'), 'revoked', 'A later active response cannot restore a revoked order');
select is((select status from public.guest_quota_licenses where order_id = '92000000-0000-4000-8000-000000000001'), 'revoked', 'The revoked entitlement stays inactive after a later response');

select set_config('role', 'authenticated', true);
select tests.authenticate_as('payment_quota_verified');
select * from finish();
rollback;
