import { CalendarApiError, listCalendarPropertyOptions } from "@/modules/reservations/supabase-calendar-api.ts";

export const dynamic = "force-dynamic";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function GET(): Promise<Response> {
  try {
    const options = await listCalendarPropertyOptions();
    const properties = options.map(({ id, name, area, owner_display_name }) => ({ id, name, area, owner_display_name }));
    return Response.json({ properties }, { headers: privateHeaders });
  } catch (error) {
    const status = error instanceof CalendarApiError && error.code === "UNAUTHENTICATED" ? 401 : 503;
    return Response.json({ error: status === 401 ? "UNAUTHENTICATED" : "PROVIDER_UNAVAILABLE" }, {
      status,
      headers: privateHeaders,
    });
  }
}
