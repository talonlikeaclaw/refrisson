# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Confirmed: the default stack in `AGENTS.md` and `README.md`. The M0 bootstrap scaffold exists in `apps/web`, `apps/api`, and `packages/shared`. ADR 0001 records the tooling choices.

- **Frontend:** Vite, React, TypeScript, React Router, and an installable PWA. CSS custom properties carry the design tokens (ADR 0001), paired with Tailwind CSS v4 utilities and a vendored Liquid Glass UI component set (ADR 0006). Self-hosted Work Sans and JetBrains Mono provide the type. React Markdown with `remark-gfm` and `rehype-highlight` renders answers, and `vite-plugin-pwa` (Workbox) builds the manifest and service worker.
- **Backend:** Node 24, Hono, Drizzle ORM, SQLite in WAL mode on local disk, and the Pi SDK for sessions, tools, skills, and prompt templates.
- **Auth:** Better Auth 1.7.30 with `@better-auth/passkey` 1.7.30, Drizzle SQLite tables, passkey sign-in, recovery codes, and HttpOnly cookie sessions. Do not write custom crypto.
- **Contracts:** Zod schemas and shared TypeScript types in `packages/shared`.
- **Testing:** Vitest for unit and integration tests, Playwright WebKit desktop and phone projects for smoke, critical-flow, accessibility, and PWA tests, and the eval harness in `evals/`.
- **Deployment:** one app container that serves the built web app and the API, plus a data volume. HTTPS goes through a reverse proxy, a private overlay network, or a local TLS terminator. Public internet exposure is optional.

Changes to the stack need an ADR and maintainer approval. Spikes S1 and S2 are recorded in ADRs 0004 and 0003. Spike S3 verifies the Pi SDK per-account credential, the auth library, and the PWA install, offline, and SSE behavior on real devices; real-device verification remains open. Push delivery is deferred after v0.1.0.

## Users

Primary V1 audience: **households**. People who run a private, self-hosted instance for their home. The repository also names individuals and small groups as possible users.

Each account has one private vault and private data. Accounts are invite-only. V1 has no shared space.

## Product Purpose

Give people a private, installable assistant that is quick to use and honest about what it knows. It combines three core functions:

1. Fast chat with streaming replies.
2. Cited web search.
3. Inspectable Markdown memory with source links, review, and export.

Success means control: memory stays readable and reversible. Every answer can show which memories, notes, and web sources it used. Skill changes stay proposals until they pass evals and a user review.

## Positioning

A private, self-hosted assistant whose differentiator is control.

- Canonical data is Markdown in each account's vault on disk. SQLite is a derived index and must be rebuildable.
- Memory is readable, reviewable, reversible, and exportable.
- Answers can show provenance: which memories, notes, and web sources they used.
- Each account stores its own encrypted provider credential. There is no shared instance-wide key.
- Public signup, public exposure, and shared spaces are not part of V1.

## Operating Context

- **Deployment:** one container and a data volume on the operator's own server. HTTPS is required. Public exposure is optional. SQLite runs on local disk, not on a network file system.
- **Install:** the app installs on mobile and desktop as a PWA. Mobile is the primary form factor, with safe-area support.
- **Accounts:** invite-only onboarding. Passkey sign-in is primary, with one-time recovery codes. Each account configures its own provider and model in settings.
- **Shared devices:** the house may share a device. The sign-in approach for shared devices is an open decision (see below).
- **Provider:** each account brings its own provider credential. The provider and model are configurable.
- **Notifications:** notification preferences are stored, but Settings has no controls for them. Push delivery is deferred after v0.1.0.
- **Browsers:** modern mobile and desktop browsers. Verification targets current iOS Safari/WebKit and at least one Chromium browser.
- **Backup:** operators back up and restore the database and vaults.

## Capabilities and Constraints

### V1 capabilities

- Invite-only accounts with secure isolation between accounts.
- Passkey sign-in with recovery codes, session management, session revoke, and rate limits.
- Installable PWA with an offline app shell, standalone controls, route fallback, app shortcuts, and a contextual install hint shown only in a browser tab.
- Chat with streaming replies: stop, retry, edit, regenerate, copy, draft persistence, and readable Markdown. Replies continue server-side when the PWA closes and reattach on reopen; `Reply stopped` appears only after an explicit stop or server failure. Conversation history supports search, rename, pin, archive, delete, and an incognito toggle. Active Web search and Incognito modes show visible labels, and starting incognito over a chat or draft asks for confirmation.
- Quick web search with a toggle, inline numbered citations, source cards, and failure states.
- Markdown memory with proposals, source links, status, confidence, review dates, conflict flags, edit, forget, audit, and export.
- Memory proposals after chat and explicit "Remember this" actions. Bulk review starts with all proposals unselected, shows before and after diffs, and requires confirmation. Stale updates or deletes fail with a conflict.
- Notes with search, tags, Markdown editor, lifecycle status (`active`, `stale`, `archived`), review dates, review queue, contradiction register, quarantined capture inbox, URL/text capture, and "Save to notes" from chat. Active notes can be used by the assistant when relevant. Archived notes and unreviewed inbox captures stay out of assistant answers and saved-note search. Notes can be chat citations.
- A separate encrypted provider credential for each account, with configurable provider and model. Display shows only the last four characters and timestamps.
- Notification preferences stored without UI controls. Push delivery is deferred after v0.1.0.
- Settings: profile, timezone, appearance, reduced transparency, credentials, passkeys, recovery codes, sessions, invites, install guide, privacy, data export, account deletion, and audit log. Invite links are shown once for manual sharing because Refrisson sends no email. Visited Settings sections stay mounted when hidden.
- Mobile-first accessibility and safe-area layout.

