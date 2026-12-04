-- AT14: daily proposal across two properties, owner approval, and partial/final payment.
begin;

insert into auth.users(id)
select ('00000000-0140-4000-8000-'||lpad(n::text,12,'0'))::uuid
from generate_series(1,4) as n;
insert into auth.sessions(id,user_id,created_at)
select ('00000000-0140-4000-8001-'||lpad(n::text,12,'0'))::uuid,
  ('00000000-0140-4000-8000-'||lpad(n::text,12,'0'))::uuid,now()-interval '1 hour'
from generate_series(1,4) as n;
insert into app_private.owner_accounts(id,owner_user_id) values
 ('00000000-0140-4000-8002-000000000001','00000000-0140-4000-8000-000000000001'),
 ('00000000-0140-4000-8002-000000000002','00000000-0140-4000-8000-000000000002');
insert into app_private.properties(id,owner_account_id,name,area) values
 ('00000000-0140-4000-8003-000000000001','00000000-0140-4000-8002-000000000001','AT14 A','Baku'),
 ('00000000-0140-4000-8003-000000000002','00000000-0140-4000-8002-000000000001','AT14 B','Baku'),
 ('00000000-0140-4000-8003-000000000003','00000000-0140-4000-8002-000000000002','AT14 C','Baku');
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
select owner_account_id,id,'active',now()+interval '7 days'
from app_private.properties where id between '00000000-0140-4000-8003-000000000001' and '00000000-0140-4000-8003-000000000003';
insert into app_private.property_memberships(owner_account_id,property_id,user_id,permission,granted_by) values
 ('00000000-0140-4000-8002-000000000001','00000000-0140-4000-8003-000000000001','00000000-0140-4000-8000-000000000003','daily','00000000-0140-4000-8000-000000000001'),
 ('00000000-0140-4000-8002-000000000001','00000000-0140-4000-8003-000000000002','00000000-0140-4000-8000-000000000003','daily','00000000-0140-4000-8000-000000000001'),
 ('00000000-0140-4000-8002-000000000002','00000000-0140-4000-8003-000000000003','00000000-0140-4000-8000-000000000003','daily','00000000-0140-4000-8000-000000000002'),
 ('00000000-0140-4000-8002-000000000001','00000000-0140-4000-8003-000000000001','00000000-0140-4000-8000-000000000004','full','00000000-0140-4000-8000-000000000001');

set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0140-4000-8000-000000000003","session_id":"00000000-0140-4000-8001-000000000003","iat":1800000000}';
do $$
declare
  v_payload jsonb := '{
    "category":"repair","amount_minor":1001,"occurred_on":"2026-12-01",
    "allocations":[
      {"property_id":"00000000-0140-4000-8003-000000000001","amount_minor":501},
      {"property_id":"00000000-0140-4000-8003-000000000002","amount_minor":500}
    ]}';
  v_expense jsonb;
begin
  begin
    perform api.create_expense_proposal(
      jsonb_set(v_payload,'{allocations,1,property_id}','"00000000-0140-4000-8003-000000000003"'),
      'at14-foreign-owner-mix');
    raise exception 'cross-owner allocation was accepted for a manager assigned to both owners';
  exception when insufficient_privilege then
    if sqlerrm <> 'expense_allocation_scope_required' then raise; end if;
  end;
  begin
    perform api.create_expense_proposal(
      jsonb_set(v_payload,'{amount_minor}','1000'),'at14-wrong-share-total');
    raise exception 'allocation mismatch was accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'expense_allocation_total_mismatch' then raise; end if;
  end;
  v_expense := api.create_expense_proposal(v_payload,'at14-daily-proposal');
  if v_expense->>'approval' is distinct from 'proposed'
    or v_expense->>'payment_status' is distinct from 'unpaid'
    or v_expense->>'paid_minor' is distinct from '0'
    or v_expense->'allocations' is distinct from v_payload->'allocations' then
    raise exception 'daily proposal did not preserve both shares and the initial unpaid state';
  end if;
  perform set_config('eve.test.at14_expense_id',v_expense->>'id',true);
  begin
    perform api.decide_expense((v_expense->>'id')::uuid,1,'approved',null,'at14-daily-no-approval');
    raise exception 'daily manager approved a proposal';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local request.jwt.claims='{"sub":"00000000-0140-4000-8000-000000000004","session_id":"00000000-0140-4000-8001-000000000004","iat":1800000000}';
