import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "../../lib/env/supabase-public.ts";
import { getSupabaseSecretKey } from "../../lib/env/supabase-server.ts";
import { MediaValidationError, validateMediaBytes, type MediaKind, type ValidatedMedia } from "./media-validation.ts";
import { MEDIA_BUCKETS, publicPhotoObjectKey } from "./media-storage-contract.ts";
import { sanitizePublicPhoto } from "./public-photo.ts";

export type MediaFinalizeResult = {
  id: string;
  property_id: string;
  kind: MediaKind;
  classification: string;
  status: "validated";
  size_bytes: number;
  version: number;
  created_at: string;
  updated_at: string;
};

type PendingMediaSource = {
  replay: false;
  id: string;
  classification: string;
  bucket: string;
  object_key: string;
  mime: string;
  max_size_bytes: number;
  duration_seconds: number | null;
  upload_expires_at: string;
};

type FinalizeReplay = { replay: true; result: MediaFinalizeResult };
type FinalizeSource = PendingMediaSource | FinalizeReplay;

type ApiClient = {
  schema(name: "api"): {
    rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { code?: string } | null }>;
  };
};

export class MediaFinalizeNotFoundError extends Error {}
export class MediaFinalizeConflictError extends Error {}
export class MediaFinalizeUnavailableError extends Error {}

export async function finalizeMediaUpload(input: {
  actorUserId: string;
  mediaId: string;
  idempotencyKey: string;
}): Promise<MediaFinalizeResult> {
  const source = await loadPendingSource(input.actorUserId, input.mediaId, input.idempotencyKey);
  if (source.replay) return source.result;
  const expiresAt = Date.parse(source.upload_expires_at);
  if (expiresAt <= Date.now()) throw new MediaFinalizeNotFoundError();
  const client = getApiClient();
  const { url } = getSupabasePublicConfig();
  const secretKey = getSupabaseSecretKey();
  const objectUrl = new URL(`/storage/v1/object/${encodeURIComponent(source.bucket)}/${encodeURIComponent(source.object_key)}`, url);
  let response: Response;
  try {
    response = await fetch(objectUrl, {
      method: "GET",
      headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(Math.min(30_000, Math.max(1, expiresAt - Date.now()))),
    });
  } catch {
    throw new MediaFinalizeUnavailableError();
  }
  if (response.status === 404) throw new MediaFinalizeNotFoundError();
  if (!response.ok) throw new MediaFinalizeUnavailableError();
  const bytes = await readBoundedMediaResponse(response, source.max_size_bytes);
  const kind = kindForMime(source.mime);
  let verified: ValidatedMedia;
  try {
    verified = validateMediaBytes({
      kind,
      declaredMime: source.mime,
      maxSizeBytes: source.max_size_bytes,
      declaredDurationSeconds: source.duration_seconds,
      bytes,
    });
  } catch (error) {
    if (error instanceof MediaValidationError) throw error;
    throw new MediaFinalizeUnavailableError();
  }

  const publicPhoto = kind === "image" && (source.classification === "public_property" || source.classification === "public_guide");
  if (publicPhoto) {
    const photo = await sanitizePublicPhoto(bytes, source.max_size_bytes);
    verified = validateMediaBytes({
      kind,
      declaredMime: source.mime,
      maxSizeBytes: source.max_size_bytes,
      declaredDurationSeconds: null,
      bytes: photo,
    });
    const photoUrl = new URL(
      `/storage/v1/object/${encodeURIComponent(source.bucket)}/${publicPhotoObjectKey(source.id)}`, url,
    );
    await storePublicPhoto(photoUrl, photo, verified, secretKey, expiresAt);
  }

  let result: { data: unknown; error: { code?: string } | null };
  try {
    result = await client.schema("api").rpc(publicPhoto ? "finalize_public_photo_for_server" : "finalize_media_upload_for_server", {
      p_actor_user_id: input.actorUserId,
      p_media_id: input.mediaId,
      p_mime: verified.mime,
      p_size_bytes: verified.sizeBytes,
      ...(publicPhoto ? {} : { p_duration_seconds: verified.durationSeconds === null ? null : Math.ceil(verified.durationSeconds) }),
      p_sha256: verified.sha256,
      p_idempotency_key: input.idempotencyKey,
    });
  } catch {
    throw new MediaFinalizeUnavailableError();
  }
  if (result.error) {
    if (result.error.code === "23505") throw new MediaFinalizeConflictError();
    if (["42501", "P0002", "55000", "22003"].includes(result.error.code ?? "")) {
      throw new MediaFinalizeNotFoundError();
    }
    throw new MediaFinalizeUnavailableError();
  }
  if (!isMediaFinalizeResult(result.data)) throw new MediaFinalizeUnavailableError();
  return result.data;
}

