# Future ideas

This document assigns candidate ideas to versions after `0.1.0`. It is not a commitment. Each item needs maintainer approval, an ADR for stack, schema, security, or network changes, and an eval gate for assistant behavior.

## Version map

| Version | Theme                  | Main scope                                                                           | First gate                                     |
| ------- | ---------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------- |
| v0.1.0  | Release finish         | Restore-time backup validation, draft persistence, and PWA app shortcuts (landed)    | M5 checks; device signoff and T5.9 review open |
| v0.2    | Workspace and trust    | Sandboxed workspace, HTML artifacts, prompt modes, approvals, and source controls    | Security model and ADR                         |
| v0.3    | Skills and evals       | User and agent-authored skills with review, permissions, and eval gates              | Skill permission and eval specification        |
| v0.4    | Projects and daily use | Projects, research, memory maintenance, multimodal capture, and operations hardening | Scope review with maintainer                   |
| v0.5    | Connected assistant    | Optional connectors, shared spaces, platform features, and localization              | Only if a real need appears                    |

Keep each release small. Keep V1 privacy and control rules intact.

## v0.1.0 — Release finish (landed)

All v0.1.0 finish items are in the release candidate. Remaining release work is device verification and signoff, not new features.

- **Backup validation (landed in M5 T5.1).** `pnpm restore` decrypts and validates the archive, manifest, tree layout, symlinks, and SQLite integrity before it writes target data. Wrong-key, tampered, and truncated archives fail without changing target data. The clean-host restore drill is in `docs/deployment.md`. There is no separate verify-only `pnpm backup` mode in v0.1.0.
- **Draft persistence (landed in M5 T5.6).** Keep an unsent composer draft across reloads and offline periods. Send still requires a connection. Incognito drafts stay in memory only.
- **PWA app shortcuts (landed in M5 T5.7).** Manifest shortcuts open New chat, Notes, and Memory. Keep the install hint hidden in standalone mode.

## v0.2 — Workspace and trust

Implementation checkpoints, the ADR decision gate, and peer research are in [plans/v0.2-workspace-trust.md](plans/v0.2-workspace-trust.md). The peer review covers Khoj, Open WebUI, Mem0, Letta, AnythingLLM, LibreChat, and Zep. Keep explicit user control, non-destructive memory history, account-private workspace scoping, and sandboxed artifact panels. Do not copy shared groups, automatic memory extraction, or third-party artifact runtimes.

### Sandboxed agent workspace

Give each account a separate workspace for agentic work. The workspace must not give an agent access to other accounts, server secrets, or the host filesystem.

- Workspace directory with file list, read, write, create, move, and delete tools.
- Isolated execution for commands, with CPU, memory, time, process, and disk limits.
- Network access denied by default. Add an explicit allowlist only after review.
- Modes: Chat (no tools), Plan (read-only), Act (approved writes and commands), and Private for incognito chats (web tools only, no saved context).
- User approval for writes, command execution, and outbound network use.
- Snapshot and restore for workspace files before destructive actions.
- Audit rows for tool calls, approvals, denials, and workspace changes.
- Clear display of tool calls as collapsed steps with inputs and results.
- Workspace export and delete path. Account deletion must remove workspace data.

Risk: sandbox escape, command injection, resource exhaustion, and prompt injection from files or web content. Do not ship without a separate security model, threat-model tests, and a maintainer decision.

### Rendered HTML artifacts

Let the assistant create small HTML, CSS, and JavaScript artifacts and preview them in a sandboxed pane. This is similar to a generated mini-app or report viewer.

- Save artifacts as files in the account workspace or notes.
- Render each artifact in an isolated frame with no access to app cookies, session storage, or same-origin APIs.
- Use a separate origin or a strict sandbox. Do not run generated JavaScript on the app origin.
- Block network access by default. Show a clear error when an artifact tries to load external content.
- Keep a source view and a rendered view.
- Let the user download or save an artifact as a note.
- Run CSP and XSS tests against hostile artifact content.

Risk: script execution, credential exfiltration, frame escape, and third-party content. This feature needs an ADR before implementation.

### Prompt modes and role models

- Add Chat, Plan, and Act modes to the composer, with a single Private mode for incognito chats.
- Show the active mode and the tools it permits.
- Allow a per-role model and thinking level for chat, planning, skill work, and support tasks.
- Record the model and thinking level used for each assistant message.

### Step-up approval and activity

- Require a fresh passkey check before agent commands, workspace writes, connector sends, or destructive actions. Do not rely only on a slide confirmation.
- Show tool calls, approvals, denials, workspace changes, and rollback points in one activity timeline.
- Let the user restore a workspace snapshot.

### Memory and source controls

- Add a Settings choice between simple composer controls and per-turn Memory and Pages toggles.
- Let an account block or allow web domains, disable web fetch for a turn, and see which domains an answer used.
- Add bounded public GitHub repository and YouTube source readers, plus approved import of a public repository snapshot into the account workspace. Source access stays app-side and the executor stays offline.
- Keep private repositories, GitHub tokens, browser-cookie YouTube access, automatic dependency installation, and automatic execution of imported code out of v0.2.

## v0.3 — Skills and evals

Procedural skills let an account teach the assistant a repeatable workflow. Store skills as Markdown files in `vaults/<userId>/skills/`. SQLite can index them, but the files must stay canonical.

### Skill lifecycle

