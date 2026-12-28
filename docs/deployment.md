# Deployment runbook

This runbook covers the v0.1.0 release candidate: the container, SQLite data volume, first-account setup, invite-only Better Auth onboarding, provider credentials and defaults, search provider settings, backups and restores, PWA deployment, and updates. The app includes chat with cited web search, memory, notes, settings, audit log, account export and deletion, offline shell, install onboarding, and app shortcuts. Push notification delivery is deferred after v0.1.0.

## Build and run with Docker Compose

From the repository root:

```bash
cp deploy/.env.example deploy/.env
# Set APP_ORIGIN to the exact public HTTPS origin in deploy/.env.
# Set BETTER_AUTH_SECRET to at least 32 characters, for example:
openssl rand -base64 32
# Set CREDENTIAL_MASTER_KEY to a base64-encoded 32-byte key, for example:
openssl rand -base64 32
docker compose --env-file deploy/.env -f deploy/docker-compose.yml up --build -d
curl http://127.0.0.1:3000/api/health
```

Set these values in `deploy/.env` before you start the container:

- `APP_ORIGIN`: exact public origin, such as `https://assistant.example.internal`. It must match the browser origin. Do not add a path. Use a domain name, not an IP address; passkeys do not work with IP origins. For local checks use `http://localhost:3000` or `http://localhost:5173`.
- `BETTER_AUTH_SECRET`: at least 32 characters for cookie signing, invite signing, and recovery-code hashes.
- `CREDENTIAL_MASTER_KEY`: required. Base64 for 32 bytes. Use `credential:rotate` before retiring an old key.
- `CREDENTIAL_KEY_VERSION`: optional positive integer. Defaults to `1`.
- `CREDENTIAL_PREVIOUS_MASTER_KEYS`: optional JSON object from old positive integer key version to a base64-encoded 32-byte key. Keep old versions here during rotation. Do not include the current `CREDENTIAL_KEY_VERSION`.
- `DEFAULT_PROVIDER`: optional provider name. Defaults to `opencode-go`.
- `DEFAULT_MODEL`: optional model ID. Defaults to `deepseek-v4.1-flash`.
- `PROVIDER_BASE_URLS`: JSON object that maps provider names to base URLs. The credential test route calls `<baseUrl>/models` and requires an entry for that provider. For a built-in Pi provider, model requests use that provider's native transport with the base URL override. For a custom provider name, model requests use the OpenAI-compatible `<baseUrl>/chat/completions` path with the configured model ID. No provider URL is hardcoded. Do not include credentials, query strings, or hashes in the URLs.
- `MONTHLY_USAGE_CAP_TOKENS`: optional per-account global monthly token cap for the current UTC month, summed across all providers. Unset means no global cap. Use a positive integer.
- `PROVIDER_MONTHLY_USAGE_CAP_TOKENS`: optional JSON object mapping provider names to positive integer monthly token caps for the current UTC month, for example `{"opencode-go":1000000,"opencode-zen":500000}`. Each cap applies only to that provider's usage. Provider names match `PROVIDER_BASE_URLS` and `DEFAULT_PROVIDER` rules. When an account reaches either the global or the selected provider's cap, new model calls fail with `USAGE_CAP_REACHED` before credential use or network access.

To use a local OpenAI-compatible endpoint, choose a custom provider name and model ID, then set the operator configuration:

```bash
export DEFAULT_PROVIDER=local-llm
export DEFAULT_MODEL=local-model
export PROVIDER_BASE_URLS='{"local-llm":"http://127.0.0.1:11434/v1"}'
```

Each account still stores its own provider credential under the custom provider name. An empty or dummy credential can be used only when the local endpoint accepts it, because V1 requires a stored credential for every model call. The endpoint must allow the container to reach its host address. Use HTTPS when the endpoint crosses an untrusted network.

- `APP_NAME`: optional instance display name. Defaults to `Refrisson`. It is used for the version response and passkey prompts.
- `SEARCH_PROVIDER`: optional search provider name. Use `brave` or `searxng`. Defaults to `brave`.
- `SEARCH_BASE_URL`: optional search provider base URL. Brave defaults to `https://api.search.brave.com/res/v1`. SearXNG requires this value. Do not include credentials, query strings, or hashes in the URL. Brave credentials are stored in Settings; SearXNG needs no credential.
- `PASSKEY_RP_ID`: optional. Defaults to the `APP_ORIGIN` hostname. Keep it stable.
- `AUTH_TRUSTED_ORIGINS`: optional comma-separated extra exact origins.
- `AUTH_TRUSTED_PROXY_HEADERS`: set to `true` only when a trusted reverse proxy sets `X-Forwarded-*` headers.
- `AUTH_IP_ADDRESS_HEADERS`: optional comma-separated client IP headers in priority order. Defaults to `x-forwarded-for`.
- `AUTH_TRUSTED_PROXIES`: optional comma-separated proxy IPs or CIDRs for a multi-hop `X-Forwarded-For` chain. Use the actual proxy address visible to the app. A single-value header works without this value.

