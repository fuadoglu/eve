import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { handleCreateTaskLink, handleReadScopedTask, handleRevokeTaskLink,
  handleTransitionScopedTask, TaskLinkApiError } from "../../../src/modules/operations/task-link-http.ts";
import { createScopedLinkSession } from "../../../src/modules/media/scoped-link-session.ts";

process.env.APP_BASE_URL = "https://eve.example";
const secret = "synthetic-scoped-task-signing-key";
process.env.SUPABASE_SECRET_KEY = secret;

const token = "a".repeat(43);
const tokenHash = createHash("sha256").update(token).digest("hex");
const taskId = "f3000000-0000-4000-8000-000000000021";
const linkId = "f4000000-0000-4000-8000-000000000021";
const scoped = { task_id: taskId, property_label: "Ev", title: "Tapşırıq", due_at: "2026-11-19T12:00:00Z",
  state: "open", version: 1 };
const url = `https://eve.example/api/v1/s/${token}/task`;
const expiresAt = Math.floor(Date.now() / 1000) + 300;
const cookie = `eve_scope=${createScopedLinkSession(tokenHash, expiresAt, secret)}`;

test("GET/prefetch is read only and requires the exact scoped cookie", async () => {
  let reads = 0;
  const read = async () => { reads++; return scoped; };
  const noCookie = await handleReadScopedTask(new Request(url), token, read);
  assert.equal(noCookie.status, 404);
  assert.equal(reads, 0);
  const otherScope = `eve_scope=${createScopedLinkSession("b".repeat(64), expiresAt, secret)}`;
  for (const deniedCookie of [`eve_scope=${tokenHash}`, otherScope]) {
    const denied = await handleReadScopedTask(new Request(url, { headers: { cookie: deniedCookie } }), token, read);
    assert.equal(denied.status, 404);
  }
  assert.equal(reads, 0);
  const good = await handleReadScopedTask(new Request(url, { headers: { cookie } }), token, read);
  assert.equal(good.status, 200);
  assert.equal(reads, 1);
  assert.equal((await good.json()).data.state, "open");
  assert.equal(good.headers.get("cache-control"), "private, no-store");
  assert.equal(good.headers.get("referrer-policy"), "no-referrer");
});

test("POST needs explicit same-origin action; revoke and expiry fail closed", async () => {
  let writes = 0;
  const transition = async () => { writes++; return { ...scoped, state: "accepted", version: 2 }; };
  const body = JSON.stringify({ expected_version: 1, claimed_name: "Usta" });
  const baseHeaders = { cookie, Host: "eve.example", "Content-Type": "application/json", "Idempotency-Key": "task-accept-key-00001" };
  const prefetch = await handleTransitionScopedTask(new Request(url, { method: "POST", headers: baseHeaders, body }), token, "accept", transition);
  assert.equal(prefetch.status, 403);
  assert.equal(writes, 0);
  const forged = await handleTransitionScopedTask(new Request(url, { method: "POST",
    headers: { ...baseHeaders, Origin: "https://eve.example", cookie: `eve_scope=${tokenHash}` }, body }), token,
    "accept", transition);
  assert.equal(forged.status, 404);
  assert.equal(writes, 0);
  const accepted = await handleTransitionScopedTask(new Request(url.replace("eve.example", "localhost"), { method: "POST",
    headers: { ...baseHeaders, Origin: "https://eve.example" }, body }), token, "accept", transition);
  assert.equal(accepted.status, 200);
  assert.equal(writes, 1);
  assert.equal((await accepted.json()).data.state, "accepted");
  const revoked = await handleReadScopedTask(new Request(url, { headers: { cookie } }), token,
    async () => { throw new TaskLinkApiError("LINK_EXPIRED"); });
  assert.equal(revoked.status, 410);
  assert.equal(revoked.headers.get("cache-control"), "private, no-store");
});

