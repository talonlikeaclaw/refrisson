# 0005 — First-account setup and account settings

- **Status:** accepted (2026-12-17)
- **Context:** The invite-only auth model (ADR 0003) requires a CLI or operator
  step to create the first invite. Manual testing and self-hosted setup should
  not need a CLI or browser-console credential request. Settings also needs to
  expose the auth and credential APIs that already exist. Product constraints
  keep V1 invite-only with no public signup and passkey-first sign-in with
  recovery codes.
- **Decision:**
  - Allow first-account setup only while `users` is empty. `GET /api/setup/status`
    reports whether setup is required. `POST /api/setup/invite` creates a
    short-lived invite with a signed `setup: true` claim, then the existing
    passkey registration flow creates the account and consumes the invite.
  - Reject `setup: true` invites during registration once any user exists. This
    closes the case where an unused setup invite outlives the first account.
  - Keep passkey and recovery-code sign-in. Do not add email/password login or
    public signup.
  - Let any signed-in account create single-use invites from Settings, scoped to
    the creator for listing. The create response returns the token URL once;
    list responses expose metadata only.
  - Expose provider credential add/replace/test/delete, passkey add/remove, and
    session list/revoke in Settings using the existing Better Auth and credential
    endpoints. Removing the last passkey is blocked in the UI.
- **Consequences:**
  - A fresh instance has a short bootstrap window where whoever reaches `/setup`
    can create the first account. Operators should complete setup before public
    exposure; after the first account the route is closed.
  - Setup invites need no schema migration because the signed token carries the
    setup claim and the database still stores only the token hash.
  - The CLI invite command remains available as an operator fallback for adding
    accounts.
- **Date and approval:** 2026-12-17, maintainer-requested T1.11 checkpoint.
