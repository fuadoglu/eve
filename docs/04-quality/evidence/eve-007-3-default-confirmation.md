# EVE-007.3 — Supabase PKCE callback compatibility

Date: 2026-12-04 (Asia/Baku). Status: **partial implementation merged; EVE-007.3 remains in progress**. Implementation PR [#156](https://github.com/fuadoglu/eve/pull/156) squash-merged as `22556ce7b8790bd1bfea28de881a3f2a1bcb0a51`.

## Change

- `GET /auth/confirm` accepts a validated `code` callback as well as a validated `token_hash&type=email` callback. Ambiguous, malformed, unsupported-type, and oversized callback credentials render a disabled confirmation action.
- The landing page removes callback query parameters from the visible URL, serves private/no-store HTML with no-referrer policy, and waits for an explicit user submit.
- `POST /api/v1/auth/confirm` validates a strict discriminated input. The existing token-hash path continues to call `verifyOtp`; the PKCE path calls `exchangeCodeForSession` through the request-scoped Supabase SSR client, preserving its HttpOnly cookie adapter and fixed `/today` destination.
- PKCE is bound to the verifier stored when the email-link request began. A missing verifier (for example, a different browser) cannot be reconstructed; the page asks the user to reopen the link in the originating browser and request another link if needed.
- A temporary `429` keeps the one-time credential available and honors `Retry-After` before enabling a manual retry (up to 240 seconds, leaving margin within Supabase's documented five-minute PKCE code lifetime). Expired/rejected credentials expose the documented new-link action; longer cooldowns defer it until the cooldown ends.
- OpenAPI and the API contract now describe both accepted callback shapes. The contract validator follows `oneOf`/`anyOf`/`allOf` payload schemas.

## Verification

Node/pnpm checks ran with repository-pinned Node.js 24.22.2 and pnpm 12.18.0. The Python schema check ran in the isolated `scripts/requirements-docs.txt` environment; the storage check used local Python 3.14.

| Check | Result |
|---|---|
| `pnpm test:identity` | PASS, 24/24 |
| `pnpm typecheck` | PASS |
| `pnpm build` | PASS |
| `node scripts/docs-check.mjs` | PASS, 98 Markdown files and R01–R16 / AT01–AT36 / EVE-001–030 |
| `node scripts/verify-contracts.mjs` | PASS, 118 operations, 56 tables, 258 field bindings, 90 packages |
| `.venv-docs/bin/python scripts/validate-schemas.py` | PASS, 207 schemas; 14 positive and 23 negative examples |
| `python3 scripts/verify-storage-config.py` | PASS, 8 private buckets and schema/config alignment |
| `node scripts/test-prototype.mjs` | PASS, 71 assertions; VM/fake-DOM only |
| Built-app HTTP callback smoke | PASS, code and expired-error callbacks returned 200 with no-store/no-referrer, expected landing state, explicit submit, query scrub and fixed destination |
| PR-head CI [#47224822311](https://github.com/fuadoglu/eve/actions/runs/47224822311) | PASS: `docs`, PostgreSQL 17 `sql_schema`, fresh synthetic `supabase_local` |
| Merged-main CI [#47225344296](https://github.com/fuadoglu/eve/actions/runs/47225344296) | PASS: `docs`, PostgreSQL 17 `sql_schema`, fresh synthetic `supabase_local` |
| `git diff --check` | PASS |

Independent read-only reviewer rechecked the final implementation for PKCE retry behavior and scanner wording; no local blocker remained. The review did not run tests.

The machine running this check has Node 24.5.0 by default, below the repo engine floor. Checks above used the exact pinned Node binary. The Python documentation environment is local/ignored and is not part of the patch.

## Open acceptance and limits

- No live `exchangeCodeForSession` against the Eve Supabase project was run. The local Docker daemon was unavailable, and this check did not send an email or mutate a hosted project.
- Supabase's default `{{ .ConfirmationURL }}` link reaches Auth's `/verify` endpoint before Eve's callback. That GET can consume the one-time credential before a user clicks Eve's confirmation button; an email security scanner may therefore still consume the link. This change is **not scanner-safe** and does not close AT03.
- Cross-device PKCE verification remains unsupported without the originating verifier cookie. Real SMTP delivery, actual provider template configuration, scanner/prefetch, replay, rate-limit, same-device and cross-device acceptance are still required by EVE-007.3.
- Do not count EVE-007.3 Done or production auth-ready from this evidence. No staging/production deployment is claimed.
