# M3 T3.1 - Credential lifecycle hardening and key rotation

## Goal

Harden the provider credential lifecycle: support master-key rotation across versions, expose a safe operator rotation command, preserve metadata and audit behavior, and prove stored data and logs contain no plaintext credential.

## Non-goals

- Settings UI changes beyond the existing credential list and audit label.
- Provider adapter changes (T3.2) or usage tracking (T3.3).
- Automatic rotation on a background timer.
- Shared instance-wide credentials.

## Acceptance criteria

- New and replaced credentials encrypt with `CREDENTIAL_MASTER_KEY` and `CREDENTIAL_KEY_VERSION`.
- Stored credentials encrypted with an older key version decrypt while the old key is listed in `CREDENTIAL_PREVIOUS_MASTER_KEYS`.
- Credential test and provider call paths update `lastUsedAt` and never return or log the plaintext.
- `pnpm --filter @refrisson/api credential:rotate` re-encrypts every stored credential to the current key version in one transaction.
- Rotation preserves ID, account, provider, last four characters, created time, and last-used time.
- Rotation skips records already at the current key version and writes one `credential.rotated` audit event per rotated record with the provider name only.
- Rotation rolls back all updates if any record cannot be decrypted.
- Config rejects malformed previous key maps, invalid key versions, current-version duplicates, and bad keys without exposing values.
- Credential row dumps, raw SQLite bytes, audit rows, errors, and logs contain no plaintext credential after rotation.
- Existing cross-account and origin checks still apply.

## Files and interfaces

- `apps/api/src/config.ts` - add `previousMasterKeys` to `CredentialConfig` and parse `CREDENTIAL_PREVIOUS_MASTER_KEYS`.
- `apps/api/src/credential-crypto.ts` - add `decryptCredentialWithConfig` for keyring selection by record version.
- `apps/api/src/credentials.ts` - use the keyring for test decryption; export `rotateProviderCredentials`.
- `apps/api/src/provider-call.ts` - use the keyring for provider calls.
- `apps/api/src/credential-cli.ts` - operator rotation command.
- `apps/api/src/test/support.ts` - default previous key map in test harness config.
- `apps/api/src/credential-crypto.test.ts`, `apps/api/src/credentials.test.ts`, `apps/api/src/provider-call.test.ts` - lifecycle, rotation, and leak tests.
- `apps/web/src/components/SettingsAuditPanel.tsx`, `apps/web/src/components/SettingsCredentialsPanel.tsx` - rotation audit label and key-version display.
- `apps/web/e2e/smoke.spec.ts` - settings key-version check.
- `apps/api/package.json`, `AGENTS.md` - rotation command.
- `deploy/.env.example`, `deploy/docker-compose.yml`, `docs/deployment.md`, `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `README.md` - configuration, procedure, and test records.
- `ROADMAP.md`, `docs/plan.md` - status updates.

## Data and security notes

- `CREDENTIAL_PREVIOUS_MASTER_KEYS` is optional JSON: an object from positive integer version to base64 32-byte key. It must not include the current `CREDENTIAL_KEY_VERSION`.
- Key selection uses the stored record version. A record encrypted with a missing version fails without a fallback to another key.
- Rotation runs all reads, decrypts, encrypts, updates, and audits in one SQLite transaction.
- Rotation requires database and environment access only. No HTTP route exposes bulk rotation.
- Audit metadata stores only the provider name. Errors and CLI output omit key material and credential text.
- Existing per-account ownership, session, trusted-origin, and AES-256-GCM AAD rules remain unchanged.

## Test cases

- Config parses default and explicit previous key maps; rejects malformed JSON, arrays, non-positive or non-integer versions, current-version duplicates, non-string values, and bad keys.
- Keyring decrypts current-version records with the current key, older records with their matching previous key, and rejects a missing version.
- Credential test route decrypts a version-1 record under a version-2 config using the previous key, updates `lastUsedAt`, and returns metadata only.
- Provider call path decrypts a version-1 record under a version-2 config using the previous key, sends the secret only to the provider, and updates `lastUsedAt`.
- Rotation re-encrypts records for two accounts from version 1 to version 2, preserves metadata, writes per-account provider-only audit rows, and is idempotent on a second run.
- Rotation with an unreadable record fails atomically, leaving every row and audit log unchanged.
- After rotation, database rows, raw SQLite bytes, audit rows, responses, and console logs contain no plaintext credential.
- Existing add, list, replace, delete, unauthorized, untrusted origin, and cross-account tests still pass.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm check
pnpm --filter @refrisson/api test -- src/credential-crypto.test.ts src/credentials.test.ts src/provider-call.test.ts
pnpm e2e
```

