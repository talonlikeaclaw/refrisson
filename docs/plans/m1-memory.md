# M1 T1.8 — Memory format, index, explicit remember, and recall

## Goal

Let an account save one memory from a chat message, keep it as readable Markdown in the account vault, index it in SQLite, and recall it in later conversations. Show the saved entry and a source link on the Memory screen.

## Non-goals

- Memory edit, delete, forget, history, restore, filters, or review queue. T2.1 and T2.2 own these.
- Automatic extraction after chats. T1.8 saves only through explicit user confirmation.
- Note capture, notes citations, or full answer provenance. M2 and T2.4 own these.
- Incognito UI or history behavior. T2.5 owns the full incognito contract. This slice keeps memory out of incognito sessions.
- Search providers and web citations. T1.9 and T1.10 own these.

## Canonical file format

Each account vault has `MEMORY.md`. The file has flat frontmatter with `format: refrisson-memory-v1` and one Markdown table row per memory entry.
The table columns are flat: `id`, `scope`, `text`, `source_conversation_id`, `source_message_id`, `created_at`, `updated_at`, `status`, `confidence`, `review_by`, `privacy`, and `epistemic`.

Rules:

- Write the file with the existing atomic vault writer.
- Normalise entry text to one line with collapsed whitespace.
- Escape table cells for backslash, pipe, and line breaks.
- The parser rejects duplicate IDs and invalid rows.
- Empty or missing files mean zero entries.
- Active entries are loaded into assistant vault context by the existing resource loader.

## Derived index

The `memory_index` table is derived from `MEMORY.md`.

- On create, write the file first, then upsert the row and remove stale rows for the account.
- On rebuild, replace index rows for one account from the parsed file.
- Null a source link in the index when its conversation or message no longer exists.
- Index queries always filter by `user_id`.

## API contracts

Shared Zod contracts in `packages/shared/src/index.ts`:

- `memoryEntrySchema` with `id`, `scope`, `text`, source IDs, status, confidence, `reviewBy`, `privacy`, optional `epistemic`, `filePath`, and timestamps.
- `memoryCreateInputSchema` with `text` and optional `sourceConversationId` and `sourceMessageId`.
- `memoryListResponseSchema` with `memories`.
- `memoryListQuerySchema` with optional `q`.

Routes in `apps/api/src/memory.ts`:

- `GET /api/memories?q=` — list entries from the canonical file for the current account. Filter by case-insensitive text match when `q` is present.
- `POST /api/memories` — require a session and trusted `Origin`. Validate the body with Zod. Verify source ownership. Write one active entry with confidence `1`, privacy `private`, scope `private`, and a review date 180 days after creation. Return `201`. Return the existing entry with `200` if the same source message and text already exist. Return `403` for another account's source conversation or message.

## Recall

- The Pi resource loader already loads `MEMORY.md` into the session prompt. A saved entry is therefore recalled by later sessions.
- Exclude `MEMORY.md` from context when the conversation has `incognito = true`.
- No assistant memory tool is added in this slice. T2.1/T2.4 can add tool-backed search and citations.

## Web

- Add `apps/web/src/lib/memoryApi.ts` with list and create calls and shared schema parsing.
- Add a `Remember this` action on assistant messages. It opens a proposal card with an editable text field. `Save memory` sends the text with the conversation and message IDs. `Cancel` closes the card. The card shows `Saved to memory` after success.
- Replace the Memory placeholder with a live list. Show text, status, created date, review date, and an `Open source` link to the source conversation and message. Show loading, error, and empty states.
- Chat resolves `?conversation=<id>&message=<id>` and scrolls to the matching message for source links.

## Security and privacy

- Every read and write uses the signed-in account ID and the account vault root.
- Source conversation and message ownership must pass before a memory write.
- Cross-account source IDs return `403`.
- Mutating routes check the trusted `Origin`.
- Text enters Markdown only through escaped table cells. No raw HTML is rendered.
- Private responses use `no-store`.
- Incognito sessions receive no `MEMORY.md` context.

## Test cases

- Shared contracts accept valid memory entries and reject empty text.
- Memory file serialises and parses entries with escaped pipes and duplicate ID rejection.
- Create writes `MEMORY.md`, updates `memory_index`, and returns the entry.
- Duplicate explicit save returns the existing entry without a duplicate row.
- List and `q` search return only the current account entries.
- Source ownership failures return `403`; missing sessions return `401`; untrusted origins return `403`.
- Cross-account list isolation passes.
- Index rebuild removes stale rows and nulls deleted source IDs.
- A new conversation session receives saved memory text in its prompt.
- An incognito conversation session does not receive `MEMORY.md` text.
- Web unit tests cover memory API parsing helpers.
- WebKit smoke test covers `Remember this` proposal, save, Memory list, and source link.
- Render check at mobile and desktop widths.

## Exit check

```bash
pnpm --filter @refrisson/shared build
pnpm --filter @refrisson/api test
pnpm check
pnpm e2e
```

Docs, roadmap, plan, architecture, security, and testing docs must match the behavior.
