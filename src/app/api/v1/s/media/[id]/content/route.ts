import { handleScopedMediaContent } from "@/modules/media/media-access-handlers.ts";
import { fetchPrivateMedia, getMediaSigningSecret, getScopedMediaSource } from "@/modules/media/supabase-media-access.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  try {
    return handleScopedMediaContent(request, undefined, id, getScopedMediaSource, getMediaSigningSecret(), fetchPrivateMedia);
  } catch {
    return Response.json({ error: {
      code: "PROVIDER_UNAVAILABLE", message: "Fayl xidməti hazırda əlçatan deyil.", request_id: crypto.randomUUID(),
    } }, { status: 503, headers: {
      "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow",
    } });
  }
}
