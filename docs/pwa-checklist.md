# PWA checklist

## Current M0 shell status

- [x] Web manifest with name, short name, colors, display mode, scope, and icons.
- [x] 192px, 512px, maskable 512px, and Apple touch icons. The icons are provisional placeholders.
- [x] Head meta tags: viewport-fit cover, theme color, web app capable, Apple title.
- [x] Service worker precaches the app shell. It does not cache `/api/*`.
- [x] Route fallback to `index.html` in the API server and service worker.
- [x] Offline banner when `navigator.onLine` is false.
- [x] Standalone detection. Back and Refresh controls show only in installed mode.
- [x] Safe-area padding on the top bar and bottom dock.
- [x] Light and dark themes, plus a solid-surface preference and system reduced-motion support.
- [x] Install hint shown only in an iOS browser tab, never in standalone mode.
- [x] Strict CSP from the production server.
- [ ] Declarative Web Push and service worker push fallback (deferred after v0.1.0; see [`future.md`](future.md)).
- [ ] Real-device test signoff (M0 and M5 exit gate).
- [ ] Full iOS splash image set if needed after device review.

## Install checks

1. Serve the built app over HTTPS with a stable hostname.
2. Open the app in a browser tab.
3. Install to Home Screen on iPhone or iPad, or use the install option on Android and desktop.
4. Confirm the app opens in standalone mode without browser controls.
5. Confirm Back and Refresh controls work in standalone mode.
6. Confirm the install hint does not show in standalone mode.

## Offline and cache checks

- Build the web app and start the production server.
- Load the app once and wait for the service worker to activate.
- Turn off the network and reload.
- Confirm the app shell loads, the offline banner shows, and no private API response is served from cache. A signed-in reload without a network connection renders the shell instead of redirecting.
- Confirm a private API response has `Cache-Control: no-store`.
- Confirm logout clears local storage, session storage, and non-precache caches while keeping the app-shell precache.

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
