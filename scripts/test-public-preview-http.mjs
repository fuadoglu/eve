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
const host = project === "eve" ? "http://127.0.0.1:54321" : "http://127.0.0.1:55331";
assert.ok(project === "eve" || project === "eve-public-preview");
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
  assert.equal(sql(`select count(*) from app_private.public_pages where property_id='${property}';`), "0");

  sql(`update app_private.subscriptions set state='expired', current_end=now()-interval '1 hour' where property_id='${property}';`);
  assert.equal((await context.request.get(`${previewUrl}/context`)).status(), 403);
  assert.ok([403, 404].includes((await context.request.get(photoUrl)).status()));
  console.log("PASS local browser, public preview authorization, read-only DTO and private Storage photo");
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
      delete from app_private.media_assets where id='${photo}';
      delete from app_private.subscriptions where property_id='${property}';
      delete from app_private.properties where id='${property}';
      delete from app_private.owner_accounts where id='${owner}';
      commit;
    `);
    await admin.auth.admin.deleteUser(actor);
  }
}
