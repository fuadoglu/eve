begin;
insert into auth.users(id) values
 ('f7800000-0000-0000-0000-000000000001'),
 ('f7800000-0000-0000-0000-000000000002');
insert into auth.sessions(id,user_id,created_at) values
 ('f7810000-0000-0000-0000-000000000001','f7800000-0000-0000-0000-000000000001',clock_timestamp()),
 ('f7810000-0000-0000-0000-000000000002','f7800000-0000-0000-0000-000000000002',clock_timestamp());

set local role authenticated;
set local request.jwt.claim.sub='f7800000-0000-0000-0000-000000000001';
set local request.jwt.claims='{"sub":"f7800000-0000-0000-0000-000000000001","session_id":"f7810000-0000-0000-0000-000000000001","iat":1800000000}';
do $$
declare first_result jsonb; retry_result jsonb; second_result jsonb;
begin
  first_result := api.create_property_idempotent('İlk ev','Bakı','apartment','property-first-key');
  retry_result := api.create_property_idempotent(' İlk ev ','Bakı','apartment','property-first-key');
  if first_result is distinct from retry_result
     or first_result->>'subscription_state' is distinct from 'trialing'
     or (first_result->>'trial_ends_at')::timestamptz is null then
    raise exception 'first trial or canonical replay mismatch';
  end if;
  begin
    perform api.create_property_idempotent('Başqa ad','Bakı','apartment','property-first-key');
    raise exception 'changed payload accepted with previous key';
  exception when unique_violation then null;
  end;

  second_result := api.create_property_idempotent('İkinci ev','Gəncə','house','property-second-key');
  if second_result->>'id' is not distinct from first_result->>'id'
     or second_result->>'subscription_state' is distinct from 'draft'
     or second_result->'trial_ends_at' is distinct from 'null'::jsonb
     or (select count(*) from api.list_visible_property_summaries())<>2 then
    raise exception 'draft or duplicate property mismatch';
  end if;
end $$;

set local request.jwt.claim.sub='f7800000-0000-0000-0000-000000000002';
set local request.jwt.claims='{"sub":"f7800000-0000-0000-0000-000000000002","session_id":"f7810000-0000-0000-0000-000000000002","iat":1800000000}';
do $$
declare scoped_result jsonb;
begin
  scoped_result := api.create_property_idempotent('Ayrı sahib','Bakı','villa','property-first-key');
  if scoped_result->>'name' is distinct from 'Ayrı sahib'
     or scoped_result->>'subscription_state' is distinct from 'trialing'
     or (select count(*) from api.list_visible_property_summaries())<>1 then
    raise exception 'property key crossed actor scope';
  end if;
end $$;

set local request.jwt.claims='{}';
do $$ begin
  begin
    perform api.create_property_idempotent('Sessiyasız','Bakı','villa','property-first-key');
    raise exception 'missing active session was accepted';
  exception when sqlstate '28000' then null;
  end;
end $$;

rollback;
