-- EVE-023.1: authenticated, property-scoped guide creation and locale drafts.
-- Published guide versions are immutable; saving an existing draft updates that
-- one draft row, while editing a published locale creates the next draft row.

grant select on app_private.guides, app_private.guide_versions,
  app_private.properties, app_private.property_memberships,
  app_private.subscriptions, app_private.media_assets,
  app_private.media_bindings, app_private.idempotency_keys to app_executor;
grant insert, update on app_private.guides to app_executor;
grant insert, update on app_private.guide_versions to app_executor;
grant insert, delete on app_private.media_bindings to app_executor;
grant insert, update on app_private.idempotency_keys to app_executor;
grant usage on schema extensions to app_executor;

alter table app_private.idempotency_keys add column guide_response jsonb;
alter table app_private.idempotency_keys add constraint idempotency_guide_response_object
  check (guide_response is null or (jsonb_typeof(guide_response)='object'
    and ((operation_id='createGuide' and response_status=201)
      or (operation_id='saveGuideLocale' and response_status=200))));

create unique index guide_versions_one_editable_draft
  on app_private.guide_versions(guide_id,locale) where published_at is null;

create function app_private.can_manage_guide(p_property_id uuid, p_owner_account_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select p_property_id is not null and p_owner_account_id is not null
    and (app_private.is_owner(p_owner_account_id) or exists (
      select 1 from app_private.property_memberships m
      where m.property_id=p_property_id and m.owner_account_id=p_owner_account_id
        and m.user_id=app_private.current_actor_id() and m.revoked_at is null
        and m.permission in ('daily','full')
    ))
    and exists (
      select 1 from app_private.properties p
      join app_private.subscriptions s on s.property_id=p.id and s.owner_account_id=p.owner_account_id
      where p.id=p_property_id and p.owner_account_id=p_owner_account_id and p.archived_at is null
        and s.state in ('trialing','active') and s.current_end>statement_timestamp()
    );
$$;
revoke all on function app_private.can_manage_guide(uuid,uuid) from public,anon,authenticated;
grant execute on function app_private.can_manage_guide(uuid,uuid) to app_executor;

create function app_private.can_read_guide(p_property_id uuid, p_owner_account_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select p_property_id is not null and p_owner_account_id is not null
    and (app_private.is_owner(p_owner_account_id) or exists (
      select 1 from app_private.property_memberships m
      where m.property_id=p_property_id and m.owner_account_id=p_owner_account_id
        and m.user_id=app_private.current_actor_id() and m.revoked_at is null
    ));
$$;
revoke all on function app_private.can_read_guide(uuid,uuid) from public,anon,authenticated;
grant execute on function app_private.can_read_guide(uuid,uuid) to app_executor;

create policy guide_subscriptions_scoped_read on app_private.subscriptions
  for select to app_executor using (app_private.can_read_guide(property_id,owner_account_id));
create policy guide_rows_scoped_read on app_private.guides
  for select to app_executor using (app_private.can_read_guide(property_id,owner_account_id));
create policy guide_rows_scoped_create on app_private.guides
  for insert to app_executor with check (app_private.can_manage_guide(property_id,owner_account_id));
create policy guide_rows_scoped_update on app_private.guides
  for update to app_executor using (app_private.can_manage_guide(property_id,owner_account_id))
  with check (app_private.can_manage_guide(property_id,owner_account_id));
create policy guide_versions_scoped_read on app_private.guide_versions
  for select to app_executor using (app_private.can_read_guide(property_id,owner_account_id));
create policy guide_versions_scoped_create on app_private.guide_versions
  for insert to app_executor with check (app_private.can_manage_guide(property_id,owner_account_id));
create policy guide_versions_scoped_update on app_private.guide_versions
  for update to app_executor using (app_private.can_manage_guide(property_id,owner_account_id))
  with check (app_private.can_manage_guide(property_id,owner_account_id));
create policy guide_media_scoped_read on app_private.media_assets
  for select to app_executor using (
    classification in ('public_guide','private_guest') and state='validated' and deleted_at is null
    and app_private.can_read_guide(property_id,owner_account_id)
  );
create policy guide_media_binding_read on app_private.media_bindings
  for select to app_executor using (
    guide_version_id is not null and app_private.can_read_guide(property_id,owner_account_id)
  );
create policy guide_media_binding_write on app_private.media_bindings
  for insert to app_executor with check (
    guide_version_id is not null and app_private.can_manage_guide(property_id,owner_account_id)
    and exists (select 1 from app_private.media_assets a
      join app_private.guide_versions gv on gv.id=media_bindings.guide_version_id
      join app_private.guides g on g.id=gv.guide_id
      where gv.published_at is null
        and a.id=media_asset_id and a.property_id=media_bindings.property_id
        and a.owner_account_id=media_bindings.owner_account_id
        and a.classification=case when g.classification='guest_private' then 'private_guest'::app_private.media_classification
          else 'public_guide'::app_private.media_classification end
        and a.state='validated' and a.deleted_at is null)
  );
create policy guide_media_binding_remove on app_private.media_bindings
  for delete to app_executor using (
    guide_version_id is not null and app_private.can_manage_guide(property_id,owner_account_id)
    and exists (select 1 from app_private.guide_versions gv
      where gv.id=media_bindings.guide_version_id and gv.published_at is null)
  );
create policy guide_idempotency_read on app_private.idempotency_keys
  for select to app_executor using (actor_scope=app_private.current_actor_id()::text||':createGuide');
create policy guide_idempotency_insert on app_private.idempotency_keys
  for insert to app_executor with check (actor_scope=app_private.current_actor_id()::text||':createGuide');
create policy guide_idempotency_update on app_private.idempotency_keys
  for update to app_executor using (actor_scope=app_private.current_actor_id()::text||':createGuide')
  with check (actor_scope=app_private.current_actor_id()::text||':createGuide');
create policy guide_locale_idempotency_read on app_private.idempotency_keys
  for select to app_executor using (actor_scope=app_private.current_actor_id()::text||':saveGuideLocale');
create policy guide_locale_idempotency_insert on app_private.idempotency_keys
  for insert to app_executor with check (actor_scope=app_private.current_actor_id()::text||':saveGuideLocale');
create policy guide_locale_idempotency_update on app_private.idempotency_keys
  for update to app_executor using (actor_scope=app_private.current_actor_id()::text||':saveGuideLocale')
  with check (actor_scope=app_private.current_actor_id()::text||':saveGuideLocale');

create function app_private.validate_guide_blocks(p_blocks jsonb, p_guide_id uuid)
returns boolean language plpgsql stable security invoker set search_path = '' as $$
declare b jsonb; ids uuid[] := '{}'; v_id uuid; v_media uuid; v_url text; v_property uuid; v_owner uuid; v_class app_private.guide_classification;
begin
  select g.property_id,g.owner_account_id,g.classification into v_property,v_owner,v_class
    from app_private.guides g where g.id=p_guide_id;
  if not found then return false; end if;
  if p_blocks is null or jsonb_typeof(p_blocks)<>'array'
     or jsonb_array_length(p_blocks) not between 1 and 50 then return false; end if;
  for b in select value from jsonb_array_elements(p_blocks) loop
    if jsonb_typeof(b)<>'object' or not (b ? 'id') or not (b ? 'kind') then return false; end if;
    if jsonb_typeof(b->'id')<>'string' or jsonb_typeof(b->'kind')<>'string' then return false; end if;
    if b->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then return false; end if;
    begin v_id := (b->>'id')::uuid; exception when others then return false; end;
    if v_id = any(ids) then return false; end if;
    ids := array_append(ids,v_id);
    case b->>'kind'
      when 'text' then
        if (select count(*) from jsonb_object_keys(b))<>3 or not (b ? 'text')
          or jsonb_typeof(b->'text')<>'string' or length(b->>'text') not between 1 and 10000 then return false; end if;
      when 'warning' then
        if (select count(*) from jsonb_object_keys(b))<>3 or not (b ? 'text')
          or jsonb_typeof(b->'text')<>'string' or length(b->>'text') not between 1 and 2000 then return false; end if;
      when 'image' then
        if (select count(*) from jsonb_object_keys(b)) not between 4 and 5
          or not (b ? 'media_id') or not (b ? 'alt') or jsonb_typeof(b->'media_id')<>'string' then return false; end if;
        if b->>'media_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then return false; end if;
        begin v_media := (b->>'media_id')::uuid; exception when others then return false; end;
        if jsonb_typeof(b->'alt')<>'string' or length(b->>'alt') not between 1 and 250
          or (b ? 'caption' and (jsonb_typeof(b->'caption')<>'string' or length(b->>'caption')>500))
          or exists (select 1 from jsonb_object_keys(b) key where key not in ('id','kind','media_id','alt','caption')) then return false; end if;
        if not exists (select 1 from app_private.media_assets a where a.id=v_media
          and a.property_id=v_property and a.owner_account_id=v_owner
          and a.classification=case when v_class='guest_private' then 'private_guest'::app_private.media_classification
            else 'public_guide'::app_private.media_classification end
          and a.state='validated' and a.deleted_at is null
          and a.mime in ('image/jpeg','image/png','image/webp')
          and (v_class='guest_private' or a.object_key='public-photo/'||a.id::text)) then return false; end if;
      when 'video' then
        if (b ? 'media_id') = (b ? 'allowed_external_url') then return false; end if;
        if (b ? 'media_id') then
          if (select count(*) from jsonb_object_keys(b)) not between 3 and 4 or jsonb_typeof(b->'media_id')<>'string' then return false; end if;
          if b->>'media_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then return false; end if;
          begin v_media := (b->>'media_id')::uuid; exception when others then return false; end;
          if not exists (select 1 from app_private.media_assets a where a.id=v_media
            and a.property_id=v_property and a.owner_account_id=v_owner
            and a.classification=case when v_class='guest_private' then 'private_guest'::app_private.media_classification
              else 'public_guide'::app_private.media_classification end
            and a.state='validated' and a.deleted_at is null
            and a.mime='video/mp4') then return false; end if;
        else
          if (select count(*) from jsonb_object_keys(b)) not between 3 and 4 then return false; end if;
          v_url := b->>'allowed_external_url';
          if jsonb_typeof(b->'allowed_external_url')<>'string'
             or v_url !~ '^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}$' then return false; end if;
        end if;
        if (b ? 'caption' and (jsonb_typeof(b->'caption')<>'string' or length(b->>'caption')>500))
          or exists (select 1 from jsonb_object_keys(b) key where key not in ('id','kind','media_id','allowed_external_url','caption')) then return false; end if;
      else return false;
    end case;
  end loop;
  return true;
end;
$$;
revoke all on function app_private.validate_guide_blocks(jsonb,uuid) from public,anon,authenticated;
grant execute on function app_private.validate_guide_blocks(jsonb,uuid) to app_executor;

create function app_private.guard_published_guide_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op='DELETE' then
    if old.published_at is not null then raise exception using errcode='55000',message='published_guide_version_immutable'; end if;
    return old;
  end if;
  if old.published_at is not null then
    raise exception using errcode='55000',message='published_guide_version_immutable';
  end if;
  if new.id is distinct from old.id or new.guide_id is distinct from old.guide_id
     or new.property_id is distinct from old.property_id or new.owner_account_id is distinct from old.owner_account_id
     or new.locale is distinct from old.locale
     or (new.published_by is distinct from old.published_by and new.published_at is null) then
    raise exception using errcode='55000',message='guide_version_identity_immutable';
  end if;
  return new;
end;
$$;
revoke all on function app_private.guard_published_guide_version() from public,anon,authenticated,service_role;
create trigger guide_version_immutable before update or delete on app_private.guide_versions
  for each row execute function app_private.guard_published_guide_version();

grant create on schema api to app_executor;
grant app_executor to current_user with set true, inherit false;
set role app_executor;

create function api.create_guide(p_input jsonb, p_idempotency_key text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid:=app_private.current_actor_id(); v_owner uuid; v_guide app_private.guides%rowtype;
  v_locale text; v_title text; v_class text; v_property uuid; v_hash text; v_prior app_private.idempotency_keys%rowtype;
  v_now timestamptz:=clock_timestamp(); v_slug text; v_locales jsonb; v_pub integer; v_scope text; v_response jsonb;
begin
  if v_actor is null or not api.is_my_session_active() then raise exception using errcode='28000',message='active_session_required'; end if;
  if p_input is null or jsonb_typeof(p_input)<>'object' or (select count(*) from jsonb_object_keys(p_input)) not between 3 and 4
     or exists(select 1 from jsonb_object_keys(p_input) k where k not in ('property_id','title','classification','default_locale')) then
    raise exception using errcode='22023',message='guide_input_invalid'; end if;
  if jsonb_typeof(p_input->'property_id')<>'string' or jsonb_typeof(p_input->'title')<>'string'
     or jsonb_typeof(p_input->'classification')<>'string'
     or (p_input ? 'default_locale' and jsonb_typeof(p_input->'default_locale')<>'string') then
    raise exception using errcode='22023',message='guide_input_invalid'; end if;
  if p_input->>'property_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception using errcode='22023',message='guide_input_invalid'; end if;
  begin v_property:=(p_input->>'property_id')::uuid; exception when others then raise exception using errcode='22023',message='guide_input_invalid'; end;
  v_title:=btrim(p_input->>'title'); v_class:=p_input->>'classification'; v_locale:=coalesce(p_input->>'default_locale','az');
  if v_property is null or v_title is null or length(v_title) not between 1 and 160
     or v_class is null or v_class not in ('general_public','safety_public','guest_private') or v_locale not in ('az','ru','en')
     or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then raise exception using errcode='22023',message='guide_input_invalid'; end if;
  select p.owner_account_id into v_owner from app_private.properties p
   where p.id=v_property and app_private.can_read_guide(p.id,p.owner_account_id);
  if not found then raise exception using errcode='P0002',message='guide_not_found'; end if;
  if not app_private.can_manage_guide(v_property,v_owner) then raise exception using errcode='42501',message='guide_manage_scope_required'; end if;
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(v_property,v_title,v_class,v_locale)::text,'UTF8'),'sha256'),'hex');
  v_scope:=v_actor::text||':createGuide';
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_scope||':'||p_idempotency_key,0));
  select * into v_prior from app_private.idempotency_keys i where i.actor_scope=v_scope and i.key=p_idempotency_key for update;
  if found and v_prior.expires_at>v_now then
    if v_prior.operation_id<>'createGuide' or v_prior.request_hash<>v_hash then raise exception using errcode='23505',message='idempotency_key_payload_conflict'; end if;
    select * into v_guide from app_private.guides g where g.id=v_prior.result_id and app_private.can_manage_guide(g.property_id,g.owner_account_id);
    if not found then raise exception using errcode='P0002',message='guide_not_found'; end if;
    if v_prior.guide_response is null then raise exception using errcode='40001',message='guide_retry_response_missing'; end if;
    return v_prior.guide_response;
  else
    v_slug:=encode(extensions.gen_random_bytes(24),'hex');
    insert into app_private.guides(owner_account_id,property_id,stable_slug,classification,guidance_kind,primary_locale)
      values(v_owner,v_property,v_slug,v_class::app_private.guide_classification,'general',v_locale::app_private.locale) returning * into v_guide;
    insert into app_private.guide_versions(owner_account_id,property_id,guide_id,locale,content_version,title,blocks)
      values(v_owner,v_property,v_guide.id,v_locale::app_private.locale,1,v_title,'[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(distinct gv.locale::text order by gv.locale::text),'[]'::jsonb) into v_locales from app_private.guide_versions gv where gv.guide_id=v_guide.id;
  select max(gv.content_version) into v_pub from app_private.guide_versions gv where gv.guide_id=v_guide.id and gv.locale=v_guide.primary_locale and gv.published_at is not null;
  v_response:=jsonb_build_object('id',v_guide.id,'property_id',v_guide.property_id,'stable_slug',v_guide.stable_slug,
    'title',v_title,'classification',v_guide.classification::text,'locales',v_locales,'default_locale',v_guide.primary_locale::text,
    'published_version',v_pub,'version',v_guide.version,'created_at',v_guide.created_at,'updated_at',v_guide.updated_at);
  insert into app_private.idempotency_keys(actor_scope,key,request_hash,operation_id,response_status,result_id,
      guide_response,created_at,expires_at)
    values(v_scope,p_idempotency_key,v_hash,'createGuide',201,v_guide.id,v_response,v_now,v_now+interval '24 hours')
    on conflict(actor_scope,key) do update set request_hash=excluded.request_hash,operation_id=excluded.operation_id,
      response_status=excluded.response_status,result_id=excluded.result_id,guide_response=excluded.guide_response,
      created_at=excluded.created_at,expires_at=excluded.expires_at;
  return v_response;
end;
$$;

create function api.list_guides(p_property_id uuid,p_cursor uuid default null,p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_owner uuid; v_items jsonb; v_more boolean; v_next uuid;
begin
  if not api.is_my_session_active() then raise exception using errcode='28000',message='active_session_required'; end if;
  if p_property_id is null or p_limit is null or p_limit not between 1 and 100 then raise exception using errcode='22023',message='guide_page_invalid'; end if;
  select p.owner_account_id into v_owner from app_private.properties p where p.id=p_property_id and app_private.can_read_guide(p.id,p.owner_account_id);
  if not found then raise exception using errcode='P0002',message='guide_property_not_found'; end if;
  with page as materialized (select g.*, coalesce(d.title,'') as title,
    (select max(v.content_version) from app_private.guide_versions v where v.guide_id=g.id and v.locale=g.primary_locale and v.published_at is not null) as pub
    from app_private.guides g
    left join lateral (select gv.title from app_private.guide_versions gv where gv.guide_id=g.id and gv.locale=g.primary_locale order by (gv.published_at is null) desc, gv.content_version desc limit 1) d on true
    where g.property_id=p_property_id and g.owner_account_id=v_owner and g.archived_at is null and (p_cursor is null or g.id>p_cursor)
    order by g.id limit p_limit+1)
  select count(*)>p_limit, (select id from page order by id offset p_limit-1 limit 1),
    coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'property_id',x.property_id,'stable_slug',x.stable_slug,
      'title',x.title,'classification',x.classification::text,'locales',coalesce((select jsonb_agg(distinct gv.locale::text order by gv.locale::text) from app_private.guide_versions gv where gv.guide_id=x.id),'[]'::jsonb),
      'default_locale',x.primary_locale::text,'published_version',x.pub,'version',x.version,'created_at',x.created_at,'updated_at',x.updated_at) order by x.id)
      from (select * from page order by id limit p_limit) x),'[]'::jsonb)
  into v_more,v_next,v_items;
  return jsonb_build_object('items',v_items,'next_cursor',case when v_more then v_next::text else null end);
