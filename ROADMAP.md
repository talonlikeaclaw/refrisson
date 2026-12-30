# Roadmap

## Current state

**M5 release candidate is in progress.** M0 spike S3 and real-device checks remain open. M1 through M3 feature slices and M5 hardening are landed. Release review and maintainer signoff remain open. The workspace, PWA shell with offline shell and standalone controls, unit and Playwright tests, CI with container build validation, SQLite schema/migrations, vault storage, invite-only Better Auth passkeys, recovery codes, sessions, session revoke, rate limits, encrypted provider credentials, the Pi provider adapter, conversation API/SSE streaming, auth and onboarding screens, live chat UI, Markdown memory with proposals, edit, delete, permanent forget, audit log, history, restore, search, cited web search via `web_search` and `web_fetch`, cited notes via `note_search` and `note_read`, and the SSRF-safe fetcher exist. Incognito conversations run in server memory with a persistent marker and no memory, note, or history reads or writes. Markdown notes with tags, search, delete, and a Notes editor are canonical in `notes/`. Automatic memory proposals with editable confirmation exist (T2.13/T2.14). Live-model eval runs remain; push delivery is deferred after v0.1.0. The deterministic eval baseline and recorded runs are in `evals/`.
M2 T2.13 adds the `memory_propose` assistant tool: a model proposal during a non-search, non-incognito turn is stored as a pending proposal, streamed as a `memory.proposed` event, audited without proposal text, and listed at `GET /api/memory-proposals`, with no automatic memory write. M2 T2.14 shows that proposal in chat as an editable Save/Dismiss prompt (restored after reload from the pending list); accepting creates the memory from the confirmed text and marks the proposal accepted, dismissing marks it dismissed, both audited.
M2 T2.10 records all M2 eval cases in `evals/REPORT.md`: baseline and result deterministic runs with 14 covered cases and no pending case, including the ambiguous-request ask-before-write rule. Live-model runs remain manual checks.
A chat retrieval and UX follow-up adds bounded deterministic saved-context matching for non-search, non-incognito turns (shared citations plus a small saved-notes index) while keeping `memory_search`, `note_search`, `note_read`, and proposal-gated `note_write` tools for deeper reads and user-confirmed writes. It also fixes streaming auto-scroll with a ResizeObserver follow mode and Latest jump controls, labels note and memory tool activity, shows a stable composer scope line when web search or incognito is on, replaces the static empty-chat prompts with a compact tool guide, collapses mobile sources, moves secondary message actions into a mobile More actions disclosure, removes the sticky mobile note save bar, and adds an optional `epistemic` evidence label (`verified`, `assumption`, `opinion`) to notes across frontmatter, index, summary, and Notes UI. Incognito and search-enabled turns remain excluded. Live model tool-choice remains a manual check.
M2 T2.12 adds semantic conversation titles generated after the first reply, preserving manual renames and falling back to the first-message title when generation fails. M2 T2.9 adds Markdown/JSON memory export and import plus full account export and restore with no credential material. M2 T2.8 adds `note_search` and `note_read` chat tools with persisted note citations sharing the turn citation sequence with memory citations. M2 T2.7 adds AI-curated URL capture, text capture, and curated Save to notes drafts from chat. M2 T2.6 adds Markdown notes with tags, search, delete, and a Notes editor. Spike S3 and real-device checks remain open. M2 T2.2 adds permanent memory forget, the audit log UI, and remember/recall/forget coverage. M1 T1.1 adds the SQLite schema, migrations, and vault storage foundation. M1 T1.2 adds invite-only Better Auth passkeys, recovery codes, sessions, session revoke, and rate limits. M1 T1.3 adds a two-account test fixture and a cross-account authorization test helper. M1 T1.4 adds the encrypted provider credential add, list, test, and delete path. M1 T1.5 adds the provider call path and isolated Pi session adapter. M1 T1.6 adds conversations, message persistence, SSE streaming, stop, retry, and idempotency. M1 T1.7 adds auth and onboarding screens and the live chat UI with Markdown, edit, regenerate, copy, stop, and history actions. M1 T1.8 adds the canonical `MEMORY.md` table format, derived SQLite index, explicit `Remember this` proposal, later-session recall, incognito context exclusion, and source message links. M1 T1.9 adds the configurable search provider client, shared search result contract, and SSRF-safe HTTPS fetcher. M1 T1.10 adds the Web search toggle, web citation streaming and persistence, source cards after reload, and search failure state. M2 T2.11 adds native `web_search` and `web_fetch` tools with bounded `safeFetch` excerpts and collapsed tool steps. M2 T2.1 adds memory search, Active/Deleted/All filters, edit, delete, canonical history, restore, memory audit events, and active-only recall. A chat fix shares one ignored dev profile across worktrees, passes a Refrisson assistant system prompt instead of Pi's coding-agent preamble, and makes `Remember this` propose a concise declarative summary. A conversation context fix seeds recent persisted user and assistant messages into Pi session history for sends, retries, and edits. A memory proposal fix asks a server model with dedicated extraction instructions over the conversation context and returns one concise editable memory. M1 T1.11 adds the settings provider credential form, passkey and session management, invite links, and guarded first-run admin setup before deployment. M2 T2.3 adds the memory review queue, weekly digest, stale review dates, mark reviewed, and deterministic duplicate and conflict detection. M2 T2.4 adds allowlisted `memory_search` and `memory_get` tools, numbered memory citations in the provenance shelf, note source rendering, and helpful/not-helpful answer feedback. M2 T2.5 adds incognito conversations with in-memory state, a persistent marker, no vault context or memory tools, and no stored conversation, message, memory, note, or search-history rows.
A P1 richer-notes slice adds note lifecycle states (`active`, `stale`, `archived`) with review dates, a note review queue for stale, duplicate, and conflicting notes, an open contradiction register, and a capture inbox that quarantines raw URL and text captures until review, promotion, or discard. Note tools and saved-note context use active notes only. Account export and import include lifecycle fields and inbox items.
M3 T3.1 hardens the credential lifecycle: stored versions decrypt through `CREDENTIAL_PREVIOUS_MASTER_KEYS` while rotation is pending, `pnpm --filter @refrisson/api credential:rotate` atomically re-encrypts every account credential to `CREDENTIAL_KEY_VERSION` with preserved metadata and provider-only audit rows, and config rejects malformed key maps or current-version duplicates.
M3 T3.2 adds the provider adapter boundary: built-in Pi providers keep their native implementation and model catalog with an optional `PROVIDER_BASE_URLS` override, custom provider names use an OpenAI-compatible `/chat/completions` endpoint with the configured model, and custom providers without a base URL fail before network access without a schema change.
M3 T3.3 adds per-account usage tracking in `usage_events`, a Settings usage panel backed by `GET /api/usage` with a provider breakdown, and optional global and per-provider monthly caps via `MONTHLY_USAGE_CAP_TOKENS` and `PROVIDER_MONTHLY_USAGE_CAP_TOKENS`. Each session run records provider, model, token counts, estimated cost, and time without prompt or credential text. A capped account fails with `USAGE_CAP_REACHED` before network access and stores no conversation message.
M3 T3.4 completes the baseline settings surface: `GET` and `PATCH /api/settings` store profile name, validated IANA time zone, and per-account notification preferences in `user_settings`, Settings edits profile and time zone while stored notification preferences have no controls, the install guide adapts to standalone and iOS contexts, and `/settings/privacy` explains storage, provider calls, incognito behavior, and browser storage.
M3 T3.8 adds account-aware assistant context: default assistant sessions receive the profile display name, IANA time zone, current local date/time, and UTC offset in a delimited server metadata block, and prior and current conversation messages carry sent-at timestamps in the account time zone. Stored message content does not change. Support sessions such as titles, memory proposals, and note curation omit account context. The default assistant prompt also defines what Refrisson is and a warm, calm, capable, and natural voice with product guidance, clear sentences, active voice, answer-first replies, and no em dashes, en dashes, or semicolons. The chat UI shows visible message timestamp metadata in the account time zone.
M3 T3.5/T3.6 adds export audit events and confirmed account deletion. Memory and account exports write text-free `memory.exported` and `account.exported` audit events. `DELETE /api/account` requires a session, trusted origin, and an exact `DELETE` confirmation. Deletion aborts active turns, clears incognito memory, removes account rows, old audit history, associated invites, and the account vault, writes one `account.deleted` audit marker without account identity, and expires the session cookie. Settings provides a slide-to-confirm delete action and sends the browser to sign-in after clearing local data.
M3 T3.7 adds the account model selector. `GET /api/models` returns a per-account catalog of the instance default, account default, and credential providers, including Pi catalog context window, max output, and input/output prices per 1M tokens where available. Custom endpoints show unknown metadata. `user_settings` stores nullable `default_provider` and `default_model`, and `conversations` stores nullable `provider` and `model` overrides, per-chat context usage, and an optional compaction summary. Settings saves the account default pair, Chat switches one conversation's model without changing the default, and each assistant message records the provider and model used. Invalid or unavailable selections fail with `INVALID_CONFIGURATION` or `MODEL_NOT_FOUND` before messages or provider calls. Chat shows a scrollable grouped model picker with pricing/context details, a context usage meter, and manual compaction; long chats compact older turns automatically before a turn when uncompacted history passes the message or character threshold. Compaction writes a summary and boundary sequence so later turns include the summary and only newer messages. Settings groups its panels into semantic General, Access, Providers, and Data sections. Account export and import preserve conversation overrides.
M5 T5.1 adds encrypted operator backup and restore commands. `pnpm backup -- <archive>` uses the SQLite online backup API for a consistent database snapshot, copies vaults, and writes an AES-256-GCM encrypted archive with `BACKUP_KEY`. `pnpm restore -- <archive>` validates the archive and restores the database and vaults into clean configured paths. `--force` replaces existing data and clears stale SQLite sidecars. The runbook and clean-host drill are in `docs/deployment.md`.
M5 T5.2 adds the security test suite. It covers strict CSP and security headers, CSRF origin rejection on every mutating route and Better Auth session mutation, setup and recovery and passkey rate limits, cross-account isolation, encoded path traversal and vault symlink rejection, SSRF blocking through `web_fetch`, prompt-injection labelling and web-tool allowlisting, credential and backup key leakage, and Markdown XSS rendering. Better Auth origin checks are explicitly enabled in tests and production instead of relying on the test environment default.
M5 T5.3 adds hostile HTML page fixtures for instruction override, role and rule override, fake tool calls, and URL exfiltration attempts. Deterministic tests fetch every fixture through `web_fetch`, keep it inside the labelled untrusted reference block, preserve the `web_search` and `web_fetch` allowlist, reject a page-named exfiltration URL, and confirm the provider system prompt stays unchanged across the turn.
M5 T5.4 adds a desktop and phone Playwright WebKit critical-flow matrix. The shared critical-flow suite runs under `webkit-desktop` and a 390x844 touch `webkit-phone` project, covering auth/setup, chat stream/edit/regenerate/stop, web search citations, memory and notes save/management, incognito and history, settings and account safety, offline shell, CSP monitoring, and horizontal-overflow checks.
M5 T5.5 finalizes the 15-case deterministic eval suite. `evals/run.mjs` requires every finalized case to be covered, rejects duplicate IDs and invalid test mappings, and runs the mapped security tests in the cross-account and prompt-injection cases. The release candidate run records 13 test files, 166 tests, 15 covered cases, and 0 pending cases in `evals/REPORT.md`.
M5 T5.6 completes accessibility and state polish. Chat keeps per-conversation drafts across reloads and offline periods without storing incognito text, accepts offline typing while Send waits for a connection, and shows a reconnecting state that retries the same idempotent turn after a dropped stream. Failed tools show a failed count, status, and labelled error output. Glass group buttons, icon buttons, input clear controls, settings switches, the slider track, and date reel segments meet 44px touch targets, text inputs use at least 16px, and solid surfaces remove blur and ambient light. `apps/web/e2e/accessibility.spec.ts` runs on desktop and phone; the audit report and state matrix are in `docs/accessibility.md`.
M5 T5.7 completes install onboarding and PWA shortcuts. The manifest declares New chat, Notes, and Memory shortcuts that open their routes. The install hint shows iOS instructions or the browser install prompt action in browser tabs, persists dismissal, hides in standalone mode or after `appinstalled`, and Settings exposes the same Chromium install action. `apps/web/e2e/pwa-install.spec.ts` runs on desktop and phone; the updated checklist and real-device signoff table are in `docs/pwa-checklist.md`. Real-device signoff and release review remain open.
M5 T5.8 reconciles the release documentation with the candidate. `PRODUCT.md` separates resolved and open decisions; ADRs 0007 and 0008 record the installable PWA and deployment origin constraints; `docs/architecture.md`, `docs/deployment.md`, `docs/security.md`, `docs/future.md`, `docs/plan.md`, `README.md`, and `AGENTS.md` match the release candidate; and the ADR index lists ADRs 0001-0008. Real-device signoff in `docs/pwa-checklist.md` and the T5.9 release review remain open.

