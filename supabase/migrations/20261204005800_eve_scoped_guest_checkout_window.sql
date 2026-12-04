-- EVE-023.2: one guest checkout window for exchange, guide and media.
grant create on schema api,app_private to app_executor;
grant app_executor to current_user with set true,inherit false;
set role app_executor;

create function app_private.guest_guide_link_window_open(
  p_state text,p_checkout date,p_checkout_time time,p_link_end timestamptz,p_now timestamptz
)
returns boolean language sql immutable strict security invoker set search_path='' as $$
  select p_state not in ('cancelled','no_show')
    and p_link_end<=checkout_at+interval '24 hours'
    and p_now<p_link_end
    and (p_now<checkout_at or p_state='completed')
  from (select (p_checkout+p_checkout_time) at time zone 'Asia/Baku' as checkout_at) as planned
$$;
revoke all on function app_private.guest_guide_link_window_open(text,date,time,timestamptz,timestamptz)
  from public,anon,authenticated,service_role;

create or replace function app_private.exchange_scoped_link(p_link_token_hash text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare v_link app_private.access_links%rowtype; v_resource text; v_scope text;
  v_window timestamptz; v_attempts integer;
begin
  if p_link_token_hash is null or p_link_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='P0002',message='link_not_found';
  end if;
  select * into v_link from app_private.access_links l where l.token_hash=p_link_token_hash;
  if not found then raise exception using errcode='P0002',message='link_not_found'; end if;
  if v_link.revoked_at is not null or v_link.expires_at<=statement_timestamp() then
    raise exception using errcode='P4100',message='link_expired';
  end if;
  v_resource := v_link.kind::text;
  v_scope := case v_link.kind when 'task' then 'task.read'
    when 'inspection' then 'inspection.read' else 'guest_guide.read' end;
  if not (v_link.scopes ? v_scope) then
    raise exception using errcode='P0002',message='link_not_found';
  end if;
  if v_link.kind='task' and not exists (select 1 from app_private.tasks t
      where t.id=v_link.task_id and t.property_id=v_link.property_id
        and t.owner_account_id=v_link.owner_account_id and t.state<>'cancelled') then
    raise exception using errcode='P4100',message='link_expired';
  end if;
  if v_link.kind='inspection' and not exists (select 1 from app_private.inspection_events e
      where e.id=v_link.inspection_event_id and e.property_id=v_link.property_id
        and e.owner_account_id=v_link.owner_account_id
        and (e.reservation_id is null or exists (select 1 from app_private.reservations r
          where r.id=e.reservation_id and r.property_id=e.property_id
            and r.owner_account_id=e.owner_account_id and r.current_placement_id=e.placement_id
            and r.state::text not in ('cancelled','no_show')))) then
    raise exception using errcode='P4100',message='link_expired';
  end if;
  if v_link.kind='guest_guide' and not exists (select 1 from app_private.reservations r
    where r.id=v_link.reservation_id and r.property_id=v_link.property_id
      and r.owner_account_id=v_link.owner_account_id and r.current_placement_id=v_link.placement_id
      and app_private.guest_guide_link_window_open(r.state::text,r.check_out,r.check_out_time,
        v_link.expires_at,statement_timestamp())) then
    raise exception using errcode='P4100',message='link_expired';
  end if;
  insert into app_private.link_session_rate_limits(token_hash,window_started_at,attempts,updated_at)
    values(p_link_token_hash,statement_timestamp(),1,statement_timestamp())
  on conflict (token_hash) do update set
    window_started_at=case when app_private.link_session_rate_limits.window_started_at+interval '1 minute'<=statement_timestamp()
      then statement_timestamp() else app_private.link_session_rate_limits.window_started_at end,
    attempts=case when app_private.link_session_rate_limits.window_started_at+interval '1 minute'<=statement_timestamp()
      then 1 else app_private.link_session_rate_limits.attempts+1 end,
    updated_at=statement_timestamp()
  returning window_started_at,attempts into v_window,v_attempts;
  if v_attempts>10 then raise exception using errcode='PGR01',message='link_exchange_rate_limited'; end if;
  return jsonb_build_object('resource_type',v_resource,'expires_at',v_link.expires_at);
end;
$$;

create or replace function api.read_guest_guide_for_server(p_link_token_hash text,p_locale text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_link app_private.access_links%rowtype; v_res app_private.reservations%rowtype;
  v_property app_private.properties%rowtype; v_supported jsonb; v_guides jsonb; v_locale text;
begin
  if current_setting('role',true) is distinct from 'service_role' then raise exception using errcode='42501',message='server_adapter_required'; end if;
  if p_link_token_hash is null or p_link_token_hash !~ '^[0-9a-f]{64}$'
     or (p_locale is not null and p_locale not in ('az','ru','en')) then
    raise exception using errcode='22023',message='guest_guide_input_invalid'; end if;
  select * into v_link from app_private.access_links l where l.token_hash=p_link_token_hash and l.kind='guest_guide';
  if not found or v_link.revoked_at is not null or v_link.expires_at<=statement_timestamp()
     or not (v_link.scopes ? 'guest_guide.read') then
    raise exception using errcode='P4100',message='guest_guide_link_expired'; end if;
  perform pg_catalog.set_config('eve.guest_guide_token_hash',p_link_token_hash,true);
  select * into v_res from app_private.reservations r where r.id=v_link.reservation_id
    and r.property_id=v_link.property_id and r.owner_account_id=v_link.owner_account_id
    and r.current_placement_id=v_link.placement_id
    and app_private.guest_guide_link_window_open(r.state::text,r.check_out,r.check_out_time,
      v_link.expires_at,statement_timestamp());
  if not found then raise exception using errcode='P4100',message='guest_guide_link_expired'; end if;
  select * into v_property from app_private.properties p where p.id=v_link.property_id and p.owner_account_id=v_link.owner_account_id;
  if not found then raise exception using errcode='P0002',message='guest_guide_not_found'; end if;
  select coalesce(jsonb_agg(x.locale order by x.locale),'[]'::jsonb) into v_supported from (
    select distinct gv.locale::text locale from app_private.guides g join app_private.guide_versions gv on gv.guide_id=g.id
      where g.property_id=v_link.property_id and g.owner_account_id=v_link.owner_account_id
        and g.classification='guest_private' and g.archived_at is null and gv.published_at is not null) x;
  select coalesce(jsonb_agg(jsonb_build_object('title',x.title,'locale',x.locale::text,'blocks',x.blocks) order by x.stable_slug),'[]'::jsonb)
    into v_guides from (
      select g.stable_slug,gv.title,gv.locale,
        (select coalesce(jsonb_agg(q.rendered order by q.ord) filter(where q.rendered is not null),'[]'::jsonb)
         from (
           select e.b,e.ord,
             case
               when e.b->>'kind'='image' and m.id is not null then (e.b-'media_id')||jsonb_build_object('media',jsonb_build_object('id',e.b->>'media_id','kind','image'))
               when e.b->>'kind'='image' then null
               when e.b->>'kind'='video' and e.b ? 'media_id' and m.id is not null then (e.b-'media_id')||jsonb_build_object('media',jsonb_build_object('id',e.b->>'media_id','kind','video'))
               when e.b->>'kind'='video' and e.b ? 'media_id' then null
               else e.b
             end as rendered
           from jsonb_array_elements(gv.blocks) with ordinality as e(b,ord)
           left join lateral (select a.id from app_private.media_assets a join app_private.media_bindings mb
               on mb.media_asset_id=a.id and mb.guide_version_id=gv.id
             where a.id=case when e.b->>'kind' in ('image','video') and e.b ? 'media_id' then (e.b->>'media_id')::uuid end
               and a.property_id=v_link.property_id and a.owner_account_id=v_link.owner_account_id
               and a.classification='private_guest' and a.bucket='eve-private-guest'
               and a.state='validated' and a.deleted_at is null
               and ((e.b->>'kind'='image' and a.mime in ('image/jpeg','image/png','image/webp'))
                 or (e.b->>'kind'='video' and a.mime='video/mp4')) limit 1) m on true
         ) q) as blocks
      from app_private.guides g
      join lateral (select q.* from app_private.guide_versions q where q.guide_id=g.id and q.published_at is not null
        and q.locale in (coalesce(p_locale::app_private.locale,g.primary_locale),g.primary_locale)
        order by (q.locale=coalesce(p_locale::app_private.locale,g.primary_locale)) desc,q.content_version desc limit 1) gv on true
      where g.property_id=v_link.property_id and g.owner_account_id=v_link.owner_account_id
        and g.classification='guest_private' and g.archived_at is null
      order by g.stable_slug limit 100) x;
  if jsonb_array_length(v_guides)=0 then raise exception using errcode='P0002',message='guest_guide_not_found'; end if;
  v_locale:=case when p_locale is not null and v_supported ? p_locale then p_locale else (select g.primary_locale::text from app_private.guides g
    where g.property_id=v_link.property_id and g.owner_account_id=v_link.owner_account_id
      and g.classification='guest_private' and g.archived_at is null
      and exists(select 1 from app_private.guide_versions pv where pv.guide_id=g.id
        and pv.locale=g.primary_locale and pv.published_at is not null)
      order by g.stable_slug limit 1) end;
  return jsonb_build_object('property_label',v_property.name,
    'reservation_dates',jsonb_build_object('check_in',v_res.check_in,'check_out',v_res.check_out),
    'locale',v_locale,'supported_locales',v_supported,'guides',v_guides,'expires_at',v_link.expires_at);
end;
$$;

create or replace function app_private.get_media_scoped_source(p_link_token_hash text,p_media_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_media app_private.media_assets%rowtype; v_link app_private.access_links%rowtype; v_allowed boolean := false;
begin
  if p_link_token_hash is null or p_link_token_hash !~ '^[0-9a-f]{64}$' or p_media_id is null then
    raise exception using errcode='P0002',message='media_not_found'; end if;
  select * into v_link from app_private.access_links l where l.token_hash=p_link_token_hash;
  if not found then raise exception using errcode='P0002',message='media_not_found'; end if;
  if v_link.revoked_at is not null or v_link.expires_at<=statement_timestamp() then
    raise exception using errcode='P4100',message='link_expired'; end if;
  if v_link.kind='task' and not exists(select 1 from app_private.tasks t where t.id=v_link.task_id
      and t.property_id=v_link.property_id and t.owner_account_id=v_link.owner_account_id and t.state<>'cancelled') then
    raise exception using errcode='P4100',message='link_expired'; end if;
  if v_link.kind='inspection' and not exists(select 1 from app_private.inspection_events e where e.id=v_link.inspection_event_id
      and e.property_id=v_link.property_id and e.owner_account_id=v_link.owner_account_id
      and (e.reservation_id is null or exists(select 1 from app_private.reservations r where r.id=e.reservation_id
        and r.property_id=e.property_id and r.owner_account_id=e.owner_account_id and r.current_placement_id=e.placement_id
        and r.state::text not in ('cancelled','no_show')))) then
    raise exception using errcode='P4100',message='link_expired'; end if;
  if v_link.kind='guest_guide' and not exists(select 1 from app_private.reservations r where r.id=v_link.reservation_id
      and r.property_id=v_link.property_id and r.owner_account_id=v_link.owner_account_id
      and r.current_placement_id=v_link.placement_id
      and app_private.guest_guide_link_window_open(r.state::text,r.check_out,r.check_out_time,
        v_link.expires_at,statement_timestamp())) then
    raise exception using errcode='P4100',message='link_expired'; end if;
  select * into v_media from app_private.media_assets a where a.id=p_media_id and a.state='validated'
    and a.deleted_at is null and a.property_id=v_link.property_id and a.owner_account_id=v_link.owner_account_id;
  if not found then raise exception using errcode='P0002',message='media_not_found'; end if;
  if v_link.kind='task' and v_media.classification='private_task' and v_link.scopes ? 'task.read' then
    v_allowed:=exists(select 1 from app_private.media_bindings b where b.media_asset_id=v_media.id and b.task_id=v_link.task_id
        and b.property_id=v_link.property_id and b.owner_account_id=v_link.owner_account_id)
      or exists(select 1 from app_private.task_transition_media tm join app_private.task_transition_events e
        on e.id=tm.transition_event_id and e.property_id=tm.property_id and e.owner_account_id=tm.owner_account_id
        where tm.media_asset_id=v_media.id and e.task_id=v_link.task_id and e.access_link_id=v_link.id);
  elsif v_link.kind='inspection' and v_media.classification='private_inspection' and v_link.scopes ? 'inspection.read' then
    v_allowed:=exists(select 1 from app_private.media_bindings b
      join app_private.inspection_answers a on a.id=b.inspection_answer_id and a.property_id=b.property_id and a.owner_account_id=b.owner_account_id
      join app_private.inspection_submissions s on s.id=a.submission_id and s.property_id=a.property_id and s.owner_account_id=a.owner_account_id
      join app_private.inspection_events e on e.id=s.event_id and e.property_id=s.property_id and e.owner_account_id=s.owner_account_id
      where b.media_asset_id=v_media.id and e.id=v_link.inspection_event_id and s.side=v_link.side
        and b.property_id=v_link.property_id and b.owner_account_id=v_link.owner_account_id
        and (e.reservation_id is null or exists(select 1 from app_private.reservations r where r.id=e.reservation_id
          and r.property_id=e.property_id and r.owner_account_id=e.owner_account_id and r.current_placement_id=e.placement_id
          and r.state::text not in ('cancelled','no_show'))));
  elsif v_link.kind='guest_guide' and v_media.classification='private_guest' and v_link.scopes ? 'guest_guide.read' then
    v_allowed:=exists(select 1 from app_private.reservations r
      join app_private.reservation_placements p on p.id=r.current_placement_id and p.reservation_id=r.id
        and p.property_id=r.property_id and p.owner_account_id=r.owner_account_id
      join app_private.guides g on g.property_id=r.property_id and g.owner_account_id=r.owner_account_id
        and g.classification='guest_private' and g.archived_at is null
      join app_private.guide_versions gv on gv.guide_id=g.id and gv.published_at is not null
        and gv.content_version=(select max(latest.content_version) from app_private.guide_versions latest
          where latest.guide_id=gv.guide_id and latest.locale=gv.locale and latest.published_at is not null)
      join app_private.media_bindings b on b.guide_version_id=gv.id and b.property_id=gv.property_id
        and b.owner_account_id=gv.owner_account_id
      where r.id=v_link.reservation_id and r.property_id=v_link.property_id and r.owner_account_id=v_link.owner_account_id
        and r.current_placement_id=v_link.placement_id and r.state::text not in ('cancelled','no_show')
        and b.media_asset_id=v_media.id);
  end if;
  if not v_allowed then raise exception using errcode='P0002',message='media_not_found'; end if;
  return jsonb_build_object('id',v_media.id,'classification',v_media.classification::text,'bucket',v_media.bucket,
    'object_key',v_media.object_key,'mime',v_media.mime,'size_bytes',v_media.size_bytes,'link_expires_at',v_link.expires_at);
end;
$$;

reset role;
revoke app_executor from current_user;
revoke create on schema api,app_private from app_executor;
