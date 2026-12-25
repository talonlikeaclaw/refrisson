# M5 T5.7 - Install onboarding, app shortcuts, and PWA checklist

## Goal

Finish install onboarding for the release candidate, add PWA app shortcuts for New chat, Notes, and Memory, verify install hint behavior in browser tabs and in standalone mode, and add the real-device PWA signoff checklist.

## Non-goals

- Push notification delivery.
- Final documentation review and V1 release review (T5.8 and T5.9).
- Real-device signoff performed by the agent.

## Acceptance criteria

- The web manifest declares shortcuts for New chat, Notes, and Memory, each with an icon and route.
- Each shortcut route opens the right signed-in screen.
- The iOS install hint stays visible in an iOS browser tab, dismisses persistently, and never renders in standalone mode or after `appinstalled`.
- Chromium browsers that supply `beforeinstallprompt` can open the native install prompt from the chat install hint and from Settings > General > Install guide.
- Installed mode continues to hide the install hint.
- Automated WebKit checks cover manifest shortcuts, iOS hint behavior, Chromium prompt behavior, dismissal, and standalone hiding.
- `docs/pwa-checklist.md` records the automated checks and the remaining real-device signoff table.

## Files and interfaces

- `apps/web/vite.config.ts` - manifest shortcuts for New chat, Notes, and Memory.
- `apps/web/src/lib/pwa.ts` - pure install hint eligibility rules.
- `apps/web/src/lib/installPrompt.ts` - captures `beforeinstallprompt` and `appinstalled`, exposes prompt action and React state.
- `apps/web/src/main.tsx` - initializes the install prompt listener before render.
- `apps/web/src/components/InstallHint.tsx` - iOS instructions and install prompt action.
- `apps/web/src/pages/SettingsPage.tsx` - install action in the install guide when the browser prompt is available.
- `apps/web/src/styles/app.css` - install hint action layout.
- `apps/web/src/e2e/pwa-install.spec.ts` - manifest shortcut, install hint, dismissal, prompt, and standalone checks.
- `apps/web/playwright.config.ts` - include the PWA install spec in desktop and phone projects.
- `docs/pwa-checklist.md` - status updates, automated verification, and real-device signoff table.
- `docs/architecture.md`, `docs/testing.md`, `docs/future.md`, `ROADMAP.md`, `docs/plan.md`, `README.md` - T5.7 notes and status.

## Data and security notes

- The manifest contains only static app metadata and same-origin routes; no credentials or account data.
- `beforeinstallprompt` is captured without storing user data; `appinstalled` clears the deferred prompt and hides the hint.
- The install action uses the browser's native install prompt; Refrisson does not request notification permissions or write account data.
- Real-device checks use the existing HTTPS Tailnet deployment or another trusted HTTPS origin; do not test passkeys over an IP address.

## Test cases

- Manifest fetch returns shortcuts named `New chat`, `Notes`, and `Memory` with URLs `/`, `/notes`, and `/memory`, plus icons.
- Visiting each shortcut URL while signed in opens the matching screen.
- iOS browser tab shows `Install Refrisson` with Share and Add to Home Screen steps.
- Dismissing the iOS hint hides it and keeps it hidden after reload.
- Standalone display mode and the `appinstalled` event hide the hint.
- Dispatching `beforeinstallprompt` shows an `Install app` action; clicking it invokes the browser prompt and hides the hint after the choice resolves.
- Settings > General > Install guide exposes the same install action when the browser prompt is available.

## Exit check

```bash
pnpm check
pnpm e2e
```

## Manual test plan

1. Start the demo from the worktree or deploy the built app over trusted HTTPS:

```bash
cd /home/talon/Code/active/refrisson-m5-pwa-install
pnpm build
pnpm seed
pnpm start
```

Open `https://endeavouros.tail56f1e1.ts.net` (or another HTTPS origin), sign in with the printed recovery code, and open Chat.

2. Install hint:

- On iOS Safari in a browser tab (not installed), open Chat. Expected: `Install Refrisson` shows Share > Add to Home Screen steps.
- Tap the dismiss control and reload. Expected: the hint stays hidden.
- On Chromium Android or desktop in a browser tab, open Chat from an installable origin. Expected: `Install app` appears in the hint or in Settings > General > Install guide.
- Tap `Install app`. Expected: the browser install prompt opens.
- Open the installed app. Expected: the install hint and install action do not appear.

3. PWA app shortcuts:

- Long-press the installed app icon on iOS/Android or right-click the installed desktop app icon.
- Expected shortcuts: `New chat`, `Notes`, and `Memory`.
- Open each shortcut. Expected routes: Chat with a new conversation, Notes, and Memory.

4. Offline and standalone:

- Open the installed app, confirm Back and Refresh controls work.
- Load the app once, turn off the network, and reload. Expected: app shell loads, offline banner shows, no private API response is cached.
- Confirm the install hint is hidden in standalone mode.

5. Real-device signoff:

- Record device, OS, browser, date, and result in the signoff table in `docs/pwa-checklist.md`.
- Repeat on current iOS Safari/WebKit and one Chromium browser.

6. Cleanup:

```bash
rm -rf apps/api/data
```

Stop `pnpm start` with Ctrl+C after the checks.

## Handoff

1. The agent implements, runs the exit checks in the worktree, and stops without commit, merge, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer performs the real-device signoff, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
