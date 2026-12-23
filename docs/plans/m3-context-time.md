# M3 T3.8 - Account context and message timestamps

## Goal

Use the account's stored profile name and time zone to give the assistant a clear starting context: the current local date and time, the account time zone, and sent-at timestamps on conversation messages.

## Non-goals

- Message schema changes or rewriting stored message text.
- Client-side timestamp display changes.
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
- `pnpm check`, focused provider-call and conversation tests, and the assistant eval run pass. The eval run is required before and after this prompt change.

## Files and interfaces

- `apps/api/src/provider-call.ts` - context builder, assistant system prompt composition, and session history timestamp formatting.
- `apps/api/src/conversations.ts` - load the session account's profile and settings once per chat turn and pass the context and history timestamps to `createAssistantSession`.
- `apps/api/src/db/schema.ts` - read existing `users` and `user_settings` rows; no schema change expected.
- `apps/api/src/provider-call.test.ts`, `apps/api/src/conversations.test.ts` - account context, time zone conversion, DST, stored message timestamps, incognito behavior, prompt-injection safety, and cross-account isolation.
- `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `ROADMAP.md`, `docs/plan.md` - document the behavior and tests when the slice lands.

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
- `pnpm eval` records the before and after assistant behavior results.

## Exit check

```bash
pnpm check
pnpm --filter @refrisson/api test -- src/provider-call.test.ts src/conversations.test.ts
pnpm eval
```

## Manual test plan

1. Create an account in Settings with the display name `Sam` and time zone `America/New_York`.
2. Ask the assistant for the current local date and time. Expected: the answer uses `America/New_York`, not the server's UTC clock.
3. Send messages at different times, reload the conversation, and ask the assistant when an earlier message was sent. Expected: the answer reports the stored message time in `America/New_York`.
4. Change the time zone to `Asia/Tokyo` and ask again. Expected: the current time and message timestamps use `Asia/Tokyo`.
5. Create a second account with a different name and time zone, repeat one prompt, and confirm the first account's details do not appear.

## Handoff

1. The agent runs the exit check in the worktree and stops. The agent does not commit, merge, rebase, or push.
2. The agent reports changed paths, checks and results, open risks, and the manual test plan above.
3. The maintainer tests, commits, merges in the primary checkout, runs `pnpm verify`, pushes, and removes the worktree and branch.
