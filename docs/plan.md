# Execution plan

This plan turns [`ROADMAP.md`](../ROADMAP.md) into an ordered way of working.
Read [`AGENTS.md`](../AGENTS.md) first. This plan does not replace the rules there.

## 1. Operating model

- Build in vertical slices. Each slice must work end to end and have its own check.
- Do not build a whole milestone in one session or one change.
- Keep one active slice per agent or worktree.
- Write a short plan before a multi-step task. Use `docs/plans/<task>.md` when the task spans more than one session.
- Record architecture choices in `docs/decisions/NNNN-<title>.md`.
- Update the todo list as work moves. Mark each item done when its check passes.
- Stop and ask the maintainer for architecture changes and the operator for deployment values.

## 2. Worktrees, branches, and checkpoints

### Worktrees

Use a worktree for each slice, spike, or fix when parallel work exists or when the task needs isolation.

- Create: `git worktree add ../refrisson-<slug> -b <type>/<slug>`.
- Branch types: `spike/`, `feat/`, `fix/`, `docs/`, `chore/`.
- Keep one concern per branch. Do not mix a schema change with unrelated UI work.
- If agents run in parallel, assign each agent its own worktree and file set. One agent owns integration.
- Keep `main` green. Integrate only after the slice checks pass.
- The maintainer makes every commit, merge, rebase, and push. The agent must not do these actions. A task such as "implement the next checkpoint" is not authorization. Only an explicit instruction in the current message that names the action is authorization.
- The agent stops after verification and gives a summary and a manual test plan. The maintainer tests, commits, merges, and pushes.
- Remove the worktree only after the maintainer confirms the branch merged or the spike closed.

### Checkpoints

Use a checkpoint before work that can go in several directions.

- Use the harness checkpoint tool before exploration, spikes, and risky refactors when it is available.
- Write the question and the exit condition in the plan before exploratory work.
- A spike stops when it answers the question, reaches its time box, or proves the default stack wrong.
- A spike time box is one day for S1, S2, and S3.
- Delete spike code after the ADR records the result. Do not merge spike code into production paths.
- Use a plan file as the recovery point when no checkpoint tool exists.

### Plans and ADRs

A plan file contains:

- Goal and non-goals
- Acceptance criteria
- Files, interfaces, and data changes
- Test cases and security impact
- Check commands
- Open questions and decisions needed

An ADR contains:

- Status: proposed, accepted, or superseded
- Context
- Decision
- Consequences and tradeoffs
- Date and approval

Write an ADR for stack changes, schema ownership rules, auth changes, credential handling, network exposure, data retention, or a spike result that changes the default plan.

## 3. Workstreams

| ID  | Workstream         | Main outputs                                                                                    | Primary checks                                          |
| --- | ------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| W1  | Docs and decisions | Product, architecture, PWA, security, testing docs, plans, ADRs                                 | Link check, maintainer review                           |
| W2  | Web PWA            | Vite React shell, design tokens, chat UI, notes, memory, settings, service worker               | Playwright WebKit, rendered checks, accessibility audit |
| W3  | API and data       | Hono routes, Drizzle schema, migrations, SQLite indexes, vault storage                          | Integration tests, migration tests, authorization tests |
| W4  | Assistant runtime  | Pi SDK sessions, provider adapter, tool allowlist, SSE stream, evals                            | Unit tests, contract tests, eval runs                   |
| W5  | Search and memory  | Search provider client, SSRF-safe fetch, memory extraction, review, forget, notes capture       | SSRF tests, eval cases, isolation tests                 |
| W6  | Security and ops   | Threat model, crypto, rate limits, audit log, Docker Compose, HTTPS runbook, backup and restore | Security tests, restore drill, secret scan              |

## 4. Spikes before M1

Run these spikes in M0. Each spike gets a branch and a one-page ADR.

### S1 — Pi SDK and per-account credentials

**Question:** Can the Pi SDK use a per-account provider credential and stream events without leaking the credential?