The container serves the built PWA and the API on port `3000`.
The Compose file binds the port to `127.0.0.1` by default.
The `refrisson-data` volume is mounted at `/data`. SQLite and account vaults use it. Migrations are bundled in the image and run at startup against the configured database. `DATABASE_PATH` and `VAULT_ROOT` override the default paths and must use container paths when set in `deploy/.env`.

Stop the service:

```bash
docker compose --env-file deploy/.env -f deploy/docker-compose.yml down
```

## HTTPS

Use HTTPS for every real deployment. Passkeys need a stable HTTPS hostname; that hostname becomes the RP ID.

Pick one option and keep the hostname stable:

- Reverse proxy on the host, such as Caddy or nginx, forwarding to `http://127.0.0.1:3000`.
- A private overlay network with HTTPS on the host or on a gateway.
- A local TLS terminator for a single machine or LAN.

Do not expose port `3000` to the public internet directly. Terminate TLS in front of the container.
Set `X-Forwarded-Proto: https` from the proxy. Set `X-Forwarded-For` to the client IP. Set `AUTH_TRUSTED_PROXY_HEADERS=true` only when the proxy is trusted and replaces client-supplied `X-Forwarded-*` headers. If the proxy appends a multi-hop `X-Forwarded-For` chain, set `AUTH_TRUSTED_PROXIES` to the proxy address or CIDR that the app sees. Without a trustworthy client IP, Better Auth rate limiting uses one shared per-path bucket.
Set `APP_ORIGIN` to the same HTTPS origin that users open in the browser. Set `PASSKEY_RP_ID` to that hostname or a parent domain of it.

Example Caddyfile for a host name:

```caddyfile
assistant.example.internal {
  reverse_proxy 127.0.0.1:3000
}
```

Replace the host name with the stable deployment hostname. Do not commit real host names or secrets.

## Health and version checks

- `GET /api/health` returns `{"status":"ok","service":"refrisson-api"}`.
- `GET /api/version` returns the app name and `APP_VERSION`.
- The Compose healthcheck calls `/api/health` every 30 seconds.

## PWA and browser behavior

- Serve the built web app and API from the same HTTPS origin. `APP_ORIGIN` must match that browser origin.
- The build generates `/manifest.webmanifest`, `/sw.js`, and `/registerSW.js`. Keep them on the app origin; no extra operator setting is needed.
- The service worker precaches the app shell only. It bypasses `/api/*` and does not cache API responses, auth data, or private account data.
- The install hint appears only in browser tabs. Settings > General > Install guide shows the same install action when the browser offers `beforeinstallprompt`.
- The manifest exposes New chat, Notes, and Memory shortcuts after install.
- Real-device install, standalone, offline, passkey, and SSE checks remain an M5 exit gate in [`pwa-checklist.md`](pwa-checklist.md).

## Data files

`DATA_DIR` holds `refrisson.sqlite` with its WAL sidecar files and the `vaults/` directory. `DATABASE_PATH` and `VAULT_ROOT` can override those paths. Keep both paths on local disk.

## v0.2 workspace host setup

v0.2 workspace file tools and command execution need a host-prepared workspace filesystem with XFS project quota. Command execution also needs a delegated cgroup v2 subtree in checkpoint 5. Compose cannot create loop devices, format XFS, enable `pquota`, or delegate cgroups by itself. Local development uses `<DATA_DIR>/workspaces` without the marker check. In deployment mode (`WORKSPACE_ROOT=/workspaces` or `WORKSPACE_REQUIRE_MOUNT_MARKER=true`), workspace file tools and `workspace_exec` verify the marker and XFS project-quota mount and fail closed when the host setup is missing.

Prepare a dedicated loopback XFS filesystem on the host. Adjust size and paths for the deployment:

