-- EVE-023.2: immutable guide publication and narrowly scoped read projections.
-- Public index slugs are property-scoped, independent of public-page slugs, and
-- are created only when a public general/safety guide is first published.

create table app_private.guide_public_indexes (
  id uuid not null default gen_random_uuid(),
  owner_account_id uuid not null,
  property_id uuid not null,
  stable_slug varchar(80) not null,
  created_at timestamptz not null default statement_timestamp(),
  primary key (id),
  unique (property_id),
  unique (stable_slug),
  unique (id, property_id, owner_account_id),
  check (stable_slug ~ '^[A-Za-z0-9_-]{32}$')
);
alter table app_private.guide_public_indexes enable row level security;
alter table app_private.guide_public_indexes force row level security;
grant select, insert on app_private.guide_public_indexes to app_executor;
create policy guide_public_indexes_executor on app_private.guide_public_indexes
  for all to app_executor using (true) with check (true);
alter table app_private.guide_public_indexes
  add constraint guide_public_indexes_property_fk
  foreign key (property_id,owner_account_id)
  references app_private.properties(id,owner_account_id) on delete restrict;

alter table app_private.idempotency_keys drop constraint idempotency_guide_response_object;
alter table app_private.idempotency_keys add constraint idempotency_guide_response_object
  check (guide_response is null or (jsonb_typeof(guide_response)='object'
    and ((operation_id='createGuide' and response_status=201)
      or (operation_id='saveGuideLocale' and response_status=200)
      or (operation_id='publishGuideLocale' and response_status=200))));
create policy guide_publish_idempotency_read on app_private.idempotency_keys
  for select to app_executor using (actor_scope=app_private.current_actor_id()::text||':publishGuideLocale');
create policy guide_publish_idempotency_insert on app_private.idempotency_keys
  for insert to app_executor with check (actor_scope=app_private.current_actor_id()::text||':publishGuideLocale');
create policy guide_publish_idempotency_update on app_private.idempotency_keys
  for update to app_executor using (actor_scope=app_private.current_actor_id()::text||':publishGuideLocale')
  with check (actor_scope=app_private.current_actor_id()::text||':publishGuideLocale');
create policy guide_public_entitlement_service_read on app_private.subscriptions
  for select to app_executor using (current_setting('role',true)='service_role');
create policy guide_guest_property_service_read on app_private.properties
  for select to app_executor using (
    current_setting('role',true)='service_role'
    and exists(select 1 from app_private.access_links l
      where l.token_hash=current_setting('eve.guest_guide_token_hash',true)
        and l.kind='guest_guide' and l.property_id=properties.id
        and l.owner_account_id=properties.owner_account_id
        and l.revoked_at is null and l.expires_at>statement_timestamp()
        and l.scopes ? 'guest_guide.read')
  );
create policy guide_public_property_state_service_read on app_private.properties
  for select to app_executor using (
    current_setting('role',true)='service_role'
    and exists(select 1 from app_private.guides g where g.property_id=properties.id
      and g.owner_account_id=properties.owner_account_id and g.classification in ('general_public','safety_public'))
  );
create policy guide_public_media_service_read on app_private.media_assets
  for select to app_executor using (
    current_setting('role',true)='service_role'
    and classification='public_guide' and bucket='eve-public-guide'
    and state='validated' and deleted_at is null
    and (mime='video/mp4' or (mime in ('image/jpeg','image/png','image/webp')
      and object_key='public-photo/'||id::text))
    and exists(select 1 from app_private.media_bindings b
      join app_private.guide_versions gv on gv.id=b.guide_version_id
        and gv.property_id=b.property_id and gv.owner_account_id=b.owner_account_id
      join app_private.guides g on g.id=gv.guide_id
        and g.property_id=gv.property_id and g.owner_account_id=gv.owner_account_id
      where b.media_asset_id=media_assets.id and gv.published_at is not null
        and gv.content_version=(select max(latest.content_version) from app_private.guide_versions latest
          where latest.guide_id=gv.guide_id and latest.locale=gv.locale and latest.published_at is not null)
        and g.classification in ('general_public','safety_public'))
  );

grant usage,create on schema api to app_executor;
grant create on schema app_private to app_executor;
grant app_executor to current_user with set true,inherit false;
set role app_executor;

