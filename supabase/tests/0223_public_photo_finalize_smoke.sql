-- EVE-022.3: only the derivative finalize protocol can promote a public photo.
do $$ begin
  if has_function_privilege('anon','api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text)','EXECUTE')
     or has_function_privilege('authenticated','api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text)','EXECUTE')
     or not has_function_privilege('service_role','api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text)','EXECUTE') then
    raise exception 'public photo finalize grant boundary changed';
  end if;
end $$;

begin;
insert into auth.users(id) values ('02231000-0000-4000-8000-000000000001');
insert into app_private.owner_accounts(id,owner_user_id)
values ('02231000-0000-4000-8001-000000000001','02231000-0000-4000-8000-000000000001');
insert into app_private.properties(id,owner_account_id,name,area)
values ('02231000-0000-4000-8002-000000000001','02231000-0000-4000-8001-000000000001','Public photo test','Bakı');

insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state,upload_expires_at)
values ('02231000-0000-4000-8003-000000000001','02231000-0000-4000-8001-000000000001',
 '02231000-0000-4000-8002-000000000001','public_property','eve-public-property',
 '02231000-0000-4000-8003-000000000001','image/jpeg',2048,'pending',now()+interval '15 minutes');

set local role service_role;
do $$
declare
  v_actor uuid := '02231000-0000-4000-8000-000000000001';
  v_asset uuid := '02231000-0000-4000-8003-000000000001';
  v_result jsonb;
begin
  begin
    perform api.finalize_media_upload_for_server(v_actor,v_asset,'image/jpeg',1024,null,repeat('a',64),'raw-public-photo-denied');
    raise exception 'legacy finalize promoted the original public photo';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <> 'public_photo_derivative_required' then raise; end if;
  end;

  v_result := api.finalize_public_photo_for_server(v_actor,v_asset,'image/jpeg',1024,repeat('b',64),'public-photo-safe-finalize');
  if v_result->>'status' is distinct from 'validated'
    or v_result->>'size_bytes' is distinct from '1024'
    or api.finalize_public_photo_for_server(v_actor,v_asset,'image/jpeg',1024,repeat('b',64),'public-photo-safe-finalize')
      is distinct from v_result
    or current_setting('app_private.prepared_public_photo',true) is distinct from '' then
    raise exception 'public photo finalize did not acknowledge the derivative or replay safely';
  end if;
end;
$$;
reset role;

do $$ begin
  if not exists (select 1 from app_private.media_assets
    where id='02231000-0000-4000-8003-000000000001' and state='validated'
      and object_key='public-photo/'||id::text and size_bytes=1024 and sha256=repeat('b',64)) then
    raise exception 'public photo row does not reference the verified derivative';
  end if;
end $$;
rollback;
