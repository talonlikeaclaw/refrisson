# M2 T2.8 — Chat citations for notes

Status: in progress on `feat/m2-note-citations`.

## Scope

- Add `note_search` and `note_read` assistant tools over the signed-in account's notes, mirroring the memory tools contract: token scoring (title weighted above tags above body), bounded excerpts, per-turn call limits, stable citation numbers per note, and no-match responses that forbid invented citations.
- Share one citation index sequence across memory and note tools in a turn so bracket numbers never collide; citations stream as `citation` events and persist in `message_sources` with kind `note`, exactly like memory and web citations.
- Deterministic pre-retrieval: before a non-incognito, non-search model run, the server searches memories and notes with the user prompt tokens and injects the top matches (at most three each, dropping matches below half the top score) with citations already emitted. Notes require a title match or at least two matched tokens; memories require at least two matched tokens. This guarantees relevant saved context reaches the model even when it would otherwise answer from general knowledge without calling tools. Tool calls remain available for deeper reads and reuse the same citation numbers.
- Note tools are provided only on non-incognito, non-search turns, matching memory tool availability. Incognito turns keep no tools.
- Deleted notes disappear from search and reads because tools read the live vault each call. Other accounts' notes are unreachable because every read is scoped to the signed-in account vault.
- The chat UI already renders `note` source rows; no UI change is expected beyond existing smoke coverage.

## Non-scope

- No `note_write` tool in chat turns.
- No note tools on web-search turns, which keep web tools only.
- No changes to note CRUD, capture, or curation.

## Verification

- `apps/api/src/note-tools.test.ts`: search scoring, citation stability and dedup, read-by-ID, cross-account isolation, deleted-note rejection, shared allocator sequencing with memory tools, result caps, validation, abort, and call limits.
- `apps/api/src/conversations.test.ts`: tool lists on plain turns now include note tools; end-to-end note tool run emits and persists note citations and replays them.
- `pnpm check`, `pnpm eval`, `pnpm e2e` before merge.
