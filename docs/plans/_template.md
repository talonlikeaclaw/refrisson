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

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
