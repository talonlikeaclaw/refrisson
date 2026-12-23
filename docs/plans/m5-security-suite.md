# M5 T5.2 - Security test suite

## Goal

Add an explicit security test suite for the M5 hardening gate. The suite covers SSRF, CSRF, XSS, path traversal, prompt injection, cross-account authorization, key leakage, CSP/security headers, and rate limits. It uses the real API routes and shared test harness, plus a server-rendered Markdown test for the browser rendering path.

## Non-goals

- New product features or route behavior changes. If the suite finds a security defect, fix the defect in the same slice.
- Full Playwright WebKit matrix (T5.4).
- Prompt-injection page fixture set and live-model checks (T5.3).
- Deployment, backup, or eval changes.

## Acceptance criteria

- `apps/api/src/security.test.ts` exercises the real API app and covers all required security categories.
- `apps/web/src/lib/markdownSecurity.test.ts` proves raw HTML and dangerous Markdown links cannot render as active content.
- CSRF checks cover every mutating API route with both a missing `Origin` and an untrusted `Origin`.
- Cross-account checks prove another account cannot read or mutate notes, memories, conversations, or provider credentials.
- Path traversal and vault symlink attempts do not read or write files outside the owner vault.
- Web tools reject private URL fetches through `safeFetch` and label hostile page text as untrusted reference data without exposing non-web tools.
- Credential and backup errors do not print secret values.
- Existing rate limits reject excess recovery, passkey, and setup requests with `429`.
- Security headers and strict CSP are asserted at the API boundary.
- Docs, roadmap, and plan status match the new suite.

## Files and interfaces

- `apps/api/src/security.test.ts` - API security suite.
- `apps/web/src/lib/markdownSecurity.test.ts` - Markdown XSS rendering test.
- `docs/plans/m5-security-suite.md` - this plan.
- `docs/security.md` - current security suite coverage.
- `docs/testing.md` - current test inventory and command notes.
- `ROADMAP.md`, `docs/plan.md` - M5 T5.2 status.

## Data and security notes

- Tests use temporary SQLite databases and vaults only.
- The suite must not call live model or search providers. Web tool tests use deterministic clients and a blocked private URL that fails before network access.
- CSRF assertions use the same exact-origin policy as the route helpers: missing, `null`, sibling-subdomain, and path-mismatched origins must fail with `403`.
- Cross-account assertions use the two-account fixture and verify owner data remains unchanged after rejected requests.
- XSS tests render with React server rendering and assert that script tags, event-handler attributes, and `javascript:` URLs are absent from output.
- No key material appears in test failure output or expected snapshots.

## Test cases

- Security headers: CSP has no `unsafe-inline` or `unsafe-eval`, includes `frame-ancestors 'none'`, and sets `nosniff`, `DENY`, `no-referrer`, `Permissions-Policy`, and `no-store` on `/api/*`.
- CSRF matrix: every mutating app route rejects missing and untrusted `Origin`. Recovery-code endpoints reject missing and untrusted `Origin`. Built-in session mutation endpoints reject cross-origin requests.
- Rate limits: setup invite creation, recovery-code verification, and passkey verification stop with `429` after their configured limits.
- Cross-account matrix: notes, memories, conversations, credentials, exports, usage, and audit lists isolate accounts and return `403` on direct cross-account access.
- Path traversal: encoded traversal IDs return `404` or `403` without touching an outside file. A symlinked note file returns `500 NOTE_FILE_INVALID` without exposing the outside file content.
- SSRF: `safeFetch` blocks private addresses and redirects; a search result returning `https://127.0.0.1/...` makes `web_fetch` fail with a blocked-address error.
- Prompt injection: hostile search snippets and page text stay inside a clearly labelled untrusted block. Search-enabled tools expose only `web_search` and `web_fetch`; no shell or write tool is added.
- XSS: `MarkdownAnswer` drops raw `<script>` and event-handler HTML, strips `javascript:` links, and keeps safe HTTPS links.
- Key leakage: provider secrets, search secrets, and backup keys do not appear in API responses, account exports, audit rows, database rows, console output, or restore error messages.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm --filter @refrisson/api exec vitest run src/security.test.ts
pnpm --filter @refrisson/web exec vitest run src/lib/markdownSecurity.test.ts
pnpm check
```

## Manual test plan

1. Run the focused security suites from the worktree:

```bash
cd /home/talon/Code/active/refrisson-m5-security-suite
pnpm --filter @refrisson/api exec vitest run src/security.test.ts
pnpm --filter @refrisson/web exec vitest run src/lib/markdownSecurity.test.ts
```

Expected: both suites pass.

2. Build the app, start a temporary server, and check headers and CSRF rejection:

```bash
cd /home/talon/Code/active/refrisson-m5-security-suite
pnpm build
export DATA_DIR="$(mktemp -d)"
export APP_ORIGIN=http://localhost:3120
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
export PORT=3120
DATA_DIR="$DATA_DIR" node apps/api/dist/index.js >"$DATA_DIR/server.log" 2>&1 &
export SERVER_PID=$!
for i in $(seq 1 50); do
  if curl -fsS http://127.0.0.1:3120/api/health >/dev/null 2>&1; then break; fi
  sleep 0.2
done
curl -sS -D "$DATA_DIR/headers" -o /dev/null http://127.0.0.1:3120/api/health
grep -Ei \
  -e 'content-security-policy' \
  -e 'x-content-type-options' \
  -e 'x-frame-options' \
  -e 'referrer-policy' \
  -e 'permissions-policy' \
  -e 'cache-control' \
  "$DATA_DIR/headers"
curl -sS -o /dev/null -w 'evil-origin=%{http_code}\n' \
  -X POST \
  -H 'origin: https://evil.example.test' \
  -H 'content-type: application/json' \
  --data '{"email":"friend@example.test"}' \
  http://127.0.0.1:3120/api/setup/invite
curl -sS -o /dev/null -w 'missing-origin=%{http_code}\n' \
  -X POST \
  -H 'content-type: application/json' \
  --data '{"email":"friend@example.test"}' \
  http://127.0.0.1:3120/api/setup/invite
```

Expected: the header dump contains the strict CSP, `nosniff`, `DENY`, `no-referrer`, `Permissions-Policy`, and `Cache-Control: no-store`; both cross-origin setup requests print `403`.

3. Stop the server and remove the temporary data:

```bash
kill "$SERVER_PID"
wait "$SERVER_PID" 2>/dev/null || true
rm -rf "$DATA_DIR"
unset DATA_DIR APP_ORIGIN BETTER_AUTH_SECRET CREDENTIAL_MASTER_KEY PORT SERVER_PID
```

Automated tests cover the route matrix, rate limits, SSRF, prompt injection, path traversal, authorization, key leakage, headers, and Markdown XSS rendering but do not cover a live browser or live provider.

## Handoff

1. The agent runs the exit checks in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
