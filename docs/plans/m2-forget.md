# M2 T2.2 - Forget flow, audit log UI, and remember/forget eval coverage

## Goal

Let an account permanently forget a memory from the Memory screen. Forgetting stops assistant recall, removes the memory from `MEMORY.md`, the derived index, and memory history, and writes a `memory.forgotten` audit event. Add a read-only audit log panel in Settings. Expand remember, recall, and forget test coverage.

## Non-goals

- Review queue, digest, conflict detection, and stale review. T2.3 owns them.
- Answer provenance panels and feedback actions. T2.4 owns them.
- Incognito UI and full history behavior. T2.5 owns them.
- Export, import, account deletion, and audit events for those actions. T2.9 and T3.6 own them.
- Schema migrations or new dependencies.
- Erasing conversation messages that were the original memory source. Those messages stay part of chat history.

## Acceptance criteria

- `POST /api/memories/:id/forget` requires a session and trusted `Origin`.
- The route returns `403` for another account's memory ID and `404` for an unknown ID.
- The route is idempotent for the same account. A repeated forget returns `200` without a new audit row.
- Forgetting removes the entry row from `MEMORY.md`, removes its `memory_index` row, removes its history events from `memory/YYYY-MM-DD.md`, and writes one `memory.forgotten` audit event with no memory text in metadata.
- Later assistant turns do not receive a forgotten memory.
- The Memory screen shows `Forget` with an inline confirmation on active and deleted cards. Success shows `Memory forgotten.` and removes the card from the list.
- The chat memory proposal card uses `Forget` for dismissal, matching the isolation treatment in the design system.
- Settings shows a read-only Audit log panel with recent account events, loading, empty, error, and refresh states. It shows no memory text or credential secrets.
- `GET /api/audit-events` returns only the signed-in account events, newest first, parsed metadata, and a bounded `limit`.
- `pnpm eval` covers save, recall, delete, restore, forget, audit, and recall stop.

## Files and interfaces

Shared contracts in `packages/shared/src/index.ts`:

- `memoryForgetResponseSchema` validates `{ ok: true }`.
- `auditEventSchema` validates `id`, `action`, `targetType`, `targetId`, `metadata`, and `createdAt`.
- `auditListQuerySchema` validates `limit` from 1 to 100 with default 50.
- `auditListResponseSchema` validates `{ events }`.

API:

- `apps/api/src/memory.ts` adds `POST /api/memories/:id/forget` and scrubs history files while holding the per-account memory lock.
- `apps/api/src/audit.ts` adds `GET /api/audit-events`. It requires a session and filters by `user_id`.
- `apps/api/src/app.ts`, `apps/api/src/index.ts`, and `apps/api/src/test/support.ts` register the audit route.
- Tests: `apps/api/src/audit.test.ts`, `apps/api/src/memory.test.ts`, and shared contract tests.

Web:

- `apps/web/src/lib/memoryApi.ts` adds `forgetMemory`.
- `apps/web/src/lib/settingsApi.ts` adds `listAuditEvents`.
- `apps/web/src/components/SettingsAuditPanel.tsx` renders recent events.
- `apps/web/src/pages/SettingsPage.tsx` mounts the audit panel.
- `apps/web/src/pages/MemoryPage.tsx` adds Forget actions and confirmation.
- `apps/web/src/components/AssistantTurn.tsx` labels proposal dismissal as `Forget` with danger treatment.
- `apps/web/e2e/mockApi.ts` and `apps/web/e2e/smoke.spec.ts` cover forget and the audit panel.

## Data and security notes

- Every memory route filters by the signed-in account. Cross-account memory IDs return `403` while the resource exists.
- Forget writes the vault file first, then syncs the index, then removes history events, then writes the audit event. The memory lock prevents concurrent updates.
- Audit metadata stays `{}` for memory actions. Memory text never enters audit rows.
- `GET /api/audit-events` uses the session account ID and never accepts an account ID from the client.
- The audit panel renders plain text only. Raw Markdown and HTML stay disabled.
- A repeated forget returns success only when the same account already has the `memory.forgotten` audit event for that ID.

## Test cases

- Shared contracts accept forget and audit shapes and reject invalid limits and metadata.
- `POST /api/memories/:id/forget` removes the canonical row, index row, and history snapshots; writes `memory.forgotten`; returns `ok`; and is idempotent.
- Forget authorization covers missing session `401`, missing or untrusted origin `403 Invalid origin`, wrong account `403`, and unknown ID `404`.
- A later assistant request omits forgotten memory text. A restored memory is included again.
- Audit route tests cover session requirement, limit validation, newest-first order, metadata parsing, account isolation, and absent memory text.
- WebKit smoke tests cover the Memory Forget confirmation and the Settings audit panel.
- `pnpm eval` runs the remember-recall-forget test mapping.

## Exit check

```bash
pnpm --filter @refrisson/shared test
pnpm --filter @refrisson/api test -- src/memory.test.ts src/audit.test.ts
pnpm check
pnpm eval
pnpm e2e
```

## Manual test plan

1. Start the shared development profile and app:

```bash
cd /home/talon/Code/active/refrisson-forget
pnpm dev
```

Expected: the API listens on `http://localhost:3000`, Vite listens on `http://localhost:5173`, and the command prints the shared `.env.dev` and `data/dev` paths.

2. Open `http://localhost:5173`. Sign in or complete `/setup`. Add an `opencode-go` credential in Settings if none exists.

3. In Chat, send `The spare key hides under the blue pot.` and select `Remember this`, then `Save memory`.

4. Open `http://localhost:5173/memory`. Expected: the spare key memory appears in the Active list.

5. Select `Forget` on the card, then select `Forget` again in the confirmation.

Expected: the card leaves the list, the message `Memory forgotten.` appears, and the Deleted tab does not contain the card.

6. Inspect the canonical file and history files:

```bash
find "$(dirname "$(git rev-parse --git-common-dir)")/data/dev/vaults" -name 'MEMORY.md' -exec grep -H "spare key" {} \;
find "$(dirname "$(git rev-parse --git-common-dir)")/data/dev/vaults" -path '*/memory/*.md' -exec grep -H "spare key" {} \;
```

Expected: both commands print no match lines.

7. Open `http://localhost:5173/settings` and find the Audit log panel.

Expected: a row reads `Forgot memory` with a recent time. It does not show memory text or credentials.

8. In Chat, send `Where is the spare key?`. Expected: the reply does not claim the key is under the blue pot.

9. Stop `pnpm dev` with Ctrl-C. Keep the shared profile for later work. Reset it only if needed:

```bash
rm -f "$(dirname "$(git rev-parse --git-common-dir)")/.env.dev"
rm -rf "$(dirname "$(git rev-parse --git-common-dir)")/data/dev"
```

Automated coverage verifies the forget route, history scrub, audit rows, recall stop, audit API isolation, shared contracts, WebKit forget flow, and Settings audit panel.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
