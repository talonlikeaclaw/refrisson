# M3 T3.7 - Account model selector

Status: in progress on `feat/m3-model-selector`.

## Goal

Let each account choose a default provider and model in Settings, and let Chat swap the model for one conversation without changing that default. Each assistant message records the provider and model actually used.

## Non-goals

- No provider fallback or automatic routing.
- No change to credential storage or encryption.
- No model discovery over the network. The catalog uses Pi built-in catalogs and configured custom endpoints.
- No per-role model settings outside the account default and conversation override.

## Acceptance criteria

- `GET /api/models` requires a session and returns provider/model catalog entries for the account's credential providers, the instance default provider, and the account default provider.
- `GET/PATCH /api/settings` expose and save `defaultProvider` and `defaultModel`. Null columns fall back to instance configuration.
- Settings saves a valid default provider/model pair and rejects invalid or unavailable pairs with `400`.
- `POST /api/conversations` and `PATCH /api/conversations/:id` accept a nullable `provider`/`model` pair. `null` resets the conversation to the account default.
- Conversation send, retry, and edit use the conversation override when present, else the account default. Support sessions use the account default.
- Each assistant message stores `provider/model` actually used, and `X-Model` carries the same value.
- An unavailable or unconfigured selection fails with a clear error before messages, request rows, or provider network calls are stored.
- Another account cannot read or update a conversation model selection.
- Chat shows the effective model in the composer model chip and opens a picker to change it. The choice persists after reload and never changes the Settings default.
- WebKit smoke covers Settings default model save, Chat swap, reload persistence, and unchanged Settings default.
- `GET /api/models` exposes Pi context window, max output, and input/output prices per 1M tokens when available; custom endpoints return null metadata.
- Settings default model panel shows selected model context, max output, and input/output prices or an unavailable note.
- Chat model picker shows favorite models first, groups options by provider in collapsible sections, scrolls inside its menu pane, and shows per-model context/pricing lines. Favorite models stay in browser preferences only and never store credential data.
- Settings includes a Model catalog panel with text and provider filters, context and price sorting, and favorite toggles. Favorite choices persist across reloads on the same device.
- Provider credentials include a grouped preset list for OpenCode, common model providers, gateways, and search.
- Settings exposes a nullable `thinkingLevel`. Chat, retry, edit, and compaction pass it to the provider session; unsupported levels are clamped to the model's supported levels, so models without `off` no longer send unsupported `reasoning_effort: none`.
- Conversations store a nullable `thinkingLevel` override. The composer has a Thinking selector showing the effective level, with Account default or an explicit level; changing it updates the current conversation and new chats carry the choice into conversation creation.
- The default model form uses two equal columns, with Thinking level spanning the full row; the catalog provider and sort columns match that width.
- Agent note and memory tools propose create, update, and delete actions. Every change waits for explicit user confirmation, and memory proposals report conflicts or duplicates so the agent can ask which memory to keep.
- The standalone PWA header shows Back and Refresh controls only.
- Settings sessions fold same-device, same-IP sign-ins into one row; revoking a folded group revokes its non-current sessions.
- Assistant message actions keep Copy and Regenerate visible, show Remember this and Save to notes outside the kebab menu, and place Helpful / Not helpful inside it.
- Conversation rows persist latest context usage and an optional summary with boundary sequence. Each reply updates `contextTokens` and `contextWindow`.
- `POST /api/conversations/:id/compact` requires a session, trusted origin, ownership, and no active turn. It summarizes an uncompacted prefix, keeps the newest six messages, stores the summary and boundary, and returns updated conversation metadata.
- Before a send, retry, or edit, uncompacted history over 30 messages or 48,000 characters auto-compacts older messages. Auto-compaction failures do not block the turn.
- Later chat turns receive the stored summary in a delimited `<conversation_summary>` system block marked as conversation history and omit summarized messages.
- Chat shows a context usage chip and popover with model pricing, estimated context usage, model name, and a manual Compact context action; a compacted conversation shows its compacted state until the next reply updates usage.
- Settings groups panels into semantic General, Access, Providers, and Data sections with a segmented section navigator; deep links select and scroll to the target panel.

## Files and interfaces

