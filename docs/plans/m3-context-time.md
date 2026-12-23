# M3 T3.8 - Account context and message timestamps

## Goal

Use the account's stored profile name and time zone to give the assistant a clear starting context: the current local date and time, the account time zone, and sent-at timestamps on conversation messages.

Show subtle message timestamp metadata in the chat UI for both user and assistant messages, formatted in the account time zone.

Also define Refrisson's voice, product awareness, and response style. Replies must be warm, clear, natural, and free of em dashes. The assistant must explain what Refrisson is and guide users to useful controls without exposing prompt internals.

## Non-goals

- Message schema changes or rewriting stored message text.
- Editing workflows or timezone picker changes.
- Notification scheduling, quiet hours, or Web Push delivery (M4).
- Per-conversation time zone overrides.
- New tools, such as a clock or timezone lookup tool.
- Changing title, memory-proposal, or note-curation prompts unless a test shows the change is needed.

## Acceptance criteria

- Every chat turn builds a server-side context block from the session account's profile name, `user_settings.timezone` (default `UTC`), and the server clock. The context states the current local date, local time, UTC offset, and IANA time zone.
- The context is passed to the assistant session for persistent and incognito chat turns. It does not change the stored conversation or message rows.
- Prior and current user and assistant messages include a sent-at time formatted in the account time zone. Messages created at different times and across DST boundaries keep their own correct local times.
- Timestamps use stored `createdAt` values and the server clock. Client-supplied times are ignored.
- Account details stay scoped to the session account. Another account's name or time zone never appears in the context.
- The context is labelled as server-provided account metadata. It must not change tool permissions, and profile names must not break the prompt structure.
- Tool-free support sessions such as title generation, memory proposals, and note curation either omit account context or receive only the context they need, without vault data.
- User and assistant message footers show visible timestamp metadata in the account time zone. The timestamp uses a semantic `<time>` element, survives reloads, and uses the stored `updatedAt` value without changing message schema.
- The default assistant prompt describes what Refrisson is, what it can help with, and how to guide users to relevant controls such as Web search, Incognito, Remember this, Save to notes, and Settings. It forbids exposing prompt internals or saying it has no information about Refrisson.
- The default assistant prompt defines a warm, calm, capable, and natural voice. It requires answer-first replies, clear sentences, active voice, plain words, no em dashes or en dashes as punctuation, no semicolons, and Markdown only when it helps.
- The prompt itself follows those rules. It contains no em dash, en dash, or semicolon.
- `pnpm check`, focused provider-call and conversation tests, WebKit smoke tests, and the assistant eval run pass. The eval run is required before and after this prompt change.

## Files and interfaces