**Method**

- Check the chosen provider authentication method. Confirm whether it uses an API key, token, or OAuth flow.
- Start one in-process session with a test credential from an encrypted record.
- Record the event stream for text deltas, tool calls, tool results, stop, and errors.
- Check how resource loaders point at one account's vault.
- Check cancel behavior and error mapping.

**Exit condition:** A written ADR confirms the design, or it selects a small model transport adapter with Pi for sessions and tools.

### S2 — Auth library and passkeys

**Question:** Does a maintained TypeScript auth library cover passkeys, recovery codes, and cookie sessions for an installed PWA?

**Method**

- Verify passkey registration, sign-in, recovery code fallback, session list, revoke, and sign-out everywhere.
- Verify HttpOnly, Secure, SameSite cookies over HTTPS.
- Verify origin and CSRF behavior from the installed standalone app and from a browser tab.
- Verify the RP ID binds to the stable deployment hostname.

**Exit condition:** An ADR names the auth library and the session model, or it proposes a different maintained library. Do not select custom crypto.

### S3 — Installable PWA over HTTPS

**Question:** Do install, offline shell, and SSE streaming work on real devices over HTTPS on current iOS Safari/WebKit and one Chromium browser?

**Method**

- Install the shell from a browser tab with a valid manifest, icons, and splash images.
- Check standalone mode, safe-area insets, rotation, light and dark themes, and Back and Refresh controls.
- Check the offline shell and route fallback. Confirm the service worker caches no API or auth responses.
- Stream an SSE reply in the installed app. Test stop and reconnect.
- Defer Web Push delivery after v0.1.0. Keep push checks in `docs/future.md` for a later release.
- Note the behavior for a shared device with more than one account.

**Exit condition:** A written checklist and ADR confirm the PWA constraints. Any failed item becomes an M1 or M5 task with a maintainer decision.

## 5. Milestone task breakdown

Tasks are ordered. Later tasks can start only when their dependency check passes.

### M0 — Foundation

| ID    | Task                                                                                                                                  | Depends     | Check                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ---------------------------------------------------- |
| T0.1  | Keep `PRODUCT.md` product truth and baseline decisions current (created during bootstrap)                                             | —           | Maintainer review                                    |
| T0.2  | Write `docs/architecture.md` with stack, data model, API, SSE events, vault layout                                                    | T0.1        | Maintainer review                                    |
| T0.3  | Write `docs/pwa-checklist.md` for install, offline, and device tests; push checks are deferred                                        | T0.1        | Maintainer review                                    |
| T0.4  | Write `docs/security.md` threat model and key, SSRF, prompt-injection rules                                                           | T0.2        | Maintainer review                                    |
| T0.5  | Write `docs/testing.md` test levels and device matrix                                                                                 | T0.2, T0.4  | Maintainer review                                    |
| T0.6  | Bootstrap workspace: pnpm workspace, strict TypeScript, lint, format, Vitest, root scripts                                            | T0.2        | `check` passes                                       |
| T0.7  | Add CI: typecheck, lint, unit tests, Playwright WebKit smoke, secret scan                                                             | T0.6        | CI green                                             |
| T0.8  | Build Vite React PWA shell with manifest, icons, splash, safe areas, offline shell, route fallback, standalone controls, install hint | T0.5        | Install on a real device, offline load, WebKit smoke |
| T0.9  | Add mock API and seed/demo mode for UI review                                                                                         | T0.6        | Demo flow in browser                                 |
| T0.10 | Add Docker Compose, env example, healthcheck, HTTPS runbook                                                                           | T0.6        | Container serves shell and health route              |
| T0.11 | Run spike S1 and record ADR                                                                                                           | T0.2        | ADR                                                  |
| T0.12 | Run spike S2 and record ADR                                                                                                           | T0.2        | ADR                                                  |
| T0.13 | Run spike S3 and record ADR and checklist                                                                                             | T0.8, T0.10 | Real-device result                                   |
| T0.14 | Create `PRODUCT.md` and `DESIGN.md` with the `impeccable` skill before broad UI work                                                  | T0.1, T0.8  | Design context review                                |
| T0.15 | Record ADR for SQLite driver, Drizzle, FTS5, and WAL setup                                                                            | T0.6, T0.11 | ADR                                                  |

