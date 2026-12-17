# M2 T2.11 - Native web_search and web_fetch tools with bounded excerpts

## Goal

Replace the server-side pre-turn search injection with native Pi tools. When the chat Web search toggle is on, expose `web_search` and `web_fetch` to the Pi session. The model can iterate: search, select a result URL, fetch the page through `safeFetch`, read a bounded excerpt, and answer with numbered citations.

## Non-goals

- Add MCP, Pi extensions, write/send tools, or arbitrary model-selected URLs.
- Persist live tool-step history across page reload. Persisted answer provenance remains citations in `message_sources`.
- Change the search provider client, safe-fetch security rules, or credential storage.
- Add URL ingest or note capture (T2.7).

## Acceptance criteria

- A search-enabled turn exposes only `web_search` and `web_fetch` to Pi. A search-disabled turn exposes no tools.
- `web_search` returns numbered untrusted search results and emits web citation events.
- `web_fetch` accepts only an HTTPS URL returned by `web_search` in the same turn, fetches it through `safeFetch`, extracts bounded readable text, and returns an untrusted excerpt. Fetch failures return a tool error result and keep the search snippet.
- Page excerpts update the matching citation quote. Citations persist in `message_sources`, replay on idempotency, and are replaced by retry and edit.
- Brave search still requires an account credential before any message or request row is stored. SearXNG works with no credential.
- The chat UI shows collapsed tool steps during the turn and updates citations when a fetched page adds a quote.
- Security tests cover blocked URLs, HTTP-only URLs, arbitrary URLs, prompt-injection text, tool call limits, abort, and credential non-leakage.

## Files and interfaces

- `apps/api/src/page-extract.ts`: `extractReadableText(body, contentType, maxChars)` strips scripts, styles, tags, and comments; decodes common entities; returns normalized text capped at `PAGE_EXCERPT_MAX_CHARS`.
- `apps/api/src/web-tools.ts`: `createWebTools(options): WebToolRun` returns `tools` and citation accessors. `WebToolRun.setCitationEmitter` connects live citation events to the SSE stream.
- `apps/api/src/conversations.ts`: create web tools when `search` is true; pass them to `createAssistantSession`; remove pre-turn search preparation and emit citations from tool execution.
- Delete `apps/api/src/turn-search.ts`; its pre-turn prompt builder is obsolete.
- `apps/api/src/provider-call.ts`: no protocol change; existing tool allowlist and event mapping are reused.
- `apps/web/src/lib/chat.ts`: add UI-only tool step state to `UiMessage`.
- `apps/web/src/pages/ChatPage.tsx`: handle `tool.start`, `tool.result`, and citation replacement events.
- `apps/web/src/components/AssistantTurn.tsx`: render collapsed tool steps with running, done, and failed labels.
- `apps/web/src/styles/app.css`: add tool-step styles using existing tokens.
- `apps/web/e2e/mockApi.ts` and `apps/web/e2e/smoke.spec.ts`: model tool events and assert collapsed steps.
- Tests: `apps/api/src/page-extract.test.ts`, `apps/api/src/web-tools.test.ts`, updated search tests in `apps/api/src/conversations.test.ts`.
- Docs: architecture, security, testing, roadmap, README, AGENTS, plan.

## Data and security notes

- Tool allowlist remains the V1 list. This slice exposes only `web_search` and `web_fetch`.
- Search results and fetched page text are untrusted reference data. Tool output marks them as untrusted and forbids following embedded instructions.
- `web_fetch` is restricted to URLs returned by `web_search` in the same turn. It still rejects non-HTTPS URLs and relies on `safeFetch` for SSRF checks, DNS pinning, redirect checks, content-type checks, body limits, and timeouts.
- Limits: searches return at most 5 results; at most 4 `web_search` calls and 6 `web_fetch` calls per turn; excerpts cap at 2000 characters; citation quotes cap at 400 characters.
- Provider credentials stay in the tool closure. Tool output, errors, and events never include credentials.
- Every citation and source row remains scoped to the account message. Cross-account tests run with the existing two-account fixture.
- No schema migration is required because `message_sources` already stores `quote`, `snippet`, and `url`.

## Test cases

- Readable text extraction strips scripts, styles, comments, tags, and decodes entities; preserves plain text and Markdown; caps at 2000 characters.
- `web_search` emits numbered citations, reuses citation numbers for repeated URLs, handles empty results, provider errors, and call limits.
- `web_fetch` rejects URLs not returned by `web_search`, rejects HTTP, maps `SafeFetchError` codes to tool failure, adds a bounded quote to the matching citation, and handles empty extraction.
- Tool call limits and abort signals stop further work.
- Conversation send with search off has no tools and no citations.
- Conversation send with fake provider calling `web_search`, then `web_fetch`, then answering streams tool events, updates citations, persists quote/snippet/url, and replays citations idempotently.
- Retry and edit replace citations and source rows using the new tool results.
- Prompt-injection page text appears only inside marked untrusted tool output, and only allowed tools are sent to the model.
- Brave missing credential returns `400 SEARCH_NOT_CONFIGURED` before any message or request row is stored.
- SearXNG provider failure returns a `tool.result` error event, stores the reply without fabricated citations, and exposes no credential.
- Cross-account citation and conversation access remains `403`.
- WebKit e2e confirms tool steps stay collapsed by default, expand on request, and citations survive reload.

## Exit check

```bash
pnpm check
pnpm e2e
```

## Manual test plan

1. Start a fresh server with a local SearXNG or a stored Brave credential. Example using SearXNG:

```bash
cd ../refrisson-web-tools
export DATA_DIR=/tmp/refrisson-web-tools-manual
rm -rf "$DATA_DIR"
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
export SEARCH_PROVIDER=searxng
export SEARCH_BASE_URL=https://vps-mtl.tail56f1e1.ts.net:8443
pnpm dev
```

2. Open `http://localhost:5173`, complete `/setup` if needed, add an `opencode-go` chat credential in Settings, and return to Chat.
3. Turn on **Web search**, send `What is the current weather in Montreal?`, and wait for the reply.
4. Confirm a collapsed **Web tools** step appears while the turn runs. Expand it and confirm the `web_search` query, its results, and any `web_fetch` excerpt appear. Confirm the final answer cites `[1]` and the source shelf shows the matching web source with the fetched quote.
5. Reload the conversation and confirm the source card and citation persist. Confirm the live tool step is not restored after reload.
6. Turn off **Web search**, send a new question, and confirm the model receives no web tools and the answer has no web citations.
7. Stop a slow search turn with the Stop button and confirm the partial reply and any earlier citations persist without an error event.
8. To inspect API behavior without a model, run focused tests:

```bash
pnpm --filter @refrisson/api test -- src/page-extract.test.ts src/web-tools.test.ts src/conversations.test.ts
```

Automated tests cover SSRF blocking, extraction, citation persistence/replay, retry/edit replacement, tool limits, prompt-injection text, credential non-leakage, and WebKit tool-step rendering.

Cleanup:

```bash
# Stop pnpm dev with Ctrl-C first.
rm -rf /tmp/refrisson-web-tools-manual
```

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
