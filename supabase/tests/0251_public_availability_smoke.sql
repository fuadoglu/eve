-- EVE-025.1: real PostgreSQL projection, opt-in, [from,to) and expiry evidence.
do $$
declare v_owner oid; v_security boolean;
begin
  select proowner,prosecdef into v_owner,v_security
  from pg_proc where oid='api.read_public_availability_for_server(text,date,date)'::regprocedure;
  if v_owner<>'public_availability_reader'::regrole or not v_security
     or not has_function_privilege('service_role','api.read_public_availability_for_server(text,date,date)','EXECUTE')
     or has_function_privilege('anon','api.read_public_availability_for_server(text,date,date)','EXECUTE')
     or has_function_privilege('authenticated','api.read_public_availability_for_server(text,date,date)','EXECUTE')
     or not has_schema_privilege('service_role','api','USAGE')
     or has_table_privilege('service_role','app_private.occupancy','SELECT')
     or has_table_privilege('anon','app_private.occupancy','SELECT')
     or has_table_privilege('authenticated','app_private.occupancy','SELECT') then
    raise exception 'public availability RPC or base-table ACL is unsafe';
  end if;

  if not exists (select 1 from pg_roles where rolname='public_availability_reader'
       and not rolcanlogin and not rolbypassrls and not rolsuper and not rolinherit)
     or exists (select 1 from pg_auth_members m where m.member='public_availability_reader'::regrole
       or (m.roleid='public_availability_reader'::regrole and not (
         m.member='postgres'::regrole and m.admin_option and not m.set_option and not m.inherit_option
       )))
     or has_schema_privilege('public_availability_reader','api','CREATE')
     or has_schema_privilege('public_availability_reader','app_private','CREATE')
     or has_column_privilege('public_availability_reader','app_private.properties','private_address','SELECT')
     or has_column_privilege('public_availability_reader','app_private.reservations','guest_name','SELECT')
     or has_column_privilege('public_availability_reader','app_private.occupancy','property_id','SELECT') is false
     or has_column_privilege('public_availability_reader','app_private.occupancy','date_range','SELECT') is false
     or has_column_privilege('public_availability_reader','app_private.occupancy','active','SELECT') is false
     or has_column_privilege('public_availability_reader','app_private.occupancy','expires_at','SELECT') is false
     or has_column_privilege('public_availability_reader','app_private.occupancy','placement_id','SELECT')
     or has_column_privilege('public_availability_reader','app_private.occupancy','manual_block_id','SELECT') then
    raise exception 'availability reader is not a narrow non-login role';
  end if;

  if (select count(*) from pg_policy where polroles=array['public_availability_reader'::regrole::oid])<>4
     or not exists (select 1 from pg_policy p join pg_class c on c.oid=p.polrelid
       where c.oid='app_private.occupancy'::regclass and p.polname='occupancy_availability_read'
         and p.polcmd='r' and p.polroles=array['public_availability_reader'::regrole::oid]) then
    raise exception 'availability RLS policy set is incomplete or overbroad';
  end if;
end $$;

begin;
insert into auth.users(id) values ('02510000-0000-4000-8000-000000000001') on conflict(id) do nothing;
insert into app_private.owner_accounts(id,owner_user_id)
values ('02520000-0000-4000-8000-000000000001','02510000-0000-4000-8000-000000000001');
insert into app_private.properties(id,owner_account_id,name,area,max_guests)
values ('02530000-0000-4000-8000-000000000001','02520000-0000-4000-8000-000000000001','Private occupancy fixture','Bakı',4);
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
values ('02520000-0000-4000-8000-000000000001','02530000-0000-4000-8000-000000000001','active',statement_timestamp()+interval '30 days');
update app_private.public_pages set slug='public-availability-test-0251',enabled=true,show_dates=true,
  published_version=1,published_snapshot='{"schema_version":"1"}'::jsonb,published_at=statement_timestamp()
where property_id='02530000-0000-4000-8000-000000000001';
do $$
declare
  v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date;
  v_from date;
  v_to date;
