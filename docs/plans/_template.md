# <Slice title>

## Goal

<What this slice adds or changes.>

## Non-goals

- <What this slice does not do.>

## Acceptance criteria

- <Observable result that proves the slice is done.>

## Files and interfaces

- <Files, routes, schemas, or components that change.>

## Data and security notes

- <Ownership, validation, privacy, and audit rules. Write "None" when not applicable.>

## Test cases

- <Automated cases and named edge cases.>

## Exit check

```bash
pnpm check
pnpm e2e
```

## Manual test plan

<Exact setup, commands, steps, and expected results. Include request bodies, environment values, URLs, and cleanup commands. Use "No manual test needed" and give the reason when no manual check is useful.>

## Handoff

1. The agent runs the exit check in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, checks and results, open risks, and the manual test plan above.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
