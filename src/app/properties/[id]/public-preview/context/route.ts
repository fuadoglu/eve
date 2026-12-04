import { getPublicPreviewContext, PREVIEW_HEADERS, publicPreviewErrorResponse } from "@/modules/publishing/supabase-public-preview";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await params;
    return Response.json(await getPublicPreviewContext(id), { headers: PREVIEW_HEADERS });
  } catch (error) {
    return publicPreviewErrorResponse(error);
  }
}
