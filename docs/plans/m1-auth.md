# M1 T1.2 — Auth, passkey onboarding, recovery codes, invites, and sessions

## Goal

Add invite-only account creation with Better Auth passkeys, one-time recovery codes, database-backed sessions, session list, session revoke, revoke all sessions, and sign out.

## Non-goals

- Chat, conversations, and SSE stream (T1.6, T1.7).
- Provider credentials and encryption (T1.4).
- Cross-account route test helper for user-owned resources (T1.3).
- Auth screens and PWA onboarding UI (T1.7+).
- Real-device passkey sign-in over HTTPS (M0 S3).

## Acceptance criteria

- Better Auth is pinned to 1.7.30 with `@better-auth/passkey` 1.7.30.
- `/api/auth/*` is mounted in Hono and uses the Drizzle SQLite adapter.
- Invite tokens are signed, single use, expiring, and required for passkey registration.
- An invite link alone creates no session.
- Passkey registration requires user verification and a resident credential and uses the configured RP ID and origin.
- Recovery codes are generated once, stored only as keyed hashes, consumed once, and create a normal session.
- Recovery code verify rejects untrusted origins, rate limits requests, and locks an account after repeated failures.
- Session list, revoke one, revoke other sessions, revoke all sessions, and sign out use Better Auth endpoints.
- `pnpm check` passes.

## Files and interfaces

- `apps/api/src/db/schema.ts` — auth session, account, verification, passkey, recovery code, lockout, and rate limit tables.
- `apps/api/migrations/` — generated migration for the auth tables.
- `apps/api/src/config.ts` — auth origin, secret, RP ID, trusted origins, and proxy settings.
- `apps/api/src/invites.ts` — create invite, sign and verify invite token, consume invite.
- `apps/api/src/auth.ts` — Better Auth instance, passkey plugin, recovery-code plugin, Drizzle adapter.
- `apps/api/src/app.ts` — mount `/api/auth/*`.
- `apps/api/src/index.ts` — create auth instance and pass it to the app.
- `apps/api/src/invite-cli.ts` — create an invite from the command line.
- `apps/api/src/auth.test.ts` — auth, invite, passkey options, recovery code, session, origin, and lockout tests.

## Data and security notes

- Passkey RP ID and origin come from configuration. Do not derive them from request headers.
- Session cookies are HttpOnly, Secure on HTTPS, SameSite=Lax, Path=/, and have cookie cache disabled.
- Custom recovery endpoints check `Origin` with `ctx.context.isTrustedOrigin`.
- Store only recovery-code hashes. Use Better Auth crypto helpers to generate, hash, and compare codes.
- Rate limits use database storage so limits survive restart. Recovery lockout is stored per user.
- Tests use temporary SQLite files. Do not use live providers or real credentials.

## Check

```bash
pnpm check
```

Focused:

```bash
pnpm --filter @refrisson/api test
pnpm --filter @refrisson/api typecheck
```

## Manual test plan

This slice has no browser onboarding UI. Manual checks cover startup, configuration, health, and invite creation. Automated tests cover the WebAuthn passkey ceremony, recovery codes, sessions, revoke, lockout, and rate limits with a virtual authenticator.

1. In one terminal, create a temporary data directory and a generated test secret, then start the API:

   ```bash
   export TEST_DATA_DIR=/tmp/refrisson-auth-manual
   rm -rf "$TEST_DATA_DIR" /tmp/refrisson-auth-manual.secret
   mkdir -p "$TEST_DATA_DIR"
   export BETTER_AUTH_SECRET=$(openssl rand -base64 32)
   printf '%s\n' "$BETTER_AUTH_SECRET" > /tmp/refrisson-auth-manual.secret
   DATA_DIR="$TEST_DATA_DIR" APP_ORIGIN=http://localhost:5173 \
     BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" \
     pnpm --filter @refrisson/api dev
   ```

   Expected: the API listens on `http://localhost:3000` and does not exit with a configuration error.

2. Check health and the unauthenticated session:

   ```bash
   curl http://localhost:3000/api/health
   curl http://localhost:3000/api/auth/get-session
   ```

   Expected: health returns `{"status":"ok","service":"refrisson-api"}`. The session returns `null`.

3. Create an invite in a second terminal with the same `TEST_DATA_DIR` and auth settings:

   ```bash
   export TEST_DATA_DIR=/tmp/refrisson-auth-manual
   export BETTER_AUTH_SECRET=$(cat /tmp/refrisson-auth-manual.secret)
   DATA_DIR="$TEST_DATA_DIR" APP_ORIGIN=http://localhost:5173 \
     BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" \
     pnpm --filter @refrisson/api invite:create -- \
     --email person@example.test --name Person
   ```

   Expected: the command prints the email, an expiry about 7 days ahead, and an `/onboarding?invite=...` URL. The `invites.token_hash` column must not contain the URL token.

4. Check passkey registration options with the invite token:

   ```bash
   curl "http://localhost:3000/api/auth/passkey/generate-register-options?context=<invite-token>"
   ```

   Expected: HTTP 200 with `rp.id` equal to `localhost` and `authenticatorSelection` containing `userVerification: "required"` and `residentKey: "required"`. Use a bad token and expect HTTP 400.

5. Stop the API server and remove the temporary data directory and secret file:

   ```bash
   rm -rf "$TEST_DATA_DIR" /tmp/refrisson-auth-manual.secret
   ```

Not manually testable yet: passkey sign-in and recovery-code sign-in from a browser need the onboarding UI (T1.7). Use the automated tests until then. Run real-device passkey checks in M0 S3 and M1 T1.11.
