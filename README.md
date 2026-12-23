# refrisson

A private, self-hosted assistant PWA for individuals, households, or small groups. Each account gets fast chat, cited web search, Markdown memory, and notes. The app installs on mobile and desktop and runs on your own server.

**Status:** M0 spike S3 and real-device checks remain open. The workspace, PWA shell, unit tests, Playwright smoke tests, CI, container, SQLite schema/migrations, vault storage, invite-only Better Auth API, provider credentials, per-account monthly usage tracking with optional global and per-provider token caps, Pi session adapter with a native and OpenAI-compatible provider adapter boundary, conversation API, auth screens, live chat UI, explicit memory save, Markdown storage, index, recall, source link flow, a memory manager with search, filters, edit, delete, permanent forget, canonical history, restore, review queue, weekly digest, stale review dates, and duplicate and conflict detection, a read-only audit log panel, search provider client, and SSRF-safe fetcher exist. The Web search toggle drives native `web_search` and `web_fetch` tools with bounded page excerpts, collapsed tool steps, citation streaming, persisted source cards, and failure handling. Non-search turns expose allowlisted `memory_search` and `memory_get` tools with persistent memory citations in the provenance shelf, and answers store helpful or not-helpful feedback. Chat turns include recent persisted conversation history for context, including across retries, edits, and restarts. `Remember this` asks the server model for one concise memory proposal over that context, with user confirmation before saving. Incognito conversations stay in server memory, show a persistent marker, and leave no memory, note, history, or conversation rows. First-run admin setup, Settings credentials, passkeys, sessions, invites, profile, time zone, notification preferences, install guide, and privacy page are wired. Private Markdown notes with tags, search, delete, URL/text capture, and Save to notes from chat are wired. Automatic memory proposals, note citations, and the remaining evals are next.
**Name:** Refrisson. The instance name stays configurable per deployment.

## What V1 includes

- Invite-only accounts. Each account has a private vault and private data.
- Passkey sign-in as the primary method, with one-time recovery codes.
- Chat with streaming replies, stop, retry, edit, regenerate, and readable Markdown.
- Conversation history with search, rename, pin, archive, and delete, plus an incognito toggle with a persistent marker and no saved history, memory, or note reads or writes.
- Web search with a toggle, model-driven page fetches, bounded excerpts, inline numbered citations, and source cards.
- Markdown memory with source links, status, confidence, review dates, conflict flags, edit, forget, and export.
- Memory proposals after chat and explicit "Remember this" actions.
- Notes with a Markdown editor, tags, search, delete, AI-curated URL capture, text capture, and curated "Save to notes" drafts from chat.
- A separate encrypted provider credential for each account, with configurable provider and model.
- Per-account monthly token usage with optional global and per-provider operator-configured caps.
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

- **Web app:** Vite, React, TypeScript, Tailwind CSS v4, and vendored Liquid Glass UI components as an installable PWA.
- **API:** Node 24 and Hono with Drizzle ORM and SQLite in WAL mode.
- **Assistant runtime:** the Pi SDK runs sessions, tools, skills, and prompt templates. Custom tools are limited to notes, memory, and web search/fetch.
- **Canonical data:** each account has a Markdown vault on disk. SQLite holds derived indexes and app state.
- **Auth:** Better Auth 1.7.30 with passkeys, one-time recovery codes, HttpOnly session cookies, session revoke, and invite-only onboarding.
- **Credentials:** each account stores its own encrypted provider credential. Credentials never go to the browser or logs.
- **Deployment:** one app container and a data volume. Serve it over HTTPS with Tailscale Serve, a reverse proxy, or another private setup. Set the passkey RP ID to the stable hostname.

## Documentation

- [`AGENTS.md`](AGENTS.md) — rules and workflow for building agents
- [`PRODUCT.md`](PRODUCT.md) — product truth, scope, constraints, and open decisions
- [`DESIGN.md`](DESIGN.md) — visual world, tokens, and design rules
- [`ROADMAP.md`](ROADMAP.md) — scope bands, milestones, and exit criteria
- [`docs/plan.md`](docs/plan.md) — execution plan, spikes, worktrees, testing, and risks
- [`docs/architecture.md`](docs/architecture.md) — current architecture and target design
- [`docs/deployment.md`](docs/deployment.md) — container and HTTPS runbook
- [`docs/security.md`](docs/security.md) — security model and controls
- [`docs/testing.md`](docs/testing.md) — test commands and levels

