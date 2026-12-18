# Testing

## Commands

Run commands from the repository root with Node 24:

| Command                       | Scope                                                              |
| ----------------------------- | ------------------------------------------------------------------ |
| `pnpm lint`                   | Biome format and lint check                                        |
| `pnpm format`                 | Write Biome formatting                                             |
| `pnpm typecheck`              | Build shared contracts, then typecheck all packages                |
| `pnpm test`                   | Vitest unit and integration tests in all packages                  |
| `pnpm eval`                   | Validate eval cases and run the deterministic eval baseline        |
| `pnpm build`                  | Build shared, web, and API                                         |
| `pnpm e2e`                    | Build shared, web, and API, then run Playwright WebKit smoke tests |
| `pnpm check`                  | Lint, typecheck, test, and build                                   |
| `pnpm verify`                 | Install frozen lockfile, run `pnpm check`, then run `pnpm e2e`     |
| `pnpm db:generate`            | Generate a Drizzle SQL migration from the API schema               |
| `node apps/api/dist/index.js` | Run built server on port 3000                                      |

`pnpm e2e` builds shared contracts, the web app, and the API, then starts the built API server on an available port derived from the process ID (or `REFRISSON_E2E_PORT`) on `127.0.0.1`. The server uses a unique temporary `DATA_DIR` and serves the built web app directly, so browser tests exercise the same static path and Content Security Policy headers as production. Playwright does not reuse an existing server. Global teardown removes the temporary data directory. The run needs installed Playwright WebKit browsers. The signed-in chat UI tests mock API responses with Playwright route handlers because browser passkey automation is not available in WebKit. API integration tests cover the real conversation routes.

## Test levels

| Level         | Current and planned coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit          | Shared contracts and demo stream builder; SSE parser, PWA hint logic, chat helpers, Markdown URL and citation helpers; credential crypto; memory format and history parser and escape rules; SSRF address, URL, DNS, redirect, size, content type, and timeout checks; search config and provider normalization; page extraction and web tool limits                                                                                                                                                                                            |
| Integration   | API health, version, validation, SSE stream, static files, SPA fallback, SQLite, vault writes, auth flows, credential API, provider test, Pi session adapter, conversation API with fake provider, multi-turn history seeding and retry/edit boundaries, server-generated memory proposals with authorization and sanitized errors, model-driven web search and fetch turns with mock search provider, memory API, manager filters, edit, delete, permanent forget, restore, canonical history, audit events, audit list API, and index rebuild |
| Authorization | Shared two-account fixture and cross-account helper; required for every account-owned route in M1+                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Security      | SSRF fetcher and search client tests cover scheme, address, DNS, redirect, size, content type, timeout, and credential leak checks. Required for CSRF, XSS, path traversal, prompt injection, rate limits, and credential leaks in M1+ and M5                                                                                                                                                                                                                                                                                                   |
| Browser E2E   | Playwright WebKit: auth gate, first-run setup redirect, strict CSP with no violations and fonts loaded, onboarding entry, streamed Markdown and code copy, provenance sources, Web search toggle, collapsed tool steps and reload source cards, search failure state, memory save and source link, memory search/filter/edit/delete/forget/history/restore, edit, regenerate, stop, conversation history actions, settings credentials/passkeys/sessions/invites/audit log, sign-out cache clear, offline shell                                 |
| Evals         | Required for prompt, memory, tool, or skill changes in M1+                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Device        | Real-device install, safe areas, passkey, streaming, offline, and push checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Rules

- Use temporary SQLite files and temporary vaults in tests. Never use real data.
- Keep tests deterministic. Do not call live providers in the default test suite.
- Use the fake provider for stream, error, retry, and stop tests.
- Run the changed code tests and caller tests for each behavior change.
- Run each named edge case.
- Report the exact commands and results.

## Current tests

