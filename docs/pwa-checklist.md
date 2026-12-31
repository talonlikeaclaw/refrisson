# PWA checklist

## Current shell status

- [x] Web manifest with name, short name, colors, display mode, scope, icons, and shortcuts for New chat, Notes, and Memory.
- [x] 192px, 512px, maskable 512px, and Apple touch icons. The icons are provisional placeholders.
- [x] Head meta tags: viewport-fit cover, theme color, web app capable, Apple title.
- [x] Service worker precaches the app shell. It does not cache `/api/*`.
- [x] Route fallback to `index.html` in the API server and service worker.
- [x] Offline banner when `navigator.onLine` is false.
- [x] Standalone detection. Back and Refresh controls show only in installed mode.
- [x] Safe-area padding on the top bar and bottom dock.
- [x] Light and dark themes, plus a solid-surface preference and system reduced-motion support.
- [x] Install hint shown in browser tabs with iOS instructions or the Chromium install action, dismissible, and never shown in standalone mode.
- [x] Settings install guide adapts to standalone and iOS contexts, exposes the browser install action when available, and describes the installed app shortcuts.
- [x] Strict CSP from the production server.
- [ ] Declarative Web Push and service worker push fallback (deferred after v0.1.0; see [`future.md`](future.md)).
- [ ] Real-device test signoff (M0 and M5 exit gate; use the table below).
- [ ] Full iOS splash image set if needed after device review.

## Automated checks

- `apps/web/e2e/pwa-install.spec.ts` runs on `webkit-desktop` and `webkit-phone`.
- Manifest shortcuts return `New chat` (`/?new=1`, always a fresh composer), `Notes` (`/notes`), and `Memory` (`/memory`) with 192px icons, and each route opens the expected screen. The manifest `start_url` stays `/` and resumes the last conversation.
- The iOS browser-tab hint shows Share and Add to Home Screen steps, persists dismissal, and hides after `appinstalled`.
- Standalone mode hides the install hint even when a browser install prompt is offered.
- A synthetic `beforeinstallprompt` event shows the `Install app` action in Chat and Settings, invokes the browser prompt, and clears the action after the choice resolves.

## Install checks

1. Serve the built app over HTTPS with a stable hostname.
2. Open the app in a browser tab.
3. Confirm the install hint shows in the browser tab and stays hidden after opening the installed app.
4. Install to Home Screen on iPhone or iPad, or use the install option on Android and desktop. On Chromium, confirm the `Install app` action opens the native prompt from Chat or Settings > General > Install guide.
5. Confirm the app opens in standalone mode without browser controls.
6. Confirm Back and Refresh controls work in standalone mode.
7. Long-press the installed app icon on mobile or right-click the installed desktop app icon. Confirm `New chat`, `Notes`, and `Memory` shortcuts open the Chat new-conversation screen, Notes, and Memory.

## Offline and cache checks

- Build the web app and start the production server.
- Load the app once and wait for the service worker to activate.
- Turn off the network and reload.
- Confirm a cold offline launch with no verified session shows the neutral `Can't reach Refrisson` shell with `Try again` (no composer, no sign-in redirect, no private draft text), and that a previously verified open document can still draft offline. No private API response is served from cache.
- Confirm a private API response has `Cache-Control: no-store`.
- Confirm logout clears local storage, session storage, and non-precache caches while keeping the app-shell precache.

## Service worker updates

- The worker registers in prompt mode: a waiting update shows `Update ready. Close all Refrisson windows, then reopen to update.` and never reloads or activates under open windows, so in-progress edits and older lazy chunks in other windows stay intact.
- To verify manually, build two web bundles, serve the first, open the app in two windows with an unsaved edit, swap the served bundle, then confirm the notice in a third window, save/discard the edit, close all windows, reopen, and confirm the new bundle controls with the notice gone.
- Real-device rows below remain unsigned: install, shortcuts, rotation/keyboard, VoiceOver, passkey, and SSE on physical iOS/Chromium are not covered by the automated WebKit runs.

## Layout and accessibility checks

- Check 390x844 and 1280x800 viewports.
- Confirm 44pt minimum touch targets and 16px minimum input text.
- Check light, dark, and system themes.
- Check reduced transparency and reduced motion preferences.
- Check landscape rotation and safe-area insets on a phone with a notch or home indicator.
- Check keyboard focus order, focus rings, screen-reader names, and text contrast.
- Check the composer, citation beads, source rows, proposal actions, and navigation.

## Push checks (deferred after v0.1.0)

Keep these checks for a future release. Do not run them for v0.1.0. See [`future.md`](future.md).

- Ask for permission only after the user installs the app and taps enable.
- Explain the reason before the system prompt.
- Store subscriptions by endpoint, account, and device label.
- Delete subscriptions on 404 or 410.
- Test declarative Web Push JSON and the service worker fallback handler.
- Confirm a notification tap opens the right in-app route.
- Confirm unsubscribe stops delivery.
- Test with the network or overlay off and on.

## Device matrix

- Current iOS Safari and WebKit, installed and browser tab.
- Current Chromium on Android or desktop, installed and browser tab.
- Desktop wide layout.
- Shared device with more than one account.

## Real-device signoff

The M5 exit gate stays open until a maintainer records results on current iOS Safari/WebKit and one Chromium browser. Use the Tailnet HTTPS deployment (`https://endeavouros.tail56f1e1.ts.net`) or another trusted HTTPS origin. Do not test passkey sign-in over an IP address.

| Check                                                             | iOS Safari / WebKit | Chromium |
| ----------------------------------------------------------------- | ------------------- | -------- |
| Device, OS, and browser version                                   |                     |          |
| Install from a browser tab                                        | [ ]                 | [ ]      |
| Opens standalone without browser controls                         | [ ]                 | [ ]      |
| Back and Refresh controls work in standalone mode                 | [ ]                 | [ ]      |
| Install hint visible in a browser tab                             | [ ]                 | [ ]      |
| Install hint hidden in the installed app                          | [ ]                 | [ ]      |
| Chromium `Install app` action opens the native prompt             | n/a                 | [ ]      |
| Shortcuts `New chat`, `Notes`, and `Memory` open the right routes | [ ]                 | [ ]      |
| Offline shell loads and offline banner shows                      | [ ]                 | [ ]      |
| No private API response is served from cache                      | [ ]                 | [ ]      |
| Safe areas, rotation, 390x844/1280x800, 44px targets, 16px inputs | [ ]                 | [ ]      |
| Light, dark, reduced motion, and reduced transparency             | [ ]                 | [ ]      |
| Passkey sign-in, recovery sign-in, and SSE streaming              | [ ]                 | [ ]      |
| Multi-account shared device behavior                              | [ ]                 | [ ]      |
| Reviewer and date                                                 |                     |          |
