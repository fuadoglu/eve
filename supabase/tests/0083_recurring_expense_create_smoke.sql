-- F06/AT14: monthly setup records a plan without money or expense entries.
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


set local role authenticated;
set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000083","session_id":"f9100000-0000-0000-0000-000000000083","iat":1800000000}';
do $$ declare first_result jsonb;
begin
  first_result := api.create_recurring_expense('f9300000-0000-4000-8000-000000000081','utilities',31,null,' Su ','recurring-smoke-unique');
  if first_result->>'title' is distinct from 'Su' or first_result->'fixed_minor' is distinct from 'null'::jsonb
     or first_result->>'day_of_month' is distinct from '31' or first_result->>'enabled' is distinct from 'true'
     or api.create_recurring_expense('f9300000-0000-4000-8000-000000000081','utilities',31,null,'Su','recurring-smoke-unique')
       is distinct from first_result then
    raise exception 'recurring create canonical replay or variable amount failed';
  end if;
  begin
    perform api.create_recurring_expense('f9300000-0000-4000-8000-000000000081','utilities',15,null,'Su','recurring-smoke-unique');
    raise exception 'changed payload reused the recurring key';
  exception when unique_violation then null;
  end;
  begin
    perform api.create_recurring_expense('f9300000-0000-4000-8000-000000000083','utilities',31,500,'Foreign','recurring-foreign');
    raise exception 'foreign property accepted';
  exception when insufficient_privilege then null;
  end;
end $$;

set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000084","session_id":"f9100000-0000-0000-0000-000000000084","iat":1800000000}';
do $$ begin
  begin
    perform api.create_recurring_expense('f9300000-0000-4000-8000-000000000081','utilities',31,500,'Daily','recurring-daily-denied');
    raise exception 'daily manager created a recurring expense';
  exception when insufficient_privilege then null;
  end;
end $$;
set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000081","session_id":"f9100000-0000-0000-0000-000000000081","iat":1800000000}';
do $$ begin
  begin
    perform api.create_recurring_expense('f9300000-0000-4000-8000-000000000087','utilities',31,500,'Draft home','recurring-draft-denied');
    raise exception 'inactive entitlement accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$ declare v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date;
begin
  if (select count(*) from app_private.recurring_expenses where owner_account_id='f9200000-0000-0000-0000-000000000081')<>1
     or not exists (select 1 from app_private.recurring_expenses
       where owner_account_id='f9200000-0000-0000-0000-000000000081' and suggested_minor is null
         and next_date>=v_today and next_date+1=date_trunc('month',next_date::timestamp+interval '1 day')::date)
     or exists (select 1 from app_private.expenses where owner_account_id='f9200000-0000-0000-0000-000000000081')
     or exists (select 1 from app_private.expense_payments where owner_account_id='f9200000-0000-0000-0000-000000000081') then
    raise exception 'wrong schedule or an expense/payment was written';
  end if;
end $$;
rollback;
