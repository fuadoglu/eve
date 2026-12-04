-- EVE-023.2: publication, public/private projections, entitlement expiry and
-- current guide media authorization. Runs inside a rollback-only transaction.
do $$ begin
  if has_table_privilege('anon','app_private.guide_public_indexes','SELECT')
     or has_table_privilege('authenticated','app_private.guide_public_indexes','SELECT')
     or has_function_privilege('anon','api.publish_guide_locale(uuid,jsonb,text)','EXECUTE')
     or has_function_privilege('service_role','api.publish_guide_locale(uuid,jsonb,text)','EXECUTE')
     or not has_function_privilege('authenticated','api.publish_guide_locale(uuid,jsonb,text)','EXECUTE')
     or has_function_privilege('anon','api.read_public_guide(text,text)','EXECUTE')
     or has_function_privilege('authenticated','api.read_public_guide(text,text)','EXECUTE')
     or not has_function_privilege('service_role','api.read_public_guide(text,text)','EXECUTE')
     or has_function_privilege('anon','api.read_public_guide_index(text,text)','EXECUTE')
     or has_function_privilege('authenticated','api.read_public_guide_index(text,text)','EXECUTE')
     or not has_function_privilege('service_role','api.read_public_guide_index(text,text)','EXECUTE')
     or has_function_privilege('anon','api.get_public_guide_media_for_server(text,text,uuid)','EXECUTE')
     or has_function_privilege('authenticated','api.get_public_guide_media_for_server(text,text,uuid)','EXECUTE')
     or not has_function_privilege('service_role','api.get_public_guide_media_for_server(text,text,uuid)','EXECUTE')
     or has_function_privilege('anon','api.read_guest_guide_for_server(text,text)','EXECUTE')
     or has_function_privilege('authenticated','api.read_guest_guide_for_server(text,text)','EXECUTE')
     or not has_function_privilege('service_role','api.read_guest_guide_for_server(text,text)','EXECUTE') then
    raise exception 'guide publication role boundary changed';
  end if;
end $$;

begin;
insert into auth.users(id,email) values
 ('a0232000-0000-4000-8000-000000000001','owner@example.test'),
 ('a0232000-0000-4000-8000-000000000002','daily@example.test') on conflict(id) do nothing;
insert into auth.sessions(id,user_id,created_at) values
 ('a0232100-0000-4000-8000-000000000001','a0232000-0000-4000-8000-000000000001',clock_timestamp()) on conflict(id) do nothing;
insert into app_private.owner_accounts(id,owner_user_id) values
 ('a0232200-0000-4000-8000-000000000001','a0232000-0000-4000-8000-000000000001');
insert into app_private.properties(id,owner_account_id,name,area) values
 ('a0232300-0000-4000-8000-000000000001','a0232200-0000-4000-8000-000000000001','Private Internal Property Name','Bakı');
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end) values
 ('a0232200-0000-4000-8000-000000000001','a0232300-0000-4000-8000-000000000001','active',statement_timestamp()+interval '7 days');
insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state) values
 ('a0232400-0000-4000-8000-000000000001','a0232200-0000-4000-8000-000000000001','a0232300-0000-4000-8000-000000000001','public_guide','eve-public-guide','public-photo/a0232400-0000-4000-8000-000000000001','image/jpeg',1024,'validated'),
 ('a0232400-0000-4000-8000-000000000002','a0232200-0000-4000-8000-000000000001','a0232300-0000-4000-8000-000000000001','private_guest','eve-private-guest','guest/a0232400-0000-4000-8000-000000000002','image/png',1024,'validated'),
 ('a0232400-0000-4000-8000-000000000003','a0232200-0000-4000-8000-000000000001','a0232300-0000-4000-8000-000000000001','public_guide','eve-public-guide','public-photo/a0232400-0000-4000-8000-000000000003','image/png',1024,'validated');

set local role authenticated;
set local request.jwt.claim.role='authenticated';
set local request.jwt.claim.sub='a0232000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"a0232000-0000-4000-8000-000000000001","session_id":"a0232100-0000-4000-8000-000000000001","iat":1800000000}';
do $$
declare safety jsonb; general jsonb; guest jsonb; saved jsonb; published jsonb; replay jsonb;
  blocks jsonb; loc jsonb; slug text; idx text; general_published jsonb; newer jsonb; translated jsonb;
