# M2 T2.3 - Memory review queue, digest, stale date, duplicate, and conflict detection

## Goal

Surface active memories that need attention and let the user resolve them without silent changes. Add a computed review queue and weekly digest for stale review dates, duplicate statements, and possible conflicts. Let the user mark a memory reviewed to move its review date forward.

## Non-goals

- Automatic memory proposals or model tool calls. T2.13 and T2.14 own them.
- Memory or note citations in answers. T2.4 owns them.
- Incognito UI and full history behavior. T2.5 owns them.
- Export and import. T2.9 owns them.
- Schema changes, a live model call, or automatic memory merging. Detection is deterministic and derived from `MEMORY.md`.

## Acceptance criteria

- `GET /api/memory-reviews` returns the signed-in account's active stale, duplicate, and possible-conflict items, a weekly digest count summary, and the Monday week start.
- Stale items come from active entries whose `reviewBy` is at or before the current time.
- Duplicate items pair active entries with the same normalized statement after case, punctuation, and leading-article normalization.
- Conflict items pair active entries with the same leading subject tokens and different following tokens. Conflicts stay active and are flagged, not merged or resolved.
- `POST /api/memories/:id/review` sets `reviewBy` 180 days after the current time, appends a `reviewed` history snapshot, syncs `memory_index`, writes a `memory.reviewed` audit event, and returns the updated entry.
- The Memory screen shows a review panel with the week digest, stale, duplicate, and conflict items, card badges, and a `Mark reviewed` action.
- Memory mutations refresh the review panel. Cross-account requests return `403`; missing sessions return `401`; missing or untrusted origins return `403 Invalid origin`.

## Files and interfaces

- `packages/shared/src/index.ts` — review kind, item, counts, and response schemas; `reviewed` history action; deterministic `buildMemoryReviewResponse` helper.
- `packages/shared/src/index.test.ts` — review contracts and helper cases.
- `apps/api/src/memory.ts` — `GET /api/memory-reviews` and `POST /api/memories/:id/review`.
- `apps/api/src/memory.test.ts` — stale, duplicate, conflict, resolution, ownership, origin, and review-date tests.
- `apps/web/src/lib/memoryApi.ts` — `getMemoryReviews` and `reviewMemory` calls.
- `apps/web/src/pages/MemoryPage.tsx` — review panel, weekly digest, card flags, and `Mark reviewed` action.
- `apps/web/src/styles/app.css` — review panel and badge styles.
- `apps/web/e2e/mockApi.ts` and `apps/web/e2e/smoke.spec.ts` — mock review endpoints and WebKit review flow.
- `evals/cases/minimum.json`, `evals/run.mjs`, and `evals/README.md` — conflict and stale review coverage.
- `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `docs/plan.md`, and `ROADMAP.md` — current state and contracts.

## Data and security notes

- Every review read uses only the signed-in account's vault. Every review mutation uses the signed-in account, checks memory ownership, and requires a trusted `Origin`.
- The queue is derived from canonical active entries at read time. No review rows are stored in `memory_reviews`, and detection never changes memory text or status.
- Duplicate and conflict items include only the account's active entries. Deleted entries stop appearing in the queue.
- `POST /api/memories/:id/review` rejects a deleted entry with `409 MEMORY_NOT_ACTIVE`. It writes no memory text to audit metadata.
- Detection is deterministic and uses Unicode letters and numbers. It flags suspected conflicts for user review instead of deciding which statement is correct.

## Test cases

- Shared schema validates review response counts, item kinds, and weekly shape; rejects invalid counts or kinds.
- Stale entry appears at or before `reviewBy`, disappears after `reviewBy` is extended, and `Mark reviewed` writes a `reviewed` history snapshot, audit event, and new review date.
- Duplicate normalized statements with different casing or punctuation pair once. Exact idempotent saves still return the existing memory.
- Conflicting statements with the same subject and different values are flagged and both stay active. Editing or deleting one removes the conflict from the queue.
- Review queue counts match review items, week start is Monday UTC, and deleted or forgotten entries are excluded.
- Cross-account review reads stay isolated; cross-account review mutation returns `403`; missing sessions return `401`; untrusted origins return `403`; deleted entries return `409`.
- WebKit smoke test shows the weekly digest, stale, duplicate, and conflict items, marks a stale memory reviewed, and shows conflict removal after deleting one memory.
- Desktop and phone rendered checks show the review panel and Memory list.

## Exit check

```bash
pnpm --filter @refrisson/shared test
pnpm --filter @refrisson/api exec vitest run src/memory.test.ts
pnpm check
pnpm eval
pnpm e2e
```

## Manual test plan

1. Start the shared development profile from the feature worktree:

   ```bash
   pnpm dev
   ```

   Expected: the API listens on `http://localhost:3000`, Vite listens on `http://localhost:5173`, and the shared `.env.dev` and `data/dev` paths print.

2. Open `http://localhost:5173/memory` and sign in. Create two conflicting memories from chat:
   - `The garden fence paint is sage green.`
   - `The garden fence paint is navy blue.`

   Expected: the Memory review panel shows one conflict and both active memory cards show a `Conflict` badge.

3. Confirm the facts stay unchanged:

   ```bash
   vault_file="$(find "$(dirname "$(git rev-parse --git-common-dir)")/data/dev/vaults" -name MEMORY.md -print -quit)"
   printf '%s\n' "$vault_file"
   grep -E 'garden fence paint' "$vault_file"
   ```

   Expected: both rows for the garden fence paint stay `active` in the printed `MEMORY.md` path.

4. In `/memory`, select `Edit` on the navy memory, change it to `The shed door paint is navy blue.`, and select `Save`.

   Expected: the conflict item leaves the review panel and the digest conflict count is `0`.

5. For the stale check, set a past review date in one active `MEMORY.md` row:

   ```bash
   vault_file="$(find "$(dirname "$(git rev-parse --git-common-dir)")/data/dev/vaults" -name MEMORY.md -print -quit)"
   node -e 'const fs=require("node:fs"); const file=process.argv[1]; const lines=fs.readFileSync(file,"utf8").split("\n"); fs.writeFileSync(file,lines.map((line)=>{ if(!line.includes("garden fence paint")) return line; const cells=line.split("|"); cells[10]=" 2026-01-01T00:00:00.000Z "; return cells.join("|"); }).join("\n"));' "$vault_file"
   grep -E 'garden fence paint' "$vault_file"
   ```

   Refresh `http://localhost:5173/memory`.

   Expected: the edited memory appears as stale in the review panel with a `Stale` badge. Select `Mark reviewed`.

   Expected: the stale item disappears, the memory shows a review date about 180 days ahead, and `memory.reviewed` appears in the Settings audit log.

6. Check automated coverage:

   ```bash
   pnpm --filter @refrisson/shared test
   pnpm --filter @refrisson/api exec vitest run src/memory.test.ts
   pnpm check
   pnpm eval
   pnpm e2e
   ```

   Expected: all commands pass.

Automated coverage: shared schema and detection tests, API review tests, eval mapping for conflict and stale cases, and WebKit smoke coverage. Rendered desktop and phone checks cover the review panel and Memory list.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