create or replace function api.get_guide_locale(p_guide_id uuid,p_locale text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_row app_private.guide_versions%rowtype; v_guide_version integer; v_index_slug text;
begin
  if not api.is_my_session_active() then raise exception using errcode='28000',message='active_session_required'; end if;
  if p_guide_id is null or p_locale is null or p_locale not in ('az','ru','en') then raise exception using errcode='22023',message='guide_locale_invalid'; end if;
  select gv.* into v_row
    from app_private.guide_versions gv join app_private.guides g on g.id=gv.guide_id
   where gv.guide_id=p_guide_id and g.archived_at is null and gv.locale=p_locale::app_private.locale
     and app_private.can_read_guide(g.property_id,g.owner_account_id)
   order by (gv.published_at is null) desc,gv.content_version desc limit 1;
  if not found then raise exception using errcode='P0002',message='guide_locale_not_found'; end if;
  select g.version,case when g.classification='guest_private' then null else pi.stable_slug end
    into v_guide_version,v_index_slug from app_private.guides g
    left join app_private.guide_public_indexes pi on pi.property_id=g.property_id where g.id=p_guide_id;
  return jsonb_build_object('guide_id',v_row.guide_id,'locale',v_row.locale::text,'title',v_row.title,
    'blocks',v_row.blocks,'version',v_row.content_version,'published_at',v_row.published_at,
    'guide_version',v_guide_version,'guide_index_slug',v_index_slug);
end;
$$;

create or replace function api.list_guides(p_property_id uuid,p_cursor uuid default null,p_limit integer default 30)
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
      'guide_index_slug',case when x.classification='guest_private' then null else pi.stable_slug end,
      'title',x.title,'classification',x.classification::text,'locales',coalesce((select jsonb_agg(distinct gv.locale::text order by gv.locale::text) from app_private.guide_versions gv where gv.guide_id=x.id),'[]'::jsonb),
      'default_locale',x.primary_locale::text,'published_version',x.pub,'version',x.version,'created_at',x.created_at,'updated_at',x.updated_at) order by x.id)
      from (select * from page order by id limit p_limit) x
      left join app_private.guide_public_indexes pi on pi.property_id=x.property_id),'[]'::jsonb)
  into v_more,v_next,v_items;
  return jsonb_build_object('items',v_items,'next_cursor',case when v_more then v_next::text else null end);
end;
$$;