begin
  safety:=api.create_guide(jsonb_build_object('property_id','a0232300-0000-4000-8000-000000000001',
    'title','Təhlükəsizlik','classification','safety_public','default_locale','az'),'guide-safety-create-00001');
  general:=api.create_guide(jsonb_build_object('property_id','a0232300-0000-4000-8000-000000000001',
    'title','Ümumi təlimat','classification','general_public','default_locale','az'),'guide-general-create-00001');
  guest:=api.create_guide(jsonb_build_object('property_id','a0232300-0000-4000-8000-000000000001',
    'title','Qonaq girişi','classification','guest_private','default_locale','az'),'guide-guest-create-000001');
  blocks:=jsonb_build_array(
    jsonb_build_object('id','a0232500-0000-4000-8000-000000000001','kind','text','text','Qaz və elektrik təhlükəsizliyi'),
    jsonb_build_object('id','a0232500-0000-4000-8000-000000000002','kind','image','media_id','a0232400-0000-4000-8000-000000000001','alt','Təhlükəsizlik paneli'),
    jsonb_build_object('id','a0232500-0000-4000-8000-000000000003','kind','video','allowed_external_url','https://www.youtube.com/watch?v=AbCdEf012_-'),
    jsonb_build_object('id','a0232500-0000-4000-8000-000000000009','kind','image','media_id','a0232400-0000-4000-8000-000000000003','alt','Emergency information'));
  saved:=api.save_guide_locale((safety->>'id')::uuid,'az',jsonb_build_object('expected_version',1,'title','Təhlükəsizlik','blocks',blocks),'guide-safety-save-000001');
  saved:=api.save_guide_locale((general->>'id')::uuid,'az',jsonb_build_object('expected_version',1,'title','Ümumi təlimat','blocks',
    jsonb_build_array(jsonb_build_object('id','a0232500-0000-4000-8000-000000000004','kind','text','text','Ümumi istifadə qaydaları'))),'guide-general-save-00001');
  saved:=api.save_guide_locale((guest->>'id')::uuid,'az',jsonb_build_object('expected_version',1,'title','Qonaq girişi','blocks',
    jsonb_build_array(jsonb_build_object('id','a0232500-0000-4000-8000-000000000005','kind','text','text','Wi-Fi code: 123456'),
      jsonb_build_object('id','a0232500-0000-4000-8000-000000000006','kind','image','media_id','a0232400-0000-4000-8000-000000000002','alt','Qapı paneli'))),'guide-guest-save-000001');
  loc:=api.get_guide_locale((safety->>'id')::uuid,'az');
  if loc->>'guide_version'<>'2' or loc->>'guide_index_slug' is not null then
    raise exception 'pre-publish guide version/index metadata mismatch'; end if;
  published:=api.publish_guide_locale((safety->>'id')::uuid,
    jsonb_build_object('expected_version',2,'locale','az','draft_version',2),'guide-safety-publish-0001');
  replay:=api.publish_guide_locale((safety->>'id')::uuid,
    jsonb_build_object('expected_version',2,'locale','az','draft_version',2),'guide-safety-publish-0001');
  if published is distinct from replay or published->>'published_at' is null
     or length(published->>'guide_index_slug')<>32 or published->>'guide_version'<>'3' then
    raise exception 'publish response/replay/index slug mismatch'; end if;
  idx:=published->>'guide_index_slug';
  saved:=api.save_guide_locale((safety->>'id')::uuid,'ru',jsonb_build_object('expected_version',0,'title','Безопасность','blocks',
    jsonb_build_array(jsonb_build_object('id','a0232500-0000-4000-8000-000000000010','kind','text','text','Правила безопасности'))),'guide-safety-ru-save-001');
  translated:=api.publish_guide_locale((safety->>'id')::uuid,
    jsonb_build_object('expected_version',4,'locale','ru','draft_version',1),'guide-safety-ru-publish-01');
  saved:=api.save_guide_locale((safety->>'id')::uuid,'en',jsonb_build_object('expected_version',0,'title','Safety','blocks',
    jsonb_build_array(jsonb_build_object('id','a0232500-0000-4000-8000-000000000011','kind','text','text','Safety rules'))),'guide-safety-en-save-001');
  translated:=api.publish_guide_locale((safety->>'id')::uuid,
    jsonb_build_object('expected_version',6,'locale','en','draft_version',1),'guide-safety-en-publish-01');
  replay:=api.publish_guide_locale((safety->>'id')::uuid,
    jsonb_build_object('expected_version',2,'locale','az','draft_version',2),'guide-safety-publish-0001');
  if replay is distinct from published or translated->>'guide_index_slug'<>idx then
    raise exception 'multilingual publish changed index or idempotent response'; end if;
  if api.get_guide_locale((safety->>'id')::uuid,'az')->>'guide_version'<>'7' then
    raise exception 'getGuideLocale did not return aggregate guide version'; end if;
  begin
    perform api.publish_guide_locale((safety->>'id')::uuid,
      jsonb_build_object('expected_version',2,'locale','az','draft_version',2),'guide-safety-publish-0001-changed');
    raise exception 'stale aggregate version accepted';
  exception when sqlstate '40001' then null; end;
  begin
    perform api.publish_guide_locale((safety->>'id')::uuid,
      jsonb_build_object('expected_version',3,'locale','az','draft_version',2),'guide-safety-publish-0001');
    raise exception 'same idempotency key accepted changed body';
  exception when unique_violation then null; end;
  general_published:=api.publish_guide_locale((general->>'id')::uuid,
    jsonb_build_object('expected_version',2,'locale','az','draft_version',2),'guide-general-publish-0001');
  if general_published->>'guide_index_slug'<>idx then raise exception 'property guide index slug was not stable'; end if;
  saved:=api.save_guide_locale((general->>'id')::uuid,'az',jsonb_build_object('expected_version',2,'title','Ümumi təlimat','blocks',
    jsonb_build_array(jsonb_build_object('id','a0232500-0000-4000-8000-000000000008','kind','text','text','Yenilənmiş ümumi qaydalar'))),'guide-general-save-00002');
  newer:=api.publish_guide_locale((general->>'id')::uuid,
    jsonb_build_object('expected_version',4,'locale','az','draft_version',3),'guide-general-publish-0002');
  replay:=api.publish_guide_locale((general->>'id')::uuid,
    jsonb_build_object('expected_version',2,'locale','az','draft_version',2),'guide-general-publish-0001');
  if replay is distinct from general_published or newer->>'version'<>'3' then
    raise exception 'publish replay was not an exact cached snapshot after a later publication'; end if;
  published:=api.publish_guide_locale((guest->>'id')::uuid,
    jsonb_build_object('expected_version',2,'locale','az','draft_version',2),'guide-guest-publish-00001');
  if published ? 'guide_index_slug' and published->>'guide_index_slug' is not null then
    raise exception 'guest-private guide received public index slug'; end if;
  perform set_config('eve.test.safety_slug',safety->>'stable_slug',true);
  perform set_config('eve.test.general_slug',general->>'stable_slug',true);
  perform set_config('eve.test.guest_id',guest->>'id',true);
  perform set_config('eve.test.guest_slug',guest->>'stable_slug',true);
  perform set_config('eve.test.index_slug',idx,true);
  perform set_config('eve.test.safety_id',safety->>'id',true);
