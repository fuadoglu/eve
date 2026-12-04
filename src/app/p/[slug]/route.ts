import { getPublishedProperty, isPublicLocale, PUBLISHED_HEADERS } from "@/modules/publishing/published-property";
import { PUBLIC_DOCUMENT_CSP, renderPublishedProperty, renderPublicStatus } from "./property-document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Route Handlers commit the status and standalone HTML together. The panel's
// root loading boundary cannot flush a successful response for a missing page.
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  const language = new URL(request.url).searchParams.get("locale");
  try {
    const property = await getPublishedProperty(slug, isPublicLocale(language) ? language : null);
    if (!property) return htmlResponse(renderPublicStatus(
      "Səhifə mövcud deyil", "Bu keçid üzrə ictimai təqdimat tapılmadı.",
    ), 404);
    return htmlResponse(renderPublishedProperty(property), 200, property.dates_enabled);
  } catch {
    return htmlResponse(renderPublicStatus(
      "Səhifə hazırda əlçatan deyil", "Bir az sonra yenidən cəhd edin.",
    ), 503);
  }
}

function htmlResponse(body: string, status: number, interactive = false): Response {
  return new Response(body, { status, headers: {
    ...PUBLISHED_HEADERS,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": interactive
      ? `${PUBLIC_DOCUMENT_CSP}; script-src 'self'; connect-src 'self'`
      : PUBLIC_DOCUMENT_CSP,
  } });
}
