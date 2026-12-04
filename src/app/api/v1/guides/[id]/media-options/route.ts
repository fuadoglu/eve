import { handleGuideMediaOptionsGet } from "@/modules/guides/guide-handlers.ts";
import { listGuideDraftMedia } from "@/modules/guides/supabase-guide-api.ts";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return handleGuideMediaOptionsGet(id, listGuideDraftMedia);
}