- `apps/api/src/db/db.test.ts` — SQLite pragmas, migration idempotency, foreign keys, nullable space ownership, provider-key uniqueness, and private database permissions.
- `apps/api/src/app.test.ts` — health, configurable app name, oversized body rejection, demo gating, version, invalid input, SSE output, API 404, static assets, SPA fallback, and `no-store`.
- `apps/api/src/setup.test.ts` — first-run setup status, setup invite rate limit, concurrent single-account registration, first-account passkey registration, setup closure, stale invite rejection, account invite isolation, token omission, and invite URL registration.
- `apps/api/src/vault.test.ts` — account vault layout, private directory permissions, account ID validation, atomic writes, traversal, and symlink rejection.
- `apps/api/src/auth.test.ts` — auth config and app name, invite signature/expiry/single use, passkey onboarding and sign-in, signed-in passkey addition, session audit events, revoke/sign-out, recovery-code hashing, generation audit, reuse, lockout, origin checks, and rate limits.
- `apps/api/src/authorization.test.ts` — two-account fixture, session and vault isolation, cross-account `403` check, and helper failure when a route lacks an ownership check.
- `apps/api/src/credential-crypto.test.ts` — AES-256-GCM round trip, fresh nonces, tamper and AAD checks, and key validation.
- `apps/api/src/credentials.test.ts` — config validation, credential add/list/replace/delete, last-used timestamp updates, explicit provider base URL requirement, provider test path with a local mock server, cross-account isolation, origin/session checks, and plaintext leak checks for DB, audit rows, and logs.
- `apps/api/src/provider-call.test.ts` — fake OpenAI-compatible provider tests for streaming text, Refrisson assistant system prompt, seeded conversation history ordering, zero tools when search is off, tool events, abort, provider errors, missing credentials, full vault-context exclusion, vault isolation, tool allowlist, and two-account credentials.
- `apps/api/src/conversations.test.ts` — conversation CRUD, incognito rejection, list search/pagination, SSE send, message persistence, multi-turn context, retry/edit boundaries, memory proposals, web tools, citation persistence/replay, search failures, idempotency, busy conversation, provider errors, startup recovery, and cross-account isolation.
- `apps/api/src/page-extract.test.ts` — HTML boilerplate stripping, entity decoding, plain/Markdown normalization, unclosed script removal, and excerpt cap.
- `apps/api/src/web-tools.test.ts` — SearXNG credential-free search, numbered citation reuse, allowed HTTPS fetch, arbitrary/HTTP URL rejection, bounded excerpts, quote updates, search/fetch error mapping, abort, call limits, Brave credential handling, prompt-injection text, and tool allowlist.
- `apps/api/src/memory.test.ts` — memory format, blank-line retention, history escaping and validation, canonical save and index update, concurrent write serialization, duplicate save, list search and status filters, edit/delete/restore history and audit rows, permanent forget with history scrub and idempotence, stale source redaction, cross-account authorization, index rebuild, active-only and forgotten recall exclusion, and incognito rejection.
- `apps/api/src/audit.test.ts` — audit event listing, newest-first order, limit validation, metadata parsing, account isolation, session requirement, and absence of memory text and secrets.
- `apps/api/src/safe-fetch.test.ts` — SSRF URL, IPv4, IPv6, DNS, pinned lookup, redirect, status, content type, size limit, timeout, abort, and transport error cases with a fake transport.
- `apps/api/src/search.test.ts` — search config validation, Brave and SearXNG requests, normalization, result limits, empty results, provider errors, invalid responses, oversized responses, timeout, abort, and redirect rejection with local mock servers.
- `apps/api/src/test/fake-provider.ts` — local OpenAI-compatible mock provider for streaming and failure tests.
- `apps/api/src/test/support.ts` — shared auth test harness, virtual passkey authenticator, account fixture, credential test config, authenticated request helper, and `expectCrossAccountForbidden`.

- `packages/shared/src/index.test.ts` — fixture parsing, search default, demo event stream shapes, tool stream events, credential contracts, conversation/message contracts, auth recovery responses, memory contracts, forget and audit contracts, web search result contracts, and API error contracts.
- `apps/web/src/lib/lib.test.ts` — SSE chunk parser, install hint rules (including iPadOS), chat helpers, fallback memory proposal extraction, Markdown citation expansion, and safe URL filtering.
- `apps/web/e2e/mockApi.ts` — stateful Playwright route mock for auth, setup, invite, credential, passkey, session, conversation, memory manager, and audit log APIs, with status filters, edit, delete, forget, restore, history snapshots, audit events, search flags, tool events, citation events, persisted message citations, and search failure responses.
- `apps/web/e2e/smoke.spec.ts` — auth gate, first-run setup redirect and handoff, strict CSP and font check on the built server, onboarding entry, streamed Markdown and code copy, phone-width server-generated concise memory proposal differing from the assistant reply, visible Save action, and source link, memory search/filter/edit/history/restore/delete/forget, provenance shelf with one active source, Web search toggle, collapsed tool steps, source cards after reload, search failure state and retry, edit, regenerate, stop, conversation history actions, settings credential/passkey/session/invite/audit log management, settings sign-out, and offline shell after service worker ready.

## Browser testing note

CI runs Playwright WebKit on Ubuntu with installed system dependencies. On another host without those dependencies, use a Playwright container image that matches the installed Playwright version.
