-- EVE-016.2: register a monthly expense draft schedule.
grant select, insert on app_private.recurring_expenses to app_executor;

create function app_private.can_manage_recurring_expense(p_property uuid, p_owner uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select app_private.has_property_capability(p_property,p_owner,'finance.read')
    and exists (
      select 1 from app_private.properties p
      join app_private.subscriptions s on s.property_id=p.id and s.owner_account_id=p.owner_account_id
      where p.id=p_property and p.owner_account_id=p_owner and p.archived_at is null
        and s.state in ('trialing','active') and s.current_end>statement_timestamp()
    );
$$;
revoke all on function app_private.can_manage_recurring_expense(uuid,uuid) from public,anon,authenticated;
grant execute on function app_private.can_manage_recurring_expense(uuid,uuid) to app_executor;

create policy recurring_expenses_actor_read on app_private.recurring_expenses
  for select to app_executor using (app_private.has_property_capability(property_id,owner_account_id,'finance.read'));
create policy recurring_expenses_actor_create on app_private.recurring_expenses
  for insert to app_executor with check (app_private.can_manage_recurring_expense(property_id,owner_account_id));
create policy idempotency_keys_recurring_read on app_private.idempotency_keys
  for select to app_executor using (actor_scope=app_private.current_actor_id()::text||':createRecurringExpense');
create policy idempotency_keys_recurring_insert on app_private.idempotency_keys
  for insert to app_executor with check (actor_scope=app_private.current_actor_id()::text||':createRecurringExpense');
create policy idempotency_keys_recurring_update on app_private.idempotency_keys
  for update to app_executor
  using (actor_scope=app_private.current_actor_id()::text||':createRecurringExpense')
  with check (actor_scope=app_private.current_actor_id()::text||':createRecurringExpense');

grant create on schema api to app_executor;
create function api.create_recurring_expense(
  p_property_id uuid, p_category text, p_day_of_month integer, p_fixed_minor bigint,
  p_title text, p_idempotency_key text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := app_private.current_actor_id();
  v_scope text := v_actor::text||':createRecurringExpense';
  v_owner uuid;
  v_now timestamptz;
  v_today date;
  v_month date;
  v_next date;
  v_title text := btrim(p_title);
  v_hash text;
  v_prior app_private.idempotency_keys%rowtype;
  v_row app_private.recurring_expenses%rowtype;
begin
  if v_actor is null or not api.is_my_session_active() then
    raise exception using errcode='28000',message='active_session_required';
  end if;
  if p_property_id is null or p_category is null or p_category not in
    ('utilities','building_service','cleaning','repair','purchase','consumables','other')
    or p_day_of_month is null or p_day_of_month not between 1 and 31
    or (p_fixed_minor is not null and p_fixed_minor not between 1 and 9007199254740991)
    or v_title is null or length(v_title) not between 1 and 160
    or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception using errcode='22023',message='recurring_expense_invalid';
  end if;

  select p.owner_account_id into v_owner from app_private.properties p
  where p.id=p_property_id and app_private.can_manage_recurring_expense(p.id,p.owner_account_id);
  if not found then
    raise exception using errcode='42501',message='recurring_expense_scope_required';
  end if;

  v_hash := encode(extensions.digest(convert_to(jsonb_build_array(
    p_property_id,p_category,p_day_of_month,p_fixed_minor,v_title
  )::text,'UTF8'),'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_scope||':'||p_idempotency_key,0));
  v_now := clock_timestamp();
  select * into v_prior from app_private.idempotency_keys
    where actor_scope=v_scope and key=p_idempotency_key for update;
  if found and v_prior.expires_at>v_now then
    if v_prior.operation_id<>'createRecurringExpense' or v_prior.request_hash<>v_hash then
      raise exception using errcode='23505',message='idempotency_key_payload_conflict';
    end if;
    select * into v_row from app_private.recurring_expenses
      where id=v_prior.result_id and property_id=p_property_id and owner_account_id=v_owner
        and app_private.can_manage_recurring_expense(property_id,owner_account_id);
    if not found then
      raise exception using errcode='42501',message='recurring_expense_scope_required';
    end if;
  else
    v_today := (v_now at time zone 'Asia/Baku')::date;
    v_month := date_trunc('month',v_today::timestamp)::date;
    v_next := least(v_month+(p_day_of_month-1),(v_month+interval '1 month - 1 day')::date);
    if v_next<v_today then
      v_month := (v_month+interval '1 month')::date;
      v_next := least(v_month+(p_day_of_month-1),(v_month+interval '1 month - 1 day')::date);
    end if;

    insert into app_private.recurring_expenses(owner_account_id,property_id,category,suggested_minor,day_of_month,next_date,note)
    values(v_owner,p_property_id,p_category::app_private.expense_category,p_fixed_minor,p_day_of_month,v_next,v_title)
    returning * into v_row;

    insert into app_private.idempotency_keys(actor_scope,key,request_hash,operation_id,response_status,result_id,created_at,expires_at)
    values(v_scope,p_idempotency_key,v_hash,'createRecurringExpense',201,v_row.id,v_now,v_now+interval '24 hours')
    on conflict (actor_scope,key) do update set request_hash=excluded.request_hash,operation_id=excluded.operation_id,
      response_status=excluded.response_status,result_id=excluded.result_id,created_at=excluded.created_at,expires_at=excluded.expires_at;
  end if;

  return jsonb_build_object('id',v_row.id,'property_id',v_row.property_id,'category',v_row.category,
    'day_of_month',v_row.day_of_month,'fixed_minor',v_row.suggested_minor,'title',v_row.note,
    'enabled',v_row.enabled,'version',v_row.version,'created_at',v_row.created_at,'updated_at',v_row.updated_at);
end;
$$;
revoke all on function api.create_recurring_expense(uuid,text,integer,bigint,text,text) from public,anon,authenticated;
grant execute on function api.create_recurring_expense(uuid,text,integer,bigint,text,text) to authenticated;
grant app_executor to current_user with set true, inherit false;
alter function api.create_recurring_expense(uuid,text,integer,bigint,text,text) owner to app_executor;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
