-- UI06/F06 property eligibility and role labels.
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
set local request.jwt.claims = '{"sub":"f9000000-0000-0000-0000-000000000081","session_id":"f9100000-0000-0000-0000-000000000081","iat":1800000000}';
do $$ begin
  if (select array_agg(id order by id) from api.list_expense_property_options()) is distinct from array[
    'f9300000-0000-4000-8000-000000000081'::uuid,'f9300000-0000-4000-8000-000000000082'::uuid]
    or exists (select 1 from api.list_expense_property_options() where not can_approve)
    or (select count(*) from api.list_expense_property_options('f9300000-0000-4000-8000-000000000081'))<>1 then
    raise exception 'owner options must be paginated and exclude foreign, archived, expired and draft homes';
  end if;
end $$;

set local request.jwt.claims = '{"sub":"f9000000-0000-0000-0000-000000000083","session_id":"f9100000-0000-0000-0000-000000000083","iat":1800000000}';
do $$ begin
  if (select count(*) from api.list_expense_property_options())<>1
     or not exists (select 1 from api.list_expense_property_options()
       where can_approve and id='f9300000-0000-4000-8000-000000000081') then
    raise exception 'full manager option escaped assignment or lost approval capability';
  end if;
end $$;
set local request.jwt.claims = '{"sub":"f9000000-0000-0000-0000-000000000084","session_id":"f9100000-0000-0000-0000-000000000084","iat":1800000000}';
do $$ begin
  if (select count(*) from api.list_expense_property_options())<>1
     or not exists (select 1 from api.list_expense_property_options()
       where not can_approve and id='f9300000-0000-4000-8000-000000000081') then
    raise exception 'daily manager option escaped assignment or gained approval capability';
  end if;
end $$;
set local request.jwt.claims = '{}';
do $$ begin
  begin
    perform api.list_expense_property_options();
    raise exception 'inactive session returned expense options';
  exception when sqlstate '28000' then null;
  end;
end $$;
rollback;
