# M2 T2.6 - Notes API and UI: Markdown editor, tags, search, and delete

## Goal

Let an account create, read, edit, search, filter by tag, and delete private Markdown notes from the API and Notes screen. Keep `notes/<id>.md` canonical in the account vault and keep the SQLite `notes` table as a derived index.

## Non-goals

- URL or text capture and "Save to notes" from chat. T2.7 owns them.
- Note citations and `note_search`, `note_read`, or `note_write` assistant tools. T2.8 owns them.
- Export, import, and full account export. T2.9 owns them.
- Note history, soft delete, sharing, backlinks, or rich text editing.
- Schema changes or new dependencies. The `notes` table already exists.

## Acceptance criteria

- `GET /api/notes?q=&tag=` returns note summaries for the signed-in account, newest updated first, with optional text search over title, body, and tags and an optional exact tag filter.
- `POST /api/notes` writes one canonical Markdown file, syncs the derived index, and returns the full note.
- `GET /api/notes/:id` returns one full note from the vault.
- `PATCH /api/notes/:id` updates title, body, tags, or a subset, writes the canonical file, freezes `updatedAt`, and syncs the index.
- `DELETE /api/notes/:id` removes the canonical file and index row.
- Every route requires a session. Mutating routes require a trusted `Origin`. Cross-account note IDs return `403`. Unknown IDs return `404`.
- The Notes screen supports search, tag filter, new note, selection, Markdown editing, preview, save, inline delete confirmation, loading, empty, error, and success states.
- WebKit smoke tests and desktop and phone renders prove the Notes flow.

## Files and interfaces

Shared contracts in `packages/shared/src/index.ts`:

- `noteIdSchema`, `noteTitleSchema`, `noteBodySchema`, `noteTagSchema`, and `noteTagsSchema`.
- `noteSchema`, `noteSummarySchema`, `noteCreateInputSchema`, `noteUpdateInputSchema`, `noteListQuerySchema`, `noteListResponseSchema`, and `noteDeleteResponseSchema`.
- `noteExcerpt` strips common Markdown markers, collapses whitespace, and caps at 160 characters for list summaries.
- Title whitespace collapses to one line and caps at 200 characters. Body caps at 50,000 characters and stores LF newlines. Tags trim, lowercase, collapse spaces, forbid commas, cap at 20 tags and 32 characters each, and deduplicate.

Routes in `apps/api/src/notes.ts`:

- `GET /api/notes?q=&tag=` - list summaries from account vault files with optional case-insensitive title, body, and tag search plus exact tag filter. Each summary has a Markdown-free, whitespace-collapsed excerpt capped at 160 characters.
- `POST /api/notes` - create a note with title, optional body, and optional tags.
- `GET /api/notes/:id` - read one full note.
- `PATCH /api/notes/:id` - update any supplied fields. An empty body returns `400`. A no-op update returns the current note.
- `DELETE /api/notes/:id` - delete the note file and index row and return `{ ok: true }`.

Canonical files use `notes/<id>.md` with flat frontmatter:

```text
---
format: refrisson-note-v1
id: <id>
title: <single-line title>
tags: tag-one, tag-two
created_at: <ISO time>
updated_at: <ISO time>
---

<Markdown body>
```

`source_url` stays `null` in the derived `notes` table until T2.7. The derived index stores the same note fields in `notes`, keyed by note ID and filtered by `user_id`. Mutations sync the full account index and remove stale rows. `rebuildNoteIndex` recreates it from the canonical files.

App wiring adds `notes` options to `createApp`, the server entry point, and the test harness.

Web:

- `apps/web/src/lib/notesApi.ts` - list, read, create, update, and delete calls with shared schema parsing.
- `apps/web/src/pages/NotesPage.tsx` - toolbar with search, tag filter chips, and New note; note cards with title, excerpt, tags, and updated time; editor with title, tags, Markdown body, Preview disclosure, Save, and Delete; close editor action; loading, empty, filtered-empty, error, and success states.
- On desktop the list and editor sit side by side. On phones the editor replaces the list while open. Primary actions stay within thumb reach.

## Data and security notes

