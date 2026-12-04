import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

// Use the production Next build and a fresh local stack. Immutable reservation
// placements and associated fixtures stay in the disposable database until teardown.
const project = process.env.EVE_STAY_TEST_PROJECT ?? "eve";
const provider = project === "eve" && process.env.CI === "true" ? "http://127.0.0.1:54321"
  : project === "eve-public-stay" ? "http://127.0.0.1:55371" : null;
assert.ok(provider, "Use the disposable CI or local eve-public-stay stack");
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, provider);
assert.match(JSON.parse(execFileSync("docker", ["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"], {
  encoding: "utf8",
})), /^unix:\/\//);
if (process.env.DOCKER_HOST) assert.match(process.env.DOCKER_HOST, /^unix:\/\//);

const base = "http://127.0.0.1:4186";
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SECRET_KEY;
assert.ok(publishableKey && serviceKey);
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(provider, serviceKey, options);
const owner = randomUUID();
const property = randomUUID();
const expiredHold = randomUUID();
const expiredPlacement = randomUUID();
const title = "Sintetik sahil evi 0253";
const guestNames = ["Private checkout fixture 0253", "Private competing fixture 0253", "Private expired hold 0253"];
const nightly = 12345;
const settings = `/api/v1/properties/${property}/public-settings`;
const content = `/api/v1/properties/${property}/public-content`;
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

async function ownerSession() {
  const email = `eve-stay-${randomUUID()}@example.test`;
  const password = `${randomUUID()}aA1!`;
  const creation = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ok(!creation.error && creation.data.user, "synthetic owner created");
  const auth = createClient(provider, publishableKey, options);
  const signIn = await auth.auth.signInWithPassword({ email, password });
  assert.ok(!signIn.error && signIn.data.session, "synthetic owner has an active database session");
  let cookies = [];
  const scoped = createServerClient(provider, publishableKey, { cookies: {
    getAll: () => cookies, setAll: (items) => { cookies = items; },
  } });
  assert.equal((await scoped.auth.setSession(signIn.data.session)).error, null);
  assert.ok(cookies.length, "synthetic owner has SSR cookies");
  return {
    actor: creation.data.user.id,
    cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
  };
}

function ownerRequest(path, ownerSession, method = "GET", input) {
  return fetch(base + path, {
    method,
    headers: { Cookie: ownerSession.cookie, ...(input !== undefined && {
      Origin: base, "Idempotency-Key": randomUUID(), "Content-Type": "application/json",
    }) },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
}

async function ownerResult(path, session, method, input, status = 200) {
  const response = await ownerRequest(path, session, method, input);
  const envelope = await response.json();
  assert.equal(response.status, status, envelope.error?.code ?? "owner write acknowledgement");
  return envelope.data;
}

async function book(session, checkIn, checkOut, guestName) {
  const result = await ownerResult("/api/v1/reservations", session, "POST", {
    property_id: property, guest_name: guestName, guest_count: 1,
    check_in: checkIn, check_out: checkOut, check_in_time: "15:00", check_out_time: "11:00",
    status: "confirmed", total_minor: nightly,
  }, 201);
  assert.equal(result.property_id, property);
  assert.equal(result.status, "confirmed");
  assert.equal(result.check_in, checkIn);
  assert.equal(result.check_out, checkOut);
  return result.id;
}

function readLedger() {
  return JSON.parse(sql(`
    select jsonb_build_object(
      'reservations',(select count(*) from app_private.reservations where property_id='${property}'),
      'holds',(select count(*) from app_private.reservations where property_id='${property}' and state='hold'),
      'placements',(select count(*) from app_private.reservation_placements where property_id='${property}'),
      'occupancy',(select count(*) from app_private.occupancy where property_id='${property}'),
      'rent_entries',(select count(*) from app_private.rent_entries where property_id='${property}'),
      'audit',(select count(*) from app_private.audit_events where property_id='${property}'),
      'hold_row',(select jsonb_build_array(r.state,r.version,r.hold_expires_at,o.active,o.expires_at)
        from app_private.reservations r join app_private.occupancy o on o.placement_id=r.current_placement_id
        where r.id='${expiredHold}')
    );
  `));
}

function availabilityUrl(slug, from, to) {
  return `${base}/api/v1/public/properties/${slug}/availability?${new URLSearchParams({ from, to })}`;
}

function headersArePublic(response) {
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
  assert.equal(response.headers.get("set-cookie"), null);
}

function safePayload(value) {
  const payload = JSON.stringify(value);
  assert.doesNotMatch(payload, /guest_name|block_reason|owner_account_id|hold_expires_at|occupancy|payment_id|placement_id/i);
  for (const marker of [...guestNames, owner, property, expiredHold, expiredPlacement]) {
    assert.ok(!payload.includes(marker), "public payload contains a private fixture value");
  }
}

async function availability(slug, from, to) {
  const response = await fetch(availabilityUrl(slug, from, to));
  assert.equal(response.status, 200);
  headersArePublic(response);
  const { data } = await response.json();
  safePayload(data);
  assert.deepEqual(Object.keys(data).sort(), ["from", "to", "available_nights", "valid_departures", "generated_at"].sort());
  assert.equal(data.from, from);
  assert.equal(data.to, to);
  return data;
}

function quote(slug, checkIn, checkOut) {
  return fetch(`${base}/api/v1/public/properties/${slug}/quote`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ check_in: checkIn, check_out: checkOut }),
  });
}

function assertQuote(data, checkIn, checkOut, nights) {
  safePayload(data);
  assert.deepEqual(Object.keys(data).sort(), ["check_in", "check_out", "nights", "total_minor",
    "currency", "generated_at", "creates_reservation"].sort());
  assert.equal(data.check_in, checkIn);
  assert.equal(data.check_out, checkOut);
  assert.equal(data.nights, nights);
  assert.equal(data.total_minor, nights * nightly);
  assert.equal(data.currency, "AZN");
  assert.equal(data.creates_reservation, false);
  assert.ok(Number.isFinite(Date.parse(data.generated_at)));
}

async function publicError(response, status, code) {
  assert.equal(response.status, status);
  headersArePublic(response);
  const envelope = await response.json();
  safePayload(envelope);
  assert.deepEqual(Object.keys(envelope), ["error"]);
  assert.equal(envelope.error.code, code);
  assert.match(envelope.error.request_id, /^[0-9a-f-]{36}$/i);
  return { code, message: envelope.error.message };
}

async function missing(slug, checkIn, checkOut) {
  return {
    availability: await publicError(await fetch(availabilityUrl(slug, checkIn, checkOut)), 404, "NOT_FOUND"),
    quote: await publicError(await quote(slug, checkIn, checkOut), 404, "NOT_FOUND"),
  };
}

const visibleQuote = "[data-stay-quote]";
const stayStatus = "[data-stay-status]";

async function chooseStay(page, slug, arrival, departure, nights) {
  const panel = page.locator("[data-stay-selector]");
  const input = panel.locator('select[name="arrival"]');
  const output = panel.locator('select[name="departure"]');
  await panel.waitFor({ state: "visible" });
  await page.waitForFunction((date) => Array.from(document.querySelector("select[name=arrival]").options)
    .some((option) => option.value === date), arrival);
  await input.selectOption(arrival);
  await page.waitForFunction((date) => Array.from(document.querySelector("select[name=departure]").options)
    .some((option) => option.value === date), departure);
  const expectedQuote = page.waitForResponse((response) => {
    if (response.url() !== `${base}/api/v1/public/properties/${slug}/quote` || response.request().method() !== "POST") return false;
    const { check_in, check_out } = response.request().postDataJSON();
    return check_in === arrival && check_out === departure;
  });
  await output.selectOption(departure);
  const response = await expectedQuote;
  assert.equal(response.status(), 200);
  assertQuote((await response.json()).data, arrival, departure, nights);
  await page.waitForFunction((target) => document.querySelector(target).textContent.includes("₼"), visibleQuote);
  assert.ok(await page.getByRole("button", { name: "Tarixləri kopyala" }).isEnabled());
}

async function copyStay(page, url, arrival, departure, nights) {
  await page.getByRole("button", { name: "Tarixləri kopyala" }).click();
  await page.getByText("Tarixlər kopyalandı.", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
    [title, url, `Giriş ${arrival}`, `Çıxış ${departure}`, `Gecə sayı ${nights}`].join("\n"));
}

async function waitForInvalidatedStay(page) {
  await page.getByText("Seçilmiş tarixlər artıq əlçatan deyil.", { exact: true }).waitFor();
  assert.equal((await page.locator(visibleQuote).textContent()).trim(), "");
  assert.equal(await page.locator('[data-stay-selector] select[name="departure"]').inputValue(), "");
  assert.ok(await page.getByRole("button", { name: "Tarixləri kopyala" }).isDisabled());
  assert.ok(!(await page.locator("textarea").isVisible()));
}

async function rotateDuringCopy(page, session, slug, expectedVersion) {
  const quoteUrl = `${base}/api/v1/public/properties/${slug}/quote`;
  const clipboardSentinel = `rotated-copy-must-not-change-${randomUUID()}`;
  await page.evaluate((value) => navigator.clipboard.writeText(value), clipboardSentinel);
  const paused = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const holdQuote = async (route) => {
    paused.resolve();
    await resume.promise;
    await route.continue();
  };
  // Pause the outbound request only. Both availability and the resumed
  // quote are served by the real application and live synthetic database.
  await page.route(quoteUrl, holdQuote, { times: 1 });
  const freshAvailability = page.waitForResponse((response) =>
    response.url().startsWith(`${base}/api/v1/public/properties/${slug}/availability?`));
  const resumedQuote = page.waitForResponse((response) => response.url() === quoteUrl);
  try {
    await page.getByRole("button", { name: "Tarixləri kopyala" }).click();
    await Promise.race([paused.promise, delay(10_000, null, { ref: false }).then(() => {
      throw new Error("copy did not revalidate the quote");
    })]);
    assert.equal((await freshAvailability).status(), 200);
    const rotated = await ownerResult(settings + "/rotate", session, "POST", { expected_version: expectedVersion });
    resume.resolve();
    assert.equal((await resumedQuote).status(), 404);
    await page.waitForFunction((selector) => document.querySelector(selector).textContent ===
      "Qiymət əlçatan deyil.", stayStatus);
    assert.ok(await page.getByRole("button", { name: "Tarixləri kopyala" }).isDisabled());
    assert.equal((await page.locator(visibleQuote).textContent()).trim(), "");
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), clipboardSentinel);
    return rotated;
  } finally {
    resume.resolve();
    await page.unroute(quoteUrl, holdQuote);
  }
}

