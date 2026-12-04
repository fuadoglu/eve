import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import sharp from "sharp";

const project = process.env.EVE_PREVIEW_TEST_PROJECT ?? "eve";
const host = { eve: "http://127.0.0.1:54321", "eve-public-preview": "http://127.0.0.1:55331",
  "eve-guide-draft": "http://127.0.0.1:55341" }[project];
assert.ok(host);
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, host);
assert.match(JSON.parse(execFileSync("docker", ["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"], {
  encoding: "utf8",
})), /^unix:\/\//);
if (process.env.DOCKER_HOST) assert.match(process.env.DOCKER_HOST, /^unix:\/\//);

const base = "http://127.0.0.1:4181";
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SECRET_KEY;
assert.ok(publishableKey && serviceKey);
const userOptions = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(host, serviceKey, userOptions);
const client = createClient(host, publishableKey, userOptions);
const owner = randomUUID();
const property = randomUUID();
const photo = randomUUID();
const path = `public-photo/${photo}`;
const bucket = admin.storage.from("eve-public-property");
const email = `eve-preview-${randomUUID()}@example.test`;
const password = `${randomUUID()}aA1!`;
const image = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#46a091" } }).jpeg().toBuffer();
let actor;
let browser;
let server;
let serverExit;
let diagnostic = "";

function sql(statement) {
  return execFileSync("docker", ["exec", "-i", `supabase_db_${project}`, "psql", "-X", "-qAt",
    "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: statement, encoding: "utf8" }).trim();
}

try {
  const { data: created, error: creationError } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ok(!creationError && created.user, "synthetic account created");
  actor = created.user.id;
  const { data: signed, error: signInError } = await client.auth.signInWithPassword({ email, password });
  assert.ok(!signInError && signed.session, "synthetic session created");
  sql(`
    begin;
    insert into app_private.owner_accounts(id,owner_user_id) values ('${owner}','${actor}');
    insert into app_private.properties(id,owner_account_id,name,area,private_address)
      values ('${property}','${owner}','Sahil evi','Səbail','private-fixture-address');
    insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
      values ('${owner}','${property}','active',now()+interval '7 days');
    insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state)
      values ('${photo}','${owner}','${property}','public_property','eve-public-property','${path}','image/jpeg',${image.byteLength},'validated');
    commit;
  `);
  assert.equal((await bucket.upload(path, image, { contentType: "image/jpeg", upsert: false })).error, null);
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "4181"], {
    env: { ...process.env, APP_BASE_URL: base, CI: "true", EVE_LOCAL_TEST_ALLOW_HTTP: "1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  serverExit = once(server, "exit");
  server.stderr.setEncoding("utf8").on("data", (chunk) => { diagnostic = (diagnostic + chunk).slice(-3000); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(base).then((response) => response.ok, () => false)) break;
    if (attempt === 99) throw new Error("preview fixture server did not start");
    await delay(100);
  }

  const previewUrl = `${base}/properties/${property}/public-preview`;
  const photoUrl = `${base}/properties/public-preview/media/${photo}`;
  assert.equal((await fetch(`${previewUrl}/context`)).status, 401);
  assert.equal((await fetch(photoUrl)).status, 401);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  let cookies = [];
  const ssr = createServerClient(host, publishableKey, { cookies: {
    getAll: () => cookies, setAll: (items) => { cookies = items; },
  } });
  assert.equal((await ssr.auth.setSession(signed.session)).error, null);
  await context.addCookies(cookies.map(({ name, value }) => ({ name, value, url: base, httpOnly: true, sameSite: "Lax" })));
  const page = await context.newPage();
  const loaded = page.waitForResponse(`${previewUrl}/context`);
  await page.goto(previewUrl);
  const response = await loaded;
  assert.equal(response.status(), 200);
  assert.equal(response.headers()["cache-control"], "private, no-store");
  const body = await response.json();
  assert.deepEqual(body.media, [{ id: photo }]);
  assert.equal(body.price_enabled, false);
  assert.equal(body.dates_enabled, false);
  assert.doesNotMatch(JSON.stringify(body), /private-fixture-address|owner_account_id|supabase|object_key|bucket/);
  const loadedImage = await context.request.get(photoUrl);
  assert.equal(loadedImage.status(), 200);
  assert.equal(loadedImage.headers()["cache-control"], "private, no-store");
  assert.equal(loadedImage.headers()["content-type"], "image/jpeg");
  assert.deepEqual([...(await loadedImage.body())], [...image]);

  await page.getByLabel("Başlıq").fill("Sakit sahil evi");
  await page.getByLabel("Təsvir").fill("Dənizə yaxın. test@example.org və 555-12-34");
  await page.getByRole("checkbox", { name: "Şəkil 1" }).check();
  await page.getByRole("button", { name: "Önbaxışı göstər" }).click();
  const preview = page.getByRole("region", { name: "İctimai görünüş" });
  await preview.getByRole("heading", { name: "Sakit sahil evi" }).waitFor();
  assert.doesNotMatch(await preview.innerText(), /test@example.org|555-12-34|private-fixture-address/);
  assert.equal(await preview.getByRole("img").getAttribute("src"), photoUrl);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(sql(`select count(*) from app_private.public_pages where property_id='${property}' and version=1 and not enabled and published_snapshot='{}'::jsonb;`), "1");

  const contentUrl = `${base}/api/v1/properties/${property}/public-content`;
  const settingsUrl = `${base}/api/v1/properties/${property}/public-settings`;
  const settingsResponse = await context.request.get(settingsUrl);
  assert.equal(settingsResponse.status(), 200);
  const initial = (await settingsResponse.json()).data;
  assert.deepEqual([initial.enabled, initial.show_dates, initial.show_price, initial.show_map, initial.show_exact_address],
    [false, false, false, false, false]);
  const oldPublicUrl = `${base}/p/${initial.slug}`;
  const oldPublicPhoto = `${base}/api/v1/public/properties/${initial.slug}/media/${photo}`;
  assert.equal((await fetch(oldPublicUrl)).status, 404);
  assert.equal((await fetch(oldPublicPhoto)).status, 404);
  assert.equal((await context.request.put(contentUrl, {
    headers: { Origin: "https://example.test", "Idempotency-Key": randomUUID() },
    data: { expected_version: initial.version },
  })).status(), 403);

  await page.goto(`${base}/properties/${property}/public-page`);
  await page.getByLabel("Başlıq").fill("Sakit sahil evi");
  await page.getByLabel("Təsvir").fill("Dənizə yaxın. test@example.org və 555-12-34");
  await page.getByLabel("Enlik").fill("40.383");
  await page.getByLabel("Uzunluq").fill("49.871");
  await page.getByRole("checkbox", { name: "Şəkil 1" }).check();
  await page.getByRole("button", { name: "Önbaxışı göstər" }).click();
  const save = page.waitForResponse((value) => value.url() === contentUrl && value.request().method() === "PUT");
  await page.getByRole("button", { name: "Məzmunu saxla" }).click();
  assert.equal((await save).status(), 200);
  assert.equal((await fetch(oldPublicUrl)).status, 404);
  await page.getByRole("checkbox", { name: "İctimai səhifəni aç" }).check();
  await page.getByRole("checkbox", { name: "Xəritəni göstər" }).check();
  const accept = page.waitForResponse((value) => value.url() === settingsUrl && value.request().method() === "PATCH");
  await page.getByRole("button", { name: "Ayarları saxla" }).click();
  assert.equal((await accept).status(), 200);

  const publicPage = await browser.newPage({ viewport: { width: 320, height: 760 } });
  const publishedHtml = await publicPage.goto(oldPublicUrl);
  assert.equal(publishedHtml.status(), 200);
  assert.match(publishedHtml.headers()["x-robots-tag"], /noindex.*nofollow.*noarchive/);
  await publicPage.getByRole("heading", { name: "Sakit sahil evi" }).waitFor();
  assert.equal(await publicPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const projected = await fetch(`${base}/api/v1/public/properties/${initial.slug}`);
  assert.equal(projected.status, 200);
  const projection = (await projected.json()).data;
  assert.deepEqual(projection.map, { latitude: 40.38, longitude: 49.87, precision: "approximate" });
  assert.equal(projection.nightly_minor, undefined);
  assert.equal(projection.map.address_label, undefined);
  assert.equal(await publicPage.locator('meta[property="og:title"]').getAttribute("content"), projection.title);
  assert.equal(await publicPage.locator('meta[property="og:description"]').getAttribute("content"), projection.description);
  assert.equal(await publicPage.locator('meta[property="og:image"]').getAttribute("content"), oldPublicPhoto);
  const forbidden = /test@example.org|555-12-34|private-fixture-address|owner_account_id|object_key|eve-public-property/;
  assert.doesNotMatch(await publicPage.content(), forbidden);
  assert.doesNotMatch(JSON.stringify(projection), forbidden);
  const publicPhoto = await fetch(oldPublicPhoto);
  assert.equal(publicPhoto.status, 200);
  assert.deepEqual(Buffer.from(await publicPhoto.arrayBuffer()), image);
  assert.equal((await fetch(`${base}/api/v1/public/properties/${initial.slug}/media/${randomUUID()}`)).status, 404);

  await page.getByRole("button", { name: "Keçidi dəyiş" }).click();
  const rotate = page.waitForResponse((value) => value.url() === `${settingsUrl}/rotate` && value.request().method() === "POST");
  await page.getByRole("button", { name: "Yeni keçid yarat" }).click();
  const rotated = await rotate;
  assert.equal(rotated.status(), 200);
  const { slug } = (await rotated.json()).data;
  assert.notEqual(slug, initial.slug);
  assert.equal((await fetch(oldPublicUrl)).status, 404);
  assert.equal((await fetch(oldPublicPhoto)).status, 404);
  assert.equal((await fetch(`${base}/p/${slug}`)).status, 200);

  sql(`update app_private.subscriptions set state='expired', current_end=now()-interval '1 hour' where property_id='${property}';`);
  assert.equal((await fetch(`${base}/p/${slug}`)).status, 404);
  assert.equal((await fetch(`${base}/api/v1/public/properties/${slug}/media/${photo}`)).status, 404);
  await page.reload();
  await page.getByText("Abunə aktiv olmadığından ictimai səhifə bağlıdır.").waitFor();
  assert.equal(await page.getByRole("checkbox", { name: "İctimai səhifəni aç" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Keçidi dəyiş" }).count(), 1);
  assert.equal((await context.request.get(`${previewUrl}/context`)).status(), 403);
  assert.ok([403, 404].includes((await context.request.get(photoUrl)).status()));
  console.log("PASS local browser: private preview, owner publication, public DTO/photo, rotation and expiry");
} catch (error) {
  const safe = diagnostic.split("\n").filter((line) => line.startsWith("Error:")).join("\n");
  if (safe) console.error(safe);
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) server.kill("SIGTERM");
  if (serverExit) await serverExit;
  await bucket.remove([path]);
  if (actor) {
    sql(`
      begin;
      delete from app_private.media_bindings where media_asset_id='${photo}';
      delete from app_private.media_assets where id='${photo}';
      delete from app_private.subscriptions where property_id='${property}';
      delete from app_private.public_pages where property_id='${property}';
      delete from app_private.properties where id='${property}';
      delete from app_private.owner_accounts where id='${owner}';
      commit;
    `);
    await admin.auth.admin.deleteUser(actor);
  }
}