async function storePublicPhoto(url: URL, bytes: Uint8Array, verified: ValidatedMedia, secret: string, expiresAt: number): Promise<void> {
  const auth = { apikey: secret, Authorization: `Bearer ${secret}` };
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) throw new MediaFinalizeNotFoundError();
  const signal = AbortSignal.timeout(Math.min(30_000, remaining));
  try {
    const stored = await fetch(url, {
      method: "POST",
      headers: { ...auth, "Content-Type": verified.mime, "x-upsert": "false", "Cache-Control": "no-store" },
      body: Uint8Array.from(bytes),
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (stored.ok) {
      await stored.body?.cancel();
      return;
    }
    await stored.body?.cancel();

    // Another finalize attempt may already have written this immutable path.
    const existing = await fetch(url, { headers: auth, cache: "no-store", redirect: "error", signal });
    if (!existing.ok) {
      await existing.body?.cancel();
      throw new MediaFinalizeUnavailableError();
    }
    const existingBytes = await readBoundedMediaResponse(existing, verified.sizeBytes);
    if (existingBytes.byteLength !== bytes.byteLength || !Buffer.from(bytes).equals(Buffer.from(existingBytes))) {
      throw new MediaFinalizeUnavailableError();
    }
  } catch {
    throw new MediaFinalizeUnavailableError();
  }
}

export async function readBoundedMediaResponse(response: Response, maxSizeBytes: number): Promise<Uint8Array> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxSizeBytes) {
    try { await response.body?.cancel(); } catch { /* body may already be closed */ }
    throw new MediaValidationError("size_limit");
  }
  if (!Number.isSafeInteger(maxSizeBytes) || maxSizeBytes < 1 || !response.body) {
    throw new MediaFinalizeUnavailableError();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxSizeBytes) {
        await reader.cancel();
        throw new MediaValidationError("size_limit");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof MediaValidationError || error instanceof MediaFinalizeUnavailableError) throw error;
    throw new MediaFinalizeUnavailableError();
  } finally {
    reader.releaseLock();
  }
  if (totalBytes === 0) throw new MediaValidationError("size_mismatch");
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function loadPendingSource(actorUserId: string, mediaId: string, idempotencyKey: string): Promise<FinalizeSource> {
  const client = getApiClient();
  let result: { data: unknown; error: { code?: string } | null };
  try {
    result = await client.schema("api").rpc("get_media_finalize_source_for_server", {
      p_actor_user_id: actorUserId,
      p_media_id: mediaId,
      p_idempotency_key: idempotencyKey,
    });
  } catch {
    throw new MediaFinalizeUnavailableError();
  }
  if (result.error) {
    if (result.error.code === "23505") throw new MediaFinalizeConflictError();
    if (["42501", "P0002"].includes(result.error.code ?? "")) throw new MediaFinalizeNotFoundError();
    throw new MediaFinalizeUnavailableError();
  }
  if (isFinalizeReplay(result.data)) {
    if (isMediaFinalizeResult(result.data.result) && result.data.result.id === mediaId) return result.data;
    throw new MediaFinalizeUnavailableError();
  }
  if (!isPendingMediaSource(result.data, mediaId)) throw new MediaFinalizeNotFoundError();
  return result.data;
}

function getApiClient(): ApiClient {
  const { url } = getSupabasePublicConfig();
  return createClient(url, getSupabaseSecretKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }) as unknown as ApiClient;
}

function kindForMime(mime: string): MediaKind {
  if (mime.startsWith("image/")) return "image";
  if (mime === "video/mp4") return "video";
  if (mime === "audio/mp4" || mime === "audio/webm") return "audio";
  if (mime === "application/pdf") return "document";
  throw new MediaValidationError("mime_mismatch");
}

function isFinalizeReplay(value: unknown): value is FinalizeReplay {
  return isRecord(value) && value.replay === true && isRecord(value.result);
}

function isPendingMediaSource(value: unknown, expectedId: string): value is PendingMediaSource {
  if (!isRecord(value)) return false;
  return value.replay === false && value.id === expectedId && typeof value.classification === "string"
    && Object.hasOwn(MEDIA_BUCKETS, value.classification)
    && MEDIA_BUCKETS[value.classification as keyof typeof MEDIA_BUCKETS] === value.bucket
    && value.object_key === expectedId
    && ["image/jpeg", "image/png", "image/webp", "video/mp4", "audio/webm", "audio/mp4", "application/pdf"].includes(value.mime as string)
    && Number.isSafeInteger(value.max_size_bytes) && Number(value.max_size_bytes) > 0
    && Number(value.max_size_bytes) <= 104857600
    && typeof value.upload_expires_at === "string" && Number.isFinite(Date.parse(value.upload_expires_at))
    && (value.duration_seconds === null || Number.isSafeInteger(value.duration_seconds));
}

function isMediaFinalizeResult(value: unknown): value is MediaFinalizeResult {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && typeof value.property_id === "string"
    && ["image", "video", "audio", "document"].includes(value.kind as string)
    && typeof value.classification === "string" && value.status === "validated"
    && Number.isSafeInteger(value.size_bytes) && Number.isSafeInteger(value.version)
    && typeof value.created_at === "string" && typeof value.updated_at === "string";
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
