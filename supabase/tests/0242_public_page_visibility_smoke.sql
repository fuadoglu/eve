-- EVE-024.2: property bootstrap, publication, scoped reads, and revocation.
begin;

do $$
begin
  if has_function_privilege('anon','api.get_public_page_settings(uuid)','EXECUTE')
     or has_function_privilege('service_role','api.update_public_page_settings(uuid,jsonb,text)','EXECUTE')
     or has_function_privilege('anon','api.get_published_property_for_server(text,text)','EXECUTE')
     or has_function_privilege('authenticated','api.get_published_property_for_server(text,text)','EXECUTE')
     or has_function_privilege('authenticated','api.get_published_property_photo_for_server(text,uuid)','EXECUTE')
     or not has_function_privilege('service_role','api.get_published_property_photo_for_server(text,uuid)','EXECUTE')
     or has_column_privilege('public_page_reader','app_private.properties','private_address','SELECT')
     or has_table_privilege('authenticated','app_private.public_pages','UPDATE') then
    raise exception 'public page privilege boundary changed';
  end if;
end $$;

insert into auth.users(id) values
 ('02420000-0000-4000-8000-000000000001'),
 ('02420000-0000-4000-8000-000000000002'),
 ('02420000-0000-4000-8000-000000000003');
insert into auth.sessions(id,user_id,created_at) values
 ('02420100-0000-4000-8000-000000000001','02420000-0000-4000-8000-000000000001',clock_timestamp()),
 ('02420100-0000-4000-8000-000000000002','02420000-0000-4000-8000-000000000002',clock_timestamp()),
 ('02420100-0000-4000-8000-000000000003','02420000-0000-4000-8000-000000000003',clock_timestamp());
insert into app_private.owner_accounts(id,owner_user_id) values
 ('02420200-0000-4000-8000-000000000001','02420000-0000-4000-8000-000000000001'),
 ('02420200-0000-4000-8000-000000000003','02420000-0000-4000-8000-000000000003');
insert into app_private.properties(id,owner_account_id,name,area,private_address,nightly_rate_minor) values
 ('02420300-0000-4000-8000-000000000001','02420200-0000-4000-8000-000000000001',
  'Private Source Name','Bakı','Private source street',14000),
 ('02420300-0000-4000-8000-000000000002','02420200-0000-4000-8000-000000000003',
  'Other tenant','Xəzər','Other tenant street',7500);
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end) values
 ('02420200-0000-4000-8000-000000000001','02420300-0000-4000-8000-000000000001','active',now()+interval '1 day'),
 ('02420200-0000-4000-8000-000000000003','02420300-0000-4000-8000-000000000002','active',now()+interval '1 day');
insert into app_private.property_memberships(owner_account_id,property_id,user_id,permission,granted_by) values
 ('02420200-0000-4000-8000-000000000001','02420300-0000-4000-8000-000000000001',
  '02420000-0000-4000-8000-000000000002','daily','02420000-0000-4000-8000-000000000001');

insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state)
values
 ('02420400-0000-4000-8000-000000000001','02420200-0000-4000-8000-000000000001','02420300-0000-4000-8000-000000000001',
  'public_property','eve-public-property','public-photo/02420400-0000-4000-8000-000000000001','image/jpeg',400,'validated'),
 ('02420400-0000-4000-8000-000000000002','02420200-0000-4000-8000-000000000001','02420300-0000-4000-8000-000000000001',
  'public_property','eve-public-property','public-photo/02420400-0000-4000-8000-000000000002','image/png',200,'validated'),
 ('02420400-0000-4000-8000-000000000003','02420200-0000-4000-8000-000000000001','02420300-0000-4000-8000-000000000001',
  'public_property','eve-public-property','unprocessed/02420400-0000-4000-8000-000000000003','image/jpeg',400,'validated'),
 ('02420400-0000-4000-8000-000000000004','02420200-0000-4000-8000-000000000003','02420300-0000-4000-8000-000000000002',
  'public_property','eve-public-property','public-photo/02420400-0000-4000-8000-000000000004','image/jpeg',400,'validated');

set local role authenticated;
set local request.jwt.claim.sub='02420000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"02420000-0000-4000-8000-000000000001","session_id":"02420100-0000-4000-8000-000000000001"}';
do $$
declare
  v_property constant uuid := '02420300-0000-4000-8000-000000000001';
  v_settings jsonb := api.get_public_page_settings(v_property);
  v_new_property jsonb;
