-- EVE-018.2 synthetic component proof. No SMTP, push provider, or hosted cron.
begin;

do $$ begin
  if has_function_privilege('anon','api.claim_due_outbox(integer,integer,integer)','EXECUTE')
     or has_function_privilege('authenticated','api.claim_due_outbox(integer,integer,integer)','EXECUTE')
     or has_function_privilege('anon','api.complete_outbox(uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','api.retry_outbox(uuid,uuid,text,integer)','EXECUTE')
     or has_table_privilege('anon','app_private.outbox','SELECT')
     or has_table_privilege('authenticated','app_private.outbox','SELECT')
     or has_table_privilege('service_role','app_private.outbox','SELECT') then
    raise exception 'outbox worker or private table grant is too broad';
  end if;
  if not has_function_privilege('service_role','api.claim_due_outbox(integer,integer,integer)','EXECUTE')
     or not has_function_privilege('service_role','api.complete_outbox(uuid,uuid)','EXECUTE')
     or not has_function_privilege('service_role','api.retry_outbox(uuid,uuid,text,integer)','EXECUTE') then
    raise exception 'service_role outbox RPC grants are missing';
  end if;
end $$;

insert into auth.users(id,email) values
  ('a1820000-0000-0000-0000-000000000001','eve0182-outbox@example.test');
insert into app_private.notification_preferences(user_id,preferences,quiet_start,quiet_end,timezone)
values('a1820000-0000-0000-0000-000000000001','{}'::jsonb,'22:00','08:00','Asia/Baku');
do $$ begin
  begin
    update app_private.notification_preferences set timezone='UTC'
      where user_id='a1820000-0000-0000-0000-000000000001';
    raise exception 'unsupported notification timezone was accepted';
  exception when check_violation then null;
  end;
end $$;

do $$ declare v_time timestamptz;
begin
  v_time := app_private.outbox_quiet_until(
    'a1820000-0000-0000-0000-000000000001',timestamptz '2026-11-18 20:00:00+00');
  if v_time is distinct from timestamptz '2026-11-19 04:00:00+00' then
    raise exception 'overnight quiet period did not resolve to Asia/Baku quiet end: %',v_time;
  end if;
  if app_private.outbox_quiet_until(null,timestamptz '2026-11-18 20:00:00+00')
       is distinct from timestamptz '2026-11-18 20:00:00+00'
     or app_private.outbox_quiet_until('a1820000-0000-0000-0000-000000000001',
         timestamptz '2026-11-18 12:00:00+00') is distinct from timestamptz '2026-11-18 12:00:00+00' then
    raise exception 'no-recipient or outside-quiet time was unexpectedly delayed';
  end if;
end $$;
-- Evaluate the quiet window with a server timezone different from the recipient's.
set local timezone = 'America/Los_Angeles';
do $$
declare
  v_user constant uuid := 'a1820000-0000-0000-0000-000000000001';
  v_case record;
begin
  for v_case in
    select * from (values
      ('2026-11-18 17:59:59+00'::timestamptz, '2026-11-18 17:59:59+00'::timestamptz),
      ('2026-11-18 18:00:00+00', '2026-11-19 04:00:00+00'),
      ('2026-11-19 03:59:59+00', '2026-11-19 04:00:00+00'),
      ('2026-11-19 04:00:00+00', '2026-11-19 04:00:00+00')
    ) as c(at_time, expected)
  loop
    if app_private.outbox_quiet_until(v_user,v_case.at_time) is distinct from v_case.expected then
      raise exception 'Asia/Baku quiet-hour boundary failed at %',v_case.at_time;
    end if;
  end loop;
end $$;
reset timezone;

update app_private.notification_preferences set
  quiet_start=((clock_timestamp() at time zone 'Asia/Baku')::time - interval '1 hour')::time,
  quiet_end=((clock_timestamp() at time zone 'Asia/Baku')::time + interval '1 hour')::time
where user_id='a1820000-0000-0000-0000-000000000001';

