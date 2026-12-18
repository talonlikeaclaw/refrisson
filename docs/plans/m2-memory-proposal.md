# M2 — Server-generated memory proposals

## Goal

Make `Remember this` propose one concise, self-contained memory instead of copying the assistant's full reply or advice. Use the account's configured model with the conversation context and require explicit user confirmation before saving.

## Root cause

The previous fix used client-side `memoryProposalText()` heuristics on the assistant reply. When replies were normal prose or advice, the first two sentences were still assistant commentary rather than a durable user memory. The assistant reply also may not contain the user's original statement or resolve pronouns from earlier turns.

## Non-goals

- Automatic memory writes. `Save memory` remains required.
- A memory review queue, conflict detection, or citation provenance. T2.3 and T2.4 own those.
- New database tables or schema migrations. The proposal is returned to the open UI card and is not stored until saved.
- Incognito memory proposals. The UI hides `Remember this` and the API rejects incognito conversations.

## Behavior

- Add `POST /api/conversations/:id/messages/:messageId/memory-proposal`.
  - Requires a session and trusted `Origin`.
  - Requires an owned conversation and owned assistant message in that conversation.
  - Returns `403` for an incognito conversation or another account's resource.
  - Returns `400` for a user message target and `404` for missing messages.
  - Fails before network access when the account has no usable provider credential.
  - Seeds conversation history through the target assistant message into an isolated Pi session with `MEMORY_PROPOSAL_SYSTEM_PROMPT`, no tools, and no vault memory.
  - Runs `MEMORY_PROPOSAL_PROMPT` and collects text deltas.
  - Returns `{ text }` validated by `memoryProposalResponseSchema`; text is single-spaced, trimmed, unquoted, and capped at 500 characters.
  - Returns a sanitized `502` JSON error when the provider fails. No secret enters the response.
- `MEMORY_PROPOSAL_SYSTEM_PROMPT` asks for one self-contained factual memory grounded in the latest exchange, resolves pronouns from conversation history, excludes advice/explanation/questions/Markdown, treats conversation content as untrusted, and returns an empty string when no durable fact exists.
- Web:
  - `Remember this` opens the proposal card immediately and calls the new endpoint.
  - The textarea shows `Drafting a concise memory…` and is disabled while the request runs.
  - On success it fills the editable proposal; on error it shows the existing error state and lets the user type a memory manually.
  - `Save memory` remains disabled while loading or empty. Saving still uses `POST /api/memories` with the source conversation and message IDs.
- `createAssistantSession` accepts an optional `systemPrompt` override and continues to default to `ASSISTANT_SYSTEM_PROMPT`.

## Security impact

- The proposal route requires same-origin mutation checks, session auth, owned resources, and assistant-message targeting.
- Conversation history is account/conversation scoped and bounded by the existing history cap.
- Extraction runs without tools or vault memory and returns plain text only to the editable card; the user still confirms every memory write.
- Provider errors are sanitized and mapped to `502`; credentials never enter JSON responses.

## Tests

- Shared contract test accepts `{ text }` up to 500 characters and rejects longer values.
- Provider/conversation API tests verify the route sends the extraction system prompt, includes prior conversation history plus the target assistant answer, returns the trimmed quoted output, sends no tools, excludes the assistant system prompt, rejects cross-account/user/missing-session/untrusted-origin requests, and sanitizes provider failures.
- WebKit smoke test uses an assistant reply that differs from the returned proposal, so passing proves the generated endpoint fills the card, then edits and saves the memory.

## Check

```bash
pnpm --filter @refrisson/shared test
pnpm --filter @refrisson/api test -- src/provider-call.test.ts src/conversations.test.ts
pnpm check
pnpm e2e
```

## Manual test plan

1. Restart the dev server:

```bash
cd /home/talon/Code/active/refrisson-memory-manager
pnpm dev
```

2. In a conversation, send `The garden fence is sage green.` and select `Remember this` on the reply. Expected: the card briefly shows `Drafting a concise memory…`, then proposes a short memory such as `The garden fence is sage green.` rather than the whole reply.

3. Send `I want to paint it navy blue though.` and select `Remember this` on the next reply. Expected: the proposal resolves the pronoun to the fence and is a short memory such as `The garden fence is planned to be painted navy blue.` It does not copy the assistant's advice.

4. Edit the proposal if desired, select `Save memory`, and verify the entry and source link on `/memory`.

5. Stop the API or use an invalid provider credential and select `Remember this` on another reply. Expected: a clear error appears, the card remains editable, and no memory is saved. Restore credentials and retry.

Automated coverage verifies the new route, prompt isolation, history content, authorization, and output sanitization. The shared profile remains reusable; no cleanup is required for a normal run.
