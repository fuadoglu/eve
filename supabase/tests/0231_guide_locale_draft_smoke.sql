-- EVE-023.1: guide scope, locale draft versions, safe blocks and media binding.
do $$ begin
  if has_table_privilege('authenticated','app_private.guides','SELECT')
     or has_table_privilege('authenticated','app_private.guide_versions','INSERT')
     or has_function_privilege('anon','api.create_guide(jsonb,text)','EXECUTE')
     or has_function_privilege('anon','api.save_guide_locale(uuid,text,jsonb,text)','EXECUTE')
     or has_function_privilege('service_role','api.create_guide(jsonb,text)','EXECUTE')
     or has_function_privilege('service_role','api.save_guide_locale(uuid,text,jsonb,text)','EXECUTE')
     or not has_function_privilege('authenticated','api.create_guide(jsonb,text)','EXECUTE')
     or not has_function_privilege('authenticated','api.save_guide_locale(uuid,text,jsonb,text)','EXECUTE')
     or not has_function_privilege('authenticated','api.list_guide_draft_media(uuid)','EXECUTE') then
    raise exception 'guide draft grant boundary changed';
  end if;
end $$;

begin;
insert into auth.users(id) values
 ('a0231000-0000-4000-8000-000000000001'),
 ('a0231000-0000-4000-8000-000000000002'),
 ('a0231000-0000-4000-8000-000000000003'),
 ('a0231000-0000-4000-8000-000000000004') on conflict(id) do nothing;
insert into auth.sessions(id,user_id,created_at) values
 ('a0231100-0000-4000-8000-000000000001','a0231000-0000-4000-8000-000000000001',clock_timestamp()),
 ('a0231100-0000-4000-8000-000000000002','a0231000-0000-4000-8000-000000000002',clock_timestamp()),
 ('a0231100-0000-4000-8000-000000000003','a0231000-0000-4000-8000-000000000003',clock_timestamp()),
 ('a0231100-0000-4000-8000-000000000004','a0231000-0000-4000-8000-000000000004',clock_timestamp()) on conflict(id) do nothing;
insert into app_private.owner_accounts(id,owner_user_id) values
 ('a0231200-0000-4000-8000-000000000001','a0231000-0000-4000-8000-000000000001'),
 ('a0231200-0000-4000-8000-000000000002','a0231000-0000-4000-8000-000000000004');
insert into app_private.properties(id,owner_account_id,name,area) values
 ('a0231300-0000-4000-8000-000000000001','a0231200-0000-4000-8000-000000000001','Guide A','Bakı'),
 ('a0231300-0000-4000-8000-000000000002','a0231200-0000-4000-8000-000000000002','Guide B','Gəncə');
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end) values
 ('a0231200-0000-4000-8000-000000000001','a0231300-0000-4000-8000-000000000001','trialing',now()+interval '7 days'),
 ('a0231200-0000-4000-8000-000000000002','a0231300-0000-4000-8000-000000000002','active',now()+interval '1 month');
insert into app_private.property_memberships(owner_account_id,property_id,user_id,permission,granted_by) values
 ('a0231200-0000-4000-8000-000000000001','a0231300-0000-4000-8000-000000000001','a0231000-0000-4000-8000-000000000002','daily','a0231000-0000-4000-8000-000000000001'),
 ('a0231200-0000-4000-8000-000000000001','a0231300-0000-4000-8000-000000000001','a0231000-0000-4000-8000-000000000003','full','a0231000-0000-4000-8000-000000000001');
insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state) values
 ('a0231400-0000-4000-8000-000000000001','a0231200-0000-4000-8000-000000000001','a0231300-0000-4000-8000-000000000001','public_guide','eve-public-guide','public-photo/a0231400-0000-4000-8000-000000000001','image/jpeg',1000,'validated'),
 ('a0231400-0000-4000-8000-000000000002','a0231200-0000-4000-8000-000000000001','a0231300-0000-4000-8000-000000000001','public_guide','eve-public-guide','video/a0231400-0000-4000-8000-000000000002','video/mp4',1000,'validated'),
 ('a0231400-0000-4000-8000-000000000003','a0231200-0000-4000-8000-000000000001','a0231300-0000-4000-8000-000000000001','private_guest','eve-private-guest','guest/a0231400-0000-4000-8000-000000000003','image/png',1000,'validated'),
 ('a0231400-0000-4000-8000-000000000004','a0231200-0000-4000-8000-000000000002','a0231300-0000-4000-8000-000000000002','public_guide','eve-public-guide','public-photo/a0231400-0000-4000-8000-000000000004','image/jpeg',1000,'validated'),
 ('a0231400-0000-4000-8000-000000000005','a0231200-0000-4000-8000-000000000001','a0231300-0000-4000-8000-000000000001','private_guest','eve-private-guest','guest/a0231400-0000-4000-8000-000000000005','video/mp4',1000,'validated');

