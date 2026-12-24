# Seed and demo mode

## Goal

Add a demo/seed command so a local instance can be populated for UI review with conversations, memories, notes, and a capture inbox item without provider calls or real user data.

## Non-goals

- Public signup, a production auth backdoor, or seeding a production account.
- Provider credentials, fake model calls, or search credentials.
- A browser mock runtime or changes to the normal auth flow.
- Real-device checklist, docs signoff, or release review.

## Acceptance criteria

- `pnpm seed` creates or resets one demo account in the configured data directory.
- Seeding refuses to run in production unless `ENABLE_DEMO=true`.
- The demo account signs in with a one-time recovery code printed by the command.
- Seeded data includes conversations, messages with citations, active memories, notes, and one capture inbox item.
- Canonical `MEMORY.md` and note Markdown files exist and the SQLite indexes match them.
- Running `pnpm seed` again resets the demo account and data without duplicates.
- `pnpm seed` is listed in the root scripts and `AGENTS.md` command table.
- `README.md`, `docs/testing.md`, `ROADMAP.md`, and `docs/plan.md` describe the demo mode.

## Files and interfaces

- `apps/api/src/seed.ts` - demo seed and reset implementation.
- `apps/api/src/seed-cli.ts` - command-line entry point.
- `apps/api/src/seed.test.ts` - seed, reset, recovery sign-in, and production-gate tests.
- `package.json`, `apps/api/package.json` - `seed` scripts.
- `docs/plans/seed-demo.md` - this plan.
- `README.md`, `AGENTS.md`, `docs/testing.md`, `ROADMAP.md`, `docs/plan.md` - command and status updates.

## Data and security notes

- The command never writes provider credentials or secrets.
- The printed recovery code is a one-time code for the demo account. It is hashed in SQLite.
- Demo mode is gated by `NODE_ENV !== "production"` or `ENABLE_DEMO=true`.
- Seeding removes any existing vault and database rows for the fixed demo email before it creates new data.
- Seed data uses fixed demo email `demo@refrisson.local` and label `Demo Account`.

## Test cases

- Seed creates user, settings, conversations, messages, sources, memories, notes, inbox item, Markdown files, and index rows.
- The printed recovery code signs in the demo account and cannot be reused.
- Re-running seed resets the demo account and leaves one copy of each seeded item.
- Production without `ENABLE_DEMO=true` rejects seeding.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm --filter @refrisson/api exec vitest run src/seed.test.ts
pnpm check
```

## Manual test plan

1. Create a fresh demo data directory and seed it:

```bash
cd /home/talon/Code/active/refrisson-seed-demo
export DEMO_DATA_DIR="$(mktemp -d)"
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
DATA_DIR="$DEMO_DATA_DIR" APP_ORIGIN=http://localhost:5173 \
  BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" \
  CREDENTIAL_MASTER_KEY="$CREDENTIAL_MASTER_KEY" \
  pnpm seed
```

Expected: the command prints `Demo data seeded`, the email `demo@refrisson.local`, one recovery code, the database path, and the sign-in URL.

2. Start the app with the same values:

```bash
DATA_DIR="$DEMO_DATA_DIR" APP_ORIGIN=http://localhost:5173 \
  BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" \
  CREDENTIAL_MASTER_KEY="$CREDENTIAL_MASTER_KEY" \
  pnpm dev
```

If you lost the shell variables, run seed with the same environment again and use the new recovery code.

3. Open `http://localhost:5173/sign-in`, select `Use a recovery code`, enter `demo@refrisson.local` and the printed code.
4. Confirm Chat shows `Kitchen & garden` with citations and a pinned note conversation.
5. Confirm Memory shows three demo memories, including one stale review.
6. Confirm Notes shows `Garden plan`, `Reading list`, and one capture inbox item.
7. Run `pnpm seed` again with the same environment. Confirm there is still one demo account and no duplicate items.

Cleanup:

```bash
rm -rf "$DEMO_DATA_DIR"
```

Automated coverage: seed data, files, indexes, reset idempotence, recovery sign-in, and production gating are covered by `apps/api/src/seed.test.ts`.

## Handoff

1. The agent runs the exit checks in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
