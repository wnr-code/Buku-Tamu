-- Free's approved allowance is based on attendee_count across all events; no event-count cap was approved.
-- Keep optional Super Admin event_limit_override support, but never infer a package limit of two.

alter table public.subscriptions alter column event_limit set default null;
update public.subscriptions set event_limit = null where plan_code = 'free';

create or replace function public.get_account_event_limit(p_owner_id uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select s.event_limit_override
  from (select 1) as anchor
  left join public.subscriptions s on s.owner_id = p_owner_id;
$$;

revoke all on function public.get_account_event_limit(uuid) from public, anon, authenticated;
grant execute on function public.get_account_event_limit(uuid) to service_role;
