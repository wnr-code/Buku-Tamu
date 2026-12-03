-- Run only on a disposable local BukuTamu database with: supabase db test
begin;
select plan(22);

select tests.create_supabase_user('theme_owner', 'theme-owner@example.com');
select tests.create_supabase_user('theme_admin', 'theme-admin@example.com');
select tests.create_supabase_user('theme_other', 'theme-other@example.com');
update public.profiles set is_platform_admin = true where id = tests.get_supabase_uid('theme_admin');

select tests.authenticate_as('theme_owner');
select public.create_owned_event('71000000-0000-0000-0000-000000000001', 'Acara Formal Theme Test', 'Acara formal', 'Penyelenggara', now(), '', '', 'formal-theme-test', true, 'modern-green');
select ok((select bool_and(public.default_theme_for_event(event_type) = 'modern-green') from unnest(enum_range(null::public.event_type)) as event_types(event_type)), 'Every event type defaults to the single Free theme');
select ok((select column_default like '%modern-green%' from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'theme_id'), 'New event rows default to Modern Green');
select ok(public.is_valid_theme_for_event('modern-green', 'Pernikahan') and public.is_valid_theme_for_event('modern-green', 'Acara formal'), 'Modern Green is valid across event categories');
select throws_ok('select public.set_event_theme(''71000000-0000-0000-0000-000000000001'', ''royal-gold'')', null, null, 'A theme from another category is rejected');
select throws_ok('select public.set_event_theme(''71000000-0000-0000-0000-000000000001'', ''black-luxury'')', null, null, 'Free owner cannot apply Premium');
select throws_ok('select public.set_event_theme(''71000000-0000-0000-0000-000000000001'', ''clean-ivory'')', null, null, 'A previously Free theme now requires Premium entitlement');
select is(public.set_event_theme('71000000-0000-0000-0000-000000000001', 'modern-green'), 'modern-green', 'Modern Green works without subscription');
select throws_ok('update public.events set theme_id = ''modern-navy'' where id = ''71000000-0000-0000-0000-000000000001''', null, null, 'Direct table writes cannot bypass theme RPC');

select tests.authenticate_as('theme_admin');
select public.set_account_entitlement(tests.get_supabase_uid('theme_owner'), 'pro');
reset role; set role service_role;
select is(public.has_premium_entitlement(tests.get_supabase_uid('theme_owner')), false, 'Pro alone does not unlock Premium themes');

select tests.authenticate_as('theme_admin');
select public.set_account_entitlement(tests.get_supabase_uid('theme_owner'), 'premium');
select tests.authenticate_as('theme_owner');
select is(public.set_event_theme('71000000-0000-0000-0000-000000000001', 'black-luxury'), 'black-luxury', 'Active backend Premium entitlement unlocks Premium theme');
reset role; set role service_role;
select is(public.resolve_event_theme('71000000-0000-0000-0000-000000000001'), 'black-luxury', 'Public resolver returns owner-authorized effective theme');

select tests.authenticate_as('theme_other');
select throws_ok('select public.set_event_theme(''71000000-0000-0000-0000-000000000001'', ''clean-ivory'')', null, null, 'Another user cannot change event theme');
select tests.authenticate_as('theme_admin');
select public.set_platform_feature('premium_themes', false);
reset role; set role service_role;
select is(public.resolve_event_theme('71000000-0000-0000-0000-000000000001'), 'modern-green', 'Master Premium flag forces Modern Green Free fallback');

select tests.authenticate_as('theme_admin');
select public.set_platform_feature('premium_themes', true);
reset role; set role service_role;
update public.subscriptions set current_period_ends_at = now() - interval '1 day' where owner_id = tests.get_supabase_uid('theme_owner');
select is(public.resolve_event_theme('71000000-0000-0000-0000-000000000001'), 'modern-green', 'Expired subscription forces Modern Green fallback');
insert into public.entitlement_grants(owner_id, product_code, expires_at)
values (tests.get_supabase_uid('theme_owner'), 'premium_themes', now() + interval '30 days');
select tests.authenticate_as('theme_owner');
select ok((public.get_my_entitlement() ->> 'premium')::boolean
  and (public.get_my_entitlement() ->> 'currentPeriodEndsAt')::timestamptz > now(), 'Active grant supersedes an expired subscription timestamp');
reset role; set role service_role;
select is(public.resolve_event_theme('71000000-0000-0000-0000-000000000001'), 'black-luxury', 'Active one-time grant restores entitlement without payment integration');
update public.entitlement_grants set starts_at = now() - interval '2 days', expires_at = now() - interval '1 day' where owner_id = tests.get_supabase_uid('theme_owner');
select is(public.resolve_event_theme('71000000-0000-0000-0000-000000000001'), 'modern-green', 'Expired one-time grant no longer unlocks Premium');

select tests.authenticate_as('theme_admin');
select public.set_platform_feature('theme_gallery', false);
select tests.authenticate_as('theme_owner');
select throws_ok('select public.set_event_theme(''71000000-0000-0000-0000-000000000001'', ''modern-green'')', null, null, 'Disabled gallery rejects changes in backend');

reset role; set role service_role;
select public.record_error_report('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'Error', 'Sanitized test', '', '/app', 'web', 'test', '0.1.0');
select is((select occurrences from public.error_reports where fingerprint = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), 1::bigint, 'Error report starts at one occurrence');
select public.record_error_report('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'Error', 'Sanitized test', '', '/app', 'web', 'test', '0.1.0');
select is((select occurrences from public.error_reports where fingerprint = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), 2::bigint, 'Same fingerprint is deduplicated');
select tests.authenticate_as('theme_other');
select throws_ok('select * from public.list_error_reports(10)', null, null, 'Non-admin cannot list error diagnostics');
select throws_ok('select public.set_platform_feature(''theme_gallery'', true)', null, null, 'Non-admin cannot change feature flags');

select * from finish();
rollback;
