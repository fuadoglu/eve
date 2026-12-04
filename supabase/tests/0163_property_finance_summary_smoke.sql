-- EVE-016.3 / AT14: the canonical report changes only after expense approval.
begin;
set constraints all deferred;

do $$
begin
  if has_function_privilege('anon','api.get_property_finance_summary(uuid,date,date)','EXECUTE')
     or has_function_privilege('service_role','api.get_property_finance_summary(uuid,date,date)','EXECUTE')
     or not has_function_privilege('authenticated','api.get_property_finance_summary(uuid,date,date)','EXECUTE')
     or has_function_privilege('authenticated',
       'app_private.finance_paid_property_share(uuid,uuid,timestamptz,timestamptz)','EXECUTE')
     or has_schema_privilege('property_finance_reader','api','USAGE')
     or has_schema_privilege('property_finance_reader','app_private','CREATE')
     or has_column_privilege('property_finance_reader','app_private.reservations','guest_name','SELECT')
     or has_column_privilege('property_finance_reader','app_private.expenses','note','SELECT')
     or has_column_privilege('property_finance_reader','app_private.expenses','approval','UPDATE')
     or has_function_privilege('authenticated',
       'app_private.aggregate_property_finance(uuid,uuid,date,date)','EXECUTE')
     or exists (select 1 from pg_auth_members m where m.roleid='property_finance_reader'::regrole
       and m.member in ('anon'::regrole,'authenticated'::regrole,'service_role'::regrole)) then
    raise exception 'finance projection privilege boundary changed';
  end if;
end;
$$;

