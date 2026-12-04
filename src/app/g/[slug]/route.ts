import { getPublicGuideOrIndex, isGuideLocale, isPublicGuideSlug, PUBLIC_GUIDE_HEADERS } from "@/modules/guides/public-guide-read";
import { PUBLIC_GUIDE_DOCUMENT_CSP, renderPublicGuide, renderPublicGuideIndex, renderPublicGuideStatus } from "./guide-document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  const query = new URL(request.url).searchParams.getAll("locale");
  const locale = query.length === 1 && isGuideLocale(query[0]) ? query[0] : null;
  try {
    if (!isPublicGuideSlug(slug)) return html(renderPublicGuideStatus(locale ?? "az", "Keçid mövcud deyil", "Bu təlimat keçidi mövcud deyil."), 404);
    const page = await getPublicGuideOrIndex(slug, locale);
    if (!page) return html(renderPublicGuideStatus(locale ?? "az", "Təlimat mövcud deyil", "Bu təlimat keçidi üzrə məzmun tapılmadı."), 404);
    return html(page.kind === "guide" ? renderPublicGuide(page.data) : renderPublicGuideIndex(page.data, locale ?? "az"), 200);
  } catch {
    return html(renderPublicGuideStatus(locale ?? "az", "Təlimat hazırda əlçatan deyil", "Bir az sonra yenidən cəhd edin."), 503);
  }
}

function html(body: string, status: 200 | 404 | 503): Response {
  return new Response(body, { status, headers: {
    ...PUBLIC_GUIDE_HEADERS,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": PUBLIC_GUIDE_DOCUMENT_CSP,
  } });
}