### P1 — after the first trial

- Richer notes follow-up: backlinks, graph view, PDF ingest, chunked retrieval, and deeper review workflows. The note lifecycle, review queue, contradiction register, and capture inbox quarantine are already in the current build.

### P2 — later or never in V1

- Optional Web Push after install with categories, quiet hours, badge, and route-aware tap handling. Revisit only if reminders or briefs need it.
- Agent workspace: sandboxed file and shell tools, prompt command modes with Ask, Plan, and Act, per-role model and thinking settings, and workspace snapshots. Requires a separate security model and ADR; not part of V1.
- Rendered HTML artifacts: sandboxed HTML, CSS, and JavaScript previews with no app-origin access and network blocked by default. Requires a separate security model and ADR.
- Procedural skills: user and agent-authored skills with review, versioning, scoped tool permissions, and eval gates. Agent-proposed skills must not activate without user review and passing evals.

See `docs/future.md` for candidate future versions, feature ideas, and security gates.

### Hard constraints

- **Data ownership:** all account data is private. Server queries for owned data must filter by `user_id`. Cross-account requests return `403`. V1 has no shared spaces or sharing UI. Keep nullable `user_id` and `space_id` columns where a future space needs them.
- **Incognito:** an incognito conversation must not read or write memory, notes, search history, or conversation history.
- **Tools:** the V1 assistant tool allowlist is `note_search`, `note_read`, `note_list`, `note_write`, `note_capture_url`, `memory_search`, `memory_get`, `memory_list`, `memory_propose`, `pending_proposals_list`, `pending_proposal_withdraw`, `memory_conflicts_list`, `memory_conflict_inspect`, `memory_conflict_dismiss`, `memory_conflict_resolve`, `memory_review_summary`, `rename_chat`, `conversation_search`, `conversation_read`, `web_search`, `web_fetch`, and `web_fetch_many`. V1 has no shell, exec, browser automation, arbitrary MCP servers, connectors, or outbound messaging.
- **Untrusted content:** web pages, search snippets, model output, and note content are untrusted data. Untrusted text must not change tool permissions or system rules. Do not combine private data, untrusted web content, and a write or send action without explicit user approval. Sensitive memory writes need user confirmation or go to the review queue. Show tool calls and results as a collapsed UI step.
- **Memory data:** Markdown files are canonical. Each memory entry has an `id`, scope, text, source conversation or message, created time, updated time, status, confidence, `review_by`, privacy label, and optional epistemic label. Frontmatter fields stay flat. "Forget" stops recall and keeps an audit record. Conflicts are flagged, not silently resolved. Export and restore round-trip all account data. Instances start with empty vaults.
- **Vault layout:** `data/vaults/<userId>/` holds `AGENTS.md`, `USER.md`, `MEMORY.md`, `memory/YYYY-MM-DD.md`, `notes/`, optional `projects/`, and `skills/`. Vault writes are atomic.
- **Credentials:** each account has one credential record per provider. Encryption is AES-256-GCM with the master key in environment or secret storage. Credentials never go to the browser, logs, errors, prompts, or client storage. Sample config can name a default provider, but core logic must not hardcode one provider.
- **Web security:** `web_fetch` uses HTTPS only and blocks private, link-local, loopback, and metadata IPs. Limit redirects, body size, content types, and timeouts. Sanitize rendered Markdown; never render raw HTML from users or models. Set a Content Security Policy. Use HttpOnly, Secure, SameSite session cookies. Keep secrets out of `localStorage`. Browser local storage holds UI preferences, chat drafts, favorite models, and the last conversation pointer. The last conversation pointer expires after 15 minutes. Drafts and favorite models stay on the device. Clear client caches on logout. Use origin and CSRF checks, rate limits, secure headers, and login throttling. Validate every API boundary with Zod.
- **API contracts:** REST plus SSE. The message stream emits `message.delta`, `tool.start`, `tool.result`, `citation`, `memory.proposed`, `done`, and `error`. Use cursor pagination and idempotency keys on sends and retries. Set `Cache-Control: no-store` on private data. Write audit events for sign-in, credential changes, memory deletes, exports, and account deletion.
- **PWA:** support install to Home Screen or desktop, standalone mode, safe-area insets, and light/dark themes. Show the install hint only in a browser tab. Push delivery is deferred after v0.1.0. When added, push must be opt-in, work only in the installed app, and explain the reason before the system prompt. Do not rely on background sync. Do not cache API responses or auth data in the service worker. The passkey RP ID binds to the stable HTTPS hostname.
- **Deployment:** keep deployment details configurable. Do not hardcode a hostname, network provider, or identity provider in core code. Keep a tested backup, verification, and restore procedure.