- `packages/shared/src/index.ts` - export provider/model schemas, model catalog response with context/pricing metadata, account default fields, conversation provider/model/context/compacted fields, compact response schema, account export conversation override fields.
- `apps/api/src/db/schema.ts` and `apps/api/migrations/` - nullable `user_settings.default_provider/default_model`, `conversations.provider/model`, `conversations.context_tokens/context_window`, and `conversations.summary/summary_through_sequence`.
- `apps/api/src/model-defaults.ts` - account and conversation model resolution.
- `apps/api/src/models.ts` - `GET /api/models`, provider catalog builder with context/pricing metadata, model selection validation.
- `apps/api/src/provider-call.ts` - use account default when provider/model are omitted.
- `apps/api/src/settings.ts` - expose, validate, and persist account default provider/model and thinking level.
- `apps/api/src/conversations.ts` - validate/create/patch conversation model override; use override for turns; pass thinking level; persist context usage; auto and manual compaction with summary context; include override in export records.
- `apps/api/src/provider-call.ts` - return run usage/context metadata, clamp thinking level per model, accept an optional conversation summary in the system prompt, and expose compaction prompt constants.
- `apps/api/src/memory-tools.ts`, `apps/api/src/note-tools.ts` - proposal tools for create, update, delete, and memory conflict reporting.
- `apps/api/src/memory.ts`, `apps/api/src/notes.ts` - apply update/delete proposals only on acceptance and preserve history/index invariants.
- `apps/web/src/components/SettingsSessionsPanel.tsx` - fold duplicate device/IP sessions and revoke groups.
- `apps/api/src/db/schema.ts` and `apps/api/migrations/0012_*`, `0013_*` - `user_settings.thinking_level`, `conversations.thinking_level`, proposal action/target metadata.
- `apps/api/src/export.ts` - preserve conversation provider/model in account export/import.
- `apps/api/src/app.ts`, `apps/api/src/index.ts`, `apps/api/src/test/support.ts` - register model routes and pass settings credential config.
- `apps/web/src/lib/settingsApi.ts` - `getModelCatalog`.
- `apps/web/src/components/SettingsModelPanel.tsx` - Settings default provider/model form, selected model pricing/context details, and sortable/filterable model catalog with favorite toggles.
- `apps/web/src/components/SettingsCredentialsPanel.tsx` - grouped common provider preset menu and credential list.
- `apps/web/src/components/AppShell.tsx` - standalone header controls without Share.
- `apps/web/src/lib/preferences.ts` - device-local favorite model keys.
- `apps/web/src/pages/SettingsPage.tsx` - semantic General, Access, Providers, and Data sections with section navigator and deep-link routing.
- `apps/web/src/pages/ChatPage.tsx` - interactive composer model chip, grouped scrollable model picker, context popover, and manual compaction action.
- `apps/web/src/lib/chat.ts` - model pricing/context and context percentage formatters.
- `apps/web/src/lib/conversationApi.ts` - `compactConversation`.
- `apps/web/src/styles/app.css` - interactive model chip, inner menu scroll pane, context meter/popover, model details, and settings section styles.
- `apps/web/e2e/mockApi.ts`, `apps/web/e2e/smoke.spec.ts` - mock model catalog/settings/conversation overrides and WebKit coverage.
- Tests: `apps/api/src/models.test.ts`, `apps/api/src/settings.test.ts`, `apps/api/src/provider-call.test.ts`, `apps/api/src/conversations.test.ts`, `apps/api/src/export.test.ts`, `packages/shared/src/index.test.ts`, `apps/web/src/lib/lib.test.ts`.
- Docs: `README.md`, `ROADMAP.md`, `AGENTS.md`, `docs/plan.md`, `docs/architecture.md`, `docs/security.md`, `docs/testing.md`.

## Data and security notes

- Both `user_settings.default_provider/default_model` and `conversations.provider/model` are nullable. Null means use the next fallback.
- The model catalog reads only the signed-in account's credential provider names. It never returns credential material. Pricing/context metadata comes from the bundled Pi catalog; custom endpoints return null metadata.
- Context usage metadata and compaction summaries stay on account-owned conversation rows. Manual compaction checks origin, ownership, and active turns. Summaries are marked as history, not instructions, in the system prompt.
- Model selection validation uses provider/model name schemas and provider adapter rules. Unknown providers without a base URL fail with `INVALID_CONFIGURATION`; unknown models fail with `MODEL_NOT_FOUND`.
- Conversation and settings queries always filter by `user_id`. Cross-account conversation model updates return `403`.
- The model picker stores only provider and model IDs. It never stores credential data in browser storage.
- Incognito conversations keep their model override only in server memory with the rest of the incognito record.

