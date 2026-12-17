# M1 T1.11 — Settings, passkeys, sessions, credentials, invites, and first-run admin setup

## Goal

Make account setup and day-to-day settings usable without CLI or browser-console
work. A fresh instance shows a guarded first-account setup flow. After setup,
Settings manages provider credentials, passkeys, active sessions, and invites.
Existing passkey and recovery-code sign-in remains the login path.

## Non-goals

- Email/password login or public signup. The auth model stays passkey-first with
  recovery codes (ADR 0003). First-run setup is only available while the
  `users` table is empty; after that, accounts need an invite.
- Editing profile fields, timezone, notifications, privacy, export, or account
  deletion. T3.4 and later slices own those settings.
- Editing passkey names or revoking invites. Passkey add/remove and session
  revoke cover the security controls in this slice.
- Search result page fetching (T2.11).

## Acceptance criteria

- `GET /api/setup/status` reports whether the instance has no accounts.
- `POST /api/setup/invite` creates a short-lived setup invite only when no
  account exists. It rejects untrusted origins and returns `409` after setup.
- Passkey registration with a setup invite succeeds for the first account and
  fails once any account exists. Admin and CLI invites keep working.
- `POST /api/invites` creates an expiring single-use invite for the signed-in
  account and returns its one-time URL. `GET /api/invites` lists only invites
  created by the current account and never returns token hashes or tokens.
- `/setup` collects the first account's name and email, creates the setup invite,
  and sends the user through the existing passkey and recovery-code onboarding.
- `/sign-in` and `/onboarding` route to `/setup` when setup is required.
- Settings lists provider credentials, adds or replaces a key, tests it, and
  removes it with confirmation. The key field clears after save and never
  appears in storage, logs, or responses.
- Settings lists passkeys, adds one, and removes one with confirmation; the last
  passkey cannot be removed.
- Settings lists sessions, marks the current one, revokes another session, and
  revokes other sessions.
- Settings creates an invite, shows and copies the one-time URL, and lists the
  current account's invites with pending/used/expired status.
- `pnpm check` and `pnpm e2e` pass. Rendered checks cover phone and desktop sizes.

## Files and interfaces

- `packages/shared/src/index.ts` — setup status, account setup input, invite
  input/list/created schemas.
- `apps/api/src/invites.ts` — setup flag in signed invite token and resolution.
- `apps/api/src/auth.ts` — reject setup invites when any account exists.
- `apps/api/src/setup.ts` — setup status, setup invite, invite list/create routes.
- `apps/api/src/app.ts`, `apps/api/src/index.ts` — mount setup and invite routes.
- `apps/api/src/test/support.ts` — include setup routes in test harnesses.
- `apps/api/src/setup.test.ts` — setup, invite, origin, isolation, and expiry tests.
- `apps/web/src/lib/settingsApi.ts` — typed credential, setup, and invite calls.
- `apps/web/src/pages/SetupPage.tsx` — first-run admin account form.
- `apps/web/src/pages/SignInPage.tsx`, `OnboardingPage.tsx` — setup redirect.
- `apps/web/src/pages/SettingsPage.tsx` — credentials, passkeys, sessions, invites.
- `apps/web/src/styles/app.css` — settings list, form, confirmation, and invite styles.
- `apps/web/e2e/mockApi.ts`, `apps/web/e2e/smoke.spec.ts` — mock endpoints and smoke tests.
- `docs/decisions/0005-first-account-setup-and-settings.md` — auth setup decision.

## Security notes

- Setup invite creation is allowed only when `users` has no rows. Setup invites
  carry a signed `setup` claim; principal resolution rejects that claim once any
  account exists, closing the race with an unused setup invite.
- Setup and invite creation check the exact trusted `Origin`.
- Invite tokens and token hashes never appear in list responses. The create
  response returns the token URL once.
- Provider keys go only to `POST /api/providers/credentials`; the UI clears the
  input after success and renders only metadata. Tests assert no key in HTML,
  localStorage, sessionStorage, or API responses.
- Destructive controls require inline confirmation. The last passkey cannot be
  removed.
- Tests use temporary SQLite files and virtual authenticators; no live provider.

## Check

```bash
pnpm check
pnpm e2e
```

Focused:

```bash
pnpm --filter @refrisson/api test -- src/auth.test.ts src/setup.test.ts src/credentials.test.ts
pnpm --filter @refrisson/web typecheck
pnpm --filter @refrisson/web e2e
```

## Manual test plan

1. Start from a fresh `DATA_DIR` with the API and web dev servers. Open `/`.
2. Confirm `/sign-in` redirects to `/setup`. Enter a name and email, continue to
   passkey onboarding, create a passkey, and save the recovery codes.
3. Confirm `/setup` and `/api/setup/invite` refuse setup after the first account.
4. In Settings, add a provider credential, test it, replace it, and remove it.
   Confirm only the last four characters and timestamps are visible.
5. In Settings, add a passkey, revoke another session, and create an invite.
   Copy the invite URL and open it in a separate browser context to create a
   second account.
6. Sign out, sign in with a passkey, and sign in with a recovery code.