The RC2 improvements (`v0.1.0-rc.2`) tighten memory conflict detection to require a real contradiction signal (negation, exclusive values, same-field numeric or attribute differences), store a detector reason on each conflict, and ignore shared subjects alone. They add agent conflict tools (`memory_conflicts_list`, `memory_conflict_dismiss` with a required audited reason, `memory_conflict_resolve` as one proposal), a `memory_review_summary` hygiene tool, batch `memory_propose` items above the old 20-proposal cap, `pending_proposals_list`, pending-proposal duplicate and conflict checks with a structured duplicate signal, merge proposals for near-duplicates, higher search limits, `memory_list` and `note_list` browse tools, full `note_read` bodies with SHA-256 hashes, and the `rename_chat` tool with a `conversation.renamed` event. The web app adds a persisted collapsed Memory review panel with header badge counts and a fixed week date, plus a `/proposals` bulk review screen. Pending proposals can be edited, confirmed, or dismissed in one screen. Chat generation now runs independently of the client connection, persists partial output, and reattaches on reopen through `GET /api/conversations/:id/stream`; `Reply stopped` is limited to explicit stop or server failure. The chat surface uses a compact topbar, dock, toolbar, 44px composer controls, and a wider desktop composer input. New eval cases cover permission, audit, cross-account isolation for each new tool, and the PWA stream lifecycle.