begin
  v_new_property := api.create_property_idempotent('Created through API','Bakı','apartment','property-create-public-bootstrap');
  if api.get_public_page_settings((v_new_property->>'id')::uuid)->>'enabled' is distinct from 'false' then
    raise exception 'property-create RPC skipped the disabled public page';
  end if;
  if v_settings is null or v_settings->>'slug' !~ '^[a-f0-9]{48}$'
     or v_settings-'slug' <> '{"enabled":false,"show_dates":false,"show_price":false,"show_map":false,"show_exact_address":false,"version":1}' then
    raise exception 'new property was not bootstrapped with all flags off: %',v_settings;
  end if;
  perform set_config('eve_test.old_slug',v_settings->>'slug',true);
  begin
    perform api.update_public_page_settings(v_property,'{"expected_version":1,"enabled":true}','owner-enable-too-early');
    raise exception 'page enabled without content';
  exception when sqlstate '22023' then
    if sqlerrm<>'public_content_required' then raise; end if;
  end;
  begin
    perform api.get_public_page_settings('02420300-0000-4000-8000-000000000002');
    raise exception 'other tenant settings visible';
  exception when no_data_found then null; end;
end $$;

set local request.jwt.claim.sub='02420000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"02420000-0000-4000-8000-000000000002","session_id":"02420100-0000-4000-8000-000000000002"}';
do $$
declare
  v_property constant uuid := '02420300-0000-4000-8000-000000000001';
  v_content constant jsonb := '{"expected_version":1,"locale":"az","title":"Sahil evi",
    "description":"Dəniz mənzərəsi. guest@example.invalid +994 50 123 45 67",
    "rules":["Check-in qaydası"],"amenities":["Wi-Fi"],
    "approximate_lat":40.4131,"approximate_lng":49.8771,
    "media_ids":["02420400-0000-4000-8000-000000000001"]}';
  v_saved jsonb;
  v_bad_photo text;
begin
  begin
    perform api.get_public_page_settings(v_property);
    raise exception 'daily manager read owner settings';
  exception when no_data_found then null; end;
  begin
    perform api.update_public_page_settings(v_property,'{"expected_version":1,"enabled":true}','manager-enable-denied');
    raise exception 'daily manager changed publication settings';
  exception when no_data_found then null; end;
  begin
    perform api.rotate_public_page_slug(v_property,1,'manager-rotate-denied');
    raise exception 'daily manager rotated link';
  exception when no_data_found then null; end;
  foreach v_bad_photo in array array[
    '02420400-0000-4000-8000-000000000003','02420400-0000-4000-8000-000000000004'
  ] loop
    begin
      perform api.update_public_page_content(v_property,jsonb_set(v_content,'{media_ids}',to_jsonb(array[v_bad_photo])),
        'invalid-photo-selection');
      raise exception 'unprocessed or cross-tenant photo accepted';
    exception when sqlstate '22023' then
      if sqlerrm<>'invalid_public_photo_selection' then raise; end if;
    end;
  end loop;
  v_saved := api.update_public_page_content(v_property,v_content,'manager-save-content');
  if v_saved->>'title' is distinct from 'Sahil evi'
     or v_saved->>'description' is distinct from 'Dəniz mənzərəsi. […] […]'
     or v_saved->'media' is distinct from '[{"id":"02420400-0000-4000-8000-000000000001"}]'::jsonb
     or v_saved ?| array['map','nightly_minor','owner_account_id','private_address'] then
    raise exception 'content write response mismatch: %',v_saved;
  end if;
  if api.get_public_page_content_context(v_property)->>'version' is distinct from '2'
     or api.update_public_page_content(v_property,v_content,'manager-save-content') is distinct from v_saved then
    raise exception 'content version or exact retry mismatch';
  end if;
  begin
    perform api.update_public_page_content(v_property,v_content||'{"title":"changed"}','manager-save-content');
    raise exception 'same key accepted different payload';
  exception when unique_violation then
    if sqlerrm<>'idempotency_key_payload_conflict' then raise; end if;
  end;
  begin
    perform api.update_public_page_content(v_property,v_content,'manager-stale-content');
    raise exception 'stale content save accepted';
  exception when serialization_failure then null; end;
end $$;

set local role service_role;
do $$
begin
  if api.get_published_property_for_server(current_setting('eve_test.old_slug')) is not null
     or api.get_published_property_photo_for_server(current_setting('eve_test.old_slug'),
       '02420400-0000-4000-8000-000000000001') is not null then
    raise exception 'saving a draft exposed the page or its photo';
  end if;
end $$;

set local role authenticated;
set local request.jwt.claim.sub='02420000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"02420000-0000-4000-8000-000000000001","session_id":"02420100-0000-4000-8000-000000000001"}';
do $$
declare
  v_property constant uuid := '02420300-0000-4000-8000-000000000001';
  v_patch constant jsonb := '{"expected_version":2,"enabled":true,"show_dates":true,"show_price":true,"show_map":true,
    "show_exact_address":true,"exact_address_label":"Owner-approved address 12"}';
  v_settings jsonb;