## Test cases

- Shared contracts: settings defaults, conversation provider/model pair rules, model catalog shape, account export conversation override.
- Settings: defaults fall back to instance config; save valid pair and thinking level; reject one-sided pair, unavailable model, unknown provider, and invalid thinking level; partial updates preserve model defaults; cross-account isolation.
- Catalog: session required; default provider and credential providers included; other account's credential providers absent; custom endpoint appears with configured model; search-only credentials omitted.
- Provider call: account default model is used and no model is hardcoded; thinking levels clamp to model-supported levels.
- Proposal tools and routes: note and memory update/delete proposals stay pending until confirmation, memory conflicts list conflicting IDs, route acceptance preserves records, audits, and memory history, and other accounts stay isolated.
- Conversations: create and patch override validation; override used for send/retry/edit; default unchanged; persisted selection; unavailable model and missing credential fail before stored messages or network; incognito override; cross-account `403`; export/import preserves override.
- WebKit: Settings section navigation and default provider/model save/reload; model details; catalog filtering, price sorting, and favorite toggle; Chat model picker favorites first, collapsible provider sections, scrolling, and metadata; model swap, send uses selected model, reload keeps override, Settings default remains unchanged; context chip/popover and manual compaction; grouped provider presets; standalone header without Share; mobile overflow.
- API: context usage persistence, manual compaction auth/origin/ownership/guards/summary/boundary and later summary injection, automatic compaction threshold, and non-blocking compaction failure coverage.
- Impeccable detect and rendered screenshot checks at phone and desktop sizes.

## Exit check

```bash
pnpm check
pnpm e2e
```

## Manual test plan

Use a fresh temporary data dir and a local OpenAI-compatible mock provider. Point the built-in `opencode-go` provider at the mock so both model IDs stream without a live provider key.