-- The existing global event key is the producer-event dedupe boundary.
insert into app_private.outbox(event_kind,dedupe_key,payload,next_attempt_at,created_at)
values('test.event','eve0182:duplicate','{}'::jsonb,now()-interval '1 year',now()-interval '1 year')
on conflict(dedupe_key) do nothing;
insert into app_private.outbox(event_kind,dedupe_key,payload,next_attempt_at,created_at)
values('test.event','eve0182:duplicate','{}'::jsonb,now()-interval '1 year',now()-interval '1 year')
on conflict(dedupe_key) do nothing;
do $$ begin
  if (select count(*) from app_private.outbox where dedupe_key='eve0182:duplicate')<>1 then
    raise exception 'same producer event created duplicate outbox rows';
  end if;
end $$;
update app_private.outbox set state='completed' where dedupe_key='eve0182:duplicate';

-- First item is quiet for this recipient and must remain pending until quiet end.
insert into app_private.outbox(event_kind,dedupe_key,recipient_user_id,payload,next_attempt_at,created_at)
values('test.quiet','eve0182:quiet','a1820000-0000-0000-0000-000000000001',
  '{}'::jsonb,now()-interval '1 year',now()-interval '1 year');
insert into app_private.outbox(event_kind,dedupe_key,payload,next_attempt_at,created_at)
values('test.claim','eve0182:claim','{}'::jsonb,now()-interval '1 year',now()-interval '364 days');

create temporary table eve0182_worker_results (
  id uuid primary key, first_lease uuid not null, retry_lease uuid, current_lease uuid
);
grant select,insert,update on eve0182_worker_results to service_role;

set local request.jwt.claim.role='service_role';
set local role service_role;
do $$ begin
  if (select count(*) from api.claim_due_outbox(1))<>0 then
    raise exception 'quiet-hours recipient was dispatched';
  end if;
end $$;
reset role;
do $$ begin
  if (select state from app_private.outbox where dedupe_key='eve0182:quiet')<>'pending'
     or (select next_attempt_at<=clock_timestamp() from app_private.outbox where dedupe_key='eve0182:quiet') then
    raise exception 'recipient quiet-hours item was not postponed';
  end if;
end $$;

set local role service_role;
do $$ declare v_id uuid; v_attempts integer; v_lease uuid; v_locked timestamptz;
begin
  select c.id,c.attempts,c.lease_token,c.locked_until into v_id,v_attempts,v_lease,v_locked
    from api.claim_due_outbox(1) c;
  if v_id is null or v_attempts<>1 or v_lease is null or v_locked<=clock_timestamp() then
    raise exception 'due event was not claimed with a bounded lease';
  end if;
  if api.complete_outbox(v_id,gen_random_uuid()) then
    raise exception 'stale lease token completed an outbox row';
  end if;
  if api.retry_outbox(v_id,gen_random_uuid(),'safe.test_error') is not null then
    raise exception 'stale lease token retried an outbox row';
  end if;
  begin
    perform api.retry_outbox(v_id,v_lease,'Provider timeout with guest email guest@example.com');
    raise exception 'PII-shaped worker error was accepted';
  exception when sqlstate '22023' then null;
  end;
  if api.retry_outbox(v_id,v_lease,'provider.timeout')<>'pending' then
    raise exception 'valid worker failure did not return to pending';
  end if;
  insert into eve0182_worker_results(id,first_lease) values(v_id,v_lease);
end $$;
reset role;
do $$ begin
  if (select attempts from app_private.outbox where dedupe_key='eve0182:claim')<>1
     or (select last_error_code from app_private.outbox where dedupe_key='eve0182:claim')<>'provider.timeout'
     or (select next_attempt_at<clock_timestamp()+interval '59 seconds'
          from app_private.outbox where dedupe_key='eve0182:claim')
     or (select next_attempt_at>clock_timestamp()+interval '61 seconds'
          from app_private.outbox where dedupe_key='eve0182:claim') then
    raise exception 'retry attempt, redacted code, or first exponential delay is incorrect';
  end if;
  update app_private.outbox set next_attempt_at=clock_timestamp()-interval '1 second'
    where dedupe_key='eve0182:claim';
end $$;

