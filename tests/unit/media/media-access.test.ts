import assert from "node:assert/strict";
import test from "node:test";
import type { SessionProvider } from "../../../src/modules/identity/session-contract.ts";
import {
  handleAuthenticatedMediaContent, handleLinkSession, handleMediaAccess,
  handleScopedMediaAccess, handleScopedMediaContent,
} from "../../../src/modules/media/media-access-handlers.ts";
import { fetchPrivateMedia, MediaAccessExpiredError, MediaAccessUnavailableError } from "../../../src/modules/media/supabase-media-access.ts";
import { createMediaProxyUrl, hashScopedLinkToken, validatePrivateMediaSource, verifyMediaProxySignature, type MediaAccessSource } from "../../../src/modules/media/media-proxy-contract.ts";

import { createScopedLinkSession, readScopedLinkSession } from "../../../src/modules/media/scoped-link-session.ts";

const id = "a0222300-0000-4000-8000-000000000011";
const token = "x".repeat(43);
const secret = "server-only-signing-key-for-media-tests-2026";
const appUrl = new URL("https://eve.example");

function scopeCookie(hash: string, expiry = Math.floor(Date.now() / 1000) + 300): string {
  return `eve_scope=${createScopedLinkSession(hash, expiry, secret)}`;
}
const source: MediaAccessSource = {
  id, classification: "private_task", bucket: "eve-private-task", object_key: id,
  mime: "image/png", size_bytes: 4, link_expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
};

function session(userId: string | null): SessionProvider {
  return {
    async getCurrentUserId() { return userId; },
    async isCurrentSessionActive() { return userId !== null; },
    async signOutCurrentSession() {}, async revokeAllSessions() {}, async signOutAllSessions() {},
  };
}

function cookieRequest(url: string, cookie?: string): Request {
  return new Request(url, { headers: cookie ? { cookie } : {} });
}

test("Storage download uses the configured origin and refuses redirected responses", async (t) => {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "https://storage.eve.example",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "synthetic-publishable-key",
    SUPABASE_SECRET_KEY: "synthetic-server-key",
  };
  const originalEnv = Object.entries(env).map(([key]) => [key, process.env[key]] as const);
  t.after(() => {
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, env);

  const request = t.mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    assert.equal(url.toString(), `https://storage.eve.example/storage/v1/object/eve-private-task/${id}`);
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/object" } });
  });
  await assert.rejects(fetchPrivateMedia(source), MediaAccessUnavailableError);
  assert.equal(request.mock.callCount(), 1);
});

test("private media sources are restricted to the matching bucket and exact media object key", () => {
  assert.equal(validatePrivateMediaSource(source, id), true);
  assert.equal(validatePrivateMediaSource({ ...source, bucket: "eve-private-receipt" }, id), false);
  assert.equal(validatePrivateMediaSource({ ...source, object_key: `archive/${id}` }, id), false);
  assert.equal(validatePrivateMediaSource({ ...source, object_key: `https://elsewhere.example/${id}` }, id), false);
});

test("proxy signatures bind media, expiry and authorization mode and expire after five minutes", async () => {
  const signed = await createMediaProxyUrl({ baseUrl: "https://eve.example/api/v1/media/x/access", mediaId: id,
    signingSecret: secret, nowSeconds: 1_800_000_000 });
  const url = new URL(signed.url);
  assert.equal(url.pathname, `/api/v1/media/${id}/content`);
  assert.equal(await verifyMediaProxySignature({ mediaId: id, expiresAtSeconds: Number(url.searchParams.get("exp")),
    signature: url.searchParams.get("sig")!, signingSecret: secret, nowSeconds: 1_800_000_001 }), true);
  assert.equal(await verifyMediaProxySignature({ mediaId: "a0222300-0000-4000-8000-000000000012",
    expiresAtSeconds: Number(url.searchParams.get("exp")), signature: url.searchParams.get("sig")!,
    signingSecret: secret, nowSeconds: 1_800_000_001 }), false);
  assert.equal(await verifyMediaProxySignature({ mediaId: id, expiresAtSeconds: Number(url.searchParams.get("exp")),
    signature: url.searchParams.get("sig")!, signingSecret: secret, nowSeconds: 1_800_000_301 }), false);
  const scoped = await createMediaProxyUrl({ baseUrl: "https://eve.example", mediaId: id, signingSecret: secret,
    scopeHash: await hashScopedLinkToken(token), linkExpiresAt: new Date(1_800_000_060 * 1000).toISOString(),
    nowSeconds: 1_800_000_000 });
  assert.equal(Number(new URL(scoped.url).searchParams.get("exp")), 1_800_000_060);
  assert.equal(new URL(scoped.url).pathname, `/api/v1/s/media/${id}/content`);
  assert.ok(!scoped.url.includes(token));
});

