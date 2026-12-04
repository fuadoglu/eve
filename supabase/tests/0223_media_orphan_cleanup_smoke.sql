-- EVE-022.3: service-only, lease-protected expired media cleanup claims.
do $$ begin
  if has_function_privilege('anon','api.claim_media_cleanup_for_server(integer)','EXECUTE')
     or has_function_privilege('authenticated','api.claim_media_cleanup_for_server(integer)','EXECUTE')
     or has_function_privilege('anon','api.complete_media_cleanup_for_server(uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','api.complete_media_cleanup_for_server(uuid,uuid)','EXECUTE')
     or not has_function_privilege('service_role','api.claim_media_cleanup_for_server(integer)','EXECUTE')
     or not has_function_privilege('service_role','api.complete_media_cleanup_for_server(uuid,uuid)','EXECUTE')
     or has_table_privilege('service_role','app_private.media_assets','UPDATE')
     or has_table_privilege('media_cleanup_executor','app_private.media_assets','UPDATE') then
    raise exception 'media cleanup API or table grant boundary changed';
  end if;
  if not has_column_privilege('media_cleanup_executor','app_private.media_assets','cleanup_lease_token','UPDATE')
     or not has_column_privilege('media_cleanup_executor','app_private.media_assets','state','UPDATE')
     or has_column_privilege('media_cleanup_executor','app_private.media_assets','owner_account_id','SELECT')
     or has_column_privilege('media_cleanup_executor','app_private.media_assets','property_id','SELECT') then
    raise exception 'media cleanup executor column scope changed';
  end if;
  if exists (select 1 from pg_roles r where r.rolname='media_cleanup_executor'
    and (r.rolcanlogin or r.rolbypassrls or r.rolsuper or r.rolcreatedb or r.rolcreaterole
      or r.rolreplication or r.rolinherit)) then
    raise exception 'media cleanup executor role is not constrained';
  end if;
end $$;

begin;
insert into auth.users(id) values ('00500000-0000-4000-8000-000000000001') on conflict(id) do nothing;
insert into app_private.owner_accounts(id,owner_user_id)
values ('00500000-0000-4000-8001-000000000001','00500000-0000-4000-8000-000000000001');
insert into app_private.properties(id,owner_account_id,name,area)
values ('00500000-0000-4000-8002-000000000001','00500000-0000-4000-8001-000000000001','Cleanup fixture','Bakı');
create temporary table cleanup_claim_tokens(id uuid primary key,token uuid not null) on commit drop;
grant select,insert,update on cleanup_claim_tokens to service_role;

insert into app_private.media_assets(
  id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state,
  upload_expires_at,created_at
) values
 ('00500000-0000-4000-8003-000000000001','00500000-0000-4000-8001-000000000001','00500000-0000-4000-8002-000000000001',
  'public_property','eve-public-property','00500000-0000-4000-8003-000000000001','image/jpeg',128,'pending',
  now()-interval '25 hours',now()-interval '25 hours 15 minutes'),
 ('00500000-0000-4000-8003-000000000002','00500000-0000-4000-8001-000000000001','00500000-0000-4000-8002-000000000001',
  'private_task','eve-private-task','00500000-0000-4000-8003-000000000002','application/pdf',128,'pending',
  now()-interval '25 hours',now()-interval '25 hours 15 minutes'),
 ('00500000-0000-4000-8003-000000000003','00500000-0000-4000-8001-000000000001','00500000-0000-4000-8002-000000000001',
  'public_property','eve-public-property','00500000-0000-4000-8003-000000000003','image/jpeg',128,'pending',
  now()+interval '1 hour',now()),
 ('00500000-0000-4000-8003-000000000004','00500000-0000-4000-8001-000000000001','00500000-0000-4000-8002-000000000001',
  'private_inventory','eve-private-inventory','00500000-0000-4000-8003-000000000004','image/jpeg',128,'validated',
  null,now()-interval '30 days'),
 ('00500000-0000-4000-8003-000000000005','00500000-0000-4000-8001-000000000001','00500000-0000-4000-8002-000000000001',
  'public_guide','eve-public-guide','public-photo/00500000-0000-4000-8003-000000000005','image/webp',128,'validated',
  null,now()-interval '25 hours'),
 ('00500000-0000-4000-8003-000000000006','00500000-0000-4000-8001-000000000001','00500000-0000-4000-8002-000000000001',
  'public_property','eve-public-property','unexpected/path','image/png',128,'pending',
  now()-interval '25 hours',now()-interval '25 hours 15 minutes'),
 ('00500000-0000-4000-8003-000000000007','00500000-0000-4000-8001-000000000001','00500000-0000-4000-8002-000000000001',
  'private_task','eve-private-task','00500000-0000-4000-8003-000000000007','application/pdf',128,'pending',
  now()-interval '12 hours',now()-interval '12 hours 15 minutes');

set local role service_role;
set local request.jwt.claim.role='service_role';
do $$
declare
  v_claim record;
  v_count integer:=0;
  v_pending_public_token uuid;
  v_pending_private_token uuid;
  v_raw_only_token uuid;
