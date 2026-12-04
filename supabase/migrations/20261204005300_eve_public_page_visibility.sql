-- EVE-024.2: public page visibility and selected canonical photos.
-- Public reads use one current slug and a versioned snapshot. They never
-- initialize a page, fetch private property values, or expose a Storage path.

alter table app_private.idempotency_keys
  add column public_page_response jsonb,
  add constraint idempotency_public_page_response_scope check (
    public_page_response is null or (
      operation_id in ('savePublicContent','updatePublicSettings','rotatePublicSlug')
      and jsonb_typeof(public_page_response)='object'
    )
  );

grant insert on app_private.public_pages to app_executor;
grant update (slug,enabled,show_dates,show_price,show_map,show_exact_address,
  published_version,published_snapshot,published_at,updated_at,version)
  on app_private.public_pages to app_executor;

create policy public_pages_bootstrap on app_private.public_pages
  for insert to app_executor with check (
    pg_trigger_depth()>0 and not enabled and not show_dates and not show_price
    and not show_map and not show_exact_address and version=1 and published_version=0
    and published_at is null and published_snapshot='{}'::jsonb
  );

create policy public_pages_content_editor_update on app_private.public_pages
  for update to app_executor using (
    app_private.can_edit_public_content(property_id,owner_account_id)
  ) with check (
    app_private.can_edit_public_content(property_id,owner_account_id)
  );

-- The API service role selects only through the two slug-scoped RPCs below.
-- A dedicated NOLOGIN role has only the columns read by those RPCs.
create role public_page_reader nologin nobypassrls noinherit;
grant usage on schema app_private,api to public_page_reader;
grant usage on type app_private.media_state,app_private.media_classification,
  app_private.subscription_state to public_page_reader;
grant select (property_id,owner_account_id,slug,enabled,show_dates,show_price,show_map,
  show_exact_address,published_version,published_snapshot,published_at)
  on app_private.public_pages to public_page_reader;
grant select (id,owner_account_id,archived_at) on app_private.properties to public_page_reader;
grant select (property_id,owner_account_id,state,current_end)
  on app_private.subscriptions to public_page_reader;
grant select (id,property_id,owner_account_id,classification,bucket,object_key,state,
  deleted_at,mime,size_bytes) on app_private.media_assets to public_page_reader;

create policy public_pages_published_read on app_private.public_pages
  for select to public_page_reader using (
    enabled and published_version>0 and published_at is not null
    and published_snapshot->>'schema_version'='1'
  );
create policy properties_public_page_read on app_private.properties
  for select to public_page_reader using (archived_at is null);
create policy subscriptions_public_page_read on app_private.subscriptions
  for select to public_page_reader using (
    state in ('trialing','active') and current_end>statement_timestamp()
  );
create policy media_assets_public_page_read on app_private.media_assets
  for select to public_page_reader using (
    classification='public_property' and bucket='eve-public-property'
    and state='validated' and deleted_at is null
    and mime in ('image/jpeg','image/png','image/webp')
    and object_key='public-photo/'||id::text
  );

grant delete on app_private.media_bindings to app_executor;
create policy media_bindings_public_page_read on app_private.media_bindings
  for select to app_executor using (
    public_property_gallery and app_private.can_edit_public_content(property_id,owner_account_id)
  );
create policy media_bindings_public_page_insert on app_private.media_bindings
  for insert to app_executor with check (
    public_property_gallery and app_private.can_edit_public_content(property_id,owner_account_id)
  );
create policy media_bindings_public_page_delete on app_private.media_bindings
  for delete to app_executor using (
    public_property_gallery and app_private.can_edit_public_content(property_id,owner_account_id)
  );

create policy idempotency_keys_public_page_read on app_private.idempotency_keys
  for select to app_executor using (
    actor_scope=app_private.current_actor_id()::text||':'||operation_id
    and operation_id in ('savePublicContent','updatePublicSettings','rotatePublicSlug')
  );
create policy idempotency_keys_public_page_insert on app_private.idempotency_keys
  for insert to app_executor with check (
    actor_scope=app_private.current_actor_id()::text||':'||operation_id
    and operation_id in ('savePublicContent','updatePublicSettings','rotatePublicSlug')
  );
