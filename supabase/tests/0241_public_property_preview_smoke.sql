-- EVE-024.1: authenticated private property preview and server-only photo lookup.
do $$ begin
  if has_function_privilege('anon','api.get_public_property_preview(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','api.get_public_property_preview(uuid)','EXECUTE')
     or has_function_privilege('service_role','api.get_public_property_preview(uuid)','EXECUTE')
     or has_function_privilege('anon','api.get_public_preview_photo_for_server(uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','api.get_public_preview_photo_for_server(uuid,uuid)','EXECUTE')
     or not has_function_privilege('service_role','api.get_public_preview_photo_for_server(uuid,uuid)','EXECUTE')
     or not has_schema_privilege('service_role','api','USAGE')
     or has_table_privilege('anon','app_private.public_pages','SELECT')
     or has_table_privilege('authenticated','app_private.public_pages','SELECT') then
    raise exception 'public preview function or base-table ACL changed';
  end if;
end $$;

begin;
insert into auth.users(id) values
 ('02410000-0000-4000-8000-000000000001'), -- owner A
 ('02410000-0000-4000-8000-000000000002'), -- daily manager
 ('02410000-0000-4000-8000-000000000003'), -- full manager
 ('02410000-0000-4000-8000-000000000004'), -- unrelated owner
 ('02410000-0000-4000-8000-000000000005')  -- no active auth session
on conflict(id) do nothing;
insert into auth.sessions(id,user_id,created_at) values
 ('02410100-0000-4000-8000-000000000001','02410000-0000-4000-8000-000000000001',now()-interval '1 hour'),
 ('02410100-0000-4000-8000-000000000002','02410000-0000-4000-8000-000000000002',now()-interval '1 hour'),
 ('02410100-0000-4000-8000-000000000003','02410000-0000-4000-8000-000000000003',now()-interval '1 hour'),
 ('02410100-0000-4000-8000-000000000004','02410000-0000-4000-8000-000000000004',now()-interval '1 hour')
on conflict(id) do nothing;
insert into app_private.owner_accounts(id,owner_user_id) values
 ('02410200-0000-4000-8000-000000000001','02410000-0000-4000-8000-000000000001'),
 ('02410200-0000-4000-8000-000000000002','02410000-0000-4000-8000-000000000004');
insert into app_private.properties(id,owner_account_id,name,area,private_address,room_count,bed_count,
  max_guests,default_check_in,default_check_out,nightly_rate_minor) values
 ('02410300-0000-4000-8000-000000000001','02410200-0000-4000-8000-000000000001','Sea House','Bakı','PRIVATE STREET 9',2,3,5,'15:30','11:30',12500),
 ('02410300-0000-4000-8000-000000000002','02410200-0000-4000-8000-000000000001','Expired Home','Şəki','PRIVATE ROAD 4',1,1,2,'14:00','12:00',5000),
 ('02410300-0000-4000-8000-000000000003','02410200-0000-4000-8000-000000000001','No Page Home','Quba','PRIVATE LANE 3',1,2,3,'14:00','12:00',7000),
 ('02410300-0000-4000-8000-000000000004','02410200-0000-4000-8000-000000000002','Other Tenant Home','Bakı','PRIVATE AVENUE 6',1,1,2,'14:00','12:00',6000),
 ('02410300-0000-4000-8000-000000000005','02410200-0000-4000-8000-000000000001','Archived Home','Lənkəran','PRIVATE STREET 1',1,1,2,'14:00','12:00',6000);
update app_private.properties set archived_at=now()
where id='02410300-0000-4000-8000-000000000005';
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end) values
 ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001','active',now()+interval '30 days'),
 ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000002','expired',now()-interval '1 day'),
 ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000003','trialing',now()+interval '7 days'),
 ('02410200-0000-4000-8000-000000000002','02410300-0000-4000-8000-000000000004','active',now()+interval '30 days'),
 ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000005','active',now()+interval '30 days');
insert into app_private.property_memberships(owner_account_id,property_id,user_id,permission,granted_by) values
 ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001','02410000-0000-4000-8000-000000000002','daily','02410000-0000-4000-8000-000000000001'),
 ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000002','02410000-0000-4000-8000-000000000002','daily','02410000-0000-4000-8000-000000000001'),
 ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000003','02410000-0000-4000-8000-000000000002','daily','02410000-0000-4000-8000-000000000001'),
 ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001','02410000-0000-4000-8000-000000000003','full','02410000-0000-4000-8000-000000000001'),
 ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000005','02410000-0000-4000-8000-000000000002','daily','02410000-0000-4000-8000-000000000001');
insert into app_private.public_pages(owner_account_id,property_id,slug,enabled,show_dates,show_price,show_map,published_snapshot)
values ('02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001',
  'sea-house-public-0241',false,false,true,false,'{}'::jsonb);

insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state,created_at,updated_at)
values
 ('02410400-0000-4000-8000-000000000001','02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001','public_property','eve-public-property','public-photo/02410400-0000-4000-8000-000000000001','image/jpeg',400, 'validated',now()-interval '1 hour',now()),
 ('02410400-0000-4000-8000-000000000002','02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001','public_property','eve-public-property','public-photo/02410400-0000-4000-8000-000000000002','image/webp',300, 'validated',now()-interval '2 hours',now()),
 ('02410400-0000-4000-8000-000000000003','02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001','private_task','eve-private-task','02410400-0000-4000-8000-000000000003','image/jpeg',200, 'validated',now()-interval '3 hours',now()),
 ('02410400-0000-4000-8000-000000000004','02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001','public_property','eve-public-property','02410400-0000-4000-8000-000000000004','image/png',100, 'pending',now()-interval '4 hours',now()),
 ('02410400-0000-4000-8000-000000000005','02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001','public_property','eve-public-property','public-photo/02410400-0000-4000-8000-000000000005','image/png',100, 'deleted',now()-interval '5 hours',now()),
 ('02410400-0000-4000-8000-000000000006','02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000001','public_property','eve-public-property','wrong/02410400-0000-4000-8000-000000000006','image/jpeg',100, 'validated',now()-interval '6 hours',now()),
 ('02410400-0000-4000-8000-000000000007','02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000003','public_property','eve-public-property','public-photo/02410400-0000-4000-8000-000000000007','image/jpeg',500, 'validated',now()-interval '1 hour',now()),
 ('02410400-0000-4000-8000-000000000008','02410200-0000-4000-8000-000000000002','02410300-0000-4000-8000-000000000004','public_property','eve-public-property','public-photo/02410400-0000-4000-8000-000000000008','image/jpeg',500, 'validated',now()-interval '1 hour',now()),
 ('02410400-0000-4000-8000-000000000009','02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000002','public_property','eve-public-property','public-photo/02410400-0000-4000-8000-000000000009','image/jpeg',250, 'validated',now()-interval '1 hour',now()),
 ('02410400-0000-4000-8000-000000000010','02410200-0000-4000-8000-000000000001','02410300-0000-4000-8000-000000000005','public_property','eve-public-property','public-photo/02410400-0000-4000-8000-000000000010','image/jpeg',250, 'validated',now()-interval '1 hour',now());

-- Owner, daily manager and full manager can preview the assigned property.
set local role authenticated;
set local request.jwt.claim.sub='02410000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"02410000-0000-4000-8000-000000000001","session_id":"02410100-0000-4000-8000-000000000001"}';
do $$ declare v jsonb; begin
  v:=api.get_public_property_preview('02410300-0000-4000-8000-000000000001');
  if v->>'public_id'<>'sea-house-public-0241' or v->>'title'<>'Sea House' or v->>'area_label'<>'Bakı'
     or (v->>'room_count')::integer<>2 or (v->>'bed_count')::integer<>3
     or (v->>'max_guests')::integer<>5 or v->>'default_check_in'<>'15:30'
     or v->>'default_check_out'<>'11:30' or (v->>'nightly_minor')::bigint<>12500
     or v->>'price_enabled'<>'true' or v->>'dates_enabled'<>'false' or v->>'show_map'<>'false'
     or jsonb_array_length(v->'media')<>2
     or v#>>'{media,0,id}'<>'02410400-0000-4000-8000-000000000001'
     or v#>>'{media,1,id}'<>'02410400-0000-4000-8000-000000000002' then
    raise exception 'owner private preview DTO/flags/latest media selection mismatch: %',v;
  end if;
  if v ?| array['private_address','owner_account_id','owner_user_id','bucket','object_key','phone','email'] then
    raise exception 'private data or storage location leaked into preview';
  end if;
  begin
    perform api.get_public_property_preview('02410300-0000-4000-8000-000000000002');
    raise exception 'visible expired property entitlement was accepted';
  exception when sqlstate '42501' then null; end;
  begin
    perform api.get_public_property_preview('02410300-0000-4000-8000-000000000004');
    raise exception 'cross-tenant property was visible';
  exception when sqlstate 'P0002' then null; end;
  begin
    perform api.get_public_property_preview('02410300-0000-4000-8000-000000000005');
    raise exception 'archived property remained previewable';
  exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