### M1 — Vertical slice

| ID    | Task                                                                                                                          | Depends                  | Check                                                 |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ----------------------------------------------------- |
| T1.1  | Implement SQLite schema, migrations, vault root, and atomic file writer                                                       | T0.15                    | Integration tests                                     |
| T1.2  | Implement auth, passkey onboarding, recovery codes, invite restriction, sessions, revoke                                      | T0.12                    | Auth integration tests                                |
| T1.3  | Add second account fixture and cross-account authorization test helper                                                        | T1.2                     | Isolation tests fail before route checks              |
| T1.4  | Implement encrypted credential add, test, and delete path                                                                     | T1.1                     | Credential crypto tests, no plaintext in DB or logs   |
| T1.5  | Implement provider call path and Pi session adapter                                                                           | T0.11, T1.4              | Contract tests with fake provider                     |
| T1.6  | Implement conversations, message persistence, SSE stream, stop, retry, and idempotency                                        | T1.5                     | API tests and stream tests                            |
| T1.7  | Implement auth screens and chat UI with streaming Markdown, model chip, stop, retry, edit, regenerate, copy, and history list | T1.6                     | WebKit smoke and rendered check                       |
| T1.8  | Implement memory file format, index, explicit "Remember this" proposal, recall, and source link                               | T1.1                     | Memory tests and eval baseline                        |
| T1.9  | Implement search provider client and SSRF-safe fetcher                                                                        | T1.1                     | SSRF unit tests                                       |
| T1.10 | Implement search toggle, citation rendering, source cards, and failure state                                                  | T1.9                     | WebKit smoke and API tests                            |
| T1.11 | Add settings provider credential and passkey/session UI, plus guarded first-run setup for fresh data dirs                     | T1.2, T1.4               | WebKit smoke, rendered check, settings and auth tests |
| T1.12 | Deploy the slice over HTTPS and run the mobile flow on real devices                                                           | T1.7, T1.8, T1.10, T1.11 | Real-device check for two accounts                    |

### M2 — Memory and notes

| ID    | Task                                                                                                                                                         | Depends                | Check                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | ---------------------------------------------------------------- |
| T2.1  | Build memory manager API and UI: search, filter, edit, delete, history, restore                                                                              | T1.8                   | Integration tests, WebKit smoke                                  |
| T2.2  | Add forget flow with audit record and recall stop                                                                                                            | T2.1                   | Remember/forget evals                                            |
| T2.3  | Add review queue, digest, stale date, duplicate and conflict detection                                                                                       | T2.1                   | Conflict and stale evals                                         |
| T2.4  | Add answer provenance panel with memory and note sources and feedback actions                                                                                | T1.6, T1.8             | WebKit smoke, citation tests                                     |
| T2.5  | Add incognito mode with no memory, note, or history reads or writes                                                                                          | T1.6                   | Incognito eval and isolation tests                               |
| T2.6  | Build notes API and UI with Markdown editor, tags, search, and delete                                                                                        | T1.1                   | Integration tests, WebKit smoke                                  |
| T2.7  | Add URL/text ingest and "Save to notes" from chat                                                                                                            | T2.6, T1.9             | Ingest tests, eval                                               |
| T2.8  | Add chat citations for notes                                                                                                                                 | T2.6                   | Citation tests                                                   |
| T2.9  | Add Markdown/JSON export, import, and full account export                                                                                                    | T2.1, T2.6             | Round-trip test                                                  |
| T2.10 | Add all M2 eval cases and record baseline and result runs                                                                                                    | T2.2–T2.9, T2.11–T2.14 | Eval report                                                      |
| T2.11 | Fetch selected web result pages with `safeFetch` and include bounded excerpts in search-backed answers                                                       | T1.9, T1.10            | SSRF, extraction, citation, and prompt-injection tests           |
| T2.12 | Generate a concise semantic conversation title after the first reply, preserving manual renames and falling back to the first-message title on model failure | T1.6, T1.7             | API tests, rename preservation, WebKit smoke, fallback test      |
| T2.13 | Prerequisite: wire the `memory_propose` assistant tool, `memory.proposed` SSE event, and pending-proposal storage for review                                 | T2.3, T1.6, T1.8       | Tool authorization, event, pending-proposal, and incognito tests |
| T2.14 | Add automatic memory retention prompts after chat turns with editable confirmation, dismiss, and review-queue routing and no automatic writes                | T2.13                  | API, WebKit, no-auto-write eval, and review routing tests        |

