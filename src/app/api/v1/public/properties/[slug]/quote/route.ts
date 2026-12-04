import { createClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "@/lib/env/supabase-public";
import { getSupabaseSecretKey } from "@/lib/env/supabase-server";
import { isPublishedSlug, PUBLISHED_HEADERS } from "@/modules/publishing/published-property";
import { isCalendarDate } from "@/modules/reservations/calendar-contract";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isPublishedSlug(slug)) return error(404);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return error(400);
  let payload: unknown;
  try { payload = await request.json(); } catch { return error(400); }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload) ||
      Object.keys(payload).length !== 2 || !("check_in" in payload) || !("check_out" in payload) ||
      !isCalendarDate(payload.check_in) || !isCalendarDate(payload.check_out) ||
      payload.check_in < "0001-01-01" || payload.check_in >= payload.check_out) return error(422);
  const { check_in, check_out } = payload;

  try {
    const { url } = getSupabasePublicConfig();
    const client = createClient(url, getSupabaseSecretKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error: rpcError } = await client.schema("api").rpc("quote_public_stay_for_server", {
      p_slug: slug, p_check_in: check_in, p_check_out: check_out,
    });
    if (rpcError) {
      if (rpcError.code === "23P01") return error(409);
      if (rpcError.code === "P0002" || rpcError.code === "42501") return error(404);
      return error(rpcError.code === "22023" ? 422 : 503);
    }
    if (data === null) return error(404);
    const { nights, total_minor, currency, generated_at, creates_reservation } = data;
    const days = (Date.parse(check_out) - Date.parse(check_in)) / 86_400_000;
    if (data.check_in !== check_in || data.check_out !== check_out || nights !== days || days > 366 ||
        !Number.isSafeInteger(total_minor) || total_minor < 0 || currency !== "AZN" ||
        creates_reservation !== false || typeof generated_at !== "string" || !Number.isFinite(Date.parse(generated_at))) return error(503);
    return Response.json({
      data: { check_in, check_out, nights, total_minor, currency, generated_at, creates_reservation },
      meta: { request_id: crypto.randomUUID() },
    }, { headers: PUBLISHED_HEADERS });
  } catch { return error(503); }
}

function error(status: 400 | 404 | 409 | 422 | 503): Response {
  const [code, message] = {
    400: ["VALIDATION_ERROR", "Sorğunun formatı düzgün deyil."],
    404: ["NOT_FOUND", "Bu keçid üzrə qiymət hesablanmır."],
    409: ["CONFLICT", "Seçilmiş tarixlər hazırda əlçatan deyil."],
    422: ["VALIDATION_ERROR", "Tarixlər yoxlama aralığından kənardadır."],
    503: ["PROVIDER_UNAVAILABLE", "Qiyməti hazırda yoxlamaq mümkün olmadı."],
  }[status];
  return Response.json({ error: { code, message, request_id: crypto.randomUUID() } }, { status, headers: PUBLISHED_HEADERS });
}
