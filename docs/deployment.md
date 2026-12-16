# Deployment runbook (M0 preview)

This runbook covers the bootstrap container. Auth, data storage, and push are not wired yet.

## Build and run with Docker Compose

From the repository root:

```bash
cp deploy/.env.example deploy/.env
docker compose --env-file deploy/.env -f deploy/docker-compose.yml up --build -d
curl http://127.0.0.1:3000/api/health
```

The container serves the built PWA and the API on port `3000`.
The Compose file binds the port to `127.0.0.1` by default.
The `refrisson-data` volume is mounted at `/data`. The app does not write to it yet.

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
Set `X-Forwarded-Proto: https` from the proxy when request scheme checks arrive with sessions.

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

## Data files

`DATA_DIR` holds `refrisson.sqlite` with its WAL sidecar files and the `vaults/` directory. `DATABASE_PATH` and `VAULT_ROOT` can override those paths. Keep both paths on local disk.

## Backups

Backups are not implemented in M0. Before production use, add a backup and restore drill in M5.
Back up the full data volume and the future SQLite database file. Test a restore on a clean host.

## Updates

1. Pull the new source.
2. Run `pnpm check` and `pnpm e2e` locally, or wait for CI.
3. Run `docker compose --env-file deploy/.env -f deploy/docker-compose.yml up --build -d`.
4. Check `/api/health` and open the app in a browser tab.

Keep the HTTPS hostname stable across updates. A hostname change invalidates passkeys.
