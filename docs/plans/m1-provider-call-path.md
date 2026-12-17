# M1 T1.5 — Provider call path and Pi session adapter

## Goal

Add the server-side provider call path. Each account turn resolves that account's encrypted credential, creates an isolated Pi session over that account vault, and streams normalized assistant events through the shared contract.

## Non-goals

- Conversation API routes, message persistence, SSE HTTP endpoints, retry, and idempotency (T1.6).
- Chat UI (T1.7).
- Real note, memory, search, or fetch tool implementations (T1.8, T1.9).
- Provider adapter boundary for custom OpenAI-compatible or local endpoints (T3.2).
- Live provider calls in the default test suite.

## Acceptance criteria

- `createAssistantSession` resolves the requesting account's credential and fails with a clear error when the account has no credential or the stored credential cannot decrypt.
- Missing credentials fail before any provider network request.
- The session uses a separate Pi model runtime and runtime key per account. It never writes the key to disk, logs, events, prompts, or errors.
- The session uses `SessionManager.inMemory` and a per-account resource loader. Parent directories outside the account vault do not supply context files.
- Tools use `noTools: "all"` and the V1 allowlist. Disallowed tool names fail before session creation.
- Pi events map to the shared stream contract: text deltas to `message.delta`, tool start and end to `tool.start` and `tool.result`, provider errors to sanitized `error`, and a completed run to `done`.
- `session.abort()` stops an active turn and resolves the run without an error event.
- Provider base URL and default provider/model come from configuration. Tests use a local mock OpenAI-compatible server.
- `pnpm check` passes.

## Files and interfaces

- `packages/shared/src/index.ts` — add `tool.start` and `tool.result` stream event contracts.
- `apps/api/src/config.ts` — add configurable default provider and model to `CredentialConfig`.
- `apps/api/src/provider-call.ts` — credential resolution, `ProviderCallError`, `createAssistantSession`, event mapping, safe error text, tool allowlist, and session cleanup.
- `apps/api/src/provider-call.test.ts` — fake provider contract tests for streaming, tools, abort, errors, isolation, missing credentials, and secret leaks.
- `apps/api/src/test/support.ts` — default provider/model in test credential config.
- `apps/api/package.json` and `pnpm-lock.yaml` — pin `@earendil-works/pi-coding-agent` 1.10.0 and `typebox` 1.3.27.
- `deploy/.env.example`, `docs/architecture.md`, `docs/deployment.md`, `docs/security.md`, `docs/testing.md`, `ROADMAP.md`, `docs/plan.md`, `AGENTS.md` — settings and status updates.

## Provider call contract

- `createAssistantSession({ db, credentialConfig, vaultRoot, userId, provider?, model?, tools? })` returns an `AssistantSession`.
- `session.run(text, onEvent)` streams shared events to `onEvent`.
- `session.abort()` stops the active run.
- `session.dispose()` releases listeners, runtime credentials, and the temporary runtime auth file.
- `session.systemPrompt` exposes the effective prompt for isolation tests.
- `session.getActiveToolNames()` returns the active tools.

## Environment

- `DEFAULT_PROVIDER` — optional provider name. Defaults to `opencode-go`.
- `DEFAULT_MODEL` — optional model ID. Defaults to `deepseek-v4.1-flash`.
- `PROVIDER_BASE_URLS` — optional JSON object that overrides provider base URLs. Tests point it at a local mock server.

## Tests

- Text deltas stream as `message.delta` and end with `done`.
- The provider receives the account credential as a Bearer header.
- Events, errors, vault files, and system prompts contain no plaintext credential.
- A missing credential and an undecryptable credential fail before network access.
- A missing model fails with a clear error.
- A vault under a directory with a parent `AGENTS.md` loads only vault context.
- Only allowed custom tools exist in the active set and provider request.
- A fake tool call emits `tool.start`, `tool.result`, and the final text.
- `abort()` stops a slow stream without an error event.
- A provider error emits a sanitized `error` event and no `done`.
- Two accounts use separate credentials and separate vault context.

## Check

Run under Node 24:

```bash
pnpm --filter @refrisson/api test
pnpm check
```