The RC3 improvements (`v0.1.0-rc.3`) unify proposal review across memory and notes with a server-verified claim gate, add agent URL capture into the Notes Inbox with persisted citations, carry evidence and review-by dates on agent-created notes, catch weekday, substitution, and lifecycle memory conflicts, harden safe fetch, bound diffs, queue reads, hydration, and rescans, declutter the Notes page and route editor panes through history, and unify Markdown prose rendering across notes, prompts, and answers (including repair of flattened navbox tables). Acceptance coverage is tracked in `docs/rc3-test-plan.md` with RC3 eval cases.

A model checks follow-up adds Settings > Providers > Model checks. `POST /api/model-checks` runs six isolated behavior checks against a configured provider and model with the caller's credential, grading product style, ambiguous requests, memory proposals, note updates, cited answers, and prompt injection. The panel warns that a run can use a noticeable number of tokens, shows each response and result, and records usage without reading or changing account conversations, memories, notes, or proposals.
A demo seed follow-up adds `pnpm seed` for local UI review. It creates or resets a demo account with sample conversations, cited messages, memories, notes, and a capture inbox item, prints a one-time recovery code for sign-in, and stays disabled in production unless `ENABLE_DEMO=true`.

M4 was skipped for `0.1.0`. The useful M4 polish tasks are folded into M5 T5.6 and T5.7. Push notification delivery is deferred after `0.1.0`. Version assignments for future ideas are in [`docs/future.md`](docs/future.md).