- A skill has a name, description, instructions, scoped tool allowlist, version, owner, and optional eval cases.
- A user can create, edit, enable, disable, version, and delete a skill.
- An agent can propose a new skill or an update. A proposal stays pending until the user reviews it.
- The user sees the permission and tool changes before accepting a proposal.
- A skill cannot expand its own tool allowlist or change system rules.
- Show exactly what a skill can read, write, and call before the user enables it.
- Each skill run records its version, tools, and approvals.
- Skill proposals and changes write audit rows without storing private prompt text.

### Skill evals

- Each skill can carry deterministic fixture cases and live model checks.
- `pnpm eval` includes active skill cases, so a broken skill fails the release gate.
- Settings adds a Skill checks panel beside Model checks.
- A user-run skill check shows pass or fail, the model response, token use, and a warning about token cost.
- A skill cannot become active until its eval gate passes and the user approves it.
- Let a user turn a good answer or a corrected mistake into a local regression case. Redact or replace private text before storing the case.
- Track pass rate, latency, token use, and cost across model and skill versions. Keep the default deterministic suite fast.
- Export a skill and its eval cases as a signed or hashed bundle. Import it as a pending proposal. Do not add a public marketplace in V1.

Risk: a skill can become an indirect prompt-injection path. Treat agent-authored skills as untrusted until review. Keep deterministic tests for permission, tool, and prompt-injection boundaries.

### Prompts and preferences

- Let a user save a prompt or short workflow as a reusable command.
- Let an account set a default tone, response length, language, and standing instructions. Apply them only to assistant sessions and keep support sessions unchanged.

## v0.4 — Projects and daily use

- **Projects.** Add project instructions, files, project-only or layered memory, and project model defaults. Keep account memory private unless the user explicitly links it to a project.
- **Deep Research mode.** Show a plan, progress, source list, cancel action, and a final cited report. Keep tool allowlists and citation provenance.
- **Memory maintenance.** Merge duplicate memories with review, resolve contradictions with the user, refresh stale memories, and create reviewed summaries.
- **Correction log and weekly lint.** Record user corrections and review candidate memory or note changes. Keep changes as proposals until approval.
- **Scheduled opt-in briefs and reminders.** Run read-only briefs on a schedule and show results in the app. Add push delivery only if a real need appears.
- **Richer notes follow-up.** Note lifecycle states, review dates, the review queue, contradiction register, and capture inbox quarantine have landed. Add backlinks, a graph view, PDF ingest, chunked retrieval, and deeper review workflows.
- **Voice and multimodal capture.** Add voice input, optional read-aloud, image input, OCR, and screenshot capture.
- **Import paths.** Import Markdown folders, Obsidian notes, and common assistant exports into the inbox for review. Keep source files out of model context until promoted.
- **Watched pages and feeds.** Let a user watch a page or RSS feed and send changes to the capture inbox. Run on an opt-in schedule with clear cost and egress limits.
- **PWA Share Target.** Let a phone share a URL or selected text into the note inbox.
- **Single-item export.** Export one conversation or note as Markdown, print, or PDF. Keep full-account export as the canonical backup.
- **Provider health and fallback.** Show recent errors and rate limits, then let an account choose a fallback model when the primary model is unavailable.
- **Model comparison.** Add side-by-side model checks for cost, speed, and quality.
- **Local embeddings.** Improve saved-context retrieval without sending private data to a third party.
- **Per-conversation and per-project budgets.** Show an estimated cost before a large run and stop or warn when a budget is reached. Keep the existing global and provider caps.
- **Sensitive-data guard.** Warn before a model call when a prompt or fetched page includes obvious secrets, and let the user cancel. Do not log the detected value.
- **Per-account rate limits.** Add daily token and request limits beyond the existing global and per-provider caps.
- **Retention controls.** Let an account set retention for incognito logs, audit rows, and temporary artifacts. Keep deletion explicit and auditable.
- **Backup key rotation.** Add backup key rotation and scheduled backup examples. A backup should not count as valid until a check proves it can restore.

## v0.5 — Connected assistant and platform

Add these only if a real household or small-group need appears.

- Allowlisted connectors for email, calendar, messaging, and MCP servers.
- Shared spaces with shared notes, memory, comments, expiring links, and per-item permissions.
- Optional Web Push after install with categories, quiet hours, badge, and route-aware tap handling.
- Native mobile features, widgets, Share Extension, Siri, and native notification actions.
- Encrypted sync between devices, if operators ask for it and the key model is sound.
- Optional encrypted vault at rest for notes, memory, and workspace files. This needs a key model that still supports server-side search and restore.
- Read-only operator admin view for invites, users, usage caps, backup status, and audit review. Keep the CLI as the source of truth until this is useful.
- Localization and right-to-left layout: add a language preference, translated UI strings, and model response language rules.
- Household display mode: a locked read-only view for a shared kitchen tablet if a real need appears.
- Public federation or public signup only after a new privacy and abuse model. Do not add public sharing without that model.

## Not planned for now

- Public skill marketplace.
- Broad browser automation and autonomous outbound actions.
- Connector sprawl and arbitrary MCP servers.
- Full offline-first local database sync. The server is the central source of truth.
- Native wrappers for the sake of avoiding the PWA.

## Evaluation and release rules

- Add an eval case for each new assistant tool, skill, or prompt behavior.
- Keep deterministic evals in the default suite. Keep live provider checks manual and show token-use warnings.
- Every new tool needs a permission entry, UI visibility, audit behavior, and cross-account tests.
- Every new network path needs an SSRF and egress review.
- Every new rendered content path needs CSP and XSS tests.
- Every new stored object needs export and account-deletion coverage.
- Keep Markdown canonical in the vault. Keep SQLite as a rebuildable index.
- Keep V1 non-goals until a maintainer accepts a new security model and ADR.