create function api.publish_guide_locale(p_guide_id uuid,p_input jsonb,p_idempotency_key text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid:=app_private.current_actor_id(); v_guide app_private.guides%rowtype;
  v_draft app_private.guide_versions%rowtype; v_scope text; v_hash text;
  v_now timestamptz:=clock_timestamp(); v_prior app_private.idempotency_keys%rowtype;
  v_expected integer; v_draft_version integer; v_locale text; v_response jsonb;
  v_index_slug text; v_active boolean;
begin
  if v_actor is null or not api.is_my_session_active() then raise exception using errcode='28000',message='active_session_required'; end if;
  if p_guide_id is null or p_input is null or jsonb_typeof(p_input)<>'object'
     or (select count(*) from jsonb_object_keys(p_input))<>3
     or exists(select 1 from jsonb_object_keys(p_input) k where k not in ('expected_version','locale','draft_version'))
     or jsonb_typeof(p_input->'expected_version')<>'number' or jsonb_typeof(p_input->'draft_version')<>'number'
     or jsonb_typeof(p_input->'locale')<>'string' or p_idempotency_key is null
     or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception using errcode='22023',message='guide_publish_input_invalid';
  end if;
  if p_input->>'expected_version' !~ '^[1-9][0-9]{0,9}$'
     or p_input->>'draft_version' !~ '^[1-9][0-9]{0,9}$'
     or (p_input->>'expected_version')::numeric > 2147483646
     or (p_input->>'draft_version')::numeric > 2147483646
     or (p_input->>'locale') not in ('az','ru','en') then
    raise exception using errcode='22023',message='guide_publish_input_invalid';
  end if;
  v_expected:=(p_input->>'expected_version')::integer;
  v_draft_version:=(p_input->>'draft_version')::integer;
  v_locale:=p_input->>'locale';

  select * into v_guide from app_private.guides g where g.id=p_guide_id and g.archived_at is null
    and app_private.can_read_guide(g.property_id,g.owner_account_id);
  if not found then raise exception using errcode='P0002',message='guide_not_found'; end if;
  if not app_private.can_manage_guide(v_guide.property_id,v_guide.owner_account_id) then
    raise exception using errcode='42501',message='guide_manage_scope_required'; end if;
  select * into v_guide from app_private.guides g where g.id=p_guide_id and g.archived_at is null
    and app_private.can_manage_guide(g.property_id,g.owner_account_id) for update;
  if not found then raise exception using errcode='42501',message='guide_manage_scope_required'; end if;

  v_scope:=v_actor::text||':publishGuideLocale';
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_array(p_guide_id,p_input)::text,'UTF8'),'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_scope||':'||p_idempotency_key,0));
  select * into v_prior from app_private.idempotency_keys i
    where i.actor_scope=v_scope and i.key=p_idempotency_key for update;
  if found and v_prior.expires_at>v_now then
    if v_prior.operation_id<>'publishGuideLocale' or v_prior.request_hash<>v_hash then
      raise exception using errcode='23505',message='idempotency_key_payload_conflict'; end if;
    if v_prior.guide_response is null then raise exception using errcode='40001',message='guide_publish_retry_response_missing'; end if;
    return v_prior.guide_response;
  end if;

  if v_guide.version<>v_expected then raise exception using errcode='40001',message='guide_version_conflict'; end if;
  select * into v_draft from app_private.guide_versions gv where gv.guide_id=p_guide_id
    and gv.locale=v_locale::app_private.locale and gv.published_at is null for update;
  if not found or v_draft.content_version<>v_draft_version then
    raise exception using errcode='40001',message='guide_draft_version_conflict'; end if;
  if not app_private.validate_guide_blocks(v_draft.blocks,v_guide.id) then
    raise exception using errcode='22023',message='guide_blocks_invalid'; end if;
  if v_guide.version>=2147483647 then raise exception using errcode='22023',message='guide_version_exhausted'; end if;

  update app_private.guide_versions set published_at=v_now,published_by=v_actor
    where id=v_draft.id returning * into v_draft;
  update app_private.guides set updated_at=v_now,version=version+1 where id=v_guide.id returning * into v_guide;
  v_index_slug:=null;
  if v_guide.classification<>'guest_private' then
    select pi.stable_slug into v_index_slug from app_private.guide_public_indexes pi where pi.property_id=v_guide.property_id;
    if not found then
      v_index_slug:=rtrim(translate(encode(extensions.gen_random_bytes(24),'base64'),'+/','-_'),'=');
      insert into app_private.guide_public_indexes(owner_account_id,property_id,stable_slug)
        values(v_guide.owner_account_id,v_guide.property_id,v_index_slug)
        on conflict(property_id) do nothing;
      select pi.stable_slug into v_index_slug from app_private.guide_public_indexes pi
        where pi.property_id=v_guide.property_id;
    end if;
  end if;
  v_response:=jsonb_build_object('guide_id',v_draft.guide_id,'locale',v_draft.locale::text,'title',v_draft.title,
    'blocks',v_draft.blocks,'version',v_draft.content_version,'published_at',v_draft.published_at,
    'guide_index_slug',v_index_slug,'guide_version',v_guide.version);
  insert into app_private.idempotency_keys(actor_scope,key,request_hash,operation_id,response_status,result_id,
      guide_response,created_at,expires_at)
    values(v_scope,p_idempotency_key,v_hash,'publishGuideLocale',200,v_draft.id,v_response,v_now,v_now+interval '24 hours')
    on conflict(actor_scope,key) do update set request_hash=excluded.request_hash,operation_id=excluded.operation_id,
      response_status=excluded.response_status,result_id=excluded.result_id,guide_response=excluded.guide_response,
      created_at=excluded.created_at,expires_at=excluded.expires_at;
  return v_response;
end;
$$;