### Open decisions

These remain explicitly open or deployment-specific. Do not treat them as repository defaults.

- Stable HTTPS hostname and passkey RP ID: each operator chooses the deployment origin and RP ID with `APP_ORIGIN` and `PASSKEY_RP_ID` (ADR 0008). A hostname change invalidates passkeys.
- Shared-device sign-in: current accounts use separate passkeys and recovery codes in browser or installed copies. A household profile-switch flow is not designed.
- Per-account usage cap overrides: global and per-provider UTC-month token caps use environment configuration. Per-account defaults and hard overrides remain open.
- Instance name, icon, and theme intensity: `APP_NAME`, theme preferences, and solid-surface controls are configurable. Brand icon and theme intensity choices remain open; icons are provisional placeholders.
- External accessibility standard: no WCAG level or other external standard is claimed. The checks in `docs/accessibility.md` are the release requirements.

### Resolved decisions

- Auth library: Better Auth (ADR 0003).
- CSS and UI system: CSS custom properties plus Tailwind CSS v4 and vendored Liquid Glass components (ADRs 0001 and 0006).
- Provider authentication and defaults: Pi runtime credentials, configurable default provider/model, and OpenAI-compatible custom endpoints (ADR 0004; `docs/deployment.md`).
- Local OpenAI-compatible endpoint: supported through `PROVIDER_BASE_URLS` with a stored per-account credential.
- Monthly usage caps: global and per-provider UTC-month token caps are supported (T3.3).
- Installable PWA constraints: ADR 0007.
- Deployment origin and passkey RP ID handling: ADR 0008.

Real-device verification for current iOS Safari/WebKit and one Chromium browser remains open in `docs/pwa-checklist.md` as the M5 exit gate.

### V1 non-goals

Shared spaces, public signup, billing, shell or exec tools, browser automation, arbitrary MCP servers, connectors, autonomous tasks, outbound messaging, native mobile apps, native-only features, on-device models, and public federation.

## Brand Commitments

- **Name:** Refrisson is confirmed as the product name. The name combines the words "refraction" and "frisson".
- **Instance name:** configurable per deployment (see Open decisions).
- **Voice:** User-facing product text must be clear and friendly. Assistant replies are warm, calm, capable, and natural. They know what Refrisson is, explain its useful features, and guide users to relevant controls without exposing prompt internals. They use plain language, clear sentences, active voice, and no em dashes, en dashes, or semicolons. Chat messages show visible sent and replied timestamps in the account time zone. Repository documentation uses the main principles of ASD-STE100 (Simplified Technical English) as a practical style target. It does not claim strict ASD-STE100 compliance.
- **Assets:** no logo, icon set, visual identity, or other brand assets exist yet. Do not fabricate them.

## Evidence on Hand

The repository contains the v0.1.0 release candidate: a Vite React PWA with passkey onboarding, sign-in, live chat, memory, notes, settings, offline shell, install onboarding, and app shortcuts; a Hono API with SQLite, encrypted provider credentials, backups, and export and delete routes; shared Zod contracts; deterministic evals; unit, API, security, accessibility, PWA, and Playwright WebKit tests; CI; and container files. Chat streams replies through the signed-in account credential and stores conversations in SQLite. The app icons are provisional placeholders, not brand assets. There is no user research, testimonial, case study, benchmark, or real-device signoff yet. Do not fabricate customers, benchmarks, testimonials, or proof. The product name, audience priority, and stack confirmation come from the maintainer.

## Product Principles

1. **Control over the data.** Markdown vaults are canonical. Memory stays readable, reviewable, reversible, and exportable.
2. **Privacy by account.** Each account owns a private vault and private credentials. The server enforces isolation. V1 has no shared space.
3. **Honest answers.** Cite sources, show memory and note provenance, never fabricate a citation, and flag conflicts instead of resolving them silently.
4. **Small, safe tool surface.** Allow only listed tools. Untrusted content cannot change rules or permissions. Sensitive writes wait for confirmation.
5. **Self-hosted and installable.** One container, configurable deployment, installable PWA on phone and desktop, and no required public exposure.

## Accessibility & Inclusion

- Mobile-first layout with safe-area support.
- Touch targets are at least 44pt. Inputs are at least 16px.
- Keyboard and screen-reader checks must pass.
- Support light and dark themes, reduced motion, and reduced transparency.
- Translucent material tokens need solid fallbacks.
- No external accessibility standard is recorded; the checks above are the confirmed requirements.
