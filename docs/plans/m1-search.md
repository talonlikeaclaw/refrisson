# M1 T1.9 — Search provider client and SSRF-safe fetcher

## Goal

Add a configurable search provider client and an SSRF-safe HTTPS fetcher. These modules are the server primitives for `web_search` and `web_fetch`. T1.10 wires them into turns, API responses, and the chat UI.

## Non-goals

- Search toggle, citations, source cards, streaming events, or UI. T1.10 owns these.
- Assistant tools in the Pi session adapter. T1.10 and T2.4 own tool wiring.
- Search history storage or suggestions. No V1 route stores search history yet.
- PDF, image, or binary extraction. The fetcher accepts text content types only.
- Provider credential routes or provider test format changes. The client accepts an account credential as a function input.

## Acceptance criteria

- `loadSearchConfig` validates `SEARCH_PROVIDER` and `SEARCH_BASE_URL`. `brave` is the default provider. `searxng` requires `SEARCH_BASE_URL`.
- The search client validates the query, requires an API key for `brave`, sends a bounded request with a timeout and no redirects, limits the response body size, validates the provider JSON, and returns normalized results with HTTP or HTTPS URLs.
- Provider errors are typed and clear. Error text never contains the API key. Zero results return an empty list and fabricate no citation.
- The fetcher allows HTTPS only, rejects URL credentials, blocks loopback, private, link-local, metadata, multicast, documentation, and reserved IP ranges for IPv4 and IPv6, and re-checks every redirect target.
- DNS resolution checks every returned address and pins the validated address for the request. A mixed public and private DNS answer is rejected.
- The fetcher limits redirect count, body size, allowed content types, and total timeout. It sends a clear user agent.
- Shared `webSearchResultSchema` validates normalized search result items.
- `pnpm check` passes.

## Files and interfaces

- `packages/shared/src/index.ts` — `webSearchResultSchema` and `WebSearchResult`.
- `apps/api/src/config.ts` — `SearchConfig` and `loadSearchConfig`.
- `apps/api/src/search.ts` — `SearchError`, `createSearchClient`, and normalized search results.
- `apps/api/src/safe-fetch.ts` — `SafeFetchError`, `isBlockedAddress`, `safeFetch`, URL and address checks, DNS lookup, and redirect loop.
- `apps/api/src/safe-fetch.test.ts` — URL, IP, DNS, redirect, content type, size limit, timeout, and user agent tests.
- `apps/api/src/search.test.ts` — config validation and Brave and SearXNG client tests with local mock servers.
- `packages/shared/src/index.test.ts` — search result schema cases.
- `deploy/.env.example`, `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `docs/deployment.md`, `README.md`, `AGENTS.md`, and `ROADMAP.md` — match the slice.

## Data and security notes

- No schema migration. No new account-owned route in this slice.
- Search provider endpoints come from operator configuration. Query text is URL-encoded and never becomes a URL host.
- The search client accepts an account credential from the caller. T1.10 resolves it from `provider_keys` for the account.
- The safe fetcher resolves DNS, rejects the target if any resolved address is blocked, and passes a pinned lookup to `https.request`. Redirects repeat URL and DNS checks.
- The fetcher does not send cookies, authorization headers, or referrers. It allows only `text/html`, `text/plain`, `text/markdown`, and `application/xhtml+xml`.
- Response bodies and snippets are untrusted data. The client normalizes and truncates text and never returns raw HTML for rendering.

## Test cases

- URL checks reject HTTP, FTP, file URLs, credentials, overlong URLs, `localhost`, and `.localhost`.
- IP checks block loopback, private, link-local, metadata, carrier-grade NAT, multicast, documentation, reserved IPv4 ranges, IPv6 loopback, unique local, link-local, multicast, IPv4-mapped IPv6, NAT64, 6to4, and documentation ranges. Public IPv4 and IPv6 addresses pass.
- Hostname lookup rejects private addresses, mixed public and private answers, empty answers, and lookup failures.
- Successful fetch returns status, final URL, content type, and UTF-8 body. It sends the configured user agent and pins the resolved address.
- Redirects follow to a safe URL, reject a private redirect target before the second request, reject HTTP redirects, reject missing location headers, and enforce the redirect limit.
- Non-2xx responses, unsupported content types, oversized headers, oversized streams, timeouts, caller aborts, and transport errors return typed errors.
- Search config defaults to Brave, overrides the base URL, requires a base URL for SearXNG, and rejects invalid provider names and base URLs.
- Brave and SearXNG clients send the expected path, query, count, and auth header; normalize results; cap result count; drop non-HTTP URLs; and return an empty list when the provider has no results.
- Search errors cover invalid query, missing credential, rejected credential, rate limit, provider failure, timeout, abort, invalid JSON, invalid schema, and oversized response. None contain the API key.
- Shared schema accepts valid results and rejects empty titles, non-URL values, and non-HTTP schemes.

## Exit check

```bash
pnpm --filter @refrisson/shared build
pnpm --filter @refrisson/api test -- src/safe-fetch.test.ts src/search.test.ts
pnpm --filter @refrisson/shared test
pnpm check
```

## Manual test plan

1. Build the workspace:

   ```bash
   pnpm build
   ```

2. Check the SSRF guard against blocked URLs. Each command must fail with a typed error and must not open a network connection:

   ```bash
   node --input-type=module -e 'import { safeFetch } from "./apps/api/dist/safe-fetch.js"; try { await safeFetch("http://example.com/"); } catch (error) { console.log(error.code, error.message); }'
   node --input-type=module -e 'import { safeFetch } from "./apps/api/dist/safe-fetch.js"; try { await safeFetch("https://127.0.0.1/"); } catch (error) { console.log(error.code, error.message); }'
   node --input-type=module -e 'import { safeFetch } from "./apps/api/dist/safe-fetch.js"; try { await safeFetch("https://169.254.169.254/latest/meta-data/"); } catch (error) { console.log(error.code, error.message); }'
   ```

   Expected output: `INVALID_URL Only HTTPS URLs are allowed`, then `BLOCKED_ADDRESS ...` for both IP addresses.

3. Check a safe public fetch when the host has internet access:

   ```bash
   node --input-type=module -e 'import { safeFetch } from "./apps/api/dist/safe-fetch.js"; const result = await safeFetch("https://example.com/"); console.log(result.status, result.contentType, result.body.slice(0, 15));'
   ```

   Expected output includes `200 text/html <!doctype html>`.

4. Check config validation:

   ```bash
   node --input-type=module -e 'import { loadSearchConfig } from "./apps/api/dist/config.js"; console.log(loadSearchConfig({}));'
   ```

   Expected: `{"provider":"brave","baseUrl":"https://api.search.brave.com/res/v1"}`.

Automated coverage: `safe-fetch.test.ts` uses a fake transport and injected lookup, so it covers every URL, DNS, redirect, limit, and timeout case without a network. `search.test.ts` uses local mock HTTP servers for Brave and SearXNG request and response behavior.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