### M3 — Credentials and settings

| ID   | Task                                                                                                                                                                         | Depends     | Check                                                                                                    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------- |
| T3.1 | Harden credential lifecycle: test, delete, last-used time, key version, rotation path                                                                                        | T1.4        | Crypto and dump tests                                                                                    |
| T3.2 | Add provider adapter boundary for OpenAI-compatible and local endpoints without schema change                                                                                | T1.5        | Contract tests                                                                                           |
| T3.3 | Track per-account usage and add optional monthly cap                                                                                                                         | T1.6        | Usage tests, cap blocks call                                                                             |
| T3.4 | Add remaining settings API and UI: profile, timezone, notification preference storage without UI controls, install guide, privacy                                            | T1.11       | WebKit smoke, rendered check, settings tests                                                             |
| T3.5 | Add audit log for sign-in, credential changes, memory deletes, exports, account deletion                                                                                     | T1.2, T2.1  | Audit tests                                                                                              |
| T3.6 | Add account export and delete flow with confirmation                                                                                                                         | T2.9        | Delete and export tests                                                                                  |
| T3.7 | Add account model selector: default provider/model in Settings and per-conversation swap in Chat                                                                             | T3.2, T1.11 | Settings and Chat WebKit smoke, persisted selection, unavailable-model, and cross-account tests          |
| T3.8 | Add account-aware assistant context: profile name, time zone, current local date/time, sent-at message timestamps, visible message metadata, and product-aware natural voice | T3.4        | Context, time zone, timestamp, UI metadata, incognito, product awareness, voice, and cross-account tests |

### M4 — Notifications (deferred)

M4 was skipped for `0.1.0`. Push notification delivery is deferred after `0.1.0`. The useful polish tasks were moved into M5:

- T4.5 install onboarding and install hint verification became M5 T5.7.
- T4.6 translucent material tokens with solid fallbacks and reduced transparency became part of M5 T5.6.
- T4.7 empty, offline, reconnecting, error, and failed-tool states became part of M5 T5.6.
- T4.8 accessibility and UI review became part of M5 T5.6.

Notification delivery and Web Push tasks stay in [`docs/future.md`](future.md).

### M5 — Hardening, accessibility, and signoff

| ID   | Task                                                                                                                                       | Depends   | Check                                                           |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------- | --------------------------------------------------------------- |
| T5.1 | Write and test backup and restore scripts, including restore-time validation                                                               | T0.10     | Clean-host restore drill and corrupt-archive rejection          |
| T5.2 | Build the security test suite: SSRF, CSRF, XSS, path traversal, prompt injection, authz, key leakage, rate limits                          | M3        | Security suite passes                                           |
| T5.3 | Add prompt-injection page fixtures and confirm no tool call or rule change                                                                 | T5.2      | Injection tests                                                 |
| T5.4 | Add the full Playwright WebKit matrix for critical flows                                                                                   | M3        | e2e suite passes                                                |
| T5.5 | Finalize eval cases and record run summaries for the release candidate                                                                     | M2        | Eval suite passes                                               |
| T5.6 | Run accessibility and state polish: states, draft persistence, reduced transparency, touch targets, keyboard, screen reader, and UI review | T5.4      | Audit report, state matrix, fixed findings, and rendered checks |
| T5.7 | Complete install onboarding, add PWA app shortcuts, verify the install hint, and run the real-device PWA checklist                         | T5.1–T5.6 | Device check and signed checklist                               |
| T5.8 | Update docs, ADRs, roadmap, open design choices, and future ideas                                                                          | T5.1–T5.7 | Doc review, no stale decisions                                  |
| T5.9 | Run a release review against V1 scope and non-goals                                                                                        | T5.8      | Maintainer signoff                                              |

