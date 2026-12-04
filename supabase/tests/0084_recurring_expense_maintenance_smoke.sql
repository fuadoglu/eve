-- EVE-016.2 recurring draft maintenance and tenant boundary.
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



insert into app_private.recurring_expenses(id,owner_account_id,property_id,category,suggested_minor,day_of_month,next_date,note)
values ('f9500000-0000-4000-8000-000000000021','f9200000-0000-0000-0000-000000000081',
  'f9300000-0000-4000-8000-000000000081','utilities',300,1,'2000-01-01','Water');

set local role authenticated;
set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000083","session_id":"f9100000-0000-0000-0000-000000000083","iat":1800000000}';
do $$ declare v_result jsonb;
begin
  if (select count(*) from api.list_recurring_expense_plans('f9300000-0000-4000-8000-000000000081'))<>1
    or exists (select 1 from api.list_recurring_expense_plans('f9300000-0000-4000-8000-000000000081','f9500000-0000-4000-8000-000000000021')) then
    raise exception 'plan list or cursor scope failed';
  end if;
  v_result := api.update_recurring_expense('f9500000-0000-4000-8000-000000000021',
    '{"expected_version":1,"fixed_minor":null,"day_of_month":31,"enabled":false,"title":" Su "}','recurring-edit-once');
  if v_result->>'title' is distinct from 'Su' or v_result->'fixed_minor' is distinct from 'null'::jsonb
    or v_result->>'enabled' is distinct from 'false' or v_result->>'version' is distinct from '2'
    or v_result is distinct from api.update_recurring_expense('f9500000-0000-4000-8000-000000000021',
      '{"expected_version":1,"title":"Su","day_of_month":31,"fixed_minor":null,"enabled":false}','recurring-edit-once') then
    raise exception 'patch, null amount or replay did not behave as documented';
  end if;
  begin
    perform api.update_recurring_expense('f9500000-0000-4000-8000-000000000021',
      '{"expected_version":1,"enabled":true}','recurring-stale-version');
    raise exception 'stale plan version accepted';
  exception when serialization_failure then null;
  end;
  begin
    perform api.list_recurring_expense_plans('f9300000-0000-4000-8000-000000000083');
    raise exception 'foreign property listed';
  exception when insufficient_privilege then null;
  end;
end $$;

set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000084","session_id":"f9100000-0000-0000-0000-000000000084","iat":1800000000}';
do $$ begin
  begin
    perform api.update_recurring_expense('f9500000-0000-4000-8000-000000000021',
      '{"expected_version":2,"enabled":true}','recurring-daily-denied');
    raise exception 'daily manager updated plan';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
do $$ begin
  if not exists (select 1 from app_private.recurring_expenses
    where id='f9500000-0000-4000-8000-000000000021'
      and next_date>=(statement_timestamp() at time zone 'Asia/Baku')::date
      and next_date+1=date_trunc('month',(next_date+1)::timestamp)::date)
    or exists (select 1 from app_private.expenses where owner_account_id='f9200000-0000-0000-0000-000000000081')
    or exists (select 1 from app_private.expense_payments where owner_account_id='f9200000-0000-0000-0000-000000000081') then
    raise exception 'plan did not re-anchor or wrote a financial entry';
  end if;
end $$;
rollback;
