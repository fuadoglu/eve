-- EVE-008.1: HTTP property creation uses a session-bound, replay-safe entry point.
create policy idempotency_keys_property_create_read on app_private.idempotency_keys
  for select to app_executor using (
    actor_scope=(select app_private.current_actor_id())::text||':createProperty'
  );
create policy idempotency_keys_property_create_insert on app_private.idempotency_keys
  for insert to app_executor with check (
    actor_scope=(select app_private.current_actor_id())::text||':createProperty'
  );
create policy idempotency_keys_property_create_update on app_private.idempotency_keys
  for update to app_executor using (
    actor_scope=(select app_private.current_actor_id())::text||':createProperty'
  ) with check (
    actor_scope=(select app_private.current_actor_id())::text||':createProperty'
  );

grant create on schema api to app_executor;
create function api.create_property_idempotent(
  p_name text, p_area text, p_property_type text, p_idempotency_key text
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := app_private.current_actor_id();
  v_scope text := v_actor::text||':createProperty';
  v_prior app_private.idempotency_keys%rowtype;
  v_property_id uuid;
  v_result jsonb;
  v_hash text;
  v_now timestamptz;
begin
  if v_actor is null or not api.is_my_session_active() then
    raise exception using errcode='28000', message='active_session_required';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 120
     or p_area is null or length(btrim(p_area)) not between 1 and 160
     or p_property_type is null or p_property_type not in ('apartment','house','villa','other')
     or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception using errcode='22023', message='invalid_property_request';
  end if;

  v_hash := encode(extensions.digest(convert_to(
    jsonb_build_array(btrim(p_name),btrim(p_area),p_property_type)::text,'UTF8'
  ),'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_scope||':'||p_idempotency_key,0)
  );
  v_now := clock_timestamp();
  select * into v_prior from app_private.idempotency_keys
    where actor_scope=v_scope and key=p_idempotency_key for update;

  if found and v_prior.expires_at>v_now then
    if v_prior.operation_id<>'createProperty' or v_prior.request_hash<>v_hash then
      raise exception using errcode='23505', message='idempotency_key_payload_conflict';
    end if;
    v_property_id := v_prior.result_id;
  else
    select created.id into strict v_property_id from api.create_property(
      btrim(p_name),btrim(p_area),p_property_type
    ) as created;
    insert into app_private.idempotency_keys(actor_scope,key,request_hash,operation_id,response_status,result_id,created_at,expires_at)
      values (v_scope,p_idempotency_key,v_hash,'createProperty',201,v_property_id,v_now,v_now+interval '24 hours')
    on conflict (actor_scope,key) do update set request_hash=excluded.request_hash,
      operation_id=excluded.operation_id,response_status=excluded.response_status,
      result_id=excluded.result_id,created_at=excluded.created_at,expires_at=excluded.expires_at;
  end if;

  select jsonb_build_object(
    'id',p.id,'owner_account_id',p.owner_account_id,'name',p.name,'area',p.area,
    'property_type',p.property_type,'readiness',p.readiness,'subscription_state',s.state,
    'trial_ends_at',case when s.state='trialing' then s.current_end else null end,
    'permission','owner','version',p.version,'created_at',p.created_at,'updated_at',p.updated_at
  ) into v_result
  from app_private.properties p
  join app_private.subscriptions s on s.property_id=p.id and s.owner_account_id=p.owner_account_id
  where p.id=v_property_id and app_private.is_owner(p.owner_account_id);

  if v_result is null then
    raise exception using errcode='P0002', message='property_not_found';
  end if;
  return v_result;
end;
$$;

revoke all on function api.create_property_idempotent(text,text,text,text)
  from public, anon, authenticated;
grant execute on function api.create_property_idempotent(text,text,text,text) to authenticated;
grant app_executor to current_user with set true, inherit false;
alter function api.create_property_idempotent(text,text,text,text) owner to app_executor;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
