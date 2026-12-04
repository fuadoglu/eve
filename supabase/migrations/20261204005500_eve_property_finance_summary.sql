-- EVE-016.3 / D56: read-only, property-scoped FinanceSummary.
-- Expense detail still requires finance access to every allocation. This
-- separate role reads only the columns needed for the authorized aggregate.
create role property_finance_reader nologin nobypassrls noinherit;
grant usage on schema app_private to property_finance_reader;
grant usage on type app_private.reservation_state,app_private.rent_kind,app_private.expense_approval
  to property_finance_reader;
grant select (id,owner_account_id,property_id,check_in,state,total_minor)
  on app_private.reservations to property_finance_reader;
grant select (owner_account_id,reservation_id,earned_minor)
  on app_private.realtor_accounts to property_finance_reader;
grant select (id,owner_account_id,property_id,kind,amount_minor,original_entry_id,occurred_at)
  on app_private.rent_entries to property_finance_reader;
grant select (id,owner_account_id,approval,expense_date)
  on app_private.expenses to property_finance_reader;
grant select (owner_account_id,expense_id,property_id,amount_minor)
  on app_private.expense_allocations to property_finance_reader;
grant select (id,owner_account_id,expense_id,amount_minor,occurred_at,created_at)
  on app_private.expense_payments to property_finance_reader;

create policy reservations_finance_summary_read on app_private.reservations
  for select to property_finance_reader using (true);
create policy realtor_accounts_finance_summary_read on app_private.realtor_accounts
  for select to property_finance_reader using (true);
create policy rent_entries_finance_summary_read on app_private.rent_entries
  for select to property_finance_reader using (true);
create policy expenses_finance_summary_read on app_private.expenses
  for select to property_finance_reader using (approval='approved');
create policy expense_allocations_finance_summary_read on app_private.expense_allocations
  for select to property_finance_reader using (true);
create policy expense_payments_finance_summary_read on app_private.expense_payments
  for select to property_finance_reader using (true);

create index rent_entries_finance_summary_source_idx
  on app_private.rent_entries(owner_account_id,original_entry_id)
  where original_entry_id is not null;

grant create on schema app_private to property_finance_reader;
grant property_finance_reader to current_user with set true, inherit false;
set role property_finance_reader;

-- Apportion one recorded payment among the outstanding shares. The residual
-- is smaller than the number of shares with spare capacity. Give one cent to
-- each eligible share, beginning with the last property ID in stable order.
create function app_private.finance_remaining_expense_shares(
  p_remaining numeric[],p_total_remaining numeric,p_paid bigint
)
returns numeric[] language sql immutable security invoker set search_path='' as $$
  with parts as (
    select ordinal,balance,div(p_paid::numeric*balance,p_total_remaining) as paid
    from unnest(p_remaining) with ordinality as shares(balance,ordinal)
  ), ranked as (
    select ordinal,balance,paid,sum(paid) over () as allocated,
      count(*) filter (where balance>paid) over (
        order by ordinal desc rows between unbounded preceding and current row
      ) as residual_order
    from parts
  )
  select array_agg(balance-paid-case
    when balance>paid and residual_order<=p_paid-allocated then 1 else 0 end order by ordinal)
  from ranked;
$$;

-- Use prior installments to determine the amount still outstanding for every
-- share at the start of each observed payment. Only the requested property's
-- portion of payments inside the requested interval enters the report.
create function app_private.finance_paid_property_share(
  p_property_id uuid,p_owner_account_id uuid,p_from timestamptz,p_to timestamptz
)
returns numeric language plpgsql stable security invoker set search_path='' as $$
declare
  v_expense record;
  v_payment record;
  v_remaining numeric[];
  v_total_remaining numeric;
  v_selected_before numeric;
  v_selected_index integer;
  v_paid numeric := 0;
