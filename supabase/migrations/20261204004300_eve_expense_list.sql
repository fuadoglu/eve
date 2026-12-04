-- EVE-016: Finance readers can list complete expenses, including ledger totals.
grant select on app_private.expense_payments to app_executor;
create policy expense_payments_finance_read on app_private.expense_payments
  for select to app_executor using (
    app_private.can_read_expense_header(expense_id,owner_account_id)
  );

create index expense_allocations_property_expense_idx
  on app_private.expense_allocations(property_id,expense_id);
create index expense_payments_expense_owner_idx
  on app_private.expense_payments(expense_id,owner_account_id);

grant create on schema api to app_executor;
create function api.list_expenses(
  p_property_id uuid, p_before_date date default null,
  p_before_id uuid default null, p_limit integer default 30
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_owner uuid;
  v_page jsonb;
begin
  if not api.is_my_session_active() then
    raise exception using errcode='28000', message='active_session_required';
  end if;
  if p_property_id is null or p_limit is null or p_limit not between 1 and 100
     or (p_before_date is null) <> (p_before_id is null) then
    raise exception using errcode='22023', message='invalid_expense_page';
  end if;

  select p.owner_account_id into v_owner from app_private.properties p
  where p.id=p_property_id and app_private.has_property_capability(p.id,p.owner_account_id,'finance.read');
  if not found then
    raise exception using errcode='42501', message='expense_finance_scope_required';
  end if;

  with candidates as materialized (
    select e.*
      from app_private.expense_allocations selected
      join app_private.expenses e on e.id=selected.expense_id and e.owner_account_id=selected.owner_account_id
      where selected.property_id=p_property_id and selected.owner_account_id=v_owner
        and app_private.can_read_expense_header(e.id,e.owner_account_id)
        and (p_before_date is null or (e.expense_date,e.id)<(p_before_date,p_before_id))
      order by e.expense_date desc,e.id desc
      limit p_limit+1
  ), page as (
    select * from candidates order by expense_date desc,id desc limit p_limit
  )
  select jsonb_build_object(
    'items',coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id',e.id,'category',e.category,'currency','AZN','amount_minor',e.total_minor,
        'allocations',(
          select jsonb_agg(jsonb_build_object('property_id',a.property_id,'amount_minor',a.amount_minor)
            order by a.property_id)
          from app_private.expense_allocations a
          where a.expense_id=e.id and a.owner_account_id=e.owner_account_id
        ),
        'approval',e.approval,'payment_status',e.payment_status,'paid_minor',coalesce((
          select sum(p.amount_minor) from app_private.expense_payments p
          where p.expense_id=e.id and p.owner_account_id=e.owner_account_id
        ),0),
        'receipt_media_ids',coalesce((
          select jsonb_agg(receipt.id order by receipt.id)
          from (
            select distinct m.id
            from app_private.media_bindings b
            join app_private.media_assets m
              on m.id=b.media_asset_id and m.owner_account_id=b.owner_account_id and m.property_id=b.property_id
            where b.expense_id=e.id and b.owner_account_id=e.owner_account_id
              and m.classification='private_receipt' and m.state='validated' and m.deleted_at is null
              and app_private.has_property_capability(b.property_id,b.owner_account_id,'finance.read')
            order by m.id limit 10
          ) receipt
        ),'[]'::jsonb),
        'occurred_on',e.expense_date,'due_on',e.due_date,'contact_id',e.contact_id,
        'task_id',e.source_task_id,'note',e.note,'version',e.version,
        'created_at',e.created_at,'updated_at',e.updated_at
      )) order by e.expense_date desc,e.id desc) from page e
    ),'[]'::jsonb),
    'next_cursor',case when (select count(*) from candidates)>p_limit then (
      select to_char(expense_date,'YYYY-MM-DD')||'_'||id::text
      from page order by expense_date,id limit 1
    ) end
  ) into v_page;

  return v_page;
end;
$$;
revoke all on function api.list_expenses(uuid,date,uuid,integer) from public, anon, authenticated;
grant execute on function api.list_expenses(uuid,date,uuid,integer) to authenticated;
grant app_executor to current_user with set true, inherit false;
alter function api.list_expenses(uuid,date,uuid,integer) owner to app_executor;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
