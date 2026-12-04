import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import sharp from "sharp";
import { MediaValidationError } from "../../../src/modules/media/media-validation.ts";
import { sanitizePublicPhoto } from "../../../src/modules/media/public-photo.ts";
import { finalizeMediaUpload, MediaFinalizeUnavailableError } from "../../../src/modules/media/supabase-media-finalizer.ts";

async function originalPhoto(format: "jpeg" | "png" | "webp") {
  return sharp({ create: { width: 24, height: 12, channels: 3, background: "#f7a025" } })
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD0: { Artist: "synthetic-private-metadata", Orientation: "6" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 22/1 12/1" },
    })
    .toFormat(format)
    .toBuffer();
}

for (const format of ["jpeg", "png", "webp"] as const) {
  test(`public ${format} keeps visual orientation while removing EXIF and color-profile metadata`, async () => {
    const input = await originalPhoto(format);
    const original = await sharp(input).metadata();
    assert.equal(original.orientation, 6);
    assert.ok(original.exif?.includes(Buffer.from("synthetic-private-metadata")));

    const bytes = await sanitizePublicPhoto(input, 15 * 1024 * 1024);
    const sanitized = await sharp(bytes).metadata();
    assert.equal(sanitized.format, format);
    assert.equal(sanitized.width, 12);
    assert.equal(sanitized.height, 24);
    assert.equal(sanitized.exif, undefined);
    assert.equal(sanitized.orientation, undefined);
    assert.equal(sanitized.iptc, undefined);
    assert.equal(sanitized.xmp, undefined);
    assert.equal(sanitized.icc, undefined);
  });
}

test("public photos must decode and fit within the reserved output size", async () => {
  await assert.rejects(sanitizePublicPhoto(new Uint8Array([0xff, 0xd8, 0xff]), 1024),
    (error) => error instanceof MediaValidationError && error.code === "invalid_container");
  await assert.rejects(sanitizePublicPhoto(await originalPhoto("jpeg"), 20),
    (error) => error instanceof MediaValidationError && error.code === "size_limit");
});

test("public finalize stores sanitized bytes under a separate immutable key before the database acknowledgement", async (t) => {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "https://storage.eve.example",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "synthetic-publishable-key",
    SUPABASE_SECRET_KEY: "synthetic-server-key",
  };
  const previous = Object.keys(env).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const id = "02231000-0000-4000-8003-000000000001";
  const owner = "02231000-0000-4000-8000-000000000001";
  const property = "02231000-0000-4000-8002-000000000001";
  const original = await originalPhoto("jpeg");
  const events: string[] = [];
  let derivative: Buffer | undefined;
  let writeConflict = false;
  let mismatch = false;
  const result = {
    id, property_id: property, kind: "image", classification: "public_property",
    status: "validated", size_bytes: 0, version: 2,
    created_at: "2026-12-04T09:00:00Z", updated_at: "2026-12-04T09:05:00Z",
  };
  t.mock.method(globalThis, "fetch", async (input: URL | string, options: RequestInit) => {
    const url = new URL(input);
    switch (url.pathname) {
      case "/rest/v1/rpc/get_media_finalize_source_for_server":
        events.push("source authorized");
        return Response.json({
          replay: false, id, classification: "public_property", bucket: "eve-public-property",
          object_key: id, mime: "image/jpeg", max_size_bytes: original.byteLength, duration_seconds: null,
          upload_expires_at: new Date(Date.now() + 60_000).toISOString(),
        });
      case `/storage/v1/object/eve-public-property/${id}`:
        events.push("original read");
        return new Response(original, { headers: { "content-length": String(original.byteLength) } });
      case `/storage/v1/object/eve-public-property/public-photo/${id}`:
        if (options.method !== "POST") {
          events.push("existing derivative checked");
          assert.ok(derivative);
          return new Response(mismatch ? Uint8Array.from(derivative, (byte) => byte ^ 1) : derivative);
        }
        events.push("derivative written");
        assert.equal(new Headers(options.headers).get("x-upsert"), "false");
        assert.equal(options.redirect, "error");
        if (writeConflict) return Response.json({ code: "ResourceAlreadyExists" }, { status: 409 });
        derivative = Buffer.from(options.body as Uint8Array);
        assert.equal((await sharp(derivative).metadata()).exif, undefined);
        return Response.json({});
      case "/rest/v1/rpc/finalize_public_photo_for_server": {
        events.push("database acknowledged");
        assert.ok(derivative);
        const request = JSON.parse(String(options.body));
        assert.equal(request.p_size_bytes, derivative.byteLength);
        assert.equal(request.p_sha256, createHash("sha256").update(derivative).digest("hex"));
        assert.equal(request.p_actor_user_id, owner);
        result.size_bytes = derivative.byteLength;
        return Response.json(result);
      }
      default: throw new Error("unexpected media adapter request");
    }
  });
  assert.deepEqual(await finalizeMediaUpload({ actorUserId: owner, mediaId: id, idempotencyKey: "photo-fixture-test-01" }), result);
  assert.deepEqual(events, ["source authorized", "original read", "derivative written", "database acknowledged"]);

  writeConflict = true;
  events.length = 0;
  assert.deepEqual(await finalizeMediaUpload({ actorUserId: owner, mediaId: id, idempotencyKey: "photo-fixture-test-02" }), result);
  assert.deepEqual(events, [
    "source authorized", "original read", "derivative written", "existing derivative checked", "database acknowledged",
  ]);

  mismatch = true;
  events.length = 0;
  await assert.rejects(
    finalizeMediaUpload({ actorUserId: owner, mediaId: id, idempotencyKey: "photo-fixture-test-03" }),
    MediaFinalizeUnavailableError,
  );
  assert.deepEqual(events, ["source authorized", "original read", "derivative written", "existing derivative checked"]);
});