insert into auth.users(id)
select ('00001630-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid from generate_series(1,4) n;
insert into auth.sessions(id,user_id,created_at)
select ('00001630-0001-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  ('00001630-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,now()-interval '1 hour'
from generate_series(1,4) n;

insert into app_private.owner_accounts(id,owner_user_id) values
 ('00001630-0002-4000-8000-000000000001','00001630-0000-4000-8000-000000000001'),
 ('00001630-0002-4000-8000-000000000002','00001630-0000-4000-8000-000000000002');
insert into app_private.properties(id,owner_account_id,name,area) values
 ('00001630-0003-4000-8000-000000000001','00001630-0002-4000-8000-000000000001','Finance source A','Bakı'),
 ('00001630-0003-4000-8000-000000000002','00001630-0002-4000-8000-000000000001','Finance target B','Bakı'),
 ('00001630-0003-4000-8000-000000000003','00001630-0002-4000-8000-000000000002','Foreign C','Bakı');
insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
select owner_account_id,id,'active',now()+interval '7 days'
from app_private.properties where id between '00001630-0003-4000-8000-000000000001'
  and '00001630-0003-4000-8000-000000000003';
insert into app_private.property_memberships(owner_account_id,property_id,user_id,permission,granted_by) values
 ('00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0000-4000-8000-000000000003','daily','00001630-0000-4000-8000-000000000001'),
 ('00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000002',
  '00001630-0000-4000-8000-000000000003','daily','00001630-0000-4000-8000-000000000001'),
 ('00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0000-4000-8000-000000000004','full','00001630-0000-4000-8000-000000000001');

-- Current booked value belongs to B; old cash events remain at A. A's no-show
-- kept its commission. A's hold and a booking at the exclusive end do not book value.
insert into app_private.reservations(id,owner_account_id,property_id,current_placement_id,guest_name,
  check_in,check_out,check_in_time,check_out_time,state,total_minor,hold_expires_at) values
 ('00001630-0004-4000-8000-000000000001','00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000002',
  '00001630-0005-4000-8000-000000000002','private synthetic moved guest','2026-12-01','2026-12-03',
  '14:00','12:00','confirmed',30000,null),
 ('00001630-0004-4000-8000-000000000002','00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0005-4000-8000-000000000003','private synthetic no-show','2026-12-02','2026-12-03',
  '14:00','12:00','no_show',9000,null),
 ('00001630-0004-4000-8000-000000000003','00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0005-4000-8000-000000000004','private synthetic hold','2026-12-02','2026-12-03',
  '14:00','12:00','hold',7000,'2026-12-02 12:00+04'),
 ('00001630-0004-4000-8000-000000000004','00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0005-4000-8000-000000000005','private synthetic boundary guest','2026-12-04','2026-12-05',
  '14:00','12:00','confirmed',12000,null);
insert into app_private.reservation_placements(id,owner_account_id,property_id,reservation_id,
  placement_no,check_in_snapshot,check_out_snapshot,effective_from,effective_to,created_by) values
 ('00001630-0005-4000-8000-000000000001','00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0004-4000-8000-000000000001',1,'2026-12-01','2026-12-03','2026-11-20','2026-12-01 09:00+04',
  '00001630-0000-4000-8000-000000000001'),
 ('00001630-0005-4000-8000-000000000002','00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000002',
  '00001630-0004-4000-8000-000000000001',2,'2026-12-01','2026-12-03','2026-12-01 09:00+04',null,
  '00001630-0000-4000-8000-000000000001'),
 ('00001630-0005-4000-8000-000000000003','00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0004-4000-8000-000000000002',1,'2026-12-02','2026-12-03','2026-11-20',null,
  '00001630-0000-4000-8000-000000000001'),
 ('00001630-0005-4000-8000-000000000004','00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0004-4000-8000-000000000003',1,'2026-12-02','2026-12-03','2026-11-20',null,
  '00001630-0000-4000-8000-000000000001'),
 ('00001630-0005-4000-8000-000000000005','00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0004-4000-8000-000000000004',1,'2026-12-04','2026-12-05','2026-11-20',null,
  '00001630-0000-4000-8000-000000000001');
insert into app_private.reservation_attribution_transfers(owner_account_id,reservation_id,
  from_placement_id,to_placement_id,rent_net_snapshot_minor,deposit_net_snapshot_minor,actor_id) values
 ('00001630-0002-4000-8000-000000000001','00001630-0004-4000-8000-000000000001',
  '00001630-0005-4000-8000-000000000001','00001630-0005-4000-8000-000000000002',12000,3000,
  '00001630-0000-4000-8000-000000000001');
insert into app_private.contacts(id,owner_account_id,name,phone,service_type) values
 ('00001630-0006-4000-8000-000000000001','00001630-0002-4000-8000-000000000001',
  'private synthetic realtor','+12025550101','realtor');
insert into app_private.realtor_accounts(id,owner_account_id,reservation_id,contact_id,commission_kind,
  fixed_minor,basis_minor,earned_minor,cancel_reviewed_at) values
 ('00001630-0007-4000-8000-000000000001','00001630-0002-4000-8000-000000000001','00001630-0004-4000-8000-000000000001',
  '00001630-0006-4000-8000-000000000001','fixed',3000,30000,3000,null),
 ('00001630-0007-4000-8000-000000000002','00001630-0002-4000-8000-000000000001','00001630-0004-4000-8000-000000000002',
  '00001630-0006-4000-8000-000000000001','fixed',1500,9000,900,'2026-12-02 18:00+04'),
 ('00001630-0007-4000-8000-000000000003','00001630-0002-4000-8000-000000000001','00001630-0004-4000-8000-000000000003',
  '00001630-0006-4000-8000-000000000001','fixed',700,7000,700,null);
insert into app_private.realtor_settlements(owner_account_id,property_id,realtor_account_id,kind,amount_minor,
  occurred_at,actor_id,reservation_id,placement_id,operation_key) values
 ('00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001','00001630-0007-4000-8000-000000000001',
  'realtor_to_owner',700,'2026-12-01 08:00+04','00001630-0000-4000-8000-000000000001',
  '00001630-0004-4000-8000-000000000001','00001630-0005-4000-8000-000000000001','finance-summary-settlement');

-- Cross-property linked deposit movements are persisted to test attribution
-- to the original receipt even when the event's property differs.
insert into app_private.rent_entries(id,owner_account_id,property_id,reservation_id,placement_id,kind,amount_minor,
  custodian,custodian_user_id,realtor_contact_id,original_entry_id,actor_id,occurred_at,operation_key)
select ('00001630-0008-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  '00001630-0002-4000-8000-000000000001',
  ('00001630-0003-4000-8000-'||lpad(property_no::text,12,'0'))::uuid,
  '00001630-0004-4000-8000-000000000001',
  ('00001630-0005-4000-8000-'||lpad(property_no::text,12,'0'))::uuid,
  kind::app_private.rent_kind,amount,
  case when n in (1,3,4,5) then 'realtor' else 'owner' end::app_private.custodian,
  case when n not in (1,3,4,5) then '00001630-0000-4000-8000-000000000001'::uuid end,
  case when n in (1,3,4,5) then '00001630-0006-4000-8000-000000000001'::uuid end,
  ('00001630-0008-4000-8000-'||lpad(original::text,12,'0'))::uuid,
  '00001630-0000-4000-8000-000000000001',occurred::timestamptz,'finance-summary-rent-'||n
from (values
 (1,1,'rent_receipt',10000,null,'2026-12-01 00:00+04'),
 (2,1,'rent_receipt',2000,null,'2026-11-30 23:59+04'),
 (3,1,'rent_refund',400,1,'2026-12-02 12:00+04'),
 (4,1,'reversal',100,3,'2026-12-03 12:00+04'),
 (5,1,'reversal',1000,1,'2026-12-02 18:00+04'),
 (6,1,'deposit_receipt',3000,null,'2026-11-30 12:00+04'),
 (7,2,'deposit_to_rent',600,6,'2026-12-02 12:00+04'),
 (8,2,'deposit_to_damage',500,6,'2026-12-02 12:00+04'),
 (9,2,'deposit_return',200,6,'2026-12-02 12:00+04'),
 (10,2,'reversal',50,9,'2026-12-03 12:00+04'),
 (11,2,'reversal',100,6,'2026-12-03 12:00+04'),
 (12,2,'rent_receipt',500,null,'2026-12-02 12:00+04'),
 (13,2,'rent_refund',100,7,'2026-12-02 12:00+04'),
 (14,1,'rent_receipt',250,null,'2026-12-04 00:00+04'),
 (15,1,'rent_refund',150,2,'2027-01-01 00:00+04'),
 (16,1,'reversal',50,15,'2027-01-02 00:00+04')
) entries(n,property_no,kind,amount,original,occurred);

insert into app_private.expenses(id,owner_account_id,category,total_minor,approval,expense_date) values
 ('00001630-0009-4000-8000-000000000001','00001630-0002-4000-8000-000000000001',
  'repair',120,'rejected','2026-12-02');
insert into app_private.expense_allocations(owner_account_id,property_id,expense_id,amount_minor) values
 ('00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0009-4000-8000-000000000001',120);
set constraints all immediate;
set constraints all deferred;

set local role authenticated;
set local request.jwt.claims='{"sub":"00001630-0000-4000-8000-000000000003","session_id":"00001630-0001-4000-8000-000000000003"}';
do $$
declare
  v_proposal jsonb;
begin
  begin
    perform api.get_property_finance_summary('00001630-0003-4000-8000-000000000001','2026-12-01','2026-12-04');
    raise exception 'daily manager read finance summary';
  exception when no_data_found then null; end;
  v_proposal := api.create_expense_proposal('{
    "category":"repair","amount_minor":1001,"occurred_on":"2026-12-01","allocations":[
      {"property_id":"00001630-0003-4000-8000-000000000001","amount_minor":501},
      {"property_id":"00001630-0003-4000-8000-000000000002","amount_minor":500}
    ]}','finance-summary-proposal');
  if v_proposal->>'approval' is distinct from 'proposed' then
    raise exception 'AT14 fixture did not produce a proposed expense';
  end if;
  perform set_config('eve.test.finance_expense',v_proposal->>'id',true);
end;
$$;

set local request.jwt.claims='{"sub":"00001630-0000-4000-8000-000000000001","session_id":"00001630-0001-4000-8000-000000000001"}';
do $$
declare
  v_a constant uuid := '00001630-0003-4000-8000-000000000001';
  v_b constant uuid := '00001630-0003-4000-8000-000000000002';
  v_expense uuid := current_setting('eve.test.finance_expense')::uuid;
  v_report jsonb;
begin
  v_report := api.get_property_finance_summary(v_a,'2026-12-01','2026-12-04');
  if v_report is distinct from jsonb_build_object(
    'property_id',v_a,'from','2026-12-01','to','2026-12-04','currency','AZN',
    'reservation_value_minor',0,'rent_collected_minor',8700,'refunds_minor',300,
    'approved_expenses_minor',0,'expense_paid_minor',0,'deposit_held_minor',1650,
    'commission_minor',900,'net_result_minor',-900
  ) then raise exception 'expense exclusion, historical cash, deposit or retained commission differs: %',v_report; end if;
  v_report := api.get_property_finance_summary(v_b,'2026-12-01','2026-12-04');
  if v_report is distinct from jsonb_build_object(
    'property_id',v_b,'from','2026-12-01','to','2026-12-04','currency','AZN',
    'reservation_value_minor',30000,'rent_collected_minor',400,'refunds_minor',100,
    'approved_expenses_minor',0,'expense_paid_minor',0,'deposit_held_minor',0,
    'commission_minor',3000,'net_result_minor',27000
  ) then raise exception 'target acquired noncash or earlier expense amounts: %',v_report; end if;

  begin
    perform api.get_property_finance_summary('00001630-0003-4000-8000-000000000003','2026-12-01','2026-12-04');
    raise exception 'foreign owner report was visible';
  exception when no_data_found then null; end;
  begin
    perform api.get_property_finance_summary(v_a,'2026-12-01','2026-12-01');
    raise exception 'empty report date span accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform api.get_property_finance_summary(v_a,'-infinity','2026-12-01');
    raise exception 'infinite report date span accepted';
  exception when invalid_parameter_value then null; end;

  perform api.decide_expense(v_expense,1,'approved',null,'finance-summary-approval');
  v_report := api.get_property_finance_summary(v_a,'2026-12-01','2026-12-04');
  if v_report->'approved_expenses_minor' is distinct from '501'::jsonb
     or v_report->'expense_paid_minor' is distinct from '0'::jsonb
     or v_report->'net_result_minor' is distinct from '-1401'::jsonb then
    raise exception 'A report did not recognize exactly its approved unpaid allocation: %',v_report;
  end if;
  v_report := api.get_property_finance_summary(v_b,'2026-12-01','2026-12-04');
  if v_report->'approved_expenses_minor' is distinct from '500'::jsonb
     or v_report->'expense_paid_minor' is distinct from '0'::jsonb
     or v_report->'net_result_minor' is distinct from '26500'::jsonb then
    raise exception 'B report did not recognize exactly its approved unpaid allocation: %',v_report;
  end if;

  perform api.record_expense_payment(v_expense,2,333,'2026-12-02',null,'finance-summary-payment1');
  if api.get_property_finance_summary(v_a,'2026-12-01','2026-12-03')->'expense_paid_minor' is distinct from '166'::jsonb
     or api.get_property_finance_summary(v_b,'2026-12-01','2026-12-03')->'expense_paid_minor' is distinct from '167'::jsonb then
    raise exception 'partial payment did not split conclusively across properties';
  end if;
  perform api.record_expense_payment(v_expense,3,668,'2026-12-03',null,'finance-summary-payment2');
  if api.get_property_finance_summary(v_a,'2026-12-03','2026-12-04')->'expense_paid_minor' is distinct from '335'::jsonb
     or api.get_property_finance_summary(v_b,'2026-12-03','2026-12-04')->'expense_paid_minor' is distinct from '333'::jsonb
     or api.get_property_finance_summary(v_a,'2026-12-01','2026-12-04')->'expense_paid_minor' is distinct from '501'::jsonb
     or api.get_property_finance_summary(v_b,'2026-12-01','2026-12-04')->'expense_paid_minor' is distinct from '500'::jsonb
     or api.get_property_finance_summary(v_a,'2026-12-01','2026-12-03')->'expense_paid_minor' is distinct from '166'::jsonb then
    raise exception 'payment period split did not conserve cents or crossed exclusive boundary';
  end if;

  v_report := api.get_property_finance_summary(v_a,'2027-01-01','2027-01-02');
  if v_report->'rent_collected_minor' is distinct from '-150'::jsonb
     or v_report->'refunds_minor' is distinct from '150'::jsonb
     or v_report->'deposit_held_minor' is distinct from '1650'::jsonb then
    raise exception 'refund-only period was clamped or omitted the carried held deposit: %',v_report;
  end if;
  v_report := api.get_property_finance_summary(v_a,'2027-01-02','2027-01-03');
  if v_report->'rent_collected_minor' is distinct from '50'::jsonb
     or v_report->'refunds_minor' is distinct from '-50'::jsonb then
    raise exception 'cross-period refund reversal lost its direction: %',v_report;
  end if;
end;
$$;

reset role;
update app_private.subscriptions set state='expired',current_end=now()-interval '1 day'
where property_id='00001630-0003-4000-8000-000000000001';

set local role authenticated;
set local request.jwt.claims='{"sub":"00001630-0000-4000-8000-000000000004","session_id":"00001630-0001-4000-8000-000000000004"}';
do $$
declare v_a constant uuid := '00001630-0003-4000-8000-000000000001';
begin
  if api.get_property_finance_summary(v_a,'2026-12-01','2026-12-04')->'approved_expenses_minor' is distinct from '501'::jsonb then
    raise exception 'assigned full manager lost the authorized share after expiry';
  end if;
  if jsonb_array_length(api.list_expenses(v_a)->'items')<>1
     or api.list_expenses(v_a)#>>'{items,0,id}' is distinct from '00001630-0009-4000-8000-000000000001' then
    raise exception 'aggregate access widened the shared expense details';
  end if;
  begin
    perform api.get_property_finance_summary('00001630-0003-4000-8000-000000000002','2026-12-01','2026-12-04');
    raise exception 'assigned full manager read the target property';
  exception when no_data_found then null; end;
end;
$$;

reset role;
update app_private.property_memberships set revoked_at=now()
where property_id='00001630-0003-4000-8000-000000000001'
  and user_id='00001630-0000-4000-8000-000000000004';

set local role authenticated;
do $$
begin
  begin
    perform api.get_property_finance_summary('00001630-0003-4000-8000-000000000001','2026-12-01','2026-12-04');
    raise exception 'revoked full manager read the report';
  exception when no_data_found then null; end;
end;
$$;
set local request.jwt.claims='{"sub":"00001630-0000-4000-8000-000000000001","session_id":"00001630-0001-4000-8000-000000000009"}';
do $$
begin
  begin
    perform api.get_property_finance_summary('00001630-0003-4000-8000-000000000001','2026-12-01','2026-12-04');
    raise exception 'inactive session read the report';
  exception when sqlstate '28000' then null; end;
end;
$$;
reset role;

-- A nearly full installment can leave multiple one-cent remainders. No
-- cent may be assigned to an exhausted share in the next installment.
set local role property_finance_reader;
do $$
begin
  if app_private.finance_remaining_expense_shares(array[1000,1,1]::numeric[],1002,1000)
       is distinct from array[2,0,0]::numeric[]
     or app_private.finance_remaining_expense_shares(array[2,0,0]::numeric[],2,1)
       is distinct from array[1,0,0]::numeric[] then
    raise exception 'residual payments were not conserved or used an exhausted share';
  end if;
end;
$$;
reset role;

-- Individually valid ledger amounts must not produce a lossy JSON total.
insert into app_private.rent_entries(owner_account_id,property_id,reservation_id,placement_id,kind,amount_minor,
  custodian,custodian_user_id,actor_id,occurred_at,operation_key)
select '00001630-0002-4000-8000-000000000001','00001630-0003-4000-8000-000000000001',
  '00001630-0004-4000-8000-000000000001','00001630-0005-4000-8000-000000000001',
  'rent_receipt',9007199254740991,'owner','00001630-0000-4000-8000-000000000001',
  '00001630-0000-4000-8000-000000000001','2027-02-01 00:00+04','finance-summary-safe-limit-'||n
from generate_series(1,2) n;
set local role authenticated;
set local request.jwt.claims='{"sub":"00001630-0000-4000-8000-000000000001","session_id":"00001630-0001-4000-8000-000000000001"}';
do $$
begin
  begin
    perform api.get_property_finance_summary('00001630-0003-4000-8000-000000000001','2027-02-01','2027-02-02');
    raise exception 'overflowing report was exposed to JSON';
  exception when numeric_value_out_of_range then
    if sqlerrm<>'finance_summary_out_of_range' then raise; end if;
  end;
end;
$$;
reset role;
set constraints all immediate;
rollback;
