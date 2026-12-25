# M5 T5.8 - Release documentation and decision audit

## Goal

Reconcile the release documentation with the v0.1.0 release candidate. Update product scope, open decisions, future ideas, ADR records, roadmap, plan status, and operational docs so no stale decision or completed item remains.

## Non-goals

- Code, schema, API, UI, or test behavior changes.
- Real-device PWA signoff or other manual device checks.
- The T5.9 release review and maintainer signoff.
- New product scope or architecture changes.

## Acceptance criteria

- `PRODUCT.md` separates resolved decisions from open decisions. Resolved items point to their ADRs, and open items state the current configuration or gap.
- Accepted ADRs 0007 and 0008 record the installable PWA and offline-shell constraints and the deployment origin and passkey RP ID handling.
- The ADR index in `docs/plan.md` lists the actual ADRs 0001-0008 instead of stale planned titles.
- `ROADMAP.md`, `docs/plan.md`, `README.md`, and `AGENTS.md` describe the release candidate state. They state that real-device signoff and the T5.9 release review remain open.
- `docs/architecture.md` lists ADRs 0001-0008 and removes the M1-only current-state heading.
- `docs/deployment.md` describes the current feature set and notes that push delivery is deferred. It documents PWA deployment behavior and keeps the backup and restore runbook accurate.
- `docs/security.md` describes the app-shell-only service worker cache boundary and lists only real remaining checks.
- `docs/accessibility.md` points to the pending device signoff table without claiming T5.7 implementation is still pending.
- `docs/future.md` records the v0.1.0 finish items as landed and removes the stale standalone backup-verification-mode promise. It notes that note lifecycle basics have landed while deeper richer-note items remain future work.
- Relative documentation links resolve to existing files.

## Files and interfaces

- `PRODUCT.md` - resolved and open decisions, current capabilities, evidence, and stack state.
- `docs/decisions/0007-installable-pwa-and-offline-shell.md` - accepted PWA and service worker constraints.
- `docs/decisions/0008-deployment-origin-and-passkey-rp-id.md` - accepted deployment origin and passkey RP ID rules.
- `docs/decisions/0001-workspace-and-tooling.md` - bootstrap-only notes marked as superseded by later ADRs.
- `docs/architecture.md` - current-state summary, stack, PWA notes, related decisions.
- `docs/deployment.md` - runbook scope, PWA deployment section, backup wording.
- `docs/security.md` - current-state summary, PWA cache security bullet, remaining checks.
- `docs/accessibility.md` - open item wording.
- `docs/future.md` - landed v0.1.0 finish items and richer-notes split.
- `docs/plan.md` - decision log and M5 status.
- `ROADMAP.md` - current state, T5.7/T5.8 status, version map, deployment choices.
- `README.md` - documentation table and release status.
- `AGENTS.md` - project status summary.
- `docs/plans/m5-docs-review.md` - this plan.

## Data and security notes

- This slice changes documentation only. It changes no runtime behavior, schema, API, or stored data.
- ADRs 0007 and 0008 record existing behavior and deployment constraints. They do not introduce new permissions or network paths.
- Documentation must not include real deployment secrets, private hostnames, or credential values.

## Test cases

- Relative Markdown links in edited docs resolve to existing files and directories.
- `docs/plan.md` lists ADRs 0001-0008 with names that match `docs/decisions/`.
- `PRODUCT.md` has no resolved item repeated under open decisions.
- `ROADMAP.md`, `docs/plan.md`, `README.md`, and `AGENTS.md` agree that real-device signoff and T5.9 release review remain open.
- `docs/future.md` does not promise a separate `pnpm backup` verification mode that does not exist.
- `docs/security.md` and `docs/accessibility.md` list only remaining checks, not completed slice numbers.

## Exit check

```bash
pnpm lint
git diff --check
```

Run a relative-link check over the edited Markdown files and confirm each target exists.

## Manual test plan

No manual test needed. This slice changes documentation only. Maintainer document review and T5.9 release signoff cover acceptance.

## Handoff

1. The agent implements the documentation changes and runs the exit checks in the worktree.
2. The agent reports changed paths, commands and results, open risks, and any remaining T5.9 decisions.
3. The maintainer reviews, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