create function api.read_public_guide(p_slug text,p_locale text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_guide app_private.guides%rowtype; v_version app_private.guide_versions%rowtype;
  v_supported jsonb; v_blocks jsonb; v_active boolean; v_locale app_private.locale;
begin
  if current_setting('role',true) is distinct from 'service_role' then raise exception using errcode='42501',message='server_adapter_required'; end if;
  if p_slug is null or p_slug !~ '^[A-Za-z0-9_-]{16,80}$' or (p_locale is not null and p_locale not in ('az','ru','en')) then
    raise exception using errcode='22023',message='public_guide_input_invalid'; end if;
  select g.* into v_guide from app_private.guides g
   where g.stable_slug=p_slug and g.classification in ('general_public','safety_public');
  if not found then raise exception using errcode='P0002',message='public_guide_not_found'; end if;
  select exists(select 1 from app_private.subscriptions s join app_private.properties p
    on p.id=s.property_id and p.owner_account_id=s.owner_account_id and p.archived_at is null
    where s.property_id=v_guide.property_id
    and s.owner_account_id=v_guide.owner_account_id and s.state in ('trialing','active')
    and s.current_end>statement_timestamp()) into v_active;
  if v_guide.classification='general_public' and (v_guide.archived_at is not null or not v_active) then
    raise exception using errcode='P0002',message='public_guide_not_found'; end if;
  select coalesce(jsonb_agg(x.locale order by x.locale),'[]'::jsonb) into v_supported
    from (select distinct gv.locale::text as locale from app_private.guide_versions gv
      where gv.guide_id=v_guide.id and gv.published_at is not null) x;
  select gv.* into v_version from app_private.guide_versions gv where gv.guide_id=v_guide.id
    and gv.published_at is not null and gv.locale=coalesce(p_locale::app_private.locale,v_guide.primary_locale)
    order by gv.content_version desc limit 1;
  if not found then
    select gv.* into v_version from app_private.guide_versions gv where gv.guide_id=v_guide.id
      and gv.published_at is not null and gv.locale=v_guide.primary_locale
      order by gv.content_version desc limit 1;
  end if;
  if not found then raise exception using errcode='P0002',message='public_guide_not_found'; end if;
  select coalesce(jsonb_agg(q.rendered order by q.ord) filter (where q.rendered is not null),'[]'::jsonb) into v_blocks
    from (
      select e.b,e.ord,
        case
          when e.b->>'kind'='image' and m.id is not null then (e.b-'media_id')||jsonb_build_object('media',jsonb_build_object(
            'id',e.b->>'media_id','url','/api/v1/public/guides/'||v_guide.stable_slug||'/media/'||(e.b->>'media_id')||'?locale='||v_version.locale::text,'kind','image'))
          when e.b->>'kind'='image' then null
          when e.b->>'kind'='video' and e.b ? 'media_id' and m.id is not null
               and v_active and v_guide.archived_at is null then (e.b-'media_id')||jsonb_build_object('media',jsonb_build_object(
            'id',e.b->>'media_id','url','/api/v1/public/guides/'||v_guide.stable_slug||'/media/'||(e.b->>'media_id')||'?locale='||v_version.locale::text,'kind','video'))
          when e.b->>'kind'='video' and e.b ? 'media_id' then null
          when e.b->>'kind'='video' and (not v_active or v_guide.archived_at is not null) then null
          else e.b
        end as rendered
      from jsonb_array_elements(v_version.blocks) with ordinality as e(b,ord)
      left join lateral (select a.id from app_private.media_assets a join app_private.media_bindings mb
          on mb.media_asset_id=a.id and mb.guide_version_id=v_version.id
        where a.id=case when e.b->>'kind' in ('image','video') and e.b ? 'media_id' then (e.b->>'media_id')::uuid end
          and a.property_id=v_guide.property_id and a.owner_account_id=v_guide.owner_account_id
          and a.classification='public_guide' and a.bucket='eve-public-guide'
          and a.state='validated' and a.deleted_at is null
          and ((e.b->>'kind'='image' and a.mime in ('image/jpeg','image/png','image/webp')
                and a.object_key='public-photo/'||a.id::text)
            or (e.b->>'kind'='video' and a.mime='video/mp4')) limit 1) m on true
    ) q;
  return jsonb_build_object('slug',v_guide.stable_slug,'title',v_version.title,
    'classification',v_guide.classification::text,'locale',v_version.locale::text,
    'supported_locales',v_supported,'blocks',v_blocks,'version',v_version.content_version);
end;
$$;

create function api.read_public_guide_index(p_slug text,p_locale text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_index app_private.guide_public_indexes%rowtype; v_active boolean; v_label text; v_items jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then raise exception using errcode='42501',message='server_adapter_required'; end if;
  if p_slug is null or p_slug !~ '^[A-Za-z0-9_-]{32}$' or (p_locale is not null and p_locale not in ('az','ru','en')) then
    raise exception using errcode='22023',message='public_guide_index_input_invalid'; end if;
  select * into v_index from app_private.guide_public_indexes pi where pi.stable_slug=p_slug;
  if not found then raise exception using errcode='P0002',message='public_guide_index_not_found'; end if;
  select exists(select 1 from app_private.subscriptions s join app_private.properties p
    on p.id=s.property_id and p.owner_account_id=s.owner_account_id and p.archived_at is null
    where s.property_id=v_index.property_id
    and s.owner_account_id=v_index.owner_account_id and s.state in ('trialing','active')
    and s.current_end>statement_timestamp()) into v_active;
  v_label:=case coalesce(p_locale,'az') when 'ru' then 'Инструкции для дома'
    when 'en' then 'Property guides' else 'Ev təlimatları' end;
  select coalesce(jsonb_agg(jsonb_build_object('slug',x.stable_slug,'title',x.title,'locale',x.locale::text,
      'classification',x.classification::text) order by x.stable_slug),'[]'::jsonb) into v_items
    from (select g.stable_slug,gv.title,gv.locale,g.classification
      from app_private.guides g
      join lateral (select gv.* from app_private.guide_versions gv where gv.guide_id=g.id
        and gv.published_at is not null and gv.locale in (coalesce(p_locale::app_private.locale,g.primary_locale),g.primary_locale)
        order by (gv.locale=coalesce(p_locale::app_private.locale,g.primary_locale)) desc,gv.content_version desc limit 1) gv on true
      where g.property_id=v_index.property_id and g.owner_account_id=v_index.owner_account_id
        and g.classification in ('general_public','safety_public')
        and (g.classification='safety_public' or (v_active and g.archived_at is null))
      order by g.stable_slug limit 100) x;
  if jsonb_array_length(v_items)=0 then raise exception using errcode='P0002',message='public_guide_index_not_found'; end if;
  return jsonb_build_object('property_label',v_label,'guides',v_items);
end;
$$;

create function api.get_public_guide_media_for_server(p_slug text,p_locale text,p_media_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_guide app_private.guides%rowtype; v_media app_private.media_assets%rowtype;
  v_active boolean; v_bound boolean;
begin
  if current_setting('role',true) is distinct from 'service_role' then raise exception using errcode='42501',message='server_adapter_required'; end if;
  if p_slug is null or p_slug !~ '^[A-Za-z0-9_-]{16,80}$' or p_locale is null
     or p_locale not in ('az','ru','en') or p_media_id is null then
    raise exception using errcode='22023',message='public_guide_media_input_invalid'; end if;
  select * into v_guide from app_private.guides g where g.stable_slug=p_slug
    and g.classification in ('general_public','safety_public');
  if not found then raise exception using errcode='P0002',message='media_not_found'; end if;
  select exists(select 1 from app_private.subscriptions s join app_private.properties p
    on p.id=s.property_id and p.owner_account_id=s.owner_account_id and p.archived_at is null
    where s.property_id=v_guide.property_id
    and s.owner_account_id=v_guide.owner_account_id and s.state in ('trialing','active')
    and s.current_end>statement_timestamp()) into v_active;
  if v_guide.classification='general_public' and (v_guide.archived_at is not null or not v_active) then
    raise exception using errcode='P0002',message='media_not_found'; end if;
  select exists(select 1 from app_private.guide_versions gv join app_private.media_bindings b
      on b.guide_version_id=gv.id and b.property_id=gv.property_id and b.owner_account_id=gv.owner_account_id
      where gv.guide_id=v_guide.id and gv.locale=p_locale::app_private.locale and gv.published_at is not null
        and gv.content_version=(select max(latest.content_version) from app_private.guide_versions latest
          where latest.guide_id=gv.guide_id and latest.locale=gv.locale and latest.published_at is not null)
        and b.media_asset_id=p_media_id
        and (v_active and v_guide.archived_at is null or v_guide.classification='safety_public')) into v_bound;
  if not v_bound then raise exception using errcode='P0002',message='media_not_found'; end if;
  select * into v_media from app_private.media_assets a where a.id=p_media_id
    and a.property_id=v_guide.property_id and a.owner_account_id=v_guide.owner_account_id
    and a.classification='public_guide' and a.bucket='eve-public-guide'
    and a.state='validated' and a.deleted_at is null
    and a.mime in ('image/jpeg','image/png','image/webp','video/mp4')
    and (a.mime='video/mp4' or a.object_key='public-photo/'||a.id::text)
    and (v_active and v_guide.archived_at is null or (v_guide.classification='safety_public' and a.mime like 'image/%'));
  if not found then raise exception using errcode='P0002',message='media_not_found'; end if;
  return jsonb_build_object('id',v_media.id,'mime',v_media.mime,'size_bytes',v_media.size_bytes);
end;
$$;

create function api.read_guest_guide_for_server(p_link_token_hash text,p_locale text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_link app_private.access_links%rowtype; v_res app_private.reservations%rowtype;
  v_property app_private.properties%rowtype; v_supported jsonb; v_guides jsonb; v_locale text; v_guest_cutoff timestamptz;
begin
  if current_setting('role',true) is distinct from 'service_role' then raise exception using errcode='42501',message='server_adapter_required'; end if;
  if p_link_token_hash is null or p_link_token_hash !~ '^[0-9a-f]{64}$'
     or (p_locale is not null and p_locale not in ('az','ru','en')) then
    raise exception using errcode='22023',message='guest_guide_input_invalid'; end if;
  select * into v_link from app_private.access_links l where l.token_hash=p_link_token_hash and l.kind='guest_guide';
  if not found or v_link.revoked_at is not null or v_link.expires_at<=statement_timestamp()
     or not (v_link.scopes ? 'guest_guide.read') then
    raise exception using errcode='P4100',message='guest_guide_link_expired'; end if;
  perform pg_catalog.set_config('eve.guest_guide_token_hash',p_link_token_hash,true);
  select * into v_res from app_private.reservations r where r.id=v_link.reservation_id
    and r.property_id=v_link.property_id and r.owner_account_id=v_link.owner_account_id
    and r.current_placement_id=v_link.placement_id and r.state::text not in ('cancelled','no_show');
  if not found then raise exception using errcode='P4100',message='guest_guide_link_expired'; end if;
  v_guest_cutoff:=((v_res.check_out+v_res.check_out_time) at time zone 'Asia/Baku')+interval '24 hours';
  if v_link.expires_at>v_guest_cutoff or v_guest_cutoff<=statement_timestamp() then
    raise exception using errcode='P4100',message='guest_guide_link_expired'; end if;
  select * into v_property from app_private.properties p where p.id=v_link.property_id and p.owner_account_id=v_link.owner_account_id;
  if not found then raise exception using errcode='P0002',message='guest_guide_not_found'; end if;
  select coalesce(jsonb_agg(x.locale order by x.locale),'[]'::jsonb) into v_supported from (
    select distinct gv.locale::text locale from app_private.guides g join app_private.guide_versions gv on gv.guide_id=g.id
      where g.property_id=v_link.property_id and g.owner_account_id=v_link.owner_account_id
        and g.classification='guest_private' and g.archived_at is null and gv.published_at is not null) x;
  select coalesce(jsonb_agg(jsonb_build_object('title',x.title,'locale',x.locale::text,'blocks',x.blocks) order by x.stable_slug),'[]'::jsonb)
    into v_guides from (
      select g.stable_slug,gv.title,gv.locale,
        (select coalesce(jsonb_agg(q.rendered order by q.ord) filter(where q.rendered is not null),'[]'::jsonb)
         from (
           select e.b,e.ord,
             case
               when e.b->>'kind'='image' and m.id is not null then (e.b-'media_id')||jsonb_build_object('media',jsonb_build_object('id',e.b->>'media_id','kind','image'))
               when e.b->>'kind'='image' then null
               when e.b->>'kind'='video' and e.b ? 'media_id' and m.id is not null then (e.b-'media_id')||jsonb_build_object('media',jsonb_build_object('id',e.b->>'media_id','kind','video'))
               when e.b->>'kind'='video' and e.b ? 'media_id' then null
               else e.b
             end as rendered
           from jsonb_array_elements(gv.blocks) with ordinality as e(b,ord)
           left join lateral (select a.id from app_private.media_assets a join app_private.media_bindings mb
               on mb.media_asset_id=a.id and mb.guide_version_id=gv.id
             where a.id=case when e.b->>'kind' in ('image','video') and e.b ? 'media_id' then (e.b->>'media_id')::uuid end
               and a.property_id=v_link.property_id and a.owner_account_id=v_link.owner_account_id
               and a.classification='private_guest' and a.bucket='eve-private-guest'
               and a.state='validated' and a.deleted_at is null
               and ((e.b->>'kind'='image' and a.mime in ('image/jpeg','image/png','image/webp'))
                 or (e.b->>'kind'='video' and a.mime='video/mp4')) limit 1) m on true
         ) q) as blocks
      from app_private.guides g
      join lateral (select q.* from app_private.guide_versions q where q.guide_id=g.id and q.published_at is not null
        and q.locale in (coalesce(p_locale::app_private.locale,g.primary_locale),g.primary_locale)
        order by (q.locale=coalesce(p_locale::app_private.locale,g.primary_locale)) desc,q.content_version desc limit 1) gv on true
      where g.property_id=v_link.property_id and g.owner_account_id=v_link.owner_account_id
        and g.classification='guest_private' and g.archived_at is null
      order by g.stable_slug limit 100) x;
  if jsonb_array_length(v_guides)=0 then raise exception using errcode='P0002',message='guest_guide_not_found'; end if;
  v_locale:=case when p_locale is not null and v_supported ? p_locale then p_locale else (select g.primary_locale::text from app_private.guides g
    where g.property_id=v_link.property_id and g.owner_account_id=v_link.owner_account_id
      and g.classification='guest_private' and g.archived_at is null
      and exists(select 1 from app_private.guide_versions pv where pv.guide_id=g.id
        and pv.locale=g.primary_locale and pv.published_at is not null)
      order by g.stable_slug limit 1) end;
  return jsonb_build_object('property_label',v_property.name,
    'reservation_dates',jsonb_build_object('check_in',v_res.check_in,'check_out',v_res.check_out),
    'locale',v_locale,'supported_locales',v_supported,'guides',v_guides,'expires_at',v_link.expires_at);
end;
$$;

-- A guest bearer link may only fetch media still referenced by a current
-- published guest-private snapshot (latest published row for that locale).
create or replace function app_private.get_media_scoped_source(p_link_token_hash text,p_media_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_media app_private.media_assets%rowtype; v_link app_private.access_links%rowtype; v_allowed boolean := false;
begin
  if p_link_token_hash is null or p_link_token_hash !~ '^[0-9a-f]{64}$' or p_media_id is null then
    raise exception using errcode='P0002',message='media_not_found'; end if;
  select * into v_link from app_private.access_links l where l.token_hash=p_link_token_hash;
  if not found then raise exception using errcode='P0002',message='media_not_found'; end if;
  if v_link.revoked_at is not null or v_link.expires_at<=statement_timestamp() then
    raise exception using errcode='P4100',message='link_expired'; end if;
  if v_link.kind='task' and not exists(select 1 from app_private.tasks t where t.id=v_link.task_id
      and t.property_id=v_link.property_id and t.owner_account_id=v_link.owner_account_id and t.state<>'cancelled') then
    raise exception using errcode='P4100',message='link_expired'; end if;
  if v_link.kind='inspection' and not exists(select 1 from app_private.inspection_events e where e.id=v_link.inspection_event_id
      and e.property_id=v_link.property_id and e.owner_account_id=v_link.owner_account_id
      and (e.reservation_id is null or exists(select 1 from app_private.reservations r where r.id=e.reservation_id
        and r.property_id=e.property_id and r.owner_account_id=e.owner_account_id and r.current_placement_id=e.placement_id
        and r.state::text not in ('cancelled','no_show')))) then
    raise exception using errcode='P4100',message='link_expired'; end if;
  if v_link.kind='guest_guide' and not exists(select 1 from app_private.reservations r where r.id=v_link.reservation_id
      and r.property_id=v_link.property_id and r.owner_account_id=v_link.owner_account_id
      and r.current_placement_id=v_link.placement_id and r.state::text not in ('cancelled','no_show')
      and v_link.expires_at<=((r.check_out+r.check_out_time) at time zone 'Asia/Baku')+interval '24 hours'
      and statement_timestamp()<=((r.check_out+r.check_out_time) at time zone 'Asia/Baku')+interval '24 hours') then
    raise exception using errcode='P4100',message='link_expired'; end if;
  select * into v_media from app_private.media_assets a where a.id=p_media_id and a.state='validated'
    and a.deleted_at is null and a.property_id=v_link.property_id and a.owner_account_id=v_link.owner_account_id;
  if not found then raise exception using errcode='P0002',message='media_not_found'; end if;
  if v_link.kind='task' and v_media.classification='private_task' and v_link.scopes ? 'task.read' then
    v_allowed:=exists(select 1 from app_private.media_bindings b where b.media_asset_id=v_media.id and b.task_id=v_link.task_id
        and b.property_id=v_link.property_id and b.owner_account_id=v_link.owner_account_id)
      or exists(select 1 from app_private.task_transition_media tm join app_private.task_transition_events e
        on e.id=tm.transition_event_id and e.property_id=tm.property_id and e.owner_account_id=tm.owner_account_id
        where tm.media_asset_id=v_media.id and e.task_id=v_link.task_id and e.access_link_id=v_link.id);
  elsif v_link.kind='inspection' and v_media.classification='private_inspection' and v_link.scopes ? 'inspection.read' then
    v_allowed:=exists(select 1 from app_private.media_bindings b
      join app_private.inspection_answers a on a.id=b.inspection_answer_id and a.property_id=b.property_id and a.owner_account_id=b.owner_account_id
      join app_private.inspection_submissions s on s.id=a.submission_id and s.property_id=a.property_id and s.owner_account_id=a.owner_account_id
      join app_private.inspection_events e on e.id=s.event_id and e.property_id=s.property_id and e.owner_account_id=s.owner_account_id
      where b.media_asset_id=v_media.id and e.id=v_link.inspection_event_id and s.side=v_link.side
        and b.property_id=v_link.property_id and b.owner_account_id=v_link.owner_account_id
        and (e.reservation_id is null or exists(select 1 from app_private.reservations r where r.id=e.reservation_id
          and r.property_id=e.property_id and r.owner_account_id=e.owner_account_id and r.current_placement_id=e.placement_id
          and r.state::text not in ('cancelled','no_show'))));
  elsif v_link.kind='guest_guide' and v_media.classification='private_guest' and v_link.scopes ? 'guest_guide.read' then
    v_allowed:=exists(select 1 from app_private.reservations r
      join app_private.reservation_placements p on p.id=r.current_placement_id and p.reservation_id=r.id
        and p.property_id=r.property_id and p.owner_account_id=r.owner_account_id
      join app_private.guides g on g.property_id=r.property_id and g.owner_account_id=r.owner_account_id
        and g.classification='guest_private' and g.archived_at is null
      join app_private.guide_versions gv on gv.guide_id=g.id and gv.published_at is not null
        and gv.content_version=(select max(latest.content_version) from app_private.guide_versions latest
          where latest.guide_id=gv.guide_id and latest.locale=gv.locale and latest.published_at is not null)
      join app_private.media_bindings b on b.guide_version_id=gv.id and b.property_id=gv.property_id
        and b.owner_account_id=gv.owner_account_id
      where r.id=v_link.reservation_id and r.property_id=v_link.property_id and r.owner_account_id=v_link.owner_account_id
        and r.current_placement_id=v_link.placement_id and r.state::text not in ('cancelled','no_show')
        and b.media_asset_id=v_media.id);
  end if;
  if not v_allowed then raise exception using errcode='P0002',message='media_not_found'; end if;
  return jsonb_build_object('id',v_media.id,'classification',v_media.classification::text,'bucket',v_media.bucket,
    'object_key',v_media.object_key,'mime',v_media.mime,'size_bytes',v_media.size_bytes,'link_expires_at',v_link.expires_at);
end;
$$;

revoke all on function api.publish_guide_locale(uuid,jsonb,text) from public,anon,authenticated,service_role;
revoke all on function api.read_public_guide(text,text) from public,anon,authenticated,service_role;
revoke all on function api.read_public_guide_index(text,text) from public,anon,authenticated,service_role;
revoke all on function api.get_public_guide_media_for_server(text,text,uuid) from public,anon,authenticated,service_role;
revoke all on function api.read_guest_guide_for_server(text,text) from public,anon,authenticated,service_role;
grant execute on function api.publish_guide_locale(uuid,jsonb,text) to authenticated;
grant execute on function api.read_public_guide(text,text) to service_role;
grant execute on function api.read_public_guide_index(text,text) to service_role;
grant execute on function api.get_public_guide_media_for_server(text,text,uuid) to service_role;
grant execute on function api.read_guest_guide_for_server(text,text) to service_role;

reset role;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
revoke create on schema app_private from app_executor;
