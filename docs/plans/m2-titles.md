# M2 T2.12 - Semantic conversation titles

Status: in progress on `feat/m2-titles`.

## Goal

After the first assistant reply completes, generate a concise semantic title for the conversation with the account's configured model and store it on the conversation. Until generation succeeds (or if it fails), the conversation keeps the existing first-message derived title (`deriveTitle`, first 80 chars of the first user message).

## Non-goals

- No title regeneration on later turns, retries of later turns, or chats with more than one assistant reply.
- No schema change: manual-rename protection is detection-based (see below), not a new column.
- No UI change: the title already renders in the conversation list/detail from `GET /api/conversations`.
- No incognito titles: ephemeral conversations skip generation entirely.
- No new dependencies, endpoints, or SSE events.

## Behavior

- In `streamTurn` (apps/api/src/conversations.ts), after a persistent (non-ephemeral) turn completes with status `complete` and the conversation has exactly one assistant message, attempt title generation before the stream closes and before the turn lock is released.
- Generation runs only when the stored title still equals `deriveTitle(firstUserMessage.content)`. A manual rename (or an already-generated semantic title) differs from the derived title, so it is never overwritten. Renaming before the first reply finishes also wins, because the guard is re-checked at write time.
- The title call uses a fresh Pi session (same pattern as the memory-proposal endpoint): `createAssistantSession` with `TITLE_SYSTEM_PROMPT`, `includeVaultMemory: false`, no tools, and history limited to the first exchange. The user prompt is `TITLE_PROMPT`.
- Output normalization (`normalizeConversationTitle`): collapse whitespace, strip surrounding quotes and leading markdown markers (`#`, `>`, `-`, `*`, backticks), trim a trailing period, cap at 80 characters. Results shorter than 3 characters are rejected.
- Any failure (no credential, provider error, empty/short output, conversation deleted mid-turn) is swallowed and the derived title stays. The already-streamed reply is never affected.
- Tradeoff: generation adds one model call to the first turn of each conversation and keeps that turn's HTTP stream open until it finishes. The reply text and `done` event are already sent; only stream close waits.

## Acceptance criteria

- First completed reply replaces the derived title with the model-generated title (normalized, <= 80 chars).
- Manual rename before generation writes, or after the first reply, is preserved across later turns.
- Provider failure or unusable title output leaves the derived title unchanged and the reply intact.
- Incognito conversations make no title call.
- Later turns make no title call (exactly one assistant message guard).
- Cross-account: generation only ever reads/writes the caller's conversation.

## Files and interfaces

- `apps/api/src/provider-call.ts` - `TITLE_SYSTEM_PROMPT`, `TITLE_PROMPT` (beside the memory-proposal constants).
- `apps/api/src/conversations.ts` - `normalizeConversationTitle`, `maybeGenerateConversationTitle` helper, one call site in `streamTurn`'s completion path.
- `apps/api/src/conversations.test.ts` - new semantic/manual/fallback tests; request-count assertions updated for the extra first-turn call.
- Docs: `docs/architecture.md`, `docs/testing.md`, `ROADMAP.md`, `docs/plan.md` status, eval case text in `evals/cases/minimum.json` if needed.

## Test cases

- Mock provider returns a title for the title prompt: `GET /api/conversations/:id` shows the semantic title after the first send.
- Mock provider fails the title call (500): derived title remains, reply status 200/complete.
- Rename after first reply, send second message: title stays manual; no extra title call on turn two.
- Existing suite: request counts shift by one per conversation's first completed turn.

## Check commands

```bash
pnpm format
pnpm check
pnpm eval
pnpm e2e
```