begin
  for v_claim in select * from api.claim_media_cleanup_for_server(10) loop
    v_count:=v_count+1;
    if v_claim.id='00500000-0000-4000-8003-000000000001' then
      if v_claim.bucket<>'eve-public-property' or not v_claim.delete_derivative then
        raise exception 'pending public-photo claim does not include its canonical derivative cleanup flag';
      end if;
      v_pending_public_token:=v_claim.lease_token;
      insert into cleanup_claim_tokens values (v_claim.id,v_claim.lease_token);
    elsif v_claim.id='00500000-0000-4000-8003-000000000002' then
      if v_claim.bucket<>'eve-private-task' or v_claim.delete_derivative then
        raise exception 'pending private-media claim returned an unsafe derivative target';
      end if;
      v_pending_private_token:=v_claim.lease_token;
      insert into cleanup_claim_tokens values (v_claim.id,v_claim.lease_token);
    elsif v_claim.id='00500000-0000-4000-8003-000000000005' then
      if v_claim.bucket<>'eve-public-guide' or v_claim.delete_derivative then
        raise exception 'validated public-photo raw-only claim could delete its derivative';
      end if;
      v_raw_only_token:=v_claim.lease_token;
      insert into cleanup_claim_tokens values (v_claim.id,v_claim.lease_token);
    else
      raise exception 'ineligible media entered cleanup claim: %',v_claim.id;
    end if;
  end loop;
  if v_count<>3 or v_pending_public_token is null or v_pending_private_token is null
     or v_raw_only_token is null then
    raise exception 'expected three eligible cleanup claims, got %',v_count;
  end if;
  if exists (select 1 from api.claim_media_cleanup_for_server(10)) then
    raise exception 'active cleanup leases were issued to a second worker';
  end if;
end $$;
reset role;

-- Simulate a worker that failed its Storage DELETE and never acknowledged.
update app_private.media_assets set cleanup_lease_until=now()-interval '1 second'
where id='00500000-0000-4000-8003-000000000002';

set local role service_role;
set local request.jwt.claim.role='service_role';
do $$
declare
  v_retry record;
  v_retry_token uuid;
  v_stale_token uuid;
begin
  select token into v_stale_token from cleanup_claim_tokens
    where id='00500000-0000-4000-8003-000000000002';
  if api.complete_media_cleanup_for_server('00500000-0000-4000-8003-000000000002',
      v_stale_token) then
    raise exception 'expired cleanup lease was acknowledged';
  end if;
  select * into v_retry from api.claim_media_cleanup_for_server(10)
    where id='00500000-0000-4000-8003-000000000002';
  if not found or v_retry.lease_token is null then
    raise exception 'expired lease was not reclaimable';
  end if;
  v_retry_token:=v_retry.lease_token;
  insert into cleanup_claim_tokens values (v_retry.id,v_retry.lease_token)
    on conflict(id) do update set token=excluded.token;
  if api.complete_media_cleanup_for_server('00500000-0000-4000-8003-000000000002',
      v_stale_token) then
    raise exception 'stale worker token acknowledged after reclaim';
  end if;
  if not api.complete_media_cleanup_for_server('00500000-0000-4000-8003-000000000002',v_retry_token)
     or not api.complete_media_cleanup_for_server('00500000-0000-4000-8003-000000000002',v_retry_token) then
    raise exception 'current or repeated terminal acknowledgement failed';
  end if;
end $$;
reset role;

-- First-attempt acknowledgement deletes pending media state; raw-only cleanup
-- retains the validated derivative and merely records removal of its original.
set local role service_role;
set local request.jwt.claim.role='service_role';
do $$ declare v_token uuid; begin
  select token into v_token from cleanup_claim_tokens
    where id='00500000-0000-4000-8003-000000000001';
  if not api.complete_media_cleanup_for_server('00500000-0000-4000-8003-000000000001',v_token) then
    raise exception 'pending public upload cleanup acknowledgement failed';
  end if;
  select token into v_token from cleanup_claim_tokens
    where id='00500000-0000-4000-8003-000000000005';
  if not api.complete_media_cleanup_for_server('00500000-0000-4000-8003-000000000005',v_token) then
    raise exception 'validated public original cleanup acknowledgement failed';
  end if;
end $$;
reset role;

do $$ begin
  if not exists (select 1 from app_private.media_assets where id='00500000-0000-4000-8003-000000000001'
      and state='deleted' and deleted_at is not null and upload_expires_at is null) then
    raise exception 'expired pending media was not marked deleted';
  end if;
  if not exists (select 1 from app_private.media_assets where id='00500000-0000-4000-8003-000000000002'
      and state='deleted' and deleted_at is not null and cleanup_attempts=2) then
    raise exception 'retry did not converge to one deleted pending row';
  end if;
  if not exists (select 1 from app_private.media_assets where id='00500000-0000-4000-8003-000000000005'
      and state='validated' and deleted_at is null and raw_original_removed_at is not null
      and object_key='public-photo/00500000-0000-4000-8003-000000000005') then
    raise exception 'raw-only cleanup changed or removed the validated derivative';
  end if;
  if exists (select 1 from app_private.media_assets where id in (
      '00500000-0000-4000-8003-000000000003','00500000-0000-4000-8003-000000000004',
      '00500000-0000-4000-8003-000000000006','00500000-0000-4000-8003-000000000007')
      and cleanup_lease_token is not null) then
    raise exception 'active, private validated, or noncanonical object was claimed';
  end if;
end $$;
rollback;
