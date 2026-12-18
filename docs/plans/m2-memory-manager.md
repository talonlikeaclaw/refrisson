# M2 T2.1 - Memory manager: search, filter, edit, delete, history, and restore

## Goal

Let an account manage saved memories from the API and Memory screen. Search by text, filter by status, edit text, delete a memory, inspect change history, and restore a deleted memory or earlier version. Keep `MEMORY.md` canonical and keep non-active entries out of assistant recall.

## Non-goals

- Forget UX, dedicated audit log UI, and remember/forget eval cases. T2.2 owns them.
- Review queue, digest, conflict detection, and stale review. T2.3 owns them.
- Memory and note citations in answers. T2.4 owns them.
- Incognito UI and full history behavior. T2.5 owns them.
- Export and import. T2.9 owns them.
- Schema changes or new dependencies.

## API contracts

Shared Zod contracts in `packages/shared/src/index.ts`:

- `memoryListQuerySchema` adds optional `status` (`active` or `superseded`).
- `memoryUpdateInputSchema` validates `{ text }`.
- `memoryRestoreInputSchema` validates optional `{ eventId }`.
- `memoryHistoryActionSchema` is `edited`, `deleted`, or `restored`.
- `memoryHistoryEntrySchema` has `eventId`, `action`, `at`, and `snapshot`.
- `memoryHistoryResponseSchema` has `history`.

Routes in `apps/api/src/memory.ts`:

- `GET /api/memories?q=&status=` - list entries from `MEMORY.md`, with optional text and status filters.
- `PATCH /api/memories/:id` - edit an active entry text, update `updatedAt`, append history, and sync the index.
- `DELETE /api/memories/:id` - set the entry status to `superseded`, append history, write an audit event, and sync the index. A repeated delete returns the entry.
- `POST /api/memories/:id/restore` - restore a deleted entry to active, or restore the snapshot from a history `eventId`. Append history and write an audit event.
- `GET /api/memories/:id/history` - return history entries for one memory, newest first.

Every route requires a session. Mutating routes require a trusted `Origin`. Another account's memory ID returns `403`. A missing or unknown ID returns `404`.

## Canonical history

History lives in the account vault under `memory/YYYY-MM-DD.md`. Each file is Markdown with flat frontmatter `format: refrisson-memory-history-v1`, a `date` field, and a table with `event_id`, `action`, `at`, and the standard memory snapshot columns. Each event stores the entry state before the action so every earlier version can be restored. The history file stays readable and is not loaded into assistant context.

`MEMORY.md` remains the canonical current state. Deleting sets `status` to `superseded` instead of removing provenance. The Pi context loader filters `MEMORY.md` to active entries so deleted memories stop recall. History and audit records never contain credentials.

## Web

`apps/web/src/lib/memoryApi.ts` adds list filters, update, delete, restore, and history calls with shared schema parsing.

`apps/web/src/pages/MemoryPage.tsx` adds:

- Search form and status tabs: Active, Deleted, All.
- Edit form on each active memory card.
- Delete confirmation on active cards.
- Restore action on deleted cards and on history versions.
- A History disclosure on each card showing prior versions and a Restore action.
- Loading, empty, search-empty, deleted-empty, error, and success states.

## Test cases

- Shared contracts accept list status, edit, restore, and history shapes; reject invalid input and status.
- History file serializes and parses escaped snapshots; invalid or duplicate event rows fail.
- Edit updates `MEMORY.md`, `memory_index`, history, and audit.
- Delete sets `superseded`, keeps `MEMORY.md` provenance, writes history and audit, and stops assistant recall.
- Restore activates a deleted entry and restores an earlier version.
- List search, status filter, ordering, and cross-account `403` checks cover every new route.
- Missing sessions return `401`; untrusted origins return `403`; invalid bodies return `400`; editing a deleted entry returns `409`.
- WebKit smoke test covers search, filter, edit, history restore, delete, Deleted tab, and restore.
- Desktop and phone rendered screenshots show the Memory manager.

## Check

```bash
pnpm --filter @refrisson/shared test
pnpm --filter @refrisson/api test -- src/memory.test.ts src/provider-call.test.ts
pnpm check
pnpm e2e
```

## Manual test plan

1. Start the app with the shared development profile:

   ```bash
   pnpm dev
   ```

   Expected: the API listens on `http://localhost:3000`, Vite listens on `http://localhost:5173`, and the command prints the shared `.env.dev` and `data/dev` paths.

2. On first use, open `http://localhost:5173/setup`, create the first account with a passkey, and save the recovery codes. In Settings, add an `opencode-go` provider credential with your own key. Later runs reuse this account and credential.

3. Open Chat, send `The garden fence paint is sage green.`, select `Remember this`, and select `Save memory`. Repeat with `Bins go out on Tuesday.`.

4. Open `/memory`. Enter `sage` in the search field and select `Search`.

   Expected: only the fence memory appears. Clear the search and select `Search`.

5. Select `Edit` on the fence memory, change the text to `The garden fence paint is forest green.`, and select `Save`.

   Expected: the card shows the new text and `Memory updated.` The status stays `active`.

6. Select `History` on the fence card and select `Restore this version` on the version with `sage green`.

   Expected: the card shows `The garden fence paint is sage green.` and `Memory restored.`

7. Select `Delete` on the fence card and confirm `Delete`.

   Expected: the fence memory leaves the Active list and the message `Memory moved to Deleted.` appears.

8. Select the `Deleted` tab.

   Expected: the fence memory appears with a `deleted` status. Select `Restore`.

   Expected: the card leaves the Deleted list and the message `Memory restored.` appears. Select `Active` and confirm the memory is back.

9. Inspect the vault history files:

   ```bash
   find "$(dirname "$(git rev-parse --git-common-dir)")/data/dev/vaults" -path '*/memory/*.md' -print
   ```

   Open the printed file. Expected: table rows contain `edited`, `deleted`, and `restored` events with the prior memory text.

10. Stop the dev server. Keep the shared profile to reuse the account and credential. Delete it only when a reset is needed:

    ```bash
    rm -f "$(dirname "$(git rev-parse --git-common-dir)")/.env.dev"
    rm -rf "$(dirname "$(git rev-parse --git-common-dir)")/data/dev"
    ```

Automated coverage: shared contract tests validate the new schemas. API tests validate canonical history files, edit/delete/restore persistence, audit rows, source and cross-account checks, filters, and assistant recall exclusion. The WebKit suite validates search, filter, edit, history restore, delete, and restored cards. Rendered screenshots check desktop and phone layouts.
