import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const COOKIE = "eve_scope";
const SESSION = /^v1\.([1-9][0-9]{0,11})\.([a-f0-9]{64})\.([A-Za-z0-9_-]{43})$/;
const SCOPE_HASH = /^[a-f0-9]{64}$/;

export function isScopedLinkToken(value: string): boolean {
  return /^[A-Za-z0-9_-]{43,256}$/.test(value);
}

export function createScopedLinkSession(scopeHash: string, expiresAtSeconds: number, signingSecret: string): string {
  if (!SCOPE_HASH.test(scopeHash) || !Number.isSafeInteger(expiresAtSeconds)
    || expiresAtSeconds < 1 || expiresAtSeconds > 999_999_999_999 || !signingSecret) {
    throw new TypeError("invalid_scoped_link_session");
  }
  const payload = `v1.${expiresAtSeconds}.${scopeHash}`;
  return `${payload}.${sessionMac(signingSecret, payload).toString("base64url")}`;
}

export function readScopedLinkSession(request: Request, signingSecret: string, token?: string): string | null {
  if (!signingSecret || (token !== undefined && !isScopedLinkToken(token))) return null;
  const cookies = (request.headers.get("cookie") ?? "").split(";").map((part) => part.trim());
  const candidates = cookies.filter((part) => part.startsWith(`${COOKIE}=`));
  if (candidates.length !== 1) return null;
  const value = candidates[0].slice(COOKIE.length + 1);
  const match = SESSION.exec(value);
  if (!match) return null;
  const [, expiry, scopeHash, encodedMac] = match;
  if (Number(expiry) <= Math.floor(Date.now() / 1000)) return null;

  const mac = Buffer.from(encodedMac, "base64url");
  // Reject alternate encodings so one issued session has one cookie value.
  if (mac.toString("base64url") !== encodedMac
    || !timingSafeEqual(mac, sessionMac(signingSecret, `v1.${expiry}.${scopeHash}`))) return null;
  if (token !== undefined && !timingSafeEqual(
    Buffer.from(scopeHash, "hex"), createHash("sha256").update(token).digest(),
  )) return null;
  return scopeHash;
}

function sessionMac(secret: string, payload: string): Buffer {
  return createHmac("sha256", secret).update(`eve-scoped-link-session:${payload}`).digest();
}