test("scoped report carries a bounded proposed expense only on explicit POST", async () => {
  const reportUrl = `https://eve.example/api/v1/s/${token}/report-done`;
  const headers = { cookie, Origin: "https://eve.example", Host: "eve.example", "Content-Type": "application/json",
    "Idempotency-Key": "task-expense-key-0001" };
  const proposal = { amount_minor: 1250, category: "cleaning", note: "Material" };
  let received: unknown;
  const transition = async (_hash: string, input: unknown) => { received = input; return { ...scoped, state: "reported_done", version: 2 }; };
  const response = await handleTransitionScopedTask(new Request(reportUrl, { method: "POST", headers,
    body: JSON.stringify({ expected_version: 1, claimed_name: "Usta", expense_proposal: proposal }) }), token, "report_done", transition);
  assert.equal(response.status, 200);
  assert.deepEqual((received as { expense_proposal: unknown }).expense_proposal, proposal);
  const invalid = await handleTransitionScopedTask(new Request(reportUrl, { method: "POST", headers,
    body: JSON.stringify({ expected_version: 1, claimed_name: "Usta", expense_proposal: { ...proposal, amount_minor: 0 } }) }), token,
    "report_done", async () => { throw new Error("should not call provider"); });
  assert.equal(invalid.status, 422);
  const foreignProperty = await handleTransitionScopedTask(new Request(reportUrl, { method: "POST", headers,
    body: JSON.stringify({ expected_version: 1, claimed_name: "Usta", expense_proposal: { ...proposal, property_id: taskId } }) }), token,
    "report_done", async () => { throw new Error("should not call provider"); });
  assert.equal(foreignProperty.status, 422);
  const acceptUrl = `https://eve.example/api/v1/s/${token}/accept`;
  const onAccept = await handleTransitionScopedTask(new Request(acceptUrl, { method: "POST", headers,
    body: JSON.stringify({ expected_version: 1, claimed_name: "Usta", expense_proposal: proposal }) }), token,
    "accept", async () => { throw new Error("should not call provider"); });
  assert.equal(onAccept.status, 422);
});

test("task share returns only acknowledged link and no sent claim", async () => {
  const request = new Request(`https://eve.example/api/v1/tasks/${taskId}/share-link`, { method: "POST",
    headers: { Origin: "https://eve.example", Host: "eve.example", "Content-Type": "application/json", "Idempotency-Key": "task-share-key-00001" },
    body: "{}" });
  const created = await handleCreateTaskLink(request, taskId,
    async () => ({ link_id: linkId, token, expires_at: "2026-11-20T12:00:00Z", replayed: false }));
  assert.equal(created.status, 201);
  const data = (await created.json()).data;
  assert.equal(data.delivery_state, "not_tracked");
  assert.equal(data.url, `https://eve.example/s/${token}`);
  assert.ok(!JSON.stringify(data).includes("göndərildi"));
});

test("share-link refuses a forged request host and never builds an attacker URL", async () => {
  let writes = 0;
  const request = new Request(`https://attacker.example/api/v1/tasks/${taskId}/share-link`, { method: "POST",
    headers: { Origin: "https://eve.example", Host: "attacker.example", "Content-Type": "application/json", "Idempotency-Key": "task-share-key-00002" },
    body: "{}" });
  const response = await handleCreateTaskLink(request, taskId, async () => { writes++; return null; });
  assert.equal(response.status, 403);
  assert.equal(writes, 0);
});

test("owner revoke is idempotent at HTTP boundary and rejects foreign origin", async () => {
  let calls = 0;
  const revoke = async () => { calls++; return { accepted: true }; };
  const path = `https://eve.example/api/v1/access-links/${linkId}`;
  const headers = { Host: "eve.example", "Content-Type": "application/json", "Idempotency-Key": "task-revoke-key-0001" };
  const foreign = await handleRevokeTaskLink(new Request(path, { method: "DELETE", headers: { ...headers, Origin: "https://other.example" }, body: "{}" }), linkId, revoke);
  assert.equal(foreign.status, 403);
  assert.equal(calls, 0);
  const own = await handleRevokeTaskLink(new Request(path, { method: "DELETE", headers: { ...headers, Origin: "https://eve.example" }, body: "{}" }), linkId, revoke);
  assert.equal(own.status, 200);
  assert.equal(calls, 1);
});
