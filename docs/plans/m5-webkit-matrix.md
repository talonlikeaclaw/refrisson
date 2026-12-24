# M5 T5.4 - Playwright WebKit critical-flow matrix

## Goal

Run one deterministic critical-flow browser suite on WebKit at desktop Safari and phone sizes, so every critical user journey is checked in both layouts instead of only as desktop smoke coverage with isolated mobile checks.

## Non-goals

- Chromium or Firefox browser coverage, real-device Safari checks, or install/passkey hardware checks; those remain T5.6 and the device checklist.
- New product behavior, API routes, schemas, or live provider calls.
- Replacing the existing desktop smoke suite or duplicating every smoke edge case in both viewports.
- M4 notifications and push behavior.

## Acceptance criteria

- `apps/web/playwright.config.ts` defines `webkit-desktop` and `webkit-phone` projects.
- `webkit-desktop` runs the existing smoke suite plus `critical-flows.spec.ts`.
- `webkit-phone` runs `critical-flows.spec.ts` with a 390x844 touch/mobile WebKit profile.
- The critical-flow suite covers auth/setup, chat streaming and edits, web search citations, memory and note save/management, incognito/history, settings and account safety, and the offline shell.
- Critical flows assert there is no document-level horizontal overflow on representative screens and no CSP violations during the journey.
- `pnpm e2e` passes with both projects; `pnpm check` stays green.
- Roadmap, testing, security, README, and plan status match the new matrix.

## Files and interfaces

- `apps/web/playwright.config.ts` - desktop and phone WebKit projects.
- `apps/web/e2e/critical-flows.spec.ts` - critical-flow matrix shared by both projects.
- `docs/plans/m5-webkit-matrix.md` - this plan.
- `ROADMAP.md`, `docs/plan.md`, `docs/testing.md`, `docs/security.md`, `README.md` - T5.4 status and test inventory.

## Data and security notes

- Browser flows continue to use the stateful `mockApi.ts` route handlers and the existing temporary E2E server data dir. No real account, provider, search, or vault data is used.
- The phone project uses an iPhone WebKit device profile with `isMobile`, `hasTouch`, and a 390x844 viewport. It is browser automation, not a substitute for T5.6 real-device checks.
- Playwright runs both projects with `reducedMotion: "reduce"` so glass springs and dialog animations settle deterministically under load and headed runs. Motion-specific visual review remains part of the manual device checklist.
- The critical suite keeps the existing CSP monitor and asserts no security-policy violations and no document-wide horizontal overflow.
- No production code path changes.

## Test cases

- Auth gate: signed-out root redirects to sign-in, recovery mode opens, and a fresh instance redirects through setup to onboarding in both projects.
- Chat core: streamed Markdown and code copy, edit, regenerate, and stop work with the message composer in both layouts.
- Web search: search toggle, source cards, expanded source detail, reload persistence, and request search flag work in both layouts.
- Memory and notes: save a chat reply to memory and a note draft, then edit/search/delete/restore memory and create/search/edit/delete a note.
- Incognito and history: incognito sends no saved conversation or source trace, and history search/rename/pin/archive/restore/delete work.
- Settings and account safety: appearance controls, provider credential add/test/remove, and account delete cancel then slide confirmation work in both layouts.
- Offline shell: the built shell reloads offline with the offline banner in both WebKit projects.
- Matrix-level checks: each critical flow has no CSP violations and representative screens stay within the viewport width.

## Exit check

```bash
pnpm check
pnpm e2e
```

## Manual test plan

No manual browser test is needed beyond `pnpm e2e`; the matrix runs both WebKit projects locally and in CI. To inspect the browser behavior directly:

```bash
cd /home/talon/Code/active/refrisson-m5-webkit-matrix
pnpm build
pnpm --filter @refrisson/web exec playwright test --project=webkit-desktop --project=webkit-phone --headed
```

Expected: desktop smoke plus critical-flow tests and phone critical-flow tests pass. Playwright global teardown removes the temporary data directory; no server or cleanup command is required. Real-device install, passkey, safe-area, and Chromium checks remain T5.6.

## Handoff

1. The agent runs the exit checks in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
