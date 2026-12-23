# M5 T5.1 - Backup and restore scripts

## Goal

Add tested operator backup and restore commands for the full Refrisson data set. A backup contains a consistent SQLite snapshot and the account vaults. The archive is encrypted with a 32-byte key from `BACKUP_KEY`. The restore command validates the archive before it writes target data and supports a clean-host drill.

## Non-goals

- Scheduled backups, retention, or remote storage.
- Backup encryption key rotation.
- Restoring while the app is running.
- Schema downgrades. The app runs normal startup migrations after restore.
- Account export and import changes.

## Acceptance criteria

- `pnpm backup -- <archive>` writes one encrypted archive with mode `0600` and refuses to overwrite an existing file.
- The backup reads `DATA_DIR`, `DATABASE_PATH`, and `VAULT_ROOT` through `loadDataConfig`.
- The SQLite snapshot uses the SQLite online backup API and includes committed WAL data.
- The archive contains `manifest.json`, `refrisson.sqlite`, and `vaults/`.
- The archive uses AES-256-GCM with `BACKUP_KEY`, a random nonce, and header authenticated data.
- `pnpm restore -- <archive>` restores `refrisson.sqlite` and `vaults/` to the configured paths with private permissions.
- Restore refuses a non-empty target unless `--force` is set.
- Restore removes stale SQLite `-wal`, `-shm`, and `-journal` sidecars before it places the restored database.
- Wrong key, tampered archive, truncated archive, invalid manifest, unexpected top-level entries, and symlinks fail without changing target data.
- The restore checks SQLite integrity before it replaces target data.
- Neither command prints `BACKUP_KEY`, plaintext vault content, or database content.
- A clean-host restore drill restores account data and starts the app against the restored data directory.
- Docs, command table, roadmap, and plan status match the commands.

## Files and interfaces

- `apps/api/src/backup.ts` - `loadBackupKey`, `createBackup`, `restoreBackup`, archive format helpers.
- `apps/api/src/backup-cli.ts` - `pnpm --filter @refrisson/api backup -- <archive>`.
- `apps/api/src/restore-cli.ts` - `pnpm --filter @refrisson/api restore -- <archive> [--force]`.
- `apps/api/src/backup.test.ts` - backup and restore integration tests.
- `apps/api/package.json`, `package.json` - add `backup` and `restore` scripts.
- `AGENTS.md` - add commands and remove the "do not exist yet" note for backup and restore.
- `docs/deployment.md` - backup and restore runbook plus clean-host drill.
- `docs/security.md`, `docs/testing.md`, `docs/architecture.md`, `README.md` - backup behavior and test list.
- `ROADMAP.md`, `docs/plan.md` - M5 T5.1 status.

## Data and security notes

- `BACKUP_KEY` must be base64 for 32 bytes. Both commands fail when it is missing or invalid. The key is never printed.
- Archive format: 20-byte magic `REFRISSON-BACKUP-V1\n`, 12-byte nonce, AES-256-GCM ciphertext, 16-byte tag. The magic and nonce are authenticated data.
- Plaintext inside the encrypted stream is a gzip tar archive. The tar contains only `manifest.json`, `refrisson.sqlite`, and `vaults/`.
- Backup uses a temporary directory with mode `0700` and removes it in `finally`.
- Backup reads the SQLite database with `openDatabase` and `sqlite.backup` to get a standalone snapshot. It does not apply migrations.
- Vault copy rejects symlinks. Restore rejects symlinks and unexpected file types.
- Restore extracts into a temporary directory on the target data filesystem, validates the manifest and tree, runs `PRAGMA integrity_check`, then moves the database and vault root into place. It cleans the temporary directory on failure.
- Existing target database and vault remain untouched on validation failure. `--force` removes existing database files and vault root only after validation succeeds.
- Restored database files use mode `0600`; vault directories use `0700`; vault files use `0600`.

## Test cases

