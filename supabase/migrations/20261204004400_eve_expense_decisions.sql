-- EVE-016: decide a proposed expense without recording a payment.
create function app_private.expense_read_dto(p_id uuid, p_owner uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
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
      ))
  from app_private.expenses e
  where e.id=p_id and e.owner_account_id=p_owner
    and app_private.can_read_expense_header(e.id,e.owner_account_id);
$$;
revoke all on function app_private.expense_read_dto(uuid,uuid) from public,anon,authenticated;
grant execute on function app_private.expense_read_dto(uuid,uuid) to app_executor;

grant create on schema api to app_executor;
grant app_executor to current_user with set true, inherit false;
set role app_executor;
create or replace function api.list_expenses(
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
      select jsonb_agg(app_private.expense_read_dto(e.id,e.owner_account_id) order by e.expense_date desc,e.id desc) from page e
    ),'[]'::jsonb),
    'next_cursor',case when (select count(*) from candidates)>p_limit then (
      select to_char(expense_date,'YYYY-MM-DD')||'_'||id::text
      from page order by expense_date,id limit 1
    ) end
  ) into v_page;

  return v_page;
end;
$$;

reset role;
revoke app_executor from current_user;
revoke create on schema api from app_executor;

create function app_private.can_manage_expense(p_expense uuid, p_owner uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select app_private.can_read_expense_header(p_expense,p_owner)
    and exists (
      select 1 from app_private.expense_allocations a
      where a.expense_id=p_expense and a.owner_account_id=p_owner
    )
    and not exists (
      select 1 from app_private.expense_allocations a
      where a.expense_id=p_expense and a.owner_account_id=p_owner
        and not exists (
          select 1 from app_private.properties p
          join app_private.subscriptions s on s.property_id=p.id and s.owner_account_id=p.owner_account_id
          where p.id=a.property_id and p.owner_account_id=p_owner and p.archived_at is null
            and s.state in ('trialing','active') and s.current_end>statement_timestamp()
        )
    );
$$;
revoke all on function app_private.can_manage_expense(uuid,uuid) from public,anon,authenticated;
grant execute on function app_private.can_manage_expense(uuid,uuid) to app_executor;

grant update (approval, approved_by, version, updated_at) on app_private.expenses to app_executor;
create policy expenses_decision_update on app_private.expenses for update to app_executor
  using (app_private.can_manage_expense(id,owner_account_id))
  with check (app_private.can_manage_expense(id,owner_account_id) and payment_status='unpaid'
    and ((approval='approved' and approved_by=app_private.current_actor_id())
      or (approval='rejected' and approved_by is null)));

create policy idempotency_keys_expense_decision_read on app_private.idempotency_keys
  for select to app_executor using (actor_scope in (
    app_private.current_actor_id()::text||':approveExpense', app_private.current_actor_id()::text||':rejectExpense'
  ));
create policy idempotency_keys_expense_decision_insert on app_private.idempotency_keys
  for insert to app_executor with check (actor_scope in (
    app_private.current_actor_id()::text||':approveExpense', app_private.current_actor_id()::text||':rejectExpense'
  ));
create policy idempotency_keys_expense_decision_update on app_private.idempotency_keys
  for update to app_executor using (actor_scope in (
    app_private.current_actor_id()::text||':approveExpense', app_private.current_actor_id()::text||':rejectExpense'
  )) with check (actor_scope in (
    app_private.current_actor_id()::text||':approveExpense', app_private.current_actor_id()::text||':rejectExpense'
  ));

create policy audit_events_expense_decision_insert on app_private.audit_events
  for insert to app_executor with check (
    actor_user_id=app_private.current_actor_id() and actor_link_id is null and property_id is null
    and resource_type='expense' and capability='finance.manage'
    and app_private.can_manage_expense(resource_id,owner_account_id)
  );

grant create on schema api to app_executor;
create function api.decide_expense(
  p_expense_id uuid, p_expected_version bigint, p_decision text, p_reason text, p_idempotency_key text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := app_private.current_actor_id();
  v_now timestamptz;
  v_operation text;
  v_scope text;
  v_hash text;
  v_expense app_private.expenses%rowtype;
  v_previous app_private.idempotency_keys%rowtype;
begin
  if v_actor is null or not api.is_my_session_active() then
    raise exception using errcode='28000',message='active_session_required';
  end if;
  if p_expense_id is null or p_expected_version is null or p_expected_version not between 1 and 9007199254740991
     or p_decision is null or p_decision not in ('approved','rejected')
     or (p_decision='approved' and p_reason is not null)
     or (p_decision='rejected' and (p_reason is null or length(btrim(p_reason)) not between 1 and 500))
     or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception using errcode='22023',message='expense_decision_invalid';
  end if;

  select * into v_expense from app_private.expenses
    where id=p_expense_id and app_private.can_manage_expense(id,owner_account_id)
    for update;
  if not found then
    raise exception using errcode='42501',message='expense_finance_scope_required';
  end if;

  v_operation := case p_decision when 'approved' then 'approveExpense' else 'rejectExpense' end;
  v_scope := v_actor::text||':'||v_operation;
  v_hash := encode(extensions.digest(convert_to(
    jsonb_build_array(p_expense_id,p_expected_version,btrim(p_reason))::text,'UTF8'
  ),'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_scope||':'||p_idempotency_key,0));
  v_now := clock_timestamp();

  select * into v_previous from app_private.idempotency_keys
    where actor_scope=v_scope and key=p_idempotency_key for update;
  if found and v_previous.expires_at>v_now then
    if v_previous.operation_id<>v_operation or v_previous.request_hash<>v_hash
       or v_previous.result_id is distinct from p_expense_id then
      raise exception using errcode='23505',message='idempotency_key_payload_conflict';
    end if;
    return app_private.expense_read_dto(v_expense.id,v_expense.owner_account_id);
  end if;

  if v_expense.version<>p_expected_version or v_expense.approval<>'proposed'
      or v_expense.payment_status<>'unpaid' then
    raise exception using errcode='40001',message='expense_decision_conflict';
  end if;

  update app_private.expenses
    set approval=p_decision::app_private.expense_approval,
      approved_by=case when p_decision='approved' then v_actor else null end,
      version=version+1, updated_at=v_now
    where id=p_expense_id and owner_account_id=v_expense.owner_account_id
      and version=p_expected_version;
  if not found then
    raise exception using errcode='40001',message='expense_decision_conflict';
  end if;

  insert into app_private.audit_events(owner_account_id,actor_user_id,capability,resource_type,resource_id,
    request_id,redacted_diff,reason)
  values(v_expense.owner_account_id,v_actor,'finance.manage','expense',p_expense_id,gen_random_uuid()::text,
    jsonb_build_object('approval_from','proposed','approval_to',p_decision,'version',p_expected_version+1),btrim(p_reason));

  insert into app_private.idempotency_keys(actor_scope,key,request_hash,operation_id,response_status,result_id,created_at,expires_at)
    values(v_scope,p_idempotency_key,v_hash,v_operation,200,p_expense_id,v_now,v_now+interval '24 hours')
  on conflict (actor_scope,key) do update set request_hash=excluded.request_hash,operation_id=excluded.operation_id,
    response_status=excluded.response_status,result_id=excluded.result_id,created_at=excluded.created_at,expires_at=excluded.expires_at;

  return app_private.expense_read_dto(v_expense.id,v_expense.owner_account_id);
end;
$$;
revoke all on function api.decide_expense(uuid,bigint,text,text,text) from public,anon,authenticated;
grant execute on function api.decide_expense(uuid,bigint,text,text,text) to authenticated;
grant app_executor to current_user with set true, inherit false;
alter function api.decide_expense(uuid,bigint,text,text,text) owner to app_executor;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