end $$;

reset role;
do $$ begin
  if has_table_privilege('authenticated','app_private.guide_versions','UPDATE') then
    raise exception 'authenticated gained base-table guide mutation'; end if;
  begin update app_private.guide_versions set title='Changed published snapshot'
    where guide_id=current_setting('eve.test.safety_id',true)::uuid and locale='az' and published_at is not null;
    raise exception 'published version was mutable';
  exception when sqlstate '55000' then null; end;
end $$;

-- The reservation/placement pair is cyclic but both foreign keys are deferrable.
insert into auth.users(id,email) values ('a0232000-0000-4000-8000-000000000003','guest@example.test') on conflict(id) do nothing;
set constraints all deferred;
insert into app_private.reservation_placements(id,owner_account_id,property_id,reservation_id,placement_no,
  check_in_snapshot,check_out_snapshot,effective_from,created_by)
values ('a0232600-0000-4000-8000-000000000001','a0232200-0000-4000-8000-000000000001','a0232300-0000-4000-8000-000000000001',
  'a0232700-0000-4000-8000-000000000001',1,current_date,current_date+2,statement_timestamp(),'a0232000-0000-4000-8000-000000000001');
insert into app_private.reservations(id,owner_account_id,property_id,current_placement_id,guest_name,check_in,check_out,
  check_in_time,check_out_time,total_minor)
