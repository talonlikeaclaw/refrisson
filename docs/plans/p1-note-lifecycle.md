# P1 - Note lifecycle, review queue, contradiction register, and inbox quarantine

## Goal

Add note lifecycle states (`active`, `stale`, `archived`) with review dates, a note review queue for stale, duplicate, and conflicting notes, an open contradiction register, and inbox quarantine for raw captures promoted only after review.

## Non-goals

- Backlinks, graph view, PDF ingest, or chunked note retrieval.
- Project spaces, shared notes, or voice input.
- Note history files or soft-delete restore.

## Acceptance criteria

- Note files and summaries carry `status` (`active`, `stale`, `archived`) and optional `reviewBy` review dates. Existing note files parse as `active` with no review date.
- `PATCH /api/notes/:id` updates lifecycle fields. `POST /api/notes/:id/review` marks a note reviewed, sets it active, and schedules the next review date.
- `GET /api/notes?status=` filters by lifecycle status.
- `GET /api/note-reviews` returns stale, duplicate, and conflicting note review items with counts.
- Note conflicts create open rows in `note_contradictions`. `GET /api/note-contradictions` lists only open contradictions. `POST /api/note-contradictions/:id/resolve` resolves one and removes it from the open register and conflict queue; it can archive one of the conflicting notes when `archiveNoteId` is supplied.
- Raw URL and text captures create quarantined inbox items only. `GET /api/note-inbox`, `GET /api/note-inbox/:id`, `POST /api/note-inbox/:id/promote`, and `DELETE /api/note-inbox/:id` list, review, promote, and discard them.
- Account export and import round-trip notes with lifecycle fields and inbox items.
- Note tools and automatic note context use only `active` notes.
- The Notes screen shows lifecycle controls, status filters and badges, the review queue, the contradiction register, and the capture inbox with promote and discard actions.
- Every route requires a session. Mutating routes require a trusted `Origin`. Cross-account resources return `403`. Every query filters by `user_id`.

## Files and interfaces

- `packages/shared/src/index.ts`: note lifecycle, review, contradiction, inbox, and export contracts plus deterministic review detection.
- `apps/api/src/db/schema.ts` and generated migration: `notes.status`, `notes.review_by`, `note_contradictions`, and `note_inbox` tables.
- `apps/api/src/notes.ts`: note lifecycle, review, contradiction, and inbox routes and vault/index sync.
- `apps/api/src/export.ts`: account export and import of note lifecycle and inbox data.
- `apps/api/src/note-tools.ts`: active-note filtering.
- `apps/web/src/lib/notesApi.ts`, `apps/web/src/pages/NotesPage.tsx`, `apps/web/src/styles/app.css`: lifecycle, review, contradiction, and inbox UI.
- Tests: shared, API notes/export/tools, WebKit mock API and smoke tests.

## Data and security notes

- `notes/<id>.md` stays canonical. The `notes` table stays a derived index and syncs lifecycle fields. `rebuildNoteIndex` also rebuilds contradiction rows.
- Review and contradiction detection never rewrite note text or change note status automatically.
- Inbox items are untrusted raw captures. They do not enter the notes index, note tools, or automatic context until promoted after review.
- Inbox and contradiction tables are account-owned and filter by `user_id`.
- Audit events record note review, capture promotion or discard, and contradiction resolution. No note body text enters audit metadata.

## Test cases

- Shared: lifecycle parse and defaults, review field validation, review queue detection for stale, duplicate, and conflict, resolved conflict filtering, inbox and export schemas.
- API: lifecycle create/update/filter, review schedules next date, stale review item, duplicate and conflict detection, contradiction open/resolve/ownership, archive-one resolution, capture goes to inbox only, list/read/promote/discard inbox, cross-account `403`, missing `404`, untrusted origin `403`, invalid body `400`, inactive notes excluded from tools.
- Export: lifecycle and inbox round-trip, duplicate skip, old archive compatibility.
- UI: WebKit lifecycle and review flow, contradiction resolve with archive choice, capture quarantine and promote.

## Exit check

```bash
pnpm check
pnpm test
pnpm e2e
```

## Manual test plan

1. Start `pnpm dev` in `/home/talon/Code/active/refrisson-p1-notes`, sign in, and open `/notes`.
2. Create two notes titled `Garden fence color is sage green` and `Garden fence color is blue` with non-empty bodies. Expected: the note review panel shows a conflict and the contradiction register lists the open contradiction.
3. In the contradiction register select `Archive "Garden fence color is blue"`. Expected: the open contradiction clears, the blue note becomes Archived, and the green note stays Active. `Keep both` clears the register while leaving both notes active.
4. Create a note with status `Stale` or a past review date. Expected: it appears in the note review queue as stale; select `Mark reviewed` and confirm it becomes active with a future review date.
5. Open `Capture`, enter `https://example.test/garden` with title `Garden article`, and capture it. Expected: `Capture quarantined for review.` appears, the capture is in the note inbox, and no note card exists yet. Select `Promote to note` and confirm the note appears in the list.
6. Capture text `Bins go out on Tuesday.`, then in the inbox select `Discard capture` and `Confirm discard`. Expected: it leaves the inbox and no note is created.
7. Stop `pnpm dev` and delete test notes from `/notes`.

## Handoff

1. The agent runs the exit check in the worktree and stops.
2. The agent reports changed paths, checks and results, open risks, and the manual test plan above.