## Repository layout

```text
apps/web/          Vite React PWA with auth screens and live chat UI
apps/api/          Hono API, Better Auth routes, SQLite storage, and static server
packages/shared/   Zod contracts, event types, and demo fixtures
docs/              architecture, deployment, PWA, security, testing, plans, ADRs
deploy/            Docker Compose and env example
.github/           CI workflow
```

Planned for later milestones: `skills/`. `evals/` holds the minimum eval cases and the deterministic baseline runner.

## Getting started

Use Node 24 and pnpm 10.29.3.

```bash
pnpm install
pnpm dev:profile # create or show the shared local dev profile and data dir
pnpm dev        # shared watcher, API on http://localhost:3000, Vite on http://localhost:5173
pnpm check      # lint, typecheck, unit/integration tests, build
pnpm eval       # validate eval cases and run the deterministic baseline
pnpm db:generate # generate a Drizzle SQL migration from the API schema
pnpm build
pnpm e2e        # build shared, web, and API, then run WebKit smoke tests
pnpm verify     # install frozen lockfile, run check, then run e2e
```

`pnpm dev` creates or reuses `.env.dev` and `data/dev` in the main repository checkout. Every worktree shares them, so the account, passkey, vault, encrypted provider credential, and master key persist across branches. Export your own `DATA_DIR`, `BETTER_AUTH_SECRET`, or `CREDENTIAL_MASTER_KEY` to override the profile. Do not commit `.env.dev`.

Open `/setup` on a fresh instance to create the first account. The setup form creates a passkey and recovery codes. After setup, create invites from Settings. The invite CLI remains available as an operator fallback; set the same `DATA_DIR`, `BETTER_AUTH_SECRET`, and `APP_ORIGIN` values as the running app. The command prints the SQLite path it used.

```bash
pnpm --filter @refrisson/api invite:create -- --email person@example.test --name Person
```

For production, set `APP_ORIGIN` to the exact public HTTPS origin and `BETTER_AUTH_SECRET` to at least 32 characters. Local development uses `http://localhost:5173` and a development secret when those values are absent. Set `CREDENTIAL_MASTER_KEY` to a base64-encoded 32-byte key. To rotate it, set `CREDENTIAL_KEY_VERSION`, list old keys in `CREDENTIAL_PREVIOUS_MASTER_KEYS`, and run `pnpm --filter @refrisson/api credential:rotate`; see [`docs/deployment.md`](docs/deployment.md). Set `DEFAULT_PROVIDER` and `DEFAULT_MODEL` only when you want to change the defaults `opencode-go` and `deepseek-v4.1-flash`. Set `PROVIDER_BASE_URLS` as a JSON object to override a built-in provider endpoint or to configure a custom OpenAI-compatible local endpoint by provider name. See [`docs/deployment.md`](docs/deployment.md).

Docker preview:

```bash
cp deploy/.env.example deploy/.env
# Set APP_ORIGIN, BETTER_AUTH_SECRET, and CREDENTIAL_MASTER_KEY in deploy/.env.
docker compose --env-file deploy/.env -f deploy/docker-compose.yml up --build -d
curl http://127.0.0.1:3000/api/health
```

