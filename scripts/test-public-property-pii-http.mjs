import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import sharp from "sharp";

// Run on a fresh Supabase stack. Immutable reservation history stays in the
// disposable fixture database until the caller tears down the whole stack.
const project = process.env.EVE_PII_TEST_PROJECT ?? "eve";
const host = project === "eve" && process.env.CI === "true" ? "http://127.0.0.1:54321"
  : project === "eve-public-pii" ? "http://127.0.0.1:55351" : null;
assert.ok(host, "Use the disposable CI or local eve-public-pii stack");
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, host);
const endpoint = execFileSync("docker", ["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"], {
  encoding: "utf8",
});
assert.match(JSON.parse(endpoint), /^unix:\/\//);
if (process.env.DOCKER_HOST) assert.match(process.env.DOCKER_HOST, /^unix:\/\//);

const base = "http://127.0.0.1:4184";
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SECRET_KEY;
assert.ok(publishableKey && serviceKey);
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(host, serviceKey, options);
const anonymous = createClient(host, publishableKey, options);
const bucket = admin.storage.from("eve-public-property");
const owner = randomUUID();
const property = randomUUID();
const media = randomUUID();
const reservation = randomUUID();
const placement = randomUUID();
const block = randomUUID();
const contact = randomUUID();
const link = randomUUID();
const rawGuestToken = randomBytes(32).toString("base64url");
const guestTokenHash = createHash("sha256").update(rawGuestToken).digest("hex");
const original = media;
const derivative = `public-photo/${media}`;
const label = "Approved map label 0243";
const title = "Sahil evi & qalereya";
const privateFixture = {
  ownerName: "EvePrivateOwner0243",
  ownerPhone: "+12025550111",
  managerName: "EvePrivateManager0243",
  managerPhone: "+12025550112",
  privateAddress: "EvePrivatePropertyAddress0243",
  guestName: "EvePrivateGuest0243",
  guestPhone: "+12025550113",
  guestNote: "EvePrivateReservationNote0243",
  blockReason: "EvePrivateBlockReason0243",
  contactName: "EvePrivateServiceContact0243",
  contactPhone: "+12025550114",
  contactNote: "EvePrivateContactNote0243",
  authorEmail: "public-draft-contact0243@example.test",
  authorPhone: "+1 (202) 555-0115",
  exifArtist: "EvePrivateExifAuthor0243",
};
const description = `Sahilə qısa yol. ${privateFixture.authorEmail} ${privateFixture.authorPhone} ` +
  "Geniş və işıqlı qonaq otağı. ".repeat(12) + "OG-LIMIT-TAIL-0243";
const noRobots = "noindex, nofollow, noarchive";
const route = (slug) => `/p/${slug}`;
const projectJson = (slug) => `/api/v1/public/properties/${slug}`;
const photoRoute = (slug, id = media) => `${projectJson(slug)}/media/${id}`;
const settings = `/api/v1/properties/${property}/public-settings`;
const content = `/api/v1/properties/${property}/public-content`;
const crawler = { "User-Agent": "facebookexternalhit/1.1" };
const flight = { RSC: "1", "Next-Router-Prefetch": "1", "Next-Url": `/s/${rawGuestToken}` };

const privateValues = [
  ...Object.values(privateFixture), rawGuestToken, guestTokenHash, owner, property, reservation,
  placement, block, contact, link, derivative, host, "eve-public-property", "/storage/v1/",
];
const privateKeys = /\b(?:owner_account_id|owner_user_id|tenant_id|property_id|guest_name|guest_phone|guest_id|block_reason|token_hash|object_key|private_address|private_note|storage_url)\b/i;

let browser;
let server;
let serverExit;
let diagnostic = "";

function sql(statement) {
  try {
    return execFileSync("docker", ["exec", "-i", `supabase_db_${project}`, "psql", "-X", "-qAt",
      "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], {
      input: statement, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    const message = String(error.stderr ?? "").split("\n").find((line) => /^(ERROR|FATAL):/.test(line));
    throw new Error(message ?? "Synthetic SQL fixture command failed");
  }
}

async function account(kind) {
  const client = createClient(host, publishableKey, options);
  const email = `eve-pii-${kind}-${randomUUID()}@example.test`;
  const password = `${randomUUID()}aA1!`;
  const creation = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ok(!creation.error && creation.data.user, `synthetic ${kind} created`);
  const signIn = await client.auth.signInWithPassword({ email, password });
  assert.ok(!signIn.error && signIn.data.session, `synthetic ${kind} session ready`);
  privateValues.push(email, creation.data.user.id, signIn.data.session.access_token, signIn.data.session.refresh_token);
  let cookies = [];
  const scoped = createServerClient(host, publishableKey, { cookies: {
    getAll: () => cookies, setAll: (items) => { cookies = items; },
  } });
  assert.equal((await scoped.auth.setSession(signIn.data.session)).error, null);
  assert.ok(cookies.length, `synthetic ${kind} auth cookies created`);
  return { id: creation.data.user.id, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") };
}

function authenticated(path, actor, method = "GET", input) {
  return fetch(base + path, {
    method,
    headers: { Cookie: actor.cookie, ...(input && {
      Origin: base, "Idempotency-Key": randomUUID(), "Content-Type": "application/json",
    }) },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
}

async function success(response, status = 200) {
  const envelope = await response.json();
  assert.equal(response.status, status, envelope.error?.code ?? "server acknowledgement");
  return envelope.data;
}

function noPrivate(value, surface) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const marker of privateValues) {
    assert.ok(!text.includes(marker), `${surface}: a private fixture value appeared`);
  }
  assert.ok(!privateKeys.test(text), `${surface}: a private field name appeared`);
}

function publicHeaders(response) {
  assert.equal(response.headers.get("x-robots-tag"), noRobots);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("set-cookie"), null);
  noPrivate([...response.headers], "public response headers");
}

async function htmlAt(slug, options = {}, status = 200) {
  const response = await fetch(base + route(slug), options);
  assert.equal(response.status, status, "public HTML status");
  publicHeaders(response);
  assert.match(response.headers.get("content-type"), /^text\/html/);
  const body = await response.text();
  assert.match(body, /name="robots" content="noindex, nofollow, noarchive"/);
  noPrivate(body, "public HTML");
  return body;
}

async function jsonAt(path, status = 200) {
  const response = await fetch(base + path);
  assert.equal(response.status, status, "public API status");
  publicHeaders(response);
  const envelope = await response.json();
  noPrivate(envelope, "public JSON");
  if (status === 200) return envelope.data;
  assert.equal(envelope.error?.code, "NOT_FOUND");
  assert.match(envelope.error.request_id, /^[0-9a-f-]{36}$/);
  const { request_id, ...error } = envelope.error;
  return error;
}

async function missing(slug) {
  const page = await htmlAt(slug, { headers: crawler }, 404);
  const rsc = await htmlAt(slug, { headers: flight }, 404);
  assert.equal(rsc, page, "RSC request returns the same neutral 404");
  assert.doesNotMatch(page, /og:|Sahil evi|Approved map label/);
  return { page, json: await jsonAt(projectJson(slug), 404), media: await jsonAt(photoRoute(slug), 404) };
}

async function savedSettings(actor, version, patch) {
  return success(await authenticated(settings, actor, "PATCH", { expected_version: version, ...patch }));
}

function fixtureState() {
  return sql(`select version||'|'||published_version||'|'||updated_at::text from app_private.public_pages where property_id='${property}'`);
}

try {
  assert.match(sql("show server_version"), /^17\./);
  const ownerActor = await account("owner");
  const managerActor = await account("manager");
  // The fixture exercises embedded metadata and orientation.
  const rawPhoto = await sharp({ create: { width: 32, height: 20, channels: 3, background: "#53a176" } })
    .withMetadata({ orientation: 6 }).withExifMerge({ IFD0: { Artist: privateFixture.exifArtist } }).jpeg().toBuffer();
  assert.ok(rawPhoto.includes(Buffer.from(privateFixture.exifArtist)));
  assert.equal((await sharp(rawPhoto).metadata()).orientation, 6);

  sql(`
    begin;
    set constraints all deferred;
    insert into app_private.profiles(user_id,display_name,phone) values
      ('${ownerActor.id}','${privateFixture.ownerName}','${privateFixture.ownerPhone}'),
      ('${managerActor.id}','${privateFixture.managerName}','${privateFixture.managerPhone}')
      on conflict (user_id) do update set display_name=excluded.display_name,phone=excluded.phone;
    insert into app_private.owner_accounts(id,owner_user_id) values ('${owner}','${ownerActor.id}');
    insert into app_private.properties(id,owner_account_id,name,area,private_address,nightly_rate_minor)
      values ('${property}','${owner}','Private fixture title','Bakı','${privateFixture.privateAddress}',12345);
    insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
      values ('${owner}','${property}','active',now()+interval '7 days');
    insert into app_private.property_memberships(owner_account_id,property_id,user_id,permission,granted_by)
      values ('${owner}','${property}','${managerActor.id}','daily','${ownerActor.id}');
    insert into app_private.contacts(id,owner_account_id,name,phone,service_type,private_note)
      values ('${contact}','${owner}','${privateFixture.contactName}','${privateFixture.contactPhone}',
        'cleaner','${privateFixture.contactNote}');
    insert into app_private.contact_properties(owner_account_id,property_id,contact_id)
      values ('${owner}','${property}','${contact}');
    insert into app_private.reservations(id,owner_account_id,property_id,current_placement_id,guest_name,guest_phone,
      check_in,check_out,check_in_time,check_out_time,total_minor,private_note)
      values ('${reservation}','${owner}','${property}','${placement}','${privateFixture.guestName}',
        '${privateFixture.guestPhone}',current_date+2,current_date+4,'14:00','12:00',18800,'${privateFixture.guestNote}');
    insert into app_private.reservation_placements(id,owner_account_id,property_id,reservation_id,placement_no,
      check_in_snapshot,check_out_snapshot,effective_from,created_by)
      values ('${placement}','${owner}','${property}','${reservation}',1,current_date+2,current_date+4,now(),'${ownerActor.id}');
    insert into app_private.manual_blocks(id,owner_account_id,property_id,check_in,check_out,reason)
      values ('${block}','${owner}','${property}',current_date+5,current_date+7,'${privateFixture.blockReason}');
    insert into app_private.occupancy(owner_account_id,property_id,placement_id,manual_block_id,date_range)
      values ('${owner}','${property}','${placement}',null,daterange(current_date+2,current_date+4,'[)')),
             ('${owner}','${property}',null,'${block}',daterange(current_date+5,current_date+7,'[)'));
    insert into app_private.access_links(id,owner_account_id,property_id,token_hash,kind,reservation_id,placement_id,
      scopes,expires_at,created_by)
      values ('${link}','${owner}','${property}','${guestTokenHash}','guest_guide','${reservation}','${placement}',
        '["guest_guide.read"]',now()+interval '6 days','${ownerActor.id}');
    insert into app_private.media_assets(id,owner_account_id,property_id,classification,bucket,object_key,mime,
      size_bytes,state,upload_expires_at)
      values ('${media}','${owner}','${property}','public_property','eve-public-property','${original}','image/jpeg',
        ${rawPhoto.length},'pending',now()+interval '15 minutes');
    commit;
  `);
  assert.equal(sql(`select count(*) from app_private.occupancy where property_id='${property}' and active`), "2");
  assert.ok(!(await bucket.upload(original, rawPhoto, { contentType: "image/jpeg" })).error, "private source upload");

  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "4184"], {
    env: { ...process.env, APP_BASE_URL: base, CI: "true", EVE_LOCAL_TEST_ALLOW_HTTP: "1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  serverExit = once(server, "exit");
  server.stderr.setEncoding("utf8").on("data", (chunk) => { diagnostic = (diagnostic + chunk).slice(-3000); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(base).then((response) => response.ok, () => false)) break;
    if (attempt === 99) throw new Error("production Next fixture did not start");
    await delay(100);
  }

  const initial = await success(await authenticated(settings, ownerActor));
  assert.deepEqual({ ...initial, slug: undefined }, {
    enabled: false, show_dates: false, show_price: false, show_map: false, show_exact_address: false,
    version: 1, slug: undefined,
  });
  const unknown = await missing(randomUUID());
  assert.deepEqual(await missing(initial.slug), unknown, "new disabled page matches unknown");
  assert.equal((await authenticated(settings, managerActor)).status, 404);
  assert.equal((await authenticated(settings, managerActor, "PATCH", { expected_version: 1, enabled: true })).status, 404);
  assert.equal((await authenticated(settings + "/rotate", managerActor, "POST", { expected_version: 1 })).status, 404);
  assert.equal((await authenticated(settings, ownerActor, "PATCH", { expected_version: 1, enabled: true })).status, 422);
  const finalized = await success(await authenticated(`/api/v1/media/${media}/finalize`, ownerActor, "POST", {}));
  assert.equal(finalized.status, "validated");

  const safePhoto = await bucket.download(derivative);
  assert.ok(!safePhoto.error && safePhoto.data, "canonical derivative stored privately");
  const derivativeBytes = Buffer.from(await safePhoto.data.arrayBuffer());
  assert.notDeepEqual(derivativeBytes, rawPhoto);
  for (const key of [original, derivative]) {
    assert.ok((await anonymous.storage.from("eve-public-property").download(key)).error, "Storage direct read denied");
  }

  const draft = await success(await authenticated(content, managerActor, "PUT", {
    expected_version: 1, locale: "az", title, description, amenities: ["Wi-Fi"],
    rules: [`Əlaqə üçün ${privateFixture.authorEmail}`], media_ids: [media],
    approximate_lat: 40.4181, approximate_lng: 49.8821,
  }));
  assert.equal(draft.title, title);
  for (const [index, locale] of ["ru", "en"].entries()) {
    await await success(await authenticated(content, managerActor, "PUT", {
      expected_version: 2 + index,
      locale, title, description,
    }));
  }
  assert.deepEqual(await missing(initial.slug), unknown, "staged page and photo remain unavailable");

  const [from, booked, checkout, blockStart, afterBlock, to] = JSON.parse(sql(
    "select json_build_array(current_date+1,current_date+2,current_date+4,current_date+5,current_date+7,current_date+8)",
  ));
  const availabilityQuery = new URLSearchParams({ from, to });
  const availabilityUrl = (slug) => `${base}${projectJson(slug)}/availability?${availabilityQuery}`;

  let visible = await savedSettings(ownerActor, 4, { enabled: true });
  const unexposed = await jsonAt(projectJson(visible.slug));
  assert.equal(unexposed.price_enabled, false);
  assert.equal(unexposed.dates_enabled, false);
  assert.ok(!("nightly_minor" in unexposed) && !("map" in unexposed));
  assert.equal((await fetch(availabilityUrl(visible.slug))).status, 404);

  visible = await savedSettings(ownerActor, visible.version, { show_price: true, show_map: true, show_dates: true });
  const approximate = await jsonAt(projectJson(visible.slug));
  assert.equal(approximate.nightly_minor, 12345);
  assert.equal(approximate.currency, "AZN");
  assert.equal(approximate.dates_enabled, true);
  assert.ok(!("availability" in approximate) && !("available_nights" in approximate));
  assert.deepEqual(approximate.map, { latitude: 40.42, longitude: 49.88, precision: "approximate" });

  const availability = await fetch(availabilityUrl(visible.slug));
  assert.equal(availability.status, 200);
  publicHeaders(availability);
  const dates = (await availability.json()).data;
  assert.deepEqual(dates.available_nights, [from, checkout, afterBlock]);
  assert.deepEqual(dates.valid_departures, [booked, blockStart, to]);
  assert.doesNotMatch(JSON.stringify(dates), /block_reason|guest|owner_account_id|occupancy/);


  const incompleteExact = await authenticated(settings, ownerActor, "PATCH", {
    expected_version: visible.version, show_exact_address: true,
  });
  assert.equal(incompleteExact.status, 422);
  visible = await savedSettings(ownerActor, visible.version, { show_exact_address: true, exact_address_label: label });
  const snapshot = fixtureState();
  const published = await jsonAt(projectJson(visible.slug));
  assert.deepEqual(published.map, { ...approximate.map, address_label: label });
  assert.ok(published.description.includes("[…]"));
  assert.ok(published.rules[0].includes("[…]"));
  assert.deepEqual(Object.keys(published).sort(), [
    "amenities", "area_label", "bed_count", "currency", "dates_enabled", "default_check_in",
    "default_check_out", "description", "locale", "map", "max_guests", "media", "nightly_minor",
    "price_enabled", "public_id", "room_count", "rules", "supported_locales", "title",
  ].sort());
  assert.deepEqual(published.media, [{
    id: media, kind: "image", alt: `${title} · şəkil 1`, url: base + photoRoute(visible.slug),
  }]);

  const html = await htmlAt(visible.slug, { headers: crawler });
  assert.equal(await htmlAt(visible.slug, { headers: flight }), html, "RSC request receives only the standalone public HTML");
  const allowedModule = '<script type="module" src="/stay-selector.mjs"></script>';
  assert.ok(html.includes(allowedModule));
  assert.doesNotMatch(html.replace(allowedModule, ""), /<script|text\/x-component|__next_f|app-shell/);
  const image = await fetch(base + photoRoute(visible.slug));
  assert.equal(image.status, 200);
  publicHeaders(image);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.equal(image.headers.get("content-disposition"), "inline");
  assert.equal(image.headers.get("x-content-type-options"), "nosniff");
  const publicBytes = Buffer.from(await image.arrayBuffer());
  assert.deepEqual(publicBytes, derivativeBytes);
  assert.ok(!publicBytes.includes(Buffer.from(privateFixture.exifArtist)));
  const metadata = await sharp(publicBytes).metadata();
  assert.equal(metadata.width, 20);
  assert.equal(metadata.height, 32);
  assert.ok(!metadata.exif && !metadata.iptc && !metadata.xmp && !metadata.icc && !metadata.orientation);
  assert.deepEqual(await jsonAt(photoRoute(visible.slug, randomUUID()), 404), unknown.media);

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  assert.equal((await page.goto(base + route(visible.slug))).status(), 200);
  await page.getByRole("heading", { level: 1, name: title }).waitFor();
  await page.waitForFunction(() => document.querySelector("main img")?.naturalWidth === 20);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  noPrivate(await page.content(), "rendered mobile DOM");

  await page.waitForFunction((date) =>
    [...document.querySelector("select[name=arrival]").options].some((option) => option.value === date), from);
  await page.locator("select[name=arrival]").selectOption(from);
  await page.locator("select[name=departure]").selectOption(booked);
  await page.getByText("Cəmi 123,45 ₼", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Tarixləri kopyala" }).click();
  await page.getByText("Tarixlər kopyalandı.", { exact: true }).waitFor();
  const copiedStay = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copiedStay, [title, base + route(visible.slug), `Giriş ${from}`, `Çıxış ${booked}`, "Gecə sayı 1"].join("\n"));
  noPrivate(copiedStay, "public stay clipboard");

  const { documentOg, crawlerOg } = await page.evaluate((crawlerHtml) => {
    const readOg = (doc) => Array.from(doc.querySelectorAll('head meta[property^="og:"]'), (item) =>
      [item.getAttribute("property"), item.getAttribute("content")]);
    return { documentOg: readOg(document), crawlerOg: readOg(new DOMParser().parseFromString(crawlerHtml, "text/html")) };
  }, html);
  assert.deepEqual(documentOg, crawlerOg, "crawler OG matches the visible listing");
  assert.deepEqual(crawlerOg, [
    ["og:title", title],
    ["og:description", Array.from(published.description.replace(/\s+/gu, " ").trim()).slice(0, 160).join("")],
    ["og:image", base + photoRoute(visible.slug)],
  ]);
  assert.doesNotMatch(JSON.stringify(crawlerOg), /OG-LIMIT-TAIL-0243|Approved map label/);
  assert.ok(await page.getByText(label, { exact: true }).isVisible());
  assert.ok(await page.getByText("Gecəlik qiymət", { exact: true }).isVisible());

  for (const [locale, expected] of [["ru", "Итого 123,45 AZN"], ["en", "Total AZN 123.45"]]) {
    assert.equal((await page.goto(base + route(visible.slug) + "?locale=" + locale)).status(), 200);
    assert.equal(await page.locator("html").getAttribute("lang"), locale);
    await page.waitForFunction((date) =>
      [...document.querySelector("select[name=arrival]").options].some((option) => option.value === date), from);
    await page.locator("select[name=arrival]").selectOption(from);
    await page.locator("select[name=departure]").selectOption(booked);
    await page.getByText(expected, { exact: true }).waitFor();
  }

  const sitemap = await fetch(base + "/sitemap.xml");
  assert.ok([200, 404].includes(sitemap.status));
  assert.ok(!(await sitemap.text()).includes(route(visible.slug)));
  const robots = await fetch(base + "/robots.txt");
  assert.ok([200, 404].includes(robots.status));
  assert.doesNotMatch(await robots.text(), /^[\t ]*disallow:[\t ]*\/(?:p(?:\/|\s|$)|[\t ]*$)/im);
  assert.equal(fixtureState(), snapshot, "public HTML, JSON, RSC, crawler and media reads do not update the page");

  visible = await savedSettings(ownerActor, visible.version, { show_exact_address: false });
  assert.deepEqual((await jsonAt(projectJson(visible.slug))).map, approximate.map);
  assert.ok(!(await htmlAt(visible.slug)).includes(label));
  visible = await savedSettings(ownerActor, visible.version, { show_map: false, show_price: false, enabled: false });
  assert.deepEqual(await missing(visible.slug), unknown, "unpublished response matches unknown");
  visible = await savedSettings(ownerActor, visible.version, { enabled: true });
  const prior = visible.slug;
  const rotated = await success(await authenticated(settings + "/rotate", ownerActor, "POST", {
    expected_version: visible.version,
  }));
  assert.notEqual(rotated.slug, prior);
  assert.equal((await fetch(availabilityUrl(prior))).status, 404);
  assert.deepEqual(await missing(prior), unknown, "rotated HTML, JSON and image responses match unknown");
  assert.equal((await jsonAt(projectJson(rotated.slug))).public_id, rotated.slug);
  const newImage = await fetch(base + photoRoute(rotated.slug));
  assert.equal(newImage.status, 200);
  assert.deepEqual(Buffer.from(await newImage.arrayBuffer()), derivativeBytes);

  sql(`update app_private.subscriptions set current_end=now()-interval '1 minute' where property_id='${property}'`);
  assert.deepEqual(await missing(rotated.slug), unknown, "expired entitlement responses match unknown");
  assert.equal((await fetch(availabilityUrl(rotated.slug))).status, 404);
  console.log("PASS AT22–24 public privacy surfaces on disposable Supabase PostgreSQL 17, Auth, Storage, Next production and Chromium");
} catch (error) {
  // Print only generic Next errors. DB, Auth and Storage payloads stay out of CI logs.
  const safe = diagnostic.split("\n").filter((line) => line.startsWith("Error:")).join("\n");
  if (safe) console.error(safe);
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) server.kill("SIGTERM");
  if (serverExit) await serverExit;
}