begin
  for v_expense in
    select e.id from app_private.expense_allocations selected
    join app_private.expenses e on e.id=selected.expense_id and e.owner_account_id=selected.owner_account_id
    where selected.property_id=p_property_id and selected.owner_account_id=p_owner_account_id
      and e.approval='approved' and exists (
        select 1 from app_private.expense_payments p
        where p.expense_id=e.id and p.owner_account_id=e.owner_account_id
          and p.occurred_at>=p_from and p.occurred_at<p_to
      )
  loop
    select array_agg(a.amount_minor::numeric order by a.property_id),sum(a.amount_minor),
      array_position(array_agg(a.property_id order by a.property_id),p_property_id)
    into v_remaining,v_total_remaining,v_selected_index
    from app_private.expense_allocations a
    where a.expense_id=v_expense.id and a.owner_account_id=p_owner_account_id;

    for v_payment in
      select p.amount_minor,p.occurred_at from app_private.expense_payments p
      where p.expense_id=v_expense.id and p.owner_account_id=p_owner_account_id and p.occurred_at<p_to
      order by p.occurred_at,p.created_at,p.id
    loop
      if v_payment.amount_minor>v_total_remaining then
        raise exception using errcode='22003',message='finance_summary_out_of_range';
      end if;
      v_selected_before := v_remaining[v_selected_index];
      v_remaining := app_private.finance_remaining_expense_shares(v_remaining,v_total_remaining,v_payment.amount_minor);
      v_total_remaining := v_total_remaining-v_payment.amount_minor;
      if v_payment.occurred_at>=p_from then
        v_paid := v_paid+v_selected_before-v_remaining[v_selected_index];
      end if;
    end loop;
  end loop;
  return v_paid;
end;
$$;

create function app_private.aggregate_property_finance(
  p_property_id uuid,p_owner_account_id uuid,p_from date,p_to date
)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_from_at timestamptz;
  v_to_at timestamptz;
  v_reserved numeric;
  v_collected numeric;
  v_refunds numeric;
  v_expenses numeric;
  v_paid numeric;
  v_deposit numeric;
  v_commission numeric;
  v_net numeric;
  v_safe_limit constant numeric := 9007199254740991;
