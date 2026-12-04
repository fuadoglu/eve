import { getPublicGuideIndex, isGuideLocale, isPublicGuideSlug, PUBLIC_GUIDE_HEADERS } from "@/modules/guides/public-guide-read";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  if (!isPublicGuideSlug(slug)) return error(404);
  const query = new URL(request.url).searchParams.getAll("locale");
  if (query.length > 1 || (query.length === 1 && !isGuideLocale(query[0]))) return error(400);
  try {
    const data = await getPublicGuideIndex(slug, query.length === 1 ? query[0] as "az" | "ru" | "en" : null);
    return data ? Response.json({ data, meta: { request_id: crypto.randomUUID() } }, { headers: PUBLIC_GUIDE_HEADERS }) : error(404);
  } catch { return error(503); }
}

function error(status: 400 | 404 | 503): Response {
  const details = status === 400 ? ["VALIDATION_ERROR", "Sorğu parametrlərini yoxlayın."]
    : status === 404 ? ["NOT_FOUND", "Təlimat siyahısı mövcud deyil."]
      : ["PROVIDER_UNAVAILABLE", "Təlimat siyahısı hazırda əlçatan deyil. Bir az sonra yenidən cəhd edin."];
  return Response.json({ error: { code: details[0], message: details[1], request_id: crypto.randomUUID() } },
    { status, headers: PUBLIC_GUIDE_HEADERS });
}