## 6. Testing strategy

| Level         | Scope                                                                              | Tools                                              | When                                  |
| ------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------- |
| Static        | Types, lint, format, secret scan                                                   | Project check and scanner                          | Every change                          |
| Unit          | Pure logic, parsers, path safety, crypto wrapper, memory rules, URL checks         | Vitest                                             | Every change                          |
| Integration   | API routes, SQLite migrations, vault writes, SSE stream, encryption at rest        | Vitest with temp SQLite and temp vault             | Route and data changes                |
| Authorization | Account A cannot read, update, or delete account B's resources                     | Shared test helper plus route tests                | Every user-owned route                |
| Contract      | Zod schemas and SSE event types shared by API and web                              | Vitest                                             | Shared contract change                |
| Security      | SSRF, CSRF, XSS, path traversal, prompt injection, rate limits, credential leakage | Vitest plus fixtures                               | Every security surface change and M5  |
| E2E           | Critical user flows in a browser                                                   | Playwright WebKit                                  | UI flow changes and milestone gates   |
| Evals         | Memory, notes, citations, incognito, isolation, characterization behavior          | `evals/` runner                                    | Prompt, memory, tool, or skill change |
| Device        | Install, passkey, SSE, safe areas, network on/off                                  | Current iOS Safari/WebKit and one Chromium browser | M0, M1, M5                            |

Test rules:

- Use temporary SQLite files and temporary vaults. Never use real account data.
- Keep tests deterministic. Do not call a live provider in the default test suite.
- Use a fake provider for stream, error, retry, and stop tests.
- For a behavior change, run the changed code tests and caller tests.
- Report the exact commands and results.

## 7. Security plan

Security work starts in M0 and continues in every slice.

- Write `docs/security.md` in M0. Cover accounts, sessions, passkeys, credentials, vault paths, web fetch, model tools, prompt injection, browser rendering, logs, backups, and deployment.
- Add a cross-account test helper in M1 before the first user route ships.
- Encrypt provider credentials in M1. Test that no plaintext appears in a database dump, log, error, or browser response.
- Build the SSRF-safe fetcher in M1. Test scheme rules, DNS and IP checks, redirects, size limits, content types, and timeouts.
- Sanitize Markdown and set CSP from the first chat screen.
- Allow only the listed V1 tools. Keep tool calls visible to the user in a collapsed step.
- Add origin and CSRF checks, login throttling, rate limits, and secure headers before M1 deploy.
- Add audit events in M1 for sign-in and credential changes. Add memory, export, and delete events in M2 and M3.
- Test backup and restore in M5. A backup is not valid until a restore works.

## 8. CI and quality gates

### Fast gate for each change

- Install with a frozen lockfile.
- Run typecheck, lint, unit tests, and secret scan.
- Run focused integration or Playwright tests for the touched surface when it exists.
- Build the web app and API.

### Milestone gate

- Run the full unit, integration, authorization, and security tests for the milestone.
- Run Playwright WebKit smoke tests.
- Run the eval suite after assistant behavior changes.
- Complete the real-device checklist when the milestone requires it.
- Update docs, ADRs, roadmap, and plan.

### Release gate

- Run all M5 checks.
- Complete a clean-host backup restore drill.
- Confirm no open design choice blocks use.
- Get maintainer signoff.

## 9. Bootstrap sequence

The first work after this plan is:

