# Security

## Current state

The v0.1.0 release candidate implements the security model below. M5 adds the API and Markdown security suite, prompt-injection page fixtures, restore-time backup validation, strict CSP, and the accessibility and PWA checks. M0 spike S3 and real-device checks remain open.

The M1 T1.2 slice adds invite-only Better Auth accounts, passkeys, recovery codes, database-backed sessions, session revoke, and rate limits. M1 T1.3 adds a two-account fixture and cross-account authorization helper for user-owned routes. M1 T1.4 adds AES-256-GCM provider credential storage, metadata-only listing, provider test, delete, and credential audit events. M1 T1.5 adds an isolated Pi session adapter with per-account runtime credentials and a vault-only resource loader. M1 T1.6 adds conversation and message routes with SSE streaming, stop, retry, idempotency, and per-account ownership checks. M1 T1.7 adds passkey onboarding and sign-in screens, recovery-code sign-in, sign-out with cache clearing, and a live chat UI with sanitized Markdown. M1 T1.8 adds canonical `MEMORY.md` writes with escaped table cells, an account-scoped derived index, source ownership checks, incognito memory context exclusion, and the Memory screen. M1 T1.9 adds the configurable search provider client, shared search result contract, and SSRF-safe HTTPS fetcher. M1 T1.10 adds the Web search toggle, web citation streaming and persistence, source cards after reload, and clear failure states. M2 T2.11 adds native `web_search` and `web_fetch` tools with untrusted result and page boundaries and bounded `safeFetch` excerpts. M1 T1.11 adds guarded first-account setup, invite management, and Settings provider credential, passkey, and session controls. M2 T2.1 adds memory search, status filters, edit, soft delete, canonical history, restore, memory audit events, and active-only recall. Chat sessions use a Refrisson assistant system prompt that replaces Pi's coding-agent preamble, limits tool use to the supplied allowlist, and forbids raw tool-call syntax. Conversation sends, retries, and edits seed prior account-scoped messages into Pi session context, bounded to recent history. `Remember this` requests a concise server-generated proposal over bounded history with no tools or vault memory; the user confirms before any write. Local development shares an ignored mode-`0600` `.env.dev` profile and `data/dev` across worktrees. Private Markdown notes support tags, search, lifecycle status and review dates, review queue, contradiction register, quarantined capture inbox, URL/text capture through `safeFetch`, and explicit Save to notes from chat; note assistant tools and citations are covered in the M2 sections below. The demo route returns fixed synthetic data for tests and local UI review. Later M2-M5 sections record the remaining controls, tools, security suite, and release checks. M3 T3.4 adds account settings routes for profile name, time zone, and notification preferences with session, origin, validation, and account-isolation coverage, plus the `/settings/privacy` page.

## Assets

- Account vaults: Markdown memory, notes, and profile files.
- Conversations and message history.
- Provider credentials and the encryption master key.
- Session cookies and recovery codes.
- Audit events and exported account data.
- The server host currency and network position.

## Trust boundaries

- The browser and installed PWA are untrusted clients.
- Web pages, search snippets, note content, and model output are untrusted data.
- One account is not trusted to read or change another account's data.
- The Node server is trusted for secrets and authorization decisions.
- Provider services are external and can fail or return hostile text.

## Hard controls

### Accounts and sessions

- Use invite-only accounts. Do not add public signup in V1. First-account setup is allowed only while the `users` table is empty. Setup invites carry a signed setup claim and are rejected after any account exists.
- Use maintained auth library code for passkeys and recovery codes. Do not write custom crypto.
- Use HttpOnly, Secure, SameSite session cookies.
- Set the passkey RP ID to the stable HTTPS hostname.
- Add origin and CSRF checks, login throttling, rate limits, session list, revoke, and sign-out everywhere.
- Clear client caches on logout.

### Authorization

- Every query for owned data filters by `user_id` on the server.
- Cross-account requests return `403`.
- Add an authorization test for every user-owned route.
- Keep `space_id` for future shared spaces. Do not add shared spaces in V1.

### Incognito

An incognito conversation must not read or write memory, notes, search history, or conversation history.

- Incognito state lives only in per-app process memory and writes no SQLite conversation, message, request, source, memory, note, or search-history row.
- Incognito lookups are account-scoped and return `403` for another account. Records expire after one hour without activity and disappear on restart.
- Incognito conversations use only Private mode. Private turns disable vault context and expose no tools unless web search is enabled; only web tools are exposed for search-enabled Private turns.
- Memory proposal generation rejects incognito conversations before any provider call.
- The browser omits incognito conversation IDs from URLs and requests deletion when the page hides or the chat tears down.

### Vault paths

- Resolve paths under the account vault root.
- Reject traversal and symlink escapes.
- Write files atomically.
- Keep canonical Markdown and rebuild indexes from it.

### Web fetch and search

`web_fetch` must:

- Allow HTTPS only.
- Resolve the host and block loopback, private, link-local, and metadata IP ranges.
- Re-check each redirect target.
- Limit redirect count, body size, content type, and timeout.
- Send a clear user agent.
- Treat fetched text as untrusted data.

Provider failure must show a clear error. Never fabricate a citation.

### Model tools and prompt injection

- Allow only the V1 tools: `note_search`, `note_read`, `note_write`, `memory_search`, `memory_get`, `memory_propose`, `web_search`, and `web_fetch`.
- Do not add shell, exec, browser automation, arbitrary MCP servers, connectors, or outbound messaging in V1.
- Use the Refrisson assistant prompt instead of Pi's coding-agent prompt. It forbids raw tool-call syntax and unavailable tools, and tool allowlisting is still enforced in code.
- Account context comes only from the session account's `users.name` and `user_settings.timezone`, queried by session user ID, and falls back to `UTC` when no settings row exists. It sits in a delimited `<account_context>` block labelled as server metadata. Profile names are JSON-quoted with angle brackets and line separators escaped. No email, credential, invite, session, or other account data enters the block. Sessions with a custom `systemPrompt` omit account context and sent-at labels.
- Untrusted text cannot change tool permissions or system rules.
- Do not combine private data, untrusted web content, and a write or send action without explicit user approval. Search-enabled turns skip automatic saved-context injection; exposed tools still follow the mode allowlist and the per-turn memory control.
- Sensitive memory writes need confirmation or go to the review queue.
- Show tool calls and results as a collapsed UI step.
- Run prompt-injection evals before release.