- Every read and write filters by the signed-in account and uses the account vault path.
- Cross-account note IDs are checked against the derived `notes` index before reads or writes and return `403`. Missing or unknown IDs return `404`.
- Note IDs use a strict safe-name pattern before any file path is built.
- Vault writes use the atomic writer. Delete rejects symlink targets and removes only the validated note file.
- Note content is untrusted Markdown. Preview uses the existing safe Markdown URL filtering and disables raw HTML.
- Incognito conversations do not read or write notes. This slice does not add note access to conversations or tools.
- Search and list responses return summaries only. Full bodies return from the single-note route.

## Test cases

- Shared contracts validate title normalization, body limits, tag normalization and dedupe, tag rejection with commas, empty update rejection, list query, summaries, and delete response.
- Note file serialization round-trips special titles, tags, body beginning with blank lines or `---`, and trailing newlines. Empty and malformed files fail with `NoteFileError`.
- Create writes canonical frontmatter and body, syncs the `notes` index row, and returns the note.
- List returns summaries sorted by updated time, excludes stale index data by reading canonical files, searches title, body, and tags case-insensitively, and filters by exact normalized tag.
- Read returns the full body. Update changes supplied fields, preserves other fields, updates `updatedAt`, rewrites the canonical file, and syncs the index.
- Delete removes the canonical file and index row. Unknown IDs return `404`.
- Index rebuild replaces existing account rows, removes stale rows, and preserves other account rows.
- Missing sessions return `401`; untrusted origins return `403`; invalid JSON, bodies, and query values return `400`; cross-account list/read/update/delete attempts are isolated or return `403`.
- Malformed canonical files return `500 NOTE_FILE_INVALID` with no file contents leaked.
- WebKit smoke test covers create with Markdown preview, search, tag filter, edit, and confirmed delete.
- Desktop and phone rendered screenshots show the Notes list and editor without overflow.

## Exit check

```bash
pnpm check
pnpm eval
pnpm e2e
```

## Manual test plan

1. Start the shared development profile:

   ```bash
   cd /home/talon/Code/active/refrisson-notes
   unset APP_ORIGIN AUTH_TRUSTED_ORIGINS DATA_DIR PORT NODE_ENV
   pnpm dev
   ```

   Expected: the API listens on `http://localhost:3000`, Vite listens on `http://localhost:5173`, and both use `../refrisson/.env.dev` with data in `../refrisson/data/dev`.

2. Open `http://localhost:5173` and sign in. Open `/notes`.

   Expected: the page heading reads `Notes`. With no notes, the empty panel reads `No notes yet`.

3. Select `New note`. Fill `Note title` with `Garden plan`, `Tags` with `garden, spring`, and `Note body` with:

   ```markdown
   ## Tasks

   - Paint the fence
   - Buy **sage green** paint
   ```

   Select `Save note`.

   Expected: `Note saved.` appears. The note card shows `Garden plan`, the tags `garden` and `spring`, and an excerpt. Open `Preview` and confirm the heading, list, and bold text render.

4. Select `Close editor`, then create a second note titled `Bins schedule` with tag `home` and body `Bins go out on Tuesday.` Save it.

   Expected: both note cards appear, newest updated first.

5. Enter `fence` in `Search notes` and select `Search`.

   Expected: only `Garden plan` appears. Clear the search and select `Search`.

6. Select the `home` tag filter.

   Expected: only `Bins schedule` appears. Select `All tags`.

7. Select the `Garden plan` card. Change the title to `Garden tasks` and the body to add `- Water the herbs`. Select `Save note`.

   Expected: `Note saved.` appears and the card shows `Garden tasks`.

8. Select `Delete note` in the editor, then `Delete permanently`.

   Expected: `Note deleted.` appears, the editor closes, and `Garden tasks` leaves the list.

9. Optional vault check:

   ```bash
   find "$(dirname "$(git rev-parse --git-common-dir)")/data/dev/vaults" -path '*/notes/*.md' -print
   ```

   Open the remaining note file. Expected: flat frontmatter contains `format: refrisson-note-v1`, `title: Bins schedule`, and `tags: home`, with the body after the closing delimiter.

10. Stop `pnpm dev`. Delete the manual notes from `/notes` if they were test data. No database cleanup is needed.

Automated coverage: shared contract tests validate note schemas. API tests validate canonical files, index sync and rebuild, list search and tag filters, update, delete, malformed files, origin and session checks, and cross-account isolation. The WebKit suite validates create with preview, search, tag filter, edit, and delete. Rendered screenshots check desktop and phone layouts.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify` plus `pnpm eval`.
3. Remove the worktree and branch after `main` passes.