1. Maintainer reviews `PRODUCT.md`, `DESIGN.md`, and the baseline decisions.
2. Create ADR 0001 for the workspace and tooling choices.
3. Bootstrap the workspace and root scripts. Update the command table in `AGENTS.md`.
4. Add the CI workflow and secret scan.
5. Build the PWA shell and install it on a real device.
6. Run spikes S1, S2, and S3 in order. Record one ADR for each.
7. Review the spike findings with the maintainer before M1 starts.
8. Start M1 with schema, vault writer, and auth.

Do not start the chat UI before the auth, storage, and stream contracts have tests.

## 10. Risks and mitigations

| Risk                                                                     | Effect                             | Mitigation                                                                                                               |
| ------------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Pi SDK does not cleanly accept per-account credentials                   | Architecture change late in M1     | Run spike S1 in M0. Use a small transport adapter if needed.                                                             |
| Auth library passkey support is incomplete for installed PWAs or cookies | Rework of sign-in and sessions     | Run spike S2 in M0. Verify on real devices before UI work.                                                               |
| HTTPS hostname changes after passkey registration                        | Users must register passkeys again | Choose a stable hostname before S2 and record it in the deployment docs.                                                 |
| SSE streaming fails or drops in standalone browsers                      | Broken chat on mobile              | Test early in S3. Add reconnect and error states. Keep a non-stream fallback decision ready.                             |
| Web Push behavior differs across browser versions and installed modes    | Unreliable notifications           | Defer push delivery after v0.1.0. Revisit declarative push and service worker fallback when reminders or briefs need it. |
| Shared device mixes accounts or passkeys                                 | Privacy risk and sign-in confusion | Test the shared device case in S3. Support a fallback sign-in method.                                                    |
| Prompt injection from web pages or notes                                 | Tool misuse or memory pollution    | Treat all content as untrusted. Use a tool allowlist. Require confirmation for sensitive writes. Add injection evals.    |
| Credential leak through logs or errors                                   | Provider account compromise        | Encrypt at rest. Redact logs. Add dump and log tests. Never return full secrets.                                         |
| SQLite on a network share                                                | Corruption and lock errors         | Keep the database on local disk. Document the deployment rule.                                                           |
| Scope creep into shared spaces or connectors                             | V1 slips                           | Enforce non-goals in `AGENTS.md`. Put new ideas in P1 or the maintainer backlog.                                         |
| Auto memory rewrites lose facts                                          | Loss of trust                      | Store provenance, status, history, and review. Require review for conflicts and sensitive facts.                         |

## 11. Decision log

Record accepted decisions in `docs/decisions/` with a four-digit number. The release candidate records:

- 0001 — Workspace and tooling
- 0002 — SQLite driver, Drizzle, FTS5, and WAL
- 0003 — Auth library and passkey session model (after S2)
- 0004 — Pi SDK credential and streaming model (after S1)
- 0005 — First-account setup and account settings
- 0006 — Liquid Glass UI stack and surface direction
- 0007 — Installable PWA and offline shell
- 0008 — Deployment origin and passkey RP ID

Baseline product decisions:

- Private accounts only in V1. No shared space.
- Passkeys primary with recovery codes.
- Per-account provider credentials. No shared instance-wide key.
- Provider and model are configurable; sample config sets a default.
- HTTPS deployment with no required public exposure.
- Start with empty vaults. Seed data is for demo mode only.

## 12. Status tracking

Update this table at milestone close and when a milestone starts.

