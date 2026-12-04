-- AT14 read path: full allocation visibility, read-only entitlement and ledger total.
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


insert into app_private.expenses(id,owner_account_id,category,total_minor,approval,payment_status,
    expense_date,submitted_by,approved_by,note) values
 ('f9500000-0000-4000-8000-000000000001','f9200000-0000-0000-0000-000000000081','cleaning',1001,'approved','partial',
    '2026-12-01','f9000000-0000-0000-0000-000000000081','f9000000-0000-0000-0000-000000000081','Shared private note'),
 ('f9500000-0000-4000-8000-000000000002','f9200000-0000-0000-0000-000000000081','repair',100,'proposed','unpaid',
    '2026-12-01','f9000000-0000-0000-0000-000000000084',null,null);
insert into app_private.expense_allocations(owner_account_id,property_id,expense_id,amount_minor) values
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','f9500000-0000-4000-8000-000000000001',501),
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000082','f9500000-0000-4000-8000-000000000001',500),
 ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081','f9500000-0000-4000-8000-000000000002',100);
insert into app_private.expense_payments(owner_account_id,expense_id,amount_minor,occurred_at,actor_id,operation_key) values
 ('f9200000-0000-0000-0000-000000000081','f9500000-0000-4000-8000-000000000001',350,now(),'f9000000-0000-0000-0000-000000000081','list-payment-a'),
 ('f9200000-0000-0000-0000-000000000081','f9500000-0000-4000-8000-000000000001',150,now(),'f9000000-0000-0000-0000-000000000081','list-payment-b');
insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state,sha256)
values ('f9600000-0000-4000-8000-000000000001','f9200000-0000-0000-0000-000000000081',
 'f9300000-0000-4000-8000-000000000081','private_receipt','eve-private-receipt','expense-list-receipt','image/png',50,'validated',repeat('a',64));
insert into app_private.media_bindings(owner_account_id,property_id,media_asset_id,expense_id)
values ('f9200000-0000-0000-0000-000000000081','f9300000-0000-4000-8000-000000000081',
 'f9600000-0000-4000-8000-000000000001','f9500000-0000-4000-8000-000000000001');
update app_private.subscriptions set state='expired',current_end=now()-interval '1 day'
where property_id='f9300000-0000-4000-8000-000000000081';
set constraints all immediate;

set local role authenticated;
set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000081","session_id":"f9100000-0000-0000-0000-000000000081","iat":1800000000}';
do $$ declare first_page jsonb; next_page jsonb; item jsonb;
begin
  first_page := api.list_expenses('f9300000-0000-4000-8000-000000000081',p_limit=>1);
  if first_page->>'next_cursor' is distinct from '2026-12-01_f9500000-0000-4000-8000-000000000002'
     or jsonb_array_length(first_page->'items') is distinct from 1
     or first_page#>>'{items,0,id}' is distinct from 'f9500000-0000-4000-8000-000000000002' then
    raise exception 'first expense page on expired property is wrong';
  end if;
  next_page := api.list_expenses('f9300000-0000-4000-8000-000000000081','2026-12-01','f9500000-0000-4000-8000-000000000002',1);
  item := next_page#>'{items,0}';
  if next_page->'next_cursor' is distinct from 'null'::jsonb
     or item->>'paid_minor' is distinct from '500'
     or item->>'payment_status' is distinct from 'partial'
     or jsonb_array_length(item->'allocations') is distinct from 2
     or item#>>'{receipt_media_ids,0}' is distinct from 'f9600000-0000-4000-8000-000000000001'
     or item ?| array['owner_account_id','submitted_by','approved_by','object_key'] then
    raise exception 'expense total, receipts, DTO scope or pagination is wrong';
  end if;
end $$;

set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000083","session_id":"f9100000-0000-0000-0000-000000000083","iat":1800000000}';
do $$ declare result jsonb; begin
  result := api.list_expenses('f9300000-0000-4000-8000-000000000081');
  if jsonb_array_length(result->'items') is distinct from 1
     or result#>>'{items,0,id}' is distinct from 'f9500000-0000-4000-8000-000000000002' then
    raise exception 'manager with partial scope saw the shared expense';
  end if;
  begin
    perform api.list_expenses('f9300000-0000-4000-8000-000000000083');
    raise exception 'foreign property was readable';
  exception when insufficient_privilege then null;
  end;
end $$;

set local request.jwt.claims='{"sub":"f9000000-0000-0000-0000-000000000084","session_id":"f9100000-0000-0000-0000-000000000084","iat":1800000000}';
do $$ begin
  begin
    perform api.list_expenses('f9300000-0000-4000-8000-000000000081');
    raise exception 'daily manager was allowed to list finance data';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
