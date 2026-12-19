# M2 T2.9 - Markdown/JSON export, import, and full account export

Status: in progress on `feat/m2-export`.

## Goal

Let an account holder take their data out and put memories back in:

- `GET /api/memories/export?format=json|markdown` downloads all memories (active and superseded) as JSON (`refrisson-memory-export-v1`) or as the `MEMORY.md` file itself.
- `POST /api/memories/import` accepts either format, creates new entries (status, review date, confidence, and timestamps preserved), and skips entries whose normalized text already exists. Re-importing the same file is idempotent.
- `GET /api/account/export` downloads one JSON archive (`refrisson-account-export-v1`) with memories, full notes, non-incognito conversations with messages and feedback, and the account's audit events.
- `POST /api/account/import` restores memories and notes (deduplicated by text and by title+body) and conversations with messages under fresh IDs. Audit events are export-only and never restored.
- Settings gains a Data panel with the three downloads and a file-picker memory import (`.json` or `.md` by content).

## Non-goals

- No credential, passkey, session, recovery-code, or push-subscription data in any export. Ever.
- No account deletion flow (T3.6), no scheduled backups (M5).
- No streaming/chunked import: the two import endpoints accept up to 16MB bodies (all other routes stay at 512KB), so exported archives re-import directly; larger-than-16MB archives wait for the M5 backup path.
- Import never overwrites or merges into existing entries; duplicates are skipped and counted, and the existing review queue flags near-duplicates and conflicts.

## Acceptance criteria

- Memory JSON export -> import into a second account reproduces the same texts/statuses; second import reports all skipped.
- Memory Markdown export -> import reproduces the same active texts.
- Account export contains memories, notes, conversations+messages, and audit events, and contains no credential material; account import into a fresh account restores memories, notes, and conversations.
- Unauthenticated export/import returns 401; import without a trusted Origin returns 403; other-account data never appears (exports are built only from the caller's vault/rows).
- Malformed import bodies, unknown formats, and over-limit arrays return 400.

## Files and interfaces

- `packages/shared/src/index.ts` — `memoryExportSchema`, `memoryImportInputSchema` (json/markdown union), `memoryImportResponseSchema`, `accountExportSchema`, `accountImportResponseSchema`.
- `apps/api/src/export.ts` — `registerExportRoutes` with the four routes above; shared memory-import core.
- `apps/api/src/app.ts`, `apps/api/src/index.ts`, `apps/api/src/test/support.ts` — wiring.
- `apps/web/src/lib/exportApi.ts`, `apps/web/src/components/SettingsExportPanel.tsx`, `apps/web/src/pages/SettingsPage.tsx` — Data panel.
- `apps/web/e2e/mockApi.ts`, `apps/web/e2e/smoke.spec.ts` — smoke coverage.
- `apps/api/src/export.test.ts` — round-trip, dedupe, isolation, and error tests.

## Data and security notes

- Every route requires a session; imports also require a trusted `Origin` (same rule as other writes).
- Memory imports go through `serializeMemoryFile` + `syncMemoryIndex` under the same per-user lock discipline as memory writes (single-process write), so `MEMORY.md` and the index stay consistent.
- Imported IDs are always fresh server UUIDs; client-supplied IDs, source conversation/message references, and file paths are ignored.
- Imports write one audit event each (`memory.imported`, `account.imported`) with counts only, never content.
- Exports set `Cache-Control: no-store` via the API middleware and a download `Content-Disposition`.

## Test cases

- `export.test.ts`: JSON round-trip account A -> B with status/text preserved; idempotent re-import counts; Markdown round-trip; account export shape with no credential fields and no incognito conversation; account import restores note + conversation with fresh IDs; 401 unauthenticated; 403 untrusted origin on import; 400 malformed JSON item, unknown format, oversized array; cross-account import does not dedupe against or leak the other account's memories.
- Shared schema tests for the export/import contracts.
- WebKit smoke: Data panel renders download buttons and import control in Settings.

## Exit check

```bash
pnpm check
pnpm eval
pnpm e2e
```

## Manual test plan

Use the dev profile on the worktree (stop any other dev server first):

```bash
cd /home/talon/Code/active/refrisson-export
pnpm dev
```

1. Sign in, open Settings -> Data. Download "Memories (JSON)" and "Memories (Markdown)"; confirm the files contain your memories.
2. Download "Full account export (JSON)"; confirm it also contains notes and conversations and no credential data.
3. In Memory, delete one memory, then import the JSON file via "Import memories file"; confirm the "Imported N, skipped M" status and that restore is not needed because the delete was soft — instead verify with a second account if available: sign in with the other account, import, and check Memory shows the entries.
4. Re-import the same file; confirm all entries report as skipped.
5. `curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/api/account/export` without cookies returns `401`.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