try {
  assert.match(sql("show server_version"), /^17\./);
  const session = await ownerSession();
  sql(`
    begin;
    insert into app_private.owner_accounts(id,owner_user_id) values ('${owner}','${session.actor}');
    insert into app_private.properties(id,owner_account_id,name,area,max_guests,nightly_rate_minor)
      values ('${property}','${owner}','Private stay fixture 0253','Bakı',4,${nightly});
    insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
      values ('${owner}','${property}','active',statement_timestamp()+interval '30 days');
    commit;
  `);
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "4186"], {
    env: { ...process.env, APP_BASE_URL: base, CI: "true", EVE_LOCAL_TEST_ALLOW_HTTP: "1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  serverExit = once(server, "exit");
  server.stderr.setEncoding("utf8").on("data", (chunk) => { diagnostic = (diagnostic+chunk).slice(-4000); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(base).then((response) => response.ok, () => false)) break;
    if (attempt === 99) throw new Error("Next production fixture did not start");
    await delay(100);
  }

  const [today, previousDay, arrival, occupiedNext, checkout, endOfOccupiedNight, holdFrom, holdTo, end, lastNight, pastEnd] =
    JSON.parse(sql(`with dates as (
      select (statement_timestamp() at time zone 'Asia/Baku')::date as d
    ) select json_build_array(d,d-1,d+2,d+3,d+4,d+5,d+6,d+7,(d+interval '12 months')::date,
      (d+interval '12 months')::date-1,(d+interval '12 months')::date+1) from dates`));
  const firstBooking = await book(session, checkout, endOfOccupiedNight, guestNames[0]);
  assert.match(firstBooking, /^[0-9a-f-]{36}$/i);

  sql(`
    begin;
    set constraints all deferred;
    insert into app_private.reservations(id,owner_account_id,property_id,current_placement_id,guest_name,check_in,check_out,
      check_in_time,check_out_time,guest_count,state,total_minor,hold_expires_at)
      values ('${expiredHold}','${owner}','${property}','${expiredPlacement}','${guestNames[2]}',
        '${holdFrom}','${holdTo}','15:00','11:00',1,'hold',${nightly},statement_timestamp()-interval '1 minute');
    insert into app_private.reservation_placements(id,owner_account_id,property_id,reservation_id,placement_no,
      check_in_snapshot,check_out_snapshot,effective_from,created_by)
      values ('${expiredPlacement}','${owner}','${property}','${expiredHold}',1,'${holdFrom}','${holdTo}',
        statement_timestamp(),'${session.actor}');
    insert into app_private.occupancy(owner_account_id,property_id,placement_id,date_range,active,expires_at)
      values ('${owner}','${property}','${expiredPlacement}',daterange('${holdFrom}','${holdTo}','[)'),true,
        statement_timestamp()-interval '1 minute');
    commit;
  `);

  const initial = await ownerResult(settings, session, "GET");
  const slug = initial.slug;
  assert.equal(initial.enabled, false);
  assert.equal(initial.show_dates, false);
  const absent = await missing(randomUUID(), arrival, checkout);
  assert.deepEqual(await missing(slug, arrival, checkout), absent);
  await ownerResult(content, session, "PUT", {
    expected_version: initial.version, locale: "az", title, description: "Tarix seçimi sınağı",
    media_ids: [],
  });
  let visible = await ownerResult(settings, session, "PATCH", {
    expected_version: initial.version+1, enabled: true, show_dates: true, show_price: true,
  });

  const beforeRead = readLedger();
  assert.equal(beforeRead.holds, 1);
  assert.equal(beforeRead.hold_row[0], "hold");
  assert.equal(beforeRead.hold_row[3], true);
  const firstAvailability = await availability(slug, arrival, endOfOccupiedNight);
  assert.deepEqual(firstAvailability.available_nights, [arrival, occupiedNext]);
  assert.deepEqual(firstAvailability.valid_departures, [occupiedNext, checkout]);
  const holdAvailability = await availability(slug, holdFrom, holdTo);
  assert.deepEqual(holdAvailability.available_nights, [holdFrom]);
  assert.deepEqual(holdAvailability.valid_departures, [holdTo]);
  const expiredQuote = await quote(slug, holdFrom, holdTo);
  assert.equal(expiredQuote.status, 200);
  headersArePublic(expiredQuote);
  assertQuote((await expiredQuote.json()).data, holdFrom, holdTo, 1);
  const occupiedConflict = await publicError(await quote(slug, checkout, endOfOccupiedNight), 409, "CONFLICT");
  assert.deepEqual(readLedger(), beforeRead, "availability and quote left expired occupancy, reservation and money rows untouched");

  assert.deepEqual((await availability(slug, lastNight, end)).valid_departures, [end]);
  const startBoundary = await availability(slug, today, arrival);
  assert.equal(startBoundary.available_nights[0], today);
  for (const [from, to] of [[previousDay, today], [lastNight, pastEnd], [arrival, arrival], ["2027-02-30", checkout]]) {
    await publicError(await fetch(availabilityUrl(slug, from, to)), 422, "VALIDATION_ERROR");
    await publicError(await quote(slug, from, to), 422, "VALIDATION_ERROR");
  }
  await publicError(await fetch(availabilityUrl(slug, arrival, checkout) + `&from=${arrival}`), 422, "VALIDATION_ERROR");

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 320, height: 760 } });
  context.setDefaultTimeout(15000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const publicPage = await context.newPage();
  const focusPage = await context.newPage();
  await focusPage.setViewportSize({ width: 360, height: 760 });
  const publication = `${base}/p/${slug}`;
  for (const page of [publicPage, focusPage]) {
    assert.equal((await page.goto(publication)).status(), 200);
    await chooseStay(page, slug, arrival, checkout, 2);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.equal((await context.cookies(base)).length, 0, "anonymous pages received no owner session");
  await publicPage.bringToFront();
  await publicPage.waitForFunction((selector) => document.querySelector(selector).textContent.includes("₼"), visibleQuote);
  await copyStay(publicPage, publication, arrival, checkout, 2);
  const clipboardSentinel = `stay-copy-must-not-change-${randomUUID()}`;
  await publicPage.evaluate((value) => navigator.clipboard.writeText(value), clipboardSentinel);
  assert.deepEqual(readLedger(), beforeRead, "browser quote and copy left the ledger unchanged");

  // No browser receives an event from the owner write. Its selected quote is
  // stale until the independent copy and focus paths revalidate it.
  const competing = await book(session, occupiedNext, checkout, guestNames[1]);
  assert.notEqual(competing, firstBooking);
  const afterBooking = readLedger();
  assert.equal(afterBooking.reservations, beforeRead.reservations+1);
  assert.equal(afterBooking.placements, beforeRead.placements+1);
  assert.equal(afterBooking.occupancy, beforeRead.occupancy+1);
  assert.equal(afterBooking.rent_entries, beforeRead.rent_entries);

  const copyCheck = publicPage.waitForResponse((response) => response.url().includes("/availability?"));
  await publicPage.getByRole("button", { name: "Tarixləri kopyala" }).click();
  assert.equal((await copyCheck).status(), 200);
  await waitForInvalidatedStay(publicPage);
  assert.equal(await publicPage.evaluate(() => navigator.clipboard.readText()), clipboardSentinel);

  const focusCheck = focusPage.waitForResponse((response) => response.url().includes("/availability?"));
  await focusPage.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.equal((await focusCheck).status(), 200);
  await waitForInvalidatedStay(focusPage);
  assert.deepEqual(await publicError(await quote(slug, arrival, checkout), 409, "CONFLICT"), occupiedConflict);

  await chooseStay(publicPage, slug, arrival, occupiedNext, 1);
  await copyStay(publicPage, publication, arrival, occupiedNext, 1);
  assert.deepEqual(readLedger(), afterBooking, "stale revalidation and new quote/copy did not create records");

  visible = await ownerResult(settings, session, "PATCH", { expected_version: visible.version, show_dates: false });
  assert.deepEqual(await missing(slug, arrival, checkout), absent, "date opt-out uses neutral absence responses");
  visible = await ownerResult(settings, session, "PATCH", { expected_version: visible.version, show_dates: true, enabled: false });
  assert.deepEqual(await missing(slug, arrival, checkout), absent, "disabled listing uses neutral absence responses");
  visible = await ownerResult(settings, session, "PATCH", { expected_version: visible.version, enabled: true });
  await publicPage.reload();
  await chooseStay(publicPage, slug, arrival, occupiedNext, 1);
  const rotated = await rotateDuringCopy(publicPage, session, slug, visible.version);
  assert.notEqual(rotated.slug, slug);
  assert.deepEqual(await missing(slug, arrival, checkout), absent, "old slug uses neutral absence responses");
  assert.deepEqual((await availability(rotated.slug, arrival, checkout)).available_nights, [arrival]);
  sql(`update app_private.subscriptions set current_end=statement_timestamp()-interval '1 minute' where property_id='${property}'`);
  assert.deepEqual(await missing(rotated.slug, arrival, checkout), absent, "expired listing uses neutral absence responses");

  const afterFinalReads = readLedger();
  for (const key of ["reservations", "holds", "placements", "occupancy", "rent_entries", "hold_row"]) {
    assert.deepEqual(afterFinalReads[key], afterBooking[key], "publication settings and public reads left the reservation ledger unchanged");
  }
  console.log("PASS AT08/AT24 stale stay on Supabase PG17, production Next and Chromium 320/360px");
} catch (error) {
  const safe = diagnostic.split("\n").filter((line) => line.startsWith("Error:")).join("\n");
  if (safe) console.error(safe);
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) server.kill("SIGTERM");
  if (serverExit) await serverExit;
}
