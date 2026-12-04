-- EVE-023.2: only completed stays keep guest media/guide access after checkout.
do $$
declare
  checkout_day date := date '2026-12-04';
  checkout_time time := time '12:00';
  checkout_at timestamptz := timestamptz '2026-12-04 08:00:00+00';
  ends_at timestamptz := timestamptz '2026-12-05 08:00:00+00';
begin
  if not app_private.guest_guide_link_window_open('confirmed',checkout_day,checkout_time,ends_at,checkout_at-interval '1 microsecond')
     or app_private.guest_guide_link_window_open('checked_in',checkout_day,checkout_time,ends_at,checkout_at)
     or app_private.guest_guide_link_window_open('confirmed',checkout_day,checkout_time,ends_at,checkout_at+interval '1 hour')
     or not app_private.guest_guide_link_window_open('completed',checkout_day,checkout_time,ends_at,checkout_at)
     or app_private.guest_guide_link_window_open('completed',checkout_day,checkout_time,ends_at,ends_at)
     or app_private.guest_guide_link_window_open('completed',checkout_day,checkout_time,ends_at+interval '1 second',checkout_at)
     or app_private.guest_guide_link_window_open('no_show',checkout_day,checkout_time,ends_at,checkout_at-interval '1 hour') then
    raise exception 'guest guide checkout boundary failed';
  end if;
end $$;