begin
  v_from_at := p_from::timestamp at time zone 'Asia/Baku';
  v_to_at := p_to::timestamp at time zone 'Asia/Baku';

  select coalesce(sum(r.total_minor) filter (where r.state in ('confirmed','checked_in','completed')),0),
    coalesce(sum(c.earned_minor),0)
  into v_reserved,v_commission
  from app_private.reservations r
  left join app_private.realtor_accounts c on c.reservation_id=r.id and c.owner_account_id=r.owner_account_id
  where r.property_id=p_property_id and r.owner_account_id=p_owner_account_id and r.check_in>=p_from and r.check_in<p_to
    and r.state in ('confirmed','checked_in','completed','cancelled','no_show');

  -- Scope cash by the event's immutable property. The source identifies the
  -- direction of a reversal. Deposit reallocations and realtor settlements
  -- do not create a second cash receipt.
  select
    coalesce(sum(case
      when e.kind='rent_receipt' or (e.kind='reversal' and src.kind='rent_refund') then e.amount_minor
      when e.kind='rent_refund' or (e.kind='reversal' and src.kind='rent_receipt') then -e.amount_minor end),0),
    coalesce(sum(case
      when e.kind='rent_refund' then e.amount_minor
      when e.kind='reversal' and src.kind='rent_refund' then -e.amount_minor end),0)
  into v_collected,v_refunds
  from app_private.rent_entries e
  left join app_private.rent_entries src on src.id=e.original_entry_id and src.owner_account_id=e.owner_account_id
  where e.property_id=p_property_id and e.owner_account_id=p_owner_account_id and e.occurred_at>=v_from_at and e.occurred_at<v_to_at
    and e.kind in ('rent_receipt','rent_refund','reversal');

  -- Held deposit is a position at the exclusive end of the period. Follow
  -- source receipts and their descendants, including outflows in other homes.
  with receipts as materialized (
    select e.id,e.amount_minor from app_private.rent_entries e
    where e.property_id=p_property_id and e.owner_account_id=p_owner_account_id
      and e.kind='deposit_receipt' and e.occurred_at<v_to_at
  ), deductions as materialized (
    select e.id,e.kind,e.amount_minor,e.occurred_at from receipts r
    join app_private.rent_entries e on e.original_entry_id=r.id and e.owner_account_id=p_owner_account_id
    where e.kind in ('deposit_return','deposit_to_rent','deposit_to_damage','reversal')
  )
  select coalesce((select sum(r.amount_minor) from receipts r),0)
    - coalesce((select sum(d.amount_minor) from deductions d where d.occurred_at<v_to_at),0)
    + coalesce((select sum(e.amount_minor) from deductions d
      join app_private.rent_entries e on e.original_entry_id=d.id and e.owner_account_id=p_owner_account_id
      where d.kind<>'reversal' and e.kind='reversal' and e.occurred_at<v_to_at),0)
  into v_deposit;

  select coalesce(sum(a.amount_minor),0) into v_expenses
  from app_private.expense_allocations a
  join app_private.expenses e on e.id=a.expense_id and e.owner_account_id=a.owner_account_id
  where a.property_id=p_property_id and a.owner_account_id=p_owner_account_id and e.approval='approved'
    and e.expense_date>=p_from and e.expense_date<p_to;
  v_paid := app_private.finance_paid_property_share(p_property_id,p_owner_account_id,v_from_at,v_to_at);
  v_net := v_reserved-v_expenses-v_commission;

  if v_deposit<0 or greatest(v_reserved,abs(v_collected),abs(v_refunds),v_expenses,v_paid,
      v_deposit,v_commission,abs(v_net))>v_safe_limit then
    raise exception using errcode='22003',message='finance_summary_out_of_range';
  end if;

  return jsonb_build_object(
    'property_id',p_property_id,'from',p_from,'to',p_to,'currency','AZN',
    'reservation_value_minor',v_reserved,'rent_collected_minor',v_collected,'refunds_minor',v_refunds,
    'approved_expenses_minor',v_expenses,'expense_paid_minor',v_paid,'deposit_held_minor',v_deposit,
    'commission_minor',v_commission,'net_result_minor',v_net
  );
end;
$$;

revoke all on function app_private.finance_remaining_expense_shares(numeric[],numeric,bigint),
  app_private.finance_paid_property_share(uuid,uuid,timestamptz,timestamptz),
  app_private.aggregate_property_finance(uuid,uuid,date,date) from public,anon,authenticated,service_role;
grant execute on function app_private.aggregate_property_finance(uuid,uuid,date,date) to app_executor;

reset role;
revoke property_finance_reader from current_user;
revoke create on schema app_private from property_finance_reader;

grant create on schema api to app_executor;
grant app_executor to current_user with set true,inherit false;
set role app_executor;

create function api.get_property_finance_summary(p_property_id uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_owner uuid;
begin
  if not api.is_my_session_active() then
    raise exception using errcode='28000',message='active_session_required';
  end if;
  if p_from is null or p_to is null or p_to<=p_from
     or p_from<date '0001-01-01' or p_to>date '9999-12-31' then
    raise exception using errcode='22023',message='invalid_finance_period';
  end if;
  select p.owner_account_id into v_owner from app_private.properties p
  where p.id=p_property_id and app_private.has_property_capability(p.id,p.owner_account_id,'finance.read');
  if not found then
    raise exception using errcode='P0002',message='finance_property_not_found';
  end if;
  return app_private.aggregate_property_finance(p_property_id,v_owner,p_from,p_to);
end;
$$;
revoke all on function api.get_property_finance_summary(uuid,date,date)
  from public,anon,authenticated,service_role;
grant execute on function api.get_property_finance_summary(uuid,date,date) to authenticated;

reset role;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
