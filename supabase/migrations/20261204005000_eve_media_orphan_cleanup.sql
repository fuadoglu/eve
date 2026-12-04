-- EVE-022.3: retry-safe cleanup claims for expired upload objects.
-- D37's 15-minute reservation expiry is not treated as proof that a provider
-- signed upload URL expired. Keep a 24-hour drain after that boundary.

do $$
begin
  if not exists (select 1 from pg_roles where rolname='media_cleanup_executor') then
    create role media_cleanup_executor nologin nobypassrls noinherit;
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from pg_roles r where r.rolname='media_cleanup_executor'
      and (r.rolcanlogin or r.rolbypassrls or r.rolsuper or r.rolcreatedb
        or r.rolcreaterole or r.rolreplication or r.rolinherit)
  ) or exists (
    select 1 from pg_auth_members m
    where m.member='media_cleanup_executor'::regrole
      or (m.roleid='media_cleanup_executor'::regrole and
        (m.inherit_option or m.set_option or
          m.member not in (current_user::regrole, coalesce(to_regrole('postgres'),current_user::regrole))))
  ) then
    raise exception 'media_cleanup_executor has unsafe role attributes or membership';
  end if;
end $$;

alter table app_private.media_assets
  add column cleanup_lease_token uuid,
  add column cleanup_lease_until timestamptz,
  add column cleanup_attempts integer not null default 0,
  add column cleanup_completed_token uuid,
  add column raw_original_removed_at timestamptz,
  add constraint media_cleanup_lease_pair check (
    (cleanup_lease_token is null and cleanup_lease_until is null)
    or (cleanup_lease_token is not null and cleanup_lease_until is not null)
  ),
  add constraint media_cleanup_attempts_nonnegative check (cleanup_attempts >= 0),
  add constraint media_cleanup_raw_original_scope check (
    raw_original_removed_at is null or
      (state in ('validated','deleted')
        and classification in ('public_property','public_guide')
        and mime in ('image/jpeg','image/png','image/webp'))
  );

create index media_assets_expired_cleanup_pending_idx
  on app_private.media_assets(upload_expires_at,cleanup_lease_until,id)
  where state='pending' and deleted_at is null;
create index media_assets_public_raw_cleanup_idx
  on app_private.media_assets(created_at,cleanup_lease_until,id)
  where state='validated' and deleted_at is null and raw_original_removed_at is null
    and classification in ('public_property','public_guide')
    and mime in ('image/jpeg','image/png','image/webp');

grant usage on schema app_private,api to media_cleanup_executor;
grant usage on type app_private.media_state,app_private.media_classification to media_cleanup_executor;
grant select (id,classification,bucket,object_key,mime,state,upload_expires_at,created_at,
  deleted_at,cleanup_lease_token,cleanup_lease_until,cleanup_attempts,cleanup_completed_token,
  raw_original_removed_at,version) on app_private.media_assets to media_cleanup_executor;
grant update (state,deleted_at,upload_expires_at,updated_at,version,cleanup_lease_token,
  cleanup_lease_until,cleanup_attempts,cleanup_completed_token,raw_original_removed_at)
  on app_private.media_assets to media_cleanup_executor;
create policy media_assets_cleanup_read on app_private.media_assets
  for select to media_cleanup_executor using (true);
create policy media_assets_cleanup_update on app_private.media_assets
  for update to media_cleanup_executor using (true) with check (true);

