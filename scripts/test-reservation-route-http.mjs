import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import AxeBuilder from "@axe-core/playwright";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import { createHmac, randomUUID } from "node:crypto";

const baseUrl = "http://localhost:4178";
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.EVE_LOCAL_SERVICE_ROLE_KEY || localServiceRoleJwt();
if (!supabaseUrl || !publishableKey || !serviceKey) throw new Error("local_reservation_test_configuration_missing");

const suffix = randomUUID().replaceAll("-", "");
const email = `eve-reservation-${suffix}@example.test`;
const password = `${randomUUID()}aA1!`;
const ownerAccountId = randomUUID();
const propertyId = randomUUID();
const reservationDates = getNextMonthReservationDates();
let nextServer;
let browser;
let serverDiagnostics = "";

try {
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: createdUser, error: createError } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createError || !createdUser.user) throw new Error("local_auth_fixture_creation_failed");

  const userClient = createClient(supabaseUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: signedIn, error: signInError } = await userClient.auth.signInWithPassword({ email, password });
  if (signInError || !signedIn.session) throw new Error("local_auth_fixture_sign_in_failed");
  const { data: activeSession, error: activeSessionError } = await userClient.schema("api").rpc("is_my_session_active");
  const { data: propertyContexts, error: propertyContextError } = await userClient.schema("api").rpc("list_reservable_property_contexts");
  if (activeSessionError || activeSession !== true || propertyContextError || !Array.isArray(propertyContexts) || propertyContexts.length !== 0) {
    throw new Error(`local_authenticated_context_preflight_failed:${activeSessionError?.code ?? propertyContextError?.code ?? String(activeSession)}:${Array.isArray(propertyContexts) ? propertyContexts.length : "invalid"}`);
  }

  const fixtureSql = `
    insert into app_private.owner_accounts(id,owner_user_id) values ('${ownerAccountId}','${createdUser.user.id}');
    insert into app_private.properties(id,owner_account_id,name,area,max_guests,default_check_in,default_check_out)
      values ('${propertyId}','${ownerAccountId}','E2E test home','Bakı',4,'15:00','11:00');
    insert into app_private.subscriptions(owner_account_id,property_id,state,current_end)
      values ('${ownerAccountId}','${propertyId}','trialing',now()+interval '7 days');
    insert into app_private.trial_claims(owner_account_id,property_id,started_at,ends_at)
      values ('${ownerAccountId}','${propertyId}',now(),now()+interval '7 days');
  `;
  const fixture = spawnSync("docker", ["exec", "-i", "supabase_db_eve", "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q"], {
    input: fixtureSql,
    encoding: "utf8",
    stdio: ["pipe", "ignore", "pipe"],
  });
  if (fixture.status !== 0) throw new Error("local_reservation_fixture_database_insert_failed");
  const { data: populatedContexts, error: populatedContextError } = await userClient.schema("api").rpc("list_reservable_property_contexts");
  if (populatedContextError || !Array.isArray(populatedContexts) || !populatedContexts.some((property) => property.id === propertyId)) {
    throw new Error(`local_property_context_preflight_failed:${populatedContextError?.code ?? "property_context_missing"}`);
  }

  const childEnv = { ...process.env };
  delete childEnv.EVE_LOCAL_SERVICE_ROLE_KEY;
  delete childEnv.SERVICE_ROLE_KEY;
  delete childEnv.SECRET_KEY;
  delete childEnv.SUPABASE_SECRET_KEY;
  delete childEnv.JWT_SECRET;
  delete childEnv.PGRST_JWT_SECRET;
  childEnv.APP_BASE_URL = baseUrl;
  nextServer = spawn("node", ["node_modules/next/dist/bin/next", "start", "--port", "4178"], {
    env: childEnv,
    stdio: ["ignore", "ignore", "pipe"],
  });
  nextServer.stderr.setEncoding("utf8").on("data", (chunk) => {
    serverDiagnostics = `${serverDiagnostics}${chunk}`.slice(-8000);
  });
  await waitForServer(baseUrl);

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const cookieName = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  let serializedCookies = [];
  const serverAuthClient = createServerClient(supabaseUrl, publishableKey, {
    cookies: {
      getAll: () => serializedCookies,
      setAll: (cookies) => { serializedCookies = cookies; },
    },
  });
  const { error: cookieSessionError } = await serverAuthClient.auth.setSession(signedIn.session);
  if (cookieSessionError || !serializedCookies.some((cookie) => cookie.name === cookieName)) {
    throw new Error("local_ssr_cookie_serialization_failed");
  }
  const cookieProbe = createServerClient(supabaseUrl, publishableKey, {
    cookies: { getAll: () => serializedCookies, setAll: (cookies) => { serializedCookies = cookies; } },
  });
  const { data: cookieProbeUser, error: cookieProbeError } = await cookieProbe.auth.getUser();
  const { data: cookieProbeActive, error: cookieProbeActiveError } = await cookieProbe.schema("api").rpc("is_my_session_active");
  if (cookieProbeError || !cookieProbeUser.user || cookieProbeActiveError || cookieProbeActive !== true) {
    throw new Error(`local_ssr_cookie_preflight_failed:${cookieProbeError?.status ?? cookieProbeActiveError?.code ?? String(cookieProbeActive)}`);
  }
  await context.addCookies(serializedCookies.map(({ name, value }) => ({
    name, value, url: baseUrl, httpOnly: true, sameSite: "Lax",
  })));
  const installedCookieNames = (await context.cookies(baseUrl)).map((cookie) => cookie.name);
  if (!installedCookieNames.includes(cookieName)) throw new Error("local_browser_auth_cookie_install_failed");
  const page = await context.newPage();
  const browserDiagnostics = [];
  page.on("pageerror", (error) => browserDiagnostics.push(`pageerror:${error.name}:${error.message.slice(0, 180)}`));
  page.on("console", (message) => {
    if (message.type() === "error") browserDiagnostics.push(`console:${message.text().slice(0, 180)}`);
  });
  await page.addInitScript(() => {
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      get: () => window.__eveTestOnline !== false,
    });
  });
  const guestDirectory = await fetch(`${baseUrl}/properties/directory`);
  assert.equal(guestDirectory.status, 401);
  assert.equal(guestDirectory.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await guestDirectory.json(), { error: "UNAUTHENTICATED" });

  const directoryLoad = page.waitForResponse(`${baseUrl}/properties/directory`);
  await page.goto(`${baseUrl}/properties`);
  const directoryResponse = await directoryLoad;
  assert.equal(directoryResponse.status(), 200);
  assert.equal(directoryResponse.headers()["cache-control"], "private, no-store");
  const directoryBody = await directoryResponse.json();
  assert.deepEqual(directoryBody.properties.map(({ id }) => id), [propertyId]);
  assert.deepEqual(Object.keys(directoryBody.properties[0]).sort(), ["area", "id", "name", "owner_display_name"]);
  const directory = page.getByRole("list", { name: "İcazəli evlər" });
  await directory.getByRole("heading", { name: "E2E test home" }).waitFor();
  await directory.getByText("Bakı", { exact: true }).waitFor();

  let navigationCookieHeader = "";
  page.on("request", (request) => {
    if (request.url() === `${baseUrl}/calendar`) {
      void request.allHeaders().then((headers) => { navigationCookieHeader = headers.cookie ?? ""; });
    }
  });
  await page.goto(`${baseUrl}/calendar`, { waitUntil: "networkidle" });
  const propertyHeading = page.locator(".reservation-create-property").getByRole("heading", { name: "E2E test home" }).first();
  try {
    await propertyHeading.waitFor({ timeout: 10000 });
  } catch {
    const visibleText = (await page.locator("body").innerText()).replace(/\s+/g, " ").trim();
    const safeDiagnostics = serverDiagnostics.split("\n").filter((line) => line.includes("reservation_property_context_load_failed")).join(" | ");
    throw new Error(`authenticated property context was not rendered (auth_cookie_sent=${navigationCookieHeader.includes(cookieName)}; server=${safeDiagnostics || "no-safe-diagnostic"}): ${visibleText}`);
  }
  await page.getByRole("button", { name: "Təsdiqlə" }).click();
  try { await page.locator(".reservation-field-error").first().waitFor({ timeout: 20000 }); }
  catch {
    const diagnostics = browserDiagnostics.join(" | ") || "no-browser-errors";
    throw new Error(`reservation client validation did not hydrate: ${diagnostics}`);
  }
  await page.getByLabel("Giriş tarixi").fill(reservationDates.checkIn);
  await page.getByLabel("Çıxış tarixi").fill(reservationDates.checkOut);
  await page.getByLabel("Qonağın adı").fill("Synthetic guest");
  await page.getByLabel("Ümumi qiymət (AZN)").fill("300,00");
  await page.locator(".reservation-more summary").click();
  await page.getByLabel("Alınan pul (AZN, istəyə bağlı)").fill("100,00");
  await page.evaluate(() => { window.__eveTestOnline = false; });
  await page.getByRole("button", { name: "Təsdiqlə" }).click();
  const offlineError = page.locator(".reservation-request-error");
  try { await offlineError.waitFor({ timeout: 5000 }); }
  catch {
    const visibleText = (await page.locator("body").innerText()).replace(/\s+/g, " ").trim();
    throw new Error(`offline submission feedback missing: ${visibleText}`);
  }
  assert.equal(await offlineError.innerText(), "Bağlantı yoxdur. Son dəyişiklik hələ saxlanılmayıb.");
  assert.equal(await page.getByRole("heading", { name: "Pul xülasəsi" }).count(), 0);
  await page.evaluate(() => { window.__eveTestOnline = true; });
  await page.getByLabel("Qonağın adı").fill("Synthetic guest");
  const createRequest = page.waitForRequest((request) => request.url().endsWith("/api/v1/reservations") && request.method() === "POST");
  const createResponse = page.waitForResponse((response) => response.url().endsWith("/api/v1/reservations") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Təsdiqlə" }).click();
  const capturedRequest = await createRequest;
  const firstResponse = await createResponse;
  const firstResponseText = await firstResponse.text();
  let firstEnvelope = null;
  try { firstEnvelope = JSON.parse(firstResponseText); } catch { /* report a bounded response category below */ }
  if (firstResponse.status() !== 201) {
    const capturedHeaders = await capturedRequest.allHeaders();
    const errorCode = typeof firstEnvelope?.error?.code === "string" ? firstEnvelope.error.code : "unknown_error";
    const publicError = firstEnvelope?.error?.message;
    const routeFailure = publicError === "Sorğu bu mənbədən qəbul edilmir." ? "origin_rejected"
      : publicError === "Bu evdə rezervasiya yaratmaq icazəsi yoxdur." ? "database_forbidden" : "other_route_error";
    const requestOrigin = capturedHeaders.origin ?? "missing";
    const requestReferer = capturedHeaders.referer ? new URL(capturedHeaders.referer).origin : "missing";
    const fetchSite = capturedHeaders["sec-fetch-site"] ?? "missing";
    const sameOriginMarker = capturedHeaders["x-eve-same-origin"] ?? "missing";
    const requestHost = new URL(capturedRequest.url()).origin;
    const originDiagnostics = serverDiagnostics.split("\n").filter((line) => line.includes("reservation_origin_rejected")).join(" | ") || "no-server-origin-diagnostic";
    const serverErrors = serverDiagnostics.split("\n")
      .filter((line) => /Error|Exception|APP_BASE_URL|reservation_origin_rejected/.test(line))
      .slice(-8).join(" | ") || "no-server-error-diagnostic";
    const directCreate = await userClient.schema("api").rpc("create_reservation", {
      p_input: capturedRequest.postDataJSON(),
      p_idempotency_key: capturedRequest.headers()["idempotency-key"],
    });
    const directFailure = directCreate.error ? sanitizeDatabaseFailure(directCreate.error.message) : "success";
    const directRead = directCreate.data && typeof directCreate.data.reservation_id === "string"
      ? await userClient.schema("api").rpc("get_reservation", { p_reservation_id: directCreate.data.reservation_id })
      : null;
    const readFailure = directRead?.error ? sanitizeDatabaseFailure(directRead.error.message) : directRead ? "success" : "not_attempted";
    const bodyKind = firstResponseText.length === 0 ? "empty" : firstResponseText.startsWith("<!DOCTYPE") ? "html" : firstEnvelope ? "json" : "other";
    throw new Error(`reservation_create_http_failed:${firstResponse.status()}:${firstResponse.headers()["content-type"] ?? "no_content_type"}:${bodyKind}:${errorCode}:${routeFailure}:origin=${requestOrigin}:referer=${requestReferer}:fetch_site=${fetchSite}:same_origin_marker=${sameOriginMarker}:request=${requestHost}:server=${originDiagnostics}:server_errors=${serverErrors}:direct_create=${directFailure}:direct_read=${readFailure}`);
  }
  if (!firstEnvelope || typeof firstEnvelope !== "object") throw new Error(`reservation_create_http_invalid_json:${firstResponse.status()}`);
  await page.getByRole("heading", { name: "Pul xülasəsi" }).waitFor();
  const createdText = await page.locator(".reservation-card").innerText();
  assert.match(createdText, /Balans serverdən alınıb/);
  assert.match(createdText, /200[.,]00/);
  const body = capturedRequest.postDataJSON();
  const key = capturedRequest.headers()["idempotency-key"];
  assert.equal(typeof key, "string");
  const retryResponse = await page.request.post(`${baseUrl}/api/v1/reservations`, {
    headers: { Origin: baseUrl, "Idempotency-Key": key, "Content-Type": "application/json" },
    data: body,
  });
  assert.equal(retryResponse.status(), 201);
  const firstDto = await retryResponse.json();
  assert.equal(firstDto.data.guest_name, "Synthetic guest");
  assert.equal(firstDto.data.id, firstEnvelope.data.id);
  assert.equal(firstDto.data.balance.rent_received_minor, 10000);
  assert.equal(firstDto.data.balance.remaining_minor, 20000);

  await page.getByText("Pul qeydi əlavə et").click();
  await page.getByLabel("Məbləğ (AZN)").fill("250,00");
  const receiptResponse = page.waitForResponse((response) => response.url().endsWith(`/api/v1/reservations/${firstEnvelope.data.id}/money`) && response.request().method() === "POST");
  const receiptBalanceRefresh = page.waitForResponse((response) => response.url().endsWith(`/api/v1/reservations/${firstEnvelope.data.id}`) && response.request().method() === "GET");
  await page.getByRole("button", { name: "Qeydə al" }).click();
  assert.equal((await receiptResponse).status(), 201);
  const receiptBalanceResponse = await receiptBalanceRefresh;
  assert.equal(receiptBalanceResponse.status(), 200);
  const receiptBalanceEnvelope = await receiptBalanceResponse.json();
  assert.equal(receiptBalanceEnvelope.data.balance.overpaid_minor, 5000);
  await page.waitForFunction(() => /50[.,]00/.test(document.querySelector(".reservation-balance")?.innerText ?? ""));
  assert.match(await page.locator(".reservation-balance").innerText(), /50[.,]00/);

  const moneyPageResponse = await page.request.get(`${baseUrl}/api/v1/reservations/${firstEnvelope.data.id}/money?limit=100`, { headers: { Origin: baseUrl } });
  assert.equal(moneyPageResponse.status(), 200);
  const moneyPage = await moneyPageResponse.json();
  const originalReceipt = moneyPage.data.items.find((item) => item.kind === "rent_receipt" && item.amount_minor === 10000);
  assert.ok(originalReceipt, "initial rent receipt remains linked and selectable");
  await page.getByLabel("Əməliyyat növü").selectOption("rent_refund");
  await page.getByLabel("İlkin pul qeydi").selectOption(originalReceipt.id);
  await page.getByLabel("Məbləğ (AZN)").fill("101,00");
  await page.getByRole("button", { name: "Qeydə al" }).click();
  assert.match(await page.locator(".reservation-money-sheet").getByRole("alert").innerText(), /qaytarıla bilən qalığı/);
  await page.getByLabel("Məbləğ (AZN)").fill("50,00");
  const refundResponse = page.waitForResponse((response) => response.url().endsWith(`/api/v1/reservations/${firstEnvelope.data.id}/money`) && response.request().method() === "POST");
  const refundBalanceRefresh = page.waitForResponse((response) => response.url().endsWith(`/api/v1/reservations/${firstEnvelope.data.id}`) && response.request().method() === "GET");
  await page.getByRole("button", { name: "Qeydə al" }).click();
  assert.equal((await refundResponse).status(), 201);
  const refundBalanceResponse = await refundBalanceRefresh;
  assert.equal(refundBalanceResponse.status(), 200);
  const refundBalanceEnvelope = await refundBalanceResponse.json();
  assert.equal(refundBalanceEnvelope.data.balance.overpaid_minor, 0);
  await page.getByText("Kirayə qaytarılıb").waitFor();
  const finalBalance = await page.locator(".reservation-balance").innerText();
  assert.match(finalBalance, /Qalıb\s*0[.,]00/);
  assert.doesNotMatch(finalBalance, /Artıq ödəniş/);

  const countResult = spawnSync("docker", ["exec", "-i", "supabase_db_eve", "psql", "-U", "supabase_admin", "-d", "postgres", "-Atqc",
    `select (select count(*) from app_private.reservations where id='${firstEnvelope.data.id}')::text || ':' || (select count(*) from app_private.rent_entries where reservation_id='${firstEnvelope.data.id}')::text;`], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  if (countResult.status !== 0) throw new Error("reservation_retry_database_count_failed");
  assert.equal(countResult.stdout.trim(), "1:3");

  const conflictResponse = await page.request.post(`${baseUrl}/api/v1/reservations`, {
    headers: { Origin: baseUrl, "Idempotency-Key": `reservation-conflict-${suffix}`, "Content-Type": "application/json" },
    data: { ...body, guest_name: "Other synthetic guest" },
  });
  assert.equal(conflictResponse.status(), 409);

  await page.getByLabel("Əməliyyat növü").selectOption("rent_receipt");
  await page.getByLabel("Məbləğ (AZN)").fill("25,00");
  const moneyRoute = `${baseUrl}/api/v1/reservations/${firstEnvelope.data.id}/money`;
  let simulatedUncertainResponse = true;
  let originalMoneyKey = "";
  await page.route(moneyRoute, async (route) => {
    const requestKey = (await route.request().allHeaders())["idempotency-key"] ?? "";
    if (simulatedUncertainResponse) {
      simulatedUncertainResponse = false;
      originalMoneyKey = requestKey;
      assert.match(originalMoneyKey, /^[A-Za-z0-9_-]{16,128}$/);
      const response = await route.fetch();
      assert.equal(response.status(), 201);
      await route.fulfill({ response, status: 200 });
      return;
    }
    assert.equal(requestKey, originalMoneyKey, "an uncertain write retry must reuse the same idempotency key");
    await route.continue();
  });
  const uncertainMoneyResponse = page.waitForResponse((response) => response.url() === moneyRoute && response.request().method() === "POST");
  await page.getByRole("button", { name: "Qeydə al" }).click();
  assert.equal((await uncertainMoneyResponse).status(), 200);
  const uncertainMessage = page.locator(".reservation-money-sheet").getByRole("alert");
  await uncertainMessage.waitFor();
  assert.match(await uncertainMessage.innerText(), /qeyri-müəyyəndir/);
  assert.equal(await page.getByText("Pul qeydi saxlanıldı. Bu, bank köçürməsi deyil.", { exact: true }).count(), 0);
  assert.equal(await page.getByLabel("Məbləğ (AZN)").inputValue(), "25,00");
  const retryButton = page.getByRole("button", { name: "Təkrar yoxla" });
  await retryButton.waitFor();
  const moneyRetryResponse = page.waitForResponse((response) => response.url() === moneyRoute && response.request().method() === "POST");
  await retryButton.click();
  assert.equal((await moneyRetryResponse).status(), 201);
  await page.getByText("Pul qeydi saxlanıldı. Bu, bank köçürməsi deyil.", { exact: true }).waitFor();
  await page.unroute(moneyRoute);
  const moneyRetryCount = spawnSync("docker", ["exec", "supabase_db_eve", "psql", "-U", "supabase_admin", "-d", "postgres", "-Atqc",
    `select count(*)::text from app_private.rent_entries where reservation_id='${firstEnvelope.data.id}';`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (moneyRetryCount.status !== 0) throw new Error("money_retry_database_count_failed");
  assert.equal(moneyRetryCount.stdout.trim(), "4", "an uncertain accepted write and same-key retry must create one ledger row");

  await page.goto(`${baseUrl}/calendar`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Növbəti ay" }).waitFor();
  const calendarLoad = page.waitForResponse((response) =>
    response.url().startsWith(`${baseUrl}/api/v1/calendar?`) && response.request().method() === "GET");
  await page.getByRole("button", { name: "Növbəti ay" }).click();
  const calendarResponse = await calendarLoad;
  assert.equal(calendarResponse.status(), 200);
  await page.getByRole("group", { name: /təqvimi/i }).waitFor();
  const calendarBody = await calendarResponse.json();
  assert.equal(calendarBody.data.reservations.some((reservation) => reservation.id === firstEnvelope.data.id), true);
  await page.getByRole("button", { name: "Agenda" }).click();
  await page.getByText("Synthetic guest", { exact: true }).first().waitFor();
  const agendaAudit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  assert.deepEqual(agendaAudit.violations.map((violation) => violation.id), [],
    `populated calendar agenda axe violations: ${agendaAudit.violations.map((violation) => `${violation.id}:${violation.nodes.length}`).join(",")}`);
  await page.getByRole("button", { name: "Ay", exact: true }).click();
  const markedDay = page.getByRole("button", { name: /1 qeyd/ }).first();
  await markedDay.waitFor();
  const markedDayName = await markedDay.getAttribute("aria-label");
  assert.ok(markedDayName?.includes("1 qeyd"), "reservation day must expose an accessible count in its name");
  await markedDay.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction((element) => element.getAttribute("aria-pressed") === "true", await markedDay.elementHandle());
  const monthAudit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  assert.deepEqual(monthAudit.violations.map((violation) => violation.id), [],
    `populated calendar month axe violations: ${monthAudit.violations.map((violation) => `${violation.id}:${violation.nodes.length}`).join(",")}`);
  const cdp = await context.newCDPSession(page);
  const axTree = await cdp.send("Accessibility.getFullAXTree");
  const axDay = axTree.nodes.find((node) => node.role?.value === "button" && node.name?.value === markedDayName);
  assert.ok(axDay, "reservation day button name must appear in the browser accessibility tree");
  assert.equal(String(axDay.properties?.find((property) => property.name === "pressed")?.value?.value), "true",
    "selected reservation day must expose pressed=true in the browser accessibility tree");
  await cdp.detach();

  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const metrics = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      smallestDay: Math.min(...[...document.querySelectorAll('[role="group"][aria-label*="təqvimi"] button')].map((node) => node.getBoundingClientRect().width)),
      smallestDayHeight: Math.min(...[...document.querySelectorAll('[role="group"][aria-label*="təqvimi"] button')].map((node) => node.getBoundingClientRect().height)),
    }));
    assert.ok(metrics.documentWidth <= width && metrics.bodyWidth <= width,
      `calendar horizontal overflow at ${width}px: ${JSON.stringify(metrics)}`);
    assert.ok(metrics.smallestDay >= 44 && metrics.smallestDayHeight >= 44,
      `calendar day target below 44px at ${width}px: ${JSON.stringify(metrics)}`);
  }
  await page.goto(`${baseUrl}/properties`);
  await page.getByText("Ev əlavə et", { exact: true }).click();
  await page.getByLabel("Evin adı").fill("E2E yeni ev");
  await page.getByLabel("Ərazi").fill("Gəncə");
  let lostProperty;
  let creationKey;
  await page.route("**/api/v1/properties", async (route) => {
    creationKey = route.request().headers()["idempotency-key"];
    const response = await route.fetch();
    if (response.ok()) lostProperty = (await response.json()).data;
    await route.abort();
  }, { times: 1 });
  await page.getByRole("button", { name: "Evi saxla" }).click();
  await page.getByRole("alert").getByText("Evin saxlanması təsdiqlənmədi.", { exact: false }).waitFor();
  assert.ok(lostProperty?.id, "first property write did not reach PostgreSQL");
  assert.equal(await page.getByLabel("Evin adı").inputValue(), "E2E yeni ev");
  const retryCreate = page.waitForResponse(`${baseUrl}/api/v1/properties`);
  await page.getByRole("button", { name: "Evi saxla" }).click();
  const retryCreateResponse = await retryCreate;
  assert.equal(retryCreateResponse.status(), 201);
  assert.equal(retryCreateResponse.request().headers()["idempotency-key"], creationKey);
  assert.equal((await retryCreateResponse.json()).data.id, lostProperty.id);
  await page.getByText("E2E yeni ev əlavə edildi.", { exact: true }).waitFor();
  await page.getByRole("list", { name: "İcazəli evlər" }).getByRole("heading", { name: "E2E yeni ev" }).waitFor();
  await page.getByRole("link", { name: "Evin təqvimini aç" }).click();
  await page.waitForURL(`**/calendar?property_id=${lostProperty.id}`);
  await page.getByRole("checkbox", { name: /E2E yeni ev/ }).waitFor();
  assert.equal(await page.getByRole("checkbox", { name: /E2E yeni ev/ }).isChecked(), true);
  assert.equal(await page.getByRole("checkbox", { name: /E2E test home/ }).isChecked(), false);

  assert.equal(lostProperty.subscription_state, "draft", "second property must not receive another trial");
  const beforeActivation = await context.request.get(`${baseUrl}/properties/expenses/options`);
  assert.equal(beforeActivation.status(), 200);
  assert.deepEqual((await beforeActivation.json()).properties.map(({ id }) => id), [propertyId]);

  // Establish an already paid second entitlement as a synthetic fixture for expense allocation.
  const activation = spawnSync("docker", ["exec", "-i", "supabase_db_eve", "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q"], {
    input: `update app_private.subscriptions set state='active', current_end=now()+interval '1 month'
      where owner_account_id='${ownerAccountId}' and property_id='${lostProperty.id}' and state='draft';`,
    stdio: ["pipe", "ignore", "pipe"],
  });
  assert.equal(activation.status, 0, "synthetic paid entitlement setup failed");

  const guestExpenseOptions = await fetch(`${baseUrl}/properties/expenses/options`);
  assert.equal(guestExpenseOptions.status, 401);
  assert.equal(guestExpenseOptions.headers.get("cache-control"), "private, no-store");

  await page.goto(`${baseUrl}/properties`);
  const eligibleExpenses = page.waitForResponse(`${baseUrl}/properties/expenses/options`);
  await page.getByRole("link", { name: "Yeni xərc" }).click();
  const eligibleResponse = await eligibleExpenses;
  assert.equal(eligibleResponse.status(), 200, "expense form could not load property options");
  assert.deepEqual(new Set((await eligibleResponse.json()).properties.map(({ id }) => id)), new Set([propertyId, lostProperty.id]));
  await page.getByRole("combobox", { name: "Ev", exact: true }).selectOption(propertyId);
  await page.getByLabel("Məbləğ (AZN)", { exact: true }).fill("10,01");
  await page.getByRole("group", { name: "Xərc məlumatı" }).getByLabel("Kateqoriya").selectOption("cleaning");
  await page.getByRole("checkbox", { name: "Bölüşdür" }).check();
  await page.getByLabel(/E2E test home/).fill("5,01");
  await page.getByLabel(/E2E yeni ev/).fill("4");
  await page.getByRole("button", { name: "Xərci qeydə al" }).click();
  await page.getByRole("alert").getByText("Payların cəmi", { exact: false }).waitFor();
  await page.getByLabel(/E2E yeni ev/).fill("5");
  let lostExpense;
  let expenseKey;
  await page.route("**/api/v1/expenses", async (route) => {
    expenseKey = route.request().headers()["idempotency-key"];
    const response = await route.fetch();
    if (response.status() === 201) lostExpense = (await response.json()).data;
    await route.abort();
  }, { times: 1 });
  await page.getByRole("button", { name: "Xərci qeydə al" }).click();
  await page.getByRole("alert").getByText("Xərcin saxlanması təsdiqlənmədi.", { exact: false }).waitFor();
  assert.ok(lostExpense?.id, "expense did not reach PostgreSQL before the lost response");
  assert.equal(await page.getByLabel("Məbləğ (AZN)", { exact: true }).inputValue(), "10,01");

  const expenseSaved = page.waitForResponse(`${baseUrl}/api/v1/expenses`);
  await page.getByRole("button", { name: "Xərci qeydə al" }).click();
  const expenseResponse = await expenseSaved;
  assert.equal(expenseResponse.status(), 201);
  assert.equal(expenseResponse.request().headers()["idempotency-key"], expenseKey);
  const { data: expense } = await expenseResponse.json();
  assert.equal(expense.id, lostExpense.id);
  assert.equal(expense.approval, "approved");
  assert.equal(expense.payment_status, "unpaid");
  assert.deepEqual(Object.fromEntries(expense.allocations.map((item) => [item.property_id, item.amount_minor])), {
    [propertyId]: 501, [lostProperty.id]: 500,
  });
  await page.getByRole("status").getByText("Ödəniş qeydə alınmayıb.", { exact: false }).waitFor();
  const pendingApproveId = randomUUID();
  const pendingRejectId = randomUUID();
  const { data: dailyActor, error: dailyError } = await admin.auth.admin.createUser({
    email: `eve-daily-${suffix}@example.test`, password, email_confirm: true,
  });
  assert.ok(!dailyError && dailyActor.user, "synthetic daily actor setup failed");
  const pendingFixture = spawnSync("docker", ["exec", "-i", "supabase_db_eve", "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q"], {
    input: `begin;
      insert into app_private.property_memberships (owner_account_id,property_id,user_id,permission,granted_by)
        values ('${ownerAccountId}','${propertyId}','${dailyActor.user.id}','daily','${createdUser.user.id}');
      insert into app_private.expenses (id,owner_account_id,category,total_minor,expense_date,submitted_by) values
        ('${pendingApproveId}','${ownerAccountId}','repair',2000,current_date,'${dailyActor.user.id}'),
        ('${pendingRejectId}','${ownerAccountId}','purchase',3000,current_date,'${dailyActor.user.id}');
      insert into app_private.expense_allocations(owner_account_id,property_id,expense_id,amount_minor) values
        ('${ownerAccountId}','${propertyId}','${pendingApproveId}',2000),('${ownerAccountId}','${propertyId}','${pendingRejectId}',3000);
      commit;`,
    stdio: ["pipe", "ignore", "pipe"],
  });
  assert.equal(pendingFixture.status, 0, "pending expense fixture failed");

  const guestExpenseHistory = await fetch(`${baseUrl}/api/v1/expenses?property_id=${propertyId}`);
  assert.equal(guestExpenseHistory.status, 401);
  assert.equal(guestExpenseHistory.headers.get("cache-control"), "private, no-store");
  await page.goto(`${baseUrl}/properties`);
  const expensePageWait = page.waitForResponse(`${baseUrl}/api/v1/expenses?property_id=${propertyId}`);
  await page.getByRole("link", { name: "E2E test home: Xərclər" }).click();
  const expensePageResponse = await expensePageWait;
  assert.equal(expensePageResponse.status(), 200);
  const { data: expensePage } = await expensePageResponse.json();
  assert.deepEqual(new Set(expensePage.items.map(({ id }) => id)), new Set([expense.id, pendingApproveId, pendingRejectId]));
  await page.getByText("Təsdiqlənib · Ödənilməyib", { exact: true }).waitFor();
  await page.getByText("Bu evin payı:", { exact: false }).waitFor();

  const approveCard = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Təmir", exact: true }) });
  const approveWait = page.waitForResponse(`${baseUrl}/api/v1/expenses/${pendingApproveId}/approve`);
  await approveCard.getByRole("button", { name: "Təsdiqlə", exact: true }).click();
  const approval = await approveWait;
  assert.equal(approval.status(), 200);
  assert.equal((await approval.json()).data.payment_status, "unpaid");
  await approveCard.getByText("Təsdiqlənib · Ödənilməyib", { exact: true }).waitFor();

  const rejectCard = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Alış", exact: true }) });
  await rejectCard.getByRole("button", { name: "Rədd et", exact: true }).click();
  await rejectCard.getByRole("textbox", { name: "Rədd səbəbi" }).fill("Təkrar qeyd");
  const rejectWait = page.waitForResponse(`${baseUrl}/api/v1/expenses/${pendingRejectId}/reject`);
  await rejectCard.getByRole("button", { name: "Rəddi təsdiqlə", exact: true }).click();
  const rejection = await rejectWait;
  assert.equal(rejection.status(), 200);
  assert.equal((await rejection.json()).data.approval, "rejected");
  await rejectCard.getByText("Rədd edilib · Ödənilməyib", { exact: true }).waitFor();

  await approveCard.getByText("Ödəniş qeyd et", { exact: true }).click();
  await approveCard.getByLabel("Ödəniş məbləği (AZN)", { exact: true }).fill("8,50");
  let partialPaymentSent;
  let partialPaymentKey;
  await page.route(`**/api/v1/expenses/${pendingApproveId}/payments`, async (route) => {
    partialPaymentKey = route.request().headers()["idempotency-key"];
    const firstResponse = await route.fetch();
    if (firstResponse.status() === 201) partialPaymentSent = (await firstResponse.json()).data;
    await route.abort();
  }, { times: 1 });
  await approveCard.getByRole("button", { name: "Ödənişi saxla", exact: true }).click();
  await approveCard.getByRole("alert").getByText("Ödəniş qeydi təsdiqlənmədi.", { exact: false }).waitFor();
  assert.equal(partialPaymentSent?.paid_minor, 850);
  assert.equal(await approveCard.getByLabel("Ödəniş məbləği (AZN)", { exact: true }).inputValue(), "8,50");

  const partialPaymentWait = page.waitForResponse(`${baseUrl}/api/v1/expenses/${pendingApproveId}/payments`);
  await approveCard.getByRole("button", { name: "Ödənişi saxla", exact: true }).click();
  const partialPayment = await partialPaymentWait;
  assert.equal(partialPayment.status(), 201);
  assert.equal(partialPayment.request().headers()["idempotency-key"], partialPaymentKey);
  assert.equal((await partialPayment.json()).data.paid_minor, 850);
  await approveCard.getByText("Təsdiqlənib · Qismən ödənilib", { exact: true }).waitFor();
  assert.equal(await rejectCard.getByText("Ödəniş qeyd et", { exact: true }).count(), 0);

  await approveCard.getByText("Ödəniş qeyd et", { exact: true }).click();
  await approveCard.getByLabel("Ödəniş məbləği (AZN)", { exact: true }).fill("11,51");
  await approveCard.getByRole("button", { name: "Ödənişi saxla", exact: true }).click();
  await approveCard.getByRole("alert").getByText("Ödəniş qalan məbləği", { exact: false }).waitFor();
  await approveCard.getByLabel("Ödəniş məbləği (AZN)", { exact: true }).fill("11,50");
  const finalPaymentWait = page.waitForResponse(`${baseUrl}/api/v1/expenses/${pendingApproveId}/payments`);
  await approveCard.getByRole("button", { name: "Ödənişi saxla", exact: true }).click();
  const finalPayment = await finalPaymentWait;
  assert.equal(finalPayment.status(), 201);
  assert.equal((await finalPayment.json()).data.paid_minor, 2000);
  await approveCard.getByText("Təsdiqlənib · Ödənilib", { exact: true }).waitFor();
  assert.equal(await approveCard.getByText("Ödəniş qeyd et", { exact: true }).count(), 0);

  await page.goto(`${baseUrl}/properties/expenses`);
  await page.getByText("Aylıq xərc planı", { exact: true }).click();
  const recurring = page.getByRole("group", { name: "Aylıq qaralama" });
  await recurring.getByRole("combobox", { name: "Ev", exact: true }).selectOption(propertyId);
  await recurring.getByLabel("Başlıq").fill("Aylıq su");
  const bakuDay = new Intl.DateTimeFormat("en", { day: "numeric", timeZone: "Asia/Baku" }).format(new Date());
  await recurring.getByLabel("Ayın günü").fill(bakuDay);
  const recurringWait = page.waitForResponse(`${baseUrl}/api/v1/recurring-expenses`);
  await recurring.getByRole("button", { name: "Planı saxla", exact: true }).click();
  const recurringResponse = await recurringWait;
  assert.equal(recurringResponse.status(), 201);
  const { data: recurringDraft } = await recurringResponse.json();
  assert.equal(recurringDraft.title, "Aylıq su");
  assert.equal(recurringDraft.fixed_minor, null);
  assert.equal(recurringDraft.property_id, propertyId);
  await page.getByText("Aylıq xərc planı saxlanıldı. Ödəniş qeydə alınmadı.", { exact: true }).waitFor();

  await page.goto(`${baseUrl}/today`);
  const reminderCard = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Aylıq su", exact: true }) });
  await reminderCard.getByText("Dəyişən məbləğ", { exact: true }).waitFor();
  await reminderCard.getByRole("link", { name: "Evin aylıq planlarını aç", exact: true }).click();
  await page.waitForURL(`**/properties/expenses?property_id=${propertyId}#ayliq-planlar`);
  assert.equal(await page.getByRole("combobox", { name: "Planın evi", exact: true }).inputValue(), propertyId);
  const recurringCard = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Aylıq su", exact: true }) });
  await recurringCard.getByText("Planı dəyiş", { exact: true }).click();
  await recurringCard.getByLabel("Başlıq", { exact: true }).fill("Aylıq elektrik");
  await recurringCard.getByLabel("Sabit məbləğ (AZN)", { exact: true }).fill("12,30");
  await recurringCard.getByRole("checkbox", { name: "Plan aktivdir", exact: true }).uncheck();
  const recurringUpdate = page.waitForResponse(`${baseUrl}/api/v1/recurring-expenses/${recurringDraft.id}`);
  await recurringCard.getByRole("button", { name: "Dəyişiklikləri saxla", exact: true }).click();
  const recurringUpdateResponse = await recurringUpdate;
  assert.equal(recurringUpdateResponse.status(), 200);
  const { data: updatedPlan } = await recurringUpdateResponse.json();
  assert.equal(updatedPlan.fixed_minor, 1230);
  assert.equal(updatedPlan.enabled, false);
  assert.equal(updatedPlan.version, recurringDraft.version + 1);
  await page.getByRole("heading", { name: "Aylıq elektrik", exact: true }).waitFor();
  const todayAfterPausing = await context.request.get(`${baseUrl}/api/v1/today`);
  assert.equal(todayAfterPausing.status(), 200);
  assert.equal((await todayAfterPausing.json()).data.cards.some((card) => card.target_id === recurringDraft.id), false);

  console.log("PASS expense browser E2E: session-required property options, same-owner split, draft exclusion, invalid total, lost response replay, approval and rejection, partial and total ledger payment");

  console.log("PASS reservation + calendar browser E2E: authenticated context, mobile offline guard, rent/debt/overpayment/refund limit, balance refresh, idempotency/occupancy conflict, DB-backed calendar agenda/month, keyboard/accessibility/axe and 320/360/390/430px viewport targets; synthetic local Supabase");
  await context.close();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`FAIL reservation browser E2E: ${message}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (nextServer && !nextServer.killed) nextServer.kill("SIGTERM");
}

async function waitForServer(url) {
  for (let attempt = 0; attempt < 45; attempt++) {
    try {
      const response = await fetch(url, { redirect: "manual" });
      if (response.status < 500) return;
    } catch { /* the local Next server has not bound its port yet */ }
    await delay(1000);
  }
  throw new Error("next_server_start_failed");
}

function localServiceRoleJwt() {
  const inspected = spawnSync("docker", ["inspect", "supabase_rest_eve"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  if (inspected.status !== 0) throw new Error("local_jwt_fixture_configuration_missing");
  const environment = JSON.parse(inspected.stdout)[0]?.Config?.Env ?? [];
  const config = environment.find((item) => item.startsWith("PGRST_JWT_SECRET="))?.split("=", 2)[1];
  const jwk = config ? JSON.parse(config).keys?.find((item) => item.kty === "oct") : null;
  if (!jwk?.k) throw new Error("local_jwt_fixture_configuration_missing");
  const key = Buffer.from(jwk.k, "base64url");
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const signingInput = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    role: "service_role", sub: "00000000-0000-4000-8000-000000000000", aud: "authenticated",
    iat: now, exp: now + 300,
  })}`;
  const signature = createHmac("sha256", key).update(signingInput).digest("base64url");
  return `${signingInput}.${signature}`;
}

function sanitizeDatabaseFailure(message) {
  if (message.includes("active_entitlement_required")) return "active_entitlement_required";
  if (message.includes("active_session_required")) return "active_session_required";
  if (message.includes("receipt_owner_must_be_actor")) return "receipt_owner_must_be_actor";
  if (message.includes("receipt_manager_must_be_actor")) return "receipt_manager_must_be_actor";
  if (message.startsWith("permission denied for function")) return "permission_denied_for_function";
  if (message.startsWith("permission denied for schema")) return "permission_denied_for_schema";
  return "other_database_error";
}

function getNextMonthReservationDates() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Baku", year: "numeric", month: "2-digit",
  }).formatToParts(new Date());
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const checkIn = new Date(Date.UTC(year, month, 10, 12));
  const checkOut = new Date(Date.UTC(year, month, 12, 12));
  const format = (date) => date.toISOString().slice(0, 10);
  return { checkIn: format(checkIn), checkOut: format(checkOut) };
}