begin
  v_from:=v_today+2;
  v_to:=v_today+9;
  set constraints all deferred;

  insert into app_private.manual_blocks(id,owner_account_id,property_id,check_in,check_out,reason)
  values ('02540000-0000-4000-8000-000000000001','02520000-0000-4000-8000-000000000001',
    '02530000-0000-4000-8000-000000000001',v_from+2,v_from+3,'private block reason must not project'),
         ('02540000-0000-4000-8000-000000000002','02520000-0000-4000-8000-000000000001',
    '02530000-0000-4000-8000-000000000001',v_to,v_to+1,'checkout boundary night is unavailable');
  insert into app_private.occupancy(owner_account_id,property_id,manual_block_id,date_range,active)
  values ('02520000-0000-4000-8000-000000000001','02530000-0000-4000-8000-000000000001',
    '02540000-0000-4000-8000-000000000001',daterange(v_from+2,v_from+3,'[)'),true),
         ('02520000-0000-4000-8000-000000000001','02530000-0000-4000-8000-000000000001',
    '02540000-0000-4000-8000-000000000002',daterange(v_to,v_to+1,'[)'),true);

  -- Confirmed booking on night +6.
  insert into app_private.reservations(id,owner_account_id,property_id,current_placement_id,guest_name,
    check_in,check_out,check_in_time,check_out_time,guest_count,state,total_minor)
  values ('02550000-0000-4000-8000-000000000001','02520000-0000-4000-8000-000000000001',
    '02530000-0000-4000-8000-000000000001','02560000-0000-4000-8000-000000000001',
    'PRIVATE BOOKING GUEST',v_from+3,v_from+4,'15:00','11:00',2,'confirmed',10000);
  insert into app_private.reservation_placements(id,owner_account_id,property_id,reservation_id,placement_no,
    check_in_snapshot,check_out_snapshot,effective_from,created_by)
  values ('02560000-0000-4000-8000-000000000001','02520000-0000-4000-8000-000000000001',
    '02530000-0000-4000-8000-000000000001','02550000-0000-4000-8000-000000000001',1,
    v_from+3,v_from+4,statement_timestamp(),'02510000-0000-4000-8000-000000000001');
  insert into app_private.occupancy(owner_account_id,property_id,placement_id,date_range,active)
  values ('02520000-0000-4000-8000-000000000001','02530000-0000-4000-8000-000000000001',
    '02560000-0000-4000-8000-000000000001',daterange(v_from+3,v_from+4,'[)'),true);

  -- A live hold blocks night +7 until its stored expiry.
  insert into app_private.reservations(id,owner_account_id,property_id,current_placement_id,guest_name,
    check_in,check_out,check_in_time,check_out_time,guest_count,state,total_minor,hold_expires_at)
  values ('02550000-0000-4000-8000-000000000002','02520000-0000-4000-8000-000000000001',
    '02530000-0000-4000-8000-000000000001','02560000-0000-4000-8000-000000000002',
    'PRIVATE LIVE HOLD GUEST',v_from+4,v_from+5,'15:00','11:00',1,'hold',10000,statement_timestamp()+interval '1 day');
  insert into app_private.reservation_placements(id,owner_account_id,property_id,reservation_id,placement_no,
    check_in_snapshot,check_out_snapshot,effective_from,created_by)
  values ('02560000-0000-4000-8000-000000000002','02520000-0000-4000-8000-000000000001',
    '02530000-0000-4000-8000-000000000001','02550000-0000-4000-8000-000000000002',1,
    v_from+4,v_from+5,statement_timestamp(),'02510000-0000-4000-8000-000000000001');
  insert into app_private.occupancy(owner_account_id,property_id,placement_id,date_range,active,expires_at)
  values ('02520000-0000-4000-8000-000000000001','02530000-0000-4000-8000-000000000001',
    '02560000-0000-4000-8000-000000000002',daterange(v_from+4,v_from+5,'[)'),true,statement_timestamp()+interval '1 day');

  -- Cron-delayed expired hold remains active in storage but is ignored on read.
  insert into app_private.reservations(id,owner_account_id,property_id,current_placement_id,guest_name,
    check_in,check_out,check_in_time,check_out_time,guest_count,state,total_minor,hold_expires_at)
  values ('02550000-0000-4000-8000-000000000003','02520000-0000-4000-8000-000000000001',
    '02530000-0000-4000-8000-000000000001','02560000-0000-4000-8000-000000000003',
    'PRIVATE EXPIRED HOLD GUEST',v_from+5,v_from+6,'15:00','11:00',1,'hold',10000,statement_timestamp()-interval '1 day');
  insert into app_private.reservation_placements(id,owner_account_id,property_id,reservation_id,placement_no,
    check_in_snapshot,check_out_snapshot,effective_from,created_by)
  values ('02560000-0000-4000-8000-000000000003','02520000-0000-4000-8000-000000000001',
    '02530000-0000-4000-8000-000000000001','02550000-0000-4000-8000-000000000003',1,
    v_from+5,v_from+6,statement_timestamp(),'02510000-0000-4000-8000-000000000001');
  insert into app_private.occupancy(owner_account_id,property_id,placement_id,date_range,active,expires_at)
  values ('02520000-0000-4000-8000-000000000001','02530000-0000-4000-8000-000000000001',
    '02560000-0000-4000-8000-000000000003',daterange(v_from+5,v_from+6,'[)'),true,statement_timestamp()-interval '1 day');
end $$;
do $$ declare v_count bigint; v_expired bigint; begin
  select count(*) into v_count from app_private.occupancy where property_id='02530000-0000-4000-8000-000000000001';
  select count(*) into v_expired from app_private.occupancy where property_id='02530000-0000-4000-8000-000000000001'
    and active and expires_at<statement_timestamp();
  perform set_config('test.availability_occupancy_before',v_count::text,true);
  perform set_config('test.availability_expired_before',v_expired::text,true);