create policy idempotency_keys_public_page_update on app_private.idempotency_keys
  for update to app_executor using (
    actor_scope=app_private.current_actor_id()::text||':'||operation_id
    and operation_id in ('savePublicContent','updatePublicSettings','rotatePublicSlug')
  ) with check (
    actor_scope=app_private.current_actor_id()::text||':'||operation_id
    and operation_id in ('savePublicContent','updatePublicSettings','rotatePublicSlug')
  );

grant create on schema api,app_private to app_executor;
grant app_executor to current_user with set true, inherit false;
set role app_executor;

create function app_private.bootstrap_public_property_page()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into app_private.public_pages(owner_account_id,property_id,slug,published_snapshot)
    values(new.owner_account_id,new.id,encode(extensions.gen_random_bytes(24),'hex'),'{}'::jsonb);
  return new;
end;
$$;
revoke all on function app_private.bootstrap_public_property_page()
  from public,anon,authenticated,service_role;
grant execute on function app_private.bootstrap_public_property_page() to session_user;

reset role;

-- Install before backfill so simultaneous new property creation cannot skip
-- initialization. Existing rows are left as-is.
create trigger properties_bootstrap_public_page after insert
  on app_private.properties for each row execute function app_private.bootstrap_public_property_page();

insert into app_private.public_pages(owner_account_id,property_id,slug,published_snapshot)
select p.owner_account_id,p.id,encode(extensions.gen_random_bytes(24),'hex'),'{}'::jsonb
from app_private.properties p
where not exists (select 1 from app_private.public_pages pp where pp.property_id=p.id)
on conflict (property_id) do nothing;

set role app_executor;
revoke execute on function app_private.bootstrap_public_property_page() from session_user;

-- The authenticated shell supplies a property ID only. Owner identifiers are
-- derived here and no command uses a caller-supplied tenant identifier.
create function app_private.public_page_actor_owner(
  p_property_id uuid,p_owner_only boolean,p_require_active boolean
)
returns uuid language plpgsql stable security invoker set search_path='' as $$
declare v_owner uuid;
begin
  if app_private.current_actor_id() is null then
    raise exception using errcode='28000',message='authentication_required';
  end if;
  if not api.is_my_session_active() then
    raise exception using errcode='28000',message='active_session_required';
  end if;
  if p_property_id is null then
    raise exception using errcode='22023',message='property_id_required';
  end if;

  select p.owner_account_id into v_owner from app_private.properties p
  where p.id=p_property_id and p.archived_at is null and case when p_owner_only
    then app_private.is_owner(p.owner_account_id)
    else app_private.can_edit_public_content(p.id,p.owner_account_id) end;
  if not found then
    raise exception using errcode='P0002',message='property_not_found';
  end if;
  if p_require_active and not app_private.has_active_property_entitlement(p_property_id,v_owner) then
    raise exception using errcode='42501',message='active_entitlement_required';
  end if;
  return v_owner;
end;
$$;

create function app_private.public_page_settings_dto(p_page app_private.public_pages)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object(
    'enabled',p_page.enabled,'show_dates',p_page.show_dates,'show_price',p_page.show_price,
    'show_map',p_page.show_map,'show_exact_address',p_page.show_exact_address,
    'slug',p_page.slug,'version',p_page.version
  ) || case when p_page.show_map and p_page.show_exact_address
      and p_page.published_snapshot->>'exact_address_label' is not null
    then jsonb_build_object('exact_address_label',p_page.published_snapshot->>'exact_address_label')
    else '{}'::jsonb end;
$$;

create function app_private.public_page_cached_response(
  p_operation text,p_idempotency_key text,p_hash text
)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  v_scope text := app_private.current_actor_id()::text||':'||p_operation;
  v_prior app_private.idempotency_keys%rowtype;
begin
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception using errcode='22023',message='invalid_idempotency_key';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_scope||':'||p_idempotency_key,0));
  select * into v_prior from app_private.idempotency_keys
  where actor_scope=v_scope and key=p_idempotency_key for update;
  if not found or v_prior.expires_at<=statement_timestamp() then
    return null;
  end if;
  if v_prior.operation_id<>p_operation or v_prior.request_hash<>p_hash then
    raise exception using errcode='23505',message='idempotency_key_payload_conflict';
  end if;
  return v_prior.public_page_response;