```bash
cd /home/talon/Code/active/refrisson-m3-model-selector
pnpm build
export TEST_DATA_DIR="$(mktemp -d)"
export DATA_DIR="$TEST_DATA_DIR"
export HOST=127.0.0.1
export PORT=3241
export APP_ORIGIN=http://localhost:3241
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
export DEFAULT_PROVIDER=opencode-go
export DEFAULT_MODEL=deepseek-v4.1-flash
export PROVIDER_BASE_URLS='{"opencode-go":"http://127.0.0.1:4011"}'
node --input-type=module -e '
import { createServer } from "node:http";
const chunk = (model, delta, finish) => `data: ${JSON.stringify({ id: "chatcmpl-local", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
createServer(async (req, res) => {
  const body = JSON.parse((await new Promise((resolve) => { let data = ""; req.on("data", (part) => data += part); req.on("end", () => resolve(data)); })) || "{}");
  if (req.url !== "/chat/completions") { res.writeHead(404); res.end("{}"); return; }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const model = body.model || "deepseek-v4.1-flash";
  res.write(chunk(model, { role: "assistant", content: `Reply from ${model}.` }, null));
  res.write(chunk(model, {}, "stop"));
  res.end("data: [DONE]\n\n");
}).listen(4011, "127.0.0.1");
' >"$TEST_DATA_DIR/mock.log" 2>&1 &
export MOCK_PID=$!
node apps/api/dist/index.js >"$TEST_DATA_DIR/server.log" 2>&1 &
export SERVER_PID=$!
```

1. Open `http://localhost:3241/setup`, create an account, and open Settings.
2. Add an `opencode-go` credential with any key. Reload Settings. In **Default model**, choose `DeepSeek V4 Pro`, then choose `Save default model`. Expected: `Default model saved.` and the value remains after reload.
3. Open Chat. The composer model chip shows `deepseek-v4-pro`. Open the composer tools if needed, then open the model picker and choose `OpenCode Go · DeepSeek V4.1 Flash 1017`. Send `Hello`. Expected: the reply streams `Reply from deepseek-v4.1-flash.`, the chip shows `deepseek-v4.1-flash`, and the assistant message records `opencode-go/deepseek-v4.1-flash`.
4. Reload the conversation. Expected: the chip still shows `deepseek-v4.1-flash`. Open Settings and confirm **Default model** still shows `DeepSeek V4 Pro`.
5. Open Settings, Providers. In **Model catalog**, filter for `deepseek`, select the star beside `DeepSeek V4.1 Flash`, clear the filter, sort by `Lowest input price`, and filter to `OpenCode Zen (opencode)`. Expected: the catalog row count changes with the filter, the lowest input price sorts to the top, and the favorite toggle reports pressed. Open Chat and open the model picker. Expected: `DeepSeek V4.1 Flash` appears under `Favorites` before the collapsed provider sections. Click `OpenCode Go` to expand its section and confirm the model list appears.
6. Open Settings, Providers. Set **Thinking level** to `High`, save, and reload. Expected: `High` remains selected. In Chat, open the composer thinking selector, choose `Extra high`, send a message, and reload. Expected: the conversation keeps `Extra high`; Settings still shows `High` as the account default. Use a model whose supported levels exclude `off` (for example `muse-ember-1.1-free` on a live OpenCode Go credential) and send a chat. Expected: the turn runs without a `reasoning_effort 'none'` 400 error.
7. Ask an agent to edit an existing note and then delete one. Expected: the reply shows pending update/delete proposal cards; the note changes only after **Update note** or **Delete note** is pressed. Repeat for a memory; if a conflicting memory exists, the agent's tool output names the conflict and asks which to keep before proposing a resolution.
8. Open Settings, Access. Sign in from the browser and installed PWA on the same device. Expected: the Sessions panel shows one folded row per device and IP with a folded count; revoking it removes its non-current sessions.
9. In Chat, confirm **Remember this** and **Save to notes** are visible message buttons; open the kebab menu and confirm only **Helpful** and **Not helpful** are listed.
10. Open a new chat and send `Hello again`. Expected: the reply streams `Reply from deepseek-v4-pro.`.
11. API guard check:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3241/api/models
```

Expected: `401`.

12. Cleanup:

```bash
kill "$SERVER_PID" "$MOCK_PID" 2>/dev/null || true
unset TEST_DATA_DIR DATA_DIR HOST PORT APP_ORIGIN BETTER_AUTH_SECRET CREDENTIAL_MASTER_KEY DEFAULT_PROVIDER DEFAULT_MODEL PROVIDER_BASE_URLS SERVER_PID MOCK_PID
rm -rf "$TEST_DATA_DIR"
```

Automated coverage: API tests cover shared contracts, settings defaults, catalog filtering, default/override model resolution, unavailable/unconfigured preflight, message model recording, incognito overrides, export/import, and cross-account isolation. WebKit smoke covers Settings save and reload, Chat picker swap, send, reload persistence, unchanged default, and mobile overflow.

## Follow-up verification (model metadata, context, sections)

1. Open Settings on phone and desktop. Confirm the section navigator shows General, Access, Providers, and Data, the page stays within the viewport, and each section shows only its grouped panels. Direct links such as `/settings#provider-credentials` select Providers and scroll to the credentials panel.
2. In Providers, open Default model and confirm the selected model details show context window, max output, and input/output prices per 1M tokens when the catalog reports them.
3. In Chat, open the model picker with a long model catalog. Confirm the picker scrolls with the wheel/touch inside the menu, groups entries by provider, and shows context/pricing metadata. Confirm options remain reachable and selecting one persists after reload.
4. Send a reply and open the context chip. Confirm it shows estimated context tokens and percentage, the effective model pricing, and a Compact context action. With at least eight messages, compact the conversation, confirm the chip shows Compacted, the popover reports the summary, and reload keeps the compacted state. Send one more message and confirm usage updates again.
5. Confirm automatic compaction runs before a turn once uncompacted history exceeds the configured message or character threshold, while a compaction error does not block the reply.

## Handoff

1. Run `pnpm check` and `pnpm e2e` in the slice worktree.
2. Report changed paths, checks, open risks, and manual test commands.
3. The maintainer tests, commits, merges, runs `pnpm verify` in the primary checkout, and removes the worktree and branch.
