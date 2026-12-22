# M3 T3.2 — Provider adapter boundary for OpenAI-compatible and local endpoints

## Goal

Add one server-side provider adapter boundary. Built-in Pi providers keep their native behavior and model catalog with an optional base URL override. An operator can name a custom provider and point `PROVIDER_BASE_URLS` at an OpenAI-compatible local or remote endpoint. Model calls use the configured provider and model through that endpoint. No database schema changes.

## Non-goals

- Per-account provider or model selection UI (T3.4).
- Usage tracking or monthly caps (T3.3).
- Additional wire protocols beyond Pi's native providers and OpenAI Chat Completions.
- Shared instance-wide credentials.
- Changes to credential encryption or rotation (T3.1).

## Acceptance criteria

- A custom provider name in `PROVIDER_BASE_URLS` works for credential test and model calls using the OpenAI-compatible `/chat/completions` path.
- A built-in Pi provider with `PROVIDER_BASE_URLS` keeps its Pi provider implementation and model catalog, and its base URL is overridden.
- The adapter selects its provider implementation from configuration, not a hardcoded provider name.
- `DEFAULT_PROVIDER` and `DEFAULT_MODEL` can name a custom local endpoint and model without a code change.
- A custom provider without a base URL fails before network access with a clear `INVALID_CONFIGURATION` error.
- The account credential reaches only the configured provider in the Bearer header. Events, system prompts, vault files, and logs contain no plaintext credential.
- Provider calls still update `lastUsedAt`, preserve credential decryption by stored key version, and enforce the session/tool/vault isolation rules.
- Existing built-in provider, credential, conversation, and cross-account tests still pass.
- `pnpm check` and `pnpm e2e` pass.

## Files and interfaces

- `apps/api/src/provider-adapter.ts` — provider adapter resolution, OpenAI-compatible model metadata, and Pi `ModelRuntime` registration.
- `apps/api/src/provider-adapter.test.ts` — adapter selection and OpenAI-compatible model contract tests.
- `apps/api/src/provider-call.ts` — use the adapter boundary in `createAssistantSession` and report clear configuration errors.
- `apps/api/src/provider-call.test.ts` — local OpenAI-compatible provider streaming, default provider/model configuration, and missing base URL tests.
- `docs/plans/m3-provider-adapter.md` — this plan.
- `docs/architecture.md`, `docs/deployment.md`, `docs/security.md`, `docs/testing.md`, `deploy/.env.example`, `README.md`, `ROADMAP.md`, `docs/plan.md` — provider adapter behavior, environment notes, and status.

### Provider adapter contract

```ts
export type ProviderAdapterApi = "pi" | "openai-completions";

export interface ProviderAdapter {
  provider: string;
  api: ProviderAdapterApi;
  baseUrl?: string;
}

resolveProviderAdapter(runtime, provider, baseUrl): ProviderAdapter
applyProviderAdapter(runtime, adapter, modelId): void
```

- A provider known to the Pi runtime uses `api: "pi"`. With a base URL, only the base URL is registered so Pi keeps the built-in catalog and authentication.
- An unknown provider with a base URL uses `api: "openai-completions"`. The adapter registers the provider with the base URL, `api: "openai-completions"`, and one chat model definition for the selected model.
- An unknown provider without a base URL returns a configuration error before the runtime is registered.
- Model metadata uses conservative defaults: text input, no reasoning, zero cost, 128,000-token context window, and 16,384 maximum output tokens. These values permit streaming and tool calls without claiming unverified provider capabilities.

## Data and security notes

- No schema change. Credentials remain one AES-256-GCM record per account and provider.
- `PROVIDER_BASE_URLS` remains operator configuration. URLs still allow only `http` or `https`, and reject credentials, query strings, and hashes. Configuration errors do not print values.
- A local endpoint uses the same per-account credential requirement as a remote provider. No shared key is added.
- The decrypted credential is passed only through `ModelRuntime.setRuntimeApiKey` in process memory. It is never written to `models.json`, the runtime auth file, prompts, events, or logs.
- Provider names and model IDs keep their existing validation patterns. No provider name or model is hardcoded in the adapter.
- Session, tool allowlist, vault context, and cross-account isolation rules do not change.

## Test cases