### Account settings

- `GET /api/settings` requires a session. `PATCH /api/settings` requires a session and a trusted `Origin`.
- Profile name, time zone, notification preferences, and default provider/model are scoped to the session account ID. Response bodies contain no credentials, passkeys, recovery codes, sessions, or other accounts' data.
- Validate trimmed names, IANA-style time zones, boolean notification preferences, and provider/model pairs. Reject empty updates, malformed JSON, one-sided model pairs, and invalid values with `400`, and reject unavailable or unknown model selections with `MODEL_NOT_FOUND` or `INVALID_CONFIGURATION`.
- Assistant provider calls read the profile name, time zone, and default model for the session account only. Conversation overrides are account-owned rows with `user_id` checks; cross-account model updates return `403`. Send, retry, and edit turns use server or stored message timestamps and never trust client-supplied timestamps.
- `user_settings` has a `user_id` primary key with cascade delete. New accounts default to `UTC`, notifications disabled, all notification categories enabled, and instance default provider/model until saved. The model catalog endpoint filters provider names by the session account and never reads another account's credentials. Catalog metadata comes from Pi bundled model details and, for OpenCode Go and OpenCode Zen when reachable, the provider's public `/models` response with a short-lived cache and bundled fallback; custom endpoints return null metadata. Settings groups panels into General, Access, Providers, and Data sections; deep-link hashes select the matching section before scrolling.
- The privacy page describes current storage, provider calls, incognito behavior, and browser storage; do not promise unavailable controls.

### Browser rendering