```bash
sudo truncate -s 20G /var/lib/refrisson-workspace.img
sudo mkfs.xfs -m pquota /var/lib/refrisson-workspace.img
sudo mkdir -p /srv/refrisson-workspaces
sudo chown 1000:1000 /srv/refrisson-workspaces
sudo chmod 0711 /srv/refrisson-workspaces
sudo losetup --find --show /var/lib/refrisson-workspace.img
# Mount the loop device reported above with project quota enabled.
sudo mount -o pquota /dev/loopN /srv/refrisson-workspaces
sudo xfs_quota -x -c 'report -p' /srv/refrisson-workspaces
sudo install -o root -g root -m 0644 /dev/null /srv/refrisson-workspaces/.refrisson-workspace
test -f /srv/refrisson-workspaces/.refrisson-workspace
```

The workspace parent is owned by uid/gid `1000` (the app container `node` user) with execute-only traversal for other host users, so checkpoint 4 app file writes can create private `0700` account directories before the checkpoint 5 broker adds ACLs. The marker file `/srv/refrisson-workspaces/.refrisson-workspace` is created by this host setup step after the XFS mount and before Compose starts. It is the control that stops workspace tools from writing to the container root filesystem when the bind source is absent. In deployment mode (`WORKSPACE_ROOT=/workspaces` or `WORKSPACE_REQUIRE_MOUNT_MARKER=true`), the app and executor confirm the marker exists and that the filesystem reports XFS with project quota before serving any workspace operation. If it is missing or the filesystem is not XFS with project quota, file tools and command execution fail closed. Local development using `<DATA_DIR>/workspaces` skips this marker check.

Persist the loop mount across reboots with a systemd unit or an `/etc/fstab` entry such as `/var/lib/refrisson-workspace.img /srv/refrisson-workspaces xfs loop,pquota,nofail,x-systemd.before=docker.service 0 0`, then reboot and recheck `xfs_quota -x -c 'report -p'` and the marker file. The `x-systemd.before=docker.service` ordering prevents Docker from starting before the workspace mount; `nofail` keeps boot alive if the image is missing. Bind-mount `/srv/refrisson-workspaces` at `/workspaces` in the app and executor Compose services; do not use a default Docker named volume for command quotas. Checkpoint 4 enforces account workspace quota in the app under the per-account lock and persists each account's UID/GID/project ID mapping. Checkpoint 5's privileged broker or root quota helper sets the account directory project ID and project quota limit. Once set, account directories carry the persisted XFS project ID, and files created inside an account directory inherit that project ID. The app and executor processes themselves do not run with a project ID.

Checkpoint 5 adds the executor container, delegated writable cgroup v2 subtree, and broker/helper that owns account ACLs and project quota limits (`xfs_quota limit -p <projectId> 100m` on account allocation and cleanup on retirement). If the broker runs rootless, a root entrypoint step or host `chown` must establish the cgroup subtree owner before privilege drop; a rootless broker needs a root entrypoint quota helper or `workspace_exec` remains disabled. Verify memory, CPU, and pids limits and the host matrix before enabling `workspace_exec`; see ADR 0009 and the v0.2 plan for the required spikes.

## First-account setup

On a fresh data volume, open `/setup`. Enter a name and email, create a passkey, and save the recovery codes. Complete setup before public exposure and keep the bound port on loopback until the first account exists. Setup account creation is serialized, and the first account invalidates other unused invites. Setup invite creation is limited to 10 requests per minute. The `/setup` route and `/api/setup/invite` become unavailable after the first account exists.

## Create an invite

After setup, signed-in accounts create invite links from Settings. Each link works once and expires after the selected number of days. The Settings list shows invite metadata and status only; copy the link when it is created.

The invite command remains an operator fallback. Run it from the same checkout or worktree that serves the app, with the same environment values as the app. The command prints the SQLite path it used. A mismatched checkout or `DATA_DIR` writes the invite to another database, and the app rejects the invite as invalid or expired.

```bash
DATA_DIR=./data APP_ORIGIN=https://assistant.example.internal BETTER_AUTH_SECRET=<secret> \
  pnpm --filter @refrisson/api invite:create -- --email person@example.test --name Person
```

In the container, run the built command:

```bash
docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec app \
  node apps/api/dist/invite-cli.js --email person@example.test --name Person
```

The command prints a one-time `/onboarding?invite=...` URL. Send it to the invited person over a private channel. The URL is single use and expires after 7 days by default. The person opens the URL in the browser, creates a passkey, and saves the recovery codes shown once.

## Credential key rotation

