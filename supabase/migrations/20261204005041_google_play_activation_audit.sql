-- Super Admin activation replaces the retired environment readiness marker.
-- Persist the acknowledgement atomically with provider state and the actor audit.
create or replace function public.set_google_play_provider_setting_by_worker(
  p_updated_by uuid, p_enabled boolean, p_public_config jsonb default '{}'::jsonb
) returns public.payment_provider_settings
language plpgsql volatile security definer set search_path = '' as $$
declare v_row public.payment_provider_settings;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'WORKER_ROLE_REQUIRED'; end if;
  if p_updated_by is null or not exists (
    select 1 from public.profiles p where p.id = p_updated_by
      and p.account_status = 'active' and p.is_platform_admin
  ) then raise exception 'NOT_AUTHORIZED'; end if;
  if p_public_config is null or jsonb_typeof(p_public_config) <> 'object' or length(p_public_config::text) > 8000 then
    raise exception 'INVALID_PROVIDER_CONFIG';
  end if;
  if exists(select 1 from jsonb_object_keys(p_public_config) as config(key)
    where config.key not in ('profileUrl', 'note')) then
    raise exception 'INVALID_OR_SECRET_CONFIG_KEY';
  end if;
  if exists(select 1 from jsonb_each(p_public_config) as config(key, value)
    where jsonb_typeof(config.value) <> 'string' or length(config.value #>> '{}') > 1000) then
    raise exception 'INVALID_PROVIDER_CONFIG_VALUE';
  end if;

  insert into public.payment_provider_settings(provider, enabled, public_config, updated_by, updated_at)
  values ('google_play', coalesce(p_enabled, false), p_public_config, p_updated_by, now())
  on conflict(provider) do update set enabled = excluded.enabled, public_config = excluded.public_config,
    updated_by = excluded.updated_by, updated_at = now()
  returning * into v_row;

  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (
    p_updated_by,
    case when v_row.enabled then 'platform.google_play_readiness_acknowledged'
      else 'platform.google_play_provider_disabled' end,
    'payment_provider', 'google_play',
    jsonb_build_object(
      'provider', 'google_play',
      'enabled', v_row.enabled,
      'readinessAcknowledged', v_row.enabled,
      'readinessCheck', 'google_play_developer_api_credentials_and_package',
      'source', 'super_admin_platform_settings'
    )
  );
  return v_row;
end;
$$;

revoke all on function public.set_google_play_provider_setting_by_worker(uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.set_google_play_provider_setting_by_worker(uuid, boolean, jsonb) to service_role;