end;
$$;

create function app_private.store_public_page_response(
  p_property_id uuid,p_operation text,p_idempotency_key text,p_hash text,p_response jsonb
)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
  insert into app_private.idempotency_keys(actor_scope,key,request_hash,operation_id,response_status,
    result_id,public_page_response,created_at,expires_at)
  values(app_private.current_actor_id()::text||':'||p_operation,p_idempotency_key,p_hash,
    p_operation,200,p_property_id,p_response,statement_timestamp(),statement_timestamp()+interval '24 hours')
  on conflict (actor_scope,key) do update set
    request_hash=excluded.request_hash,operation_id=excluded.operation_id,
    response_status=excluded.response_status,result_id=excluded.result_id,
    public_page_response=excluded.public_page_response,created_at=excluded.created_at,
    expires_at=excluded.expires_at;
  return p_response;
end;
$$;

create function app_private.lock_public_page(p_property_id uuid,p_owner uuid,p_expected_version bigint)
returns app_private.public_pages language plpgsql volatile security invoker set search_path='' as $$
declare v_page app_private.public_pages%rowtype;
begin
  if p_expected_version is null or p_expected_version<1 or p_expected_version>9007199254740991 then
    raise exception using errcode='22023',message='invalid_expected_version';
  end if;
  select * into v_page from app_private.public_pages pp
  where pp.property_id=p_property_id and pp.owner_account_id=p_owner for update;
  if not found then
    raise exception using errcode='P0002',message='property_not_found';
  end if;
  if v_page.version<>p_expected_version then
    raise exception using errcode='40001',message='optimistic_version_conflict';
  end if;
  return v_page;
end;
$$;