Rotate the provider credential master key from the operator shell. Keep the app stopped or idle during the swap. The rotation command updates all accounts in one SQLite transaction and fails without changes if any record cannot be decrypted.

1. Generate a new key and choose a higher version. Update `CREDENTIAL_MASTER_KEY`, `CREDENTIAL_KEY_VERSION`, and `CREDENTIAL_PREVIOUS_MASTER_KEYS` in `deploy/.env` (or the service environment). Example for moving from version 1 to 2:

```bash
export OLD_KEY="<old-base64-32-byte-key>"
export NEW_KEY="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$NEW_KEY"
export CREDENTIAL_KEY_VERSION=2
export CREDENTIAL_PREVIOUS_MASTER_KEYS="{\"1\":\"$OLD_KEY\"}"
```

2. Restart the app with the new environment so it loads the new key version. Then run the rotation command against the same `DATA_DIR` and database:

```bash
pnpm --filter @refrisson/api credential:rotate
```

For the container, recreate the service with the updated `deploy/.env`, then run the built command:

```bash
docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d
docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec app \
  node apps/api/dist/credential-cli.js
```

3. Expected output reports the rotated count, the unchanged count, and the database path. Each rotated credential gets one `credential.rotated` audit event with the provider name only.
4. Run the command again and confirm it reports `Rotated 0 credential(s)`. Remove `CREDENTIAL_PREVIOUS_MASTER_KEYS` from the environment, restart the app, and confirm credential test or model calls still work. Stored credentials now use only the current key version.

## Backups

Backups contain the full SQLite database and every account vault. The database snapshot uses the SQLite online backup API, so it includes committed WAL data. The archive is a gzip tar stream encrypted with AES-256-GCM. It contains `manifest.json`, `refrisson.sqlite`, and `vaults/`.

Set `BACKUP_KEY` to base64 for 32 bytes. Generate one key and store it in a secret manager or password manager. Do not store the key next to the backups. A lost key makes the backup unrecoverable.

```bash
export BACKUP_KEY="$(openssl rand -base64 32)"
```

Run the backup from the repository root with the same `DATA_DIR`, `DATABASE_PATH`, and `VAULT_ROOT` as the app. The app can stay running during the backup.

```bash
DATA_DIR=./data pnpm backup -- ./refrisson-backup.rbk
```

The command creates the archive with mode `0600` and refuses to overwrite an existing file. Move the archive to encrypted storage. The backup is not valid until a restore works.

To restore, stop the app first. The target database and vault paths must not exist, or you must pass `--force` to replace them. Restore validates the key, archive integrity, manifest, tree layout, symlinks, and SQLite integrity before it writes the target. On `--force`, it removes stale SQLite `-wal`, `-shm`, and `-journal` sidecars.

```bash
DATA_DIR=/srv/refrisson-data pnpm restore -- ./refrisson-backup.rbk
```

Run a clean-host restore drill after each backup change. Restore into a new empty data directory or volume, start the app, and check `GET /api/health`. Confirm account rows and vault files exist before you trust the backup.

Container backups use the running app container and a temporary file inside `/data`:

```bash
export BACKUP_KEY="<base64-32-byte-key>"
docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec \
  -e BACKUP_KEY app node apps/api/dist/backup-cli.js /data/refrisson-backup.rbk
docker cp "$(docker compose --env-file deploy/.env -f deploy/docker-compose.yml ps -q app):/data/refrisson-backup.rbk" \
  ./refrisson-backup.rbk
docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec \
  app rm /data/refrisson-backup.rbk
```

For a container restore, stop the app and run the restore command with the archive mounted read-only. The archive must be readable by the container user.

```bash
docker compose --env-file deploy/.env -f deploy/docker-compose.yml stop app
docker compose --env-file deploy/.env -f deploy/docker-compose.yml run --rm --no-deps \
  -e BACKUP_KEY -v "$PWD/refrisson-backup.rbk:/backup.rbk:ro" app \
  node apps/api/dist/restore-cli.js /backup.rbk
docker compose --env-file deploy/.env -f deploy/docker-compose.yml start app
```

Add `--force` to the restore command only when you intend to replace existing data.

## Updates

1. Pull the new source.
2. Run `pnpm check` and `pnpm e2e` locally, or wait for CI.
3. Run `docker compose --env-file deploy/.env -f deploy/docker-compose.yml up --build -d`.
4. Check `/api/health` and open the app in a browser tab.

Keep the HTTPS hostname stable across updates. A hostname change invalidates passkeys.
