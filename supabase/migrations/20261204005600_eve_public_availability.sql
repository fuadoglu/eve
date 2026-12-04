-- EVE-025.1: no-store public availability projection.
-- This deliberately exposes only unoccupied nights and valid departure dates;
-- it never returns occupancy sources or mutates expired holds.

create role public_availability_reader nologin nobypassrls noinherit;
grant usage on schema app_private,api to public_availability_reader;
grant usage on type app_private.subscription_state to public_availability_reader;

grant select (property_id,owner_account_id,slug,enabled,show_dates,published_version,
  published_snapshot,published_at) on app_private.public_pages to public_availability_reader;
grant select (id,owner_account_id,archived_at) on app_private.properties to public_availability_reader;
grant select (property_id,owner_account_id,state,current_end)
  on app_private.subscriptions to public_availability_reader;
grant select (property_id,date_range,active,expires_at)
  on app_private.occupancy to public_availability_reader;

create policy public_pages_availability_read on app_private.public_pages
  for select to public_availability_reader using (
    enabled and show_dates and published_version>0 and published_at is not null
    and published_snapshot->>'schema_version'='1'
  );
create policy properties_availability_read on app_private.properties
  for select to public_availability_reader using (archived_at is null);
create policy subscriptions_availability_read on app_private.subscriptions
  for select to public_availability_reader using (
    state in ('trialing','active') and current_end>statement_timestamp()
  );
create policy occupancy_availability_read on app_private.occupancy
  for select to public_availability_reader using (
    active and (expires_at is null or expires_at>statement_timestamp())
    and exists (
      select 1
      from app_private.public_pages pp
      join app_private.properties p on p.id=pp.property_id and p.owner_account_id=pp.owner_account_id
      join app_private.subscriptions s on s.property_id=pp.property_id and s.owner_account_id=pp.owner_account_id
      where pp.property_id=occupancy.property_id and pp.enabled and pp.show_dates
        and pp.published_version>0 and pp.published_at is not null
        and pp.published_snapshot->>'schema_version'='1'
        and p.archived_at is null and s.state in ('trialing','active')
        and s.current_end>statement_timestamp()
    )
  );

grant create on schema api,app_private to public_availability_reader;
grant public_availability_reader to current_user with set true,inherit false;
set role public_availability_reader;

create function app_private.current_public_availability_property(p_slug text)
returns uuid language sql stable security invoker set search_path='' as $$
  select pp.property_id
  from app_private.public_pages pp
  join app_private.properties p on p.id=pp.property_id and p.owner_account_id=pp.owner_account_id
  where p_slug ~ '^[A-Za-z0-9_-]{16,80}$' and pp.slug=p_slug
    and pp.enabled and pp.show_dates and pp.published_version>0 and pp.published_at is not null
    and pp.published_snapshot->>'schema_version'='1' and p.archived_at is null
    and exists (select 1 from app_private.subscriptions s
      where s.property_id=pp.property_id and s.owner_account_id=pp.owner_account_id
        and s.state in ('trialing','active') and s.current_end>statement_timestamp())
  limit 1;
$$;
revoke all on function app_private.current_public_availability_property(text)
  from public,anon,authenticated,service_role;

create function api.read_public_availability_for_server(p_slug text,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_property_id uuid;
  v_today date := (statement_timestamp() at time zone 'Asia/Baku')::date;
  v_horizon date;
  v_now timestamptz := statement_timestamp();
  v_nights date[];
  v_departures date[];
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='server_adapter_required';
  end if;

  v_horizon := (v_today + interval '12 months')::date;
  if p_from is null or p_to is null or p_to<=p_from or p_from<v_today
     or p_to>v_horizon or p_to-p_from>366 then
    raise exception using errcode='22023',message='availability_range_invalid';
  end if;

  v_property_id := app_private.current_public_availability_property(p_slug);
  if v_property_id is null then
    raise exception using errcode='P0002',message='public_availability_not_found';
  end if;

  select coalesce(array_agg(n.night order by n.night),'{}'::date[])
    into v_nights
  from (
    select g.day::date as night
    from generate_series(p_from::timestamp,(p_to-1)::timestamp,interval '1 day') as g(day)
    where not exists (
      select 1 from app_private.occupancy o
      where o.property_id=v_property_id and o.active
        and (o.expires_at is null or o.expires_at>v_now)
        and o.date_range @> g.day::date
    )
  ) n;

  select coalesce(array_agg(d.departure order by d.departure),'{}'::date[])
    into v_departures
  from (select distinct n.night+1 as departure from unnest(v_nights) as n(night)) d;

  return jsonb_build_object(
    'from',p_from,'to',p_to,
    'available_nights',to_jsonb(v_nights),
    'valid_departures',to_jsonb(v_departures),
    'generated_at',v_now
  );
end;
$$;
revoke all on function api.read_public_availability_for_server(text,date,date)
  from public,anon,authenticated,service_role;
grant usage on schema api to service_role;
grant execute on function api.read_public_availability_for_server(text,date,date) to service_role;

reset role;
revoke public_availability_reader from current_user;
revoke create on schema api,app_private from public_availability_reader;