values ('a0232700-0000-4000-8000-000000000001','a0232200-0000-4000-8000-000000000001','a0232300-0000-4000-8000-000000000001',
  'a0232600-0000-4000-8000-000000000001','Test Guest',current_date,current_date+2,'14:00','12:00',10000);
set constraints all immediate;
insert into app_private.access_links(owner_account_id,property_id,token_hash,kind,reservation_id,placement_id,
  scopes,expires_at,created_by)
values ('a0232200-0000-4000-8000-000000000001','a0232300-0000-4000-8000-000000000001',repeat('a',64),'guest_guide',
  'a0232700-0000-4000-8000-000000000001','a0232600-0000-4000-8000-000000000001','["guest_guide.read"]',
  statement_timestamp()+interval '1 day','a0232000-0000-4000-8000-000000000001');

reset role;
set local role service_role;
set local request.jwt.claim.role='service_role';
set local request.jwt.claim.sub='';
set local request.jwt.claims='{"role":"service_role"}';
do $$
declare safety jsonb; general jsonb; idx jsonb; guest jsonb; media jsonb; link_hash text:=repeat('a',64);
begin
  safety:=api.read_public_guide(current_setting('eve.test.safety_slug',true),'az');
  if safety->>'classification'<>'safety_public' or safety->>'locale'<>'az'
     or jsonb_array_length(safety->'blocks')<>4 then raise exception 'published public safety DTO mismatch'; end if;
  if safety::text like '%owner_account_id%' or safety::text like '%object_key%' or safety::text like '%guest_name%' then
    raise exception 'public DTO leaked internal or guest data'; end if;
  if safety->'blocks'->1->'media'->>'url' not like '/api/v1/public/guides/%/media/%?locale=az' then
    raise exception 'public image proxy URL missing locale'; end if;
  media:=api.get_public_guide_media_for_server(current_setting('eve.test.safety_slug',true),'az','a0232400-0000-4000-8000-000000000001');
  if media->>'id'<>'a0232400-0000-4000-8000-000000000001' or media ? 'object_key' or media ? 'bucket' then
    raise exception 'public media source returned unsafe fields'; end if;
  begin perform api.get_public_guide_media_for_server(current_setting('eve.test.safety_slug',true),'ru','a0232400-0000-4000-8000-000000000001');
    raise exception 'media from unselected locale was authorized';
  exception when no_data_found then null; end;
  general:=api.read_public_guide(current_setting('eve.test.general_slug',true),'ru');
  if general->>'classification'<>'general_public' or general->>'locale'<>'az' then
    raise exception 'public general guide unavailable or primary-locale fallback mismatch'; end if;
  general:=api.read_public_guide(current_setting('eve.test.safety_slug',true),'ru');
  if general->>'locale'<>'ru' or jsonb_array_length(general->'supported_locales')<>3 then
    raise exception 'published RU locale/support list mismatch'; end if;
  general:=api.read_public_guide(current_setting('eve.test.safety_slug',true),'en');
  if general->>'locale'<>'en' then raise exception 'published EN locale unavailable'; end if;
  idx:=api.read_public_guide_index(current_setting('eve.test.index_slug',true),'en');
  if idx->>'property_label'<>'Property guides' or jsonb_array_length(idx->'guides')<>2
     or idx::text like '%Private Internal Property Name%' or idx::text like '%guest_private%' then
    raise exception 'public guide index unsafe or incomplete'; end if;
  if (select count(*) from jsonb_array_elements(idx->'guides') as i(item)
      where item->>'classification'='general_public' and item->>'locale'='az')<>1
     or (select count(*) from jsonb_array_elements(idx->'guides') as i(item)
      where item->>'classification'='safety_public' and item->>'locale'='en')<>1 then
    raise exception 'public guide index title locale fallback was not identified'; end if;
  guest:=api.read_guest_guide_for_server(link_hash,'az');
  if jsonb_array_length(guest->'guides')<>1 or guest::text not like '%Wi-Fi code: 123456%'
     or guest::text like '%'||link_hash||'%' or guest::text like '%owner_account_id%' then
    raise exception 'guest-private guide scope or DTO mismatch'; end if;
  media:=api.get_media_scoped_source_for_server(link_hash,'a0232400-0000-4000-8000-000000000002');
  if media->>'classification'<>'private_guest' then raise exception 'current guest media denied'; end if;
  begin perform api.read_public_guide(current_setting('eve.test.guest_slug',true),'az');
    raise exception 'guest-private guide visible publicly';
  exception when no_data_found then null; end;
  begin perform api.read_guest_guide_for_server(repeat('b',64),'az');
    raise exception 'unknown guest link returned content';
  exception when sqlstate 'P4100' then null; end;
