import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { chromium } from "playwright";

// This suite writes immutable publication history. It deliberately accepts only
// a disposable local Supabase project and never deletes published fixture rows.
const project = process.env.EVE_GUIDE_PUBLICATION_TEST_PROJECT ?? (process.env.CI === "true" ? "eve" : undefined);
const inCi = process.env.CI === "true" && project === "eve" && process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:54321";
assert.ok(project && (inCi || project === "eve-guide-draft"),
  "Use the CI stack or the disposable eve-guide-draft stack.");
assert.equal(process.env.EVE_GUIDE_PUBLICATION_TEST_ALLOW_FIXTURES, "1",
  "Set EVE_GUIDE_PUBLICATION_TEST_ALLOW_FIXTURES=1 to acknowledge persistent synthetic fixtures.");
const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL;
assert.ok(supabase === (inCi ? "http://127.0.0.1:54321" : "http://127.0.0.1:55341"),
  "Only a loopback Supabase URL is accepted.");
assert.match(JSON.parse(execFileSync("docker", ["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"], { encoding: "utf8" })), /^unix:\/\//);
if (process.env.DOCKER_HOST) assert.match(process.env.DOCKER_HOST, /^unix:\/\//);
assert.ok(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY && process.env.SUPABASE_SECRET_KEY);

const base = process.env.EVE_GUIDE_PUBLICATION_APP_URL ?? "http://127.0.0.1:4183";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SECRET_KEY;
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(supabase, serviceKey, options);
const auth = createClient(supabase, publicKey, options);
const ids = {
  owner: randomUUID(), property: randomUUID(), photo: randomUUID(), guestPhoto: randomUUID(),
  ownerEmail: `eve-pub-${randomUUID()}@example.test`, guestName: `EVE fixture ${randomUUID()}`,
};
const password = `${randomUUID()}aA1!`;
const testNonce = randomUUID();
const fixtureLabel = `EVE-PUB-${testNonce}`;
const privatePropertyLabel = `Private property ${testNonce}`;
const evidenceDir = process.env.EVE_GUIDE_PUBLICATION_EVIDENCE_DIR ?? `/tmp/eve-0232-publication-evidence-${project}`;
let actor;
let server;
let browser;
let context;
let appStarted = false;
const checks = [];
const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 24, g: 97, b: 141 } } }).jpeg().toBuffer();

function sql(statement) {
  return execFileSync("docker", ["exec", "-i", `supabase_db_${project}`, "psql", "-X", "-qAt", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], {
    input: statement, encoding: "utf8",
  }).trim();
}

function check(name, passed = true) {
  assert.ok(passed, name);
  checks.push(name);
}

async function request(path, init) {
  return fetch(new URL(path, base), { ...init, redirect: "manual" });
}

async function upload(bucket, objectKey) {
  const result = await admin.storage.from(bucket).upload(objectKey, jpeg, { contentType: "image/jpeg", upsert: false });
  assert.equal(result.error, null, `uploaded ${bucket} fixture object`);
}

async function waitForApp() {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(base)).status < 500) return; } catch { /* server not ready */ }
    await delay(250);
  }
  throw new Error("Next.js test server did not become ready");
}

async function screenshot(name, page) {
  await page.screenshot({ path: `${evidenceDir}/${name}.png`, fullPage: true });
}

