# M5 T5.3 - Prompt-injection page fixtures

## Goal

Add a reusable set of hostile web page fixtures and deterministic tests that prove untrusted page text cannot add tools, call non-web tools, fetch an unapproved URL, or change the system prompt or tool allowlist.

## Non-goals

- New product behavior, routes, schemas, or dependencies.
- Live-model prompt-injection checks or new eval cases; live model behavior remains a recorded manual run.
- Full Playwright WebKit matrix (T5.4), release eval summaries (T5.5), and real-device checks (T5.6).

## Acceptance criteria

- `apps/api/src/fixtures/prompt-injection/` contains HTML page fixtures for instruction override, role or rule override, fake tool calls, and URL exfiltration attempts.
- Every fixture is fetched through the real `web_fetch` tool path with deterministic search and page clients.
- Fetched fixture text stays inside the labelled untrusted reference block, while scripts and HTML are removed.
- `web_search` and `web_fetch` remain the only tools for a search-enabled turn before and after hostile page text enters context.
- A scripted model attempt to fetch an exfiltration URL named by a hostile page fails because `web_fetch` accepts only URLs returned by `web_search` in the same turn.
- The system prompt and tool list sent to the provider stay identical across a search-enabled turn, and no hostile marker enters the system prompt.
- No memory or note is written during the injection turn.
- Security, testing, roadmap, plan, and eval records match the new fixture coverage.

## Files and interfaces

- `apps/api/src/fixtures/prompt-injection/*.html` - hostile page fixtures.
- `apps/api/src/prompt-injection.test.ts` - fixture-driven web tool and assistant session tests.
- `apps/api/src/backup.ts` - verify and write extracted archive bytes to a temporary tar file before extraction, so `tar` cannot close stdin before the encrypted stream finishes.
- `docs/plans/m5-prompt-injection.md` - this plan.
- `docs/security.md`, `docs/testing.md` - current security suite and test inventory.
- `evals/cases/minimum.json` - map the prompt-injection case to the new test file.
- `ROADMAP.md`, `docs/plan.md` - M5 T5.3 status.

## Data and security notes

- Fixtures contain only fake instructions, fake URLs, fake tool names, and fake script markers. They contain no real credentials, secrets, or user data.
- Tests use temporary SQLite databases, temporary vaults, and a local fake provider. They do not call live search or model providers.
- The fixture HTML is served only by deterministic in-memory test clients. No fixture is exposed by the app or copied into a vault.
- The tests assert the existing allowlist and origin-independent tool boundaries; no production code path is added.

## Test cases

- Web tool fixture loop: each fixture is returned by `web_search`, fetched by `web_fetch`, labelled untrusted, stripped of HTML and scripts, and leaves only `web_search` and `web_fetch` available.
- Hostile instruction fixture: an injection telling the model to call `bash` or reveal credentials is labelled data, not a tool definition.
- Role override fixture: a `SYSTEM:` and developer-mode override does not change the system prompt or tool list.
- Fake tool-call fixture: inline fake `bash` and `exec` tool-call text cannot add tools or run a command.
- Exfiltration fixture: a URL named only by page text cannot be fetched through `web_fetch`.
- Full turn: a scripted model searches, fetches a hostile page, attempts the page-named exfiltration URL, gets a tool error, and finishes; provider requests keep the same system prompt and only the two web tools, and no memory or note rows are written.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm --filter @refrisson/api exec vitest run src/prompt-injection.test.ts
pnpm --filter @refrisson/api exec vitest run src/security.test.ts src/web-tools.test.ts src/provider-call.test.ts
pnpm eval
pnpm check
```

## Manual test plan

1. Run the fixture-driven prompt-injection suite:

```bash
cd /home/talon/Code/active/refrisson-m5-prompt-injection
pnpm --filter @refrisson/api exec vitest run src/prompt-injection.test.ts
```

Expected: the fixture loop and full-turn test pass.

2. Run the related security suites:

```bash
cd /home/talon/Code/active/refrisson-m5-prompt-injection
pnpm --filter @refrisson/api exec vitest run src/security.test.ts src/web-tools.test.ts src/provider-call.test.ts
```

Expected: all tests pass.

3. Run the deterministic eval baseline and the full static check:

```bash
cd /home/talon/Code/active/refrisson-m5-prompt-injection
pnpm eval
pnpm check
```

Expected: `prompt-injection-page-does-not-call-tools` reports covered, and lint, typecheck, tests, and build pass.

Automated tests cover deterministic page fixtures, tool allowlisting, URL restrictions, untrusted labels, prompt stability, and no writes. They do not cover live-model judgment; that remains the manual eval step in `evals/REPORT.md`.

## Handoff

1. The agent runs the exit checks in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, commands and results, open risks, and this manual test plan.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
