import assert from "node:assert/strict";
import test from "node:test";
import { POST as requestEmailLink } from "../../../src/app/api/v1/auth/email-link/route.ts";
import { POST as confirmEmailLink } from "../../../src/app/api/v1/auth/confirm/route.ts";
import { GET as confirmationLanding } from "../../../src/app/auth/confirm/route.ts";

test("OpenAPI email-link route validates input and applies private noindex headers", async () => {
  const previous = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = "https://eve.example";
  try {
    const response = await requestEmailLink(new Request("https://eve.example/api/v1/auth/email-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "invalid" }),
    }));
    assert.equal(response.status, 422);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
  } finally {
    if (previous === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = previous;
  }
});

test("OpenAPI confirm route rejects invalid input before constructing Supabase", async () => {
  const response = await confirmEmailLink(new Request("https://eve.example/api/v1/auth/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token_hash: "short", verification_type: "email" }),
  }));
  assert.equal(response.status, 422);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
});

test("confirmation callback accepts a PKCE code for the explicit landing action", async () => {
  const response = await confirmationLanding(new Request("https://eve.example/auth/confirm?code=synthetic-pkce-code-1234567890"));
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /credential-kind" type="hidden" value="code"/);
  assert.match(html, /synthetic-pkce-code-1234567890/);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
});

test("confirmation callback rejects ambiguous or unsupported provider parameters", async () => {
  for (const url of [
    "https://eve.example/auth/confirm?code=synthetic-pkce-code-1234567890&token_hash=synthetic-token-hash-1234567890",
    "https://eve.example/auth/confirm?code=synthetic-pkce-code-1234567890&type=recovery",
    "https://eve.example/auth/confirm?code=synthetic-pkce-code-1234567890&code=ambiguous-pkce-code-1234567890",
  ]) {
    const response = await confirmationLanding(new Request(url));
    const html = await response.text();
    assert.match(html, /credential-kind" type="hidden" value=""/);
    assert.match(html, /button id="confirm-button" type="submit" disabled/);
    assert.match(html, /id="new-link" href="\/login">Yeni giriş keçidi istə/);
  }
});