begin
  begin
    perform api.update_public_page_settings(v_property,v_patch-'exact_address_label','owner-label-required');
    raise exception 'exact address enabled without explicit owner label';
  exception when sqlstate '22023' then
    if sqlerrm<>'public_exact_address_requires_label_and_point' then raise; end if;
  end;
  v_settings := api.update_public_page_settings(v_property,v_patch,'owner-enable-content');
  if v_settings->>'version' is distinct from '3'
     or v_settings->>'enabled' is distinct from 'true'
     or api.update_public_page_settings(v_property,v_patch,'owner-enable-content') is distinct from v_settings then
    raise exception 'owner publish settings or exact retry mismatch: %',v_settings;
  end if;
end $$;

reset role;
update app_private.properties set name='Changed private name',private_address='Changed private address',
  area='Changed area',nightly_rate_minor=30000
where id='02420300-0000-4000-8000-000000000001';

set local role service_role;
do $$
declare
  v_slug text := current_setting('eve_test.old_slug');
  v_data jsonb := api.get_published_property_for_server(v_slug,'en');
  v_photo jsonb := api.get_published_property_photo_for_server(v_slug,'02420400-0000-4000-8000-000000000001');
begin
  if v_data->>'locale' is distinct from 'az' or v_data->>'title' is distinct from 'Sahil evi'
     or v_data->>'area_label' is distinct from 'Bakı' or v_data->>'nightly_minor' is distinct from '14000'
     or v_data->>'dates_enabled' is distinct from 'true'
     or v_data->'map' is distinct from
       '{"latitude":40.41,"longitude":49.88,"precision":"approximate","address_label":"Owner-approved address 12"}'::jsonb
     or v_data::text ~* 'changed|guest@example|private source'
     or v_data ?| array['private_address','owner_account_id','bucket','object_key','availability'] then
    raise exception 'published projection violates snapshot or allowlist: %',v_data;
  end if;
  if v_photo is distinct from '{"id":"02420400-0000-4000-8000-000000000001","mime":"image/jpeg","size_bytes":400}'::jsonb
     or api.get_published_property_photo_for_server(v_slug,'02420400-0000-4000-8000-000000000002') is not null
     or api.get_published_property_photo_for_server(v_slug,'02420400-0000-4000-8000-000000000004') is not null
     or api.get_published_property_for_server('unknown-slug-0242') is not null then
    raise exception 'missing canonical photo allowlist or neutral unknown result: %',v_photo;
  end if;
end $$;

set local role authenticated;
do $$
declare
  v_property constant uuid := '02420300-0000-4000-8000-000000000001';
  v_settings jsonb;
begin
  v_settings := api.update_public_page_settings(v_property,'{"expected_version":3,"show_map":false}','owner-disable-public-map');
  if v_settings->>'show_exact_address' is distinct from 'false' or v_settings ? 'exact_address_label' then
    raise exception 'turning off the map retained an exact address opt-in: %',v_settings;
  end if;
  v_settings := api.rotate_public_page_slug(v_property,4,'owner-rotate-active');
  if v_settings->>'version' is distinct from '5' or v_settings->>'slug'=current_setting('eve_test.old_slug')
     or api.rotate_public_page_slug(v_property,4,'owner-rotate-active') is distinct from v_settings then
    raise exception 'slug rotation or exact replay failed';
  end if;
  perform set_config('eve_test.current_slug',v_settings->>'slug',true);
end $$;

set local role service_role;
do $$
declare
  v_old_slug text := current_setting('eve_test.old_slug');
  v_current_slug text := current_setting('eve_test.current_slug');
begin
  if api.get_published_property_for_server(v_old_slug) is not null
     or api.get_published_property_photo_for_server(v_old_slug,'02420400-0000-4000-8000-000000000001') is not null
     or api.get_published_property_for_server(v_current_slug)->>'title' is distinct from 'Sahil evi'
     or api.get_published_property_for_server(v_current_slug) ? 'map' then
    raise exception 'previous slug or disabled map remained available';
  end if;
end $$;

reset role;
update app_private.subscriptions set current_end=now()-interval '1 minute'
where property_id='02420300-0000-4000-8000-000000000001';

set local role service_role;
do $$
begin
  if api.get_published_property_for_server(current_setting('eve_test.current_slug')) is not null
     or api.get_published_property_photo_for_server(current_setting('eve_test.current_slug'),
       '02420400-0000-4000-8000-000000000001') is not null then
    raise exception 'expired entitlement exposed a page or its photos';
  end if;
end $$;