This roadmap defines the scope bands, milestones, and exit criteria.
The detailed task order is in [`docs/plan.md`](docs/plan.md).

## Product goal

Give people a private, installable assistant that is quick to use and honest about what it knows. The app combines three core functions:

1. Fast chat with streaming replies.
2. Cited web search.
3. Inspectable Markdown memory with source links, review, and export.

The differentiator is control. Memory stays readable and reversible. Every answer can show which memories, notes, and web sources it used. Skill changes stay proposals until they pass evals and a user review.

## Scope bands

### P0 — first useful version

- Invite-only accounts with secure isolation between accounts.
- Passkey sign-in with recovery codes, session management, and rate limits.
- Installable PWA with an offline shell, standalone controls, and app shortcuts for New chat, Notes, and Memory.
- Chat with streaming replies, stop, retry, edit, regenerate, copy, draft persistence, and conversation management.
- Incognito conversations.
- Quick web search with inline citations and source cards.
- Markdown memory with proposals, review, conflicts, forget, audit, and export.
- Notes with search, AI-curated URL capture, text capture, and curated "Save to notes" drafts.
- Per-account encrypted provider credential with configurable provider and model: set a default in Settings and swap the active conversation's model in Chat.
- Settings, appearance, reduced transparency, data export, account deletion, and audit log.
- Mobile-first accessibility and safe-area layout.
- Single-container deployment with SQLite WAL, HTTPS, verified backups, and migrations.
- CI with typecheck, lint, unit tests, Playwright WebKit smoke tests, and secret scan.

