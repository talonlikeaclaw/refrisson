# M1 T1.1 — SQLite schema, migrations, vault root, and atomic writer

## Goal

Add the storage foundation for M1: one SQLite connection with WAL pragmas, a Drizzle schema and generated migration, a startup migration runner, account vault directories, and an atomic file writer with path safety.

## Non-goals

- Auth routes, passkeys, sessions, and recovery codes (T1.2).
- Vault memory APIs and Markdown parsing (T1.8).
- Provider credentials and encryption keys (T1.4).
- Backup and restore scripts (M5).
- UI changes.

## Acceptance criteria

- `pnpm check` passes.
- A temporary SQLite file opens with WAL mode, foreign keys enabled, and a 5-second busy timeout.
- The migration applies once and a second apply is safe.
- The initial schema creates the core account-owned tables with nullable `space_id` columns.
- The vault helper creates per-account directories with empty starting files and no demo data.
- The atomic writer replaces files atomically and rejects absolute paths, traversal, and symlink escapes.
- The API starts with `DATA_DIR` configuration, applies migrations, and creates the vault root.
- The container image includes the migration files.

## Files and interfaces

- `apps/api/src/db/schema.ts` — Drizzle table definitions.
- `apps/api/src/db/index.ts` — connection, pragmas, and migration runner.
- `apps/api/src/vault.ts` — vault root, account vault creation, and atomic writer.
- `apps/api/src/config.ts` — data directory, database path, and vault root resolution.
- `apps/api/migrations/` — generated SQL migrations and metadata.
- `apps/api/src/index.ts` — startup wiring.
- `apps/api/src/db/db.test.ts` — database and migration tests.
- `apps/api/src/vault.test.ts` — vault and path safety tests.
- `Dockerfile` — copy migration files into the runtime image.
- `deploy/.env.example` — document `DATA_DIR` and database path overrides.

## Data and security notes

- Markdown files are canonical. Tables for `memory_index` and `memory_reviews` are derived indexes.
- Every account-owned table includes `user_id`. Add nullable `space_id` for future shared spaces.
- Never use a real database or vault path in tests. Use `mkdtemp` under the OS temp directory.
- Reject traversal and symlink escapes before any write.
- Write to a temporary file in the target directory, flush it, then rename it over the target.
- Keep `file_path` values relative to the account vault.
- Do not log credentials or account data.

## Check

Run under Node 24:

```bash
pnpm check
```

Run focused tests while working:

```bash
pnpm --filter @refrisson/api test
pnpm --filter @refrisson/api typecheck
```

## Open items

- S3 real-device checks and the stable deployment hostname remain open for M0.
- Auth tables for Better Auth are added in T1.2.
