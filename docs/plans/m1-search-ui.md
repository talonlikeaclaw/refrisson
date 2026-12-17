# M1 T1.10 — Search toggle, citations, source cards, and failure state

## Goal

Wire the T1.9 search client into conversation turns. Add a Web search toggle to chat. When search is enabled, search the provider before the assistant reply, pass untrusted results to the model with numbered citation instructions, stream citation events, persist web source rows with the assistant message, and return them when the conversation reloads. Show a clear failure state when search fails and never fabricate a citation.

## Non-goals

- Incognito search history rules. T2.5 owns the full incognito contract.
- Memory and note answer provenance. T2.4 owns those source kinds.
- Search history, suggestions, or saved queries. No route stores search history.
- Provider credential settings UI. T1.11 owns it now; pulled forward from T3.4. The manual flow and tests use `POST /api/providers/credentials`.
- Web search and web fetch assistant tools. T1.10 uses a server-side pre-reply search, not a Pi tool call.
- Fetching result pages and extracting full text. T2.11 owns it; T1.10 sends only search result snippets.
- Search provider behavior changes. T1.9 owns the client and SSRF fetcher.

## Acceptance criteria

- `POST /api/conversations/:id/messages`, retry, and edit accept an optional `search` boolean. It defaults to `false`.
- With `search: false`, the turn makes no search request and stores no citations.
- With `search: true`, the turn resolves the account search credential for `SEARCH_PROVIDER`, runs one search, sends numbered untrusted results to the model, and streams `citation` events before reply deltas.
- Search results produce web `Citation` objects with `id`, `index`, `kind`, `title`, `meta`, `snippet`, and `url`. The server never invents a citation when search returns no results or fails.
- Search failure returns a JSON error with a clear message and code before messages are stored. The chat shows the existing error state with Try again and Dismiss.
- Citation rows persist in `message_sources` using the assistant message and account IDs. Retry replaces old sources. Edit removes later message sources.
- Message list responses include citations. Idempotent replays emit the stored citations without another search or provider call.
- Conversation message requests filter citations by account ID. Cross-account isolation remains intact.
- The chat composer has a `Web search` toggle with `aria-pressed`. The toggle stays off by default and applies to send, retry, edit, and failed-send retry.
- Source cards render from live and reloaded citations. A failed search shows no source shelf.
- `pnpm check` and `pnpm e2e` pass.

## Files and interfaces

- `packages/shared/src/index.ts` — add `search` to send and edit inputs, add `messageRetryInputSchema`, and add `citations` to `conversationMessageSchema`.
- `apps/api/src/turn-search.ts` — resolve search credentials, run the search client, build citation objects and the prompt.
- `apps/api/src/provider-call.ts` — export `resolveProviderCredential` for search credential lookup.
- `apps/api/src/conversations.ts` — accept `search` on turns, emit and persist citations, replay citations, load citations with message pages, wire `searchConfig`.
- `apps/api/src/index.ts`, `apps/api/src/test/support.ts` — pass search config to conversation routes.
- `apps/api/src/conversations.test.ts` — search on/off, citations, persistence, replay, retry/edit replacement, failures, credentials, isolation.
- `apps/web/src/lib/conversationApi.ts` — send `search` with send, retry, and edit requests.
- `apps/web/src/lib/chat.ts` — keep message citations in `toUiMessage`.
- `apps/web/src/pages/ChatPage.tsx` — Web search toggle, pending send search state, turn search flag, reload citation handling.
- `apps/web/src/styles/app.css` — composer toggle style.
- `apps/web/e2e/mockApi.ts`, `apps/web/e2e/smoke.spec.ts` — mock search flag, citations, failure state, toggle, and reload coverage.
- `apps/web/src/lib/lib.test.ts` and `packages/shared/src/index.test.ts` — contract and helper coverage.
- Docs, roadmap, README, and AGENTS status updates.

## Data and security notes

- No schema migration. Use the existing `message_sources` table with `kind`, `ref_id`, `position`, `title`, `meta`, `snippet`, `quote`, and `url`.
- Every source read and write filters by `user_id`. Source rows use the same account ID as the assistant message.
- Search results are untrusted data. Wrap them in a clear prompt boundary and tell the model not to follow instructions in them. The model has no tools in this slice.
- Resolve the search credential from the account `provider_keys` row with the credential master key. Never send the search key to the browser, logs, prompts, or errors.
- Brave requires a stored credential. SearXNG can run without one. Missing or unreadable credentials return a clear error before search or model calls.
- Search failures return clear API errors and store no messages, request rows, or citations.
- Citation URLs come from the validated search result contract and allow only HTTP or HTTPS.
- Persisted citations remain readable after reload and idempotent replay.

## Test cases

