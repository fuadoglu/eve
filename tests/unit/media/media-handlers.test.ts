import assert from "node:assert/strict";
import test from "node:test";
import type { SessionProvider } from "../../../src/modules/identity/session-contract.ts";
import { SessionUnauthorizedError } from "../../../src/modules/identity/session-contract.ts";
import { handleMediaFinalize } from "../../../src/modules/media/media-handlers.ts";
import { MediaValidationError } from "../../../src/modules/media/media-validation.ts";
import { readBoundedMediaResponse, type MediaFinalizeResult } from "../../../src/modules/media/supabase-media-finalizer.ts";

const mediaId = "a0222300-0000-4000-8000-000000000011";
const appUrl = new URL("https://eve.example");
const result: MediaFinalizeResult = {
  id: mediaId,
  property_id: "a0222200-0000-4000-8000-000000000011",
  kind: "image",
  classification: "public_property",
  status: "validated",
  size_bytes: 4,
  version: 2,
  created_at: "2026-11-14T00:00:00Z",
  updated_at: "2026-11-14T00:00:00Z",
};

function session(userId: string | null): SessionProvider {
  return {
    async getCurrentUserId() { return userId; },
    async isCurrentSessionActive() { return userId !== null; },
    async signOutCurrentSession() {},
    async revokeAllSessions() {},
    async signOutAllSessions() {},
  };
}

function request(options: { origin?: string; host?: string; requestUrl?: string; key?: string; body?: string } = {}): Request {
  return new Request(options.requestUrl ?? `https://eve.example/api/v1/media/${mediaId}/finalize`, {
    method: "POST",
    headers: {
      origin: options.origin ?? appUrl.origin,
      host: options.host ?? appUrl.host,
      "content-type": "application/json",
      "idempotency-key": options.key ?? "media-finalize-key-0001",
    },
    body: options.body ?? "{}",
  });
}

test("finalize handler returns success only after server operation acknowledges", async () => {
  let called = false;
  const response = await handleMediaFinalize(request(), mediaId, session("actor-1"), async (input) => {
    called = true;
    assert.equal(input.actorUserId, "actor-1");
    assert.equal(input.mediaId, mediaId);
    assert.equal(input.idempotencyKey, "media-finalize-key-0001");
    return result;
  }, appUrl);
  assert.equal(called, true);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual((await response.json() as { data: MediaFinalizeResult }).data, result);
});

test("rejects foreign origins, non-empty bodies and invalid idempotency keys before provider calls", async () => {
  let calls = 0;
  const finalize = async () => { calls++; return result; };
  assert.equal((await handleMediaFinalize(request({ origin: "https://attacker.example" }), mediaId, session("actor-1"), finalize, appUrl)).status, 403);
  assert.equal((await handleMediaFinalize(request({ body: JSON.stringify({ actor_id: "forged" }) }), mediaId, session("actor-1"), finalize, appUrl)).status, 422);
  assert.equal((await handleMediaFinalize(request({ key: "short" }), mediaId, session("actor-1"), finalize, appUrl)).status, 400);
  assert.equal(calls, 0);
});

test("validates the configured app authority when Next normalizes request.url", async () => {
  const requestUrl = `http://localhost:4184/api/v1/media/${mediaId}/finalize`;
  const localApp = new URL("http://127.0.0.1:4184");
  const localRequest = { requestUrl, origin: localApp.origin, host: localApp.host };
  const finalize = async () => result;
  assert.equal((await handleMediaFinalize(request(localRequest), mediaId, session("actor-1"), finalize, localApp)).status, 200);
  assert.equal((await handleMediaFinalize(request({ ...localRequest, host: "other.example" }), mediaId,
    session("actor-1"), finalize, localApp)).status, 403);
});

test("maps unauthenticated sessions and byte validation failures to safe API errors", async () => {
  const unauthorized: SessionProvider = {
    ...session(null),
    async getCurrentUserId() { throw new SessionUnauthorizedError(); },
  };
  let response = await handleMediaFinalize(request(), mediaId, unauthorized, async () => result, appUrl);
  assert.equal(response.status, 401);

  response = await handleMediaFinalize(request(), mediaId, session("actor-1"), async () => {
    throw new MediaValidationError("mime_mismatch");
  }, appUrl);
  assert.equal(response.status, 422);
  const payload = await response.json() as { error: { message: string } };
  assert.doesNotMatch(payload.error.message, /bucket|object_key|sha/i);
});

test("reads private objects under the reserved byte ceiling and cancels over-limit streams", async () => {
  const accepted = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array([1, 2])); controller.enqueue(new Uint8Array([3])); controller.close(); },
  }), { headers: { "content-length": "3" } });
  assert.deepEqual([...await readBoundedMediaResponse(accepted, 4)], [1, 2, 3]);

  let cancelled = false;
  const oversized = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array([1, 2])); controller.enqueue(new Uint8Array([3, 4])); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(readBoundedMediaResponse(oversized, 3), (error: unknown) =>
    error instanceof MediaValidationError && error.code === "size_limit");
  assert.equal(cancelled, true);

  let contentLengthCancelled = false;
  const oversizedHeader = new Response(new ReadableStream({ cancel() { contentLengthCancelled = true; } }), {
    headers: { "content-length": "10" },
  });
  await assert.rejects(readBoundedMediaResponse(oversizedHeader, 3), (error: unknown) =>
    error instanceof MediaValidationError && error.code === "size_limit");
  assert.equal(contentLengthCancelled, true);
});
