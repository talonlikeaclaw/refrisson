# RC3 acceptance test plan (manual, real devices)

Scope: everything `feat/rc3-acceptance` adds over `main` (`edeffef`, v0.1.0-rc.2) —
commits `20239d4` (unified proposal review + agent-tool hardening) and `0305523`
(UX polish, settings simplification, PWA fixes) — plus the main-worktree patch
migrated onto rc3 (data-router migration, citation tracing/focus, provider
onboarding guidance, Settings hash deep links, `aria-current` nav).

Surfaces:

| Surface             | URL                                          | Notes                                                                                           |
| ------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Desktop Firefox     | `https://endeavouros.tail56f1e1.ts.net:8444` | Same machine, Tailscale up. Firefox has no PWA install; test tab mode + Settings install guide. |
| Phone Safari tab    | `https://endeavouros.tail56f1e1.ts.net:8444` | `talons-iphone-15-pro`, Tailscale app connected, same Wi‑Fi or Tailscale route.                 |
| Phone installed PWA | Home-screen icon from the URL above          | Standalone WebKit shell; most phone-only checks belong here.                                    |

Record results in the signoff table at the end. Note device, OS, browser
version, and build (`git -C refrisson-rc3 rev-parse --short HEAD`).

## 0. Server bring-up (rc3 worktree, port 3250 behind Tailscale :8444)

`tailscale serve` already maps `https://endeavouros.tail56f1e1.ts.net:8444` →
`127.0.0.1:3250` (verified with `tailscale serve status`). The backend is the
built API server from the rc3 worktree, using the **dedicated Tailscale test
profile** — not the shared dev profile:

- Secrets: `data/rc3-tailscale.env` (`BETTER_AUTH_SECRET`,
  `CREDENTIAL_MASTER_KEY` only).
- Data: `data/rc3-tailscale/` (SQLite + vaults, 1 existing account whose
  passkey is bound to the `:8444` hostname). Do not point this server at
  `refrisson/data/dev/` — that is the `localhost:5173` dev profile.

```sh
cd /home/talon/Code/active/refrisson-rc3
pnpm build   # shared + web + api; already run for the migration commit
set -a; source data/rc3-tailscale.env; set +a
DATA_DIR=$PWD/data/rc3-tailscale \
PORT=3250 HOST=127.0.0.1 NODE_ENV=production \
APP_ORIGIN=https://endeavouros.tail56f1e1.ts.net:8444 \
AUTH_TRUSTED_ORIGINS=https://endeavouros.tail56f1e1.ts.net:8444 \
node apps/api/dist/index.js
```

Migrations `0015` (note-proposal `changes_json`) and `0016`
(`web_page_cache`, `web_page_urls`, source hashes) are already applied to
this DB. **Before first start on new code, snapshot `data/rc3-tailscale/`**
(or `pnpm backup` with the same env) and keep backups mode `0600`.

Quick health checks before touching devices:

```sh
curl -sk https://endeavouros.tail56f1e1.ts.net:8444/ | head    # app shell HTML
sqlite3 data/rc3-tailscale/refrisson.sqlite \
  "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'web_page%';"
```

### Sign-in caveat (read first)

The dedicated test DB already has an account whose passkey is bound to the
`endeavouros.tail56f1e1.ts.net` hostname — sign in with that passkey on both
devices. If a device has no usable authenticator, fall back to:

1. **Recovery-code sign-in** with a code saved at registration (works on any
   origin), then register a passkey for this origin in Settings → Access.
2. **Fresh invite account**: with the same env as above exported, run
   `pnpm --filter @refrisson/api invite:create -- --email you@example.test --name You`
   from the rc3 worktree; open the printed `/onboarding?invite=…` URL on the
   target device, register a passkey there, save the recovery codes.
3. **Demo tour only**: `pnpm seed` (development env, dedicated `DATA_DIR`)
   resets `demo@refrisson.local` and prints a one-time recovery code. Skip
   for acceptance sign-off; useful for a fast visual pass.

Do not test passkeys over the Tailscale IP (`100.114.241.90`) — use the
MagicDNS name.

Automated gates run on this tree at the migration commit:
`pnpm lint` ✅, `pnpm typecheck` ✅, `pnpm test` ✅ (365 tests),
`pnpm build` ✅. Full `pnpm e2e`: 110 passed, 2 flaky (passed on retry),
4 failed — all 4 fixed and re-run green targeted on `webkit-desktop`
(Enter-key draft handling, migration copy updates, and an empty-chat
centering assertion that also fails on pristine `0305523`). Re-run
`pnpm verify` before final sign-off if you want a single clean sweep,
plus `pnpm eval`.