set local role authenticated;
set local request.jwt.claim.role='authenticated';
set local request.jwt.claim.sub='a0231000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"a0231000-0000-4000-8000-000000000001","session_id":"a0231100-0000-4000-8000-000000000001","iat":1800000000}';
do $$
declare g jsonb; replay jsonb; locale jsonb; draft jsonb; page jsonb; media jsonb;
begin
  g:=api.create_guide(jsonb_build_object('property_id','a0231300-0000-4000-8000-000000000001',
    'title','Wi-Fi giriş','classification','general_public','default_locale','az'),'guide-create-key-00001');
  replay:=api.create_guide(jsonb_build_object('property_id','a0231300-0000-4000-8000-000000000001',
    'title','Wi-Fi giriş','classification','general_public','default_locale','az'),'guide-create-key-00001');
  if g is distinct from replay or g->>'title'<>'Wi-Fi giriş' or g->>'default_locale'<>'az'
     or g->'locales'<>'["az"]'::jsonb then raise exception 'guide create/replay mismatch'; end if;
  begin
    perform api.create_guide(jsonb_build_object('property_id','a0231300-0000-4000-8000-000000000001',
      'title','Başqa','classification','general_public','default_locale','az'),'guide-create-key-00001');
    raise exception 'create idempotency key accepted changed payload';
  exception when unique_violation then null; end;
  page:=api.list_guides('a0231300-0000-4000-8000-000000000001',null,30);
  if jsonb_array_length(page->'items')<>1 or page->>'next_cursor' is not null then raise exception 'guide list shape mismatch'; end if;
  locale:=api.get_guide_locale((g->>'id')::uuid,'az');
  if locale->>'version'<>'1' or locale->'blocks'<>'[]'::jsonb then raise exception 'initial empty locale draft mismatch'; end if;
  media:=api.list_guide_draft_media((g->>'id')::uuid);
  if jsonb_array_length(media->'items')<>2 or media->>'next_cursor' is not null then raise exception 'public guide media options leak or omit'; end if;
  draft:=api.save_guide_locale((g->>'id')::uuid,'az',jsonb_build_object('expected_version',1,'title','Wi-Fi giriş',
    'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000001','kind','text','text','Şəbəkə adı'),
      jsonb_build_object('id','a0231500-0000-4000-8000-000000000002','kind','image','media_id','a0231400-0000-4000-8000-000000000001','alt','Router'))),'guide-save-key-00001');
  if draft->>'version'<>'2' or draft->>'published_at' is not null then raise exception 'draft write mismatch'; end if;
  perform set_config('eve.test.guide_id',g->>'id',true);
  replay:=api.save_guide_locale((g->>'id')::uuid,'az',jsonb_build_object('expected_version',1,'title','Wi-Fi giriş',
    'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000001','kind','text','text','Şəbəkə adı'),
      jsonb_build_object('id','a0231500-0000-4000-8000-000000000002','kind','image','media_id','a0231400-0000-4000-8000-000000000001','alt','Router'))),'guide-save-key-00001');
  if replay is distinct from draft then raise exception 'exact save retry was not idempotent'; end if;
  locale:=api.get_guide_locale((g->>'id')::uuid,'az');
  if locale->>'version'<>'2' or locale->>'title'<>'Wi-Fi giriş' then raise exception 'guide editor did not read current draft'; end if;
  begin
    perform api.save_guide_locale((g->>'id')::uuid,'az',jsonb_build_object('expected_version',0,'title','Wi-Fi','blocks',
      jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000003','kind','text','text','x'))),'guide-save-key-00002');
    raise exception 'expected_version zero overwritten an existing locale';
  exception when serialization_failure then null; end;
  locale:=api.save_guide_locale((g->>'id')::uuid,'ru',jsonb_build_object('expected_version',0,'title','Wi-Fi',
    'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000004','kind','text','text','Qonaq üçün məlumat'))),'guide-save-key-00003');
  if locale->>'version'<>'1' or locale->>'locale'<>'ru' then raise exception 'new non-default locale did not start at version one'; end if;
  replay:=api.create_guide(jsonb_build_object('property_id','a0231300-0000-4000-8000-000000000001',
    'title','Wi-Fi giriş','classification','general_public','default_locale','az'),'guide-create-key-00001');
  if replay is distinct from g then raise exception 'create response changed after later guide edits'; end if;
  begin
    perform api.save_guide_locale((g->>'id')::uuid,'az',jsonb_build_object('expected_version',2,'title','Wi-Fi',
      'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000005','kind','video',
        'allowed_external_url','https://www.youtube.com/watch?v=Abcdef1234&x=1'))),'guide-save-key-00004');
    raise exception 'unallowlisted video URL accepted';
  exception when invalid_parameter_value then null; end;
  media:=api.create_guide(jsonb_build_object('property_id','a0231300-0000-4000-8000-000000000001',
    'title','Qapı kodu','classification','guest_private','default_locale','az'),'guide-private-key-00001');
  page:=api.list_guide_draft_media((media->>'id')::uuid);
  if jsonb_array_length(page->'items')<>2 then raise exception 'guest-private media options used public classification'; end if;
  locale:=api.save_guide_locale((media->>'id')::uuid,'az',jsonb_build_object('expected_version',1,'title','Qapı kodu',
    'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000011','kind','image',
      'media_id','a0231400-0000-4000-8000-000000000003','alt','Qapı paneli'))),'guide-save-key-00005');
  if locale->>'version'<>'2' then raise exception 'private guest guide media was not accepted'; end if;
  begin
    perform api.save_guide_locale((g->>'id')::uuid,'az',jsonb_build_object('expected_version',2,'title','Wi-Fi',
      'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000006','kind','image',
        'media_id','a0231400-0000-4000-8000-000000000004','alt','Other tenant'))),'guide-save-key-00006');
    raise exception 'cross-property media reference accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform api.save_guide_locale((g->>'id')::uuid,'az','{"expected_version":2,"title":123,"blocks":[{"id":"a0231500-0000-4000-8000-000000000009","kind":"text","text":"x"}]}'::jsonb,'guide-save-key-00007');
    raise exception 'numeric JSON title was coerced into text';
  exception when invalid_parameter_value then null; end;
  begin
    perform api.save_guide_locale((g->>'id')::uuid,'az','{"expected_version":2,"title":"Wi-Fi","blocks":[{"id":"a0231500-0000-4000-8000-000000000010","kind":"image","media_id":123,"alt":"x"}]}'::jsonb,'guide-save-key-00008');
    raise exception 'numeric media id was coerced into UUID';
  exception when invalid_parameter_value then null; end;
  begin
    perform api.save_guide_locale((g->>'id')::uuid,null,null,'guide-save-key-00009');
    raise exception 'null locale/input bypassed validation';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
