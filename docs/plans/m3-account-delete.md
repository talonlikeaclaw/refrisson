# M3 T3.5/T3.6 - Account export audit and account deletion

Status: in progress on `feat/m3-account-delete`.

## Goal

Complete the account lifecycle audit and deletion flow:

- Memory and account exports write bounded audit events without data content.
- `DELETE /api/account` permanently deletes the signed-in account after an explicit confirmation body and trusted `Origin`.
- Account deletion removes owner-scoped database rows, audit history, associated invites, the account vault, active turns, and incognito memory.
- Deletion writes one account-free `account.deleted` audit marker with a null user ID.
- Settings shows a danger-zone delete action with slide-to-confirm, clears browser data, and returns to sign-in.

## Non-goals

- No admin deletion of another account.
- No account recovery after deletion.
- No scheduled backups or backup restore changes.
- No account model selector work (T3.7).

## Acceptance criteria

- `GET /api/memories/export` writes one `memory.exported` audit event with the format only.
- `GET /api/account/export` writes one `account.exported` audit event with counts only.
- `DELETE /api/account` requires a session, trusted `Origin`, and `{ "confirm": "DELETE" }`.
- A successful deletion returns `{ ok: true }`, expires the session cookie, removes all owner rows, removes the account vault, and leaves other accounts and vaults intact.
- All older audit rows for the deleted account are removed. One `account.deleted` row remains with `user_id` null and no email or name.
- Active turns and incognito conversations for the deleted account are cleared.
- The Settings delete action uses the existing slide-to-confirm dialog and redirects to `/sign-in`.
- Invalid JSON, wrong confirmation, untrusted origin, and missing session return `400`, `400`, `403`, and `401`.

## Files and interfaces

- `packages/shared/src/index.ts` - `ACCOUNT_DELETE_CONFIRMATION`, `accountDeleteInputSchema`, `accountDeleteResponseSchema`.
- `apps/api/src/vault.ts` - `removeAccountVault`.
- `apps/api/src/turns.ts` - `abortUser`.
- `apps/api/src/conversations.ts` - return a `clearUserState` account cleanup callback.
- `apps/api/src/app.ts`, `apps/api/src/index.ts` - wire the conversation cleanup callback to the account routes.
- `apps/api/src/export.ts` - export audit events and `DELETE /api/account`.
- `apps/api/src/test/support.ts` - no extra route option required unless the harness needs cleanup wiring.
- `apps/web/src/lib/exportApi.ts` - `deleteAccount`.
- `apps/web/src/components/SettingsDeleteAccountPanel.tsx` - delete panel with slide confirmation.
- `apps/web/src/components/SettingsAuditPanel.tsx` - export event labels.
- `apps/web/src/pages/SettingsPage.tsx` - mount the delete panel.
- `apps/web/src/pages/PrivacyPage.tsx` - describe account deletion.
- `apps/web/e2e/mockApi.ts`, `apps/web/e2e/smoke.spec.ts` - mock delete endpoint and WebKit delete flow.
- Tests: `apps/api/src/account.test.ts`, `apps/api/src/vault.test.ts`, `apps/api/src/export.test.ts`, `packages/shared/src/index.test.ts`.
- Docs: `README.md`, `ROADMAP.md`, `docs/plan.md`, `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `AGENTS.md`.

## Data and security notes

- No schema change. The existing `audit_events.user_id` foreign key already permits `NULL`.
- Delete old owner audit rows before deleting `users`, then insert the final marker with `user_id = NULL`.
- Delete invites created by or used by the deleted account so invite email data does not remain.
- Account deletion uses the existing per-account memory and notes locks.
- `removeAccountVault` validates the account ID and rejects symlink vault paths.
- No secret, memory text, note text, email, or profile name enters audit metadata.
- The delete route never accepts a target account ID. It deletes only the session account.

## Test cases

- Export JSON, Markdown, and account archive write audit events with no exported content.
- Delete removes owner rows from all account-owned tables, removes the vault, removes owner audit history, leaves one `account.deleted` marker, and leaves another account untouched.
- Invalid confirmation, malformed JSON, untrusted origin, and missing session are rejected without deleting data.
- Deleted session cookie cannot access protected routes.
- Vault removal deletes files, tolerates a missing vault, and rejects a symlink vault.
- WebKit smoke opens Settings, cancels deletion, confirms deletion with the slider, sees `/sign-in`, and verifies local storage is cleared.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm check
pnpm --filter @refrisson/api test -- src/account.test.ts src/export.test.ts src/vault.test.ts
pnpm --filter @refrisson/web exec playwright test -g "settings|delete account"
```

## Manual test plan

1. Build and start the slice app with a temporary data directory:

```bash
cd /home/talon/Code/active/refrisson-m3-account-delete
pnpm build
export TEST_DATA_DIR="$(mktemp -d)"
export DATA_DIR="$TEST_DATA_DIR"
export HOST=127.0.0.1
export PORT=3240
export APP_ORIGIN=http://localhost:3240
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
node apps/api/dist/index.js >"$TEST_DATA_DIR/server.log" 2>&1 &
export SERVER_PID=$!
```

2. Open `http://localhost:3240/setup`, create two accounts, add a memory and a note to the first account, then open Settings.

3. Choose `Full account export` and confirm the JSON download contains the memory, note, conversations, and audit events, and contains no provider credential.

4. Expand Audit log and confirm `Exported account data` appears after the export.

5. In the Delete account panel, choose `Delete account`, cancel the dialog, and confirm the account remains signed in. Choose `Delete account` again and slide to confirm.

6. Expected: the browser goes to `/sign-in`, the first account cannot sign in again, and the second account still signs in with its own data. Confirm the server data directory no longer has `vaults/<firstAccountId>`.

7. Test API guards:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE http://localhost:3240/api/account
```

Expected: `401`.

8. Cleanup:

```bash
kill "$SERVER_PID" 2>/dev/null || true
unset TEST_DATA_DIR DATA_DIR HOST PORT APP_ORIGIN BETTER_AUTH_SECRET CREDENTIAL_MASTER_KEY SERVER_PID
rm -rf "$TEST_DATA_DIR"
```

Automated tests cover account deletion cleanup, audit events, validation, isolation, vault removal, and the WebKit confirmation flow.

## Handoff

1. The agent runs the exit check in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, checks and results, open risks, and the manual test plan above.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