The auth screens and chat UI use the auth and conversation APIs. Open `/setup` on a fresh data directory to create the first account, or open an invite URL at `/onboarding?invite=...`. Create a passkey and save the recovery codes. Chat needs a stored provider credential before a reply can stream; add it in Settings. Settings also manages passkeys, active sessions, invite links, and the audit log. Use `Remember this` on a chat reply to review and save a concise memory proposal. The Memory screen supports search, Active/Deleted/All filters, inline edit, delete, permanent forget, history, restore, source links, a weekly review digest, stale, duplicate, and conflict review items, badges, and a Mark reviewed action. Use `Web search` in the composer to let the assistant search, fetch result pages with `safeFetch`, and answer with citations and source cards. With `Web search` off, the assistant can search saved memories and cite them in the provenance shelf; mark an answer `Helpful` or `Not helpful` to persist feedback. Brave search requires a stored credential in Settings; SearXNG needs none. Live tool steps stay collapsed by default and source cards remain after reload. Use the `Incognito` composer toggle to start a chat that is not saved and does not use memory or notes. The Notes screen supports creating, searching, tagging, editing, previewing, deleting, capturing a URL or text, and saving a chat reply to notes. URL capture extracts the main article as Markdown and organizes it with your configured model; use `Save to notes` on a non-incognito reply to review a curated editable draft and save it. Automatic memory proposals, note citations, and the remaining settings controls are not wired yet. See [`docs/plan.md`](docs/plan.md) for the M0 spikes and the next slices.

## Git workflow

`main` is the stable branch. Do not develop on `main`.

### Start a slice

Use one branch and worktree for each slice, spike, or fix.

```bash
git switch main
git worktree add ../refrisson-<slug> -b <type>/<slug>
cd ../refrisson-<slug>
pnpm install
```

Run `pnpm dev` in this worktree. Run `invite:create` in this worktree too. If you set `DATA_DIR`, set the same value for both commands.

Use these branch types:

- `feat/<slug>` for a feature slice
- `fix/<slug>` for a bug fix
- `docs/<slug>` for documentation
- `chore/<slug>` for tooling or maintenance
- `spike/<slug>` for a time-boxed experiment

Keep one concern per branch. If agents work at the same time, give each agent its own worktree and file set. One agent owns integration.

### Use checkpoints and commits

A harness checkpoint is a rewind point for exploration. Make a git commit at each stable checkpoint where the checks pass.

1. Before a multi-step or risky task, write the plan in `docs/plans/<task>.md`. Commit it as `docs: add plan for <task>`.
2. For a spike, record the question and exit condition first. After you decide, write an ADR, delete the spike code, and commit `docs: record <decision> in adr`.
3. When a slice passes its checks, commit it. Use one line in this format: `<type>: <short lowercase summary>`. Do not add a period. Add a body only when the reason is not clear from the subject.

Commit message types:

| Type       | Use for                             | Example                                          |
| ---------- | ----------------------------------- | ------------------------------------------------ |
| `feat`     | New behavior                        | `feat: add passkey sign-in`                      |
| `fix`      | Bug fix                             | `fix: stop streaming on logout`                  |
| `docs`     | Plans, ADRs, or documentation       | `docs: record auth library choice in adr`        |
| `chore`    | Tooling or maintenance              | `chore: add secret scan to ci`                   |
| `test`     | Tests only                          | `test: cover cross-account note access`          |
| `refactor` | Code change without behavior change | `refactor: move search query into shared schema` |

Run `pnpm check` before each commit. Run `pnpm e2e` when UI or API behavior changes. Do not commit secrets, `.env` files, `node_modules`, or build output.

### Integrate and clean up

1. In the worktree, update the branch from `main` with `git rebase main`. Run the checks again.
2. In the primary checkout on `main`, merge the branch, install the merged dependencies, and run the checks:

   ```bash
   git switch main
   git merge --ff-only <type>/<slug>
   pnpm verify
   ```

   Each worktree has its own `node_modules` and build output. A check in the feature worktree does not verify the primary checkout. Run `pnpm verify` on `main` before you remove the worktree.
3. Push only when you want to publish: `git push origin main`.
4. Remove the worktree and branch after the merge:

   ```bash
   git worktree remove ../refrisson-<slug>
   git branch -d <type>/<slug>
   ```

   If `git worktree remove` reports local ignored files from dev data, `.vite`, or `test-results`, stop any server in that worktree and use `git worktree remove --force ../refrisson-<slug>`. Keep `apps/api/data` first when you need its local database or vault.
5. List active worktrees with `git worktree list`.

Agents must not commit, merge, rebase, or push unless the task or the maintainer asks. When the maintainer asks for a commit, use this workflow.
