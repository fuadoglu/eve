-- EVE-006.2: reviewed RPC allowlist; payment event bridge is service-role only.
do $$
declare
  mismatch_count integer;
begin
  if not has_schema_privilege('authenticated','api','USAGE')
     or has_schema_privilege('anon','api','USAGE')
     or not has_schema_privilege('service_role','api','USAGE') then
    raise exception 'api schema grant boundary changed';
  end if;

  select count(*) into mismatch_count
  from pg_proc p
  where p.pronamespace='api'::regnamespace
    and (p.oid not in (
      'api.has_property_capability(uuid,text)'::regprocedure,
      'api.get_public_property_preview(uuid)'::regprocedure,
      'api.list_guides(uuid,uuid,integer)'::regprocedure,
      'api.get_guide_locale(uuid,text)'::regprocedure,
      'api.list_guide_draft_media(uuid)'::regprocedure,
      'api.get_property_finance_summary(uuid,date,date)'::regprocedure,
      'api.publish_guide_locale(uuid,jsonb,text)'::regprocedure,
      'api.read_public_guide(text,text)'::regprocedure,
      'api.read_public_guide_index(text,text)'::regprocedure,
      'api.get_public_guide_media_for_server(text,text,uuid)'::regprocedure,
      'api.read_guest_guide_for_server(text,text)'::regprocedure,
      'api.read_public_availability_for_server(text,date,date)'::regprocedure,
      'api.quote_public_stay_for_server(text,date,date)'::regprocedure,
      'api.get_public_page_settings(uuid)'::regprocedure,
      'api.get_public_page_content_context(uuid)'::regprocedure,
      'api.update_public_page_settings(uuid,jsonb,text)'::regprocedure,
      'api.rotate_public_page_slug(uuid,bigint,text)'::regprocedure,
      'api.update_public_page_content(uuid,jsonb,text)'::regprocedure,
      'api.get_published_property_for_server(text,text)'::regprocedure,
      'api.get_published_property_photo_for_server(text,uuid)'::regprocedure,
      'api.read_current_reservation(uuid)'::regprocedure,
      'api.list_visible_property_summaries(uuid,integer)'::regprocedure,
      'api.list_calendar_property_options(uuid,integer)'::regprocedure,
      'api.list_expense_property_options(uuid)'::regprocedure,
      'api.list_expenses(uuid,date,uuid,integer)'::regprocedure,
      'api.list_current_reservation_summaries(uuid,text,uuid,integer)'::regprocedure,
      'api.list_current_manual_blocks(uuid,date,date,uuid,integer)'::regprocedure,
      'api.list_property_contact_summaries(uuid,uuid,integer)'::regprocedure,
      'api.list_reservation_rent_summaries(uuid,timestamptz,uuid,integer)'::regprocedure,
      'api.is_my_session_active()'::regprocedure,
      'api.revoke_my_sessions()'::regprocedure,
      'api.create_property(text,text,text)'::regprocedure,
      'api.create_property_idempotent(text,text,text,text)'::regprocedure,
      'api.create_guide(jsonb,text)'::regprocedure,
      'api.save_guide_locale(uuid,text,jsonb,text)'::regprocedure,
      'api.get_inventory(uuid)'::regprocedure,
      'api.create_room(uuid,text,integer)'::regprocedure,
      'api.create_inventory_item(uuid,uuid,text,numeric,text,text,numeric,bigint,date,date,text,text,text,uuid[])'::regprocedure,
      'api.apply_inventory_template(uuid,text,text)'::regprocedure,
      'api.copy_inventory(uuid,uuid,boolean)'::regprocedure,
      'api.create_manager_invite(uuid,text,uuid[],text,text)'::regprocedure,
      'api.accept_manager_invite(text)'::regprocedure,
      'api.create_reservation(jsonb,text)'::regprocedure,
      'api.move_reservation(uuid,jsonb,text)'::regprocedure,
      'api.patch_reservation(uuid,jsonb,text)'::regprocedure,
      'api.transition_reservation(uuid,jsonb,text)'::regprocedure,
      'api.list_reservable_property_contexts()'::regprocedure,
      'api.get_reservation(uuid)'::regprocedure,
      'api.transition_task(uuid,integer,text,text,text,text,uuid[],text)'::regprocedure,
      'api.finalize_media_upload_for_server(uuid,uuid,text,bigint,integer,text,text)'::regprocedure,
      'api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text)'::regprocedure,
      'api.get_public_preview_photo_for_server(uuid,uuid)'::regprocedure,
      'api.claim_media_cleanup_for_server(integer)'::regprocedure,
      'api.complete_media_cleanup_for_server(uuid,uuid)'::regprocedure,
      'api.get_media_finalize_source_for_server(uuid,uuid,text)'::regprocedure,
      'api.get_media_actor_source_for_server(uuid,uuid)'::regprocedure,
      'api.get_media_scoped_source_for_server(text,uuid)'::regprocedure,
      'api.create_task_link(uuid,uuid,uuid,text,text,text,timestamptz)'::regprocedure,
      'api.revoke_task_link(uuid,uuid,uuid)'::regprocedure,
      'api.read_scoped_task_for_server(text)'::regprocedure,
      'api.transition_scoped_task_for_server(text,integer,text,text,text,text,uuid[],jsonb)'::regprocedure,
      'api.exchange_scoped_link_for_server(text)'::regprocedure,
      'api.apply_verified_billing_order_for_server(uuid)'::regprocedure,
      'api.get_today(date,uuid)'::regprocedure,
      'api.get_calendar(date,date,uuid[])'::regprocedure,
      'api.create_rent_entry(uuid,jsonb,text)'::regprocedure,
      'api.create_expense_proposal(jsonb,text)'::regprocedure,
      'api.decide_expense(uuid,bigint,text,text,text)'::regprocedure,
      'api.record_expense_payment(uuid,bigint,bigint,date,text,text)'::regprocedure,
      'api.create_recurring_expense(uuid,text,integer,bigint,text,text)'::regprocedure,
      'api.list_recurring_expense_plans(uuid,uuid)'::regprocedure,
      'api.update_recurring_expense(uuid,jsonb,text)'::regprocedure,
      'api.list_reservation_rent_entries(uuid,timestamptz,uuid,integer)'::regprocedure,
      'api.get_realtor_balance(uuid)'::regprocedure,
      'api.record_realtor_settlement(uuid,jsonb,text)'::regprocedure,
                        'api.reconcile_verified_billing_event_for_server(uuid,text,text,bigint,text)'::regprocedure,
                        'api.claim_due_outbox(integer,integer,integer)'::regprocedure,
                        'api.complete_outbox(uuid,uuid)'::regprocedure,
                        'api.retry_outbox(uuid,uuid,text,integer)'::regprocedure)
      or p.prokind <> 'f'
      or (p.oid = 'api.is_my_session_active()'::regprocedure and p.proowner <> 'app_session_reader'::regrole)
      or (p.oid = 'api.revoke_my_sessions()'::regprocedure and p.proowner <> 'app_executor'::regrole)
      or (p.oid in ('api.claim_media_cleanup_for_server(integer)'::regprocedure,
                    'api.complete_media_cleanup_for_server(uuid,uuid)'::regprocedure)
          and p.proowner <> 'media_cleanup_executor'::regrole)
      or (p.oid in ('api.get_published_property_for_server(text,text)'::regprocedure,
                    'api.get_published_property_photo_for_server(text,uuid)'::regprocedure)
          and p.proowner <> 'public_page_reader'::regrole)
      or (p.oid in ('api.read_public_availability_for_server(text,date,date)'::regprocedure,
                    'api.quote_public_stay_for_server(text,date,date)'::regprocedure)
          and p.proowner <> 'public_availability_reader'::regrole)
      or (p.oid not in ('api.is_my_session_active()'::regprocedure,'api.revoke_my_sessions()'::regprocedure,
                       'api.claim_media_cleanup_for_server(integer)'::regprocedure,
                       'api.read_public_availability_for_server(text,date,date)'::regprocedure,
                       'api.quote_public_stay_for_server(text,date,date)'::regprocedure,
                       'api.get_published_property_for_server(text,text)'::regprocedure,
                       'api.get_published_property_photo_for_server(text,uuid)'::regprocedure,
                       'api.complete_media_cleanup_for_server(uuid,uuid)'::regprocedure)
          and p.proowner <> 'app_executor'::regrole)
      or not p.prosecdef
      or (p.oid not in ('api.revoke_my_sessions()'::regprocedure,
                        'api.create_property(text,text,text)'::regprocedure,
                        'api.create_property_idempotent(text,text,text,text)'::regprocedure,
                        'api.create_guide(jsonb,text)'::regprocedure,
                        'api.save_guide_locale(uuid,text,jsonb,text)'::regprocedure,
                        'api.publish_guide_locale(uuid,jsonb,text)'::regprocedure,
                        'api.update_public_page_settings(uuid,jsonb,text)'::regprocedure,
                        'api.rotate_public_page_slug(uuid,bigint,text)'::regprocedure,
                        'api.update_public_page_content(uuid,jsonb,text)'::regprocedure,
                        'api.create_room(uuid,text,integer)'::regprocedure,
                        'api.create_inventory_item(uuid,uuid,text,numeric,text,text,numeric,bigint,date,date,text,text,text,uuid[])'::regprocedure,
                        'api.apply_inventory_template(uuid,text,text)'::regprocedure,
                        'api.copy_inventory(uuid,uuid,boolean)'::regprocedure,
                        'api.create_manager_invite(uuid,text,uuid[],text,text)'::regprocedure,
                        'api.accept_manager_invite(text)'::regprocedure,
                        'api.create_reservation(jsonb,text)'::regprocedure,
                        'api.move_reservation(uuid,jsonb,text)'::regprocedure,
                        'api.patch_reservation(uuid,jsonb,text)'::regprocedure,
                        'api.transition_reservation(uuid,jsonb,text)'::regprocedure,
                        'api.create_rent_entry(uuid,jsonb,text)'::regprocedure,
      'api.create_expense_proposal(jsonb,text)'::regprocedure,
      'api.decide_expense(uuid,bigint,text,text,text)'::regprocedure,
      'api.record_expense_payment(uuid,bigint,bigint,date,text,text)'::regprocedure,
      'api.create_recurring_expense(uuid,text,integer,bigint,text,text)'::regprocedure,
      'api.update_recurring_expense(uuid,jsonb,text)'::regprocedure,
                        'api.record_realtor_settlement(uuid,jsonb,text)'::regprocedure,
      'api.transition_task(uuid,integer,text,text,text,text,uuid[],text)'::regprocedure,
      'api.finalize_media_upload_for_server(uuid,uuid,text,bigint,integer,text,text)'::regprocedure,
      'api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text)'::regprocedure,
      'api.get_public_preview_photo_for_server(uuid,uuid)'::regprocedure,
      'api.claim_media_cleanup_for_server(integer)'::regprocedure,
      'api.complete_media_cleanup_for_server(uuid,uuid)'::regprocedure,
      'api.get_media_finalize_source_for_server(uuid,uuid,text)'::regprocedure,
      'api.get_media_actor_source_for_server(uuid,uuid)'::regprocedure,
      'api.create_task_link(uuid,uuid,uuid,text,text,text,timestamptz)'::regprocedure,
      'api.revoke_task_link(uuid,uuid,uuid)'::regprocedure,
      'api.read_scoped_task_for_server(text)'::regprocedure,
      'api.transition_scoped_task_for_server(text,integer,text,text,text,text,uuid[],jsonb)'::regprocedure,
      'api.exchange_scoped_link_for_server(text)'::regprocedure,
      'api.apply_verified_billing_order_for_server(uuid)'::regprocedure,
                    'api.reconcile_verified_billing_event_for_server(uuid,text,text,bigint,text)'::regprocedure,
                    'api.claim_due_outbox(integer,integer,integer)'::regprocedure,
                    'api.complete_outbox(uuid,uuid)'::regprocedure,
                    'api.retry_outbox(uuid,uuid,text,integer)'::regprocedure)
          and p.provolatile <> 's')
      or (p.oid in ('api.revoke_my_sessions()'::regprocedure,
                    'api.create_property(text,text,text)'::regprocedure,
                    'api.create_property_idempotent(text,text,text,text)'::regprocedure,
                    'api.create_guide(jsonb,text)'::regprocedure,
                    'api.save_guide_locale(uuid,text,jsonb,text)'::regprocedure,
                    'api.publish_guide_locale(uuid,jsonb,text)'::regprocedure,
                    'api.update_public_page_settings(uuid,jsonb,text)'::regprocedure,
                    'api.rotate_public_page_slug(uuid,bigint,text)'::regprocedure,
                    'api.update_public_page_content(uuid,jsonb,text)'::regprocedure,
                    'api.create_room(uuid,text,integer)'::regprocedure,
                    'api.create_inventory_item(uuid,uuid,text,numeric,text,text,numeric,bigint,date,date,text,text,text,uuid[])'::regprocedure,
                    'api.apply_inventory_template(uuid,text,text)'::regprocedure,
                    'api.copy_inventory(uuid,uuid,boolean)'::regprocedure,
                    'api.create_manager_invite(uuid,text,uuid[],text,text)'::regprocedure,
                    'api.accept_manager_invite(text)'::regprocedure,
                    'api.create_reservation(jsonb,text)'::regprocedure,
                    'api.move_reservation(uuid,jsonb,text)'::regprocedure,
                    'api.patch_reservation(uuid,jsonb,text)'::regprocedure,
                    'api.transition_reservation(uuid,jsonb,text)'::regprocedure,
                    'api.create_rent_entry(uuid,jsonb,text)'::regprocedure,
      'api.create_expense_proposal(jsonb,text)'::regprocedure,
      'api.decide_expense(uuid,bigint,text,text,text)'::regprocedure,
      'api.record_expense_payment(uuid,bigint,bigint,date,text,text)'::regprocedure,
      'api.create_recurring_expense(uuid,text,integer,bigint,text,text)'::regprocedure,
      'api.update_recurring_expense(uuid,jsonb,text)'::regprocedure,
                    'api.record_realtor_settlement(uuid,jsonb,text)'::regprocedure,
      'api.transition_task(uuid,integer,text,text,text,text,uuid[],text)'::regprocedure,
      'api.finalize_media_upload_for_server(uuid,uuid,text,bigint,integer,text,text)'::regprocedure,
      'api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text)'::regprocedure,
      'api.get_public_preview_photo_for_server(uuid,uuid)'::regprocedure,
      'api.claim_media_cleanup_for_server(integer)'::regprocedure,
      'api.complete_media_cleanup_for_server(uuid,uuid)'::regprocedure,
      'api.get_media_finalize_source_for_server(uuid,uuid,text)'::regprocedure,
      'api.get_media_actor_source_for_server(uuid,uuid)'::regprocedure,
      'api.create_task_link(uuid,uuid,uuid,text,text,text,timestamptz)'::regprocedure,
      'api.revoke_task_link(uuid,uuid,uuid)'::regprocedure,
      'api.read_scoped_task_for_server(text)'::regprocedure,
      'api.transition_scoped_task_for_server(text,integer,text,text,text,text,uuid[],jsonb)'::regprocedure,
      'api.exchange_scoped_link_for_server(text)'::regprocedure,
      'api.apply_verified_billing_order_for_server(uuid)'::regprocedure,
                    'api.reconcile_verified_billing_event_for_server(uuid,text,text,bigint,text)'::regprocedure,
                    'api.claim_due_outbox(integer,integer,integer)'::regprocedure,
                    'api.complete_outbox(uuid,uuid)'::regprocedure,
                    'api.retry_outbox(uuid,uuid,text,integer)'::regprocedure)
          and p.provolatile <> 'v')
      or not (coalesce(p.proconfig, array[]::text[]) @> array['search_path=""']::text[])
      or has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('service_role',p.oid,'EXECUTE') is distinct from
        (p.oid in ('api.transition_task(uuid,integer,text,text,text,text,uuid[],text)'::regprocedure,
                   'api.read_public_guide(text,text)'::regprocedure,
                   'api.read_public_guide_index(text,text)'::regprocedure,
                   'api.get_public_guide_media_for_server(text,text,uuid)'::regprocedure,
                   'api.read_guest_guide_for_server(text,text)'::regprocedure,
                   'api.read_public_availability_for_server(text,date,date)'::regprocedure,
                   'api.quote_public_stay_for_server(text,date,date)'::regprocedure,
                   'api.get_published_property_for_server(text,text)'::regprocedure,
                   'api.get_published_property_photo_for_server(text,uuid)'::regprocedure,
                   'api.finalize_media_upload_for_server(uuid,uuid,text,bigint,integer,text,text)'::regprocedure,
                   'api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text)'::regprocedure,
                   'api.get_public_preview_photo_for_server(uuid,uuid)'::regprocedure,
                   'api.claim_media_cleanup_for_server(integer)'::regprocedure,
                   'api.complete_media_cleanup_for_server(uuid,uuid)'::regprocedure,
                   'api.get_media_finalize_source_for_server(uuid,uuid,text)'::regprocedure,
                   'api.get_media_actor_source_for_server(uuid,uuid)'::regprocedure,
                   'api.get_media_scoped_source_for_server(text,uuid)'::regprocedure,
                   'api.create_task_link(uuid,uuid,uuid,text,text,text,timestamptz)'::regprocedure,
      'api.revoke_task_link(uuid,uuid,uuid)'::regprocedure,
      'api.read_scoped_task_for_server(text)'::regprocedure,
      'api.transition_scoped_task_for_server(text,integer,text,text,text,text,uuid[],jsonb)'::regprocedure,
      'api.exchange_scoped_link_for_server(text)'::regprocedure,
      'api.apply_verified_billing_order_for_server(uuid)'::regprocedure,
                   'api.reconcile_verified_billing_event_for_server(uuid,text,text,bigint,text)'::regprocedure,
                   'api.claim_due_outbox(integer,integer,integer)'::regprocedure,
                   'api.complete_outbox(uuid,uuid)'::regprocedure,
                   'api.retry_outbox(uuid,uuid,text,integer)'::regprocedure))
      or has_function_privilege('authenticated',p.oid,'EXECUTE') is distinct from
        (p.oid not in ('api.create_task_link(uuid,uuid,uuid,text,text,text,timestamptz)'::regprocedure,
                       'api.read_public_guide(text,text)'::regprocedure,
                       'api.read_public_guide_index(text,text)'::regprocedure,
                       'api.get_public_guide_media_for_server(text,text,uuid)'::regprocedure,
                       'api.read_guest_guide_for_server(text,text)'::regprocedure,
                       'api.read_public_availability_for_server(text,date,date)'::regprocedure,
                       'api.quote_public_stay_for_server(text,date,date)'::regprocedure,
                       'api.get_published_property_for_server(text,text)'::regprocedure,
                       'api.get_published_property_photo_for_server(text,uuid)'::regprocedure,
      'api.revoke_task_link(uuid,uuid,uuid)'::regprocedure,
      'api.read_scoped_task_for_server(text)'::regprocedure,
      'api.transition_scoped_task_for_server(text,integer,text,text,text,text,uuid[],jsonb)'::regprocedure,
      'api.finalize_media_upload_for_server(uuid,uuid,text,bigint,integer,text,text)'::regprocedure,
      'api.finalize_public_photo_for_server(uuid,uuid,text,bigint,text,text)'::regprocedure,
      'api.get_public_preview_photo_for_server(uuid,uuid)'::regprocedure,
      'api.claim_media_cleanup_for_server(integer)'::regprocedure,
      'api.complete_media_cleanup_for_server(uuid,uuid)'::regprocedure,
                       'api.get_media_finalize_source_for_server(uuid,uuid,text)'::regprocedure,
                       'api.get_media_actor_source_for_server(uuid,uuid)'::regprocedure,
                       'api.get_media_scoped_source_for_server(text,uuid)'::regprocedure,
                       'api.exchange_scoped_link_for_server(text)'::regprocedure,
      'api.apply_verified_billing_order_for_server(uuid)'::regprocedure,
      'api.reconcile_verified_billing_event_for_server(uuid,text,text,bigint,text)'::regprocedure,
      'api.claim_due_outbox(integer,integer,integer)'::regprocedure,
      'api.complete_outbox(uuid,uuid)'::regprocedure,
      'api.retry_outbox(uuid,uuid,text,integer)'::regprocedure)));
  if mismatch_count <> 0 then
    raise exception 'unsafe or unexpected api function: %', mismatch_count;
  end if;

  select count(*) into mismatch_count
  from pg_proc p
  where p.pronamespace='api'::regnamespace;
  if mismatch_count <> 79 then
    raise exception 'api RPC inventory changed: %', mismatch_count;
  end if;

  select count(*) into mismatch_count
  from pg_class c
  where c.relnamespace='api'::regnamespace;
  if mismatch_count <> 0 then
    raise exception 'api schema unexpectedly contains relation: %', mismatch_count;
  end if;
end $$;
