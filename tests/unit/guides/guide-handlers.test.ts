import assert from "node:assert/strict";
import test from "node:test";
import { handleGuideCreatePost, handleGuideListGet, handleGuideLocaleGet, handleGuideLocalePut, handleGuideMediaOptionsGet } from "../../../src/modules/guides/guide-handlers.ts";

process.env.APP_BASE_URL ??= "http://localhost:3000";
const guideId = "a0231000-0000-4000-8000-000000000001";
const propertyId = "a0232000-0000-4000-8000-000000000001";
const slug = "0123456789abcdef0123456789abcdef0123456789abcdef";
const guide = { id: guideId, property_id: propertyId, stable_slug: slug, title: "Giriş", classification: "general_public",
  locales: ["az"], default_locale: "az", published_version: null, version: 1,
  created_at: "2026-12-04T00:00:00Z", updated_at: "2026-12-04T00:00:00Z" };
const locale = { guide_id: guideId, locale: "az", title: "Giriş", blocks: [], version: 2, published_at: null };
const sameOrigin = { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json" };

test("guide create enforces same-origin JSON, idempotency key, and validates server ack", async () => {
  const body = { property_id: propertyId, title: "Giriş", classification: "general_public" };
  const denied = await handleGuideCreatePost(new Request("http://localhost:3000/api/v1/guides", {
    method: "POST", headers: { ...sameOrigin, origin: "https://attacker.test", "idempotency-key": "guide-create-key-00001" }, body: JSON.stringify(body),
  }), async () => guide);
  assert.equal(denied.status, 403);
  const missingKey = await handleGuideCreatePost(new Request("http://localhost:3000/api/v1/guides", {
    method: "POST", headers: sameOrigin, body: JSON.stringify(body),
  }), async () => guide);
  assert.equal(missingKey.status, 400);
  let called = false;
  const ok = await handleGuideCreatePost(new Request("http://localhost:3000/api/v1/guides", {
    method: "POST", headers: { ...sameOrigin, "idempotency-key": "guide-create-key-00001" }, body: JSON.stringify(body),
  }), async (input, key) => { called = key === "guide-create-key-00001" && input.property_id === propertyId; return guide; });
  assert.equal(ok.status, 201);
  assert.equal(called, true);
  assert.equal(ok.headers.get("cache-control"), "private, no-store");
});

test("guide listing validates cursor/limit and rejects cross-property service DTO", async () => {
  const response = await handleGuideListGet(new Request(`http://localhost:3000/api/v1/properties/${propertyId}/guides?limit=2`), propertyId,
    async () => ({ items: [guide], next_cursor: null }));
  assert.equal(response.status, 200);
  const bad = await handleGuideListGet(new Request(`http://localhost:3000/api/v1/properties/${propertyId}/guides?limit=101`), propertyId,
    async () => ({ items: [guide], next_cursor: null }));
  assert.equal(bad.status, 400);
  const leak = await handleGuideListGet(new Request(`http://localhost:3000/api/v1/properties/${propertyId}/guides`), propertyId,
    async () => ({ items: [{ ...guide, property_id: "a0232000-0000-4000-8000-000000000099" }], next_cursor: null }));
  assert.equal(leak.status, 503);
});

test("locale GET binds returned locale to route and PUT requires server ack with next version", async () => {
  const get = await handleGuideLocaleGet(new Request("http://localhost:3000"), guideId, "az", async () => locale);
  assert.equal(get.status, 200);
  const wrongLocale = await handleGuideLocaleGet(new Request("http://localhost:3000"), guideId, "ru", async () => locale);
  assert.equal(wrongLocale.status, 503);
  const input = { expected_version: 1, title: "Giriş", blocks: [{ id: "a0233000-0000-4000-8000-000000000001", kind: "text", text: "Salam" }] };
  const put = await handleGuideLocalePut(new Request("http://localhost:3000/api/v1/guides", {
    method: "PUT", headers: { ...sameOrigin, "idempotency-key": "guide-save-key-00001" }, body: JSON.stringify(input),
  }), guideId, "az", async (_id, _locale, received, key) => ({ ...locale, blocks: received.blocks, version: key ? 2 : 0 }));
  assert.equal(put.status, 200);
  const staleAck = await handleGuideLocalePut(new Request("http://localhost:3000/api/v1/guides", {
    method: "PUT", headers: { ...sameOrigin, "idempotency-key": "guide-save-key-00001" }, body: JSON.stringify(input),
  }), guideId, "az", async () => ({ ...locale, version: 3 }));
  assert.equal(staleAck.status, 503);
  const missingKey = await handleGuideLocalePut(new Request("http://localhost:3000/api/v1/guides", {
    method: "PUT", headers: sameOrigin, body: JSON.stringify(input),
  }), guideId, "az", async () => locale);
  assert.equal(missingKey.status, 400);
  const crossOrigin = await handleGuideLocalePut(new Request("http://localhost:3000/api/v1/guides", {
    method: "PUT", headers: { ...sameOrigin, origin: "https://attacker.test", "idempotency-key": "guide-save-key-00001" }, body: JSON.stringify(input),
  }), guideId, "az", async () => locale);
  assert.equal(crossOrigin.status, 403);
});

test("media picker response is bounded, typed, and has only safe fields", async () => {
  const mediaId = "a0234000-0000-4000-8000-000000000001";
  const good = await handleGuideMediaOptionsGet(guideId, async () => ({ items: [{ id: mediaId, kind: "image" }], next_cursor: null }));
  assert.equal(good.status, 200);
  const bad = await handleGuideMediaOptionsGet(guideId, async () => ({ items: [{ id: mediaId, kind: "image", object_key: "secret" }], next_cursor: null }));
  assert.equal(bad.status, 503);
});
