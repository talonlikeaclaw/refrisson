# refrisson

A private, self-hosted assistant PWA for individuals, households, or small groups. Each account gets streaming chat, cited web search, readable Markdown memory, and Markdown notes. The app installs on phone and desktop and runs on your own server.

`refrisson` keeps account data in two places: canonical Markdown files in each account's vault and SQLite rows for conversations, indexes, and app state. Model calls use the account's own provider credential. Incognito chats stay in server memory and leave no stored trace.

[![CI](https://github.com/talonlikeaclaw/refrisson/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/talonlikeaclaw/refrisson/actions/workflows/ci.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/chat-dark.webp">
  <img src="docs/assets/chat-light.webp" alt="A garden-planning chat in Refrisson with current date and time context, numbered web and memory sources, visible message timestamps, and the composer">
</picture>
<p align="center"><em>A garden-planning chat with cited web and memory sources, visible message timestamps, and the account time zone.</em></p>

## Summary

- **Private by account.** Invite-only accounts use passkey sign-in and one-time recovery codes. Every query for account data filters by user ID. Each account has its own vault and encrypted provider credentials.
- **Cited chat.** Replies stream over SSE and render safe Markdown. Generation continues server-side if the PWA closes, and reopening the conversation reattaches to the active reply or loads the finished reply. Chat supports stop, retry, edit, regenerate, copy, feedback, semantic titles, history search, pin, archive, and incognito conversations. Answers show the memories, notes, and web pages they used as numbered sources.
- **Inspectable memory.** Memories live in `MEMORY.md` as readable Markdown rows. The assistant proposes memories for confirmation. The memory manager supports search, filters, edit, delete, restore, permanent forget, review dates, conflict flags, canonical history, and export/import.
- **Notes and capture.** Notes are Markdown files with tags, search, lifecycle states, review dates, contradiction checks, and a capture inbox. Only active notes can be used by the assistant. Archived notes and unreviewed captures stay out. URL and text captures pass through extraction and optional model curation. Chat can save a curated draft with `Save to notes`.
- **Provider control.** Each account stores its own AES-256-GCM credential with key rotation. Settings sets the account default provider and model, and Chat can switch one conversation to another model without changing that default. The model catalog shows context window, max output, and input/output prices per 1M tokens from the live OpenCode Go or OpenCode Zen provider API when available, falling back to the bundled Pi catalog; custom endpoints show unknown metadata. Chat shows estimated context usage for the active chat and supports automatic and manual compaction into a stored summary. Built-in Pi providers keep their native transport. `PROVIDER_BASE_URLS` can point a custom provider name at an OpenAI-compatible endpoint. Usage shows provider breakdowns and optional monthly caps.
- **Account settings and context.** Settings groups panels into General, Access, Providers, and Data sections with section navigation and deep links. Sections cover profile name, IANA time zone, default model, appearance, reduced transparency, text size, credentials, passkeys, recovery codes, sessions, invites, usage, audit log, data export, and account deletion. Notification preferences stay stored but have no Settings controls. Visited sections stay mounted, so panel state survives section switches. Chat uses the account time zone for current date/time context and visible message timestamps. Account deletion removes account data and the vault after slide confirmation.
- **Installable PWA.** The web app ships an offline app shell, manifest shortcuts for New chat, Notes, and Memory, browser-tab install onboarding, standalone controls, safe-area layout, light and dark themes, reduced-motion and reduced-transparency support, and a strict Content Security Policy.
- **Self-hosted.** One Node process serves the API and built web app. SQLite runs in WAL mode on local disk, and the data directory holds the database and account vaults.

## How this is built

Refrisson is primarily developed with agentic AI. The main workflow uses **Oh My Pi (`omp`)** as the coding harness and the **`impeccable`** skill for frontend design and UI review. Agents implement code, tests, documentation, and verification from the repository instructions in [`AGENTS.md`](AGENTS.md). Human maintainers set product direction, review changes, run manual checks, and decide what merges.

## Quick start

Docker and git are the only prerequisites.

```sh
git clone https://github.com/talonlikeaclaw/refrisson.git
cd refrisson

cat <<EOF > deploy/.env
APP_ORIGIN=http://localhost:3000
BETTER_AUTH_SECRET=$(openssl rand -base64 32)
CREDENTIAL_MASTER_KEY=$(openssl rand -base64 32)
EOF

docker compose --env-file deploy/.env -f deploy/docker-compose.yml up --build -d
```

Open **http://localhost:3000** and complete `/setup`. The first account completes instance setup. After setup, create invites and add a provider credential in Settings before you start a chat.

The app stores all state in the `refrisson-data` volume at `/data`, including SQLite and account vaults. Use `pnpm backup -- <archive>` to write an encrypted backup and `pnpm restore -- <archive>` to restore it; see the backup runbook in [`docs/deployment.md`](docs/deployment.md). The container binds to `127.0.0.1:3000` by default.

For a real deployment, set `APP_ORIGIN` to a stable HTTPS origin and place a reverse proxy or private TLS terminator in front of the container. Passkeys bind to that hostname and do not work with an IP address. [`deploy/.env.example`](deploy/.env.example) and [`docs/deployment.md`](docs/deployment.md) cover the remaining settings, HTTPS, invites, and credential key rotation.

## The model

| Concept                    | What it is                                           | Where it lives                                                      |
| -------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------- |
| **Account**                | One sign-in and its private data                     | SQLite `users` and `user_settings`; `data/vaults/<userId>/`         |
| **Vault**                  | Canonical Markdown files for one account             | `AGENTS.md`, `USER.md`, `MEMORY.md`, `memory/`, `notes/`, `skills/` |
| **Memory entry**           | One fact, preference, or plan with provenance        | One row in `MEMORY.md`; derived `memory_index` table                |
| **Memory history**         | Earlier memory state for restore                     | `memory/YYYY-MM-DD.md` files in the vault                           |
| **Note**                   | One Markdown document with tags and lifecycle fields | `notes/<id>.md`; derived `notes` and review tables                  |
| **Conversation**           | One chat thread and its messages                     | SQLite `conversations`, `messages`, and `message_requests`          |
| **Incognito conversation** | Temporary chat with no stored trace                  | Process memory only                                                 |
| **Credential**             | Per-account provider secret                          | SQLite `provider_keys`, encrypted with AES-256-GCM                  |
| **Usage**                  | Per-run token and cost accounting                    | SQLite `usage_events`                                               |

The vault is canonical for memories and notes. SQLite holds derived indexes and app state. A memory file in an account vault, `data/vaults/<userId>/MEMORY.md`:

```md
---

## format: refrisson-memory-v1

# Memory

| id               | scope   | text                                  | source_conversation_id | source_message_id | created_at               | updated_at               | status | confidence | review_by  | privacy | epistemic |
| ---------------- | ------- | ------------------------------------- | ---------------------- | ----------------- | ------------------------ | ------------------------ | ------ | ---------- | ---------- | ------- | --------- |
| mem-garden-fence | account | The garden fence paint is sage green. | conv-01                | msg-02            | 2026-12-22T10:00:00.000Z | 2026-12-22T10:00:00.000Z | active | 1          | 2027-06-20 | private | verified  |
```

A memory delete writes history and keeps the row in the vault with a superseded status. Permanent forget removes the entry from `MEMORY.md`, the index, and memory history. Notes follow the same ownership and rebuild rules through their own Markdown files.

## Features

### Chat and search

- Chat streams replies over SSE with readable Markdown, safe code blocks, link filtering, and no raw HTML. The server keeps generating and saves partial output when the app closes; reopening the conversation replays the active turn or shows the completed reply. Actions cover copy, edit and resend, regenerate, Helpful, Not helpful, Remember this, and Save to notes.
- The chat surface uses a compact topbar, dock, toolbar, and 44px composer controls. The composer input widens up to 920px on desktop while the reading thread stays at 760px. Active Web search and Incognito modes show visible labels above the composer. Starting an incognito chat over existing messages or a draft asks for confirmation.
- Each turn receives account context from the session user ID: profile name, IANA time zone, current local date and time, and UTC offset. History uses sent-at timestamps in the account time zone. Message footers show visible sent and replied times.
- Web search is off by default. The composer toggle exposes native `web_search` and `web_fetch` tools and pauses vault context. Search results and fetched pages are untrusted data with bounded excerpts and persisted source cards.
- Conversation history supports search, rename, pin, archive, restore, and delete. Semantic titles are generated after the first completed reply when the user has not renamed the thread. History load failures offer a retry action. Renaming focuses the title field and shows errors in place. Chat errors use short, normalized messages.
- Incognito conversations stay in server memory, omit history, disable memory and note tools, reject proposals, and expire after one hour without activity. Prompts and replies still go to the configured model provider so it can write a reply.
- Tool calls appear as a collapsed step. Memory, note, and web citations share one numbered source sequence per answer.

### Memory

- `memory_propose` creates a pending proposal during a normal chat turn. It accepts single changes or a batch array, supports merge proposals for near-duplicates, checks pending proposals for duplicates and conflicts, and returns structured duplicate signals. The user can edit, accept, or dismiss proposals in chat or on the `/proposals` bulk review screen. The `/proposals` screen starts with all proposals unselected, shows before and after diffs, and asks for confirmation before bulk accept or dismiss. A stale memory or note update or delete fails with a conflict and stays visible for review. The server verifies proposal claims against the pending queue, so the assistant cannot present an unverified proposal as fact. `Remember this` asks the server for a concise proposal from a selected reply.
- The assistant can list flagged memory conflicts with detector reasons, dismiss a false positive with a required audited reason, open one update or delete proposal for a conflict side, summarize memory hygiene, and rename the active chat with `rename_chat`. It must not delete a valid memory to clear a conflict.
- The memory manager provides search, Active/Deleted/All filters, inline edit, soft delete, restore, permanent forget with confirmation, source links, and per-entry history.
- The review queue starts collapsed behind a chevron with header badge counts for due, conflicting, stale, and duplicate items, and remembers whether it is expanded. It flags stale entries, duplicates, and contradictions that require a real conflict signal rather than a shared subject, and supports Mark reviewed. Conflict detection never changes memory text or silently resolves a pair.
- Search defaults to more results (10, capped at 25), and `memory_list` and `note_list` browse by scope, tag, status, or date. `note_read` returns the full body with a SHA-256 content hash.
- Memory export and import work as JSON or Markdown. Full account export carries conversations, memories, notes, inbox items, feedback, audit events, and settings without credential material.

<p align="center">
  <img src="docs/assets/memory-dark.webp" alt="The Memory page with search, status filters, saved facts, review dates, confidence, and per-entry actions">
</p>
<p align="center"><em>Saved memories with provenance, review dates, confidence, and controls for edit, delete, history, and forget.</em></p>

### Notes

- Notes use a Markdown editor with tags, search, an optional evidence label, lifecycle status (`active`, `stale`, `archived`), and an optional review date. Only active notes can be used by the assistant. Archived notes and unreviewed capture inbox items stay out of assistant answers and saved-note search.
- The note review queue flags stale, duplicate, and conflicting notes. An open contradiction register can resolve a pair or archive one note.
- URL and text captures enter a quarantine inbox until review, promotion, or discard. URL capture extracts article content, protects tables and code blocks, flattens nested tables, curates with the configured model when available, and falls back to deterministic Markdown.
- `Save to notes` turns a chat reply into an editable note draft without writing until the user saves it. Note tools share citations with memory and web sources.

<p align="center">
  <img src="docs/assets/notes-dark.webp" alt="The Notes page with search, tags, lifecycle filters, note cards, evidence labels, and review dates">
</p>
<p align="center"><em>Markdown notes with tags, lifecycle states, evidence labels, and review dates.</em></p>

### Settings, providers, and access

- Passkey sign-in is the primary method, with ten one-time recovery codes, hashed storage, lockout after failed attempts, active session listing, and session revoke. Settings shows recovery code save guidance, select all, and a saved confirmation checkbox.
- Settings covers profile name, IANA time zone, default model, theme, reduced transparency, text size, passkeys, recovery codes, sessions, invite links, provider credentials, usage, audit log, install guide, privacy, data export, and account deletion. Notification preferences stay stored but have no controls. Invite links are shown once for manual copying because Refrisson sends no email. Settings keeps visited sections mounted, so panel state survives section switches. Account deletion uses a slide-to-confirm dialog and removes the account database rows, vault, and incognito state.
- Memory and account exports write audit events with format or count metadata only. Exports never include credentials, passkeys, sessions, or recovery codes.
- Each account stores one encrypted credential per provider. The API returns only the last four characters and timestamps. Key versioning and `credential:rotate` re-encrypt stored credentials in one transaction.
- Built-in Pi providers use their native transport and model catalog. OpenCode Go and OpenCode Zen refresh model names, limits, prices, and live-only models from their provider `/models` API with a short cache and bundled fallback. `GET /api/models` lists the account's available providers and models, including configured custom endpoints. A custom provider name with a `PROVIDER_BASE_URLS` entry uses the OpenAI-compatible `/chat/completions` path. Missing endpoints fail before network access.
- Settings saves the account default provider and model. Chat can override the model for one conversation without changing that default. Each assistant message records the provider and model it used, and unavailable or unconfigured selections fail before messages or provider calls.
- Usage records provider, model, token counts, estimated cost, and time. `MONTHLY_USAGE_CAP_TOKENS` and `PROVIDER_MONTHLY_USAGE_CAP_TOKENS` block calls before credential use when an account reaches a cap.
- Account context, credentials, and every user-owned row are scoped by account ID. Cross-account requests return `403`. Provider credentials never enter prompts, logs, browser storage, or error messages.

### PWA and rendering

- The app installs as a PWA with an offline shell, route fallback, standalone controls, safe-area insets, manifest shortcuts for New chat, Notes, and Memory, and a contextual install hint shown only in a browser tab.
- The visual system uses Liquid Glass controls over CSS tokens, with opaque fallbacks for solid surfaces and reduced transparency. Light, dark, reduced motion, and text-scale settings are supported.
- The service worker caches the app shell only. It does not cache API responses, auth data, or provider credentials. Browser storage also holds chat drafts, favorite models, and the last conversation pointer, which expires after 15 minutes. Drafts stay on this device and clear on explicit sign-out. Sign-out clears local app data and cache storage.
- The API sets a strict Content Security Policy, secure headers, no-store caching on private responses, request body limits, schema validation, and origin checks on mutating routes.

<p align="center">
  <img src="docs/assets/mobile-chat-light.webp" width="300" alt="The Refrisson chat on a phone with a message, sources shelf, timestamps, composer, and bottom navigation">
</p>
<p align="center"><em>The same chat on a phone, with a compact sources shelf, message timestamps, and bottom navigation.</em></p>

## Architecture

```mermaid
flowchart LR
  browser["React 19 PWA<br/>Vite · Liquid Glass UI"]
  api["Hono API<br/>Node 24 · Better Auth · Pi SDK"]
  shared["@refrisson/shared<br/>Zod contracts"]
  sqlite[("refrisson.sqlite<br/>auth · conversations · indexes")]
  vault[("account vaults<br/>MEMORY.md · notes/ · history")]
  providers["Model and search providers"]

  browser <-->|same-origin API and SSE| api
  api --> shared
  browser --> shared
  api <--> sqlite
  api <--> vault
  api -->|per-account credentials| providers
```

The production container runs one Node 24 process. Hono serves `/api/*`, applies Drizzle migrations at startup, and serves the built web files. Account vaults use atomic Markdown writes with private permissions. The Pi SDK runs each provider session with an in-memory session manager, a temporary runtime directory outside the vault, and a per-account runtime credential. The tool allowlist is enforced in code and limited to memory, note, and web tools.

## Development

Use Node 24 and pnpm 10.29.3.

```sh
pnpm install
pnpm dev:profile                     # create or show the shared dev profile and data dir
pnpm dev                             # API on localhost:3000, Vite on localhost:5173
DATA_DIR=./data/demo pnpm seed       # create or reset demo data for local UI review
DATA_DIR=./data/demo pnpm dev        # run the app against the demo data dir
pnpm --filter @refrisson/api invite:create -- --email person@example.test --name Person

# Gates
pnpm check                           # lint, typecheck, unit/integration tests, build
pnpm eval                            # validate eval cases and run the deterministic baseline
pnpm e2e                             # build and run WebKit smoke and critical-flow tests
pnpm verify                          # frozen install, pnpm check, then pnpm e2e
```

`pnpm dev` creates or reuses `.env.dev` and `data/dev` in the main checkout. Every worktree shares the same local profile, so the account, passkey, vault, encrypted credential, and master key persist across branches. `pnpm dev` also fixes the API port to `3000` and the Vite origin to `http://localhost:5173` so the proxy always matches.

`pnpm seed` creates or resets one demo account at `demo@refrisson.local` with sample conversations, memories, notes, and a capture inbox item. It prints a one-time recovery code for sign-in at `/sign-in`. Demo seeding is disabled in production unless `ENABLE_DEMO=true`.

For a temporary production-style check, run the app in a subshell so its environment does not leak into later dev runs:

```sh
(
  TEST_DATA_DIR="$(mktemp -d)"
  trap 'rm -rf "$TEST_DATA_DIR"' EXIT
  export DATA_DIR="$TEST_DATA_DIR"
  export APP_ORIGIN="http://localhost:3000"
  export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
  export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
  export PORT=3000
  pnpm build
  pnpm start
)
```

`pnpm start` needs `CREDENTIAL_MASTER_KEY`, `BETTER_AUTH_SECRET` in production, and the other values in `deploy/.env.example`. [`docs/testing.md`](docs/testing.md) lists the test levels and commands.

## Documentation

| Document                                         | What it covers                                                                         |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| [`docs/architecture.md`](docs/architecture.md)   | Stack, data model, routes, chat flow, memory, notes, and security boundaries           |
| [`docs/deployment.md`](docs/deployment.md)       | Container, HTTPS, first account, invites, credential rotation, and backups             |
| [`docs/security.md`](docs/security.md)           | Threat model, trust boundaries, authorization, SSRF, prompt injection, and credentials |
| [`docs/testing.md`](docs/testing.md)             | Test commands, coverage, evals, and device checks                                      |
| [`docs/accessibility.md`](docs/accessibility.md) | Accessibility and state audit, findings, and state matrix                              |
| [`docs/pwa-checklist.md`](docs/pwa-checklist.md) | PWA install, offline, shortcut, and real-device signoff checks                         |
| [`docs/rc3-test-plan.md`](docs/rc3-test-plan.md) | RC3 acceptance scope, guards, and release checklist                                    |
| [`docs/plan.md`](docs/plan.md)                   | Execution plan, task order, gates, and status tracking                                 |
| [`docs/future.md`](docs/future.md)               | Candidate future versions, feature ideas, and security gates                           |
| [`ROADMAP.md`](ROADMAP.md)                       | Milestones, scope bands, and exit criteria                                             |
| [`PRODUCT.md`](PRODUCT.md)                       | Users, positioning, principles, and durable constraints                                |
| [`DESIGN.md`](DESIGN.md)                         | Visual direction and design rules                                                      |
| [`AGENTS.md`](AGENTS.md)                         | Repository rules and workflow for agents                                               |
| [`ATTRIBUTIONS.md`](ATTRIBUTIONS.md)             | Third-party libraries, tools, fonts, and Liquid Glass design credits                   |
| [`docs/decisions/`](docs/decisions/)             | Architecture decision records                                                          |
| [`evals/REPORT.md`](evals/REPORT.md)             | Deterministic eval runs and manual live-model checks                                   |

## Status

`0.1.0-rc.3` release candidate. M0 spike S3 and real-device checks remain open; M5 release review and maintainer signoff remain open. M1 through M3 feature slices and M5 hardening are landed: chat, cited web search, memory, notes with lifecycle and review workflows, credential lifecycle, usage tracking, account default and per-conversation model selection, baseline settings, account-aware chat context, export auditing, account deletion, encrypted backup and restore commands with restore validation, the finalized 25-case release candidate eval suite, Settings model checks, accessibility and state polish, per-conversation draft persistence, offline draft typing, reconnect handling, the release audit in [`docs/accessibility.md`](docs/accessibility.md), install onboarding, PWA app shortcuts, and the install hint and shortcut checks in [`docs/pwa-checklist.md`](docs/pwa-checklist.md), and the RC2 and RC3 improvements. Push notification delivery is deferred. Real-device signoff and the T5.9 release review are tracked in [`ROADMAP.md`](ROADMAP.md), [`docs/plan.md`](docs/plan.md), and [`docs/pwa-checklist.md`](docs/pwa-checklist.md). Current open product decisions are in [`PRODUCT.md`](PRODUCT.md); future ideas are in [`docs/future.md`](docs/future.md).

CI runs lint, typecheck, unit and integration tests, build, Playwright WebKit smoke, critical-flow, accessibility, and PWA install tests, secret scanning, and a container build validation.

## License

No license file is present in this repository yet. See [`ATTRIBUTIONS.md`](ATTRIBUTIONS.md) for third-party library, tool, font, and design credits.
