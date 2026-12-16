# M1 T1.3 — Second account fixture and cross-account authorization test helper

## Goal

Add reusable test support for two-account setup and cross-account authorization checks.
Future user-owned routes must use this support to prove that account A cannot read, update, or delete account B's resource.

## Non-goals

- Production API routes and session middleware (T1.4+).
- Provider credentials, conversations, notes, or memory APIs.
- UI changes.
- Changes to the auth model.

## Acceptance criteria

- A test fixture creates two accounts in one isolated database and vault root.
- Each account has a distinct user ID, passkey, session cookie, and vault directory.
- A test helper sends an authenticated request for one account.
- A cross-account test helper proves that the owner request succeeds and the other account gets HTTP `403`.
- A negative test proves that the cross-account helper fails when a route lacks an ownership check.
- Existing auth tests use the shared fixture and still pass.
- `pnpm check` passes.

## Files and interfaces

- `apps/api/src/test/support.ts` — test harness, virtual passkey authenticator, account fixture, authenticated request helper, and `expectCrossAccountForbidden`.
- `apps/api/src/authorization.test.ts` — two-account fixture tests and helper behavior tests.
- `apps/api/src/auth.test.ts` — imports shared test helpers.
- `apps/api/tsconfig.build.json` — excludes `src/test/**` from production builds.
- `docs/testing.md`, `docs/security.md`, `ROADMAP.md`, and `docs/plan.md` — record the helper and slice status.

## Test cases

- Two accounts have different IDs, emails, cookies, and vault directories.
- Each account session resolves to its own account.
- Owner request succeeds and the second account gets `403` on a protected test route.
- The cross-account helper throws when a test route returns owner data to the second account.
- Existing auth configuration, invite, passkey, session, and recovery tests pass.

## Security impact

- Test helpers use temporary SQLite databases and temporary vault roots only.
- Test secrets are generated at runtime and are not committed.
- The cross-account helper must fail closed when a route leaks another account's resource.
- No production code path changes. The helper exists to prevent missing authorization checks in later slices.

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

No manual test needed. This slice changes test support and documentation only.
Automated tests cover the two-account fixture, session isolation, the cross-account helper, and the negative route-check case.