| Milestone | Status      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0        | In progress | Workspace, shared contracts, demo API, PWA shell, docs, CI, container, ADRs 0001–0008 recorded, and spikes S1–S2 landed. Spike S3 and real-device checks remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| M1        | In progress | T1.1-T1.12 landed: SQLite schema/migrations/vault, Better Auth passkeys/recovery/sessions, two-account authorization fixture, encrypted provider credentials, Pi provider call adapter, conversation API/SSE/idempotency, auth and onboarding screens with live chat UI, memory format/index/recall, settings UI, first-run setup, web search UI, and HTTPS deployment. S3 real-device checks remain open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| M2        | In progress | T2.10 eval report in `evals/REPORT.md` with baseline and result deterministic runs (14 covered cases, no pending case) and the ambiguous-request ask-before-write rule, T2.13/T2.14 `memory_propose` assistant tool with pending-proposal storage, `memory.proposed` SSE event, editable chat prompt with accept/dismiss, and `GET /api/memory-proposals` listing and no automatic memory write, T2.12 semantic conversation titles after the first reply with manual-rename preservation and derived-title fallback, T2.9 Markdown/JSON memory export-import and full account export/restore, T2.8 note chat citations with `note_search`/`note_read` sharing the turn citation sequence with memory tools, T2.7 URL/text note capture and Save to notes from chat, T2.6 Markdown notes with tags, search, delete, and a Notes editor, T2.5 incognito conversations with in-memory state, a persistent marker, no memory or note tools, and no stored rows, T2.4 answer provenance with memory tools, persistent memory citations, and answer feedback, T2.11 native web tools, T2.3 memory review queue and weekly digest with stale, duplicate, and conflict detection, T2.2 permanent memory forget and audit log UI, and T2.1 memory manager with search, filters, edit, delete, history, restore, and active-only recall landed on slice branches. The chat prompt uses Refrisson assistant rules, each send/retry/edit seeds recent conversation history from SQLite, local development shares `.env.dev` and `data/dev`, and `Remember this` asks a dedicated server extraction prompt for one concise memory proposal over that context. Live-model eval runs remain manual checks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| M3        | In progress | T3.1 credential lifecycle: previous master key versions, atomic rotation command, last-used updates, provider-only `credential.rotated` audit rows, encrypted metadata preserved, dump and log leak tests. T3.2 provider adapter boundary: built-in Pi providers with base URL override, configured custom providers as OpenAI-compatible local endpoints, model calls through `/chat/completions`, and missing-endpoint configuration errors. T3.3 per-account usage: `usage_events` rows, `GET /api/usage` summary and provider breakdown, Settings usage panel, and optional global (`MONTHLY_USAGE_CAP_TOKENS`) and per-provider (`PROVIDER_MONTHLY_USAGE_CAP_TOKENS`) caps that block calls with `USAGE_CAP_REACHED`. T3.4 settings API and UI: `user_settings` table, `GET/PATCH /api/settings` for profile name, validated IANA time zone, and notification preferences, Settings profile and time zone forms while stored notification preferences have no controls, install guide, and `/settings/privacy` page. T3.8 account context and message timestamps: default assistant sessions receive a delimited account context with profile name, IANA time zone, current local date/time, and UTC offset; prior and current messages carry sent-at timestamps in the account time zone; stored message content stays unchanged, profile names are escaped, and title, memory-proposal, and note-curation sessions omit account context. The chat UI shows visible message timestamp metadata in the account time zone. The default assistant prompt describes Refrisson and its main features, tells the assistant to guide users to relevant controls without exposing prompt internals, and uses a warm, calm, capable, and natural voice with clear sentences, active voice, answer-first replies, and no em dashes, en dashes, or semicolons. T3.5/T3.6 export audit events and confirmed account deletion: memory and account exports write text-free audit events; `DELETE /api/account` requires session, trusted origin, and `DELETE` confirmation; deletion aborts active turns, clears incognito state, removes owner rows, old audit rows, associated invites, and the account vault, writes one `account.deleted` marker with a null user ID, expires session cookies, and leaves other accounts intact; Settings provides a slide-to-confirm delete action and clears local data. T3.7 account model selector: `GET /api/models` returns a per-account provider/model catalog with Pi context window, max output, and input/output prices per 1M tokens where available; `user_settings` stores nullable `default_provider`/`default_model`; `conversations` stores nullable `provider`/`model`, per-chat context usage, and a nullable compaction summary and boundary; Settings saves the default pair; Chat swaps one conversation without changing the default, shows a scrollable grouped model picker with metadata and a context usage popover, and offers manual compaction while long chats auto-compact older turns before a new turn; assistant messages record the used provider/model; invalid or unavailable selections fail before messages or network calls; Settings panels are grouped into semantic General, Access, Providers, and Data sections; and account export/import preserves conversation overrides. All M3 tasks are implemented. |
| M4        | Deferred    | Skipped for v0.1.0. Push notification delivery is parked. T4.5-T4.8 moved to M5 T5.6 and T5.7.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| RC2       | Done        | Released as `v0.1.0-rc.2`: tightened memory conflict detection with reasons, conflict list/dismiss/resolve tools, memory review summary, batch and merge proposals, pending-proposal listing and duplicate/conflict checks, higher search limits, memory and note browse tools, full note bodies with content hashes, `rename_chat`, detached server-side reply generation with partial persistence and stream reattach, compact chat chrome and wider composer, collapsed Memory review with persisted state and badges, `/proposals` bulk review screen, and RC2 eval cases.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| RC3       | Done        | Released as `v0.1.0-rc.3`: unified memory and note proposal review with a server-verified claim gate, agent URL capture to the Notes Inbox with persisted citations, evidence and review-by dates on agent-created notes, weekday/substitution/lifecycle memory conflict detection, hardened safe fetch, bounded diffs, queue reads, hydration, and rescans, decluttered Notes page with history-routed editor panes, unified Markdown prose rendering with navbox table repair, and RC3 acceptance and eval coverage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| M5        | In progress | T4 accessibility, state polish, install/device checks, and UI review are folded into T5.6-T5.7. Push delivery is deferred. v0.1.0 finish items add restore-time backup validation, draft persistence, and PWA app shortcuts to T5.1, T5.6, and T5.7. T5.1 adds encrypted backup and restore commands, archive validation, clean-host restore drill, and deployment runbook. T5.2 adds the API and Markdown security test suite for headers, CSRF, rate limits, cross-account isolation, path traversal, SSRF, prompt injection, XSS, and key leakage, and enforces Better Auth origin checks in tests. T5.3 adds prompt-injection page fixtures and deterministic tests for untrusted-labelled page content, unchanged rules and tool allowlists, blocked exfiltration fetches, and no memory or note writes. T5.4 adds the `webkit-desktop` and `webkit-phone` Playwright projects and a shared critical-flow suite covering auth/setup, chat, search citations, memory and notes, incognito/history, settings/account safety, offline shell, CSP, and overflow checks. T5.5 finalizes all 15 eval cases, requires covered cases in `evals/run.mjs`, maps the security suite into cross-account and prompt-injection coverage, and records the release candidate run in `evals/REPORT.md`. A model checks follow-up adds Settings > Providers > Model checks and `POST /api/model-checks`, with six isolated behavior checks, token-use warning, per-check results, usage recording, and no document or proposal writes. A demo seed follow-up adds `pnpm seed` with a reset-safe demo account, sample conversations, memories, notes, capture inbox item, and one-time recovery-code sign-in. T5.6 adds per-conversation chat drafts, offline draft typing, reconnect retry with the same idempotency key, failed-tool status and labelled output, 44px glass/group/switch/slider/date targets, 16px input checks, solid-surface computed-style checks, the desktop/phone accessibility spec, and `docs/accessibility.md` with the audit report and state matrix. T5.7 adds manifest shortcuts for New chat, Notes, and Memory; iOS and Chromium browser-tab install onboarding with persistent dismissal and standalone hiding; the Settings install action; desktop/phone PWA install checks in `apps/web/e2e/pwa-install.spec.ts`; and the updated checklist with a real-device signoff table in `docs/pwa-checklist.md`. T5.8 reconciles release docs and records ADRs 0007-0008. Remaining real-device signoff and the T5.9 release review remain open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     …                                                                                                                                                                                                                 |
