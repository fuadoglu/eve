import { handleGuideCreatePost } from "@/modules/guides/guide-handlers.ts";
import { createGuide } from "@/modules/guides/supabase-guide-api.ts";

export async function POST(request: Request): Promise<Response> {
  return handleGuideCreatePost(request, createGuide);
}