- Resolver selects the Pi native adapter for a known provider, with and without a base URL.
- Resolver selects the OpenAI-compatible adapter for an unknown provider with a base URL.
- Resolver rejects an unknown provider without a base URL.
- OpenAI-compatible registration adds the requested model with text input, zero cost, no reasoning, and the default context and output limits.
- `createAssistantSession` streams from a custom local provider using `DEFAULT_PROVIDER`, `DEFAULT_MODEL`, and `PROVIDER_BASE_URLS`; the mock receives `Authorization: Bearer <credential>` at `/chat/completions` with the configured model.
- The custom provider call updates `lastUsedAt`, streams `message.delta` and `done`, and leaks no credential in events, prompts, vault files, or provider request bodies.
- A custom provider without a base URL fails with `INVALID_CONFIGURATION` before network access.
- Built-in provider streaming with a base URL override, credential keyring decryption, tool events, abort, error sanitization, vault isolation, and two-account isolation still pass.
- Credential config parsing and credential route tests still pass.

## Exit check

```bash
pnpm check
pnpm --filter @refrisson/api test -- src/provider-adapter.test.ts src/provider-call.test.ts
pnpm e2e
```

## Manual test plan

Use a fresh temporary data directory and a local OpenAI-compatible mock provider. The mock serves `/v1/models` and streams one text reply from `/v1/chat/completions`.

1. Start the local mock provider in one terminal:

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
  res.write(chunk({ role: "assistant", content: "Local reply works." }, null));
  res.write(chunk({}, "stop"));
  res.end("data: [DONE]\n\n");
}).listen(4010, "127.0.0.1");
'
```

2. In a second terminal, build and start a temporary instance configured for the local provider. This plan uses port `3137` because `3000` may already be in use by another local server:

```bash
cd /home/talon/Code/active/refrisson-m3-provider-adapter
pnpm build
export TEST_DATA_DIR="$(mktemp -d)"
export DATA_DIR="$TEST_DATA_DIR"
export HOST=127.0.0.1
export PORT=3137
export APP_ORIGIN=http://localhost:3137
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
export DEFAULT_PROVIDER=local-llm
export DEFAULT_MODEL=local-model
export PROVIDER_BASE_URLS='{"local-llm":"http://127.0.0.1:4010/v1"}'
node apps/api/dist/index.js >"$TEST_DATA_DIR/server.log" 2>&1 &
export SERVER_PID=$!
```

3. Open `http://localhost:3137/setup` and create the first account with a passkey. Open Settings, expand Provider credentials, enter Provider `local-llm` and API key `local-test-key-1234`, then save. Click Test. Expected: `Provider test succeeded.` and `lastUsedAt` updates. No plaintext key appears in the page source, browser storage, server log, or database rows.

4. Open Chat and send `Hello local endpoint`. Expected: the reply streams `Local reply works.` through the mock provider. The mock receives `POST /v1/chat/completions` with `Authorization: Bearer local-test-key-1234` and body model `local-model`. The server log contains only the listening address and SQLite path.

5. Confirm no plaintext credential is stored:

```bash
grep -R "local-test-key-1234" "$TEST_DATA_DIR" && echo "LEAK" || echo "no plaintext key in data dir"
grep -R "local-test-key-1234" "$TEST_DATA_DIR/server.log" && echo "LOG LEAK" || echo "no plaintext key in log"
```

Expected: `no plaintext key in data dir` and `no plaintext key in log`. Set `DATA_DIR` and run `pnpm --filter @refrisson/api credential:rotate` once if you also want to confirm rotation on the local provider.

6. Cleanup:

```bash
kill "$SERVER_PID" 2>/dev/null || true
export TEST_DATA_DIR DATA_DIR HOST PORT APP_ORIGIN BETTER_AUTH_SECRET CREDENTIAL_MASTER_KEY DEFAULT_PROVIDER DEFAULT_MODEL PROVIDER_BASE_URLS SERVER_PID
rm -rf "$TEST_DATA_DIR"
```

Automated tests cover adapter selection, model metadata, local endpoint streaming, configured provider/model use, missing base URL rejection, credential decryption, and leak checks.

## Handoff

1. The agent runs the exit check in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, checks and results, open risks, and the manual test plan above.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
