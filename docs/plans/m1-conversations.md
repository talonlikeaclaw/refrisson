# M1 T1.6 — Conversations, persistence, SSE, stop, retry, and idempotency

## Goal

Expose the M1 conversation API over the Pi session adapter. Each account owns private conversations and messages. Message sends and retries stream SSE events, persist the user and assistant messages, support stop, and reject repeated idempotency keys without duplicate messages or provider calls.

## Non-goals

- Chat UI (T1.7).
- Memory, note, or search tools (T1.8, T1.9).
- Message edit, regenerate UI, or full-text search (T1.7 or later).
- Source citation persistence (T2.4).
- Incognito behavior beyond storing the conversation flag (T2.5).
- Per-account provider model picker or usage caps (T3.2, T3.3).

## API surface

All routes require a session cookie. Mutating routes also require a trusted `Origin` header. Private responses use `Cache-Control: no-store`. Cross-account resource IDs return `403`.

- `GET /api/conversations` — cursor paginated list with optional `q`, `archived`, and `limit`.
- `POST /api/conversations` — create a conversation with optional `title` and `incognito`.
- `GET /api/conversations/:id` — read one conversation.
- `PATCH /api/conversations/:id` — update `title`, `pinned`, or `archived`.
- `DELETE /api/conversations/:id` — delete a conversation and its messages.
- `GET /api/conversations/:id/messages` — cursor paginated message list.
- `POST /api/conversations/:id/messages` — send a user message. Requires an `Idempotency-Key` header. Streams SSE and returns user/assistant message IDs in response headers.
- `POST /api/conversations/:id/messages/:messageId/retry` — retry an assistant message from its preceding user message. Requires an `Idempotency-Key` header. Streams SSE.
- `POST /api/conversations/:id/stop` — stop the active assistant reply for the conversation.

## Data model

- Add `messages.sequence` integer with a per-conversation increasing value and an index.
- Add `message_requests` for idempotency:
  - `id`, `user_id`, `conversation_id`, `scope`, `idempotency_key`, `request_hash`
  - `user_message_id`, `assistant_message_id`
  - `status`, `error_message`, `response_content`
  - `created_at`, `updated_at`
  - Unique index on `(user_id, scope, idempotency_key)`.

Message status values: `streaming`, `complete`, `stopped`, `error`.

## Behavior

- One active turn per conversation. A second send or retry returns `409 CONVERSATION_BUSY`.
- Missing credentials or an unavailable model return `4xx` before any message is stored. The route maps provider call errors to clear JSON errors.
- First send sets the conversation title from the message when title is null.
- Persist the user message and an assistant placeholder before opening the stream. Persist the final assistant content and status when the turn ends.
- Stop and client disconnect abort the active Pi session. The assistant message is stored with status `stopped` and its partial content.
- Provider errors are stored with status `error` and stream an `error` event. No `done` event is sent.
- Idempotency:
  - A completed send or retry with the same key and request returns an SSE replay of the saved result without a provider call.
  - A duplicate while the turn is still streaming returns `409 IDEMPOTENCY_IN_PROGRESS`.
  - Reusing a key with a different conversation, message, or request body returns `409 IDEMPOTENCY_CONFLICT`.
- Conversation list orders by `updatedAt` desc and `id` desc. Message list reads newest pages in sequence order and returns messages in ascending order.
- Delete aborts an active reply, cascades messages and request records, and removes the conversation.

## Tests

- Conversation create, read, patch title/pin/archive, delete, list search, archived filter, and cursor pagination.
- Send persists user and assistant messages, streams SSE deltas and done, stores model, auto-titles, and updates timestamps.
- Message list pagination and ordering.
- Idempotent send replay, in-progress duplicate, and conflict cases.
- Retry an assistant message, persists new output, and idempotent replay.
- Stop aborts an active stream and persists stopped status with partial content.
- Provider error persists error status and streams a sanitized error with no done.
- Missing credential returns a clear error and creates no messages.
- Cross-account list isolation and `403` checks for every conversation/message route.
- Origin and session checks on mutating routes.
- No credential appears in stored messages or stream events.

## Files

- `packages/shared/src/index.ts` — conversation, message, send, stop, and list contracts.
- `apps/api/src/db/schema.ts`, `apps/api/migrations/*` — message sequence and message_requests migration.
- `apps/api/src/conversations.ts` — route registration and turn execution.
- `apps/api/src/app.ts`, `apps/api/src/index.ts` — route wiring.
- `apps/api/src/test/support.ts`, `apps/api/src/test/fake-provider.ts` — harness and fake provider.
- `apps/api/src/conversations.test.ts` — API and stream tests.
- `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `ROADMAP.md`, `docs/plan.md`, `AGENTS.md` — behavior, tests, and status.

## Check

```bash
pnpm db:generate -- --name conversation_turns
pnpm --filter @refrisson/shared build
pnpm --filter @refrisson/api test
pnpm check
```
