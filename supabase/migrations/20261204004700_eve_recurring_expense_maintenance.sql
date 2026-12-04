-- EVE-016.2: read and update a monthly draft plan without recording an expense.
grant update (category,suggested_minor,day_of_month,next_date,enabled,note,version,updated_at)
  on app_private.recurring_expenses to app_executor;
create policy recurring_expenses_actor_update on app_private.recurring_expenses
  for update to app_executor
  using (app_private.can_manage_recurring_expense(property_id,owner_account_id))
  with check (app_private.can_manage_recurring_expense(property_id,owner_account_id));
create policy idempotency_keys_recurring_patch_read on app_private.idempotency_keys
  for select to app_executor using (actor_scope=app_private.current_actor_id()::text||':updateRecurringExpense');
create policy idempotency_keys_recurring_patch_insert on app_private.idempotency_keys
  for insert to app_executor with check (actor_scope=app_private.current_actor_id()::text||':updateRecurringExpense');
create policy idempotency_keys_recurring_patch_update on app_private.idempotency_keys
  for update to app_executor
  using (actor_scope=app_private.current_actor_id()::text||':updateRecurringExpense')
  with check (actor_scope=app_private.current_actor_id()::text||':updateRecurringExpense');

create function app_private.recurring_expense_dto(p app_private.recurring_expenses)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('id',p.id,'property_id',p.property_id,'category',p.category,
    'day_of_month',p.day_of_month,'fixed_minor',p.suggested_minor,'title',p.note,
    'enabled',p.enabled,'version',p.version,'created_at',p.created_at,'updated_at',p.updated_at);
$$;
revoke all on function app_private.recurring_expense_dto(app_private.recurring_expenses) from public,anon,authenticated;
grant execute on function app_private.recurring_expense_dto(app_private.recurring_expenses) to app_executor;

grant create on schema api to app_executor;
create function api.list_recurring_expense_plans(p_property_id uuid,p_after_id uuid default null)
returns setof jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not api.is_my_session_active() then
    raise exception using errcode='28000',message='active_session_required';
  end if;
  if not exists (
    select 1 from app_private.properties p where p.id=p_property_id
      and app_private.can_manage_recurring_expense(p.id,p.owner_account_id)
  ) then
    raise exception using errcode='42501',message='recurring_expense_scope_required';
  end if;
  return query select app_private.recurring_expense_dto(r)
    from app_private.recurring_expenses r
    where r.property_id=p_property_id and (p_after_id is null or r.id>p_after_id)
    order by r.id limit 31;
end;
$$;