## Manual test plan

1. Build and start a temporary instance with version-1 credentials:

```bash
cd /home/talon/Code/active/refrisson-m3-credential-lifecycle
pnpm build
export TEST_DATA_DIR="$(mktemp -d)"
export DATA_DIR="$TEST_DATA_DIR"
export APP_ORIGIN=http://localhost:3000
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
export CREDENTIAL_KEY_VERSION=1
unset CREDENTIAL_PREVIOUS_MASTER_KEYS
node apps/api/dist/index.js >"$TEST_DATA_DIR/server.log" 2>&1 &
export SERVER_PID=$!
```

2. Open `http://localhost:3000/setup` in a browser and create the first account with a passkey. Open Settings, expand Provider credentials, enter Provider `test-provider` and API key `manual-credential-key-1234`, then save. Expected: the list shows `test-provider`, `•••• 1234`, `Key v1`, and `Last used Never`. No plaintext key appears in the page source or browser storage.

3. Stop the server and rotate to version 2 while keeping version 1 available:

```bash
kill "$SERVER_PID"
wait "$SERVER_PID" 2>/dev/null || true
export OLD_KEY="$CREDENTIAL_MASTER_KEY"
export NEW_KEY="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$NEW_KEY"
export CREDENTIAL_KEY_VERSION=2
export CREDENTIAL_PREVIOUS_MASTER_KEYS="{\"1\":\"$OLD_KEY\"}"
pnpm --filter @refrisson/api credential:rotate
```

Expected output:

```text
Rotated 1 credential(s) to key version 2.
Unchanged 0 credential(s) already at the current key version.
Database: <TEST_DATA_DIR>/refrisson.sqlite
```

Run the same command again and expect `Rotated 0 credential(s) to key version 2.` and `Unchanged 1 credential(s)`. Start the server again with `node apps/api/dist/index.js >"$TEST_DATA_DIR/server.log" 2>&1 & export SERVER_PID=$!`, open Settings, and expand Audit log. Expected: the credential shows `Key v2` and `•••• 1234`, and the audit log shows `Rotated a credential` with `test-provider`.

4. Stop the server, remove the old key from the environment, and start again:

```bash
kill "$SERVER_PID"
wait "$SERVER_PID" 2>/dev/null || true
unset CREDENTIAL_PREVIOUS_MASTER_KEYS
node apps/api/dist/index.js >"$TEST_DATA_DIR/server.log" 2>&1 &
export SERVER_PID=$!
```

Open Settings and click Test on `test-provider`. Expected: the API returns `503` with `Provider test is not configured` because decrypting the version-2 credential succeeded and no provider base URL is configured. If it returns `Credential cannot be read`, rotation failed.

5. Cleanup:

```bash
kill "$SERVER_PID" 2>/dev/null || true
rm -rf "$TEST_DATA_DIR"
unset TEST_DATA_DIR CREDENTIAL_MASTER_KEY CREDENTIAL_KEY_VERSION CREDENTIAL_PREVIOUS_MASTER_KEYS OLD_KEY NEW_KEY DATA_DIR APP_ORIGIN BETTER_AUTH_SECRET SERVER_PID
```

Automated tests cover config validation, keyring decryption, test and provider-call paths, rotation atomicity and metadata preservation, audit rows, key-version display, and dump/log leak checks.

## Handoff

1. The agent runs the exit checks in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