create function api.claim_media_cleanup_for_server(p_limit integer)
returns table(id uuid,bucket text,lease_token uuid,delete_derivative boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_row record;
  v_token uuid;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='media_cleanup_worker_forbidden';
  end if;
  if p_limit is null or p_limit<1 or p_limit>10 then
    raise exception using errcode='22023',message='media_cleanup_batch_limit_invalid';
  end if;

  for v_row in
    select a.id,a.classification,a.bucket,a.object_key,a.mime,a.state
    from app_private.media_assets a
    where a.deleted_at is null
      and (a.cleanup_lease_until is null or a.cleanup_lease_until<=v_now)
      and (
        (a.state='pending'
          and a.upload_expires_at is not null
          and a.upload_expires_at<=v_now-interval '24 hours'
          and a.object_key=a.id::text
          and a.bucket=case a.classification
            when 'public_property' then 'eve-public-property'
            when 'public_guide' then 'eve-public-guide'
            when 'private_guest' then 'eve-private-guest'
            when 'private_receipt' then 'eve-private-receipt'
            when 'private_inspection' then 'eve-private-inspection'
            when 'private_task' then 'eve-private-task'
            when 'private_inventory' then 'eve-private-inventory'
            else null end)
        or
        (a.state='validated' and a.deleted_at is null
          and a.raw_original_removed_at is null
          and a.classification in ('public_property','public_guide')
          and a.bucket=case a.classification
            when 'public_property' then 'eve-public-property'
            when 'public_guide' then 'eve-public-guide'
            else null end
          and a.mime in ('image/jpeg','image/png','image/webp')
          and a.object_key='public-photo/'||a.id::text
          and a.created_at<=v_now-interval '24 hours 15 minutes')
      )
    order by case when a.state='pending' then a.upload_expires_at
      else a.created_at+interval '15 minutes' end,a.id
    for update skip locked
    limit p_limit
  loop
    v_token := pg_catalog.gen_random_uuid();
    update app_private.media_assets a
      set cleanup_lease_token=v_token,
          cleanup_lease_until=v_now+interval '5 minutes',
          cleanup_attempts=a.cleanup_attempts+1
      where a.id=v_row.id;
    id := v_row.id;
    bucket := v_row.bucket;
    lease_token := v_token;
    delete_derivative := v_row.state='pending'
      and v_row.classification in ('public_property','public_guide')
      and v_row.mime in ('image/jpeg','image/png','image/webp');
    return next;
  end loop;
end;
$$;

create function api.complete_media_cleanup_for_server(p_media_id uuid,p_lease_token uuid)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_row record;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='media_cleanup_worker_forbidden';
  end if;
  if p_media_id is null or p_lease_token is null then
    raise exception using errcode='22023',message='media_cleanup_lease_required';
  end if;

  select a.id,a.classification,a.bucket,a.object_key,a.mime,a.state,a.upload_expires_at,
    a.deleted_at,a.cleanup_lease_token,a.cleanup_lease_until,a.cleanup_completed_token,
    a.raw_original_removed_at,a.created_at
    into v_row from app_private.media_assets a where a.id=p_media_id for update;
  if not found then return false; end if;

  -- Repeating the terminal acknowledgement with the successful token is safe.
  if v_row.cleanup_completed_token=p_lease_token
     and ((v_row.state='deleted' and v_row.deleted_at is not null)
       or v_row.raw_original_removed_at is not null) then
    return true;
  end if;
  if v_row.cleanup_lease_token is distinct from p_lease_token
     or v_row.cleanup_lease_until is null or v_row.cleanup_lease_until<=v_now then
    return false;
  end if;

  if v_row.state='pending' and v_row.deleted_at is null
     and v_row.upload_expires_at<=v_now-interval '24 hours'
     and v_row.object_key=v_row.id::text
     and v_row.bucket=(case v_row.classification
       when 'public_property' then 'eve-public-property'
       when 'public_guide' then 'eve-public-guide'
       when 'private_guest' then 'eve-private-guest'
       when 'private_receipt' then 'eve-private-receipt'
       when 'private_inspection' then 'eve-private-inspection'
       when 'private_task' then 'eve-private-task'
       when 'private_inventory' then 'eve-private-inventory' else null end) then
    update app_private.media_assets a set state='deleted',deleted_at=v_now,upload_expires_at=null,
      cleanup_lease_token=null,cleanup_lease_until=null,cleanup_completed_token=p_lease_token,
      updated_at=v_now,version=a.version+1
      where a.id=p_media_id and a.cleanup_lease_token=p_lease_token
        and a.cleanup_lease_until>clock_timestamp() and a.state='pending'
        and a.deleted_at is null and a.upload_expires_at<=clock_timestamp()-interval '24 hours';
    return found;
  elsif v_row.state='validated' and v_row.deleted_at is null
     and v_row.raw_original_removed_at is null
     and v_row.classification in ('public_property','public_guide')
     and v_row.bucket=(case v_row.classification
       when 'public_property' then 'eve-public-property'
       when 'public_guide' then 'eve-public-guide' else null end)
     and v_row.mime in ('image/jpeg','image/png','image/webp')
     and v_row.object_key='public-photo/'||v_row.id::text
     and v_row.created_at<=v_now-interval '24 hours 15 minutes' then
    update app_private.media_assets a set raw_original_removed_at=v_now,
      cleanup_lease_token=null,cleanup_lease_until=null,cleanup_completed_token=p_lease_token,
      updated_at=v_now,version=a.version+1
      where a.id=p_media_id and a.cleanup_lease_token=p_lease_token
        and a.cleanup_lease_until>clock_timestamp() and a.state='validated'
        and a.deleted_at is null and a.raw_original_removed_at is null;
    return found;
  end if;
  return false;
end;
$$;

revoke all on function api.claim_media_cleanup_for_server(integer),
  api.complete_media_cleanup_for_server(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function api.claim_media_cleanup_for_server(integer),
  api.complete_media_cleanup_for_server(uuid,uuid) to service_role;

grant create on schema api to media_cleanup_executor;
grant media_cleanup_executor to current_user with set true,inherit false;
alter function api.claim_media_cleanup_for_server(integer) owner to media_cleanup_executor;
alter function api.complete_media_cleanup_for_server(uuid,uuid) owner to media_cleanup_executor;
revoke media_cleanup_executor from current_user;
revoke create on schema api from media_cleanup_executor;
