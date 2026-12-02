begin;
select plan(8);

select ok('Kantor desa' = any(enum_range(null::public.event_type)::text[]), 'Village office event type is available');
select ok('Sekolah' = any(enum_range(null::public.event_type)::text[]), 'School event type is available');
select ok('Pesantren' = any(enum_range(null::public.event_type)::text[]), 'Pesantren event type is available');
select ok('Perusahaan' = any(enum_range(null::public.event_type)::text[]), 'Company event type is available');
select ok('Hotel' = any(enum_range(null::public.event_type)::text[]), 'Hotel event type is available');
select has_column('public', 'guests', 'visit_purpose', 'Guest purpose has a structured column');
select col_is_null('public', 'guests', 'visit_purpose', 'Purpose remains optional for legacy entries');
select ok(exists(
  select 1 from pg_constraint
  where conrelid = 'public.guests'::regclass
    and conname = 'guests_visit_purpose_length'
    and contype = 'c'
), 'Purpose length is constrained at the database boundary');

select * from finish();
rollback;
