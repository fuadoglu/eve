import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const project = process.env.EVE_GUIDE_TEST_PROJECT ?? "eve";
assert.ok(["eve", "eve-guide-draft"].includes(project));
const supabase = project === "eve" ? "http://127.0.0.1:54321" : "http://127.0.0.1:55341";
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, supabase);
assert.match(JSON.parse(execFileSync("docker", ["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"], {
  encoding: "utf8",
})), /^unix:\/\//);
if (process.env.DOCKER_HOST) assert.match(process.env.DOCKER_HOST, /^unix:\/\//);
const base = "http://127.0.0.1:4182";
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SECRET_KEY;
assert.ok(publicKey && serviceKey);
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(supabase, serviceKey, options);
const auth = createClient(supabase, publicKey, options);
const property = randomUUID();
const owner = randomUUID();
const photo = randomUUID();
const email = `eve-guide-${randomUUID()}@example.test`;
const password = `${randomUUID()}aA1!`;
const title = "Sintetik təlimat";
let actor;
let browser;
let server;
let serverExit;

function sql(statement) {
  return execFileSync("docker", ["exec", "-i", `supabase_db_${project}`, "psql", "-X", "-qAt",
    "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: statement, encoding: "utf8" }).trim();
}

try {
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ok(!created.error && created.data.user, "synthetic account created");
  actor = created.data.user.id;
  const signedIn = await auth.auth.signInWithPassword({ email, password });
  assert.ok(!signedIn.error && signedIn.data.session, "synthetic session created");
  sql(`
    begin;
    insert into app_private.owner_accounts(id,owner_user_id) values ('${owner}','${actor}');
    insert into app_private.properties(id,owner_account_id,name,area) values ('${property}','${owner}','Təlimat evi','Bakı');
    insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
      values ('${owner}','${property}','active',now()+interval '7 days');
    insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,size_bytes,state)
      values ('${photo}','${owner}','${property}','public_guide','eve-public-guide','public-photo/${photo}','image/jpeg',1024,'validated');
    commit;
  `);

  const serverEnv = { ...process.env, APP_BASE_URL: base, CI: "true", EVE_LOCAL_TEST_ALLOW_HTTP: "1" };
  delete serverEnv.SUPABASE_SECRET_KEY;
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "4182"], {
    env: serverEnv, stdio: ["ignore", "ignore", "ignore"],
  });
  serverExit = once(server, "exit");
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(base).then((response) => response.ok, () => false)) break;
    if (attempt === 99) throw new Error("guide fixture server did not start");
    await delay(100);
  }

  const listUrl = `${base}/api/v1/properties/${property}/guides`;
  assert.equal((await fetch(listUrl)).status, 401);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  let cookieJar = [];
  const ssr = createServerClient(supabase, publicKey, {
    cookies: { getAll: () => cookieJar, setAll: (items) => { cookieJar = items; } },
  });
  assert.equal((await ssr.auth.setSession(signedIn.data.session)).error, null);
  await context.addCookies(cookieJar.map(({ name, value }) => ({
    name, value, url: base, httpOnly: true, sameSite: "Lax",
  })));
  const page = await context.newPage();
  const outgoing = [];
  page.on("request", (request) => { if (!request.url().startsWith(base)) outgoing.push(request.url()); });
  await page.goto(`${base}/properties/${property}/guides`);
  await page.getByLabel("Başlıq").fill(title);
  const createdResponse = page.waitForResponse((response) => response.url() === `${base}/api/v1/guides` && response.request().method() === "POST");
  await page.getByRole("button", { name: "Qaralama yarat" }).click();
  const createdGuide = await createdResponse;
  assert.equal(createdGuide.status(), 201);
  const { data: guide } = await createdGuide.json();
  const creationKey = createdGuide.request().headers()["idempotency-key"];
  assert.ok(creationKey);
  const az = `${base}/api/v1/guides/${guide.id}/locales/az`;
  const initial = await context.request.get(az);
  assert.equal(initial.status(), 200);
  assert.deepEqual((await initial.json()).data.blocks, []);
  const picker = await context.request.get(`${base}/api/v1/guides/${guide.id}/media-options`);
  assert.equal(picker.status(), 200);
  assert.deepEqual((await picker.json()).data.items, [{ id: photo, kind: "image" }]);

  await page.getByRole("button", { name: "Mətn əlavə et" }).click();
  await page.getByLabel("Mətn").fill("Qapını bağlayın.");
  await page.getByRole("button", { name: "Şəkil əlavə et" }).click();
  await page.getByRole("combobox", { name: "Şəkil", exact: true }).selectOption(photo);
  await page.getByLabel("Şəkil təsviri").fill("Giriş");
  await page.getByRole("button", { name: "Video əlavə et" }).click();
  await page.getByRole("textbox", { name: "YouTube keçidi", exact: true }).fill("https://www.youtube.com/watch?v=M7lc1UVf-VE");
  const saveResponse = page.waitForResponse((response) => response.url() === az && response.request().method() === "PUT");
  await page.getByRole("button", { name: "Qaralamanı saxla" }).click();
  const firstSave = await saveResponse;
  assert.equal(firstSave.status(), 200);
  await page.getByText("Qaralama saxlanıldı.", { exact: true }).waitFor();
  const stored = (await firstSave.json()).data;
  const { guide_version: guideVersion, guide_index_slug: _initialIndex, ...confirmed } = (await (await context.request.get(az)).json()).data;
  assert.equal(guideVersion, 2);
  assert.deepEqual(confirmed, stored);
  assert.equal(stored.version, 2);
  assert.equal(stored.published_at, null);
  assert.equal(stored.blocks[1].media_id, photo);
  assert.equal(stored.blocks[2].allowed_external_url, "https://www.youtube.com/watch?v=M7lc1UVf-VE");

  await page.getByLabel("Qaralama dili").selectOption("ru");
  await page.getByLabel("Başlıq").fill("Русский черновик");
  await page.getByRole("button", { name: "Vacib qeyd əlavə et" }).click();
  await page.getByLabel("Vacib qeyd").fill("Закройте дверь.");
  await page.getByRole("button", { name: "Qaralamanı saxla" }).click();
  await page.getByText("Qaralama saxlanıldı.", { exact: true }).waitFor();
  const ru = await context.request.get(`${base}/api/v1/guides/${guide.id}/locales/ru`);
  assert.equal(ru.status(), 200);
  assert.equal((await ru.json()).data.version, 1);
  const stale = await context.request.put(az, { headers: { Origin: base, "Idempotency-Key": randomUUID() }, data: {
    expected_version: 1, title: "Stale overwrite", blocks: stored.blocks,
  } });
  assert.equal(stale.status(), 409);
  const originalKey = firstSave.request().headers()["idempotency-key"];
  assert.ok(originalKey);
  const later = await context.request.put(az, { headers: { Origin: base, "Idempotency-Key": randomUUID() }, data: {
    expected_version: stored.version, title: "Yeni qaralama", blocks: stored.blocks,
  } });
  assert.equal(later.status(), 200);
  const newer = (await later.json()).data;
  assert.equal(newer.version, 3);
  const replay = await context.request.put(az, {
    headers: { Origin: base, "Idempotency-Key": originalKey },
    data: firstSave.request().postDataJSON(),
  });
  assert.equal(replay.status(), 200);
  assert.deepEqual((await replay.json()).data, stored);
  const createReplay = await context.request.post(`${base}/api/v1/guides`, {
    headers: { Origin: base, "Idempotency-Key": creationKey }, data: createdGuide.request().postDataJSON(),
  });
  assert.equal(createReplay.status(), 201);
  assert.deepEqual((await createReplay.json()).data, guide);
  const { guide_version: newerVersion, guide_index_slug: _currentIndex, ...current } = (await (await context.request.get(az)).json()).data;
  assert.equal(newerVersion, 4);
  assert.deepEqual(current, newer);
  sql(`update app_private.subscriptions set state='expired',current_end=now()-interval '1 hour' where property_id='${property}';`);
  assert.equal((await context.request.get(listUrl)).status(), 200);
  assert.equal((await context.request.get(az)).status(), 200);
  assert.equal((await context.request.put(az, { headers: { Origin: base, "Idempotency-Key": randomUUID() },
    data: { expected_version: newer.version, title: "Expired", blocks: newer.blocks },
  })).status(), 403);
  assert.equal(sql(`select count(*) from app_private.guide_versions where guide_id='${guide.id}' and published_at is not null;`), "0");
  assert.deepEqual(outgoing, []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log("PASS scoped guide editor, locale persistence, media picker, no fetch and stale write rejection");
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) server.kill("SIGTERM");
  if (serverExit) await serverExit;
  if (actor) {
    sql(`
      begin;
      delete from app_private.media_bindings where property_id='${property}';
      delete from app_private.guide_versions where property_id='${property}';
      delete from app_private.guides where property_id='${property}';
      delete from app_private.media_assets where property_id='${property}';
      delete from app_private.idempotency_keys where actor_scope like '${actor}:%';
      delete from app_private.audit_events where owner_account_id='${owner}';
      delete from app_private.subscriptions where property_id='${property}';
      delete from app_private.public_pages where property_id='${property}';
      delete from app_private.properties where id='${property}';
      delete from app_private.owner_accounts where id='${owner}';
      commit;
    `);
    await admin.auth.admin.deleteUser(actor);
  }
}
