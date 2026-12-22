# M3 T3.3 - Per-account usage tracking and optional monthly caps

## Goal

Track model token usage for each account by UTC calendar month and provider, show the current month in Settings with a provider breakdown, and add optional global and per-provider monthly token caps that block new model calls before network access.

## Non-goals

- Per-account cap overrides or account-specific cap settings (T3.4 owns the remaining settings API and UI).
- Cost-based billing or provider invoices.
- Usage export or usage restore.
- Usage charts or per-conversation breakdowns.
- Provider adapter, credential, or model selector changes.

## Acceptance criteria

- Every completed model session run records one usage row for the account with provider, model, input tokens, output tokens, cache read and write tokens, total tokens, estimated cost, and time.
- `GET /api/usage` returns the signed-in account's current UTC month summary with a provider breakdown and never includes another account's usage. Configured providers with zero usage still appear in the breakdown.
- `MONTHLY_USAGE_CAP_TOKENS` is optional. Unset means no global cap. A positive integer sets a per-account monthly token cap across all providers.
- `PROVIDER_MONTHLY_USAGE_CAP_TOKENS` is optional. A JSON object maps provider names to positive integer monthly token caps. Each cap applies only to that provider's usage for the account.
- A model call for an account at or above either the global cap or the selected provider's cap fails with `USAGE_CAP_REACHED` before credential use or network access. The conversation route stores no message for a blocked call.
- Settings shows the current month usage summary, global cap status, and per-provider usage, caps, and remaining tokens.
- Existing conversation, note curation, credential, and cross-account tests still pass.

## Files and interfaces