set local role service_role;
do $$ declare v_id uuid; v_lease uuid;
begin
  select c.id,c.lease_token into v_id,v_lease from api.claim_due_outbox(1) c;
  if v_id is null or v_lease is null then raise exception 'retry row was not re-claimed'; end if;
  update eve0182_worker_results set retry_lease=v_lease where id=v_id;
end $$;
reset role;
do $$ begin
  update app_private.outbox set locked_until=clock_timestamp()-interval '1 second'
    where dedupe_key='eve0182:claim';
end $$;
set local role service_role;
do $$ declare v_id uuid; v_lease uuid; v_old_lease uuid;
begin
  select r.id,r.retry_lease into v_id,v_old_lease from eve0182_worker_results r;
  select c.lease_token into v_lease from api.claim_due_outbox(1) c where c.id=v_id;
  if v_lease is null or v_lease=v_old_lease then raise exception 'expired lease token was reused'; end if;
  if api.complete_outbox(v_id,v_old_lease) then
    raise exception 'worker with expired lease completed a re-claimed row';
  end if;
  if not api.complete_outbox(v_id,v_lease) then
    raise exception 'current lease could not complete row';
  end if;
  update eve0182_worker_results set current_lease=v_lease where id=v_id;
end $$;
reset role;
do $$ begin
  if (select state from app_private.outbox where dedupe_key='eve0182:claim')<>'completed'
     or (select lease_token is not null or locked_until is not null
           from app_private.outbox where dedupe_key='eve0182:claim') then
    raise exception 'completion did not clear the active lease';
  end if;
end $$;

-- Delayed worker tick: recover the overdue event, enforce the full retry budget,
-- and never dispatch the terminal row. Advance only fixture timestamps between ticks.
insert into app_private.outbox(event_kind,dedupe_key,payload,next_attempt_at,created_at)
values('test.retry_budget','eve0183:retry-budget','{}'::jsonb,
  now()-interval '1 year',now()-interval '1 year');

do $$
declare
  v_row app_private.outbox%rowtype;
  v_claim record;
  v_attempt integer;
  v_before timestamptz;
  v_after timestamptz;
  v_delay interval;
  v_state text;
  v_due timestamptz;
  v_expected text;
begin
  select * into strict v_row from app_private.outbox where dedupe_key='eve0183:retry-budget';
  for v_attempt in 1..8 loop
    v_due := v_row.next_attempt_at;
    set local role service_role;
    select * into strict v_claim from api.claim_due_outbox(1);
    if v_claim.id is distinct from v_row.id or v_claim.attempts is distinct from v_attempt
       or v_claim.lease_token is null then
      raise exception 'unexpected retry budget claim at attempt %',v_attempt;
    end if;

    v_before := clock_timestamp();
    v_state := api.retry_outbox(v_claim.id,v_claim.lease_token,'provider.timeout');
    v_after := clock_timestamp();
    reset role;
    v_expected := case when v_attempt=8 then 'failed' else 'pending' end;
    select * into strict v_row from app_private.outbox where id=v_claim.id;
    if v_state is distinct from v_expected or v_row.state::text is distinct from v_expected
       or v_row.lease_token is not null or v_row.locked_until is not null
       or v_row.last_error_code is distinct from 'provider.timeout' then
      raise exception 'retry outcome invalid at attempt %',v_attempt;
    end if;

    if v_attempt=8 then
      if v_row.next_attempt_at is distinct from v_due then
        raise exception 'terminal failure unexpectedly rescheduled';
      end if;
    else
      v_delay := make_interval(mins => (array[1,2,4,8,16,32,64])[v_attempt]);
      if v_row.next_attempt_at not between v_before+v_delay and v_after+v_delay then
        raise exception 'retry delay invalid at attempt %',v_attempt;
      end if;
      set local role service_role;
      if exists (select 1 from api.claim_due_outbox(1)) then
        raise exception 'worker dispatched before retry was due at attempt %',v_attempt;
      end if;
      reset role;
      update app_private.outbox set next_attempt_at=clock_timestamp()-interval '1 second'
        where id=v_row.id returning * into strict v_row;
    end if;
  end loop;

  set local role service_role;
  if exists (select 1 from api.claim_due_outbox(1)) then
    raise exception 'terminal failure was dispatched again';
  end if;
  reset role;
end $$;

rollback;
