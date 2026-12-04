import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { cleanupExpiredMedia } from "../../../src/modules/media/supabase-media-cleanup.ts";

const pending = {
  id: "02232000-0000-4000-8000-000000000001",
  bucket: "eve-public-property",
  lease_token: "02232000-0000-4000-8001-000000000001",
  delete_derivative: true,
};
const rawOnly = {
  id: "02232000-0000-4000-8000-000000000002",
  bucket: "eve-public-guide",
  lease_token: "02232000-0000-4000-8001-000000000002",
  delete_derivative: false,
};

function setup(t: TestContext) {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "https://storage.eve.example",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "synthetic-publishable-key",
    SUPABASE_SECRET_KEY: "synthetic-server-key",
  };
  const original = Object.entries(env).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("cleanup acknowledges an absent upload, preserves the live derivative, and leaves a failed delete retryable", async (t) => {
  setup(t);
  t.mock.method(globalThis, "fetch", async (input: URL | string, options: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://storage.eve.example");
    assert.equal(options.redirect, "error");
    const body = JSON.parse(String(options.body));
    switch (url.pathname) {
      case "/rest/v1/rpc/claim_media_cleanup_for_server":
        assert.equal(body.p_limit, 10);
        return Response.json([pending, rawOnly]);
      case "/storage/v1/object/eve-public-property":
        assert.equal(options.method, "DELETE");
        assert.deepEqual(body.prefixes, [pending.id, `public-photo/${pending.id}`]);
        return Response.json([]);
      case "/storage/v1/object/eve-public-guide":
        assert.equal(options.method, "DELETE");
        assert.deepEqual(body.prefixes, [rawOnly.id]);
        return Response.json({ code: "StorageUnavailable" }, { status: 503 });
      case "/rest/v1/rpc/complete_media_cleanup_for_server":
        assert.deepEqual(body, { p_media_id: pending.id, p_lease_token: pending.lease_token });
        return Response.json(true);
      default: throw new Error("unexpected media cleanup request");
    }
  });
  assert.deepEqual(await cleanupExpiredMedia(), { claimed: 2, completed: 1, retryable: 1 });
});

test("cleanup rejects a noncanonical claim before any Storage request", async (t) => {
  setup(t);
  const request = t.mock.method(globalThis, "fetch", async () => Response.json([{
    ...pending, id: `archive/${pending.id}`,
  }]));
  await assert.rejects(cleanupExpiredMedia, /media_cleanup_claim_failed/);
  assert.equal(request.mock.callCount(), 1);
});
