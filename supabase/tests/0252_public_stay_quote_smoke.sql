-- EVE-025.2 / D58: a quote uses the published integer price and current
-- public availability without creating holds, reservations, or cash entries.
do $$
declare v_owner oid; v_security boolean;
begin
  select proowner,prosecdef into v_owner,v_security
  from pg_proc where oid='api.quote_public_stay_for_server(text,date,date)'::regprocedure;
  if v_owner<>'public_availability_reader'::regrole or not v_security
     or not has_function_privilege('service_role','api.quote_public_stay_for_server(text,date,date)','EXECUTE')
     or has_function_privilege('anon','api.quote_public_stay_for_server(text,date,date)','EXECUTE')
     or has_function_privilege('authenticated','api.quote_public_stay_for_server(text,date,date)','EXECUTE')
     or has_function_privilege('public_availability_reader','api.read_public_availability_for_server(text,date,date)','EXECUTE')
       is false
     or has_column_privilege('public_availability_reader','app_private.public_pages','show_price','SELECT') is false
     or has_table_privilege('service_role','app_private.public_pages','SELECT') then
    raise exception 'public quote RPC or narrow reader grants are unsafe';
  end if;
end;
$$;

begin;
set constraints all deferred;
insert into auth.users(id) values ('02521000-0000-4000-8000-000000000001') on conflict(id) do nothing;
insert into app_private.owner_accounts(id,owner_user_id)
values ('02522000-0000-4000-8000-000000000001','02521000-0000-4000-8000-000000000001');
insert into app_private.properties(id,owner_account_id,name,area,max_guests)
values ('02523000-0000-4000-8000-000000000001','02522000-0000-4000-8000-000000000001','Private quote fixture','Bakı',4);
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
values ('02522000-0000-4000-8000-000000000001','02523000-0000-4000-8000-000000000001','active',statement_timestamp()+interval '30 days');
update app_private.public_pages set slug='public-quote-test-0252',enabled=true,show_dates=true,show_price=true,
  published_version=1,published_snapshot='{"schema_version":"1","nightly_minor":12345}'::jsonb,
  published_at=statement_timestamp()
where property_id='02523000-0000-4000-8000-000000000001';

do $$
declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date;
begin
  insert into app_private.manual_blocks(id,owner_account_id,property_id,check_in,check_out,reason)
  values ('02524000-0000-4000-8000-000000000001','02522000-0000-4000-8000-000000000001',
    '02523000-0000-4000-8000-000000000001',v_today+3,v_today+4,'private quote conflict fixture');
  insert into app_private.occupancy(owner_account_id,property_id,manual_block_id,date_range,active)
  values ('02522000-0000-4000-8000-000000000001','02523000-0000-4000-8000-000000000001',
    '02524000-0000-4000-8000-000000000001',daterange(v_today+3,v_today+4,'[)'),true);
end $$;

do $$ declare v_count bigint; begin
  select count(*) into v_count from app_private.occupancy
  where property_id='02523000-0000-4000-8000-000000000001';
  perform set_config('test.quote_occupancy_before',v_count::text,true);
  select count(*) into v_count from app_private.reservations
  where property_id='02523000-0000-4000-8000-000000000001';
  perform set_config('test.quote_reservations_before',v_count::text,true);
  select count(*) into v_count from app_private.rent_entries
  where property_id='02523000-0000-4000-8000-000000000001';
  perform set_config('test.quote_entries_before',v_count::text,true);
end $$;

set local role service_role;
do $$
declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date; v_result jsonb;
begin
  v_result:=api.quote_public_stay_for_server('public-quote-test-0252',v_today+2,v_today+3);
  if v_result is distinct from jsonb_build_object(
       'check_in',v_today+2,'check_out',v_today+3,'nights',1,'total_minor',12345,
       'currency','AZN','generated_at',v_result->'generated_at','creates_reservation',false)
     or (select count(*) from jsonb_object_keys(v_result))<>7
     or jsonb_typeof(v_result->'generated_at') is distinct from 'string'
     or v_result::text~*'private|owner|property_id|guest|occupancy|block|reservation_id' then
    raise exception 'quote result or safe DTO differs: %',v_result;
  end if;
  begin
    perform api.quote_public_stay_for_server('public-quote-test-0252',v_today-1,v_today+1);
    raise exception 'past quote interval accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform api.quote_public_stay_for_server('unknown-public-quote-0252',v_today+2,v_today+3);
    raise exception 'unknown slug quote returned';
  exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date; begin
  begin
    perform api.quote_public_stay_for_server('public-quote-test-0252',v_today+2,v_today+5);
    raise exception 'unavailable occupancy returned a quote';
  exception when sqlstate '23P01' then null; end;
end $$;
reset role;

update app_private.public_pages set show_price=false where property_id='02523000-0000-4000-8000-000000000001';
set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date; begin
  begin
    perform api.quote_public_stay_for_server('public-quote-test-0252',v_today+2,v_today+5);
    raise exception 'disabled public price returned a quote';
  exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

update app_private.public_pages set show_price=true,published_snapshot='{"schema_version":"1"}'::jsonb
where property_id='02523000-0000-4000-8000-000000000001';
set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date; begin
  begin
    perform api.quote_public_stay_for_server('public-quote-test-0252',v_today+2,v_today+3);
    raise exception 'missing published price returned a quote';
  exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

update app_private.public_pages set published_snapshot='{"schema_version":"1","nightly_minor":0}'::jsonb
where property_id='02523000-0000-4000-8000-000000000001';
set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date; begin
  if api.quote_public_stay_for_server('public-quote-test-0252',v_today+2,v_today+3)->>'total_minor' is distinct from '0' then
    raise exception 'explicit zero nightly price was lost';
  end if;
end $$;
reset role;

update app_private.public_pages set published_snapshot='{"schema_version":"1","nightly_minor":9007199254740991}'::jsonb
where property_id='02523000-0000-4000-8000-000000000001';
set local role service_role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date; begin
  begin
    perform api.quote_public_stay_for_server('public-quote-test-0252',v_today+2,v_today+4);
    raise exception 'overflowing quote returned a price';
  exception when sqlstate 'P0002' then null; end;
end $$;
reset role;

set local role public_availability_reader;
do $$ begin
  begin
    perform api.quote_public_stay_for_server('public-quote-test-0252',
      (statement_timestamp() at time zone 'Asia/Baku')::date+2,
      (statement_timestamp() at time zone 'Asia/Baku')::date+3);
    raise exception 'non-service role crossed quote bridge';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;

do $$ declare v_count bigint; begin
  select count(*) into v_count from app_private.occupancy
  where property_id='02523000-0000-4000-8000-000000000001';
  if v_count::text is distinct from current_setting('test.quote_occupancy_before')
     or (select count(*)::text from app_private.reservations
       where property_id='02523000-0000-4000-8000-000000000001') is distinct from current_setting('test.quote_reservations_before')
     or (select count(*)::text from app_private.rent_entries
       where property_id='02523000-0000-4000-8000-000000000001') is distinct from current_setting('test.quote_entries_before') then
    raise exception 'quote changed occupancy, reservations or rent entries';
  end if;
end $$;
rollback;
