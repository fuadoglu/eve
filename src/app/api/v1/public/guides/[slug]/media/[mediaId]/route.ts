import { streamAuthorizedMedia } from "@/modules/media/media-access-handlers";
import { MediaAccessNotFoundError, MediaAccessUnavailableError } from "@/modules/media/supabase-media-access";
import {
  fetchPublicGuideMedia, getPublicGuideMediaSource, isGuideLocale, isPublicGuideSlug, PUBLIC_GUIDE_HEADERS,
} from "@/modules/guides/public-guide-read";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string; mediaId: string }> }): Promise<Response> {
  const { slug, mediaId } = await params;
  const locales = new URL(request.url).searchParams.getAll("locale");
  if (!isPublicGuideSlug(slug) || locales.length !== 1 || !isGuideLocale(locales[0])) return error(404);
  try {
    const source = await getPublicGuideMediaSource(slug, locales[0], mediaId);
    const response = streamAuthorizedMedia(source, await fetchPublicGuideMedia(source));
    for (const [name, value] of Object.entries(PUBLIC_GUIDE_HEADERS)) response.headers.set(name, value);
    response.headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
    response.headers.set("Content-Disposition", "inline");
    response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
    return response;
  } catch (cause) {
    return error(cause instanceof MediaAccessNotFoundError ? 404 : cause instanceof MediaAccessUnavailableError ? 503 : 503);
  }
}

function error(status: 404 | 503): Response {
  const details = status === 404 ? ["NOT_FOUND", "Media mövcud deyil."]
    : ["PROVIDER_UNAVAILABLE", "Media hazırda əlçatan deyil. Bir az sonra yenidən cəhd edin."];
  return Response.json({ error: { code: details[0], message: details[1], request_id: crypto.randomUUID() } },
    { status, headers: PUBLIC_GUIDE_HEADERS });
}