test("authenticated access returns a same-origin short-lived proxy only after active-session source authorization", async () => {
  let actor = "";
  const response = await handleMediaAccess(new Request(`https://eve.example/api/v1/media/${id}/access`), id,
    session("user-a"), async (actorId, mediaId) => { actor = actorId; assert.equal(mediaId, id); return source; }, secret);
  assert.equal(actor, "user-a");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const body = await response.json() as { data: { media_id: string; url: string; expires_at: string } };
  assert.equal(body.data.media_id, id);
  assert.equal(new URL(body.data.url).origin, "https://eve.example");
  assert.equal(Date.parse(body.data.expires_at) - Date.now() < 301_000, true);
});

test("link exchange is same-origin, accepts only the token field and sets a scoped HttpOnly cookie with no-store", async () => {
  let hash = "";
  const request = new Request("https://localhost/api/v1/link-session", {
    method: "POST", headers: { origin: appUrl.origin, host: appUrl.host, "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  const response = await handleLinkSession(request, async (value) => {
    hash = value;
    return { resource_type: "task", expires_at: new Date(Date.now() + 60_000).toISOString() };
  }, appUrl, secret);
  assert.equal(hash, await hashScopedLinkToken(token));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie") ?? "", /HttpOnly; SameSite=Strict; Secure/);
  const issued = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  assert.match(issued, /^eve_scope=v1\.\d+\.[a-f0-9]{64}\.[A-Za-z0-9_-]{43}$/);
  assert.equal(readScopedLinkSession(cookieRequest(appUrl.href, issued), secret, token), hash);
  assert.match(response.headers.get("set-cookie") ?? "", /Path=\/api\/v1\/s\//);
  assert.doesNotMatch(response.headers.get("set-cookie") ?? "", new RegExp(token));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.doesNotMatch(await response.text(), new RegExp(token));

  const denied = await handleLinkSession(new Request("https://eve.example/api/v1/link-session", {
    method: "POST", headers: { origin: "https://attacker.example", host: appUrl.host, "content-type": "application/json" }, body: JSON.stringify({ token }),
  }), async () => { throw new Error("must_not_call"); }, appUrl, secret);
  assert.equal(denied.status, 403);
});

test("scope verification rejects stale, altered, ambiguous and unsigned cookies", async () => {
  const hash = await hashScopedLinkToken(token);
  const cookie = scopeCookie(hash);
  const differentToken = "y".repeat(43);
  const tampered = cookie.replace(hash, "0".repeat(64));
  for (const malformed of [`eve_scope=${hash}`, tampered, `${cookie}; ${cookie}`,
    scopeCookie(hash, Math.floor(Date.now() / 1000) - 1)]) {
    assert.equal(readScopedLinkSession(cookieRequest(appUrl.href, malformed), secret), null);
  }
  assert.equal(readScopedLinkSession(cookieRequest(appUrl.href, cookie), secret, differentToken), null);
  assert.equal(readScopedLinkSession(cookieRequest(appUrl.href, cookie), "other-signing-key", token), null);
  assert.equal(readScopedLinkSession(cookieRequest(appUrl.href, cookie), secret), hash);
});

test("scoped media access checks the issued cookie and emits URLs only at the configured app origin", async () => {
  let queries = 0;
  const resolve = async (_hash: string, mediaId: string) => {
    queries++;
    assert.equal(mediaId, id);
    return source;
  };
  const forwardedUrl = `https://reverse-proxy.example/api/v1/s/${token}/media/${id}/access`;
  const hash = await hashScopedLinkToken(token);
  for (const cookie of [undefined, `eve_scope=${hash}`]) {
    const denied = await handleScopedMediaAccess(cookieRequest(forwardedUrl, cookie), token, id, resolve, secret, appUrl);
    assert.equal(denied.status, 404);
  }
  assert.equal(queries, 0);

  const allowed = await handleScopedMediaAccess(cookieRequest(forwardedUrl, scopeCookie(hash)),
    token, id, resolve, secret, appUrl);
  assert.equal(allowed.status, 200);
  assert.equal(queries, 1);
  const body = await allowed.json() as { data: { proxy_url: string; access_mode: string } };
  const url = new URL(body.data.proxy_url);
  assert.equal(url.origin, appUrl.origin);
  assert.equal(url.pathname, `/api/v1/s/media/${id}/content`);
  assert.ok(!JSON.stringify(body).includes(token));
  assert.equal(body.data.access_mode, "revalidated_proxy");
});

test("expired or revoked scoped links map to the documented 410 response", async () => {
  const response = await handleScopedMediaAccess(cookieRequest(`https://eve.example/api/v1/s/${token}/media/${id}/access`,
    scopeCookie(await hashScopedLinkToken(token))), token, id, async () => {
    throw new MediaAccessExpiredError();
  }, secret, appUrl);
  assert.equal(response.status, 410);
  const payload = await response.json() as { error: { code: string } };
  assert.equal(payload.error.code, "LINK_EXPIRED");
});

test("tokenless and existing scoped content paths authorize each GET before streaming no-store bytes", async () => {
  const tokenHash = await hashScopedLinkToken(token);
  const signed = await createMediaProxyUrl({ baseUrl: appUrl.origin, mediaId: id,
    signingSecret: secret, scopeHash: tokenHash, linkExpiresAt: source.link_expires_at! });
  const sessionCookie = scopeCookie(tokenHash);
  let sourceCalls = 0;
  let storageCalls = 0;
  let revoked = false;
  const resolve = async (scope: string, mediaId: string) => {
    sourceCalls++;
    assert.equal(scope, tokenHash);
    assert.equal(mediaId, id);
    if (revoked) throw new MediaAccessExpiredError();
    return source;
  };
  const fetchObject = async () => {
    storageCalls++;
    return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "content-length": "4" } });
  };
  const url = signed.url;
  for (const cookie of [undefined, `eve_scope=${tokenHash}`, scopeCookie(await hashScopedLinkToken("y".repeat(43)))]) {
    const denied = await handleScopedMediaContent(cookieRequest(url, cookie), undefined, id, resolve, secret, fetchObject);
    assert.equal(denied.status, 404);
  }
  assert.equal(sourceCalls, 0);
  assert.equal(storageCalls, 0);

  const response = await handleScopedMediaContent(cookieRequest(url, sessionCookie), undefined, id, resolve, secret, fetchObject);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3, 4]);

  const legacyUrl = new URL(url);
  legacyUrl.pathname = `/api/v1/s/${token}/media/${id}/content`;
  const legacy = await handleScopedMediaContent(cookieRequest(legacyUrl.href, sessionCookie), token, id, resolve, secret, fetchObject);
  assert.equal(legacy.status, 200);
  assert.deepEqual([...new Uint8Array(await legacy.arrayBuffer())], [1, 2, 3, 4]);
  assert.equal(sourceCalls, 2);
  assert.equal(storageCalls, 2);

  revoked = true;
  const replay = await handleScopedMediaContent(cookieRequest(url, sessionCookie), undefined, id, resolve, secret, fetchObject);
  assert.equal(replay.status, 410);
  assert.equal(replay.headers.get("cache-control"), "private, no-store");
  assert.equal(sourceCalls, 3);
  assert.equal(storageCalls, 2);
});

test("authenticated content requires a live session and current signed URL", async () => {
  const signed = await createMediaProxyUrl({ baseUrl: `https://eve.example/api/v1/media/${id}/access`, mediaId: id, signingSecret: secret });
  let calls = 0;
  const resolve = async () => { calls++; return source; };
  const fetchObject = async () => new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "content-length": "4" } });
  const expired = new URL(signed.url);
  expired.searchParams.set("exp", String(Math.floor(Date.now() / 1000) - 1));
  assert.equal((await handleAuthenticatedMediaContent(new Request(expired), id, session("user-a"), resolve, secret, fetchObject)).status, 404);
  assert.equal(calls, 0);
  const response = await handleAuthenticatedMediaContent(new Request(signed.url), id, session("user-a"), resolve, secret, fetchObject);
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
});
