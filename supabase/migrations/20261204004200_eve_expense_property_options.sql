-- Expense entry shows only the actor's currently eligible properties.
grant create on schema api to app_executor;
create function api.list_expense_property_options(p_after_id uuid default null)
returns table (id uuid, owner_account_id uuid, name text, area text, can_approve boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not api.is_my_session_active() then
    raise exception using errcode='28000',message='active_session_required';
  end if;

  return query
  select p.id,p.owner_account_id,p.name::text,p.area::text,
    app_private.has_property_capability(p.id,p.owner_account_id,'finance.read')
  from app_private.properties p
  where p.archived_at is null and (p_after_id is null or p.id>p_after_id)
    and app_private.has_property_capability(p.id,p.owner_account_id,'property.read')
    and exists (
      select 1 from app_private.subscriptions s
      where s.property_id=p.id and s.owner_account_id=p.owner_account_id
        and s.state in ('trialing','active') and s.current_end>statement_timestamp()
    )
  order by p.id
  limit 100;
end;
$$;
revoke all on function api.list_expense_property_options(uuid) from public, anon, authenticated;
grant execute on function api.list_expense_property_options(uuid) to authenticated;
grant app_executor to current_user with set true, inherit false;
alter function api.list_expense_property_options(uuid) owner to app_executor;
revoke app_executor from current_user;
revoke create on schema api from app_executor;
