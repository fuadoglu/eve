import { streamAuthorizedMedia } from "@/modules/media/media-access-handlers";
import { fetchPrivateMedia } from "@/modules/media/supabase-media-access";
import { getPublicPreviewPhoto, publicPreviewErrorResponse } from "@/modules/publishing/supabase-public-preview";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ mediaId: string }> }): Promise<Response> {
  try {
    const { mediaId } = await params;
    const source = await getPublicPreviewPhoto(mediaId);
    return streamAuthorizedMedia(source, await fetchPrivateMedia(source));
  } catch (error) {
    return publicPreviewErrorResponse(error);
  }
}