-- Text fields can contain user-entered contacts. Structured private fields
-- are never included, and this filter matches the preview's intended redaction.
create function app_private.public_page_redact_text(p_value text)
returns text language sql immutable strict security invoker set search_path='' as $$
  select regexp_replace(regexp_replace(p_value,
    $email$[[:alnum:].!#$%&'*+/=?^_`{|}~-]+@[[:alnum:]-]+(\.[[:alnum:]-]+)+$email$,'[…]','gi'),
    $phone$(?<![[:alnum:]])(?:\+|00)?(?:\(?[0-9]\)?[[:space:]().-]*){6,14}[0-9](?![[:alnum:]])$phone$,'[…]','g');
$$;

create function app_private.public_page_redact_list(p_items jsonb)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(app_private.public_page_redact_text(item) order by ordinal),'[]'::jsonb)
  from jsonb_array_elements_text(p_items) with ordinality as items(item,ordinal);
$$;

create function app_private.public_page_allowed_photos(
  p_property_id uuid,p_owner uuid,p_selected_ids jsonb
)
returns table(id uuid,mime text,size_bytes bigint,ordinal bigint)
language sql stable security invoker set search_path='' as $$
  select a.id,a.mime,a.size_bytes,selected.ordinal
  from jsonb_array_elements_text(p_selected_ids) with ordinality as selected(id,ordinal)
  join app_private.media_assets a on a.id=selected.id::uuid
    and a.property_id=p_property_id and a.owner_account_id=p_owner
    and a.classification='public_property' and a.bucket='eve-public-property'
    and a.state='validated' and a.deleted_at is null
    and a.mime in ('image/jpeg','image/png','image/webp')
    and a.object_key='public-photo/'||a.id::text;
$$;

-- Explicit output key list. Stored snapshot differences cannot widen the DTO.
create function app_private.project_public_property(
  p_slug text,p_snapshot jsonb,p_locale text,p_show_dates boolean,
  p_show_price boolean,p_show_map boolean,p_show_exact_address boolean,p_media jsonb
)
returns jsonb language sql immutable security invoker set search_path='' as $$
  with chosen as (
    select p_snapshot->'locales' as locales,
      case when p_locale in ('az','ru','en') and (p_snapshot->'locales') ? p_locale
        then p_locale else p_snapshot->>'default_locale' end as locale
  )
  select jsonb_build_object(
    'public_id',p_slug,'title',app_private.public_page_redact_text(locales->locale->>'title'),
    'area_label',app_private.public_page_redact_text(p_snapshot->>'area_label'),
    'description',app_private.public_page_redact_text(locales->locale->>'description'),
    'media',p_media,'amenities',app_private.public_page_redact_list(p_snapshot->'amenities'),
    'rules',app_private.public_page_redact_list(locales->locale->'rules'),
    'locale',locale,
    'supported_locales',to_jsonb(array(
      select l from unnest(array['az','ru','en']) as supported(l) where locales ? l
    )),
    'dates_enabled',p_show_dates,'price_enabled',p_show_price
  ) || jsonb_strip_nulls(jsonb_build_object(
    'room_count',p_snapshot->'room_count','bed_count',p_snapshot->'bed_count',
    'max_guests',p_snapshot->'max_guests','default_check_in',p_snapshot->'default_check_in',
    'default_check_out',p_snapshot->'default_check_out'
  )) || case when p_show_price then jsonb_build_object('nightly_minor',p_snapshot->'nightly_minor') ||
    case when jsonb_typeof(p_snapshot->'nightly_minor')='number' then '{"currency":"AZN"}'::jsonb
      else '{}'::jsonb end else '{}'::jsonb end
  || case when p_show_map and jsonb_typeof(p_snapshot->'approximate_latitude')='number'
      and jsonb_typeof(p_snapshot->'approximate_longitude')='number'
    then jsonb_build_object('map',jsonb_build_object(
      'latitude',p_snapshot->'approximate_latitude','longitude',p_snapshot->'approximate_longitude',
      'precision','approximate'
    ) || case when p_show_exact_address and p_snapshot->>'exact_address_label' is not null
      then jsonb_build_object('address_label',app_private.public_page_redact_text(p_snapshot->>'exact_address_label'))
      else '{}'::jsonb end)
    else '{}'::jsonb end
  from chosen where locale in ('az','ru','en') and locales ? locale;
$$;

create function api.get_public_page_settings(p_property_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_owner uuid := app_private.public_page_actor_owner(p_property_id,true,false);
  v_page app_private.public_pages%rowtype;
begin
  select * into strict v_page from app_private.public_pages pp
  where pp.property_id=p_property_id and pp.owner_account_id=v_owner;
  return app_private.public_page_settings_dto(v_page);
end;
$$;

create function api.get_public_page_content_context(p_property_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_owner uuid := app_private.public_page_actor_owner(p_property_id,false,true);
  v_page app_private.public_pages%rowtype;
  v_snapshot jsonb;
begin
  select * into strict v_page from app_private.public_pages pp
  where pp.property_id=p_property_id and pp.owner_account_id=v_owner;
  v_snapshot := v_page.published_snapshot;
  return jsonb_build_object('version',v_page.version,'enabled',v_page.enabled,'content',
    case when v_snapshot->>'schema_version'='1'
      then jsonb_build_object('locales',v_snapshot->'locales','default_locale',v_snapshot->'default_locale',
        'amenities',v_snapshot->'amenities','media_ids',v_snapshot->'media_ids',
        'approximate_lat',v_snapshot->'approximate_latitude','approximate_lng',v_snapshot->'approximate_longitude')
      else null end);
end;
$$;

create function api.update_public_page_settings(p_property_id uuid,p_patch jsonb,p_idempotency_key text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_owner uuid := app_private.public_page_actor_owner(p_property_id,true,true);
  v_hash text := encode(extensions.digest(jsonb_build_array(p_property_id,p_patch)::text,'sha256'),'hex');
  v_response jsonb;
  v_page app_private.public_pages%rowtype;
  v_exact_label text;
begin
  if jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception using errcode='22023',message='invalid_public_settings';
  end if;
  if jsonb_typeof(p_patch->'expected_version') is distinct from 'number'
     or p_patch->>'expected_version' !~ '^[0-9]{1,16}$'
     or not (p_patch ?| array['enabled','show_dates','show_price','show_map','show_exact_address','exact_address_label'])
     or exists (
       select 1 from jsonb_each(p_patch) p(key,value) where
         case when key='expected_version' then false
           when key='exact_address_label' then jsonb_typeof(value)<>'string'
             or char_length(p_patch->>'exact_address_label')>500
             or trim(p_patch->>'exact_address_label')=''
           when key in ('enabled','show_dates','show_price','show_map','show_exact_address')
             then jsonb_typeof(value)<>'boolean'
           else true end
     ) then
    raise exception using errcode='22023',message='invalid_public_settings';
  end if;

  v_response := app_private.public_page_cached_response('updatePublicSettings',p_idempotency_key,v_hash);
  if v_response is not null then return v_response; end if;
  v_page := app_private.lock_public_page(p_property_id,v_owner,(p_patch->>'expected_version')::bigint);

  v_page.enabled := coalesce((p_patch->>'enabled')::boolean,v_page.enabled);
  v_page.show_dates := coalesce((p_patch->>'show_dates')::boolean,v_page.show_dates);
  v_page.show_price := coalesce((p_patch->>'show_price')::boolean,v_page.show_price);
  v_page.show_map := coalesce((p_patch->>'show_map')::boolean,v_page.show_map);

  if (p_patch->>'show_exact_address')::boolean and not v_page.show_map then
    raise exception using errcode='22023',message='public_exact_address_requires_map';
  end if;
  v_page.show_exact_address := v_page.show_map
    and coalesce((p_patch->>'show_exact_address')::boolean,v_page.show_exact_address);
  v_exact_label := coalesce(trim(p_patch->>'exact_address_label'),
    v_page.published_snapshot->>'exact_address_label');
  if v_page.show_exact_address then
    if v_exact_label is null or jsonb_typeof(v_page.published_snapshot->'approximate_latitude') is distinct from 'number'
       or jsonb_typeof(v_page.published_snapshot->'approximate_longitude') is distinct from 'number' then
      raise exception using errcode='22023',message='public_exact_address_requires_label_and_point';
    end if;
    v_page.published_snapshot := jsonb_set(v_page.published_snapshot,'{exact_address_label}',to_jsonb(v_exact_label));
  else
    if p_patch ? 'exact_address_label' then
      raise exception using errcode='22023',message='public_exact_address_opt_in_required';
    end if;
    v_page.published_snapshot := v_page.published_snapshot-'exact_address_label';
  end if;

  if v_page.enabled and (
    v_page.published_version<1 or v_page.published_snapshot->>'schema_version' is distinct from '1'
  ) then
    raise exception using errcode='22023',message='public_content_required';
  end if;

  update app_private.public_pages pp set
    enabled=v_page.enabled,show_dates=v_page.show_dates,show_price=v_page.show_price,
    show_map=v_page.show_map,show_exact_address=v_page.show_exact_address,
    published_snapshot=v_page.published_snapshot,
    published_at=case when v_page.enabled then coalesce(pp.published_at,statement_timestamp()) else null end,
    version=pp.version+1,updated_at=statement_timestamp()
  where pp.id=v_page.id returning pp.* into strict v_page;

  return app_private.store_public_page_response(p_property_id,'updatePublicSettings',p_idempotency_key,v_hash,
    app_private.public_page_settings_dto(v_page));
end;
$$;

create function api.rotate_public_page_slug(p_property_id uuid,p_expected_version bigint,p_idempotency_key text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_owner uuid := app_private.public_page_actor_owner(p_property_id,true,false);
  v_hash text := encode(extensions.digest(jsonb_build_array(p_property_id,p_expected_version)::text,'sha256'),'hex');
  v_response jsonb;
  v_page app_private.public_pages%rowtype;
begin
  v_response := app_private.public_page_cached_response('rotatePublicSlug',p_idempotency_key,v_hash);
  if v_response is not null then return v_response; end if;
  v_page := app_private.lock_public_page(p_property_id,v_owner,p_expected_version);

  update app_private.public_pages pp set slug=encode(extensions.gen_random_bytes(24),'hex'),
    version=pp.version+1,updated_at=statement_timestamp()
  where pp.id=v_page.id returning pp.* into strict v_page;

  return app_private.store_public_page_response(p_property_id,'rotatePublicSlug',p_idempotency_key,v_hash,
    app_private.public_page_settings_dto(v_page));
end;
$$;

create function app_private.public_page_valid_text_list(p_items jsonb,p_limit integer,p_length integer)
returns boolean language sql immutable security invoker set search_path='' as $$
  select case when jsonb_typeof(p_items)='array' then
    jsonb_array_length(p_items)<=p_limit and not exists (
      select 1 from jsonb_array_elements(p_items) value
      where jsonb_typeof(value)<>'string' or char_length(value#>>'{}')>p_length
    ) else false end;
$$;

create function api.update_public_page_content(p_property_id uuid,p_content jsonb,p_idempotency_key text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_owner uuid := app_private.public_page_actor_owner(p_property_id,false,true);
  v_hash text := encode(extensions.digest(jsonb_build_array(p_property_id,p_content)::text,'sha256'),'hex');
  v_locale text := p_content->>'locale';
  v_title text := trim(p_content->>'title');
  v_response jsonb;
  v_page app_private.public_pages%rowtype;
  v_property record;
  v_snapshot jsonb;
  v_locales jsonb;
  v_media_ids jsonb;
  v_media jsonb;
  v_latitude numeric;
  v_longitude numeric;
begin
  if jsonb_typeof(p_content) is distinct from 'object' then
    raise exception using errcode='22023',message='invalid_public_content';
  end if;
  if jsonb_typeof(p_content->'expected_version') is distinct from 'number'
     or p_content->>'expected_version' !~ '^[0-9]{1,16}$'
     or jsonb_typeof(p_content->'locale') is distinct from 'string'
     or v_locale not in ('az','ru','en')
     or jsonb_typeof(p_content->'title') is distinct from 'string'
     or v_title=''
     or char_length(p_content->>'title')>120
     or jsonb_typeof(p_content->'description') is distinct from 'string'
     or char_length(p_content->>'description')>5000
     or (p_content ? 'rules' and not app_private.public_page_valid_text_list(p_content->'rules',30,500))
     or (p_content ? 'amenities' and not app_private.public_page_valid_text_list(p_content->'amenities',100,80))
     or (p_content ? 'media_ids' and not app_private.public_page_valid_text_list(p_content->'media_ids',40,36))
     or exists (
       select 1 from jsonb_object_keys(p_content) as field(key)
       where key not in ('expected_version','locale','title','description','rules','amenities',
         'media_ids','approximate_lat','approximate_lng')
     ) then
    raise exception using errcode='22023',message='invalid_public_content';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(p_content->'amenities') item group by item having count(*)>1
  ) or exists (
    select 1 from jsonb_array_elements_text(p_content->'media_ids') item
    where item !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  ) then
    raise exception using errcode='22023',message='invalid_public_content_selection';
  end if;
  if (p_content ? 'approximate_lat')<>(p_content ? 'approximate_lng')
     or jsonb_typeof(p_content->'approximate_lat') is distinct from jsonb_typeof(p_content->'approximate_lng')
     or jsonb_typeof(p_content->'approximate_lat') not in ('number','null') then
    raise exception using errcode='22023',message='invalid_public_map_pair';
  end if;
  if jsonb_typeof(p_content->'approximate_lat')='number' then
    v_latitude := (p_content->>'approximate_lat')::numeric;
    v_longitude := (p_content->>'approximate_lng')::numeric;
    if v_latitude not between -90 and 90 or v_longitude not between -180 and 180 then
      raise exception using errcode='22023',message='invalid_public_map_pair';
    end if;
  end if;

  v_response := app_private.public_page_cached_response('savePublicContent',p_idempotency_key,v_hash);
  if v_response is not null then return v_response; end if;
  v_page := app_private.lock_public_page(p_property_id,v_owner,(p_content->>'expected_version')::bigint);
  v_snapshot := case when v_page.published_snapshot->>'schema_version'='1'
    then v_page.published_snapshot else '{}'::jsonb end;
  v_locales := coalesce(v_snapshot->'locales','{}'::jsonb);
  v_locales := jsonb_set(v_locales,array[v_locale],jsonb_build_object(
    'title',v_title,'description',p_content->>'description',
    'rules',coalesce(p_content->'rules',v_locales->v_locale->'rules','[]'::jsonb)
  ));

  if p_content ? 'media_ids' then
    select coalesce(jsonb_agg(item::uuid order by ordinal),'[]'::jsonb) into v_media_ids
    from jsonb_array_elements_text(p_content->'media_ids') with ordinality as selected(item,ordinal);
  else
    v_media_ids := coalesce(v_snapshot->'media_ids','[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',m.id) order by m.ordinal),'[]'::jsonb) into v_media
  from app_private.public_page_allowed_photos(p_property_id,v_owner,v_media_ids) m;

  if p_content ? 'media_ids' then
    if jsonb_array_length(v_media_ids)<>jsonb_array_length(v_media)
       or exists (select 1 from jsonb_array_elements(v_media_ids) item group by item having count(*)>1) then
      raise exception using errcode='22023',message='invalid_public_photo_selection';
    end if;
    delete from app_private.media_bindings b
    where b.property_id=p_property_id and b.owner_account_id=v_owner and b.public_property_gallery
      and not v_media_ids ? b.media_asset_id::text;
    insert into app_private.media_bindings(owner_account_id,property_id,media_asset_id,public_property_gallery)
    select v_owner,p_property_id,(photo->>'id')::uuid,true
    from jsonb_array_elements(v_media) photo
    where not exists (
      select 1 from app_private.media_bindings b
      where b.property_id=p_property_id and b.owner_account_id=v_owner
        and b.public_property_gallery and b.media_asset_id=(photo->>'id')::uuid
    );
  end if;

  if not (p_content ? 'approximate_lat') then
    v_latitude := (v_snapshot->>'approximate_latitude')::numeric;
    v_longitude := (v_snapshot->>'approximate_longitude')::numeric;
  end if;
  if v_page.show_exact_address and (v_latitude is null or v_longitude is null) then
    raise exception using errcode='22023',message='public_exact_address_requires_label_and_point';
  end if;

  select p.area,p.room_count,p.bed_count,p.max_guests,p.default_check_in,p.default_check_out,p.nightly_rate_minor
    into strict v_property from app_private.properties p
  where p.id=p_property_id and p.owner_account_id=v_owner and p.archived_at is null;

  v_snapshot := jsonb_build_object(
    'schema_version',1,'locales',v_locales,'default_locale',coalesce(v_snapshot->>'default_locale',v_locale),
    'amenities',coalesce(p_content->'amenities',v_snapshot->'amenities','[]'::jsonb),
    'media_ids',v_media_ids,'cover_media_id',v_media#>'{0,id}',
    'approximate_latitude',round(v_latitude,2),'approximate_longitude',round(v_longitude,2),
    'area_label',v_property.area,
    'room_count',case when v_property.room_count<=1000000 then v_property.room_count end,
    'bed_count',case when v_property.bed_count<=1000000 then v_property.bed_count end,
    'max_guests',case when v_property.max_guests<=1000 then v_property.max_guests end,
    'default_check_in',case when v_property.default_check_in<time '24:00' then to_char(v_property.default_check_in,'HH24:MI') end,
    'default_check_out',case when v_property.default_check_out<time '24:00' then to_char(v_property.default_check_out,'HH24:MI') end,
    'nightly_minor',v_property.nightly_rate_minor
  ) || case when v_page.show_exact_address and v_snapshot->>'exact_address_label' is not null
    then jsonb_build_object('exact_address_label',v_snapshot->>'exact_address_label') else '{}'::jsonb end;

  update app_private.public_pages pp set
    published_snapshot=v_snapshot,published_version=pp.published_version+1,
    published_at=case when v_page.enabled then statement_timestamp() else null end,
    version=pp.version+1,updated_at=statement_timestamp()
  where pp.id=v_page.id returning pp.* into strict v_page;

  v_response := app_private.project_public_property(v_page.slug,v_snapshot,v_locale,v_page.show_dates,
    v_page.show_price,v_page.show_map,v_page.enabled and v_page.show_exact_address,v_media);
  return app_private.store_public_page_response(p_property_id,'savePublicContent',p_idempotency_key,v_hash,v_response);
end;
$$;

revoke all on function
  app_private.public_page_actor_owner(uuid,boolean,boolean),
  app_private.public_page_settings_dto(app_private.public_pages),
  app_private.public_page_cached_response(text,text,text),
  app_private.store_public_page_response(uuid,text,text,text,jsonb),
  app_private.lock_public_page(uuid,uuid,bigint),
  app_private.public_page_valid_text_list(jsonb,integer,integer),
  app_private.public_page_redact_text(text),
  app_private.public_page_redact_list(jsonb),
  app_private.public_page_allowed_photos(uuid,uuid,jsonb),
  app_private.project_public_property(text,jsonb,text,boolean,boolean,boolean,boolean,jsonb)
from public,anon,authenticated,service_role;

grant execute on function
  app_private.public_page_redact_text(text),
  app_private.public_page_redact_list(jsonb),
  app_private.public_page_allowed_photos(uuid,uuid,jsonb),
  app_private.project_public_property(text,jsonb,text,boolean,boolean,boolean,boolean,jsonb)
to public_page_reader;

revoke all on function
  api.get_public_page_settings(uuid),api.get_public_page_content_context(uuid),
  api.update_public_page_settings(uuid,jsonb,text),api.update_public_page_content(uuid,jsonb,text),
  api.rotate_public_page_slug(uuid,bigint,text)
from public,anon,authenticated,service_role;
grant execute on function
  api.get_public_page_settings(uuid),api.get_public_page_content_context(uuid),
  api.update_public_page_settings(uuid,jsonb,text),api.update_public_page_content(uuid,jsonb,text),
  api.rotate_public_page_slug(uuid,bigint,text)
to authenticated;

reset role;
revoke app_executor from current_user;
revoke create on schema api,app_private from app_executor;

grant create on schema api,app_private to public_page_reader;
grant public_page_reader to current_user with set true, inherit false;
set role public_page_reader;

create function app_private.current_published_property_page(p_slug text)
returns table(property_id uuid,owner_account_id uuid,slug text,snapshot jsonb,
  show_dates boolean,show_price boolean,show_map boolean,show_exact_address boolean)
language sql stable security invoker set search_path='' as $$
  select pp.property_id,pp.owner_account_id,pp.slug,pp.published_snapshot,
    pp.show_dates,pp.show_price,pp.show_map,pp.show_exact_address
  from app_private.public_pages pp
  join app_private.properties p on p.id=pp.property_id and p.owner_account_id=pp.owner_account_id
    and p.archived_at is null
  where p_slug ~ '^[A-Za-z0-9_-]{16,80}$' and pp.slug=p_slug
    and pp.enabled and pp.published_version>0 and pp.published_at is not null
    and pp.published_snapshot->>'schema_version'='1'
    and exists (
      select 1 from app_private.subscriptions s
      where s.property_id=pp.property_id and s.owner_account_id=pp.owner_account_id
        and s.state in ('trialing','active') and s.current_end>statement_timestamp()
    );
$$;
revoke all on function app_private.current_published_property_page(text)
  from public,anon,authenticated,service_role;

create function api.get_published_property_for_server(p_slug text,p_locale text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='server_adapter_required';
  end if;
  select app_private.project_public_property(pp.slug,pp.snapshot,p_locale,pp.show_dates,
    pp.show_price,pp.show_map,pp.show_exact_address,(
      select coalesce(jsonb_agg(jsonb_build_object('id',m.id) order by m.ordinal),'[]'::jsonb)
      from app_private.public_page_allowed_photos(pp.property_id,pp.owner_account_id,pp.snapshot->'media_ids') m
    )) into v_result
  from app_private.current_published_property_page(p_slug) pp;
  return v_result;
end;
$$;

create function api.get_published_property_photo_for_server(p_slug text,p_media_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='server_adapter_required';
  end if;
  select jsonb_build_object('id',m.id,'mime',m.mime,'size_bytes',m.size_bytes) into v_result
  from app_private.current_published_property_page(p_slug) pp
  cross join lateral app_private.public_page_allowed_photos(pp.property_id,pp.owner_account_id,pp.snapshot->'media_ids') m
  where m.id=p_media_id;
  return v_result;
end;
$$;

revoke all on function api.get_published_property_for_server(text,text),
  api.get_published_property_photo_for_server(text,uuid) from public,anon,authenticated,service_role;
grant execute on function api.get_published_property_for_server(text,text),
  api.get_published_property_photo_for_server(text,uuid) to service_role;

reset role;
revoke public_page_reader from current_user;
revoke create on schema api,app_private from public_page_reader;