create function api.update_recurring_expense(p_id uuid,p_patch jsonb,p_idempotency_key text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := app_private.current_actor_id();
  v_scope text := v_actor::text||':updateRecurringExpense';
  v_hash text;
  v_now timestamptz;
  v_today date;
  v_month date;
  v_next date;
  v_expected bigint;
  v_day integer;
  v_enabled boolean;
  v_patch jsonb := p_patch;
  v_plan app_private.recurring_expenses%rowtype;
  v_prior app_private.idempotency_keys%rowtype;
begin
  if v_actor is null or not api.is_my_session_active() then
    raise exception using errcode='28000',message='active_session_required';
  end if;
  if p_id is null or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$'
    or jsonb_typeof(p_patch) is distinct from 'object'
    or p_patch-array['expected_version','category','day_of_month','fixed_minor','title','enabled']<>'{}'::jsonb
    or p_patch-'expected_version'='{}'::jsonb
    or jsonb_typeof(p_patch->'expected_version') is distinct from 'number'
    or p_patch->>'expected_version' !~ '^[1-9][0-9]{0,15}$'
    or (p_patch->>'expected_version')::numeric>9007199254740991
    or (p_patch ? 'category' and (jsonb_typeof(p_patch->'category') is distinct from 'string'
      or p_patch->>'category' not in ('utilities','building_service','cleaning','repair','purchase','consumables','other')))
    or (p_patch ? 'day_of_month' and (jsonb_typeof(p_patch->'day_of_month') is distinct from 'number'
      or p_patch->>'day_of_month' !~ '^([1-9]|[12][0-9]|3[01])$'))
    or (p_patch ? 'fixed_minor' and jsonb_typeof(p_patch->'fixed_minor')<>'null' and
      (jsonb_typeof(p_patch->'fixed_minor')<>'number' or p_patch->>'fixed_minor' !~ '^[1-9][0-9]{0,15}$'
        or (p_patch->>'fixed_minor')::numeric>9007199254740991))
    or (p_patch ? 'title' and (jsonb_typeof(p_patch->'title') is distinct from 'string'
      or length(btrim(p_patch->>'title')) not between 1 and 160))
    or (p_patch ? 'enabled' and jsonb_typeof(p_patch->'enabled')<>'boolean') then
    raise exception using errcode='22023',message='recurring_expense_patch_invalid';
  end if;
  v_expected := (p_patch->>'expected_version')::bigint;
  if p_patch ? 'title' then
    v_patch := jsonb_set(p_patch,'{title}',to_jsonb(btrim(p_patch->>'title')));
  end if;

  select * into v_plan from app_private.recurring_expenses where id=p_id
    and app_private.can_manage_recurring_expense(property_id,owner_account_id) for update;
  if not found then
    raise exception using errcode='42501',message='recurring_expense_scope_required';
  end if;
  v_hash := encode(extensions.digest(convert_to(jsonb_build_array(p_id,v_patch)::text,'UTF8'),'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_scope||':'||p_idempotency_key,0));
  v_now := clock_timestamp();
  select * into v_prior from app_private.idempotency_keys
    where actor_scope=v_scope and key=p_idempotency_key for update;
  if found and v_prior.expires_at>v_now then
    if v_prior.operation_id<>'updateRecurringExpense' or v_prior.result_id is distinct from p_id
      or v_prior.request_hash<>v_hash then
      raise exception using errcode='23505',message='idempotency_key_payload_conflict';
    end if;
    return app_private.recurring_expense_dto(v_plan);
  end if;
  if v_expected<>v_plan.version then
    raise exception using errcode='40001',message='recurring_expense_version_conflict';
  end if;

  v_day := coalesce((v_patch->>'day_of_month')::integer,v_plan.day_of_month);
  v_enabled := coalesce((v_patch->>'enabled')::boolean,v_plan.enabled);
  v_next := v_plan.next_date;
  if v_day<>v_plan.day_of_month or (v_enabled and not v_plan.enabled) then
    v_today := (v_now at time zone 'Asia/Baku')::date;
    v_month := date_trunc('month',v_today::timestamp)::date;
    v_next := least(v_month+(v_day-1),(v_month+interval '1 month - 1 day')::date);
    if v_next<v_today then
      v_month := (v_month+interval '1 month')::date;
      v_next := least(v_month+(v_day-1),(v_month+interval '1 month - 1 day')::date);
    end if;
  end if;

  update app_private.recurring_expenses
    set category=coalesce((v_patch->>'category')::app_private.expense_category,v_plan.category),
      day_of_month=v_day,next_date=v_next,enabled=v_enabled,
      suggested_minor=case when v_patch ? 'fixed_minor' then (v_patch->>'fixed_minor')::bigint else v_plan.suggested_minor end,
      note=coalesce(v_patch->>'title',v_plan.note),version=version+1,updated_at=v_now
    where id=p_id and owner_account_id=v_plan.owner_account_id and version=v_expected returning * into v_plan;
  if not found then
    raise exception using errcode='40001',message='recurring_expense_version_conflict';
  end if;
  insert into app_private.idempotency_keys(actor_scope,key,request_hash,operation_id,response_status,result_id,created_at,expires_at)
  values(v_scope,p_idempotency_key,v_hash,'updateRecurringExpense',200,p_id,v_now,v_now+interval '24 hours')
  on conflict (actor_scope,key) do update set request_hash=excluded.request_hash,operation_id=excluded.operation_id,
    response_status=excluded.response_status,result_id=excluded.result_id,created_at=excluded.created_at,expires_at=excluded.expires_at;
  return app_private.recurring_expense_dto(v_plan);
end;
$$;

revoke all on function api.list_recurring_expense_plans(uuid,uuid),api.update_recurring_expense(uuid,jsonb,text)
  from public,anon,authenticated;
grant execute on function api.list_recurring_expense_plans(uuid,uuid),api.update_recurring_expense(uuid,jsonb,text) to authenticated;
grant app_executor to current_user with set true, inherit false;
alter function api.list_recurring_expense_plans(uuid,uuid) owner to app_executor;
alter function api.update_recurring_expense(uuid,jsonb,text) owner to app_executor;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
