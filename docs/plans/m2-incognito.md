# M2 T2.5 — Incognito mode

## Goal

Add incognito conversations with a persistent UI marker. Incognito conversations live only in server memory for the active session. They write no conversation, message, request, source, memory, note, or search-history rows. They read no memory or note data and expose no memory or note tools.

## Non-goals

- Notes APIs and note tools belong to T2.6–T2.8.
- Search history storage does not exist in V1.
- Incognito conversations do not survive a page reload or server restart.
- Automatic memory proposals belong to T2.13–T2.14.

## Acceptance criteria

- `POST /api/conversations` with `{ "incognito": true }` returns `201` with `incognito: true` and creates no database row.
- Incognito conversations are omitted from `GET /api/conversations`.
- Incognito send, list, retry, edit, feedback, stop, and delete routes work against in-memory state only.
- Incognito IDs are account-scoped. Another account receives `403`.
- Incognito turns exclude vault context, expose no memory tools, expose no memory citations, and reject memory proposals with `403`.
- Incognito search turns expose only web tools with vault context disabled.
- Deleting an incognito conversation stops its active turn and removes its in-memory conversation, messages, and requests.
- The composer has an `Incognito` toggle chip. The topbar shows an `Incognito` marker while an incognito conversation or draft is active.
- Incognito URLs do not contain a conversation ID. Reload returns to a clean draft.
- Legacy database rows with `incognito = true` remain hidden and inaccessible.

## Files and interfaces

- `apps/api/src/conversations.ts` — in-memory incognito store, conversation lookup union, route branches, memory/tool/context exclusions, in-memory idempotency replay, idle cleanup.
- `apps/api/src/conversations.test.ts` — incognito lifecycle, no-write, context, tool, idempotency, replay, cleanup, and cross-account tests.
- `apps/api/src/memory.test.ts` — memory exclusion, no memory tools, memory-proposal rejection, and no new memory rows.
- `apps/web/src/pages/ChatPage.tsx` — incognito draft state, ephemeral conversation ID state, toggle behavior, pagehide cleanup, no URL conversation ID, memory action hidden.
- `apps/web/src/components/AppShell.tsx` — `incognito` chat metadata and topbar marker.
- `apps/web/src/styles/app.css` — rose incognito toggle and topbar marker styles.
- `apps/web/e2e/mockApi.ts` — mock incognito state, list filtering, citation/tool exclusion, feedback behavior.
- `apps/web/e2e/smoke.spec.ts` — incognito toggle, marker, send, hidden history, memory exclusion, and delete flow.
- Documentation — `AGENTS.md`, `README.md`, `ROADMAP.md`, `docs/plan.md`, `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `evals/README.md`, `evals/cases/minimum.json`.

No shared schema or SQLite migration changes are needed. The existing `incognito` conversation field and legacy database column stay.

## Data and security notes

- Incognito conversation and message state stays in a per-app in-memory map. Incognito requests cannot write it to SQLite.
- Each incognito conversation records its owning account ID. Lookup checks ownership before returning state and returns `403` for another account.
- Incognito records expire after one hour without activity unless an active turn is running. Expiry removes messages and request snapshots.
- Incognito turns use `includeVaultMemory: false`. Non-search incognito turns pass no tools. Search incognito turns pass only `web_search` and `web_fetch`.
- Memory proposal generation rejects incognito conversations before any provider call.
- The browser does not put incognito conversation IDs in the query string. A `pagehide` listener and effect teardown request deletion when the page closes or the chat unmounts.
- Legacy database rows with `incognito = true` return `403 INCOGNITO_UNAVAILABLE` instead of exposing stored content.
- Incognito feedback stays in memory and disappears when the conversation ends.

## Test cases

- Create, list, send, replay, retry, edit, feedback, stop, and delete an incognito conversation without database rows.
- Confirm no rows exist in `conversations`, `messages`, `message_requests`, `message_sources`, `notes`, or `memory_index` for the incognito conversation.
- Confirm memory text and tools are absent from incognito provider requests.
- Confirm memory proposal returns `403` without a provider call.
- Confirm another account receives `403` for every incognito conversation and message route.
- Confirm deletion removes in-memory state and later requests return `404`.
- Confirm legacy incognito database rows return `403`.
- WebKit: toggle chip, topbar marker, empty draft copy, send, no conversation query parameter, no memory actions/tools, hidden history, and cleanup after toggling off.
- Render check at desktop and phone widths.

## Exit check

```bash
pnpm check
pnpm eval
pnpm e2e
```

## Manual test plan

1. Start the shared development profile from `/home/talon/Code/active/refrisson-incognito`:

```bash
cd /home/talon/Code/active/refrisson-incognito
unset APP_ORIGIN AUTH_TRUSTED_ORIGINS DATA_DIR PORT NODE_ENV
pnpm dev
```

Expected: API listens on `http://localhost:3000`, Vite listens on `http://localhost:5173`, and both use `../refrisson/.env.dev` with data in `../refrisson/data/dev`.

2. Open `http://localhost:5173`, sign in, and save a memory that contains a unique phrase such as `The garden fence paint is sage green.`

3. With `Web search` off, select the `Incognito` composer chip.

Expected: the chip shows `On` with a rose rim. The topbar badge reads `Incognito`. The empty state reads `Start an incognito chat` and explains that the chat is not saved and does not use memory or notes. The URL has no `conversation` query parameter.

4. Send this message:

```text
What colour is the garden fence?
```

Expected: the reply streams into the thread. The URL remains `http://localhost:5173/` with no `conversation` query parameter. The topbar still reads `Incognito`. `Remember this` is absent. `Memory tools` is absent. No memory citation appears. Reloading the page returns to a normal empty draft.

5. Open `History`.

Expected: the conversation history list does not contain the incognito conversation.

6. Close History and select the active `Incognito` chip to turn it off.

Expected: the thread clears, the badge returns to `Private`, and the chip shows `Off`. The next send starts a normal saved conversation.

7. Optional database check while the server is running:

```bash
cd /home/talon/Code/active/refrisson
sqlite3 data/dev/refrisson.sqlite "select count(*) from conversations where incognito = 1; select count(*) from messages where conversation_id not in (select id from conversations);"
```

Expected: both counts are `0`. If `sqlite3` is not installed, run `pnpm --filter @refrisson/api exec tsx -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('/home/talon/Code/active/refrisson/data/dev/refrisson.sqlite'); console.log(db.prepare('select count(*) as incognito from conversations where incognito = 1').get()); console.log(db.prepare('select count(*) as orphan from messages where conversation_id not in (select id from conversations)').get());"`.

8. Stop the dev server with `Ctrl-C`. Restart it with `pnpm dev` and open `http://localhost:5173/`. Incognito conversation state must be gone.

Cleanup: stop `pnpm dev`. No test data was created by the incognito conversation. The memory saved in step 2 can be deleted from `/memory` if it was manual test data.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