### P1 — after the first trial

- **v0.2 — Workspace and trust:** sandboxed file and shell workspace, rendered HTML artifacts, Ask/Plan/Act prompt modes, per-role model and thinking settings, step-up passkey approval, agent activity timeline, workspace snapshots, restricted notes and memories, per-turn memory toggle, and web source controls.
- **v0.3 — Skills and evals:** user and agent-authored procedural skills with review, versioning, scoped tool permissions, permissions preview, skill checks in Settings and `pnpm eval`, skill pack import and export, saved prompts and commands, custom instructions and response preferences, save-as-eval, and eval history and trends.
- **v0.4 — Projects and daily use:** personal projects with layered memory, Deep Research mode, memory maintenance and correction log, scheduled opt-in briefs, richer notes, voice and multimodal capture, import paths, watched pages and feeds, PWA Share Target, single-item export, provider health and fallback, model comparison, local embeddings, per-conversation and per-project budgets, sensitive-data guard, per-account rate limits, retention controls, and backup key rotation.

### P2 — later or never in V1

- **v0.5 — Connected assistant and platform:** allowlisted email, calendar, messaging, and MCP connectors; shared spaces with per-item permissions; optional Web Push after install; native mobile features; encrypted sync between devices; optional encrypted vault at rest; read-only operator admin view; localization and right-to-left layout; household display mode; public federation or signup only after a new privacy and abuse model.
- On-device models.
- Public skill marketplace, broad browser automation, autonomous outbound actions, connector sprawl, and full offline-first local database sync.

Explicit V1 non-goals: shell or exec tools, arbitrary MCP servers, autonomous outbound messages, browser automation, connector sprawl, and public federation.

See [`docs/future.md`](docs/future.md) for the version map, feature details, and security gates.

### Version map

| Version | Theme                  | Main scope                                                                                                           | Gate                                                        |
| ------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| v0.1.0  | Release finish         | M5 release candidate with restore-time backup validation, draft persistence, and PWA app shortcuts                   | M5 checks; real-device signoff and T5.9 release review open |
| v0.2    | Workspace and trust    | Sandboxed workspace, HTML artifacts, prompt modes, approvals, activity timeline, and memory and source controls      | Security model and ADR                                      |
| v0.3    | Skills and evals       | Skills, skill evals, permissions preview, skill packs, prompts, custom instructions, and eval history                | Skill permission and eval specification                     |
| v0.4    | Projects and daily use | Projects, Deep Research, memory maintenance, multimodal capture, import paths, budgets, and operations hardening     | Scope review with maintainer                                |
| v0.5    | Connected assistant    | Connectors, shared spaces, optional push, native features, encrypted sync, admin, localization, and federation gates | Only if a real need appears                                 |

## Milestones

| Milestone | Goal                                                                | Status      |
| --------- | ------------------------------------------------------------------- | ----------- |
| M0        | Foundation, docs, CI, PWA shell, and platform spikes                | In progress |
| M1        | Working vertical slice over HTTPS                                   | In progress |
| M2        | Complete memory and notes behavior with evals                       | In progress |
| M3        | Credential lifecycle, provider adapter, usage, and settings         | In progress |
| M4        | Notifications (deferred after v0.1.0)                               | Deferred    |
| M5        | Hardening, accessibility, polish, backup drill, and release signoff | In progress |

### M0 — Foundation and platform spikes

**Deliverables**