do $$
begin
  begin
    perform api.decide_expense(current_setting('eve.test.at14_expense_id')::uuid,1,'approved',null,'at14-one-share-no-approval');
    raise exception 'manager assigned to one share approved the entire expense';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local request.jwt.claims='{"sub":"00000000-0140-4000-8000-000000000001","session_id":"00000000-0140-4000-8001-000000000001","iat":1800000000}';
do $$
declare
  v_id uuid := current_setting('eve.test.at14_expense_id')::uuid;
  v_expense jsonb;
begin
  begin
    perform api.record_expense_payment(v_id,1,1,'2026-12-02',null,'at14-no-payment-before-approval');
    raise exception 'payment was recorded before approval';
  exception when serialization_failure then null;
  end;

  v_expense := api.decide_expense(v_id,1,'approved',null,'at14-owner-approve');
  if v_expense->>'approval' is distinct from 'approved'
    or v_expense->>'payment_status' is distinct from 'unpaid'
    or v_expense->>'version' is distinct from '2' then
    raise exception 'owner approval changed payment state or failed to advance the version';
  end if;

  v_expense := api.record_expense_payment(v_id,2,333,'2026-12-02',null,'at14-first-payment');
  if v_expense->>'approval' is distinct from 'approved'
    or v_expense->>'payment_status' is distinct from 'partial'
    or v_expense->>'paid_minor' is distinct from '333'
    or v_expense->>'version' is distinct from '3'
    or api.record_expense_payment(v_id,2,333,'2026-12-02',null,'at14-first-payment') is distinct from v_expense then
    raise exception 'partial payment or idempotent retry did not preserve the ledger projection';
  end if;

  begin
    perform api.record_expense_payment(v_id,3,669,'2026-12-03',null,'at14-payment-over-balance');
    raise exception 'payment above the remaining balance was accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'expense_payment_exceeds_balance' then raise; end if;
  end;
  v_expense := api.record_expense_payment(v_id,3,668,'2026-12-03',null,'at14-final-payment');
  if v_expense->>'payment_status' is distinct from 'paid'
    or v_expense->>'paid_minor' is distinct from '1001'
    or v_expense->>'version' is distinct from '4' then
    raise exception 'final payment failed to settle the exact remaining balance';
  end if;
end;
$$;

reset role;
set constraints all immediate;
do $$
declare
  v_id uuid := current_setting('eve.test.at14_expense_id')::uuid;
  v_owner uuid := '00000000-0140-4000-8002-000000000001';
begin
  begin
    update app_private.expense_allocations set amount_minor=amount_minor+1
    where expense_id=v_id and property_id='00000000-0140-4000-8003-000000000001';
    raise exception 'deferred allocation total constraint accepted an inconsistent share';
  exception when check_violation then
    if sqlerrm <> 'expense_allocation_total_mismatch' then raise; end if;
  end;

  if (select count(*) from app_private.expenses where owner_account_id in
      (v_owner,'00000000-0140-4000-8002-000000000002'))<>1
    or (select sum(amount_minor) from app_private.expense_allocations where expense_id=v_id) is distinct from 1001
    or (select count(*) from app_private.expense_payments where expense_id=v_id)<>2
    or (select sum(amount_minor) from app_private.expense_payments where expense_id=v_id) is distinct from 1001 then
    raise exception 'persisted shares or payment ledger differ from the successful operations';
  end if;
end;
$$;
rollback;
