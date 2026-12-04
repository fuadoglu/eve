import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "../../lib/env/supabase-public.ts";
import { getSupabaseSecretKey } from "../../lib/env/supabase-server.ts";
import { MEDIA_BUCKETS, publicPhotoObjectKey } from "./media-storage-contract.ts";

const BATCH_SIZE = 10;
const REQUEST_TIMEOUT_MS = 10_000;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const BUCKETS: ReadonlySet<string> = new Set(Object.values(MEDIA_BUCKETS));

type CleanupClaim = {
  id: string;
  bucket: string;
  lease_token: string;
  delete_derivative: boolean;
};

export async function cleanupExpiredMedia(): Promise<{ claimed: number; completed: number; retryable: number }> {
  const { url } = getSupabasePublicConfig();
  const origin = new URL(url).origin;
  const client = createClient(url, getSupabaseSecretKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch(input, options) {
        if (new URL(typeof input === "object" && "url" in input ? input.url : input).origin !== origin) {
          throw new Error("media_cleanup_wrong_origin");
        }
        return fetch(input, { ...options, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      },
    },
  });
  const api = client.schema("api");
  const { data, error } = await api.rpc("claim_media_cleanup_for_server", { p_limit: BATCH_SIZE });
  if (error || !Array.isArray(data) || data.length > BATCH_SIZE || !data.every(isCleanupClaim)) {
    throw new Error("media_cleanup_claim_failed");
  }
  const claims: CleanupClaim[] = data;

  let completed = 0;
  for (const claim of claims) {
    const paths = [claim.id];
    if (claim.delete_derivative) paths.push(publicPhotoObjectKey(claim.id));

    // An empty successful removal is also safe to acknowledge on a retry.
    const removed = await client.storage.from(claim.bucket).remove(paths);
    if (removed.error || !Array.isArray(removed.data)) continue;

    const ack = await api.rpc("complete_media_cleanup_for_server", {
      p_media_id: claim.id, p_lease_token: claim.lease_token,
    });
    if (!ack.error && ack.data === true) completed++;
  }
  return { claimed: claims.length, completed, retryable: claims.length - completed };
}

function isCleanupClaim(value: unknown): value is CleanupClaim {
  if (typeof value !== "object" || value === null) return false;
  const claim = value as Partial<CleanupClaim>;
  return typeof claim.id === "string" && UUID.test(claim.id)
    && typeof claim.lease_token === "string" && UUID.test(claim.lease_token)
    && typeof claim.bucket === "string" && BUCKETS.has(claim.bucket)
    && typeof claim.delete_derivative === "boolean"
    && (!claim.delete_derivative || claim.bucket === MEDIA_BUCKETS.public_property || claim.bucket === MEDIA_BUCKETS.public_guide);
}
