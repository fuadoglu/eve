import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { getSupabasePublicConfig } from "../src/lib/env/supabase-public.ts";
import { getSupabaseSecretKey } from "../src/lib/env/supabase-server.ts";
import { finalizeMediaUpload } from "../src/modules/media/supabase-media-finalizer.ts";
import { cleanupExpiredMedia } from "../src/modules/media/supabase-media-cleanup.ts";

const { url, publishableKey } = getSupabasePublicConfig();
const projectId = process.env.EVE_MEDIA_TEST_PROJECT_ID ?? "eve";
assert.ok(projectId === "eve" || projectId === "eve-media-acceptance");
assert.equal(new URL(url).origin, projectId === "eve" ? "http://127.0.0.1:54321" : "http://127.0.0.1:55321");
const endpoint = JSON.parse(execFileSync("docker", [
  "context", "inspect", "--format", "{{json .Endpoints.docker.Host}}",
], { encoding: "utf8" }));
assert.match(endpoint, /^unix:\/\//);
if (process.env.DOCKER_HOST) assert.match(process.env.DOCKER_HOST, /^unix:\/\//);

const client = createClient(url, getSupabaseSecretKey(), {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const anonymous = createClient(url, publishableKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const actor = randomUUID();
const owner = randomUUID();
const property = randomUUID();
const media = randomUUID();
const orphan = randomUUID();
const bucket = client.storage.from("eve-public-property");
const derivative = `public-photo/${media}`;
const orphanDerivative = `public-photo/${orphan}`;
const image = await sharp({ create: { width: 24, height: 12, channels: 3, background: "#e4a012" } })
  .withMetadata({ orientation: 6 }).jpeg().toBuffer();
const psqlArgs = ["exec", "-i", `supabase_db_${projectId}`, "psql", "-X", "-qAt",
  "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];

function sql(statement: string): string {
  return execFileSync("docker", psqlArgs, { input: statement, encoding: "utf8" }).trim();
}

async function upload(key: string) {
  const result = await bucket.upload(key, image, { contentType: "image/jpeg", upsert: false });
  assert.equal(result.error, null, "synthetic Storage upload");
}

try {
  sql(`
    begin;
    insert into auth.users(id) values ('${actor}');
    insert into app_private.owner_accounts(id,owner_user_id) values ('${owner}','${actor}');
    insert into app_private.properties(id,owner_account_id,name,area) values ('${property}','${owner}','Synthetic media','Bakı');
    insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,
      size_bytes,state,created_at,upload_expires_at) values
      ('${media}','${owner}','${property}','public_property','eve-public-property','${media}','image/jpeg',
        ${image.byteLength},'pending',now(),now()+interval '15 minutes'),
      ('${orphan}','${owner}','${property}','public_property','eve-public-property','${orphan}','image/jpeg',
        ${image.byteLength},'pending',now()-interval '26 hours',now()-interval '25 hours');
    commit;
  `);
  await upload(media);
  await upload(orphan);
  await upload(orphanDerivative);

  const request = { actorUserId: actor, mediaId: media, idempotencyKey: randomUUID() };
  const result = await finalizeMediaUpload(request);
  assert.equal(result.status, "validated");
  assert.deepEqual(await finalizeMediaUpload(request), result, "same-key retry returns the acknowledged result");
  const stored = await bucket.download(derivative);
  assert.equal(stored.error, null, "canonical public photo exists");
  assert.ok(stored.data);
  const safe = await sharp(Buffer.from(await stored.data.arrayBuffer())).metadata();
  assert.equal(safe.width, 12);
  assert.equal(safe.height, 24);
  assert.equal(safe.exif, undefined);
  assert.equal(sql(`select object_key from app_private.media_assets where id='${media}';`), derivative);
  assert.equal((await bucket.download(media)).error, null, "original stays private until its upload window drains");
  for (const key of [media, derivative]) {
    const directRead = await anonymous.storage.from("eve-public-property").download(key);
    assert.ok(directRead.error, "Storage does not expose public-classification bytes directly");
  }

  const lock = spawn("docker", psqlArgs);
  const lockExit = once(lock, "exit");
  try {
    const locked = once(lock.stdout, "data", { signal: AbortSignal.timeout(5000) });
    lock.stdin.write(`begin; select id from app_private.media_assets where id='${orphan}' for update;\n`);
    const [ready] = await locked;
    assert.equal(String(ready).trim(), orphan);
    assert.deepEqual(await cleanupExpiredMedia(), { claimed: 0, completed: 0, retryable: 0 });
  } finally {
    lock.stdin.end("rollback;\n");
    const [code] = await lockExit;
    assert.equal(code, 0, "synthetic concurrent lock session closed");
  }

  const cleanup = await cleanupExpiredMedia();
  assert.deepEqual(cleanup, { claimed: 1, completed: 1, retryable: 0 });
  assert.equal(sql(`select state from app_private.media_assets where id='${orphan}';`), "deleted");
  const objects = await bucket.list("", { search: orphan });
  assert.equal(objects.error, null, "Storage listing remains available after cleanup");
  assert.equal(objects.data?.length, 0, "orphan source was physically removed");
  const derivatives = await bucket.list("public-photo", { search: orphan });
  assert.equal(derivatives.error, null, "derivative listing remains available after cleanup");
  assert.equal(derivatives.data?.length, 0, "orphan derivative was physically removed");
  assert.equal((await bucket.download(derivative)).error, null, "cleanup preserved the validated derivative");

  sql(`update app_private.media_assets set created_at=now()-interval '26 hours' where id='${media}';`);
  assert.deepEqual(await cleanupExpiredMedia(), { claimed: 1, completed: 1, retryable: 0 });
  const oldOriginal = await bucket.list("", { search: media });
  assert.equal(oldOriginal.error, null, "Storage listing remains available after original cleanup");
  assert.equal(oldOriginal.data?.length, 0, "superseded original was physically removed");
  assert.equal((await bucket.download(derivative)).error, null, "the canonical public photo remains available");
  assert.equal(sql(`select state from app_private.media_assets where id='${media}';`), "validated");
  assert.deepEqual(await cleanupExpiredMedia(), { claimed: 0, completed: 0, retryable: 0 });
  console.log("PASS synthetic Supabase Storage public-photo finalize and orphan cleanup");
} finally {
  await bucket.remove([media, derivative, orphan, orphanDerivative]);
  sql(`
    begin;
    delete from app_private.idempotency_keys where actor_scope='${actor}:finalizeMedia';
    delete from app_private.media_assets where id in ('${media}','${orphan}');
    delete from app_private.public_pages where property_id='${property}';
    delete from app_private.properties where id='${property}';
    delete from app_private.owner_accounts where id='${owner}';
    delete from auth.users where id='${actor}';
    commit;
  `);
}