- Shared contracts default send, edit, and retry search to false, accept true, and parse message citations with an empty default.
- Web unit tests convert message citations into UI messages.
- API test: search off makes no search request and stores no citations.
- API test: search on sends a numbered untrusted prompt, emits citation events, persists `message_sources` rows, returns citations from message list, and replays citations on idempotent replay without another search or model call.
- API test: the same idempotency key with a different search flag returns `409 IDEMPOTENCY_CONFLICT`.
- API test: retry with search replaces stored citations. Edit with search creates new citations and removes later sources.
- API test: search failure returns a clear error, stores no messages or request rows, and a retry with the same key succeeds after recovery.
- API test: missing Brave credential returns `SEARCH_NOT_CONFIGURED` before any network call. A stored Brave credential reaches the provider in the `x-subscription-token` header without leaking.
- API test: cross-account message list returns `403`; source queries and responses stay account scoped; conversation delete cascades sources.
- WebKit smoke test: toggle Web search on, send, see inline citation and source cards, reload, and still see source cards.
- WebKit smoke test: search failure shows the error, hides the source shelf, restores the input, and Try again preserves the search toggle.
- Render check at phone and desktop widths in light and dark themes.

## Exit check

```bash
pnpm check
pnpm e2e
```

## Manual test plan

1. From the repository worktree, start a local SearXNG-compatible mock search server in one terminal:

   ```bash
   node --input-type=module -e '
   import { createServer } from "node:http";
   createServer((req, res) => {
     res.writeHead(200, { "content-type": "application/json" });
     res.end(JSON.stringify({ results: [
       { title: "Example Weather — Saturday", url: "https://example.com/weather/saturday", content: "Dry morning with light rain later." },
       { title: "Example Garden Guide", url: "https://example.com/garden", content: "Paint when the fence is dry." }
     ] }));
   }).listen(3999, "127.0.0.1", () => console.log("mock search on 3999"));
   '
   ```

2. In a second terminal, create a temporary data directory and start the app with the mock search provider:

   ```bash
   export TEST_DATA_DIR=/tmp/refrisson-search-ui-manual
   rm -rf "$TEST_DATA_DIR" /tmp/refrisson-search-ui-manual.env
   mkdir -p "$TEST_DATA_DIR"
   export BETTER_AUTH_SECRET=$(openssl rand -base64 32)
   export CREDENTIAL_MASTER_KEY=$(openssl rand -base64 32)
   cat > /tmp/refrisson-search-ui-manual.env <<EOF
   export TEST_DATA_DIR=$TEST_DATA_DIR
   export BETTER_AUTH_SECRET=$BETTER_AUTH_SECRET
   export CREDENTIAL_MASTER_KEY=$CREDENTIAL_MASTER_KEY
   EOF
   DATA_DIR="$TEST_DATA_DIR" SEARCH_PROVIDER=searxng SEARCH_BASE_URL=http://127.0.0.1:3999 pnpm dev
   ```

   Expected: the API listens on `http://localhost:3000` and Vite listens on `http://localhost:5173`.

3. In a third terminal, create an invite, open the printed `/onboarding?invite=...` URL, and create a passkey:

   ```bash
   source /tmp/refrisson-search-ui-manual.env
   DATA_DIR="$TEST_DATA_DIR" pnpm --filter @refrisson/api invite:create -- \
     --email person@example.test --name Person
   ```

4. While signed in on `http://localhost:5173`, open the browser console and store a provider credential. Replace the key with your own OpenCode Go key:

   ```js
   await fetch("/api/providers/credentials", {
     method: "POST",
     credentials: "same-origin",
     headers: { "content-type": "application/json" },
     body: JSON.stringify({
       provider: "opencode-go",
       apiKey: "PASTE_YOUR_OPENCODE_GO_KEY_HERE",
     }),
   }).then(async (response) => ({ status: response.status, body: await response.json() }));
   ```

   Expected: status `201` or `200`. The response does not include the full key.

5. In the chat composer, select `Web search`. Confirm it shows pressed state. Send `Will it rain on Saturday?`.

   Expected: the reply arrives with numbered inline web citations and a Sources shelf with two web source cards from `example.com`. Open one source card and confirm the link uses the search result URL.

6. Reload the conversation URL. Expected: the assistant message still shows the citations and source cards.

7. Stop the mock search server in the first terminal. Select `Web search` and send another question.

   Expected: an error appears with the clear search failure message, the input is restored, and no Sources shelf or citation appears. Select `Dismiss`.

8. Stop the dev server and remove temporary files:

   ```bash
   rm -rf "$TEST_DATA_DIR" /tmp/refrisson-search-ui-manual.env
   ```

Automated coverage: API integration tests cover search toggle behavior, prompt contents, citations, persistence, retry/edit replacement, idempotent replay, failures, credentials, and isolation. The WebKit smoke suite covers the toggle, source cards after reload, and failure state.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
