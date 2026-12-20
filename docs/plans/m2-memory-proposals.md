# M2 T2.13/T2.14 - memory_propose tool, memory.proposed event, pending storage, prompt UI

Status: in progress on `feat/m2-memory-proposals`.

## Goal

Let the chat model propose a memory during a turn via a `memory_propose` assistant tool. A valid proposal is stored as a pending proposal (not a memory), streamed to the client as a `memory.proposed` SSE event, shown in chat as an editable Save/Dismiss prompt, and only becomes a memory when the user confirms (T2.14).

## Non-goals

- No automatic memory writes: `MEMORY.md` and `memory_index` are never touched until the user accepts a proposal.
- No server-initiated extraction after turns; the model must call the tool during its turn.
- Search-enabled turns keep web tools only (existing gate in `createTurnTools`); `memory_propose` rides with the memory/note tools on non-search, non-incognito turns, same as `memory_search`. Incognito turns get no memory tools at all.

## Behavior

- `createMemoryTools` gains an optional proposal store (`db` + `conversationId`). When present it also exposes a `memory_propose` tool; without it, behavior is unchanged.
- Tool parameters: `text` (required, normalized: whitespace collapsed, surrounding quotes stripped, 1-500 chars) and optional `reason` (<= 200 chars). Per-turn call limit: 2.
- On a valid call the tool inserts a `memory_proposals` row (`status = pending`, conversation FK cascade, source message FK `set null`), writes a `memory.proposed` audit event with no proposal text in metadata, emits `memory.proposed` with the shared `memoryProposalSchema` shape, and returns a tool result telling the model the proposal is saved for user review and must not be claimed as remembered.
- The source assistant message id is bound right before `session.run` (`setProposalSource`), since message rows are created after tool construction. A proposal without a bound source stores `sourceMessageId = null`.
- `GET /api/memory-proposals` returns the signed-in account's pending proposals, newest first, capped at 100. Cross-account rows are never returned.
- System prompt: when memory tools are provided the model may call `memory_propose` for durable facts the user shared or confirmed, and must still never claim anything is saved/remembered.
- Chat UI (T2.14): `memory.proposed` attaches the proposal to the assistant turn as an editable "Save this as a memory?" card (reason shown when present). Pending proposals are restored after reload by attaching the `GET /api/memory-proposals` list to source messages.
- `POST /api/memory-proposals/:id/accept` (session + trusted Origin, optional edited `text` <= 500 chars) creates the memory from the confirmed text under the user lock (shared `persistMemory` with `POST /api/memories`), marks the proposal `accepted` with the saved text, audits `memory.proposal_accepted`, and returns `{ proposal, memory }`. `POST .../dismiss` marks `dismissed` and audits `memory.proposal_dismissed`. Cross-account `403`, missing `404`, already-resolved `409 MEMORY_PROPOSAL_RESOLVED`.

## Acceptance criteria

- Model tool call in a conversation turn stores a pending proposal, emits `memory.proposed`, audits `memory.proposed`, and writes no memory.
- Invalid text (empty after normalization, >500 chars) and calls beyond the per-turn limit return tool errors and store nothing.
- Tool is absent on incognito and search-enabled turns; no proposal rows are created there.
- `GET /api/memory-proposals` requires a session (`401`), returns only the caller's pending proposals with status and createdAt.
- Existing tool-name assertions updated for the added tool on memory/note turns.

## Files and interfaces

- `packages/shared/src/index.ts` — `memoryProposalStatusSchema`, `storedMemoryProposalSchema`, `memoryProposalListResponseSchema` beside the existing proposal schema.
- `apps/api/src/db/schema.ts` + migration — `memory_proposals` table.
- `apps/api/src/memory-tools.ts` — `memory_propose` tool, proposal emitter/source setters, `MEMORY_PROPOSE_MAX_CALLS`.
- `apps/api/src/memory.ts` — `GET /api/memory-proposals`.
- `apps/api/src/conversations.ts` — pass proposal store into `createMemoryTools`, `setProposalEmitter`/`setProposalSource` wiring in `streamTurn`, `TurnToolRun` extension.
- `apps/api/src/provider-call.ts` — system-prompt line for `memory_propose` (tool name already allowlisted).
- Tests: `memory-tools.test.ts` (tool unit), `conversations.test.ts` (SSE event + no-memory-write + incognito/search absence + tool names), `memory.test.ts` (list endpoint isolation/401), shared contract tests.
- Docs: architecture, testing, roadmap, plan status, eval case.

## Test cases

- Tool unit: valid call inserts pending row, emits proposal with source id, audit row has no text; empty/oversized text errors; third call hits the limit.
- Conversation: mock model calls `memory_propose` then replies; SSE contains `memory.proposed`; `GET /api/memory-proposals` shows the pending row; `GET /api/memories` is empty (no auto-write).
- Incognito turn: no `memory_propose` tool offered, no rows. Search turn: web tools only, no proposal tool.
- List endpoint: other account's proposals are not listed; unauthenticated returns 401.

## Check commands

```bash
pnpm format
pnpm check
pnpm eval
pnpm e2e
```
