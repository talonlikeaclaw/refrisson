# M3 T3.4 - Settings API and UI

## Goal

Complete the account settings surface with editable profile name and time zone, persisted notification preferences, an install guide, and a privacy page. Keep every account's settings isolated and validated on the server.

## Non-goals

- Web Push subscription, VAPID keys, notification delivery, quiet hours, or permission prompts (M4 T4.1-T4.4).
- Account model selector and default provider/model changes (T3.7).
- Account export changes or account deletion flow (T3.6).
- Editing sign-in email, passkeys, or recovery-code behavior.
- External privacy policy links or operator contact fields.

## Acceptance criteria

- `GET /api/settings` returns the signed-in account's profile name, email, IANA time zone, and notification preferences. A new account defaults to time zone `UTC`, notifications disabled, and all notification categories enabled.
- `PATCH /api/settings` updates profile name, time zone, and notification preferences with partial updates, trims the profile name, validates the time zone, rejects empty or invalid values, requires a trusted `Origin`, and requires a session.
- Profile name changes persist on `users.name` and appear in subsequent session reads.
- Settings stores notification preferences per account and preserves unrelated fields during partial updates.
- Settings UI edits display name and time zone, saves notification switches, shows inline success and error states, and reloads saved values after refresh.
- Settings includes an install guide tailored to standalone mode and iOS versus other browsers, and links to a privacy page at `/settings/privacy`.
- The privacy page explains stored data, provider and search calls, incognito behavior, browser storage, and account controls without claiming unavailable features.
- Cross-account tests prove one account cannot read or change another account's settings.
- `pnpm check` and the focused WebKit smoke tests pass, and rendered checks at phone and desktop sizes show no horizontal overflow.

## Files and interfaces

- `packages/shared/src/index.ts` - add notification preference, account settings, settings response, and settings update schemas.
- `apps/api/src/db/schema.ts` - add `user_settings` table keyed by `user_id`.
- `apps/api/migrations/0009_*.sql` - generated migration for `user_settings`.
- `apps/api/src/settings.ts` - `GET /api/settings` and `PATCH /api/settings` routes.
- `apps/api/src/app.ts`, `apps/api/src/index.ts`, `apps/api/src/test/support.ts` - register settings routes.
- `apps/api/src/settings.test.ts` - defaults, persistence, partial updates, validation, origin/session checks, session name update, and account isolation.
- `apps/api/src/db/db.test.ts` - migration and cascade coverage for `user_settings`.
- `apps/web/src/lib/settingsApi.ts` - typed settings read/update calls.
- `apps/web/src/components/SettingsProfilePanel.tsx` - profile name, read-only email, and time zone form.
- `apps/web/src/components/SettingsNotificationsPanel.tsx` - persisted notification preference switches.
- `apps/web/src/pages/SettingsPage.tsx` - mount profile and notification panels, expand install guide, add privacy panel/link.
- `apps/web/src/pages/PrivacyPage.tsx` - install-independent privacy explanation and back link.
- `apps/web/src/App.tsx`, `apps/web/src/lib/routePages.ts`, `apps/web/src/components/AppShell.tsx` - `/settings/privacy` route and page title.
- `apps/web/src/styles/app.css` - small privacy page and settings refinements.
- `apps/web/e2e/mockApi.ts`, `apps/web/e2e/smoke.spec.ts` - mock settings endpoints and WebKit smoke coverage at phone and desktop sizes.
- `ROADMAP.md`, `docs/plan.md`, `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `README.md`, `AGENTS.md` - status and behavior documentation.

## Data and security notes

- `user_settings` stores one row per account with `user_id` primary key and cascade delete. All reads and writes filter by the session account.
- Profile name stays in `users.name`; settings updates use the session account ID and never accept a user ID from the client.
- Time zone validation accepts only valid IANA-style names and caps length. Notification preferences are booleans.
- Mutating settings requests require a trusted `Origin`. Invalid JSON and schema failures return `400`.
- Settings responses contain no credentials, passkey data, recovery codes, or session tokens.
- Notification preferences are stored account settings only. Push subscriptions and delivery remain M4 work.

## Test cases

- Unauthenticated `GET /api/settings` and `PATCH /api/settings` return `401`.
- A new account receives default settings with its current name and email.
- Partial updates persist name, time zone, and notification fields independently without overwriting unchanged values.
- Session reads return an updated profile name.
- Empty names, invalid time zones, non-boolean notification values, empty updates, malformed JSON, and untrusted origins are rejected.
- A second account's settings remain unchanged after another account updates.
- Deleting a user cascades its settings row.
- WebKit smoke test edits profile name and time zone, toggles and saves notification preferences, sees persisted values after reload, checks the install guide, opens `/settings/privacy`, returns to Settings, and verifies no horizontal overflow at phone and desktop widths.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm check
pnpm --filter @refrisson/api test -- src/settings.test.ts src/db/db.test.ts
pnpm --filter @refrisson/web exec playwright test -g "settings|profile|timezone|notifications|privacy"
```

## Manual test plan

1. Build and start the slice app with a temporary data directory. This plan uses `http://localhost:3238`:

```bash
cd /home/talon/Code/active/refrisson-m3-settings
pnpm build
export TEST_DATA_DIR="$(mktemp -d)"
export DATA_DIR="$TEST_DATA_DIR"
export HOST=127.0.0.1
export PORT=3238
export APP_ORIGIN=http://localhost:3238
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
node apps/api/dist/index.js >"$TEST_DATA_DIR/server.log" 2>&1 &
export SERVER_PID=$!
```

2. Open `http://localhost:3238/setup` and create the first account with a passkey. Open Settings.

3. In **Profile**, change the display name to `Sam`. In **Search time zones**, type `amsterdam`, open the time zone selector, choose `Europe/Amsterdam`, and choose **Save profile**. Expected: `Profile saved.` appears, the Account card shows `Sam`, and the values remain after a browser reload.

4. In Notifications, turn on `Allow notifications`, turn off `Weekly memory digest`, and choose `Save notifications`. Reload Settings. Expected: the switches retain their saved states.

5. Confirm the Install guide shows browser-tab steps and says Refrisson is open as an installed app only in standalone mode.

6. Choose `Read privacy details`. Expected: `/settings/privacy` explains stored data, provider/search calls, incognito behavior, and browser storage, and `Back to settings` returns to `/settings`.

7. Test unauthenticated API access and profile validation:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3238/api/settings
```

Expected: `401`. In Settings, clear `Display name` and choose `Save profile`. Expected: `Enter a display name.` appears and the saved name does not change. Cross-account behavior and invalid time zone errors are covered by `settings.test.ts`.

8. Cleanup:

```bash
kill "$SERVER_PID" 2>/dev/null || true
unset TEST_DATA_DIR DATA_DIR HOST PORT APP_ORIGIN BETTER_AUTH_SECRET CREDENTIAL_MASTER_KEY SERVER_PID
rm -rf "$TEST_DATA_DIR"
```

Automated tests cover API validation, persistence, session name updates, origin/session checks, and cross-account isolation. The WebKit smoke test covers profile, time zone, notification persistence, install guide, privacy route, and phone/desktop rendering.

## Handoff

1. The agent runs the exit check in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, checks and results, open risks, and the manual test plan above.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