do $$
declare gid uuid:=current_setting('eve.test.guide_id')::uuid;
begin
  if (select count(*) from app_private.media_bindings b where b.guide_version_id=(select id from app_private.guide_versions where guide_id=gid and locale='az'))<>1 then
    raise exception 'draft image media binding missing'; end if;
  update app_private.guide_versions set published_at=clock_timestamp(),published_by='a0231000-0000-4000-8000-000000000001'
    where guide_id=gid and locale='az';
  begin
    update app_private.guide_versions set title='Mutated published title' where guide_id=gid and locale='az';
    raise exception 'published guide version mutated';
  exception when sqlstate '55000' then null; end;
end $$;
set local role authenticated;
do $$ declare draft jsonb; replay jsonb; gid uuid:=current_setting('eve.test.guide_id')::uuid; begin
  draft:=api.save_guide_locale(gid,'az',jsonb_build_object('expected_version',2,'title','Wi-Fi yenilənib',
    'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000007','kind','text','text','Yeni qayda'))),'guide-save-key-00010');
  if draft->>'version'<>'3' or draft->>'published_at' is not null then raise exception 'published locale was not preserved when opening draft'; end if;
  replay:=api.save_guide_locale(gid,'az',jsonb_build_object('expected_version',1,'title','Wi-Fi giriş',
    'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000001','kind','text','text','Şəbəkə adı'),
      jsonb_build_object('id','a0231500-0000-4000-8000-000000000002','kind','image','media_id','a0231400-0000-4000-8000-000000000001','alt','Router'))),'guide-save-key-00001');
  if replay is distinct from jsonb_build_object('guide_id',gid,'locale','az','title','Wi-Fi giriş','blocks',
      jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000001','kind','text','text','Şəbəkə adı'),
        jsonb_build_object('id','a0231500-0000-4000-8000-000000000002','kind','image','media_id','a0231400-0000-4000-8000-000000000001','alt','Router')),
      'version',2,'published_at',null) then raise exception 'saved exact response changed after later draft edit'; end if;