end $$;

set local role service_role;
do $$
declare
  v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date;
  v_from date := v_today+2;
  v_to date := v_today+9;
  v_result jsonb;
begin
  v_result:=api.read_public_availability_for_server('public-availability-test-0251',v_from,v_to);
  if v_result->>'from'<>v_from::text or v_result->>'to'<>v_to::text
     or v_result->'available_nights'<>to_jsonb(array[v_from,v_from+1,v_from+5,v_from+6]::date[])
     or v_result->'valid_departures'<>to_jsonb(array[v_from+1,v_from+2,v_from+6,v_to]::date[])
     or not (v_result ? 'generated_at')
     or v_result-array['from','to','available_nights','valid_departures','generated_at']::text[]<>'{}'::jsonb
     or v_result::text~*'private|guest|hold|block|occupancy|owner|property_id' then
    raise exception 'availability interval, departure boundary or safe DTO mismatch: %',v_result;
  end if;

  begin perform api.read_public_availability_for_server('unknown-public-availability-0251',v_from,v_to);
    raise exception 'unknown slug was visible'; exception when sqlstate 'P0002' then null; end;
  begin perform api.read_public_availability_for_server('public-availability-test-0251',v_today-1,v_to);
    raise exception 'past range was accepted'; exception when sqlstate '22023' then null; end;
  begin perform api.read_public_availability_for_server('public-availability-test-0251',v_from,
      (v_today+interval '12 months'+interval '1 day')::date);
    raise exception 'out-of-horizon range was accepted'; exception when sqlstate '22023' then null; end;
  begin perform api.read_public_availability_for_server('public-availability-test-0251',v_from,v_from);
    raise exception 'empty range was accepted'; exception when sqlstate '22023' then null; end;
end $$;
reset role;
do $$ begin
  if (select count(*)::text from app_private.occupancy where property_id='02530000-0000-4000-8000-000000000001')
       is distinct from current_setting('test.availability_occupancy_before')
     or (select count(*)::text from app_private.occupancy where property_id='02530000-0000-4000-8000-000000000001'
       and active and expires_at<statement_timestamp()) is distinct from current_setting('test.availability_expired_before') then
    raise exception 'availability GET mutated or cleaned expired occupancy rows';
  end if;
end $$;

-- Calling the SECURITY DEFINER function as its owner still fails unless the
-- actual database role was service_role.
set local role public_availability_reader;
do $$ begin
  begin
    perform api.read_public_availability_for_server('public-availability-test-0251',
      (statement_timestamp() at time zone 'Asia/Baku')::date,
      (statement_timestamp() at time zone 'Asia/Baku')::date+1);
    raise exception 'non-service role crossed server bridge';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;

update app_private.public_pages set show_dates=false where property_id='02530000-0000-4000-8000-000000000001';
set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date;
begin
  begin perform api.read_public_availability_for_server('public-availability-test-0251',v_today+2,v_today+9);
    raise exception 'public opt-out remained visible'; exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

update app_private.public_pages set show_dates=true,enabled=false where property_id='02530000-0000-4000-8000-000000000001';
set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date;
begin
  begin perform api.read_public_availability_for_server('public-availability-test-0251',v_today+2,v_today+9);
    raise exception 'disabled page remained visible'; exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

update app_private.public_pages set enabled=true where property_id='02530000-0000-4000-8000-000000000001';
update app_private.subscriptions set current_end=statement_timestamp()-interval '1 second'
  where property_id='02530000-0000-4000-8000-000000000001';
set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date;
begin
  begin perform api.read_public_availability_for_server('public-availability-test-0251',v_today+2,v_today+9);
    raise exception 'expired entitlement remained visible'; exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

update app_private.subscriptions set current_end=statement_timestamp()+interval '30 days'
  where property_id='02530000-0000-4000-8000-000000000001';
update app_private.properties set archived_at=statement_timestamp() where id='02530000-0000-4000-8000-000000000001';
set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date;
begin
  begin perform api.read_public_availability_for_server('public-availability-test-0251',v_today+2,v_today+9);
    raise exception 'archived property remained visible'; exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

update app_private.properties set archived_at=null where id='02530000-0000-4000-8000-000000000001';
update app_private.public_pages set slug='rotated-availability-test-0251' where property_id='02530000-0000-4000-8000-000000000001';
set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date; v_result jsonb;
begin
  begin perform api.read_public_availability_for_server('public-availability-test-0251',v_today+2,v_today+9);
    raise exception 'rotated slug remained visible'; exception when sqlstate 'P0002' then null; end;
  v_result:=api.read_public_availability_for_server('rotated-availability-test-0251',v_today+2,v_today+9);
  if v_result->>'from'<>(v_today+2)::text then raise exception 'new current slug did not resolve'; end if;
end $$;
reset role;
rollback;
