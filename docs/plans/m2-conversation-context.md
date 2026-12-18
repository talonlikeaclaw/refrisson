# M2 conversation context fix

## Goal

Carry persisted conversation history into each Pi turn. Follow-up sends, retries, and edits must include prior user and assistant messages so the model can resolve references like "the garden fence" and "the previous message".

## Root cause

`createAssistantSession` created a new `SessionManager.inMemory(vaultPath)` for every turn, and `streamTurn` disposed that session after the turn. The conversation messages were persisted in SQLite for the UI, but no prior message was passed into the next Pi session. Every provider request contained only the current prompt.

## Non-goals

- Keep a long-lived Pi process or session object per conversation in server memory.
- Replay prior tool-call messages or source metadata into provider context. Prior assistant answers remain text messages.
- Change incognito conversation storage or memory rules. Incognito still excludes `MEMORY.md` from vault context.
- Add conversation compaction or model-specific token accounting.

## Behavior

- `loadConversationHistory(db, userId, conversationId, beforeSequence?)` reads messages for the same account and conversation in ascending `sequence` order. It returns user and assistant messages with non-empty content, excluding `streaming` rows.
- The loader keeps at most the newest 40 messages and 60,000 characters. After trimming, a leading assistant message is removed so the seeded transcript starts with a user turn.
- A send seeds all prior conversation messages, then runs the new user prompt.
- A retry seeds messages before the preceding user message, then runs that user message. The old assistant reply and later messages are not seeded.
- An edit seeds messages before the edited user message, then runs the edited content.
- `createAssistantSession({ history })` appends each history entry to `SessionManager.inMemory` before `createAgentSession`. User entries use `role: "user"`; assistant entries use `role: "assistant"` with a text content block, the current model/provider metadata, zero usage, and `stopReason: "stop"`.
- The existing system prompt, vault context, tool allowlist, streaming, persistence, idempotency, and disposal behavior stay unchanged.
- History is reconstructed from SQLite on each turn, so context survives restarts and worktree changes.

## Security and privacy

- History queries filter by both `user_id` and `conversation_id`. Another account cannot inject or read messages through this path.
- Only messages from the same conversation are sent to the provider. Other conversations and vault memory remain outside this history loader.
- Cap limits bound prompt growth to 40 messages and 60,000 characters, excluding the new user prompt and system/vault context.
- Provider tests assert prior history appears in order before the current prompt and contains no credential.

## Test cases

- `apps/api/src/provider-call.test.ts`: seeded user and assistant history appears before the current user prompt in provider request messages.
- `apps/api/src/conversations.test.ts`: a second send in a conversation receives the first user and assistant messages in provider context.
- `apps/api/src/conversations.test.ts`: retry uses history before the retried user message and excludes the replaced assistant reply; edit uses history before the edited message and excludes deleted later turns.
- Existing provider, conversation, web tool, memory, security, and WebKit tests continue to pass.

## Check

```bash
pnpm --filter @refrisson/api test -- src/provider-call.test.ts src/conversations.test.ts
pnpm check
pnpm e2e
```

## Manual test plan

1. Start the shared development server:

```bash
cd /home/talon/Code/active/refrisson-memory-manager
pnpm dev
```

2. Open `http://localhost:5173`, start a new chat, and send `The garden fence is sage green.`. Expected: normal reply.

3. Send `I think I want to paint it navy blue though.`. Expected: the assistant acknowledges the fence from the previous turn and answers in that context.

4. Send `The garden fence, like I said in the previous message?`. Expected: the assistant recalls the prior fence discussion and does not say this is the first message it received.

5. Restart `pnpm dev` and send another follow-up in the same conversation. Expected: the assistant still sees the earlier turns.

6. Edit an earlier user message or regenerate an assistant reply and verify the new reply uses messages before that turn without repeating the replaced turn twice.

7. Keep the shared profile unless a reset is needed:

```bash
rm -f "$(dirname "$(git rev-parse --git-common-dir)")/.env.dev"
rm -rf "$(dirname "$(git rev-parse --git-common-dir)")/data/dev"
```

Automated coverage verifies provider message ordering and multi-turn API context for sends, retries, and edits. Browser smoke coverage continues to verify the chat surface.