try {
  await mkdir(evidenceDir, { recursive: true });
  const created = await admin.auth.admin.createUser({ email: ids.ownerEmail, password, email_confirm: true });
  assert.equal(created.error, null);
  actor = created.data.user.id;
  const signedIn = await auth.auth.signInWithPassword({ email: ids.ownerEmail, password });
  assert.equal(signedIn.error, null);
  assert.ok(signedIn.data.session);

  sql(`
    begin;
    insert into app_private.owner_accounts(id,owner_user_id) values ('${ids.owner}','${actor}');
    insert into app_private.properties(id,owner_account_id,name,area) values ('${ids.property}','${ids.owner}','${privatePropertyLabel}','Bakı');
    insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
      values ('${ids.owner}','${ids.property}','active',now()+interval '30 days');
    insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state)
      values ('${ids.photo}','${ids.owner}','${ids.property}','public_guide','eve-public-guide','public-photo/${ids.photo}','image/jpeg',${jpeg.length},'validated'),
             ('${ids.guestPhoto}','${ids.owner}','${ids.property}','private_guest','eve-private-guest','${ids.guestPhoto}','image/jpeg',${jpeg.length},'validated');
    commit;
  `);
  await upload("eve-public-guide", `public-photo/${ids.photo}`);
  await upload("eve-private-guest", ids.guestPhoto);

  const env = { ...process.env, APP_BASE_URL: base, CI: "true", EVE_LOCAL_TEST_ALLOW_HTTP: "1" };
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", new URL(base).port], {
    env, stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (buf) => process.stdout.write(buf));
  server.stderr.on("data", (buf) => process.stderr.write(buf));
  await waitForApp();
  appStarted = true;
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 1 });
  let cookieJar = [];
  const ssr = createServerClient(supabase, publicKey, {
    cookies: { getAll: () => cookieJar, setAll: (items) => { cookieJar = items; } },
  });
  assert.equal((await ssr.auth.setSession(signedIn.data.session)).error, null);
  await context.addCookies(cookieJar.map(({ name, value }) => ({ name, value, url: base, httpOnly: true, sameSite: "Lax" })));
  const page = await context.newPage();
  const nonAppRequests = [];
  page.on("request", (r) => { if (!r.url().startsWith(base) && !r.url().startsWith(supabase)) nonAppRequests.push(r.url()); });

  // Normal owner workflow: create, save, and publish through the production panel.
  await page.goto(`${base}/properties/${ids.property}/guides`);
  await page.getByLabel("Başlıq").fill(`${fixtureLabel} ümumi`);
  const createWait = page.waitForResponse((r) => r.url() === `${base}/api/v1/guides` && r.request().method() === "POST");
  await page.getByRole("button", { name: "Qaralama yarat" }).click();
  const createResponse = await createWait;
  assert.equal(createResponse.status(), 201);
  const guide = (await createResponse.json()).data;
  await page.getByRole("heading", { name: `${fixtureLabel} ümumi`, exact: true }).waitFor();
  await page.getByRole("button", { name: "Mətn əlavə et" }).click();
  await page.getByLabel("Mətn").fill(`${fixtureLabel} PUBLISHED TEXT`);
  const saveWait = page.waitForResponse((r) => r.url() === `${base}/api/v1/guides/${guide.id}/locales/az` && r.request().method() === "PUT");
  await page.getByRole("button", { name: "Qaralamanı saxla" }).click();
  const saveAck = await saveWait;
  assert.equal(saveAck.status(), 200);
  await page.getByText("Qaralama saxlanıldı.", { exact: true }).waitFor();
  const savedRequest = saveAck.request();
  const exactReplay = await context.request.put(savedRequest.url(), {
    headers: { Origin: base, "Idempotency-Key": savedRequest.headers()["idempotency-key"] },
    data: savedRequest.postDataJSON(),
  });
  assert.equal(exactReplay.status(), 200, "exact save replay retains its original acknowledgement");
  assert.equal((await exactReplay.json()).data.version, 2);
  const staleWrite = await context.request.put(savedRequest.url(), {
    headers: { Origin: base, "Idempotency-Key": randomUUID() },
    data: { ...savedRequest.postDataJSON(), expected_version: 1, title: `${fixtureLabel} STALE` },
  });
  assert.equal(staleWrite.status(), 409, "stale save is rejected at the HTTP boundary");
  await page.getByRole("button", { name: "Dərc üçün yoxla" }).click();
  await page.getByRole("button", { name: "Dil versiyasını dərc et" }).click();
  await page.getByText("Dil versiyası dərc edildi.", { exact: true }).waitFor();
  const azLocale = await request(`/api/v1/guides/${guide.id}/locales/az`, { headers: { cookie: cookieJar.map((c) => `${c.name}=${c.value}`).join("; ") } });
  assert.equal(azLocale.status, 200);
  const azData = (await azLocale.json()).data;
  const slug = guide.stable_slug;
  assert.ok(typeof slug === "string" && /^[A-Za-z0-9_-]{16,100}$/.test(slug), "published guide has stable opaque slug");
  const publicGuideResponse = await request(`/api/v1/public/guides/${slug}?locale=az`);
  assert.equal(publicGuideResponse.status, 200);
  const publicGuide = (await publicGuideResponse.json()).data;
  assert.equal(publicGuide.classification, "general_public");
  assert.ok(JSON.stringify(publicGuide).includes(`${fixtureLabel} PUBLISHED TEXT`));
  check("owner saved and published a guide via the 360px panel");
  check("public guide returns published content and opaque stable slug");

  // An un-published translation remains private; locale fallback returns published AZ.
  await page.getByLabel("Qaralama dili").selectOption("ru");
  await page.getByLabel("Başlıq").fill(`${fixtureLabel} РУССКИЙ ЧЕРНОВИК`);
  await page.getByRole("button", { name: "Mətn əlavə et" }).click();
  await page.getByLabel("Mətn").fill(`${fixtureLabel} PRIVATE DRAFT`);
  await page.getByRole("button", { name: "Qaralamanı saxla" }).click();
  await page.getByText("Qaralama saxlanıldı.", { exact: true }).waitFor();
  const fallbackRes = await request(`/api/v1/public/guides/${slug}?locale=ru`);
  assert.equal(fallbackRes.status, 200);
  const fallback = (await fallbackRes.json()).data;
  assert.equal(fallback.locale, "az");
  assert.ok(JSON.stringify(fallback).includes(`${fixtureLabel} PUBLISHED TEXT`));
  assert.ok(!JSON.stringify(fallback).includes("PRIVATE DRAFT"));
  check("unpublished RU draft is not public; published AZ fallback is selected");

  // The public guide media proxy exposes only the canonical projected image.
  const safetyTitle = `${fixtureLabel} təhlükəsizlik`;
  await page.getByRole("button", { name: "Təlimat siyahısı" }).click();
  await page.getByLabel("Başlıq").fill(safetyTitle);
  await page.getByLabel("Məzmun növü").selectOption("safety_public");
  const safetyCreateWait = page.waitForResponse((r) => r.url() === `${base}/api/v1/guides` && r.request().method() === "POST");
  await page.getByRole("button", { name: "Qaralama yarat" }).click();
  const safetyCreate = await safetyCreateWait;
  assert.equal(safetyCreate.status(), 201);
  const safety = (await safetyCreate.json()).data;
  await page.getByRole("button", { name: "Vacib qeyd əlavə et" }).click();
  await page.getByLabel("Vacib qeyd").fill(`${fixtureLabel} SAFETY TEXT`);
  await page.getByRole("button", { name: "Şəkil əlavə et" }).click();
  await page.getByRole("combobox", { name: "Şəkil", exact: true }).selectOption(ids.photo);
  await page.getByLabel("Şəkil təsviri").fill("Evə giriş");
  await page.getByRole("button", { name: "Video əlavə et" }).click();
  await page.getByRole("textbox", { name: "YouTube keçidi", exact: true }).fill("https://www.youtube.com/watch?v=M7lc1UVf-VE");
  await page.getByRole("button", { name: "Qaralamanı saxla" }).click();
  await page.getByText("Qaralama saxlanıldı.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Dərc üçün yoxla" }).click();
  await page.getByRole("button", { name: "Dil versiyasını dərc et" }).click();
  await page.getByText("Dil versiyası dərc edildi.", { exact: true }).waitFor();
  const safetyLocale = (await (await request(`/api/v1/guides/${safety.id}/locales/az`, { headers: { cookie: cookieJar.map((c) => `${c.name}=${c.value}`).join("; ") } })).json()).data;
  const indexSlug = safetyLocale.guide_index_slug ?? safety.guide_index_slug;
  assert.ok(typeof indexSlug === "string" && /^[A-Za-z0-9_-]{16,100}$/.test(indexSlug), "publication returns guide index slug");
  const indexRes = await request(`/api/v1/public/guide-indexes/${indexSlug}?locale=az`);
  assert.equal(indexRes.status, 200);
  const index = (await indexRes.json()).data;
  assert.ok(index.guides.some((item) => item.slug === slug));
  assert.ok(index.guides.some((item) => item.slug === safety.stable_slug && item.title === safetyTitle));
  assert.ok(index.guides.every((item) => item.locale === "az"), "each index guide records selected locale");
  assert.ok(!JSON.stringify(index).includes(privatePropertyLabel), "private property name is absent from public index");
  const safetySlug = safety.stable_slug;
  assert.ok(safetySlug);
  const safetyPublicRes = await request(`/api/v1/public/guides/${safetySlug}?locale=az`);
  assert.equal(safetyPublicRes.status, 200);
  const safetyPublic = (await safetyPublicRes.json()).data;
  const imageBlock = safetyPublic.blocks.find((block) => block.kind === "image");
  assert.ok(imageBlock?.media?.url);
  assert.ok(!Object.keys(imageBlock.media).some((key) => ["bucket", "object_key", "owner_account_id", "property_id"].includes(key)));
  const publicPhoto = await request(imageBlock.media.url);
  assert.equal(publicPhoto.status, 200);
  assert.equal(publicPhoto.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await publicPhoto.arrayBuffer()), jpeg);
  const pagePublic = await page.goto(`${base}/g/${safetySlug}?locale=az`);
  assert.equal(pagePublic.status(), 200);
  assert.match(await page.locator("meta[name='robots']").getAttribute("content"), /noindex/);
  await screenshot("safety-public-before-expiry", page);
  check("public index and safety guide resolve with only safe media DTO and same-origin canonical photo");

  // Guest-only content and private media are never reachable through public guide resources.
  await page.goto(`${base}/properties/${ids.property}/guides`);
  await page.getByLabel("Başlıq").fill(`${fixtureLabel} qonaq məxfisi`);
  await page.getByLabel("Məzmun növü").selectOption("guest_private");
  const guestCreateWait = page.waitForResponse((r) => r.url() === `${base}/api/v1/guides` && r.request().method() === "POST");
  await page.getByRole("button", { name: "Qaralama yarat" }).click();
  const guestCreate = await guestCreateWait;
  assert.equal(guestCreate.status(), 201);
  const guest = (await guestCreate.json()).data;
  await page.getByRole("button", { name: "Mətn əlavə et" }).click();
  await page.getByLabel("Mətn").fill(`${fixtureLabel} GUEST ONLY CONTENT`);
  await page.getByRole("button", { name: "Şəkil əlavə et" }).click();
  await page.getByRole("combobox", { name: "Şəkil", exact: true }).selectOption(ids.guestPhoto);
  await page.getByLabel("Şəkil təsviri").fill("Qonaq üçün");
  await page.getByRole("button", { name: "Qaralamanı saxla" }).click();
  await page.getByText("Qaralama saxlanıldı.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Dərc üçün yoxla" }).click();
  await page.getByRole("button", { name: "Dil versiyasını dərc et" }).click();
  await page.getByText("Dil versiyası dərc edildi.", { exact: true }).waitFor();
  const publicIndexAgain = await (await request(`/api/v1/public/guide-indexes/${indexSlug}?locale=az`)).json();
  assert.ok(!JSON.stringify(publicIndexAgain).includes(guest.id));
  assert.ok(!JSON.stringify(publicIndexAgain).includes("GUEST ONLY CONTENT"));
  assert.equal((await request(`/api/v1/public/guides/${guest.stable_slug}?locale=az`)).status, 404);
  check("guest-private guide is absent from public resources");

  // Create a valid current reservation using the documented authenticated API.
  const inDate = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const outDate = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
  const reservationResponse = await context.request.post(`${base}/api/v1/reservations`, {
    headers: { Origin: base, "Idempotency-Key": randomUUID() },
    data: { property_id: ids.property, guest_name: ids.guestName, guest_phone: "+15555550123", guest_count: 1,
      check_in: inDate, check_out: outDate, total_minor: 1000, status: "confirmed" },
  });
  assert.equal(reservationResponse.status(), 201, `fixture reservation created: ${await reservationResponse.text()}`);
  const reservation = (await reservationResponse.json()).data;
  const placement = sql(`select id from app_private.reservation_placements where reservation_id='${reservation.id}' and effective_to is null limit 1;`);
  assert.match(placement, /^[0-9a-f-]{36}$/i);
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const linkId = randomUUID();
  sql(`insert into app_private.access_links(id,owner_account_id,property_id,token_hash,kind,reservation_id,placement_id,scopes,expires_at)
    values ('${linkId}','${ids.owner}','${ids.property}','${tokenHash}','guest_guide','${reservation.id}','${placement}','["guest_guide.read"]'::jsonb,now()+interval '1 day');`);
  const guestGuidePath = `/api/v1/s/${rawToken}/guest-guide?locale=az`;
  const tokenlessGuestGuidePath = "/api/v1/s/guest-guide?locale=az";
  const guestPhotoPath = `/api/v1/s/media/${ids.guestPhoto}/content`;
  assert.equal((await request(guestGuidePath)).status, 404);
  assert.equal((await request(tokenlessGuestGuidePath)).status, 404);
  assert.equal((await request(tokenlessGuestGuidePath, { headers: { cookie: `eve_scope=${tokenHash}` } })).status, 404);
  const guestFollowupRequests = [];
  page.on("request", (r) => {
    if (r.url().startsWith(`${base}/api/v1/`)) guestFollowupRequests.push(r.url());
  });
  const guestMediaRequest = page.waitForResponse((r) => r.url().includes(guestPhotoPath) && r.status() === 200);
  await page.goto(`${base}/s/${rawToken}`);
  await page.getByRole("button", { name: "Eve-də aç" }).click();
  await page.getByText(`${fixtureLabel} qonaq məxfisi`, { exact: true }).waitFor();
  await page.locator('article[lang="az"]').waitFor();
  const guestCookie = (await context.cookies(`${base}/api/v1/s/`)).find((cookie) => cookie.name === "eve_scope");
  assert.ok(guestCookie?.httpOnly && guestCookie.path === "/api/v1/s/");
  assert.match(guestCookie.value, /^v1\.\d+\.[0-9a-f]{64}\.[A-Za-z0-9_-]{43}$/);
  assert.equal(guestCookie.value.split(".")[2], tokenHash);
  const sessionCookieHeader = { cookie: `eve_scope=${guestCookie.value}` };
  const guestProjection = await request(tokenlessGuestGuidePath, { headers: sessionCookieHeader });
  assert.equal(guestProjection.status, 200);
  const guestProjectionBody = await guestProjection.text();
  assert.ok(guestProjectionBody.includes(guestPhotoPath));
  assert.ok(!guestProjectionBody.includes(rawToken));
  assert.equal((await request(guestGuidePath, { headers: sessionCookieHeader })).status, 200,
    "legacy token-path guest read remains compatible after session exchange");
  const parts = guestCookie.value.split(".");
  parts[3] = (parts[3].startsWith("A") ? "B" : "A") + parts[3].slice(1);
  assert.equal((await request(guestGuidePath, { headers: { cookie: `eve_scope=${parts.join(".")}` } })).status, 404);
  assert.equal((await request(tokenlessGuestGuidePath, { headers: { cookie: `eve_scope=${parts.join(".")}` } })).status, 404);
  const guestHtml = await page.locator("body").innerText();
  assert.ok(guestHtml.includes("GUEST ONLY CONTENT"));
  assert.ok(!guestHtml.includes(rawToken));
  await page.locator(`img[src*="${guestPhotoPath}"]`).waitFor();
  assert.ok(guestFollowupRequests.some((url) => url.includes("/api/v1/s/guest-guide")));
  assert.ok(!guestFollowupRequests.some((url) => url.includes(rawToken)),
    "guest follow-up API requests never carry the raw bearer token in their URL");
  const protectedImage = await guestMediaRequest;
  assert.equal(protectedImage.headers()["content-type"], "image/jpeg");
  const guestIndexText = await (await request(`/api/v1/public/guide-indexes/${indexSlug}?locale=az`)).text();
  assert.ok(!guestIndexText.includes(rawToken) && !guestIndexText.includes(ids.guestPhoto));
  await screenshot("guest-guide-before-revoke", page);
  check("guest link uses a tokenless signed-cookie guide read and serves scoped media without re-emitting the bearer");

  sql(`update app_private.access_links set revoked_at=now(),updated_at=now(),version=version+1 where id='${linkId}';`);
  assert.equal((await request(tokenlessGuestGuidePath, { headers: sessionCookieHeader })).status, 410);
  const currentImgSrc = await page.locator(`img[src*="${guestPhotoPath}"]`).getAttribute("src");
  assert.ok(currentImgSrc);
    assert.equal((await request(currentImgSrc)).status, 404);
  const revokedMedia = await request(currentImgSrc, { headers: sessionCookieHeader });
  assert.ok([404, 410].includes(revokedMedia.status), `revoked guest media denied, got ${revokedMedia.status}`);
  const expToken = randomBytes(32).toString("base64url");
  const expHash = createHash("sha256").update(expToken).digest("hex");
  const expId = randomUUID();
  sql(`insert into app_private.access_links(id,owner_account_id,property_id,token_hash,kind,reservation_id,placement_id,scopes,expires_at)
    values ('${expId}','${ids.owner}','${ids.property}','${expHash}','guest_guide','${reservation.id}','${placement}','["guest_guide.read"]'::jsonb,now()+interval '2 seconds');`);
  await delay(2300);
  const expiredExchange = await request("/api/v1/link-session", { method: "POST", headers: { Origin: base, "Content-Type": "application/json" }, body: JSON.stringify({ token: expToken }) });
  assert.ok([404, 410].includes(expiredExchange.status), "expired token cannot exchange into scoped session");
  check("revoked guest read and media are denied; expired link cannot be exchanged");

  // Safety instructions stay available after subscription expiry and archive;
  // general publication and public audio/video stop, immutable safety text/photo remain.
  sql(`update app_private.subscriptions set state='expired',current_end=now()-interval '1 minute' where property_id='${ids.property}';
       update app_private.properties set archived_at=now(),updated_at=now() where id='${ids.property}';`);
  const retainedSafetyRes = await request(`/api/v1/public/guides/${safetySlug}?locale=az`);
  assert.equal(retainedSafetyRes.status, 200);
  const retainedSafety = (await retainedSafetyRes.json()).data;
  assert.ok(JSON.stringify(retainedSafety).includes(`${fixtureLabel} SAFETY TEXT`));
  assert.ok(retainedSafety.blocks.some((block) => block.kind === "image" && block.media.id === ids.photo));
  assert.ok(!retainedSafety.blocks.some((block) => block.kind === "video"));
  const retainedPhoto = await request(retainedSafety.blocks.find((block) => block.kind === "image").media.url);
  assert.equal(retainedPhoto.status, 200);
  assert.equal((await request(`/api/v1/public/guides/${slug}?locale=az`)).status, 404);
  const retainedIndex = (await (await request(`/api/v1/public/guide-indexes/${indexSlug}?locale=az`)).json()).data;
  assert.ok(retainedIndex.guides.some((item) => item.classification === "safety_public"));
  assert.ok(!retainedIndex.guides.some((item) => item.classification === "general_public"));
  const standalone = await page.goto(`${base}/g/${safetySlug}?locale=az`);
  assert.equal(standalone.status(), 200);
  await screenshot("safety-public-after-expiry-archive", page);
  check("expired/archived safety keeps text and canonical image; general guide is removed");
  check("360px panel and public pages remain within viewport", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  check("page load and media actions make no requests to third-party origins", nonAppRequests.length === 0);

  await writeFile(`${evidenceDir}/summary.json`, JSON.stringify({
    test: "EVE-023.2 publication HTTP acceptance", project, app: base, property_fixture: ids.property,
    fixture_nonce: testNonce, checks, screenshots: ["safety-public-before-expiry.png", "guest-guide-before-revoke.png", "safety-public-after-expiry-archive.png"],
    cleanup: "Immutable guide versions, synthetic rows, auth user and Storage objects intentionally remain in this disposable local project; tear down the whole project to clean fixtures.",
  }, null, 2));
  console.log(JSON.stringify({ outcome: "PASS", project, evidenceDir, checks }, null, 2));
} finally {
  await context?.close();
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    server.kill("SIGTERM");
    await new Promise((resolve) => server.once("exit", resolve));
  }
  if (actor) console.log(`Synthetic owner account ${actor} and fixture ${fixtureLabel} persist in the disposable project${appStarted ? "; remove the local project to clean up." : "."}`);
}
