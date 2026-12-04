import { handleGuideLocaleGet, handleGuideLocalePut } from "@/modules/guides/guide-handlers.ts";
import { getGuideLocale, saveGuideLocale } from "@/modules/guides/supabase-guide-api.ts";

type Params = { params: Promise<{ id: string; locale: string }> };

export async function GET(_request: Request, { params }: Params): Promise<Response> {
  const { id, locale } = await params;
  return handleGuideLocaleGet(_request, id, locale, getGuideLocale);
}

export async function PUT(request: Request, { params }: Params): Promise<Response> {
  const { id, locale } = await params;
  return handleGuideLocalePut(request, id, locale, saveGuideLocale);
}