end $$;

-- Daily manager may edit content only while assigned and entitled.
set local request.jwt.claim.sub='a0231000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"a0231000-0000-4000-8000-000000000002","session_id":"a0231100-0000-4000-8000-000000000002","iat":1800000000}';
do $$ declare g jsonb; result jsonb; begin
  g:=api.list_guides('a0231300-0000-4000-8000-000000000001',null,30)->'items'->0;
  result:=api.save_guide_locale((g->>'id')::uuid,'en',jsonb_build_object('expected_version',0,'title','Welcome',
    'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000008','kind','warning','text','Keep the door closed'))),'guide-save-key-00011');
  if result->>'locale'<>'en' then raise exception 'daily manager guide draft denied'; end if;
end $$;
set local request.jwt.claim.sub='a0231000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"a0231000-0000-4000-8000-000000000003","session_id":"a0231100-0000-4000-8000-000000000003","iat":1800000000}';
do $$ declare g jsonb; result jsonb; begin
  g:=api.list_guides('a0231300-0000-4000-8000-000000000001',null,30)->'items'->0;
  result:=api.save_guide_locale((g->>'id')::uuid,'en',jsonb_build_object('expected_version',1,'title','Welcome',
    'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000012','kind','text','text','Entry information'))),'guide-save-key-00012');
  if result->>'version'<>'2' then raise exception 'full manager guide draft denied'; end if;
end $$;

-- A manager from another property cannot enumerate or mutate this guide.
set local request.jwt.claim.sub='a0231000-0000-4000-8000-000000000003';
do $$ begin
  begin
    perform api.list_guides('a0231300-0000-4000-8000-000000000002',null,30);
    raise exception 'unassigned manager read other property guides';
  exception when no_data_found then null; end;
end $$;

-- Expired entitlement leaves reads available and blocks writes.
reset role;
update app_private.subscriptions set state='expired',current_end=now()-interval '1 day'
where property_id='a0231300-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claim.role='authenticated';
set local request.jwt.claim.sub='a0231000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"a0231000-0000-4000-8000-000000000002","session_id":"a0231100-0000-4000-8000-000000000002","iat":1800000000}';
do $$ begin
  if jsonb_array_length((api.list_guides('a0231300-0000-4000-8000-000000000001',null,30)->'items'))<>2 then
    raise exception 'read-only guide list denied after entitlement expiry'; end if;
  if api.get_guide_locale(current_setting('eve.test.guide_id')::uuid,'az')->>'version'<>'3' then
    raise exception 'read-only locale GET denied after entitlement expiry'; end if;
  begin
    perform api.save_guide_locale(current_setting('eve.test.guide_id')::uuid,'az',
      jsonb_build_object('expected_version',3,'title','x','blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000013','kind','text','text','x'))),'guide-expired-save-0001');
    raise exception 'expired entitlement accepted guide write';
  exception when insufficient_privilege then null; end;
end $$;
-- Revocation hides the guide and invalidates replay of a previously authorized save.
reset role;
update app_private.subscriptions set state='trialing',current_end=now()+interval '7 days'
where property_id='a0231300-0000-4000-8000-000000000001';
update app_private.property_memberships set revoked_at=clock_timestamp()
where property_id='a0231300-0000-4000-8000-000000000001'
  and user_id='a0231000-0000-4000-8000-000000000002';
set local role authenticated;
do $$ begin
  begin
    perform api.save_guide_locale(current_setting('eve.test.guide_id')::uuid,'en',
      jsonb_build_object('expected_version',0,'title','Welcome',
        'blocks',jsonb_build_array(jsonb_build_object('id','a0231500-0000-4000-8000-000000000008',
          'kind','warning','text','Keep the door closed'))),'guide-save-key-00011');
    raise exception 'revoked manager received the cached guide save';
  exception when no_data_found then null; end;
end $$;
rollback;