set local role authenticated;
do $$
declare
  v_property constant uuid := '02420300-0000-4000-8000-000000000001';
  v_settings jsonb;
begin
  begin
    perform api.update_public_page_settings(v_property,
      '{"expected_version":2,"enabled":true,"show_dates":true,"show_price":true,"show_map":true,
        "show_exact_address":true,"exact_address_label":"Owner-approved address 12"}','owner-enable-content');
    raise exception 'expired owner replayed a privileged write';
  exception when insufficient_privilege then
    if sqlerrm<>'active_entitlement_required' then raise; end if;
  end;
  v_settings := api.rotate_public_page_slug(v_property,5,'owner-rotate-expired');
  if v_settings->>'version' is distinct from '6' then
    raise exception 'owner could not rotate after entitlement expiry: %',v_settings;
  end if;
  perform set_config('eve_test.expired_rotation_slug',v_settings->>'slug',true);
end $$;

reset role;
update app_private.subscriptions set current_end=now()+interval '1 day'
where property_id='02420300-0000-4000-8000-000000000001';

set local role authenticated;
do $$
declare v_property constant uuid := '02420300-0000-4000-8000-000000000001';
begin
  perform api.update_public_page_settings(v_property,'{"expected_version":6,"enabled":false}','owner-unpublish-content');
end $$;

set local role service_role;
do $$
begin
  if api.get_published_property_for_server(current_setting('eve_test.expired_rotation_slug')) is not null
     or api.get_published_property_photo_for_server(current_setting('eve_test.expired_rotation_slug'),
       '02420400-0000-4000-8000-000000000001') is not null then
    raise exception 'owner unpublish did not revoke slug and photo';
  end if;
end $$;


-- Only the current selection can be fetched after an already published save.
set local role authenticated;
do $$
declare v_property constant uuid := '02420300-0000-4000-8000-000000000001';
begin
  perform api.update_public_page_settings(v_property,'{"expected_version":7,"enabled":true}','owner-restore-public-link');
end $$;

set local request.jwt.claim.sub='02420000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"02420000-0000-4000-8000-000000000002","session_id":"02420100-0000-4000-8000-000000000002"}';
do $$
declare v_property constant uuid := '02420300-0000-4000-8000-000000000001';
begin
  perform api.update_public_page_content(v_property,
    '{"expected_version":8,"locale":"en","title":"Seaside house","description":"Blue coast",
      "media_ids":["02420400-0000-4000-8000-000000000002"],"approximate_lat":null,"approximate_lng":null}',
    'manager-update-published');
end $$;

set local role service_role;
do $$
declare
  v_slug text := current_setting('eve_test.expired_rotation_slug');
  v_data jsonb := api.get_published_property_for_server(v_slug,'en');
begin
  if v_data->>'title' is distinct from 'Seaside house'
     or v_data->'supported_locales' is distinct from '["az","en"]'::jsonb
     or api.get_published_property_for_server(v_slug)->>'locale' is distinct from 'az'
     or v_data->'media' is distinct from '[{"id":"02420400-0000-4000-8000-000000000002"}]'::jsonb
     or api.get_published_property_photo_for_server(v_slug,'02420400-0000-4000-8000-000000000001') is not null
     or api.get_published_property_photo_for_server(v_slug,'02420400-0000-4000-8000-000000000002') is null then
    raise exception 'published content update or selected photo revocation failed: %',v_data;
  end if;
end $$;

reset role;
do $$
declare v_property constant uuid := '02420300-0000-4000-8000-000000000001';
begin
  if (select count(*) from app_private.media_bindings where property_id=v_property and public_property_gallery)<>1
     or not exists (
       select 1 from app_private.media_bindings where property_id=v_property and public_property_gallery
         and media_asset_id='02420400-0000-4000-8000-000000000002'
     ) then
    raise exception 'gallery bindings did not follow update';
  end if;
end $$;
update app_private.media_assets set state='deleted',deleted_at=now()
where id='02420400-0000-4000-8000-000000000002';

set local role service_role;
do $$
declare v_slug text := current_setting('eve_test.expired_rotation_slug');
begin
  if api.get_published_property_for_server(v_slug)->'media' is distinct from '[]'::jsonb
     or api.get_published_property_photo_for_server(v_slug,'02420400-0000-4000-8000-000000000002') is not null then
    raise exception 'removed asset remained visible in the published gallery';
  end if;
end $$;

reset role;
update app_private.properties set archived_at=now() where id='02420300-0000-4000-8000-000000000001';
set local role service_role;
do $$
begin
  if api.get_published_property_for_server(current_setting('eve_test.expired_rotation_slug')) is not null then
    raise exception 'archived property remained public';
  end if;
end $$;

reset role;
rollback;
