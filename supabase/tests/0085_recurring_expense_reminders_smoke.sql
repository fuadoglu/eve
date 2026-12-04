-- EVE-016.2 and AT14: monthly read projection; active finance scope only.
begin;
insert into auth.users(id) values
 ('f9000000-0000-0000-0000-000000000081'),
 ('f9000000-0000-0000-0000-000000000082'),
 ('f9000000-0000-0000-0000-000000000083'),
 ('f9000000-0000-0000-0000-000000000084');
insert into auth.sessions(id,user_id,created_at) values
 ('f9100000-0000-0000-0000-000000000081','f9000000-0000-0000-0000-000000000081',now()-interval '1 hour'),
 ('f9100000-0000-0000-0000-000000000082','f9000000-0000-0000-0000-000000000082',now()-interval '1 hour'),
 ('f9100000-0000-0000-0000-000000000083','f9000000-0000-0000-0000-000000000083',now()-interval '1 hour'),
 ('f9100000-0000-0000-0000-000000000084','f9000000-0000-0000-0000-000000000084',now()-interval '1 hour');
insert into app_private.owner_accounts(id,owner_user_id) values
 ('f9200000-0000-0000-0000-000000000081','f9000000-0000-0000-0000-000000000081'),
 ('f9200000-0000-0000-0000-000000000082','f9000000-0000-0000-0000-000000000082');
insert into app_private.properties(id,owner_account_id,name,area) values
 ('f9300000-0000-4000-8000-000000000081','f9200000-0000-0000-0000-000000000081','Expense A','Baku'),
 ('f9300000-0000-4000-8000-000000000082','f9200000-0000-0000-0000-000000000081','Expense B','Baku'),
 ('f9300000-0000-4000-8000-000000000083','f9200000-0000-0000-0000-000000000082','Other owner','Baku');
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end) values
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','trialing',now()+interval '7 days'),
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000082','active',now()+interval '7 days'),
 ('f9200000-0000-0000-0000-000000000082','f9300000-0000-4000-8000-000000000083','trialing',now()+interval '7 days');
insert into app_private.property_memberships(owner_account_id,property_id,user_id,permission,granted_by) values
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','f9000000-0000-0000-0000-000000000083','full','f9000000-0000-0000-0000-000000000081'),
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','f9000000-0000-0000-0000-000000000084','daily','f9000000-0000-0000-0000-000000000081');

insert into app_private.properties(id,owner_account_id,name,area,archived_at) values
 ('f9300000-0000-4000-8000-000000000085','f9200000-0000-0000-0000-000000000081','Archived','Baku',now()),
 ('f9300000-0000-4000-8000-000000000086','f9200000-0000-0000-0000-000000000081','Expired','Baku',null),
 ('f9300000-0000-4000-8000-000000000087','f9200000-0000-0000-0000-000000000081','Draft','Baku',null);
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end) values
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000085','active',now()+interval '1 day'),
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000086','active',now()-interval '1 day'),
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000087','draft',null);



insert into app_private.recurring_expenses(id,owner_account_id,property_id,category,suggested_minor,day_of_month,next_date,enabled,note) values
 ('fa500000-0000-4000-8000-000000000001','f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','utilities',null,31,'2028-02-29',true,'Variable water'),
 ('fa500000-0000-4000-8000-000000000002','f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','utilities',1500,31,'2028-02-29',true,'Fixed service'),
 ('fa500000-0000-4000-8000-000000000003','f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','utilities',null,31,'2028-02-29',false,'Paused'),
 ('fa500000-0000-4000-8000-000000000004','f9200000-0000-0000-0000-000000000082','f9300000-0000-4000-8000-000000000083','utilities',null,31,'2028-02-29',true,'Foreign'),
 ('fa500000-0000-4000-8000-000000000005','f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000086','utilities',null,31,'2028-02-29',true,'Expired');

set local role authenticated;
set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000081","session_id":"f9100000-0000-0000-0000-000000000081","iat":1800000000}';
do $$ declare v_day date; v_reminders jsonb;
begin
  foreach v_day in array array[date '2028-02-29',date '2028-03-31',date '2029-02-28'] loop
    select jsonb_agg(card order by card->>'target_id') into v_reminders
    from jsonb_array_elements(api.get_today(v_day)->'cards') card
    where card->>'kind'='recurring_expense_due';
    if jsonb_array_length(v_reminders) is distinct from 2
      or v_reminders#>>'{0,target_id}' is distinct from 'fa500000-0000-4000-8000-000000000001'
      or v_reminders#>'{0,amount_minor}' is not null
      or v_reminders#>>'{1,amount_minor}' is distinct from '1500'
      or v_reminders#>>'{1,action}' is distinct from 'open_recurring_plans' then
      raise exception 'wrong monthly reminder projection at %',v_day;
    end if;
  end loop;
  if exists (
    select 1 from (values(date '2028-01-31'),(date '2028-02-28'),(date '2028-03-30')) as d(day)
    cross join lateral jsonb_array_elements(api.get_today(d.day)->'cards') card
    where card->>'kind'='recurring_expense_due'
  ) then raise exception 'reminder visible early or before schedule anchor'; end if;
end $$;

set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000083","session_id":"f9100000-0000-0000-0000-000000000083","iat":1800000000}';
do $$ begin
  if (select count(*) from jsonb_array_elements(api.get_today(date '2028-02-29')->'cards') card
    where card->>'kind'='recurring_expense_due')<>2 then raise exception 'full manager cannot see assigned reminders'; end if;
end $$;

set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000084","session_id":"f9100000-0000-0000-0000-000000000084","iat":1800000000}';
do $$ begin
  if exists (select 1 from jsonb_array_elements(api.get_today(date '2028-02-29')->'cards') card
    where card->>'kind'='recurring_expense_due') then raise exception 'daily manager saw finance reminder'; end if;
end $$;

reset role;
do $$ begin
  if exists (select 1 from app_private.recurring_expenses where id='fa500000-0000-4000-8000-000000000001'
      and (next_date<>date '2028-02-29' or version<>1))
    or exists (select 1 from app_private.expenses where owner_account_id='f9200000-0000-0000-0000-000000000081')
    or exists (select 1 from app_private.expense_payments where owner_account_id='f9200000-0000-0000-0000-000000000081')
    or exists (select 1 from app_private.outbox where owner_account_id='f9200000-0000-0000-0000-000000000081') then
    raise exception 'Today read created a side effect';
  end if;
end $$;
rollback;
