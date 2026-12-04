-- EVE-016: append actual payments and derive the expense payment state under its row lock.
alter table app_private.expense_payments add column note varchar(2000);
grant insert on app_private.expense_payments to app_executor;
grant update (payment_status) on app_private.expenses to app_executor;

create policy expenses_payment_update on app_private.expenses for update to app_executor
  using (approval='approved' and app_private.can_manage_expense(id,owner_account_id))
  with check (approval='approved' and payment_status in ('partial','paid')
    and app_private.can_manage_expense(id,owner_account_id));

create policy expense_payments_actor_insert on app_private.expense_payments for insert to app_executor
  with check (actor_id=app_private.current_actor_id()
    and app_private.can_manage_expense(expense_id,owner_account_id)
    and exists (
      select 1 from app_private.expenses e
      where e.id=expense_id and e.owner_account_id=expense_payments.owner_account_id
        and e.approval='approved'
    ));

create policy idempotency_keys_expense_payment_read on app_private.idempotency_keys
  for select to app_executor using (actor_scope=app_private.current_actor_id()::text||':recordExpensePayment');
create policy idempotency_keys_expense_payment_insert on app_private.idempotency_keys
  for insert to app_executor with check (actor_scope=app_private.current_actor_id()::text||':recordExpensePayment');
create policy idempotency_keys_expense_payment_update on app_private.idempotency_keys
  for update to app_executor
  using (actor_scope=app_private.current_actor_id()::text||':recordExpensePayment')
  with check (actor_scope=app_private.current_actor_id()::text||':recordExpensePayment');

grant create on schema api to app_executor;
create function api.record_expense_payment(
  p_expense_id uuid, p_expected_version bigint, p_amount_minor bigint,
  p_occurred_on date, p_note text, p_idempotency_key text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := app_private.current_actor_id();
  v_scope text := v_actor::text||':recordExpensePayment';
  v_now timestamptz;
  v_hash text;
  v_operation_key text;
  v_expense app_private.expenses%rowtype;
  v_previous app_private.idempotency_keys%rowtype;
  v_paid numeric;
  v_note text := nullif(btrim(p_note),'');
begin
  if v_actor is null or not api.is_my_session_active() then
    raise exception using errcode='28000',message='active_session_required';
  end if;
  if p_expense_id is null or p_expected_version is null or p_expected_version not between 1 and 9007199254740991
     or p_amount_minor is null or p_amount_minor not between 1 and 9007199254740991
     or p_occurred_on is null or not isfinite(p_occurred_on)
     or p_occurred_on not between date '0001-01-01' and date '9999-12-31'
     or length(p_note)>2000
     or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception using errcode='22023',message='expense_payment_invalid';
  end if;

  select * into v_expense from app_private.expenses
    where id=p_expense_id and app_private.can_manage_expense(id,owner_account_id)
    for update;
  if not found then
    raise exception using errcode='42501',message='expense_finance_scope_required';
  end if;

  v_hash := encode(extensions.digest(convert_to(
    jsonb_build_array(p_expense_id,p_expected_version,p_amount_minor,to_char(p_occurred_on,'YYYY-MM-DD'),v_note)::text,'UTF8'
  ),'sha256'),'hex');
  v_operation_key := encode(extensions.digest(convert_to(v_scope||':'||p_idempotency_key,'UTF8'),'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_scope||':'||p_idempotency_key,0));
  v_now := clock_timestamp();

  select * into v_previous from app_private.idempotency_keys
    where actor_scope=v_scope and key=p_idempotency_key for update;
  if found and v_previous.expires_at>v_now then
    if v_previous.operation_id<>'recordExpensePayment' or v_previous.request_hash<>v_hash
       or v_previous.result_id is distinct from p_expense_id then
      raise exception using errcode='23505',message='idempotency_key_payload_conflict';
    end if;
    return app_private.expense_read_dto(v_expense.id,v_expense.owner_account_id);
  end if;

  if v_expense.version<>p_expected_version or v_expense.approval<>'approved' then
    raise exception using errcode='40001',message='expense_payment_conflict';
  end if;
  select coalesce(sum(amount_minor),0) into v_paid from app_private.expense_payments
    where expense_id=v_expense.id and owner_account_id=v_expense.owner_account_id;
  if v_paid+p_amount_minor>v_expense.total_minor then
    raise exception using errcode='22023',message='expense_payment_exceeds_balance';
  end if;

  insert into app_private.expense_payments(owner_account_id,expense_id,amount_minor,occurred_at,actor_id,operation_key,note)
    values(v_expense.owner_account_id,v_expense.id,p_amount_minor,
      (p_occurred_on+time '12:00') at time zone 'Asia/Baku',v_actor,v_operation_key,v_note);

  update app_private.expenses
    set payment_status=case when v_paid+p_amount_minor=v_expense.total_minor then 'paid'::app_private.expense_payment
      else 'partial'::app_private.expense_payment end,
      version=version+1, updated_at=v_now
    where id=p_expense_id and owner_account_id=v_expense.owner_account_id and version=p_expected_version;
  if not found then
    raise exception using errcode='40001',message='expense_payment_conflict';
  end if;

  insert into app_private.audit_events(owner_account_id,actor_user_id,capability,resource_type,resource_id,
    request_id,redacted_diff)
  values(v_expense.owner_account_id,v_actor,'finance.manage','expense',p_expense_id,gen_random_uuid()::text,
    jsonb_build_object('payment_added_minor',p_amount_minor,'paid_minor',v_paid+p_amount_minor,'version',p_expected_version+1));

  insert into app_private.idempotency_keys(actor_scope,key,request_hash,operation_id,response_status,result_id,created_at,expires_at)
    values(v_scope,p_idempotency_key,v_hash,'recordExpensePayment',201,p_expense_id,v_now,v_now+interval '24 hours')
  on conflict (actor_scope,key) do update set request_hash=excluded.request_hash,operation_id=excluded.operation_id,
    response_status=excluded.response_status,result_id=excluded.result_id,created_at=excluded.created_at,expires_at=excluded.expires_at;

  return app_private.expense_read_dto(v_expense.id,v_expense.owner_account_id);
end;
$$;
revoke all on function api.record_expense_payment(uuid,bigint,bigint,date,text,text) from public,anon,authenticated;
grant execute on function api.record_expense_payment(uuid,bigint,bigint,date,text,text) to authenticated;
grant app_executor to current_user with set true, inherit false;
alter function api.record_expense_payment(uuid,bigint,bigint,date,text,text) owner to app_executor;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
