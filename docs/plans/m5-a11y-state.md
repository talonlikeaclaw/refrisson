# M5 T5.6 - Accessibility and state polish

## Goal

Finish the accessibility, state, and UI polish pass for the release candidate. Add chat draft persistence, make the offline and reconnecting states usable, make failed tools explicit, fix audit findings for touch targets, inputs, focus, and reduced transparency, and record the audit report and state matrix.

## Non-goals

- New product behavior, API routes, schemas, or dependencies.
- Install onboarding, PWA app shortcuts, and real-device checks (T5.7).
- Documentation review (T5.8) and the V1 release review (T5.9).

## Acceptance criteria

- An unsent normal-chat composer draft survives reload and offline periods. Each conversation keeps its own draft. Incognito drafts are never written to browser storage.
- The composer accepts a draft while offline; send remains disabled until the browser is online.
- A network interruption during a reply shows a visible `Reconnecting…` state, retries the same idempotent turn when the connection returns, and falls back to the error state with `Try again` if reconnection fails.
- A failed tool step shows a visible `Failed` label and its error output, and screen readers can announce the failure status.
- Empty, offline, reconnecting, error, and failed-tool states are covered in `docs/accessibility.md`.
- Rendered WebKit checks cover desktop and phone touch targets (>=44px), input text size (>=16px), keyboard focus, skip links, horizontal overflow, and reduced-transparency solid surfaces.
- The release a11y audit records findings and fixes in `docs/accessibility.md`.

## Files and interfaces

- `apps/web/src/lib/preferences.ts` - draft storage helpers keyed by conversation id.
- `apps/web/src/pages/ChatPage.tsx` - draft load/save/clear, offline typing, reconnect state, and idempotent turn retry.
- `apps/web/src/components/AssistantTurn.tsx` - failed-tool status semantics.
- `apps/web/src/components/AppShell.tsx` - offline/reconnecting banner behavior.
- `apps/web/src/styles/app.css` - touch target, focus, reconnect, and state polish.
- `apps/web/src/styles/tokens.css` - reduced-transparency and solid fallback verification.
- `apps/web/e2e/accessibility.spec.ts` - rendered a11y and state checks for desktop and phone.
- `apps/web/e2e/critical-flows.spec.ts` and `apps/web/e2e/mockApi.ts` - draft and state fixture support.
- `apps/web/playwright.config.ts` - include the accessibility spec in the phone project.
- `docs/accessibility.md` - audit report and state matrix.
- `docs/testing.md`, `docs/architecture.md`, `ROADMAP.md`, `docs/plan.md` - T5.6 notes and status.
- `docs/plans/m5-a11y-state.md` - this plan.

## Data and security notes

- Drafts stay in browser local storage under `refrisson.draft.*`. They contain no credentials or tokens and are cleared by sign-out and account deletion through `clearClientCaches`.
- Incognito drafts stay in memory only and are never saved.
- Reconnection retries reuse the original idempotency key, so a retried send cannot create duplicate messages.
- Eval and test fixtures use temporary data and fake providers only.

## Test cases

- Normal chat draft survives reload; two conversations keep separate drafts; sending clears the draft.
- Incognito chat writing does not create a `refrisson.draft.*` entry.
- Offline composer accepts text, keeps the draft, and disables send.
- Network drop during a send shows `Reconnecting…`, retries once online, and completes the reply without duplicate messages. A permanent failure shows the error state and `Try again`.
- Failed tool result renders `Failed` text and error output with an accessible status.
- Touch targets are at least 44px and inputs use at least 16px text on chat, memory, notes, settings, and auth screens at phone and desktop viewports.
- Skip links, focus-visible outlines, keyboard menu traversal, heading hierarchy, and no horizontal overflow pass at phone and desktop sizes.
- Solid surfaces and reduced transparency remove blur and glass highlights.

## Exit check

```bash
pnpm check
pnpm e2e
```

## Manual test plan

1. Start the demo locally from the worktree:

```bash
cd /home/talon/Code/active/refrisson-m5-a11y-state
pnpm build
pnpm seed
pnpm start
```

Open `http://localhost:3000`, sign in with the printed recovery code, and open Chat.

2. Draft persistence:

- Type `unsent draft check` in the composer. Do not send.
- Reload the page. Expected: `unsent draft check` remains in the composer.
- Open History and select another conversation, type a different draft, then return. Expected: each conversation restores its own draft.
- Start an incognito chat and type `incognito draft check`. Expected: no `refrisson.draft.*` key contains that text in developer tools Local Storage.
- Send a normal message. Expected: its draft key is removed.

3. Offline and reconnecting states:

- Open developer tools Network and set the browser offline. Expected: the offline banner shows, the composer still accepts typing, and Send is disabled.
- Restore the connection. Expected: the banner clears and Send is enabled.
- Start a reply with a slow response and disconnect the network during streaming. Expected: `Reconnecting…` appears. Restore the network. Expected: the reply resumes or finishes and the conversation shows one user message and one assistant message.
- If reconnection fails, expected: the error banner shows `Try again`, and the unsent text stays in the composer.

4. Accessibility spot check:

- Press Tab from the top of each screen. Expected: `Skip to content` appears first, then controls show a visible focus ring.
- At 390x844 width, use browser device emulation to confirm buttons are at least 44px tall, inputs are at least 16px, and no page scrolls horizontally.
- Set `prefers-reduced-transparency: reduce` or toggle `Use solid surfaces` in Settings > General > Appearance. Expected: glass blur and highlights stop; panels remain opaque and readable.
- Test light and dark themes and 120% text size. Expected: labels stay readable and controls do not overlap.

5. Cleanup:

```bash
rm -rf apps/api/data
```

STOP `pnpm start` with Ctrl+C after the checks.

## Handoff

1. The agent runs the exit checks in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
