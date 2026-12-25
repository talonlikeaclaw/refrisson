# 0007 — Installable PWA and offline shell

- **Status:** accepted (2026-12-25)
- **Context:** Refrisson must install on phone and desktop, keep a useful app shell offline, show a clear offline and reconnect state, and avoid caching private account data. The PWA shell existed from M0, then gained draft persistence, reconnect handling, install onboarding, and app shortcuts in M5 T5.6 and T5.7. Push delivery is deferred after v0.1.0.
- **Decision:**
  - Use `vite-plugin-pwa` with Workbox `generateSW`, `registerType: "autoUpdate"`, `injectRegister: "script"`, `clientsClaim: true`, and `skipWaiting: true`.
  - Precache only built app-shell assets. Use `navigateFallback: "index.html"` with a `navigateFallbackDenylist` for `/api/`. Do not runtime-cache API responses, auth state, or private data.
  - Declare a standalone manifest with scope, theme colors, 192px and 512px icons, a maskable 512px icon, an Apple touch icon, and shortcuts for New chat (`/`), Notes (`/notes`), and Memory (`/memory`), each with a 192px icon. Icons remain provisional placeholders.
  - Show the offline banner when `navigator.onLine` is false. Standalone mode shows Back and Refresh controls and keeps safe-area padding on top and bottom chrome.
  - Persist unsent normal-chat drafts in local storage for reloads and offline typing. Keep incognito drafts in memory only. Send stays disabled until the browser is online.
  - When a reply stream drops, show `Connection lost. Reconnecting...` and retry the same request with its original idempotency key while online. Stop remains available. After bounded retries, fall back to the normal error state.
  - Show the install hint only in browser tabs. iOS gets Share and Add to Home Screen steps. Chromium gets an `Install app` action from the captured `beforeinstallprompt` event. Persist dismissal and hide the hint and action in standalone mode or after `appinstalled`. Settings > General > Install guide exposes the same install action when available.
  - Keep push delivery and background sync out of v0.1.0. Add Web Push only after install, with an opt-in prompt, a reason before the system prompt, and a new ADR.
- **Consequences:**
  - Service worker updates replace older precaches through Workbox cleanup. Any change to precache rules must preserve the `/api/` exclusion and cache-clear behavior on sign-out and account deletion.
  - Browser tests run against the built API and web server so the manifest, service worker, CSP headers, and route fallback match production.
  - Real-device installation, standalone behavior, offline shell, passkeys, and SSE streaming remain an M5 exit gate in `docs/pwa-checklist.md`.
  - The install hint and manifest contain no account data. Deferred push work remains in `docs/future.md`.
- **Date and approval:** 2026-12-25, recorded during T5.8 from the accepted M0, T5.6, and T5.7 implementation.
