-- EVE-022.3: newly finalized public photographs point at the server-rendered
-- object. The signed upload always belongs to the original UUID key.
create function app_private.use_sanitized_public_photo() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.state='pending' and new.state='validated'
     and new.classification in ('public_property','public_guide')
     and new.mime in ('image/jpeg','image/png','image/webp') then
    if current_setting('app_private.prepared_public_photo',true) is distinct from new.id::text then
      raise exception using errcode='55000',message='public_photo_derivative_required';
    end if;
    new.object_key := 'public-photo/'||new.id::text;
  end if;
  return new;
end;
$$;
revoke all on function app_private.use_sanitized_public_photo() from public,anon,authenticated,service_role;
create trigger media_assets_public_photo_canonical before update of state
on app_private.media_assets for each row execute function app_private.use_sanitized_public_photo();

-- Only the adapter that has created the immutable derivative calls this bridge.
-- The transaction-local value guards the finalize protocol, while actor scope and
-- authorization are still enforced by the existing private command.
grant create on schema api to app_executor;
create function api.finalize_public_photo_for_server(
  p_actor_user_id uuid,p_media_id uuid,p_mime text,p_size_bytes bigint,
  p_sha256 text,p_idempotency_key text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_result jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role'
     or p_actor_user_id is null then
    raise exception using errcode='42501',message='server_adapter_required';
  end if;
  perform pg_catalog.set_config('request.jwt.claim.sub',p_actor_user_id::text,true);
  if not exists (select 1 from app_private.media_assets a where a.id=p_media_id
      and a.classification in ('public_property','public_guide')
      and a.mime in ('image/jpeg','image/png','image/webp')) then
    raise exception using errcode='P0002',message='public_photo_not_found';
  end if;
  perform pg_catalog.set_config('app_private.prepared_public_photo',p_media_id::text,true);
  v_result := app_private.finalize_media_upload(p_media_id,p_mime,p_size_bytes,null,p_sha256,p_idempotency_key);
  perform pg_catalog.set_config('app_private.prepared_public_photo','',true);
  return v_result;
end;
$$;
revoke all on function api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text)
  from public,anon,authenticated,service_role;
grant execute on function api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text) to service_role;
grant app_executor to current_user with set true, inherit false;
alter function api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text) owner to app_executor;
revoke app_executor from current_user;
revoke create on schema api from app_executor;

-- PostgREST sets the database role and may expose JWT claims only as JSON.
-- Check the role selected by the gateway without depending on legacy GUCs.
grant create on schema api to app_executor;
grant app_executor to current_user with set true, inherit false;
set role app_executor;

create or replace function api.finalize_media_upload_for_server(
  p_actor_user_id uuid,p_media_id uuid,p_mime text,p_size_bytes bigint,
  p_duration_seconds integer,p_sha256 text,p_idempotency_key text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
begin
  if current_setting('role',true) is distinct from 'service_role'
     or p_actor_user_id is null then
    raise exception using errcode='42501',message='server_adapter_required';
  end if;
  perform pg_catalog.set_config('request.jwt.claim.sub',p_actor_user_id::text,true);
  return app_private.finalize_media_upload(p_media_id,p_mime,p_size_bytes,
    p_duration_seconds,p_sha256,p_idempotency_key);
end;
$$;

create or replace function api.get_media_finalize_source_for_server(
  p_actor_user_id uuid,p_media_id uuid,p_idempotency_key text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_media app_private.media_assets%rowtype;
  v_prior app_private.idempotency_keys%rowtype;
  v_kind text;
begin
  if current_setting('role',true) is distinct from 'service_role'
     or p_actor_user_id is null or p_media_id is null
     or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception using errcode='42501',message='server_adapter_required';
  end if;
  perform pg_catalog.set_config('request.jwt.claim.sub',p_actor_user_id::text,true);

  select * into v_prior from app_private.idempotency_keys i
  where i.actor_scope=p_actor_user_id::text||':finalizeMedia' and i.key=p_idempotency_key;
  if found and v_prior.expires_at>statement_timestamp() then
    if v_prior.operation_id<>'finalizeMedia' or v_prior.result_id is distinct from p_media_id then
      raise exception using errcode='23505',message='idempotency_key_payload_conflict';
    end if;
    select * into v_media from app_private.media_assets a
    where a.id=p_media_id and a.state='validated' and a.deleted_at is null
      and app_private.can_write_media(a.property_id,a.owner_account_id,a.classification)
      and (a.classification<>'private_inventory' or
        app_private.has_property_capability(a.property_id,a.owner_account_id,'inventory.manage'));
    if not found then raise exception using errcode='42501',message='media_capability_required'; end if;
    v_kind := case when v_media.mime like 'image/%' then 'image'
      when v_media.mime='video/mp4' then 'video'
      when v_media.mime in ('audio/webm','audio/mp4') then 'audio'
      else 'document' end;
    return jsonb_build_object('replay',true,'result',jsonb_build_object(
      'id',v_media.id,'property_id',v_media.property_id,'kind',v_kind,
      'classification',v_media.classification::text,'status',v_media.state::text,
      'size_bytes',v_media.size_bytes,'version',v_media.version,
      'created_at',v_media.created_at,'updated_at',v_media.updated_at));
  end if;

  select * into v_media from app_private.media_assets a
  where a.id=p_media_id and a.state='pending' and a.deleted_at is null
    and a.upload_expires_at>statement_timestamp()
    and app_private.can_write_media(a.property_id,a.owner_account_id,a.classification)
    and (a.classification<>'private_inventory' or
      app_private.has_property_capability(a.property_id,a.owner_account_id,'inventory.manage'));
  if not found then raise exception using errcode='P0002',message='media_not_found'; end if;
  return jsonb_build_object('replay',false,'id',v_media.id,'classification',v_media.classification::text,
    'bucket',v_media.bucket,'object_key',v_media.object_key,'mime',v_media.mime,
    'max_size_bytes',v_media.size_bytes,'duration_seconds',v_media.duration_seconds,
    'upload_expires_at',v_media.upload_expires_at);
end;
$$;

create or replace function api.get_media_actor_source_for_server(p_actor_user_id uuid,p_media_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role'
     or p_actor_user_id is null then raise exception using errcode='42501',message='server_adapter_required'; end if;
  perform pg_catalog.set_config('request.jwt.claim.sub',p_actor_user_id::text,true);
  return app_private.get_media_actor_source(p_media_id);
end; $$;

create or replace function api.get_media_scoped_source_for_server(p_link_token_hash text,p_media_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='server_adapter_required'; end if;
  return app_private.get_media_scoped_source(p_link_token_hash,p_media_id);
end; $$;

create or replace function api.exchange_scoped_link_for_server(p_link_token_hash text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='server_adapter_required'; end if;
  return app_private.exchange_scoped_link(p_link_token_hash);
end; $$;

reset role;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
