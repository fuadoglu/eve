-- AT14 payment ledger, balance limit, version guard and permanent duplicate prevention.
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


update app_private.expenses set approval='approved',approved_by='f9000000-0000-0000-0000-000000000081'
where id='f9500000-0000-4000-8000-000000000012';

set local role authenticated;
set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000083","session_id":"f9100000-0000-0000-0000-000000000083","iat":1800000000}';
do $$ declare partial_result jsonb;
begin
  begin
    perform api.record_expense_payment('f9500000-0000-4000-8000-000000000011',1,1,'2026-12-01',null,'expense-pay-partial-scope');
    raise exception 'partial-scope manager recorded a payment';
  exception when insufficient_privilege then null;
  end;
  partial_result := api.record_expense_payment('f9500000-0000-4000-8000-000000000012',1,25,'2026-12-01',' Bank ','expense-partial-payment');
  if partial_result->>'paid_minor' is distinct from '25' or partial_result->>'payment_status' is distinct from 'partial'
     or partial_result->>'version' is distinct from '2'
     or api.record_expense_payment('f9500000-0000-4000-8000-000000000012',1,25,'2026-12-01','Bank','expense-partial-payment') is distinct from partial_result then
    raise exception 'partial payment or replay mismatch';
  end if;
end $$;

set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000084","session_id":"f9100000-0000-0000-0000-000000000084","iat":1800000000}';
do $$ begin
  begin
    perform api.record_expense_payment('f9500000-0000-4000-8000-000000000012',2,1,'2026-12-01',null,'expense-daily-pay-denial');
    raise exception 'daily manager recorded a payment';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
update app_private.idempotency_keys
set created_at=now()-interval '2 days',expires_at=now()-interval '1 day'
where key='expense-partial-payment';
set local role authenticated;
set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000083","session_id":"f9100000-0000-0000-0000-000000000083","iat":1800000000}';
do $$ begin
  begin
    perform api.record_expense_payment('f9500000-0000-4000-8000-000000000012',2,25,'2026-12-01','Bank','expense-partial-payment');
    raise exception 'existing payment key was reused after cache expiration';
  exception when unique_violation then null;
  end;
end $$;

set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000081","session_id":"f9100000-0000-0000-0000-000000000081","iat":1800000000}';
do $$ declare paid_result jsonb;
begin
  begin
    perform api.record_expense_payment('f9500000-0000-4000-8000-000000000011',1,1,'2026-12-01',null,'expense-pending-pay-denial');
    raise exception 'proposed expense was paid';
  exception when serialization_failure then null;
  end;
  begin
    perform api.record_expense_payment('f9500000-0000-4000-8000-000000000012',2,76,'2026-12-01',null,'expense-overpay-denied');
    raise exception 'overpayment was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform api.record_expense_payment('f9500000-0000-4000-8000-000000000012',1,1,'2026-12-01',null,'expense-stale-pay-denied');
    raise exception 'stale payment was accepted';
  exception when serialization_failure then null;
  end;
  paid_result := api.record_expense_payment('f9500000-0000-4000-8000-000000000012',2,75,'2026-12-01',null,'expense-final-payment');
  if paid_result->>'paid_minor' is distinct from '100' or paid_result->>'payment_status' is distinct from 'paid'
     or paid_result->>'version' is distinct from '3' or paid_result->>'approval' is distinct from 'approved' then
    raise exception 'final payment did not settle the expense';
  end if;
end $$;

reset role;
do $$ begin
  if (select count(*) from app_private.expense_payments where expense_id='f9500000-0000-4000-8000-000000000012')<>2
     or (select count(*) from app_private.audit_events where resource_id='f9500000-0000-4000-8000-000000000012')<>2
     or not exists (select 1 from app_private.expense_payments
        where expense_id='f9500000-0000-4000-8000-000000000012' and amount_minor=25
          and note='Bank' and occurred_at=timestamptz '2026-12-01 08:00:00+00') then
    raise exception 'payment count, audit, note or Bakı date mismatch';
  end if;
end $$;
rollback;
