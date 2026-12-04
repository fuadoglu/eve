import { handleGuidePublishPost } from "@/modules/guides/guide-handlers.ts";
import { publishGuideLocale } from "@/modules/guides/supabase-guide-api.ts";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return handleGuidePublishPost(request, id, publishGuideLocale);
}