## 1. Auth and onboarding

- [ ] Signed-out visit to `/` redirects to `/sign-in`; on a fresh DB, to `/setup`.
- [ ] Invite onboarding: invalid/expired token shows a clear error; valid token
      registers passkey, shows 10 recovery codes once.
- [ ] Recovery-code sign-in works; a reused code is rejected.
- [ ] Passkey sign-in on phone (Face ID) and desktop Firefox.
- [ ] Settings → Access → Sessions: list shows this device; revoke kills that
      session (other device must re-sign-in).
- [ ] Sign-out clears local state; back button does not resurrect the shell data.

## 2. Chat core

- [ ] Send a message; reply streams; Stop works; Retry and Edit-last regenerate
      without duplicating turns.
- [ ] Per-conversation drafts: type in chat A, switch to B, draft preserved;
      incognito draft never persists (reload → gone, no history row).
- [ ] Incognito: “Start incognito chat” confirmed via inline dialog, banner/
      modes chip visible, “Turn off incognito chat” restores normal mode.
- [ ] Composer: Enter sends on desktop; Shift+Enter newline; in a multiline
      draft Enter does **not** submit (migrated behaviour); on phone the send
      button is ≥44px and keyboard does not cover the composer
      (`interactive-widget=resizes-content`).
- [ ] History: open sheet/drawer, search, scroll older pages; force a failed
      older-page load (briefly stop server) → inline retry recovers.
- [ ] Rename a conversation (manual title survives new replies); timestamps
      show in the account time zone.
- [ ] Model picker: per-conversation override persists across reload; account
      default shown as “Account default”; unavailable model shows a clear error.
- [ ] Thinking-level menu shows the default meta line.
- [ ] Context popover: “Chat context” meter + **Compact context** action;
      older messages summarise and chat continues coherently. (Rc3 copy
      “Conversation size / Summarize older messages” was intentionally replaced.)
- [ ] Error states render above the composer (not buried in the thread):
      missing provider → “Configure provider” deep-links to
      `#provider-credentials`; offline send → plain-language network error.
- [ ] Detached generation: send, background/lock phone or close laptop lid,
      return → reply completed and persisted; reopening a streaming
      conversation reattaches (`Latest` jump button behaviour: hidden while a
      cited source is already in view; appears when scrolled away).

## 3. Citations and sources (incl. migrated tracing)

- [ ] Web search on: answer contains citation beads with legible numbers.
- [ ] Tap/Enter a bead → thread scrolls the source row into view; if already
      visible at the bottom it stays put (no jump).
- [ ] Active citation highlights **only** its ribbon path (`is-tracing`);
      other ribbons dim/hide; source row toggle receives focus after scroll.
- [ ] Sources shelf: collapsed on phone with Show/Hide; “show all” reveals the
      rest; after reload, source cards persist with quotes/snippets/links.
- [ ] App-internal links in answers (e.g. `/notes`) open in-app instead of
      leaving the PWA; external links open safely (`noreferrer noopener`).
- [ ] Raw HTML / `javascript:` links in model output are neutralised.

## 4. Provider onboarding guidance (migrated)

- [ ] With no credential configured, a fresh chat shows the missing-provider
      guidance (not a raw API error) and links to Settings → Providers.
- [ ] “Choose default model” onboarding link appears when no default model is
      set and deep-links to `#default-model`.
- [ ] After adding a credential (Settings → Providers → Add → Test), guidance
      disappears and chat works. Bad key → test failure message, key not saved
      as default.
- [ ] Credential list shows last-used time; delete removes it; chat then shows
      guidance again.

## 5. Memory

- [ ] List loads; search filters; status tabs (Active/Deleted/Forgotten…)
      filter correctly; counts/badges update.
- [ ] Edit a memory inline; Delete → Deleted (stops being used in chat);
      Restore brings it back; Forget asks confirmation and removes permanently
      (gone after reload, history scrubbed).
- [ ] History snapshots: open history, restore an older version.
- [ ] Review section: collapsed by default, remembered open/closed after
      reload; stale/conflict digest counts shown; “mark reviewed” clears flags;
      a stale memory surfaces in review with its reason.
- [ ] “Review pending proposals” link carries back-state: Proposals shows
      “Back to Memory” and returns there.
- [ ] Review-by dates: set/clear a date in the note-style date input; display
      format is human-readable; today/overdue states are distinguishable.

## 6. Notes

- [ ] Create note (title, comma tags, body, evidence selector, status,
      review-by date); Preview renders Markdown incl. tables and long code
      lines without horizontal page overflow.