- Product, architecture, PWA checklist, security, and testing docs in `docs/`.
- ADRs for the workspace tooling, SQLite driver, auth library, and spike results.
- Repository workspace with strict TypeScript, lint, format, unit test, and CI checks.
- Vite React PWA shell: manifest, icons, splash images, safe areas, standalone detection, offline shell, route fallback, and contextual install hint.
- Mock API and demo/seed mode for local UI review.
- Docker Compose file, HTTPS runbook, healthcheck, and env example.
- Three time-boxed spikes:
  - **S1:** Pi SDK per-account provider credential and event streaming.
  - **S2:** auth library passkey registration, sign-in, recovery codes, and cookie sessions.
  - **S3:** real-device install, offline shell, and SSE stream over HTTPS on current iOS Safari/WebKit and one Chromium browser. Push delivery is deferred after v0.1.0.

**Exit criteria**

- The app installs on a real mobile device and opens in standalone mode.
- The app shell loads offline. The offline state is visible.
- CI runs typecheck, lint, unit tests, Playwright WebKit smoke test, and secret scan.
- Each spike has a recorded decision and no open stack blocker.
- The auth and Pi spike results confirm the architecture or trigger an ADR change.

### M1 — Vertical slice

**Deliverables**

- Passkey auth, recovery codes, invite onboarding, session list, revoke, and sign-out everywhere.
- Server-side authorization with cross-account tests for every route.
- Conversation storage with streaming SSE replies from the configured provider/model using each account's encrypted credential.
- Basic credential add, test, and delete path for onboarding.
- Settings provider credential and passkey/session management UI, plus guarded first-run setup for fresh data dirs.
- One memory save and recall flow with a proposal card and source message.
- Cited quick web search through a search provider and an SSRF-safe fetcher.
- Deployment over HTTPS on the chosen host.

**Exit criteria**

- Users can sign in, chat, search, save one memory, and recall it on mobile without help.
- Wrong-account API calls return `403`.
- Stop cancels generation. Reload restores conversation history.
- SSRF baseline tests pass. Provider failure shows a clear error with no fabricated citation.
- Real-device check passes for passkey sign-in and SSE streaming over HTTPS.

### M2 — Memory and notes

**Deliverables**

- Memory manager with search, filters, edit, delete, forget, history, restore, and Markdown/JSON export and import.
- Memory review queue and weekly review digest for stale entries, duplicates, and conflicts.
- Automatic memory proposals from chat with user confirmation and review-queue routing for duplicate, conflicting, or sensitive facts; no automatic writes.
- Answer provenance panel with memory and note sources and feedback actions.
- Incognito conversations with a persistent marker and no memory, note, or history reads or writes.
- Notes list, editor, tags, search, AI-curated URL ingest, text ingest, and curated "Save to notes" drafts from chat.
- Note results as chat citations.
- Native `web_search` and `web_fetch` tools with bounded `safeFetch` excerpts and collapsed tool steps.
- Semantic conversation titles generated after the first reply, preserving manual renames and falling back to the first-message title when generation fails.

**Exit criteria**

- The memory eval cases pass.
- Cross-account isolation tests pass for conversations, messages, notes, memories, search, and citations.
- Export and restore round-trip all account data.
- Incognito leaves no stored memory, note, search history, or conversation row.

### M3 — Credentials and settings

**Deliverables**

- Full encrypted credential lifecycle with AES-256-GCM, key rotation path, last-four display, test, and delete.
- Provider adapter boundary for OpenAI-compatible or local endpoints.
- Account model selector: choose a default provider and model in Settings, and swap the active conversation's model in Chat without changing the default.
- Per-account usage view and optional monthly cap.
- Account-aware assistant context: profile display name, time zone, and current local date and time in the system context, with sent-at timestamps on conversation messages in the account time zone.
- Settings: profile name, timezone, appearance, reduced transparency, recovery codes, sessions, invites, credential screen, install guide, privacy page.
- Audit log for sign-in, credential changes, memory deletes, exports, and account deletion.
- Account export and delete flow with confirmation.

**Exit criteria**

- Credential round-trip works.
- Database dump, logs, and browser storage contain no plaintext credentials.
- An account with no credential cannot start a model call and gets a clear message.
- The configured provider and model work, and no provider is hardcoded in core logic.
- Settings sets an account default provider and model, Chat swaps the active conversation's model without changing that default, and each assistant message records the provider and model actually used.
- An unavailable or unconfigured model selection fails with a clear error before any message is stored.
- The assistant answers current date/time and message sent times in the account time zone, and tests prove another account's profile or time zone never enters context.
- Credential security tests pass.

