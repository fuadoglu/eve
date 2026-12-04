-- AT14 approval and rejection, current permissions, and atomic audit.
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


insert into app_private.expenses(id,owner_account_id,category,total_minor,approval,expense_date,submitted_by)
values ('f9500000-0000-4000-8000-000000000011','f9200000-0000-0000-0000-000000000081',
   'repair',1001,'proposed','2026-12-01','f9000000-0000-0000-0000-000000000084'),
 ('f9500000-0000-4000-8000-000000000012','f9200000-0000-0000-0000-000000000081',
   'repair',100,'proposed','2026-12-01','f9000000-0000-0000-0000-000000000084');
insert into app_private.expense_allocations(owner_account_id,property_id,expense_id,amount_minor) values
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','f9500000-0000-4000-8000-000000000011',501),
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000082','f9500000-0000-4000-8000-000000000011',500),
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','f9500000-0000-4000-8000-000000000012',100);
set constraints all immediate;

set local role authenticated;
set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000083","session_id":"f9100000-0000-0000-0000-000000000083","iat":1800000000}';
do $$ begin
  begin
    perform api.decide_expense('f9500000-0000-4000-8000-000000000011',1,'approved',null,'multi-expense-denial-key');
    raise exception 'partial scope manager approved shared expense';
  exception when insufficient_privilege then null;
  end;
end $$;

set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000084","session_id":"f9100000-0000-0000-0000-000000000084","iat":1800000000}';
do $$ begin
  begin
    perform api.decide_expense('f9500000-0000-4000-8000-000000000012',1,'rejected','Daily not allowed','daily-expense-denial-key');
    raise exception 'daily manager rejected expense';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
update app_private.subscriptions set state='expired',current_end=now()-interval '1 day'
where property_id='f9300000-0000-4000-8000-000000000082';
set local role authenticated;
set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000081","session_id":"f9100000-0000-0000-0000-000000000081","iat":1800000000}';
do $$ begin
  begin
    perform api.decide_expense('f9500000-0000-4000-8000-000000000011',1,'approved',null,'expired-expense-denial-key');
    raise exception 'expired allocation allowed approval';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
update app_private.subscriptions set state='active',current_end=now()+interval '1 day'
where property_id='f9300000-0000-4000-8000-000000000082';

set local role authenticated;
do $$
declare approved jsonb; rejected jsonb;
begin
  approved := api.decide_expense('f9500000-0000-4000-8000-000000000011',1,'approved',null,'expense-approve-once-key');
  if approved->>'approval' is distinct from 'approved' or approved->>'version' is distinct from '2'
     or approved->>'payment_status' is distinct from 'unpaid' or approved->>'paid_minor' is distinct from '0'
     or jsonb_array_length(approved->'allocations') is distinct from 2
     or api.decide_expense('f9500000-0000-4000-8000-000000000011',1,'approved',null,'expense-approve-once-key') is distinct from approved then
    raise exception 'approval, allocation preservation or replay failed';
  end if;
  begin
    perform api.decide_expense('f9500000-0000-4000-8000-000000000011',1,'rejected','Stale form','stale-expense-reject-key');
    raise exception 'stale rejection changed the approved expense';
  exception when serialization_failure then null;
  end;
  rejected := api.decide_expense('f9500000-0000-4000-8000-000000000012',1,'rejected','  Duplicate quote  ','expense-reject-once-key');
  if rejected->>'approval' is distinct from 'rejected' or rejected->>'version' is distinct from '2'
     or rejected->>'payment_status' is distinct from 'unpaid'
     or rejected ? 'reason' then
    raise exception 'rejection or private reason boundary failed';
  end if;
  begin
    perform api.decide_expense('f9500000-0000-4000-8000-000000000012',1,'rejected','Other reason','expense-reject-once-key');
    raise exception 'same key accepted a changed reason';
  exception when unique_violation then null;
  end;
end $$;
reset role;
do $$ begin
  if (select count(*) from app_private.audit_events where resource_id in (
    'f9500000-0000-4000-8000-000000000011','f9500000-0000-4000-8000-000000000012'))<>2
    or (select reason from app_private.audit_events where resource_id='f9500000-0000-4000-8000-000000000012') is distinct from 'Duplicate quote'
    or exists (select 1 from app_private.expense_payments where expense_id in (
      'f9500000-0000-4000-8000-000000000011','f9500000-0000-4000-8000-000000000012')) then
    raise exception 'decisions wrote duplicate audit rows, lost reason or recorded payment';
  end if;
end $$;
rollback;