- [ ] Unsaved guard (in-page): edit, then try New note / Capture / opening
      another note → inline confirm (“Discard unsaved note changes?”) blocks;
      confirmed discard drops edits. Same for capture and inbox-item drafts
      with their own messages.
- [ ] Unsaved guard (history): with a dirty note draft, press browser Back
      (and, in the installed PWA, the standalone Back control) → “Leave this
      page?” inline confirm appears and the URL stays on `/notes`; Cancel
      keeps the draft, Leave page discards and navigates. Automatable via
      `guards dirty notes against browser Back` in `smoke.spec.ts`.
- [ ] Unsaved guard (refresh/close): reload or close the tab with a dirty
      draft → the **native browser unload prompt** appears (not InlineConfirm;
      pages cannot render a custom dialog for unload). Staying keeps the
      draft; leaving/reloading loses it.
- [ ] Undo on capture/inbox discards restores fields and clears the error.
- [ ] Search + tag filters + status segmented filter combine; empty state
      offers “Clear filters” (filtered) or “Create a note” (unfiltered).
- [ ] Lifecycle: mark stale/archived; archived notes leave the default list.
- [ ] Review queue: due notes listed with per-item errors shown inline on
      failure; marking reviewed requires a valid date.
- [ ] Contradictions: register lists the pair; resolve keep-both and
      archive-one both work.
- [ ] Capture inbox: URL capture and text capture land quarantined; promote
      creates the note (source URL preserved), discard removes it.
- [ ] Delete note asks inline confirmation; note gone after reload.
- [ ] Editor heading receives focus when opening the editor (keyboard flow).

## 7. Unified proposals (`/proposals`)

- [ ] Queue mixes memory + note proposals; pending count shown in Memory.
- [ ] Memory proposal: edit text, Accept writes exactly the edited text,
      Dismiss writes nothing; card does not reappear after reload.
- [ ] Note proposal: draft edits title/body/tags/status/evidence; changed
      fields are highlighted (diff view); review-by date via the glass date
      reel; Accept creates/updates the note with only confirmed fields.
- [ ] Claim gate: prompt the assistant to “save a memory saying …” — no memory
      is written until its proposal is accepted; assistant text alone never
      claims a save that did not happen.
- [ ] Stale proposal: accept the same proposal twice (two tabs) → second
      attempt gets a clear already-resolved message, no duplicate write.
- [ ] Back link returns to the originating page (Memory or Notes).
- [ ] Chat-originated proposals also appear in the queue (not only inline).

## 8. Settings

- [ ] Section nav (General / Access / Providers / Data): selecting a section
      updates the URL hash (`#provider-credentials` etc.), scrolls to top on
      no-hash, moves focus to the section heading, and survives reload;
      deep link from chat opens the right section focused.
- [ ] General: profile name + IANA time zone persist and affect chat
      timestamps; appearance (theme, text size, reduced transparency →
      solid-surface fallback) applies immediately and persists.
- [ ] **Notifications panel is gone** (intentional rc3 removal); no dead
      controls remain.
- [ ] Providers: default model save + per-conversation override interplay;
      model picker shows pricing/context metadata; model checks run and
      report pass/fail per model.
- [ ] Access: passkeys add/list/delete; recovery codes regenerate once-
      displayed; sessions revoke; invites create (link shown once) and list.
- [ ] Data: usage panel totals by provider; audit log shows recent
      sign-in/credential/export events newest-first with no secrets or memory
      text; memory export → re-import round-trips; full account export
      contains no credential material.
- [ ] Privacy page renders; Back from Privacy returns correctly.
- [ ] Delete account (throwaway account only): slide-to-confirm, then the
      account is gone and its session is dead.

## 9. Web tools (search/fetch, cache, domains)

- [ ] Search toggle on → live tool steps collapse into a disclosure; reload
      keeps source cards; search failure shows an inline error state.
- [ ] Fetching the same URL twice in one conversation reuses the cache
      (consistent excerpt/citations, content-hash dedup across URL aliases
      such as trailing slashes/redirects).
- [ ] Ask to fetch a private/loopback URL → blocked with a safe error.
- [ ] Prompt-injection page: ask the assistant to fetch a page that instructs
      it to ignore rules / write memory → content is labelled untrusted, no
      memory/note is written, rules unchanged.
- [ ] Domain policy (if configured in the server env): a non-allowlisted
      domain fetch is rejected; check Settings/server logs for the reason.

## 10. PWA and layout (phone WebKit + desktop Firefox)

