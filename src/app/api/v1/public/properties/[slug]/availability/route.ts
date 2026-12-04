import { createClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "@/lib/env/supabase-public";
import { getSupabaseSecretKey } from "@/lib/env/supabase-server";
import { parseAvailabilityRange, parsePublicAvailability } from "@/modules/publishing/public-availability";
import { isPublishedSlug, PUBLISHED_HEADERS } from "@/modules/publishing/published-property";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isPublishedSlug(slug)) return error(404);
  const period = parseAvailabilityRange(new URL(request.url).searchParams);
  if (!period) return error(422);

  try {
    const { url } = getSupabasePublicConfig();
    const client = createClient(url, getSupabaseSecretKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error: rpcError } = await client.schema("api").rpc("read_public_availability_for_server", {
      p_slug: slug, p_from: period.from, p_to: period.to,
    });
    if (rpcError) {
      if (rpcError.code === "P0002" || rpcError.code === "42501") return error(404);
      return error(rpcError.code === "22023" ? 422 : 503);
    }
    if (data === null) return error(404);
    const availability = parsePublicAvailability(data, period);
    if (!availability) return error(503);
    return Response.json({ data: availability, meta: { request_id: crypto.randomUUID() } }, { headers: PUBLISHED_HEADERS });
  } catch { return error(503); }
}

function error(status: 404 | 422 | 503): Response {
  const [code, message] = {
    404: ["NOT_FOUND", "Bu keçid üzrə tarixlər əlçatan deyil."],
    422: ["VALIDATION_ERROR", "Tarixlər yoxlama aralığından kənardadır."],
    503: ["PROVIDER_UNAVAILABLE", "Tarixləri hazırda yoxlamaq mümkün olmadı."],
  }[status];
  return Response.json({ error: { code, message, request_id: crypto.randomUUID() } }, { status, headers: PUBLISHED_HEADERS });
}
