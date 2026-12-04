import { handleGuideListGet } from "@/modules/guides/guide-handlers.ts";
import { listGuides } from "@/modules/guides/supabase-guide-api.ts";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return handleGuideListGet(request, id, listGuides);
}
