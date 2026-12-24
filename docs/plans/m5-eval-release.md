# M5 T5.5 - Release candidate eval suite and run summary

## Goal

Finalize the deterministic eval case set for the release candidate. Require every finalized case to be covered, include the security suite in cross-account and prompt-injection coverage, and record the release candidate run in `evals/REPORT.md`.

## Non-goals

- New product behavior, API routes, schemas, or dependencies.
- Live provider runs. The default suite must not call live providers.
- Real-device PWA checks (T5.6), final documentation review (T5.7), and the V1 release review (T5.8).

## Acceptance criteria

- `evals/run.mjs` requires all 15 finalized case IDs, rejects duplicate IDs, rejects cases without mapped test files, and rejects any required case that is still pending.
- The runner prints a covered and pending count summary after the Vitest run.
- `cross-account-isolation` and `prompt-injection-page-does-not-call-tools` also run `src/security.test.ts`.
- `pnpm eval` passes with 15 covered cases and 0 pending cases.
- `evals/REPORT.md` records the T5.5 release candidate run, the finalized case set, deterministic coverage, and the remaining manual live-model checks.
- `evals/README.md`, `docs/testing.md`, `ROADMAP.md`, and `docs/plan.md` match the finalized suite.

## Files and interfaces

- `evals/run.mjs` - strict case validation and summary output.
- `evals/cases/minimum.json` - security suite mappings for cross-account and prompt-injection cases.
- `evals/REPORT.md` - release candidate run summary and manual live-model matrix.
- `evals/README.md` - finalized case rules and run instructions.
- `docs/plans/m5-eval-release.md` - this plan.
- `docs/testing.md`, `ROADMAP.md`, `docs/plan.md` - T5.5 status and command notes.

## Data and security notes

- Eval tests use temporary SQLite databases, temporary vaults, and fake providers only.
- No credential, session, or provider secret enters the eval harness or report.
- Case validation reads only committed eval metadata and test file paths in this repository.

## Test cases

- Required case audit: all 15 cases must exist and be covered.
- Duplicate case IDs fail before Vitest runs.
- Cases with empty or missing test mappings fail before Vitest runs.
- Pending required cases fail before Vitest runs.
- Existing deterministic eval tests pass, including `security.test.ts` through the updated case mappings.
- Summary output reports 15 covered and 0 pending cases.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm eval
pnpm check
```

## Manual test plan

1. Run the deterministic release candidate eval suite:

```bash
cd /home/talon/Code/active/refrisson-m5-eval-release
pnpm eval
```

Expected: 13 test files and 166 tests pass; the runner prints 15 covered cases, 0 pending cases, and the summary line.

2. Run the static and test gate:

```bash
cd /home/talon/Code/active/refrisson-m5-eval-release
pnpm check
```

Expected: lint, typecheck, all unit and API tests, and build pass.

3. Check pending-case rejection without leaving changes:

```bash
cd /home/talon/Code/active/refrisson-m5-eval-release
cp evals/cases/minimum.json /tmp/minimum.json.bak
trap 'cp /tmp/minimum.json.bak evals/cases/minimum.json' EXIT
node -e 'const fs=require("fs"); const p="evals/cases/minimum.json"; const c=JSON.parse(fs.readFileSync(p,"utf8")); c[0].status="pending"; fs.writeFileSync(p, JSON.stringify(c,null,2)+"\n");'
node evals/run.mjs
```

Expected: exit code 1 and `Pending eval cases: remember-recall-forget`. The trap restores the file. Confirm `git diff -- evals/cases/minimum.json` shows only the mapping changes.

Live-model checks remain manual and are listed in `evals/REPORT.md`. Run them only with a configured provider credential in the local app. Do not record credentials.

## Handoff

1. The agent runs the exit checks in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