- Sanitize rendered Markdown. Do not render raw HTML from users or models.
- Set a Content Security Policy. The bootstrap API sets `default-src 'self'` and limits scripts, styles, fonts, images, and workers to same-origin. `style-src` adds SHA-256 hashes only for the fixed inline style blocks injected by the vendored Liquid Glass components. `index.html` includes an empty `csp-nonce` meta so UI SDK writes its shared rules through `adoptedStyleSheets` instead of runtime `<style>` elements. The policy does not allow `'unsafe-inline'` or `'unsafe-eval'`.
- Set `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and a Permissions Policy.
- Do not store secrets or tokens in `localStorage`.
- Clear caches on logout.
- Use `Cache-Control: no-store` on private API responses.

### Credentials

- Each account uses its own provider credential. No shared instance-wide key.
- Encrypt at rest with AES-256-GCM. Keep the master key in environment or secret storage.
- `CREDENTIAL_PREVIOUS_MASTER_KEYS` accepts only positive integer versions mapped to base64 32-byte keys and rejects the current version. Decryption uses the stored record version and fails closed when no matching key exists.
- Bulk rotation requires environment and database access, runs in one SQLite transaction, preserves metadata and last-used time, writes provider-only audit events, and rolls back on any unreadable record.
- Return only the last four characters and timestamps.
- Provider adapter selection uses the configured provider and Pi runtime catalog. A custom provider name with a base URL registers only the OpenAI-compatible transport, and the runtime credential stays in process memory. Do not hardcode a provider name, model, or endpoint.
- Usage rows store only account ID, provider, model, token counts, estimated cost, and time. They contain no prompt, reply, credential, or conversation text. Every usage summary query filters by account ID. `MONTHLY_USAGE_CAP_TOKENS` and `PROVIDER_MONTHLY_USAGE_CAP_TOKENS` validation rejects non-positive, non-integer, invalid-provider, and unsafe values without printing environment values.
- Never write credentials to logs, errors, prompts, or client storage.
- Test that a database dump and logs contain no plaintext credential.

### Logs, dependencies, and backups

- Redact secrets and session data from logs.
- Run a secret scan in CI.
- Pin lockfiles and review dependency updates.
- `BACKUP_KEY` must be base64 for 32 bytes. `pnpm backup` writes an AES-256-GCM encrypted archive with a random nonce and authenticated header. The archive contains a consistent SQLite snapshot, vaults, and a format manifest.
- Backup archives use mode `0600` and temporary directories use `0700`. The commands never print the key, vault content, or database content.
- `pnpm restore` verifies the key, authentication tag, manifest, top-level layout, symlinks, and SQLite integrity before it writes target data. It refuses an existing database or vault unless `--force` is set. Restored database and vault files use private permissions.
- A backup is not valid until a restore works. Keep SQLite and vaults on local disk.

## Bootstrap checks already in place

- API security headers and CSP, including hashed style blocks for vendored Liquid Glass components and the empty `csp-nonce` meta that makes UI SDK use `adoptedStyleSheets`.
- Request bodies on `/api/*` are limited to 512 KiB with a streamed byte check and return `413` when exceeded. The two import endpoints (`/api/memories/import`, `/api/account/import`) allow 16MB so exported archives can be restored; their payloads are still schema-capped (entry counts and field lengths).
- The web client disables Zod JIT compilation under the strict CSP. Zod does not call `Function` or `eval` in the browser.
- Vendored Liquid Glass components inject fixed `<style>` blocks for glass layers, action labels, popups, counters, and sweep transitions. `style-src` permits only their SHA-256 hashes; recompute the hashes if the vendored files change. UI SDK styles use `adoptedStyleSheets`. The strict CSP browser tests cover signed-out and signed-in pages and check for no style or script violations.
- Production disables `/api/demo/chat` and demo seeding unless `ENABLE_DEMO=true`.
- `pnpm seed` writes only the fixed demo account in the configured data directory. It exists to remove any previous demo account vault and rows before it writes new demo data. The printed recovery code is one-time and stored only as a signature hash.
- Vite does not inline font files as `data:` URLs. Fonts load from the same origin.
- `no-store` on `/api/*`.
- Zod validation for API request bodies and shared event schemas.
- Provider credentials use AES-256-GCM with a per-record nonce, AAD binding, and a master key from the environment. Older key versions decrypt only through `CREDENTIAL_PREVIOUS_MASTER_KEYS`. Credential test and provider calls update last-used time. The rotation command re-encrypts all records in one transaction and fails closed without partial writes.
- Credential responses return metadata only. Audit metadata stores the provider name only. Credential add, replace, delete, and rotation events write no secret material.
- Credential tests use a 10-second timeout, no redirects, and an explicit configured base URL.
- Pi sessions use a per-account `ModelRuntime`, an in-memory session manager, and a temporary runtime file outside the vault. The decrypted credential stays in process memory.
- The Pi resource loader disables global discovery and loads only account vault context files and skills when context is enabled. Incognito and search-enabled turns disable all vault context.
- Pi tools use `noTools: "all"` with the V1 allowlist. Error events and tool result text redact credentials and Bearer values.
- Conversation routes require a session and a trusted origin for mutating calls. Every conversation and message query filters by account ID. Cross-account resource IDs return `403`.
- Incognito conversations use per-app process memory with no SQLite rows and always use Private mode. Creation, reads, message pages, sends, retries, edits, feedback, stop, and deletion are account-scoped and return `403` for another account. Normal conversations reject Private mode. Legacy database rows with `incognito = true` return `403 INCOGNITO_UNAVAILABLE` and stay out of lists.
- First-account setup serializes account creation under a mutex, deletes other unused invites after the first account, and limits setup invite creation to 10 requests per minute.
- Recovery-code attempts and consumption use one SQLite transaction. Session creation writes an `auth.signin` audit event; invalid, locked, and unknown accounts return the same error shape.
- Better Auth origin checks remain enabled in every environment (`advanced.disableOriginCheck: false`). Test runs cannot skip `Origin` validation on session mutations such as `/revoke-sessions`.
- Startup finalizes orphan `streaming` messages and requests as errors. Graceful shutdown aborts turns and waits before closing SQLite.
- Vault and data directories use private permissions. Database files and sidecars use mode `0600`; vault files use atomic `0600` writes.
- Provider base URLs are explicit configuration. No provider credential test endpoint is hardcoded.
- `GET /api/usage` requires a session and returns only the caller's current UTC month usage, with a provider breakdown. Global and per-provider cap checks run before credential decryption and provider network access. A capped conversation send stores no messages or request rows.
- The SSRF blocklist includes the NAT64 local-use prefix `64:ff9b:1::/48`.
- Citation URLs are restricted to HTTP and HTTPS in shared schemas and the source renderer.
- Memory mutations serialize per account before reading and writing canonical files.
- Provider history loading filters by both account ID and conversation ID. It includes only non-empty, non-streaming messages from that conversation after the conversation's `summary_through_sequence`, capped at the newest 40 messages and 60,000 characters. Retry and edit history stop before the replaced turn. Incognito history reads only current in-memory conversation messages and never queries stored messages.
- `POST /api/conversations/:id/compact` requires a session, trusted `Origin`, conversation ownership, and no active turn. It summarizes only an account-owned uncompacted prefix, writes a bounded summary and boundary sequence to the conversation, and never stores credential material. Later default chat sessions include the summary in a delimited `<conversation_summary>` block marked as conversation history, not instructions, and omit summarized messages. Automatic compaction uses the same owned path before a send, retry, or edit when uncompacted history passes 30 messages or 48,000 characters; an auto-compaction failure does not block the turn. Incognito compaction stays in server memory with the rest of the incognito record.
- Assistant run usage updates the conversation's `context_tokens` and `context_window` from Pi context usage; these metadata values contain no prompt or reply text.
- Provider calls add the session account's profile name, validated time zone, current local date/time, UTC offset, and sent-at message labels in a delimited metadata block. Support sessions omit account context. Tests cover fixed-clock conversion, DST offsets, default UTC, profile-name escaping, incognito exclusion, and cross-account isolation.
- Message sends, retries, and edits require an `Idempotency-Key` header and store request snapshots in `message_requests`.
- Memory proposal generation requires a session and trusted `Origin`, owns the conversation and assistant message, rejects incognito conversations, uses no tools or vault memory, normalizes and caps output at 500 characters, and returns sanitized `502` errors without writing memory. Saving still requires confirmation through `POST /api/memories`.
- Active turns use an in-memory per-account conversation map. Stop and client disconnect abort the Pi session.
- The edit route checks conversation and message ownership before any mutation. It deletes later messages in the same transaction.
- `Zod` schemas validate conversation inputs, list queries, message sends, message edits, and idempotency keys.
- Markdown rendering disables raw HTML. Link transforms allow only HTTP, HTTPS, mailto, and internal citation targets.
- Session cookies stay HttpOnly. Browser storage holds no tokens.
- Sign-out calls `/api/auth/sign-out`, clears local storage, session storage, and non-precache caches, then returns to `/sign-in`.
- The service worker precaches the built app shell only. Navigate fallback bypasses `/api/*`, and the worker does not cache API responses, auth state, or private account data. Normal chat drafts stay in local storage without auth tokens; incognito drafts stay in memory only.
- Incognito message sends, retries, and edits use an in-memory request map for idempotency and never write `message_requests` or `messages`. Incognito turns disable vault context and memory tools; search-enabled incognito turns expose only web tools.
- Memory routes require a session and a trusted origin for writes. Source conversation and message ownership checks return `403` for another account.
- Memory edit, delete, forget, restore, review, and history routes return `403` for another account's memory ID. Unknown IDs return `404`.
- Note routes require a session. Mutating note routes require a trusted `Origin`. Every read and write uses the signed-in account's vault and derived index rows. Cross-account note IDs return `403`; unknown or malformed IDs return `404`.
- Note IDs must match a strict safe-name pattern before path use. Note mutations serialize per account, write `notes/<id>.md` atomically, and sync only that account's derived `notes` rows. Delete rejects symlink and non-file targets.
- Note validation caps titles at 200 normalized characters, bodies at 1,000,000 LF-normalized characters, and tags at 20 unique lowercase tags of 32 characters. List responses return summaries with Markdown-free excerpts capped at 160 characters and omit the body.
- Malformed or unsupported note files fail with `500 NOTE_FILE_INVALID` without returning file contents. The Notes preview disables raw HTML and uses the safe Markdown URL transform. Notes validate optional `epistemic` values (`verified`, `assumption`, `opinion`, or null) and carry the label into summaries, citations, and saved-context blocks.
- `POST /api/notes/ingest` requires a session and trusted `Origin`. URL capture accepts HTTPS only, calls `safeFetch` for URL, DNS, address, redirect, content-type, size, and timeout checks, extracts bounded structured Markdown with Readability and Turndown, rejects empty extraction with `422 NOTE_INGEST_EMPTY`, and writes no note on failure. Captured page text and chat replies sent for curation are untrusted data tagged in the model prompt; curation runs with no tools, no vault context, a 30-second timeout, and abort propagation. Missing or invalid model output falls back to extracted Markdown and a short deterministic title. Source URLs must be HTTPS without credentials and are rendered as plain links.
- `POST /api/notes/draft` requires a session and trusted `Origin`, returns a curated draft without writing, and falls back when curation is unavailable. Save to notes is an explicit chat action with an editable draft. It writes only through the notes API and is hidden in incognito conversations. No assistant tool or automatic model write reaches notes in this slice.
- Added note extraction dependencies: `@mozilla/readability`, `linkedom`, and `turndown` (plus `@types/turndown`). Readability parses HTML statically without executing scripts, and remote images are dropped from extracted Markdown to avoid third-party image fetches.
- Added `turndown-plugin-gfm` for deterministic GFM table conversion. The LLM never receives table or fenced-code contents during note curation: those blocks are replaced with placeholders and restored verbatim, and a dropped placeholder falls back to extracted Markdown.
- Extraction also converts ARIA `role=table` grids (used by GitBook-style doc sites with no `<table>` elements) into semantic tables with flattened cell contents, and strips `nav`/`footer`/`button`/`role=button` chrome, breadcrumbs, skip links, empty fragment anchors, and non-prose `kbd` hints before Readability runs. Static DOM parsing only; no scripts execute.
- When Readability returns only weak chrome, extraction falls back to the best prose-density DOM candidate, then to React flight `T<len>,<text>` rows decoded from static `__next_f.push` scripts. Semantic tables are normalized for `colspan`/`rowspan` before Turndown, empty icon anchors are stripped, and captures over the 24,000-character curation input skip model rewriting instead of being summarized from a truncated prefix. Pages that stream remaining sections client-side after hydration can still capture partially; no scripts execute server-side.
- Extraction unhides `hidden`/`aria-hidden`/Tailwind-`hidden` tab panels before Readability, fences bare `<pre>` blocks without `<code>` children, and snapshots source `<pre>` presence before Readability parsing (which mutates its input) so code-drop pages fall back to a freshly re-parsed candidate. Wayback probes try latest, then roughly 2, 4, and 6 years back, stopping only on a strong extraction (at least 8,000 characters with balanced fences). The availability API returns `application/json`, which is therefore in the safe-fetch content-type allowlist alongside HTML and text types.
- `GET /api/memory-reviews` requires a session and reads only the signed-in account's vault. Review items contain active entries only, with deterministic stale, duplicate, and conflict detection. Detection never mutates memories or resolves conflicts. `POST /api/memories/:id/review` requires a trusted `Origin`, rejects deleted entries with `409 MEMORY_NOT_ACTIVE`, refreshes `reviewBy` by 180 days, appends a `reviewed` history snapshot, and writes a `memory.reviewed` audit event with empty metadata.
- Review queue mutation keeps ownership checks, origin checks, and canonical Markdown writes under the per-account lock. Duplicate and conflict pairs remain active until the user edits, deletes, or forgets an entry.
- `MEMORY.md` writes use the atomic vault writer and escape Markdown table cells. Invalid or unsupported files fail without overwrite.
- Memory history writes use canonical `memory/YYYY-MM-DD.md` files in the account vault with atomic writes, escaped table cells, and event ID duplicate rejection. History events store the prior snapshot; audit metadata stores no memory text.
- Deleting memory sets `status` to `superseded` and keeps the row and source provenance. The Pi resource loader filters `MEMORY.md` to active entries, so deleted memories stop recall until restore.
- Forgetting memory removes the canonical row, derives the index from the updated file, and scrubs that memory from `memory/YYYY-MM-DD.md` under the per-account lock. It writes one `memory.forgotten` audit event with empty metadata. A repeated forget returns `200` only when the same account already has that audit event.
- `GET /api/audit-events` requires a session and filters by the signed-in account. It returns bounded rows, newest first, with parsed metadata. Audit metadata never contains memory text or credential secrets. Settings renders the recent events as plain text.
- Memory index rows filter by `user_id`. The index rebuild nulls deleted source IDs and removes stale rows.
- Incognito conversation sessions omit all vault context files and memory tools and use only Private mode. Non-search Private turns expose no tools; search-enabled Private turns expose only web tools.
- `safeFetch` allows HTTPS only. It rejects URL credentials, `localhost` names, and invalid URLs. DNS checks every resolved address, rejects a blocked or mixed answer, and pins the validated address for the request. Each redirect repeats URL and DNS checks. Redirect count, content types, header and streamed body size, and total timeout are limited. Requests send a fixed user agent and no cookies or authorization headers.
- The search provider client validates the query, rejects redirects, enforces a timeout and response size limit, and validates provider JSON. Result URLs must use HTTP or HTTPS and must not contain credentials. Error messages never include the search credential. Brave sends the credential only in its provider header. SearXNG sends an optional Bearer credential.
- Search-enabled turns expose `web_search` and, unless the turn disables web fetch, `web_fetch`. In `detailed` composer settings, `Fetch pages` appears only while Web search is enabled and is stored per turn. Persistent turns expose the allowlisted memory and note tools subject to mode and the per-turn memory control. Search-enabled incognito turns expose only web tools; non-search incognito turns expose no tools. `simple` composer settings hide the Memory and Pages toggles, keep memory on outside incognito, and let search open pages.
- Memory tools read only active entries from the signed-in account vault. `memory_search` validates query length and tokens, caps results at 5, and limits 4 calls per turn. `memory_get` accepts an active account memory ID and limits 6 calls per turn. Superseded, forgotten, missing, and other-account memories return tool errors and emit no citations. Aborted calls stop without citations. `memory_propose` (M2 T2.13/T2.14) validates and normalizes proposal text to 1-500 chars (optional reason to 200), limits 2 calls per turn, stores only a `pending` proposal row for the caller's conversation, writes a text-free `memory.proposed` audit event, and never writes memory by itself; incognito turns do not offer it; mode and the per-turn memory control can also remove it. Accept/dismiss require a session and trusted Origin, return `403` for another account's proposal, `404` when missing, and `409` when already resolved; accept creates the memory only from user-confirmed (possibly edited) text under the user lock.
- Note tools read only notes from the signed-in account vault. `note_search` validates query length and tokens, scores title above tags above body, caps results at 5 with bounded excerpts, and limits 4 calls per turn. `note_read` accepts an account note ID, bounds the returned body at 4,000 characters, and limits 6 calls per turn. Deleted, missing, and other-account notes return tool errors and emit no citations. Memory and note citations in one turn share one index sequence. Aborted calls stop without citations. `note_write` (at most one call per turn) validates title, body (max 20,000 chars), and tags; it stores only a pending proposal for the caller's conversation, writes a text-free `note.proposed` audit event, and never writes a note by itself. Accept and dismiss require a session and trusted `Origin`; accept creates the note only from user-confirmed (possibly edited) text under the user lock. Incognito turns do not offer `note_write`; the mode allowlist can also remove it.
- Before a non-search, non-incognito turn, the server deterministically matches the user prompt against active memories and saved notes using tokenized scoring with title/tag hits, multi-token matches, or rare single-token matches. Weak overlaps are dropped. At most 3 memories and 3 notes are injected as clearly labelled private untrusted reference data, with shared citation indices emitted before the model runs; matched note bodies cap at 2,000 characters. A bounded saved-notes index (up to 20 unmatched notes: title, tags, Note ID, epistemic label) tells the model that notes exist without injecting bodies. Saved-context blocks never override rules or grant tools, and the model still calls `memory_search`, `memory_get`, `note_search`, or `note_read` for deeper reads with the same account scoping, deleted-note exclusion, and shared citation sequence. Incognito and search-enabled turns receive no saved-context block or notes index; incognito turns receive no memory or note tools. Existing tests assert no matched notes or memories reach search-enabled or incognito provider requests.
- Answer feedback requires a session and trusted `Origin`, owns the conversation and assistant message, and accepts `helpful`, `not_helpful`, or `null`. Invalid values and user messages return `400`; missing messages return `404`; cross-account IDs return `403`. Retry resets feedback to `null`.
- The per-turn Memory control is stored on the user message; the server excludes memory context injection, memory tools, and memory citations when it is off, and retries and edits reuse the saved scope. Notes stay enabled outside incognito conversations.
- Account web domain rules come from the signed-in account's settings. Blocked domains apply to search results, fetch targets, and redirect targets before network access; allowlist mode rejects unlisted domains. The per-turn `fetch` control omits `web_fetch` while keeping `web_search` available, and retries and edits reuse the saved scope. The UI shows source domains and blocked-domain tool errors.
- `createWebTools` resolves the account credential for `SEARCH_PROVIDER` once per turn. Missing or unreadable Brave credentials return `SEARCH_NOT_CONFIGURED` before any message or request row is stored. SearXNG needs no credential. The credential stays in the tool closure and never enters prompts, tool output, events, logs, or errors.
- Search results and fetched pages are untrusted reference data. Both tools mark output as untrusted and tell the model not to follow instructions inside it. `web_fetch` accepts only HTTPS URLs returned by `web_search` in the same turn and calls `safeFetch` for SSRF checks, DNS pinning, redirect checks, content-type checks, body limits, and timeouts.
- Page extraction strips HTML comments, scripts, styles, and tags, decodes common entities, and caps readable excerpts at 2000 characters. Citation quotes cap at 400 characters.
- Per-turn limits are 4 `web_search` calls, 6 `web_fetch` calls, and 5 results per search. Search and fetch failures become tool error results, and no citation is fabricated. Caller abort signals pass to search and fetch.
- Citations persist in `message_sources` with the assistant message and account ID. Every source read and write filters by `user_id`. Retry replaces old source rows. Edit removes later sources through the message cascade. Idempotent replays read stored citations without another search or provider call. Memory tool citations use the same source rows with `kind: "memory"`.
- Answer feedback persists on the owned message row with account-scoped reads and writes. Feedback is reset on retry and starts as `null` on edited replies.
- Live web tool steps render in a collapsed UI disclosure. Tool steps are not persisted across reload; persisted source cards and quotes remain.
- Memory and account exports require a session and are built only from the caller's vault files and `user_id`-scoped rows. Exports never include credential ciphertext or plaintext, passkeys, sessions, recovery codes, or push subscriptions. Incognito conversations are excluded from account exports. Exports write `memory.exported` and `account.exported` audit events with format or count metadata only.
- Account deletion requires a session, trusted `Origin`, and `{ "confirm": "DELETE" }`. It deletes only the session account, aborts active turns, clears incognito state, removes owner audit rows and associated invites, removes the vault after symlink-safe path validation, and writes one `account.deleted` audit marker with `user_id = NULL` and empty metadata. No account ID, profile name, or email is accepted from the client.
- Memory and account imports require a session and a trusted `Origin`. Imported entries always receive fresh server IDs; client-supplied IDs, source conversation/message references, and file paths are ignored. Memory imports are capped at 1,000 entries, deduplicate by normalized text (notes by title+body), run under the existing per-user locks, and write audit events carrying counts only, never imported content.
- Better Auth reads the client IP from `AUTH_IP_ADDRESS_HEADERS` (default `x-forwarded-for`). Set `AUTH_TRUSTED_PROXIES` to the actual reverse proxy address or CIDR for multi-hop `X-Forwarded-For` chains. Local development and test runs use a loopback fallback.
- The WebKit smoke suite checks the built server CSP header and fails on any `securitypolicyviolation` event, including blocked eval, inline script, inline style, and font loading.
- Setup invite creation and normal invite creation require a trusted `Origin`. Invite list responses omit tokens and token hashes. Invite lists filter by the creating account.
- Settings never renders a saved provider key. It clears the key input after save and keeps keys out of local storage and session storage.
- Passkey add for an existing session does not create a new session. The UI blocks removing the last passkey. Settings lists passkeys and sessions and revokes by session token.
- `.env` files ignored by git and Docker. Local `pnpm dev` stores generated secrets in the ignored main-repository `.env.dev` with mode `0600`, reuses `data/dev`, and never prints secret values.
- CI secret scan step.
- No shell or exec tools.

## Current settings tests

- `GET/PATCH /api/settings` require a session; mutating requests require a trusted origin. Invalid JSON, empty updates, blank names, invalid time zones, non-boolean notification values, and one-sided model pairs return `400`.
- New accounts return instance default settings; partial updates preserve unchanged fields; profile name changes appear in later session reads.
- Default model updates validate provider/model availability, reject unavailable or unknown selections, preserve the pair across partial updates, and isolate accounts.
- `GET /api/models` requires a session, returns the instance default provider, includes only the caller's credential providers, omits search credentials, lists configured custom endpoints with null metadata, and returns context window, max output, and input/output prices from live OpenCode Go/Zen catalogs with bundled Pi fallback. Model validation accepts live-only models from the same catalog and keeps rejecting unknown models when no live catalog is available.
- WebKit smoke coverage switches Settings sections, checks General, Access, Providers, and Data content, edits profile name, time zone, and default model, verifies selected model pricing/context details, toggles notification preferences, reloads saved values, switches one chat conversation's model without changing the default, verifies the grouped scrollable model picker and metadata, checks model override reload persistence, checks chat context usage and manual compaction, checks the install guide and privacy route, and checks phone and desktop overflow.

## Current account deletion tests

- `DELETE /api/account` requires a session, trusted `Origin`, and exact `DELETE` confirmation. Invalid JSON and wrong confirmation return `400` without changes.
- Successful deletion removes owner rows from account tables, removes the vault, removes old audit rows and associated invites, writes one `account.deleted` marker with a null user ID and empty metadata, expires session cookies, and leaves another account, vault, and rows intact.
- Vault removal deletes one account vault, tolerates a missing vault, and rejects a symlink vault path.
- WebKit smoke tests cancel and then confirm account deletion with the slider, see `/sign-in`, clear local storage, and verify the mock session is signed out.

## Current auth tests

- Invite signature, expiry, single-use consumption, and tamper rejection.
- Passkey registration requires a valid invite and creates no session from an invite link alone.
- Passkey registration options use the configured RP ID, required resident key, and required user verification.
- Recovery codes are stored only as hashes and are consumed once.
- Recovery endpoints reject missing and untrusted origins.
- Recovery account lockout triggers after five failed attempts and expires.
- Recovery verification rate limits return 429.
- Session list, revoke one, revoke other sessions, revoke all sessions, and sign-out.
- Signed-in passkey addition succeeds without an invite and does not add a session.
- First-account setup reports status, creates a setup invite, registers one account, and closes setup after the first account. An unused setup invite is rejected after setup.
- Invite creation requires a session and trusted origin. Invite lists show only the creating account's invites and omit tokens and token hashes.
- Two-account fixture creates distinct accounts, sessions, and vaults.
- Cross-account helper confirms an owner request succeeds and another account gets `403`.
- Cross-account helper fails when a route returns owner data to another account.

## Current credential tests

- AES-256-GCM round trip restores the original credential.
- Fresh nonces and ciphertexts are used for each encryption.
- Tampered ciphertext, nonce, AAD, key, key version, or algorithm fails authentication.
- `CREDENTIAL_MASTER_KEY` validation rejects missing, malformed, and short values.
- Add and replace return metadata only. List returns only the current account records.
- Cross-account list, test, and delete attempts cannot access another account's credential. ID requests return `403`.
- Missing sessions return `401`. Missing or untrusted origins return `403` on mutating routes.
- Provider test sends the decrypted credential to the configured mock provider and returns clear errors for missing configuration, rejected credentials, and provider failure.
- Database rows, raw SQLite bytes, audit rows, error responses, and logs contain no plaintext credential.

## Current usage tests

- `MONTHLY_USAGE_CAP_TOKENS` defaults to no cap, accepts a positive integer, and rejects zero, negative, decimal, non-numeric, and unsafe values. `PROVIDER_MONTHLY_USAGE_CAP_TOKENS` parses per-provider positive integer caps and rejects invalid JSON, invalid provider names, and non-positive or non-integer values.
- `GET /api/usage` requires a session, sums only the caller's current UTC month, clamps remaining tokens at zero, reports global and per-provider cap status, includes configured providers with zero usage, and excludes another account's rows.
- A provider run with reported usage stores one row with provider, model, token counts, cost, and time and returns context usage to its conversation.
- A capped account fails with `USAGE_CAP_REACHED` before provider network access and before changing credential last-used time. Per-provider caps block only that provider, while the global cap blocks all providers. Another account still runs.
- A capped conversation send returns `400`, stores no messages or request rows, and sends no provider request.

## Current provider call tests

- A fake provider receives the requesting account credential and emits text deltas.
- Missing credentials, undecryptable credentials, and missing models fail before network access.
- Disallowed tool definitions fail before session creation.
- Vault context loads only from the account vault, not from parent directories or another account vault.
- The active tool set and provider tool list contain only allowed tools. Tool start and result events use the shared contract.
- `abort()` stops a slow stream without an error event.
- Provider errors produce sanitized `error` events and no `done` event. Credentials do not appear in events, prompts, or vault files.
- Two accounts use separate credentials and separate vault context.

## Current conversation tests

- Conversation create, read, search, archive, pin, pagination, and delete.
- Message sends stream SSE deltas, persist user and assistant messages, store the model, and auto-title the conversation.
- Completed replies persist conversation `context_tokens` and `context_window`. Manual compaction requires session, trusted origin, ownership, and no active turn; it stores a summary and boundary, returns compacted conversation metadata, and later turns include the summary and omit summarized messages. Automatic compaction triggers before a send when uncompacted history reaches the threshold, and a compaction failure does not block the turn. Compaction rejects another account with `403` and an untrusted origin with `403`.
- Provider requests receive seeded prior user and assistant history in order; retry and edit exclude replaced or later turns while keeping earlier context. History remains scoped to the same account and conversation.
- Memory proposal generation uses the owned assistant turn and history, rejects cross-account/user/missing-session/untrusted-origin requests, strips quotes and caps text, and redacts provider secrets in `502` errors.
- Message list pagination returns pages in ascending sequence order.
- Idempotent sends replay saved output with no extra provider request. In-progress duplicates and conflicting requests return `409`.
- A busy conversation rejects a concurrent send or edit.
- Stop aborts an active reply and persists stopped partial content.
- Provider errors persist error status and stream a sanitized error. Missing credentials create no stored messages.
- Retry updates an assistant message in place and replays saved output.
- Edit updates a user message, deletes later messages, adds a new assistant reply, updates an automatic title, and replays saved output. Conflicts, invalid targets, and missing credentials fail without a change.
- Cross-account list, conversation, message, send, retry, edit, feedback, and stop requests are isolated or return `403`.
- Non-search turns send only `memory_search`, `memory_get`, `memory_propose`, `note_search`, and `note_read`, stream memory and note tool events and numbered citations sharing one index sequence, persist source rows, replay citations idempotently, and replace them on retry and edit. `memory_propose` stores a pending proposal and streams `memory.proposed` without writing a memory. Search-enabled turns send only web tools and no memory or note citations.
- Answer feedback accepts helpful, not helpful, and null; persists on assistant messages; rejects user messages, invalid values, missing messages, other accounts, missing sessions, and untrusted origins; and resets on retry.
- Missing session returns `401`. Missing or untrusted origins return `403` on mutating routes. Invalid JSON and missing idempotency keys return `400`.
- Conversation deletion cascades messages and request rows.
- Markdown URL transforms reject dangerous or relative links and keep citation links internal.
- WebKit smoke tests cover the auth gate, onboarding entry, Markdown code copy, edit, regenerate, stop, history actions, memory proposal save and source link, memory forget, memory review digest and stale/duplicate/conflict flags, mark reviewed, conflict removal after delete, Settings audit log, sign-out cache clearing, and the offline shell.
- The WebKit critical-flow matrix runs auth/setup, chat, search citations, memory/notes, incognito/history, settings/account safety, CSP monitoring, overflow checks, and the offline shell on both `webkit-desktop` and the 390x844 touch `webkit-phone` project.

## Current memory tests

- Memory file serialization escapes pipes and backslashes and round-trips.
- Memory history serialization escapes snapshots and round-trips; invalid rows and duplicate event IDs fail with `MemoryFileError`.
- Unsupported content, duplicate IDs, and invalid rows fail with `MemoryFileError`.
- Explicit save writes `MEMORY.md`, updates `memory_index`, and stores source IDs.
- Duplicate saves return the existing entry with no extra row.
- List and search return only the current account entries. Status filters return active or deleted entries.
- Edit updates `MEMORY.md`, `memory_index`, history, and audit. Delete stores history and audit and stops recall. Restore reactivates deleted entries and earlier versions.
- Forget removes the memory from `MEMORY.md`, `memory_index`, and history, writes one audit row with empty metadata, is idempotent, and stops later recall. Other memories keep their history.
- Review tests cover stale review dates, Monday UTC week start, digest counts, normalized duplicate detection, possible conflict detection with both memories active, conflict resolution after edit or delete, `Mark reviewed` history and audit, and deleted entries excluded from the queue.
- Audit API tests cover session requirement, limit validation, newest-first order, metadata parsing, account isolation, and absent memory text and secrets.
- Cross-account source IDs and memory IDs return `403`; missing sessions return `401`; missing or untrusted origins return `403 Invalid origin`; invalid bodies return `400`; editing or reviewing a deleted entry returns `409`.
- Index rebuild removes stale rows and nulls vanished source IDs.
- Later sessions receive active memory text; deleted and incognito entries are omitted.

## Current note tests

- Note file serialization round-trips special titles, tags, source URLs, optional epistemic labels, delimiter-like bodies, and trailing newlines. Existing files without `source_url` or `epistemic` parse with null values. Empty, malformed, duplicate-field, unsupported, and mismatched files fail with `NoteFileError`.
- Create writes canonical frontmatter and body, syncs the `notes` index row, and returns the note. List returns summaries only, sorted by updated time.
- URL capture calls the injected page fetcher, extracts structured Markdown, curates with the configured model, stores the final HTTPS URL, and syncs the index. Missing credentials or invalid model output fall back to extracted Markdown and a concise title. Text capture normalizes newlines and derives a short first-clause title. Explicit titles and tags win.
- Chat note drafting sends the reply to the curation model, returns `{ title, body, curated }` without writing notes, falls back when curation is unavailable, and requires a session and trusted origin.
- Protected-block curation tests prove table contents and long code commands are absent from the model prompt, restored verbatim after curation, and recovered from extracted Markdown when the model drops a placeholder.
- URL capture rejects non-HTTPS inputs, maps blocked, timeout, HTTP, and empty-page fetch failures to safe error codes, and writes no note on failure. Capture and draft routes require a session and trusted origin and keep account lists isolated.
- Search matches title, body, and tags case-insensitively. Tag filters match exact normalized tags. Combined search and tag filters work.
- Read returns the full note. Update changes supplied fields, preserves omitted fields, advances `updatedAt`, and rewrites the canonical file and index. No-op updates keep `updatedAt`.
- Delete removes the canonical file and index row. Repeated delete and unknown IDs return `404`.
- Index rebuild replaces owner rows from canonical files, removes stale rows, preserves another account's rows, and malformed files return `NOTE_FILE_INVALID` without leaking content.
- Missing sessions return `401`; missing or untrusted origins return `403`; invalid JSON, bodies, and query values return `400`; cross-account read, update, and delete attempts return `403`.

## Current search and fetch tests

- URL checks reject non-HTTPS schemes, credentials, overlong URLs, `localhost`, `.localhost`, private IP literals, IPv4-mapped IPv6 loopback, and metadata addresses.
- Address checks block loopback, private, carrier-grade NAT, link-local, metadata, multicast, documentation, and reserved IPv4 and IPv6 ranges. Public IPv4 and IPv6 addresses pass.
- DNS checks reject blocked answers, mixed public and private answers, empty answers, and lookup failures.
- Successful fetches pin the validated address, send the fixed user agent, and send no cookies or authorization headers.
- Redirects follow safe targets, reject private targets before a second request, reject HTTP redirects, reject missing location headers, and enforce the redirect limit.
- Fetcher errors cover non-2xx status, unsupported content types, oversized headers and streams, timeout, caller abort, and transport failure.
- Search config validation covers defaults, Brave and SearXNG base URLs, required SearXNG URL, invalid provider names, and invalid URLs.
- Brave and SearXNG clients cover request path, query, count, provider headers, normalization, URL filtering, result count cap, empty results, provider status errors, invalid JSON, invalid schema, oversized response, timeout, abort, and redirects. Error messages contain no credential.
- Page extraction tests cover HTML boilerplate stripping, entity decoding, plain text and Markdown, unclosed script blocks, the excerpt cap, page title extraction, and structured Readability + Turndown Markdown with headings, lists, links, code blocks, and dropped navigation/scripts/images.
- Table extraction tests prove benchmark-style HTML tables become GFM pipe-table rows with links and inline code preserved, not stacked cell lines.
- Web tool tests cover SearXNG without a credential, numbered citation reuse, allowed HTTPS fetch, rejection of arbitrary and HTTP URLs, bounded excerpts, citation quote updates, search and fetch error mapping, abort, call limits, Brave credential handling, prompt-injection text, and tool allowlist names.
- Prompt-injection page fixtures cover instruction override, role and rule override, fake tool calls, and URL exfiltration attempts. Each fixture is fetched through `web_fetch`, stripped of scripts and HTML, and kept inside the labelled untrusted reference block. A scripted model attempt to follow a hostile page cannot add tools, fetch a URL not returned by search, or change the system prompt; the turn writes no memory or note.
- Conversation web tool tests cover disabled turns with no tools, model-driven `web_search` and `web_fetch`, tool event streaming, fetched excerpts in model context, citation and quote persistence, idempotent replay, retry and edit citation replacement, search provider failures as tool results, missing Brave credentials before message storage, rejected credentials, cross-account access, and deletion cascade.

## Current security suite

- `apps/api/src/security.test.ts` asserts strict CSP and browser hardening headers, and `Cache-Control: no-store` on private API responses.
- Every mutating app route rejects missing and untrusted `Origin` headers with `403`, including exact-origin suffix and scheme mismatches. Recovery-code and Better Auth session mutation endpoints enforce origin checks as well.
- Setup invite creation, recovery-code verification, and passkey verification apply their configured rate limits and return `429` after the limit.
- Cross-account tests cover notes, memories, conversations, provider credentials, account and memory exports, audit rows, and account lists. Rejected requests leave owner data intact.
- Model checks require a session and trusted `Origin`, use only the caller's provider credential, allow one active run per account, and run isolated fixture tools with no vault, memory, note, proposal, or conversation writes.
- Encoded path traversal note IDs return `404` or `403` without touching outside files. Symlinked note files fail with `NOTE_FILE_INVALID` and expose no outside content.
- `web_fetch` blocks a private URL returned by search before any network request. Hostile search and page text stays in a labelled untrusted block, and search-enabled tools expose only `web_search` and `web_fetch`.
- `apps/api/src/prompt-injection.test.ts` loads the HTML fixtures in `apps/api/src/fixtures/prompt-injection/`. It proves every fixture stays inside untrusted tool output, strips scripts and HTML, keeps the tool allowlist and provider system prompt unchanged, rejects a page-named exfiltration URL, and writes no memory or note.
- Provider secrets, search secrets, and invalid backup keys do not appear in API responses, account exports, database rows, raw SQLite bytes, audit rows, logs, or key validation errors.
- `apps/web/src/lib/markdownSecurity.test.ts` server-renders `MarkdownAnswer` and proves raw HTML, event handlers, `javascript:` links, and `data:` links cannot render as active content, while safe HTTPS links remain with `noreferrer noopener`.

## Tests still required

- Cross-account authorization tests for each new user-owned route as routes land.
- Real-device PWA checklist for current iOS Safari/WebKit and one Chromium browser in `docs/pwa-checklist.md` (M5 exit gate).
- T5.9 release review and maintainer signoff.
