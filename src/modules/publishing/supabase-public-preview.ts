import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "../../lib/env/supabase-public.ts";
import { getSupabaseSecretKey } from "../../lib/env/supabase-server.ts";
import { createRequestScopedSupabaseClient, createSupabaseSessionProvider } from "../identity/supabase-auth-provider.ts";
import { SessionRateLimitError, SessionUnauthorizedError } from "../identity/session-contract.ts";
import { requireActiveSession } from "../identity/session-handlers.ts";
import { createSessionProvider, type SessionProviderClient } from "../identity/session-provider.ts";
import { MEDIA_BUCKETS, publicPhotoObjectKey } from "../media/media-storage-contract.ts";
import type { MediaAccessSource } from "../media/media-proxy-contract.ts";
import { MediaAccessNotFoundError } from "../media/supabase-media-access.ts";
import { isPreviewId, parsePublicPreviewContext } from "./public-property.ts";

class PublicPreviewError extends Error {
  constructor(readonly status: 403 | 404 | 503) { super("public_preview_error"); }
}

export const PREVIEW_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function getPublicPreviewContext(propertyId: string) {
  if (!isPreviewId(propertyId)) throw new PublicPreviewError(404);
  const client = await createRequestScopedSupabaseClient();
  await requireActiveSession(createSessionProvider(client as unknown as SessionProviderClient));
  const { data, error } = await client.schema("api").rpc("get_public_property_preview", { p_property_id: propertyId });
  if (error) throw mapRpcError(error.code);
  const preview = parsePublicPreviewContext(data);
  if (!preview) throw new PublicPreviewError(503);
  return preview;
}

export async function getPublicPreviewPhoto(mediaId: string): Promise<MediaAccessSource> {
  if (!isPreviewId(mediaId)) throw new PublicPreviewError(404);
  const actor = await requireActiveSession(await createSupabaseSessionProvider());
  const { url } = getSupabasePublicConfig();
  const client = createClient(url, getSupabaseSecretKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.schema("api").rpc("get_public_preview_photo_for_server", {
    p_actor_user_id: actor, p_media_id: mediaId,
  });
  if (error) throw mapRpcError(error.code);
  if (data?.id !== mediaId || !["image/jpeg", "image/png", "image/webp"].includes(data.mime)
    || !Number.isSafeInteger(data.size_bytes) || data.size_bytes < 1 || data.size_bytes > 15 * 1024 * 1024) {
    throw new PublicPreviewError(404);
  }
  return {
    id: mediaId, classification: "public_property", bucket: MEDIA_BUCKETS.public_property,
    object_key: publicPhotoObjectKey(mediaId), mime: data.mime, size_bytes: data.size_bytes,
  };
}

export function publicPreviewErrorResponse(error: unknown): Response {
  const status = error instanceof PublicPreviewError ? error.status :
    error instanceof SessionUnauthorizedError ? 401 :
    error instanceof SessionRateLimitError ? 429 :
    error instanceof MediaAccessNotFoundError ? 404 : 503;
  const code = ({
    401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 429: "RATE_LIMITED", 503: "PROVIDER_UNAVAILABLE",
  } as const)[status];
  return Response.json({ error: code }, { status, headers: PREVIEW_HEADERS });
}

function mapRpcError(code: string): Error {
  if (code === "28000") return new SessionUnauthorizedError();
  if (code === "42501") return new PublicPreviewError(403);
  if (code === "P0002") return new PublicPreviewError(404);
  return new PublicPreviewError(503);
}
