-- EVE-025.2 / D58: a quote is a read-only calculation against the current
-- published price and the same scoped availability projection used by 025.1.
-- It never creates a reservation, hold, receipt, or payment.

grant select (show_price) on app_private.public_pages to public_availability_reader;

grant create on schema api to public_availability_reader;
grant public_availability_reader to current_user with set true, inherit false;
set role public_availability_reader;

create function api.quote_public_stay_for_server(p_slug text,p_check_in date,p_check_out date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_availability jsonb;
  v_snapshot jsonb;
  v_price numeric;
  v_nights integer;
  v_total numeric;
  v_safe_limit constant numeric := 9007199254740991;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='server_adapter_required';
  end if;

  -- This stable, service-only projection validates the canonical dates,
  -- window, slug, entitlement, publication and opt-in flags in one snapshot.
  v_availability := api.read_public_availability_for_server(p_slug,p_check_in,p_check_out);

  select pp.published_snapshot into v_snapshot
  from app_private.public_pages pp
  where pp.slug=p_slug and pp.enabled and pp.show_dates and pp.show_price
    and pp.published_version>0 and pp.published_at is not null
    and pp.published_snapshot->>'schema_version'='1';
  if not found
     or jsonb_typeof(v_snapshot->'nightly_minor') is distinct from 'number'
     or (v_snapshot->>'nightly_minor') !~ '^(0|[1-9][0-9]*)$' then
    raise exception using errcode='P0002',message='public_quote_unavailable';
  end if;

  v_price := (v_snapshot->>'nightly_minor')::numeric;
  v_nights := p_check_out-p_check_in;
  v_total := v_price*v_nights;
  if v_price>v_safe_limit or v_total>v_safe_limit then
    raise exception using errcode='P0002',message='public_quote_unavailable';
  end if;

  if jsonb_array_length(v_availability->'available_nights')<>v_nights then
    raise exception using errcode='23P01',message='public_quote_unavailable';
  end if;

  return jsonb_build_object(
    'check_in',p_check_in,'check_out',p_check_out,'nights',v_nights,
    'total_minor',v_total,'currency','AZN',
    'generated_at',v_availability->'generated_at','creates_reservation',false
  );
end;
$$;

revoke all on function api.quote_public_stay_for_server(text,date,date)
  from public,anon,authenticated,service_role;
grant execute on function api.quote_public_stay_for_server(text,date,date) to service_role;

reset role;
revoke public_availability_reader from current_user;
revoke create on schema api from public_availability_reader;