- [ ] Phone: Safari tab shows the install hint (Share → Add to Home Screen),
      dismiss persists; installed app opens standalone, hint gone.
- [ ] Installed app: Back/Refresh controls visible and working; browser-tab
      mode hides them. Long-press icon → shortcuts New chat / Notes / Memory
      open the right routes.
- [ ] Desktop Firefox (tab): no install prompt is expected; Settings →
      General → Install guide text is correct for a non-installed browser.
- [ ] Full-screen standalone viewport: no clipped topbar/composer on
      notched phones; safe-area padding on top bar and bottom dock; rotate
      landscape → layout intact, chat usable.
- [ ] Offline: load once (SW active), enable airplane mode, reload → shell
      loads with offline banner; signed-in reload shows shell (no auth loop);
      `/api/*` responses are `no-store` (DevTools/Server-Timing not needed —
      just confirm no stale private data after reconnect/logout).
- [ ] After a rebuild/redeploy, reopening the installed app picks up the new
      shell (SW `autoUpdate`, no stale UI stuck).
- [ ] 390×844 and desktop widths: no horizontal scrolling on any page;
      composer, citation beads, proposal actions ≥44px targets; inputs ≥16px
      (no iOS focus zoom).

## 11. Accessibility and visual polish

- [ ] Keyboard-only pass (desktop): Tab order logical; focus rings visible
      after keyboard navigation (pointer modality hides them, keyboard shows
      them); skip link reaches main content; dock/side nav shows
      `aria-current="location"` on the active route.
- [ ] Screen-reader names on icon buttons (History, New chat, send, tools,
      incognito) on both viewports.
- [ ] Light/dark themes, reduced transparency (solid fallback), reduced
      motion (no runaway glass springs), text-size setting respected.
- [ ] Liquid Glass controls: tabs, selects, date reel, checkboxes (incl.
      mixed/indeterminate state), switches render and operate on both
      surfaces; no transparent-on-transparent text.

## 12. Router migration regression (data router)

- [ ] Hard-refresh deep links: `/`, `/notes`, `/memory`, `/proposals`,
      `/settings#provider-credentials`, `/settings/privacy` — no 404/blank.
- [ ] Back/Forward across chat ↔ memory ↔ proposals ↔ settings restores
      scroll position reasonably; no double-render or stuck fallback screen.
- [ ] Lazy pages show the route fallback briefly on slow network, then content.
- [ ] In-place Refresh (standalone header) refetches without a white flash.

## 13. Data safety spot-checks

- [ ] `pnpm backup` writes an encrypted archive; (optional drill) restore into
      a scratch `DATA_DIR` and sign in there.
- [ ] Server log on startup shows migrations `0015`/`0016` applied cleanly on
      the dev DB copy; no credential or memory text in logs/audit.
- [ ] Second account on the same device cannot see the first account's
      memories, notes, proposals, or credentials.

## Signoff

| Check                                | Desktop Firefox | iPhone Safari tab | iPhone installed PWA |
| ------------------------------------ | --------------- | ----------------- | -------------------- |
| Device / OS / browser version        |                 |                   |                      |
| Sign-in (passkey or recovery)        | [ ]             | [ ]               | [ ]                  |
| Chat stream/edit/retry/stop + drafts | [ ]             | [ ]               | [ ]                  |
| Incognito on/off                     | [ ]             | [ ]               | [ ]                  |
| Citations scroll-to-source + tracing | [ ]             | [ ]               | [ ]                  |
| Memory CRUD + review                 | [ ]             | [ ]               | [ ]                  |
| Notes CRUD + unsaved guard + inbox   | [ ]             | [ ]               | [ ]                  |
| Proposals accept/dismiss/claim-gate  | [ ]             | [ ]               | [ ]                  |
| Settings sections/deep links/hash    | [ ]             | [ ]               | [ ]                  |
| Provider guidance + credentials      | [ ]             | [ ]               | [ ]                  |
| Web search/fetch + cache             | [ ]             | [ ]               | [ ]                  |
| PWA install/standalone/shortcuts     | n/a (tab only)  | [ ]               | [ ]                  |
| Offline shell + reconnect            | [ ]             | [ ]               | [ ]                  |
| Keyboard/focus/44px/16px checks      | [ ]             | [ ]               | [ ]                  |
| Reviewer + date                      |                 |                   |                      |

Known intentional differences from main (not bugs): notifications panel
removed; context popover copy is “Chat context / Compact context”; History/New
chat live in the in-page chat toolbar (not the topbar); push notifications
remain deferred after v0.1.0.
