# Architecture

## Current state (M0 bootstrap)

The repository is a pnpm workspace:

```text
apps/web/          Vite React PWA shell and chat preview
apps/api/          Hono API and static file server
packages/shared/   Zod contracts, event types, and synthetic demo fixtures
```

The production container runs one Node 24 process. The Hono app serves `/api/*` and the built web files from `apps/web/dist`. Client routes fall back to `index.html`.

The API opens SQLite with WAL mode and applies Drizzle migrations from `apps/api/migrations` at startup. The default data root is `./data` locally and `/data` in the container. The database path is `<data>/refrisson.sqlite` and account vaults use `<data>/vaults/<userId>/`. M1 T1.1 adds the initial schema, vault directories, and atomic file writes.

The M0 API has these routes:

- `GET /api/health` — health response.
- `GET /api/version` — app name and version.
- `POST /api/demo/chat` — synthetic SSE reply for UI review. It calls no model, reads no vault, and writes no data.

Auth, SQLite, Drizzle, the Pi SDK, memory, notes, and search are not wired yet. They belong to M0 spikes and M1.

## Stack (from ADR 0001)

- **Web:** Vite, React, TypeScript, React Router, CSS custom properties, self-hosted Work Sans and JetBrains Mono.
- **API:** Node 24, Hono, Drizzle ORM (M1), SQLite WAL on local disk (M1), Pi SDK (spike S1).
- **Contracts:** Zod schemas and shared TypeScript types in `packages/shared`.
- **Tests:** Vitest and Playwright WebKit.
- **Container:** multi-stage Docker build with Node 24. The app serves on port 3000 on loopback by default.

## Request and stream flow

1. The PWA sends REST requests to `/api/*`.
2. Private responses set `Cache-Control: no-store`.
3. The message stream uses SSE. Event types are `message.delta`, `tool.start`, `tool.result`, `citation`, `memory.proposed`, `done`, and `error`.
4. The client validates each event with the shared Zod schema.
5. The M0 demo route emits `message.delta`, `citation`, `memory.proposed`, and `done` only.

## Target data model (M1)

SQLite tables:

- `users`, `auth_credentials`, `sessions`, `invites`
- `conversations`, `messages`, `message_sources`
- `notes`, `memory_index`, `memory_reviews`
- `provider_keys`, `push_subscriptions`, `jobs`, `audit_events`, `evals`

Keep nullable `space_id` and `user_id` columns where a future shared space needs them. V1 has no shared space tables.

Canonical vault files live under `data/vaults/<userId>/`:

```text
AGENTS.md
USER.md
MEMORY.md
memory/YYYY-MM-DD.md
notes/
projects/          (optional, M1+)
skills/
```

Markdown is canonical. SQLite is a rebuildable index. Write vault files atomically.

Each memory entry has an `id`, scope, text, source conversation or message, created time, updated time, status, confidence, `review_by`, privacy label, and optional epistemic label. Frontmatter stays flat.

Provider credentials use one record per account and provider: `user_id`, `provider`, ciphertext, nonce, algorithm and version, last four characters, created time, and last-used time. The server encrypts credentials with AES-256-GCM.

## API rules

- Validate every boundary with Zod.
- Filter every account-owned query by `user_id` on the server.
- Return `403` for cross-account resource access.
- Use cursor pagination and idempotency keys on sends and retries.
- Write audit events for sign-in, credential changes, memory deletes, exports, and account deletion.
- Allow only these assistant tools in V1: `note_search`, `note_read`, `note_write`, `memory_search`, `memory_get`, `memory_propose`, `web_search`, and `web_fetch`.

## Web and PWA

- `vite-plugin-pwa` generates the manifest and Workbox service worker.
- The service worker precaches the app shell only. It does not cache `/api/*` responses or auth data.
- The API sends a strict Content Security Policy and security headers.
- The install hint appears only in an iOS browser tab outside standalone mode.
- Routes: `/` Chat, `/memory` Memory, `/notes` Notes, `/settings` Settings.
- The M0 UI uses synthetic demo data and labels it.

## Deployment

One container serves the PWA and API. Docker Compose binds port `3000` to `127.0.0.1` by default. Put an HTTPS reverse proxy or private TLS terminator in front. Keep the deployment hostname stable because it becomes the passkey RP ID.

SQLite must live on local disk, not a network file system. See [`deployment.md`](deployment.md).

## Related decisions

- [`0001-workspace-and-tooling.md`](decisions/0001-workspace-and-tooling.md)
- [`0002-sqlite-driver-drizzle-fts5-wal.md`](decisions/0002-sqlite-driver-drizzle-fts5-wal.md)
- [`0003-auth-library-passkey-session-model.md`](decisions/0003-auth-library-passkey-session-model.md)
- [`0004-pi-sdk-credentials-streaming.md`](decisions/0004-pi-sdk-credentials-streaming.md)