- Backup from a live WAL database includes committed rows and creates a mode `0600` archive with no plaintext marker.
- Restore into a fresh data directory restores database rows, vault files, and private permissions.
- Wrong key fails before target changes.
- Tampered ciphertext fails before target changes.
- Truncated archive fails before target changes.
- Restore refuses an existing database or vault without `--force`.
- Restore with `--force` replaces existing database and vault data and removes stale SQLite sidecars.
- Backup rejects a missing database, missing vault root, invalid `BACKUP_KEY`, existing archive path, and vault symlink.
- Invalid manifest and unexpected top-level entries fail before target changes.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm check
pnpm --filter @refrisson/api exec vitest run src/backup.test.ts
```

## Manual test plan

1. Build the API and create temporary directories and a backup key:

```bash
cd /home/talon/Code/active/refrisson-m5-backup-restore
pnpm build
export BACKUP_KEY="$(openssl rand -base64 32)"
export BACKUP_DIR="$(mktemp -d)"
export SOURCE_DATA="$(mktemp -d)"
export RESTORE_DATA="$(mktemp -d)"
export APP_ORIGIN=http://localhost:3000
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
export PORT=3100
```

2. Start the source server and add one database row and one vault file:

```bash
DATA_DIR="$SOURCE_DATA" node apps/api/dist/index.js >"$SOURCE_DATA/server.log" 2>&1 &
export SERVER_PID=$!
for i in $(seq 1 50); do curl -fsS http://127.0.0.1:3100/api/health >/dev/null && break; sleep 0.2; done
node - <<'NODE'
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(`${process.env.SOURCE_DATA}/refrisson.sqlite`);
const now = Math.floor(Date.now() / 1000);
db.prepare("insert into users (id, name, email, email_verified, created_at, updated_at) values (?, ?, ?, 1, ?, ?)").run(
  "manual-user",
  "Manual User",
  "manual@example.test",
  now,
  now,
);
db.close();
NODE
mkdir -p "$SOURCE_DATA/vaults/manual-user"
printf 'manual backup marker\n' > "$SOURCE_DATA/vaults/manual-user/MEMORY.md"
chmod 700 "$SOURCE_DATA/vaults/manual-user"
chmod 600 "$SOURCE_DATA/vaults/manual-user/MEMORY.md"
```

3. Create the encrypted backup while the source server is still running:

```bash
DATA_DIR="$SOURCE_DATA" pnpm backup -- "$BACKUP_DIR/backup.rbk"
stat -c '%a %s' "$BACKUP_DIR/backup.rbk"
grep -a -c 'manual backup marker' "$BACKUP_DIR/backup.rbk" || true
```

Expected: the backup command reports the archive path and database/vault counts. `stat` shows mode `600` and a non-zero size. `grep` prints `0`.

Stop the source server before you replace or start another server on port `3100`:

```bash
kill "$SERVER_PID"
wait "$SERVER_PID" 2>/dev/null || true
unset SERVER_PID
```

4. Restore into the fresh `RESTORE_DATA` directory and verify the data:

```bash
DATA_DIR="$RESTORE_DATA" pnpm restore -- "$BACKUP_DIR/backup.rbk"
DATA_DIR="$RESTORE_DATA" node - <<'NODE'
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(`${process.env.RESTORE_DATA}/refrisson.sqlite`);
console.log(db.prepare("select id, name from users").all());
console.log(db.prepare("pragma integrity_check").get());
db.close();
NODE
cat "$RESTORE_DATA/vaults/manual-user/MEMORY.md"
stat -c '%a' "$RESTORE_DATA/refrisson.sqlite" "$RESTORE_DATA/vaults/manual-user" "$RESTORE_DATA/vaults/manual-user/MEMORY.md"
```

Expected: the query prints the `manual-user` row, `integrity_check` prints `ok`, the vault file prints `manual backup marker`, and the modes are `600`, `700`, and `600`.

5. Start the app against the restored data:

```bash
DATA_DIR="$RESTORE_DATA" node apps/api/dist/index.js >"$RESTORE_DATA/server.log" 2>&1 &
export RESTORED_PID=$!
for i in $(seq 1 50); do curl -fsS http://127.0.0.1:3100/api/health >/dev/null && break; sleep 0.2; done
curl -fsS http://127.0.0.1:3100/api/health
```

Expected: `/api/health` returns `{"status":"ok","service":"refrisson-api"}`.

6. Check wrong-key rejection into another empty directory:

```bash
export WRONG_DATA="$(mktemp -d)"
set +e
DATA_DIR="$WRONG_DATA" BACKUP_KEY="$(openssl rand -base64 32)" pnpm restore -- "$BACKUP_DIR/backup.rbk" \
  >"$WRONG_DATA/restore.log" 2>&1
code=$?
set -e
grep -q "could not be decrypted" "$WRONG_DATA/restore.log"
echo "exit=$code (expected non-zero)"
test "$code" -ne 0
test ! -e "$WRONG_DATA/refrisson.sqlite" && echo "target clean"
```

Expected: restore fails, the log contains a decrypt error without key material, `exit=1` is expected, and `target clean` prints. The raw `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL` line is expected for this wrong-key check.

7. Cleanup:

```bash
kill "${SERVER_PID:-}" "${RESTORED_PID:-}" 2>/dev/null || true
wait "${SERVER_PID:-}" 2>/dev/null || true
wait "${RESTORED_PID:-}" 2>/dev/null || true
rm -rf "$BACKUP_DIR" "$SOURCE_DATA" "$RESTORE_DATA" "$WRONG_DATA"
unset BACKUP_KEY BACKUP_DIR SOURCE_DATA RESTORE_DATA WRONG_DATA APP_ORIGIN BETTER_AUTH_SECRET CREDENTIAL_MASTER_KEY PORT SERVER_PID RESTORED_PID
```

Automated tests cover WAL consistency, encryption, wrong key, tamper, truncation, manifest/tree validation, permissions, symlink rejection, `--force`, and stale sidecar removal.

## Handoff

1. The agent runs the exit checks in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