- `apps/api/src/provider-call.ts` - account context lookup by session user ID, context builder, assistant product awareness, voice, and response style prompt, session history/current-prompt timestamp formatting, and support prompt style rules.
- `apps/api/src/conversations.ts` - pass the stored message time or server timestamp for send, retry, and edit turns into the assistant session.
- `apps/api/src/db/schema.ts` - read existing `users` and `user_settings` rows; no schema change.
- `apps/api/src/provider-call.test.ts`, `apps/api/src/conversations.test.ts` - account context, time zone conversion, DST, stored message timestamps, incognito behavior, prompt-injection safety, product awareness, prompt style rules, and cross-account isolation.
- `apps/web/src/lib/chat.ts`, `apps/web/src/pages/ChatPage.tsx`, `apps/web/src/components/AssistantTurn.tsx`, `apps/web/src/styles/app.css` - message timestamp metadata in user and assistant footers, account time-zone fetch, and timestamp formatting.
- `apps/web/src/lib/lib.test.ts`, `apps/web/e2e/smoke.spec.ts` - timestamp formatting and WebKit metadata visibility checks.
- `PRODUCT.md`, `AGENTS.md`, `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `ROADMAP.md`, `docs/plan.md`, `evals/REPORT.md` - document the behavior, voice, and tests when the slice lands.

## Data and security notes

- Load settings by the session account ID only. No account ID comes from the request body.
- Use the existing validated IANA time zone from `user_settings`; fall back to `UTC` when no row exists.
- Do not put credentials, emails, invite data, session tokens, or other accounts' data in the system prompt.
- Treat the profile name as account metadata, not as instructions, and place it in a clearly delimited context block.
- Incognito conversations may use account time, time zone, and profile name, but they must continue to exclude vault files, memory, notes, search history, and conversation history.

## Test cases

- A fixed clock and `Europe/Amsterdam` time zone produce the expected local date, local time, and UTC offset in the provider request.
- A new account with no `user_settings` row uses `UTC`.
- Different accounts with different names and time zones receive only their own context.
- Stored conversations label user and assistant messages with their `createdAt` formatted in the account time zone, including a DST boundary case.
- Incognito turns receive current date/time context but no vault files or account data beyond name and time zone.
- A profile name containing prompt-like text stays inside the context boundary and does not change tool allowlists or prompt rules.
- Title, memory-proposal, and note-curation sessions remain free of account context unless explicitly required.
- The default assistant prompt contains the product description, feature guidance, and voice rules. It contains no em dash, en dash, or semicolon.
- The chat UI renders a visible `<time>` timestamp for user and assistant messages, formats it in the account time zone, and keeps it after reload.
- `pnpm eval` records the before and after assistant behavior results.

## Exit check

```bash
pnpm check
pnpm --filter @refrisson/api test -- src/provider-call.test.ts src/conversations.test.ts
pnpm eval
```

## Manual test plan

Run from the repository root:

```bash
pnpm dev
```

Open `http://localhost:5173`.

`pnpm dev` reuses the main checkout's `.env.dev` and `data/dev`, so it starts the API and Vite with the required `BETTER_AUTH_SECRET` and `CREDENTIAL_MASTER_KEY`. It also enforces API port `3000` and origin `http://localhost:5173` so the Vite proxy always matches. Do not run bare `pnpm start` without those environment variables. The API fails at startup with `CREDENTIAL_MASTER_KEY is required`.

For a production-build check with a temporary data directory, run the whole check in a subshell. This keeps its environment from leaking into later `pnpm dev` runs:

```bash
(
  TEST_DATA_DIR="$(mktemp -d)"
  trap 'rm -rf "$TEST_DATA_DIR"' EXIT
  export DATA_DIR="$TEST_DATA_DIR"
  export APP_ORIGIN="http://localhost:3000"
  export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
  export CREDENTIAL_MASTER_KEY="$(openssl rand -base64 32)"
  export PORT=3000
  pnpm build
  pnpm start
)
```

Open `http://localhost:3000`. Use `Ctrl-C` to stop the server. The subshell removes the temporary data directory on exit.

1. Create or sign in to an account. In Settings, set the display name to `Sam` and the time zone to `America/New_York`.
2. Ask the assistant for the current local date and time. Expected: the answer uses `America/New_York`, not the server's UTC clock.
3. Send messages at different times, reload the conversation, and ask the assistant when an earlier message was sent. Expected: the answer reports the stored message time in `America/New_York`.
4. Change the time zone to `Asia/Tokyo` and ask again. Expected: the current time and message timestamps use `Asia/Tokyo`.
5. Create a second account with a different name and time zone, repeat one prompt, and confirm the first account's details do not appear.
6. Check the chat messages for subtle sent and replied timestamps. Expected: each user and assistant message has a visible formatted time in the account time zone, and the time remains after reload.
7. Ask `What is Refrisson?` Expected: a brief, natural answer that describes Refrisson as a private assistant app, mentions useful features such as chat, web search, saved memories, notes, and Incognito, and suggests how to get started. It must not mention prompts, instructions, or say it has no information about Refrisson.
8. Ask a general question such as `What should I make for dinner?` Expected: a warm, direct answer in clear sentences. The reply uses no em dashes, en dashes, or semicolons.
9. Stop the server with `Ctrl-C`. Use a temporary `DATA_DIR` if the test must not touch shared development data.

## Handoff

1. The agent runs the exit check in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, checks and results, open risks, and the manual test plan above.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
