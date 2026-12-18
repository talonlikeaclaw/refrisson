# Quiet stone and liquid-glass chrome

## Goal

Refine the Sunlit Carafe visual world without replacing it. Flatten the stone ground and reading surfaces. Replace the two-row gradient top bar with a compact, single-row liquid-glass capsule. Use the same glass material for the mobile bottom dock. Keep the Sunlit Carafe motif, Bottle Green palette, signal-only colour rule, provenance ribbons, type, and controls.

## Non-goals

- No new visual world, illustration, logo, or font.
- No behaviour, route, data, or API change.
- No push notification, memory, notes, or settings work.
- No motion or ambient animation system.
- No overlay top bar that scrolls content underneath. The top bar stays in layout flow.

## Acceptance criteria

- The light and dark ground are flat. No ambient radial blobs remain.
- Panels, composer, buttons, user bubbles, and auth screens use flat colour. No decorative linear gradient fill remains on those surfaces.
- The top bar is one row. It uses a translucent Bottle Green glass capsule with blur, a 1px specular rim, and a soft shadow.
- On desktop, the side rail is a full-height Bottle Green column with the brand at the top, navigation below, and the carafe anchored at the bottom. The top bar lives in the main column.
- On desktop, a 44px button collapses the side rail to a 76px icon rail. The choice persists in local storage. Navigation stays reachable and labeled.
- The bottom dock uses the same glass material.
- The brand mark has no glossy pseudo-element.
- Solid transparency mode and `prefers-reduced-transparency: reduce` show opaque chrome and no blur.
- Existing chat, auth, settings, history, and responsive flows work as before.
- Rendered screenshots at 390×844 (light, dark, standalone) and 1280×800 (light, dark) show the new chrome.
- `pnpm check` and the focused Playwright WebKit smoke suite pass.
- The Impeccable detector reports no new mechanical findings on the changed files.
- `DESIGN.md` and the chat surface brief record the glass chrome material.

## Files and interfaces

- `apps/web/src/styles/tokens.css`: flat ground, panel, auth, bubble, and action tokens; new `--glass-shell-*` and `--glass-blur` tokens; solid and reduced-transparency fallbacks.
- `apps/web/src/styles/app.css`: remove decorative gradients and highlights; rebuild `.topbar` as one row; restyle `.brand-mark`, `.bottom-dock`, `.composer`, `.button--primary`, `.send-button`, `.user-bubble`, `.profile-avatar`, `.auth-screen`.
- `apps/web/src/components/AppShell.tsx`: single-row top bar markup with `.topbar__start`, `.topbar__divider`, and `.topbar__meta`.
- `DESIGN.md`: document flat ground and the glass chrome material.
- `.impeccable/surfaces/src-pages-chatpage-tsx.md`: update the first-viewport note to match the single-row glass bar.
- `docs/ROADMAP.md`: no scope or decision change.

## Data and security notes

None. This change touches only CSS tokens, markup structure, and design documentation. Accessibility constraints stay: 44pt targets, 16px inputs, focus rings, safe-area insets, light/dark themes, reduced motion, and reduced transparency.

## Test cases

- Existing WebKit smoke tests cover sign-in, setup, chat, memory, search, tool steps, settings, passkeys, sessions, and invites.
- Visual capture at mobile and desktop sizes, light and dark themes.
- Visual capture with `data-transparency="solid"` to confirm the solid fallback.
- Impeccable detector run over the changed web source files.

## Exit check

```bash
pnpm check
pnpm e2e
```

## Manual test plan

1. Install dependencies in the worktree.

   ```bash
   cd /home/talon/Code/active/refrisson-quiet-stone-glass
   pnpm install
   ```

2. Build the worktree.

   ```bash
   pnpm build
   ```

3. Start the shared dev profile and app.

   ```bash
   pnpm dev
   ```

4. Open `http://localhost:5173/setup` in a browser in a tab at 390×844 and at 1280×800. Sign in or create the first account. The sign-in screen shows the flat Bottle Green ground and the Sunlit Carafe.
5. Open `http://localhost:5173/`. Check the top bar. Expected: one compact rounded glass capsule with the R mark, a divider, and the conversation title. The Private pill and model chip sit on the right. No glow line and no glossy badge.
6. Open the browser developer tools and set the device width to 390 px. Expected: the brand name hides, the title truncates, and the primitives keep 44 px targets.
7. Open Settings and switch appearance to Dark. Expected: the ground stays flat, the top bar and bottom dock stay translucent glass with visible rim contrast.
8. Open Settings and set reduced transparency to Solid. Expected: the top bar and bottom dock become opaque Bottle Green and blur stops.
9. Confirm forgot / sign-in / chat / memory / notes / settings screens still work with no overlap.
10. Stop `pnpm dev` with Ctrl+C. No cleanup is needed outside the worktree.

Automated tests cover WebKit smoke flows. Visual screenshots are captured during verification.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
