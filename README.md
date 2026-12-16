# refrisson

A private, self-hosted assistant PWA for individuals, households, or small groups. Each account gets fast chat, cited web search, Markdown memory, and notes. The app installs on mobile and desktop and runs on your own server.

**Status:** planning. This repository contains documentation only. No app code exists yet.
**Working title:** `refrisson`. The product name is configurable and open.

## What V1 includes

- Invite-only accounts. Each account has a private vault and private data.
- Passkey sign-in as the primary method, with one-time recovery codes.
- Chat with streaming replies, stop, retry, edit, regenerate, and readable Markdown.
- Conversation history with search, rename, pin, archive, delete, and an incognito toggle.
- Web search with a toggle, inline numbered citations, and source cards.
- Markdown memory with source links, status, confidence, review dates, conflict flags, edit, forget, and export.
- Memory proposals after chat and explicit "Remember this" actions.
- Notes with search, tags, URL/text capture, and "Save to notes" from chat.
- A separate encrypted provider credential for each account, with configurable provider and model.
- An installable PWA with an offline app shell, safe-area support, and optional Web Push.
- Settings, appearance, reduced transparency, data export, account deletion, audit log, and accessibility support.
- A single app container with SQLite WAL and HTTPS through a reverse proxy or private network.

## What V1 does not include

- Shared spaces, shared memory, or sharing UI.
- Public signup or billing.
- Shell or exec tools, browser automation, arbitrary MCP servers, or outbound messaging.
- Connectors, autonomous tasks, or a messaging gateway.
- Native mobile apps or native-only features.

## How it works

- **Web app:** Vite, React, and TypeScript as an installable PWA.
- **API:** Node 24 and Hono with Drizzle ORM and SQLite in WAL mode.
- **Assistant runtime:** the Pi SDK runs sessions, tools, skills, and prompt templates. Custom tools are limited to notes, memory, and web search/fetch.
- **Canonical data:** each account has a Markdown vault on disk. SQLite holds derived indexes and app state.
- **Auth:** passkeys with recovery codes, HttpOnly session cookies, and server-side authorization.
- **Credentials:** each account stores its own encrypted provider credential. Credentials never go to the browser or logs.
- **Deployment:** one app container and a data volume. Serve it over HTTPS with Tailscale Serve, a reverse proxy, or another private setup. Set the passkey RP ID to the stable hostname.

## Documentation

- [`AGENTS.md`](AGENTS.md) — rules and workflow for building agents
- [`ROADMAP.md`](ROADMAP.md) — scope bands, milestones, and exit criteria
- [`docs/plan.md`](docs/plan.md) — execution plan, spikes, worktrees, testing, and risks

## Planned layout

The app is not scaffolded yet. The target layout is:

```text
apps/web/          Vite React PWA
apps/api/          Node API, Pi SDK runtime, SQLite migrations
packages/shared/   Zod schemas, API types, SSE event types
docs/              product, architecture, PWA, security, testing, ADRs
skills/            Markdown skills for the assistant at runtime
evals/             regression cases and run records
scripts/           check, seed, eval, backup, restore
deploy/            Docker Compose, env example, HTTPS runbook
```

## Getting started

There are no install or run commands yet. Read [`ROADMAP.md`](ROADMAP.md) and [`docs/plan.md`](docs/plan.md) to see the first milestone. Bootstrap commands will be added here when they exist.
