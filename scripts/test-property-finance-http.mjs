import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

// Use only a disposable local stack; fixture rows are left for stack teardown.
const project = process.env.EVE_FINANCE_TEST_PROJECT ?? "eve";
const supabase = project === "eve" && process.env.CI === "true" ? "http://127.0.0.1:54321"
  : project === "eve-finance-summary" ? "http://127.0.0.1:55361" : null;
assert.ok(supabase);
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, supabase);
const endpoint = execFileSync("docker", ["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"], { encoding: "utf8" });
assert.match(JSON.parse(endpoint), /^unix:\/\//);
if (process.env.DOCKER_HOST) assert.match(process.env.DOCKER_HOST, /^unix:\/\//);

const app = "http://127.0.0.1:4186";
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SECRET_KEY;
assert.ok(publicKey && serviceKey);
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(supabase, serviceKey, options);
const owner = randomUUID();
const [homeA, homeB] = [randomUUID(), randomUUID()].sort();
const dateQuery = "?from=2026-12-01&to=2027-01-01";
const report = (id) => `/api/v1/properties/${id}/finance${dateQuery}`;
let server;
let serverExit;
let browser;

async function actor() {
  const email = `finance-${randomUUID()}@example.test`;
  const password = `${randomUUID()}aA!`;
  const creation = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(creation.error);
  const session = await createClient(supabase, publicKey, options).auth.signInWithPassword({ email, password });
  assert.ifError(session.error);
  let cookies = [];
  const client = createServerClient(supabase, publicKey, { cookies: {
    getAll: () => cookies, setAll: (items) => { cookies = items; },
  } });
  assert.ifError((await client.auth.setSession(session.data.session)).error);
  return { id: creation.data.user.id, cookies, header: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") };
}

function request(path, viewer, input) {
  const auth = viewer ? { Cookie: viewer.header } : {};
  return fetch(app + path, input === undefined ? { headers: auth } : {
    method: "POST",
    headers: { ...auth, Origin: app, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify(input),
  });
}

async function data(response, expected = 200) {
  const envelope = await response.json();
  assert.equal(response.status, expected, envelope.error?.code ?? "finance ack");
  return envelope.data;
}

try {
  const [ownerActor, daily] = await Promise.all([actor(), actor()]);
  execFileSync("docker", ["exec", "-i", `supabase_db_${project}`, "psql", "-X", "-q", "-U", "supabase_admin", "-d", "postgres",
    "-v", "ON_ERROR_STOP=1"], { input: `
    begin;
    insert into app_private.owner_accounts(id,owner_user_id) values ('${owner}','${ownerActor.id}');
    insert into app_private.properties(id,owner_account_id,name,area) values
      ('${homeA}','${owner}','Finance A','Bakı'), ('${homeB}','${owner}','Finance B','Bakı');
    insert into app_private.subscriptions(owner_account_id,property_id,state,current_end) values
      ('${owner}','${homeA}','active',now()+interval '7 days'), ('${owner}','${homeB}','active',now()+interval '7 days');
    insert into app_private.property_memberships(owner_account_id,property_id,user_id,permission,granted_by) values
      ('${owner}','${homeA}','${daily.id}','daily','${ownerActor.id}'),
      ('${owner}','${homeB}','${daily.id}','daily','${ownerActor.id}');
    commit;
  `, encoding: "utf8" });

  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "4186"], {
    env: { ...process.env, APP_BASE_URL: app, CI: "true", EVE_LOCAL_TEST_ALLOW_HTTP: "1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  serverExit = once(server, "exit");
  server.stderr.resume();
  for (let i = 0; i < 100; i++) {
    if (await fetch(app).then((response) => response.ok, () => false)) break;
    if (i === 99) throw new Error("finance fixture server did not start");
    await delay(100);
  }

  assert.equal((await request(report(homeA))).status, 401);
  assert.equal((await request(report(homeA), daily)).status, 404);
  assert.equal((await request(report(randomUUID()), ownerActor)).status, 404);
  const before = await data(await request(report(homeA), ownerActor));
  assert.equal(before.net_result_minor, 0);
  const proposal = await data(await request("/api/v1/expenses", daily, {
    category: "repair", amount_minor: 1001, occurred_on: "2026-12-01",
    allocations: [{ property_id: homeA, amount_minor: 501 }, { property_id: homeB, amount_minor: 500 }],
    note: "private-report-fixture",
  }), 201);
  assert.equal(proposal.approval, "proposed");
  assert.deepEqual(await data(await request(report(homeA), ownerActor)), before);
  const expense = `/api/v1/expenses/${proposal.id}`;
  assert.equal((await request(`${expense}/approve`, daily, { expected_version: proposal.version })).status, 403);
  const approved = await data(await request(`${expense}/approve`, ownerActor, { expected_version: proposal.version }));
  assert.equal(approved.approval, "approved");
  const shareA = await data(await request(report(homeA), ownerActor));
  const shareB = await data(await request(report(homeB), ownerActor));
  assert.deepEqual([shareA.approved_expenses_minor, shareB.approved_expenses_minor], [501, 500]);
  assert.deepEqual([shareA.net_result_minor, shareB.net_result_minor], [-501, -500]);
  assert.doesNotMatch(JSON.stringify(shareA), /private-report-fixture|owner_account_id|allocations/);

  await data(await request(`${expense}/payments`, ownerActor, {
    expected_version: approved.version, amount_minor: 333, occurred_on: "2026-12-02",
  }), 201);
  const paidA = await data(await request(report(homeA), ownerActor));
  const paidB = await data(await request(report(homeB), ownerActor));
  assert.deepEqual([paidA.expense_paid_minor, paidB.expense_paid_minor], [166, 167]);
  assert.equal(paidA.net_result_minor, shareA.net_result_minor);

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  await context.addCookies(ownerActor.cookies.map(({ name, value }) => ({
    name, value, url: app, httpOnly: true, sameSite: "Lax",
  })));
  const page = await context.newPage();
  await page.goto(`${app}/properties/${homeA}/finance`);
  await page.getByLabel("Başlanğıc tarixi").fill("2026-12-01");
  await page.getByLabel("Bitmə tarixi").fill("2027-01-01");
  await page.getByRole("button", { name: "Hesabatı göstər" }).click();
  await page.getByText("−5,01 ₼", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log("PASS AT14 finance report: proposals excluded, 501/500 approved, 166/167 paid and scoped 360 px panel");
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) server.kill("SIGTERM");
  if (serverExit) await serverExit;
}
