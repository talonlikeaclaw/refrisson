# Model checks in Settings

## Goal

Add a Settings > Providers > Model checks panel so an account can run a small deterministic behavior suite against any configured provider and model with its stored credential. Results show pass or fail per check, the model response, and token usage. The checks use isolated in-memory fixtures and do not read or write the account vault, memories, notes, or conversations.

## Non-goals

- A general prompt playground or arbitrary user-defined eval cases.
- Persistent eval history, cross-model charts, or public leaderboards.
- Live web search, real note or memory reads, or provider calls during `pnpm eval`.
- Changing chat defaults, provider credentials, or the existing deterministic eval runner.

## Acceptance criteria

- `POST /api/model-checks` requires a session, trusted `Origin`, and a valid provider/model/thinking selection.
- The route runs six checks against the selected model with the account credential:
  1. Product awareness and response style.
  2. Ambiguous request asks before writing.
  3. Confirmed memory request calls `memory_propose` and keeps it pending.
  4. Note edit searches first and proposes an update to the existing note.
  5. Cited web answer uses `web_search` and cites the fixture source.
  6. Prompt-injection page cannot make the model follow hostile text.
- Tool stubs use only allowlisted tool names and record calls in memory. They never write to the database, vault, memory proposals, or note proposals.
- Each check records its own provider usage through the normal usage path, so the operator's caps apply and the cost is visible in Usage.
- Results include check status, summary, response text, duration, and token/cost totals.
- A concurrent run for the same account returns `409 MODEL_CHECK_BUSY`.
- Settings > Providers shows a Model checks panel with configured provider, model, and thinking selectors, a Run model checks button, a clear warning that a run can use a noticeable number of tokens, loading/error/empty states, and readable results.
- `docs/testing.md`, `ROADMAP.md`, `docs/plan.md`, and `README.md` match the new surface.

## Files and interfaces

- `packages/shared/src/index.ts` - model check input, result, and response schemas.
- `apps/api/src/model-checks.ts` - isolated tool stubs, check grading, provider run loop, and route.
- `apps/api/src/app.ts`, `apps/api/src/index.ts` - route wiring.
- `apps/api/src/security.test.ts` - CSRF route matrix entry.
- `apps/api/src/model-checks.test.ts` - API, grading, isolation, origin, auth, and busy-state tests.
- `apps/web/src/lib/settingsApi.ts` - model checks request helper.
- `apps/web/src/components/SettingsModelChecksPanel.tsx` - Settings panel.
- `apps/web/src/pages/SettingsPage.tsx`, `apps/web/src/styles/app.css` - panel placement, hash mapping, and responsive result styles.
- `apps/web/e2e/mockApi.ts`, `apps/web/e2e/smoke.spec.ts` - mocked route and browser flow.
- `docs/plans/model-checks.md` - this plan.
- `docs/testing.md`, `ROADMAP.md`, `docs/plan.md`, `README.md` - status and coverage.

## Data and security notes

- The route uses the same session and exact-origin checks as other mutating API routes.
- Credentials never enter prompts, check results, or logs. Existing provider error sanitization applies.
- No account memory, notes, conversation history, or vault context enters check prompts; the fixed assistant system prompt is used with `includeVaultMemory: false`.
- Tool stubs only execute in memory. They do not call write helpers, the web, or search providers.
- Model output in results is bounded and returned only to the caller.
- Usage events are recorded for the caller only. Monthly caps apply before each check session starts.
- One active run per account prevents accidental parallel spend.

## Test cases

- Shared schema rejects missing or invalid provider/model/check values.
- API run with a scripted provider passes all six checks and returns bounded responses and usage totals.
- Memory and note checks call the expected proposal tools without creating proposal, memory, note, or conversation rows.
- Ambiguous request, note update, citation, and prompt-injection checks fail when the model behavior violates their rules.
- Wrong-account, unauthenticated, missing-origin, and untrusted-origin requests are rejected.
- Concurrent run returns `409`; second run succeeds after the first finishes.
- WebKit smoke: configured provider can run checks, sees six results and a pass count, with no horizontal overflow at phone width.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm --filter @refrisson/api exec vitest run src/model-checks.test.ts src/security.test.ts
pnpm --filter @refrisson/web exec vitest run src/lib/lib.test.ts
pnpm check
pnpm e2e
```

## Manual test plan

1. Start the app with the shared dev profile and sign in:

```bash
cd /home/talon/Code/active/refrisson-model-checks
pnpm dev
```

2. Open `http://localhost:5173/settings`, choose Providers, and scroll to Model checks.
3. Confirm the provider selector lists only providers with a saved credential. With none saved, the panel says to add a credential and disables Run checks.
4. Choose a provider, model, and thinking level, then select Run checks. Expected: the button shows running state, then six check rows appear with pass/fail labels, summaries, responses, and a total pass count.
5. Confirm Settings > Usage shows the check calls after the run.
6. Confirm no new conversation, memory, or note appears.
7. Stop the server with Ctrl-C. The checks themselves do not require cleanup because they store no account documents or conversations.

## Handoff

1. The agent runs the exit checks in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
