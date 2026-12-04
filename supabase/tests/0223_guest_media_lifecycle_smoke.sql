-- EVE-022.3 / AT21: real DB guest-media authorization across publish, expiry and revoke.
begin;
set constraints all deferred;

insert into auth.users(id) values ('02230000-0000-4000-8000-000000000001');
insert into app_private.owner_accounts(id,owner_user_id)
values ('02230000-0000-4000-8001-000000000001','02230000-0000-4000-8000-000000000001');
insert into app_private.properties(id,owner_account_id,name,area)
values ('02230000-0000-4000-8002-000000000001','02230000-0000-4000-8001-000000000001','AT21 guide','Bakı');

insert into app_private.reservations(
  id,owner_account_id,property_id,current_placement_id,guest_name,check_in,check_out,
  check_in_time,check_out_time,total_minor
) values (
  '02230000-0000-4000-8003-000000000001','02230000-0000-4000-8001-000000000001',
  '02230000-0000-4000-8002-000000000001','02230000-0000-4000-8004-000000000001',
  'Synthetic guest',current_date-1,current_date+1,'15:00','12:00',1000
);
insert into app_private.reservation_placements(
  id,owner_account_id,property_id,reservation_id,placement_no,check_in_snapshot,check_out_snapshot,effective_from,created_by
) values (
  '02230000-0000-4000-8004-000000000001','02230000-0000-4000-8001-000000000001',
  '02230000-0000-4000-8002-000000000001','02230000-0000-4000-8003-000000000001',1,
  current_date-1,current_date+1,now()-interval '2 days','02230000-0000-4000-8000-000000000001'
);
insert into app_private.guides(id,owner_account_id,property_id,stable_slug,classification,guidance_kind) values
 ('02230000-0000-4000-8005-000000000001','02230000-0000-4000-8001-000000000001','02230000-0000-4000-8002-000000000001',
  'at21-guest-fixture','guest_private','arrival');
insert into app_private.guide_versions(id,owner_account_id,property_id,guide_id,locale,content_version,title,published_at)
values
 ('02230000-0000-4000-8006-000000000001','02230000-0000-4000-8001-000000000001','02230000-0000-4000-8002-000000000001',
  '02230000-0000-4000-8005-000000000001','az',1,'Guest published',now()),
 ('02230000-0000-4000-8006-000000000002','02230000-0000-4000-8001-000000000001','02230000-0000-4000-8002-000000000001',
  '02230000-0000-4000-8005-000000000001','az',2,'Guest draft',null);
insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state)
select media.id,'02230000-0000-4000-8001-000000000001','02230000-0000-4000-8002-000000000001',
  'private_guest','eve-private-guest',media.id::text,'image/png',10,'validated'
from (values ('02230000-0000-4000-8007-000000000001'::uuid),
             ('02230000-0000-4000-8007-000000000002'::uuid),
             ('02230000-0000-4000-8007-000000000003'::uuid)) as media(id);
insert into app_private.media_bindings(owner_account_id,property_id,media_asset_id,guide_version_id) values
 ('02230000-0000-4000-8001-000000000001','02230000-0000-4000-8002-000000000001',
  '02230000-0000-4000-8007-000000000001','02230000-0000-4000-8006-000000000001'),
 ('02230000-0000-4000-8001-000000000001','02230000-0000-4000-8002-000000000001',
  '02230000-0000-4000-8007-000000000002','02230000-0000-4000-8006-000000000002');
insert into app_private.access_links(
  owner_account_id,property_id,token_hash,kind,reservation_id,placement_id,scopes,created_at,expires_at
)
select '02230000-0000-4000-8001-000000000001','02230000-0000-4000-8002-000000000001',
  link.hash,'guest_guide','02230000-0000-4000-8003-000000000001','02230000-0000-4000-8004-000000000001',
  '["guest_guide.read"]',now()-interval '2 hours',link.expires_at
from (values (repeat('a',64),now()+interval '1 hour'), (repeat('b',64),now()-interval '1 hour')) as link(hash,expires_at);
set constraints all immediate;

set local role service_role;
set local request.jwt.claim.role='service_role';
do $$
declare
  v_published uuid := '02230000-0000-4000-8007-000000000001';
  v_denied uuid;
  v_source jsonb;
begin
  v_source := api.get_media_scoped_source_for_server(repeat('a',64),v_published);
  if v_source->>'id' is distinct from v_published::text
    or v_source->>'classification' is distinct from 'private_guest'
    or v_source->>'bucket' is distinct from 'eve-private-guest'
    or v_source->>'object_key' is distinct from v_published::text
    or v_source->>'link_expires_at' is null then
    raise exception 'live guest link did not resolve its published private file';
  end if;

  foreach v_denied in array array[
    '02230000-0000-4000-8007-000000000002'::uuid, -- draft
    '02230000-0000-4000-8007-000000000003'::uuid  -- unbound
  ] loop
    begin
      perform api.get_media_scoped_source_for_server(repeat('a',64),v_denied);
      raise exception 'guest link resolved draft or unbound media';
    exception when no_data_found then null;
    end;
  end loop;

  begin
    perform api.get_media_scoped_source_for_server(repeat('b',64),v_published);
    raise exception 'expired guest link resolved media';
  exception when sqlstate 'P4100' then null;
  end;

  begin
    perform api.get_media_actor_source_for_server('02230000-0000-4000-8000-000000000001',v_published);
    raise exception 'guest-private media appeared through the account media source';
  exception when no_data_found then null;
  end;
end;
$$;

reset role;
update app_private.access_links set revoked_at=now() where token_hash=repeat('a',64);
set local role service_role;
do $$
begin
  begin
    perform api.get_media_scoped_source_for_server(repeat('a',64),'02230000-0000-4000-8007-000000000001');
    raise exception 'previously permitted guest link retained media access after revoke';
  exception when sqlstate 'P4100' then null;
  end;
end;
$$;
reset role;
rollback;
