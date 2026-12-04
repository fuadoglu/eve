-- EVE-024.1: authenticated, read-only property preview data and server-only
-- media source resolution. Preview is private and does not publish a page.

grant select on app_private.public_pages to app_executor;
grant execute on function api.is_my_session_active() to app_executor;

create function app_private.can_edit_public_content(
  p_property_id uuid,p_owner_account_id uuid
)
returns boolean language sql stable security invoker set search_path = '' as $$
  select (select app_private.current_actor_id()) is not null
    and p_property_id is not null and p_owner_account_id is not null
    and (
      app_private.is_owner(p_owner_account_id)
      or exists (
        select 1 from app_private.property_memberships m
        where m.property_id=p_property_id and m.owner_account_id=p_owner_account_id
          and m.user_id=(select app_private.current_actor_id()) and m.revoked_at is null
          and m.permission in ('daily','full')
      )
    );
$$;
revoke all on function app_private.can_edit_public_content(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function app_private.can_edit_public_content(uuid,uuid) to app_executor;

create function app_private.has_active_property_entitlement(
  p_property_id uuid,p_owner_account_id uuid
)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from app_private.subscriptions s
    where s.property_id=p_property_id and s.owner_account_id=p_owner_account_id
      and s.state in ('trialing','active') and s.current_end>statement_timestamp()
  );
$$;
revoke all on function app_private.has_active_property_entitlement(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function app_private.has_active_property_entitlement(uuid,uuid) to app_executor;

create policy public_pages_private_preview_read on app_private.public_pages
  for select to app_executor using (
    app_private.can_edit_public_content(property_id,owner_account_id)
  );

create policy media_assets_private_preview_read on app_private.media_assets
  for select to app_executor using (
    app_private.can_edit_public_content(property_id,owner_account_id)
    and classification='public_property' and bucket='eve-public-property'
    and state='validated' and deleted_at is null
    and mime in ('image/jpeg','image/png','image/webp')
    and object_key='public-photo/'||id::text
  );

create function api.get_public_property_preview(p_property_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := app_private.current_actor_id();
  v_owner uuid;
  v_result jsonb;
begin
  if v_actor is null then
    raise exception using errcode='28000',message='authentication_required';
  end if;
  if not api.is_my_session_active() then
    raise exception using errcode='28000',message='active_session_required';
  end if;
  if p_property_id is null then
    raise exception using errcode='22023',message='property_id_required';
  end if;

  select p.owner_account_id into v_owner
  from app_private.properties p
  where p.id=p_property_id and p.archived_at is null
    and app_private.can_edit_public_content(p.id,p.owner_account_id);
  if not found then
    raise exception using errcode='P0002',message='property_not_found';
  end if;
  if not app_private.has_active_property_entitlement(p_property_id,v_owner) then
    raise exception using errcode='42501',message='active_entitlement_required';
  end if;

  select jsonb_build_object(
    'public_id',coalesce(pp.slug,'preview-only-page'),
    'title',p.name,
    'area_label',p.area,
    'room_count',p.room_count,
    'bed_count',p.bed_count,
    'max_guests',p.max_guests,
    'default_check_in',to_char(p.default_check_in,'HH24:MI'),
    'default_check_out',to_char(p.default_check_out,'HH24:MI'),
    'nightly_minor',case when coalesce(pp.show_price,false) then p.nightly_rate_minor else null end,
    'dates_enabled',coalesce(pp.show_dates,false),
    'price_enabled',coalesce(pp.show_price,false),
    'show_map',coalesce(pp.show_map,false),
    'media',coalesce((
      select jsonb_agg(jsonb_build_object('id',m.id) order by m.created_at desc,m.id desc)
      from (
        select a.id,a.created_at
        from app_private.media_assets a
        where a.property_id=p.id and a.owner_account_id=p.owner_account_id
          and a.classification='public_property' and a.bucket='eve-public-property'
          and a.state='validated' and a.deleted_at is null
          and a.mime in ('image/jpeg','image/png','image/webp')
          and a.object_key='public-photo/'||a.id::text
        order by a.created_at desc,a.id desc
        limit 40
      ) m
    ),'[]'::jsonb)
  ) into v_result
  from app_private.properties p
  left join app_private.public_pages pp on pp.property_id=p.id and pp.owner_account_id=p.owner_account_id
  where p.id=p_property_id and p.owner_account_id=v_owner;

  return v_result;
end;
$$;
revoke all on function api.get_public_property_preview(uuid)
  from public,anon,authenticated,service_role;
grant execute on function api.get_public_property_preview(uuid) to authenticated;

create function api.get_public_preview_photo_for_server(
  p_actor_user_id uuid,p_media_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_media app_private.media_assets%rowtype;
begin
  if current_setting('role',true) is distinct from 'service_role'
     or p_actor_user_id is null or p_media_id is null then
    raise exception using errcode='42501',message='server_adapter_required';
  end if;
  -- Next.js must validate the active user session before calling this service
  -- bridge; service JWTs do not carry the user's session_id. Property scope
  -- and entitlement are independently re-derived from DB here.
  perform pg_catalog.set_config('request.jwt.claim.sub',p_actor_user_id::text,true);

  select a.* into v_media
  from app_private.media_assets a
  join app_private.properties p on p.id=a.property_id
    and p.owner_account_id=a.owner_account_id and p.archived_at is null
  where a.id=p_media_id
    and a.classification='public_property' and a.bucket='eve-public-property'
    and a.state='validated' and a.deleted_at is null
    and a.mime in ('image/jpeg','image/png','image/webp')
    and a.object_key='public-photo/'||a.id::text;
  if not found or not app_private.can_edit_public_content(v_media.property_id,v_media.owner_account_id) then
    raise exception using errcode='P0002',message='media_not_found';
  end if;
  if not app_private.has_active_property_entitlement(v_media.property_id,v_media.owner_account_id) then
    raise exception using errcode='42501',message='active_entitlement_required';
  end if;

  -- Bucket and canonical Storage key stay inside the server adapter contract.
  return jsonb_build_object('id',v_media.id,'mime',v_media.mime,'size_bytes',v_media.size_bytes);
end;
$$;
revoke all on function api.get_public_preview_photo_for_server(uuid,uuid)
  from public,anon,authenticated,service_role;
grant usage on schema api to service_role;
grant execute on function api.get_public_preview_photo_for_server(uuid,uuid) to service_role;

grant create on schema api to app_executor;
grant app_executor to current_user with set true,inherit false;
alter function api.get_public_property_preview(uuid) owner to app_executor;
alter function api.get_public_preview_photo_for_server(uuid,uuid) owner to app_executor;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