set local role authenticated;
set local request.jwt.claim.sub='02410000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"02410000-0000-4000-8000-000000000002","session_id":"02410100-0000-4000-8000-000000000002"}';
do $$ declare v jsonb; begin
  v:=api.get_public_property_preview('02410300-0000-4000-8000-000000000003');
  if v->>'public_id'<>'preview-only-page' or v->>'dates_enabled'<>'false'
     or v->>'price_enabled'<>'false' or v->>'show_map'<>'false'
     or v->>'nightly_minor' is not null or jsonb_array_length(v->'media')<>1
     or v#>>'{media,0,id}'<>'02410400-0000-4000-8000-000000000007' then
    raise exception 'daily manager default-off/no-page preview mismatch: %',v;
  end if;
end $$;
reset role;

set local role authenticated;
set local request.jwt.claim.sub='02410000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"02410000-0000-4000-8000-000000000003","session_id":"02410100-0000-4000-8000-000000000003"}';
do $$ begin
  if api.get_public_property_preview('02410300-0000-4000-8000-000000000001')->>'title'<>'Sea House' then
    raise exception 'full manager could not preview assigned property'; end if;
end $$;
reset role;

-- An authenticated-looking actor without a live auth.sessions row fails closed.
set local role authenticated;
set local request.jwt.claim.sub='02410000-0000-4000-8000-000000000005';
set local request.jwt.claims='{"sub":"02410000-0000-4000-8000-000000000005","session_id":"02410100-0000-4000-8000-000000000005"}';
do $$ begin
  begin
    perform api.get_public_property_preview('02410300-0000-4000-8000-000000000001');
    raise exception 'inactive session read property preview';
  exception when sqlstate '28000' then null; end;
end $$;
reset role;

-- Server-only source lookup derives property scope from the asset; it receives
-- an actor and media ID, never a caller-supplied property, bucket or object key.
set local role service_role;
set local request.jwt.claim.sub='';
do $$ declare v jsonb; begin
  v:=api.get_public_preview_photo_for_server('02410000-0000-4000-8000-000000000002',
    '02410400-0000-4000-8000-000000000001');
  if v->>'id'<>'02410400-0000-4000-8000-000000000001' or v->>'mime'<>'image/jpeg'
     or (v->>'size_bytes')::integer<>400 or v ? 'bucket' or v ? 'object_key'
     or v ? 'property_id' then raise exception 'photo source leaked storage path or wrong DTO: %',v; end if;

  -- The same actor may open a photo from another currently assigned active
  -- property through this private source route.
  v:=api.get_public_preview_photo_for_server('02410000-0000-4000-8000-000000000002',
    '02410400-0000-4000-8000-000000000007');
  if v->>'id'<>'02410400-0000-4000-8000-000000000007' then
    raise exception 'same-actor assigned-property photo source denied'; end if;

  begin
    perform api.get_public_preview_photo_for_server('02410000-0000-4000-8000-000000000002',
      '02410400-0000-4000-8000-000000000003');
    raise exception 'private-classification media passed photo source';
  exception when sqlstate 'P0002' then null; end;
  begin
    perform api.get_public_preview_photo_for_server('02410000-0000-4000-8000-000000000002',
      '02410400-0000-4000-8000-000000000004');
    raise exception 'unvalidated media passed photo source';
  exception when sqlstate 'P0002' then null; end;
  begin
    perform api.get_public_preview_photo_for_server('02410000-0000-4000-8000-000000000002',
      '02410400-0000-4000-8000-000000000008');
    raise exception 'foreign-property media passed photo source';
  exception when sqlstate 'P0002' then null; end;
  begin
    perform api.get_public_preview_photo_for_server('02410000-0000-4000-8000-000000000002',
      '02410400-0000-4000-8000-000000000006');
    raise exception 'noncanonical media path passed photo source';
  exception when sqlstate 'P0002' then null; end;
  begin
    perform api.get_public_preview_photo_for_server('02410000-0000-4000-8000-000000000002',
      '02410400-0000-4000-8000-000000000009');
    raise exception 'expired entitlement passed photo source';
  exception when sqlstate '42501' then null; end;
  begin
    perform api.get_public_preview_photo_for_server('02410000-0000-4000-8000-000000000002',
      '02410400-0000-4000-8000-000000000010');
    raise exception 'archived property media passed photo source';
  exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

-- Reads must not create a public page, publish content, or change media/property versions.
do $$ begin
  if (select count(*) from app_private.public_pages where property_id='02410300-0000-4000-8000-000000000003')<>0
     or (select version from app_private.properties where id='02410300-0000-4000-8000-000000000001')<>1
     or (select version from app_private.public_pages where property_id='02410300-0000-4000-8000-000000000001')<>1
     or exists (select 1 from app_private.media_assets
       where id between '02410400-0000-4000-8000-000000000001' and '02410400-0000-4000-8000-000000000010'
         and version<>1) then
    raise exception 'public preview GET mutated business or media rows';
  end if;
end $$;
rollback;