- `apps/api/src/db/schema.ts` - add `usage_events` table and user/created index.
- `apps/api/migrations/0008_*.sql` - generated migration for `usage_events`.
- `apps/api/src/config.ts` - add `UsageConfig` and `loadUsageConfig`.
- `apps/api/src/usage.ts` - UTC month range, usage recording, monthly summary, cap check, and `/api/usage` route.
- `apps/api/src/provider-call.ts` - check cap before credential resolution, collect assistant message usage, and record one row per run.
- `apps/api/src/conversations.ts`, `apps/api/src/notes.ts`, `apps/api/src/note-curation.ts` - pass usage config, clock, and user/provider/model fields through session creation.
- `apps/api/src/app.ts`, `apps/api/src/index.ts`, `apps/api/src/test/support.ts` - register usage route and load/pass usage config.
- `packages/shared/src/index.ts` - add usage summary schemas and types.
- `apps/web/src/lib/settingsApi.ts`, `apps/web/src/components/SettingsUsagePanel.tsx`, `apps/web/src/pages/SettingsPage.tsx`, `apps/web/src/styles/app.css` - usage summary panel.
- `apps/api/src/usage.test.ts`, `apps/api/src/provider-call.test.ts`, `apps/api/src/test/fake-provider.ts` - config, route, tracking, cap, isolation, and leak tests.
- `apps/web/e2e/mockApi.ts`, `apps/web/e2e/smoke.spec.ts` - mock usage response and rendered Settings check.
- `deploy/.env.example`, `deploy/docker-compose.yml`, `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `docs/deployment.md`, `README.md`, `AGENTS.md` - environment, data, and test documentation.
- `ROADMAP.md`, `docs/plan.md` - status updates.

## Data and security notes

- Usage rows store no prompt, reply, credential, or conversation text. They contain only account ID, provider, model, token counts, cost estimate, and time.
- The usage table uses `user_id` with cascade delete. Every summary query filters by `user_id`.
- The cap check runs before credential decryption and provider network access. Cap errors contain no usage history from other accounts.
- Incognito turns count toward account usage because they perform provider calls, but usage rows contain no conversation ID or message content.
- Usage records are operational accounting data. Account export and import continue to exclude credentials, sessions, and operational rows.
- Environment validation rejects non-positive, non-integer, and unsafe cap values without printing other environment values.

## Test cases

- Config defaults to no cap, accepts positive global and per-provider integers, and rejects invalid JSON, invalid provider names, and non-positive, non-integer, or unsafe values.
- `GET /api/usage` requires a session, sums only the current UTC month for the caller, clamps remaining tokens at zero, reports global and per-provider cap status, includes configured zero-usage providers, and excludes another account's rows.
- A provider session streams a mock reply with usage and records provider, model, token counts, cost, and time.
- A second provider call at or above the global or selected provider's cap fails with `USAGE_CAP_REACHED` before any provider request and before credential last-used time changes. A provider cap blocks only that provider; the global cap blocks all providers.
- A cap on one account does not block another account.
- A conversation send blocked by the cap returns `400` with `USAGE_CAP_REACHED` and stores no messages or request row.
- Usage events, API responses, and logs contain no plaintext provider credential.

## Exit check

Run in the slice worktree after the last edit:

```bash
pnpm check
pnpm --filter @refrisson/api test -- src/usage.test.ts src/provider-call.test.ts
pnpm e2e
```

## Manual test plan

1. Start a local OpenAI-compatible mock provider that reports token usage. This plan uses port `4011`:

```bash
node --input-type=module -e '
import { createServer } from "node:http";
createServer(async (req, res) => {
  for await (const _ of req) {}
  if (req.url === "/v1/models") {
    res.writeHead(req.headers.authorization === "Bearer local-test-key-1234" ? 200 : 401, { "content-type": "application/json" });
    res.end("{}");
    return;
  }
  if (req.url !== "/v1/chat/completions") { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (delta, finish) => `data: ${JSON.stringify({ id: "chatcmpl-local", object: "chat.completion.chunk", created: 1, model: "local-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  res.write(chunk({ role: "assistant", content: "Usage reply works." }, null));
  res.write(chunk({}, "stop"));
  res.write(`data: ${JSON.stringify({ id: "chatcmpl-local", object: "chat.completion.chunk", created: 1, model: "local-model", choices: [], usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 } })}\n\n`);
  res.end("data: [DONE]\n\n");
}).listen(4011, "127.0.0.1");
'
```

2. Build and start a temporary instance with a low monthly cap. This plan uses port `3138`:

```bash
cd /home/talon/Code/active/refrisson-m3-usage
pnpm build
export TEST_DATA_DIR="$(mktemp -d)"
export DATA_DIR="$TEST_DATA_DIR"
export HOST=127.0.0.1
export PORT=3138
export APP_ORIGIN=http://localhost:3138
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
export DEFAULT_PROVIDER=local-llm
export DEFAULT_MODEL=local-model
export PROVIDER_BASE_URLS='{"local-llm":"http://127.0.0.1:4011/v1"}'
export MONTHLY_USAGE_CAP_TOKENS=200
export PROVIDER_MONTHLY_USAGE_CAP_TOKENS='{"local-llm":160}'
node apps/api/dist/index.js >"$TEST_DATA_DIR/server.log" 2>&1 &
export SERVER_PID=$!
```

3. Open `http://localhost:3138/setup` and create the first account with a passkey. Open Settings, expand Provider credentials, enter Provider `local-llm` and API key `local-test-key-1234`, then save. Open Settings and check the Usage panel. Expected: current UTC month, `0` tokens, global cap `200`, remaining `200`, and a `local-llm` provider row with cap `160` and remaining `160`.

4. Open Chat and send `Hello usage`. Expected: the reply streams `Usage reply works.`. Return to Settings and select Refresh in the Usage panel. Expected: total tokens `160`, calls `1`, global remaining `40`, and the `local-llm` provider row shows cap `160` reached and `0` remaining.

5. Open Chat and send `Second turn`. Expected: the request fails with `Monthly usage cap reached for provider local-llm.` and no assistant message is stored. Confirm the mock provider receives no second chat request.

6. Confirm no plaintext credential is stored:

```bash
grep -R "local-test-key-1234" "$TEST_DATA_DIR" && echo "LEAK" || echo "no plaintext key in data dir"
grep -R "local-test-key-1234" "$TEST_DATA_DIR/server.log" && echo "LOG LEAK" || echo "no plaintext key in log"
```

Expected: `no plaintext key in data dir` and `no plaintext key in log`.

7. Cleanup:

```bash
kill "$SERVER_PID" 2>/dev/null || true
export TEST_DATA_DIR DATA_DIR HOST PORT APP_ORIGIN BETTER_AUTH_SECRET CREDENTIAL_MASTER_KEY DEFAULT_PROVIDER DEFAULT_MODEL PROVIDER_BASE_URLS MONTHLY_USAGE_CAP_TOKENS PROVIDER_MONTHLY_USAGE_CAP_TOKENS SERVER_PID
rm -rf "$TEST_DATA_DIR"
```

Automated tests cover config validation, monthly aggregation and isolation, provider usage capture, cap rejection before network access, conversation route blocking without stored messages, and credential non-leakage. The WebKit smoke test covers the Settings usage panel.

## Handoff

1. The agent runs the exit check in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, checks and results, open risks, and the manual test plan above.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