end $$;

-- A token cannot extend its stored expiry beyond reservation checkout + 24h.
reset role;
update app_private.access_links l set expires_at=
  ((r.check_out+r.check_out_time) at time zone 'Asia/Baku')+interval '25 hours'
from app_private.reservations r where l.reservation_id=r.id and l.token_hash=repeat('a',64);
set local role service_role;
set local request.jwt.claim.role='service_role';
set local request.jwt.claim.sub='';
set local request.jwt.claims='{"role":"service_role"}';
do $$ begin
  begin perform api.read_guest_guide_for_server(repeat('a',64),'az');
    raise exception 'guest link expiry beyond checkout+24h accepted';
  exception when sqlstate 'P4100' then null; end;
  begin perform api.get_media_scoped_source_for_server(repeat('a',64),'a0232400-0000-4000-8000-000000000002');
    raise exception 'guest media outlived checkout+24h';
  exception when sqlstate 'P4100' then null; end;
end $$;
reset role;
update app_private.access_links set expires_at=statement_timestamp()+interval '1 day'
 where token_hash=repeat('a',64);

-- A version can stay immutable while its media is later removed; projected
-- JSON must omit the stale reference and the media resolver must deny it.
reset role;
update app_private.media_assets set deleted_at=statement_timestamp()
 where id='a0232400-0000-4000-8000-000000000003';
set local role service_role;
set local request.jwt.claim.role='service_role';
set local request.jwt.claim.sub='';
set local request.jwt.claims='{"role":"service_role"}';
do $$ declare safety jsonb;
begin
  safety:=api.read_public_guide(current_setting('eve.test.safety_slug',true),'az');
  if jsonb_array_length(safety->'blocks')<>3 or safety::text like '%a0232400-0000-4000-8000-000000000003%' then
    raise exception 'removed public media was still projected'; end if;
  begin perform api.get_public_guide_media_for_server(current_setting('eve.test.safety_slug',true),'az','a0232400-0000-4000-8000-000000000003');
    raise exception 'removed public media still resolves';
  exception when no_data_found then null; end;
end $$;

-- The guest link controls private guide bytes as well as JSON. Current guide
-- publication changes revoke stale media references without changing the link.
reset role;
set local role authenticated;
set local request.jwt.claim.role='authenticated';
set local request.jwt.claim.sub='a0232000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"a0232000-0000-4000-8000-000000000001","session_id":"a0232100-0000-4000-8000-000000000001","iat":1800000000}';
do $$
declare g jsonb; saved jsonb; published jsonb;
begin
  g:=api.get_guide_locale(current_setting('eve.test.guest_id',true)::uuid,'az');
  saved:=api.save_guide_locale((g->>'guide_id')::uuid,'az',jsonb_build_object('expected_version',2,'title','Qonaq girişi','blocks',
    jsonb_build_array(jsonb_build_object('id','a0232500-0000-4000-8000-000000000007','kind','text','text','Giriş saatı 14:00'))),'guide-guest-edit-000001');
  published:=api.publish_guide_locale((g->>'guide_id')::uuid,
    jsonb_build_object('expected_version',4,'locale','az','draft_version',3),'guide-guest-publish-000002');
  if published->>'guide_version'<>'5' then raise exception 'guest guide aggregate version did not advance'; end if;
end $$;
reset role;
set local role service_role;
set local request.jwt.claim.role='service_role';
set local request.jwt.claim.sub='';
set local request.jwt.claims='{"role":"service_role"}';
do $$ begin
  begin perform api.get_media_scoped_source_for_server(repeat('a',64),'a0232400-0000-4000-8000-000000000002');
    raise exception 'guest media removed from current publish remains readable';
  exception when no_data_found then null; end;
  if api.read_guest_guide_for_server(repeat('a',64),'az')::text like '%Wi-Fi code: 123456%' then
    raise exception 'guest output returned obsolete code after a newer publish'; end if;
end $$;

-- Property archive closes public general/video while preserving safety text
-- and images, even with a live subscription. Guest scope remains link-bound.
reset role;
update app_private.properties set archived_at=statement_timestamp()
 where id='a0232300-0000-4000-8000-000000000001';