end;
$$;

create function api.get_guide_locale(p_guide_id uuid,p_locale text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_row app_private.guide_versions%rowtype;
begin
  if not api.is_my_session_active() then raise exception using errcode='28000',message='active_session_required'; end if;
  if p_guide_id is null or p_locale is null or p_locale not in ('az','ru','en') then raise exception using errcode='22023',message='guide_locale_invalid'; end if;
  select gv.* into v_row from app_private.guide_versions gv join app_private.guides g on g.id=gv.guide_id
   where gv.guide_id=p_guide_id and g.archived_at is null and gv.locale=p_locale::app_private.locale
     and app_private.can_read_guide(g.property_id,g.owner_account_id)
   order by (gv.published_at is null) desc,gv.content_version desc limit 1;
  if not found then raise exception using errcode='P0002',message='guide_locale_not_found'; end if;
  return jsonb_build_object('guide_id',v_row.guide_id,'locale',v_row.locale::text,'title',v_row.title,
    'blocks',v_row.blocks,'version',v_row.content_version,'published_at',v_row.published_at);
end;
$$;

create function api.list_guide_draft_media(p_guide_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_guide app_private.guides%rowtype; v_items jsonb;
begin
  if not api.is_my_session_active() then raise exception using errcode='28000',message='active_session_required'; end if;
  if p_guide_id is null then raise exception using errcode='22023',message='guide_id_invalid'; end if;
  select * into v_guide from app_private.guides g where g.id=p_guide_id and g.archived_at is null
    and app_private.can_read_guide(g.property_id,g.owner_account_id);
  if not found then raise exception using errcode='P0002',message='guide_not_found'; end if;
  if not app_private.can_manage_guide(v_guide.property_id,v_guide.owner_account_id) then
    raise exception using errcode='42501',message='guide_manage_scope_required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'kind',case when a.mime like 'image/%' then 'image' else 'video' end) order by a.created_at desc,a.id),'[]'::jsonb)
    into v_items
    from (select a.* from app_private.media_assets a where a.property_id=v_guide.property_id
      and a.owner_account_id=v_guide.owner_account_id and a.classification=case when v_guide.classification='guest_private'
        then 'private_guest'::app_private.media_classification else 'public_guide'::app_private.media_classification end
      and a.state='validated' and a.deleted_at is null
      and ((a.mime in ('image/jpeg','image/png','image/webp')
            and (v_guide.classification='guest_private' or a.object_key='public-photo/'||a.id::text))
        or a.mime='video/mp4') order by a.created_at desc,a.id limit 100) a;
  return jsonb_build_object('items',v_items,'next_cursor',null);
end;
$$;

create function api.save_guide_locale(p_guide_id uuid,p_locale text,p_input jsonb,p_idempotency_key text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid:=app_private.current_actor_id(); v_guide app_private.guides%rowtype; v_latest app_private.guide_versions%rowtype;
  v_draft app_private.guide_versions%rowtype; v_expect integer; v_title text; v_blocks jsonb; v_ids uuid[]; v_media uuid;
  v_scope text; v_hash text; v_now timestamptz:=clock_timestamp(); v_prior app_private.idempotency_keys%rowtype;
  v_has_latest boolean:=false; v_response jsonb;
begin
  if v_actor is null or not api.is_my_session_active() then raise exception using errcode='28000',message='active_session_required'; end if;
  if p_guide_id is null or p_locale is null or p_locale not in ('az','ru','en') or p_input is null or jsonb_typeof(p_input)<>'object'
     or (select count(*) from jsonb_object_keys(p_input))<>3
     or exists(select 1 from jsonb_object_keys(p_input) k where k not in ('expected_version','title','blocks'))
     or jsonb_typeof(p_input->'expected_version')<>'number' or jsonb_typeof(p_input->'title')<>'string'
     or jsonb_typeof(p_input->'blocks')<>'array' or p_idempotency_key is null
     or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then raise exception using errcode='22023',message='guide_locale_input_invalid'; end if;
  if p_input->>'expected_version' !~ '^(0|[1-9][0-9]{0,9})$' then
    raise exception using errcode='22023',message='guide_locale_input_invalid'; end if;
  if (p_input->>'expected_version')::numeric < 0 or (p_input->>'expected_version')::numeric > 2147483646
     or (p_input->>'expected_version')::numeric <> trunc((p_input->>'expected_version')::numeric) then
    raise exception using errcode='22023',message='guide_locale_input_invalid'; end if;
  begin v_expect:=(p_input->>'expected_version')::integer; exception when others then raise exception using errcode='22023',message='guide_locale_input_invalid'; end;
  v_title:=btrim(p_input->>'title'); v_blocks:=p_input->'blocks';
  if v_expect not between 0 and 2147483646 or v_title is null or length(v_title) not between 1 and 160 then
    raise exception using errcode='22023',message='guide_locale_input_invalid'; end if;
  select * into v_guide from app_private.guides g where g.id=p_guide_id and g.archived_at is null
    and app_private.can_read_guide(g.property_id,g.owner_account_id);
  if not found then raise exception using errcode='P0002',message='guide_not_found'; end if;
  if not app_private.can_manage_guide(v_guide.property_id,v_guide.owner_account_id) then
    raise exception using errcode='42501',message='guide_manage_scope_required'; end if;
  select * into v_guide from app_private.guides g where g.id=p_guide_id and g.archived_at is null
    and app_private.can_manage_guide(g.property_id,g.owner_account_id) for update;
  if not found then raise exception using errcode='42501',message='guide_manage_scope_required'; end if;
  v_scope:=v_actor::text||':saveGuideLocale';
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(p_guide_id,p_locale,p_input)::text,'UTF8'),'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_scope||':'||p_idempotency_key,0));
  select * into v_prior from app_private.idempotency_keys i
    where i.actor_scope=v_scope and i.key=p_idempotency_key for update;
  if found and v_prior.expires_at>v_now then
    if v_prior.operation_id<>'saveGuideLocale' or v_prior.request_hash<>v_hash then
      raise exception using errcode='23505',message='idempotency_key_payload_conflict'; end if;
    if v_prior.guide_response is null then raise exception using errcode='40001',message='guide_locale_retry_response_missing'; end if;
    return v_prior.guide_response;
  end if;
  select * into v_latest from app_private.guide_versions gv where gv.guide_id=p_guide_id and gv.locale=p_locale::app_private.locale
    order by gv.content_version desc limit 1 for update;
  v_has_latest:=found;
  if v_has_latest then
    if v_expect=0 then raise exception using errcode='40001',message='guide_locale_version_conflict'; end if;
    if v_expect<>v_latest.content_version then
      raise exception using errcode='40001',message='guide_locale_version_conflict';
    end if;
  elsif v_expect<>0 then raise exception using errcode='40001',message='guide_locale_version_conflict'; end if;
  if not app_private.validate_guide_blocks(v_blocks,v_guide.id) then
    raise exception using errcode='22023',message='guide_blocks_invalid'; end if;
  if v_guide.version>=2147483647 or (v_has_latest and v_latest.content_version>=2147483647) then
    raise exception using errcode='22023',message='guide_version_exhausted'; end if;

  if v_has_latest and v_latest.published_at is null then
    v_draft:=v_latest;
    update app_private.guide_versions set title=v_title,blocks=v_blocks,content_version=v_latest.content_version+1
      where id=v_latest.id returning * into v_draft;
  else
    insert into app_private.guide_versions(owner_account_id,property_id,guide_id,locale,content_version,title,blocks)
      values(v_guide.owner_account_id,v_guide.property_id,v_guide.id,p_locale::app_private.locale,coalesce(v_latest.content_version,0)+1,v_title,v_blocks)
      returning * into v_draft;
  end if;
  delete from app_private.media_bindings b where b.guide_version_id=v_draft.id;
  select coalesce(array_agg(distinct (block->>'media_id')::uuid),'{}') into v_ids
    from jsonb_array_elements(v_blocks) block where block ? 'media_id';
  foreach v_media in array v_ids loop
    insert into app_private.media_bindings(owner_account_id,property_id,media_asset_id,guide_version_id)
      values(v_guide.owner_account_id,v_guide.property_id,v_media,v_draft.id);
  end loop;
  update app_private.guides set updated_at=statement_timestamp(),version=version+1 where id=v_guide.id;
  v_response:=jsonb_build_object('guide_id',v_draft.guide_id,'locale',v_draft.locale::text,'title',v_draft.title,
    'blocks',v_draft.blocks,'version',v_draft.content_version,'published_at',v_draft.published_at);
  insert into app_private.idempotency_keys(actor_scope,key,request_hash,operation_id,response_status,result_id,
      guide_response,created_at,expires_at)
    values(v_scope,p_idempotency_key,v_hash,'saveGuideLocale',200,v_draft.id,v_response,v_now,v_now+interval '24 hours')
    on conflict(actor_scope,key) do update set request_hash=excluded.request_hash,operation_id=excluded.operation_id,
      response_status=excluded.response_status,result_id=excluded.result_id,guide_response=excluded.guide_response,
      created_at=excluded.created_at,expires_at=excluded.expires_at;
  return v_response;
end;
$$;

revoke all on function api.create_guide(jsonb,text) from public,anon,authenticated,service_role;
revoke all on function api.list_guides(uuid,uuid,integer) from public,anon,authenticated,service_role;
revoke all on function api.get_guide_locale(uuid,text) from public,anon,authenticated,service_role;
revoke all on function api.list_guide_draft_media(uuid) from public,anon,authenticated,service_role;
revoke all on function api.save_guide_locale(uuid,text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function api.create_guide(jsonb,text) to authenticated;
grant execute on function api.list_guides(uuid,uuid,integer) to authenticated;
grant execute on function api.get_guide_locale(uuid,text) to authenticated;
grant execute on function api.list_guide_draft_media(uuid) to authenticated;
grant execute on function api.save_guide_locale(uuid,text,jsonb,text) to authenticated;

reset role;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