### M4 — Notifications (deferred)

M4 was skipped for `0.1.0`. Push notification delivery is deferred after `0.1.0`. The useful polish tasks were moved into M5:

- Install onboarding and install hint behavior: M5 T5.7.
- Translucent material tokens with solid fallbacks and reduced transparency: M5 T5.6.
- Empty, offline, reconnecting, error, and failed-tool states: M5 T5.6.
- Accessibility and UI review with `web-design-guidelines` and `impeccable`: M5 T5.6.

Notification delivery stays in [`docs/future.md`](docs/future.md). Stored notification preferences remain in the database without Settings controls while push delivery is deferred.

### M5 — Hardening, accessibility, and signoff

**Deliverables**

- Backup and restore drill with restore-time archive validation, a documented backup tool, and a written runbook.
- Security test suite for SSRF, CSRF, XSS, path traversal, prompt injection, cross-account access, key leakage, and rate limits.
- Prompt-injection page tests confirm that untrusted content cannot call tools or change rules.
- Full Playwright WebKit matrix for critical flows.
- Completed eval suite and recorded run summaries.
- Accessibility, state, and UI polish: empty, offline, reconnecting, error, and failed-tool states; draft persistence across reloads; translucent material tokens with solid fallbacks and reduced transparency; keyboard, screen-reader, touch-target, and text-size checks; UI review with `web-design-guidelines` and `impeccable`.
- Install onboarding, install hint verification in a browser tab and in the installed app, and PWA app shortcuts for New chat, Notes, and Memory.
- Seed/demo mode, docs, and a signed real-device checklist.
- Final review of open design choices and V1 scope.

**Exit criteria**

- Restore from backup succeeds in a clean host and restore validation rejects corrupt or wrong-key archives without touching live data.
- All required security tests and evals pass.
- The accessibility and state review passes with no unresolved critical findings.
- Unsent chat drafts survive a reload, and PWA app shortcuts open the right routes.
- Touch targets are at least 44pt. Inputs are at least 16px. Keyboard and screen-reader checks pass.
- UI review confirms light, dark, rotation, safe-area, reduced-motion, and reduced-transparency behavior.
- The install hint shows in a browser tab and stays hidden in the installed app.
- The real-device checklist is signed off for current iOS Safari/WebKit and one Chromium browser.
- Docs match the deployed system. No critical open risk remains without a maintainer decision.

## Quality gates

| Gate                                                       | Required before               |
| ---------------------------------------------------------- | ----------------------------- |
| Typecheck, lint, focused unit tests, secret scan           | Each merge                    |
| Cross-account auth tests for new routes                    | Any user-owned route          |
| Browser or WebKit proof for changed UI                     | Any UI change                 |
| Eval run before and after prompt, memory, or skill changes | Any assistant behavior change |
| Real-device PWA check                                      | M0, M1, M5 close              |
| Backup restore drill                                       | M5 close                      |

## Deployment choices and open decisions

Keep these points configurable. Do not hardcode them for one deployment.

- The stable HTTPS hostname and passkey RP ID (ADR 0008). The operator sets `APP_ORIGIN` and `PASSKEY_RP_ID`. Keep the hostname stable because a change invalidates passkeys.
- The provider authentication method and default provider/model (ADR 0004). Defaults use `DEFAULT_PROVIDER` and `DEFAULT_MODEL`.
- Shared-device sign-in: current accounts use separate passkeys and recovery codes in browser or installed copies. A household profile-switch design remains open.
- Monthly usage caps: global and per-provider caps exist through `MONTHLY_USAGE_CAP_TOKENS` and `PROVIDER_MONTHLY_USAGE_CAP_TOKENS`. Per-account default and hard overrides remain open.
- Local OpenAI-compatible endpoints: supported through `PROVIDER_BASE_URLS` with a per-account stored credential.
- Instance name, icon, and theme intensity: `APP_NAME`, theme preferences, and solid-surface controls are configurable. Brand icon and theme intensity choices remain open; icons are provisional.
- External accessibility standard: no WCAG level is claimed. The accessibility checks are the release floor.