do $$ begin
  if not exists(select 1 from app_private.subscriptions s where s.property_id='a0232300-0000-4000-8000-000000000001'
      and s.current_end>statement_timestamp()) then raise exception 'archive fixture subscription should remain active'; end if;
end $$;
set local role service_role;
set local request.jwt.claim.role='service_role';
set local request.jwt.claim.sub='';
set local request.jwt.claims='{"role":"service_role"}';
do $$
declare safety jsonb; idx jsonb;
begin
  safety:=api.read_public_guide(current_setting('eve.test.safety_slug',true),'az');
  if jsonb_array_length(safety->'blocks')<>2 or safety::text like '%youtube.com%' then
    raise exception 'property archive did not retain safety text/image only'; end if;
  perform api.get_public_guide_media_for_server(current_setting('eve.test.safety_slug',true),'az','a0232400-0000-4000-8000-000000000001');
  begin perform api.read_public_guide(current_setting('eve.test.general_slug',true),'az');
    raise exception 'property archive left general guide public';
  exception when no_data_found then null; end;
  idx:=api.read_public_guide_index(current_setting('eve.test.index_slug',true),'az');
  if jsonb_array_length(idx->'guides')<>1 or idx->'guides'->0->>'classification'<>'safety_public' then
    raise exception 'archived property index included non-safety guide'; end if;
end $$;

-- Safety text and its current canonical image also remain after subscription
-- expiry/archive; guest scope is not coupled to subscription expiry.
reset role;
update app_private.properties set archived_at=null where id='a0232300-0000-4000-8000-000000000001';
update app_private.subscriptions set current_end=statement_timestamp()-interval '1 second'
 where property_id='a0232300-0000-4000-8000-000000000001';
update app_private.guides set archived_at=statement_timestamp()
 where stable_slug=current_setting('eve.test.safety_slug',true);
set local role service_role;
set local request.jwt.claim.role='service_role';
set local request.jwt.claim.sub='';
set local request.jwt.claims='{"role":"service_role"}';
do $$
declare safety jsonb; idx jsonb; guest jsonb;
begin
  safety:=api.read_public_guide(current_setting('eve.test.safety_slug',true),'az');
  if jsonb_array_length(safety->'blocks')<>2 or safety::text like '%youtube.com%' then
    raise exception 'expired/archived safety projection did not preserve text and image only'; end if;
  if safety->>'title'<>'Təhlükəsizlik' then raise exception 'safety title missing after expiry'; end if;
  perform api.get_public_guide_media_for_server(current_setting('eve.test.safety_slug',true),'az','a0232400-0000-4000-8000-000000000001');
  begin perform api.get_public_guide_media_for_server(current_setting('eve.test.safety_slug',true),'az','a0232400-0000-4000-8000-000000000002');
    raise exception 'non-image safety media survived expiry';
  exception when no_data_found then null; end;
  begin perform api.read_public_guide(current_setting('eve.test.general_slug',true),'az');
    raise exception 'general public guide survived entitlement expiry';
  exception when no_data_found then null; end;
  idx:=api.read_public_guide_index(current_setting('eve.test.index_slug',true),'az');
  if jsonb_array_length(idx->'guides')<>1 or idx->'guides'->0->>'classification'<>'safety_public' then
    raise exception 'expired index included general/private guide'; end if;
  guest:=api.read_guest_guide_for_server(repeat('a',64),'az');
  if jsonb_array_length(guest->'supported_locales')=0 or guest->>'locale'<>'az' then
    raise exception 'guest link incorrectly depends on property subscription'; end if;
end $$;
reset role;
update app_private.access_links set expires_at=statement_timestamp()+interval '50 milliseconds'
 where token_hash=repeat('a',64);
select pg_sleep(0.1);
set local role service_role;
set local request.jwt.claim.role='service_role';
set local request.jwt.claim.sub='';
set local request.jwt.claims='{"role":"service_role"}';
do $$ begin
  begin perform api.read_guest_guide_for_server(repeat('a',64),'az');
    raise exception 'expired guest token returned private content';
  exception when sqlstate 'P4100' then null; end;
  begin perform api.get_media_scoped_source_for_server(repeat('a',64),'a0232400-0000-4000-8000-000000000002');
    raise exception 'expired guest token returned media';
  exception when sqlstate 'P4100' then null; end;
end $$;
rollback;
