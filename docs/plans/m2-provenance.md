# M2 T2.4 - Answer provenance, memory tools, and feedback actions

## Goal

Make chat answers show which saved memories and note sources support them, and let the user mark an answer helpful or not helpful. Add allowlisted `memory_search` and `memory_get` tools for non-search turns, emit numbered memory citations that persist with the answer, complete the provenance panel for memory and note source kinds, and store answer feedback on the owned message row.

## Non-goals

- Note retrieval tools or live note citations. T2.6 and T2.8 own notes APIs, note tools, and note citations. T2.4 keeps the panel's note source kind tested with a fixture.
- Mixing private vault memory with untrusted web content. Search-enabled turns still exclude vault context and expose only `web_search` and `web_fetch`.
- Automatic memory proposals and tool-driven memory writes. T2.13 and T2.14 own them.
- Incognito behavior changes. T2.5 owns them.
- Export, import, or a live model eval run.

## Acceptance criteria

- Non-search conversation turns expose only the allowlisted `memory_search` and `memory_get` tools. Search-enabled turns expose only `web_search` and `web_fetch` and keep all vault context disabled.
- `memory_search` reads active entries from the signed-in account's `MEMORY.md`, matches query tokens, returns numbered private memory results, and emits one memory citation per result. `memory_get` returns one active memory by ID and reuses or emits its citation. Deleted, superseded, forgotten, and other-account memories are never returned.
- Memory citations use `kind: "memory"`, stable IDs, and one-based indices. No citation is emitted for empty results or errors. Citation limits and abort signals return tool errors.
- Memory citations persist in `message_sources`, replay on idempotent retries, are replaced by retry and edit, and never appear for search-enabled turns when memory tools are not exposed.
- The provenance panel renders memory and note source kinds with distinct labels, ribbons, source rows, and expanded details. Web sources keep their HTTPS-only external link.
- Assistant answers show `Helpful` and `Not helpful` actions. Pressing the active action clears feedback; pressing the other switches it. Feedback persists across reloads.
- `PUT /api/conversations/:id/messages/:messageId/feedback` requires a session and trusted `Origin`, accepts `{ "feedback": "helpful" | "not_helpful" | null }`, updates only an assistant message owned by the signed-in account, and returns `{ messageId, feedback }`.
- Feedback rejects user messages with `400`, missing messages with `404`, cross-account IDs with `403`, invalid values with `400`, and untrusted origins with `403`. Retry resets feedback to `null`; edit creates a new assistant message with `null` feedback.

## Files and interfaces

- `packages/shared/src/index.ts` — `messageFeedbackSchema`, input and response schemas, `feedback` on conversation messages.
- `packages/shared/src/index.test.ts` — feedback contract and conversation message default tests.
- `apps/api/src/db/schema.ts` and `apps/api/migrations/0003_message_feedback.sql` — nullable `messages.feedback` column.
- `apps/api/src/memory-tools.ts` — `createMemoryTools(options)` with `memory_search` and `memory_get`, active-only vault reads, numbered citation emission, query limits, call limits, and abort handling.
- `apps/api/src/memory-tools.test.ts` — search/get behavior, active-only isolation, citations, errors, limits, and abort.
- `apps/api/src/provider-call.ts` — assistant prompt instructions for citing memory tools.
- `apps/api/src/conversations.ts` — create memory tools on non-search turns, emit and persist their citations, reset feedback on retry, and add the feedback route.
- `apps/api/src/conversations.test.ts` — memory tool citation persistence/replay, search-off tool isolation, feedback persistence, and feedback authorization/validation.
- `apps/web/src/lib/chat.ts` — `feedback` on UI messages.
- `apps/web/src/lib/conversationApi.ts` — `setMessageFeedback`.
- `apps/web/src/pages/ChatPage.tsx` — feedback handler and prop wiring.
- `apps/web/src/components/AssistantTurn.tsx` — memory tool labels, note/memory provenance panel behavior, and feedback actions.
- `apps/web/src/components/Icons.tsx` — helpful and not-helpful icons.
- `apps/web/src/styles/app.css` — active feedback action styling.
- `apps/web/e2e/mockApi.ts` and `apps/web/e2e/smoke.spec.ts` — memory citations on non-search sends, note source fixtures, feedback route, and WebKit assertions.
- `docs/architecture.md`, `docs/security.md`, `docs/testing.md`, `docs/plan.md`, `ROADMAP.md`, `README.md`, and `AGENTS.md` — current contracts and status.

## Data and security notes

- `messages.feedback` is nullable text on the owned message row. All reads and writes filter by `user_id`; message deletion or conversation cascade removes it. Feedback is not written to audit metadata.
- Memory tools read only the signed-in account vault through `readMemories(options.vaultRoot, options.userId)`. They filter to `status === "active"` so superseded and forgotten entries never appear. Tool errors return generic messages without vault paths.
- `memory_search` caps the query length, result count, and calls per turn. `memory_get` accepts only an active account memory ID and caps calls per turn. Aborted calls return a tool error without emitting citations.
- Memory citations are account-owned source rows on the assistant message. They never include another account's data.
- Search-enabled turns keep vault context and memory tools disabled. Non-search turns expose only memory tools and no web tools.
- Feedback route conversations and messages are account-scoped; cross-account IDs return `403`. Mutating requests require a trusted `Origin`.

## Test cases

- Shared contracts validate `feedback` values, message default `null`, input `{ feedback }` including `null`, and feedback responses.
- `memory_search` returns active account memories only, scores query tokens, respects the result cap, emits stable numbered citations, reuses citations on repeated calls, returns no citations for empty results, and rejects bad queries and call overflow.
- `memory_get` returns one active memory, rejects missing/superseded/other-account IDs, reuses its search citation, emits a citation when called directly, and respects call limits and abort.
- A non-search conversation turn sends only `memory_search` and `memory_get` to the fake provider, streams tool events and memory citations, persists them to `message_sources`, replays citations on idempotency, and replaces them on retry/edit.
- A search-enabled turn still sends only web tools, no vault context, and no memory citations.
- Feedback persists on the assistant message, switches between helpful and not helpful, clears with `null`, and survives reload.
- Feedback rejects user messages, invalid values, missing messages, other accounts, missing sessions, and untrusted origins. Retry resets feedback.
- Shared mock API and WebKit smoke test show memory and note source rows with ribbons and one active trace, plus persistent helpful/not-helpful actions.
- Rendered desktop and phone checks show the provenance panel and feedback actions without overflow or overlapping ribbons.

## Exit check

```bash
pnpm build:shared
pnpm --filter @refrisson/shared test
pnpm --filter @refrisson/api exec vitest run src/memory-tools.test.ts src/conversations.test.ts src/memory.test.ts
pnpm check
pnpm eval
pnpm e2e
```

## Manual test plan

1. Start the shared development profile from the feature worktree:

   ```bash
   cd /home/talon/Code/active/refrisson-provenance
   unset APP_ORIGIN AUTH_TRUSTED_ORIGINS DATA_DIR PORT NODE_ENV
   pnpm dev
   ```

   Expected: the API listens on `http://localhost:3000`, Vite listens on `http://localhost:5173`, and the shared `.env.dev` and `data/dev` paths print.

2. Open `http://localhost:5173`, sign in, and save one memory from chat using `Remember this`, for example `The garden fence paint is sage green.`. Confirm the Memory screen shows the active entry.

3. Return to Chat with `Web search` off and ask `What colour did I choose for the garden fence?`. Wait for the reply and expand the collapsed `Memory tools` step.

   Expected: `memory_search` appears in the tool step, the reply cites `[1]`, and the source shelf shows a Memory source row with the saved statement and review metadata. Selecting the citation bead or source row keeps one active ribbon.

4. Reload the conversation page.

   Expected: the Memory source card and inline citation remain visible after reload.

5. Select `Helpful` on the assistant reply. Reload the page.

   Expected: `Helpful` stays pressed after reload. Select `Not helpful`. Reload again; `Not helpful` stays pressed and `Helpful` is not pressed. Select `Not helpful` again to clear feedback and reload; neither action is pressed.

6. Turn on `Web search` and send a question. Expand the `Web tools` step.

   Expected: only web tools run, vault memory context is not sent, and memory citations do not appear. Turn `Web search` off for the next turn.

7. In `/memory`, delete the fence-paint memory. Return to Chat with `Web search` off and ask the same question again.

   Expected: the deleted memory is not returned by `memory_search` or cited in the new answer.

8. Confirm automated coverage:

   ```bash
   cd /home/talon/Code/active/refrisson-provenance
   pnpm build:shared
   pnpm --filter @refrisson/shared test
   pnpm --filter @refrisson/api exec vitest run src/memory-tools.test.ts src/conversations.test.ts src/memory.test.ts
   pnpm check
   pnpm eval
   pnpm e2e
   ```

   Expected: all commands pass. Note source rendering and feedback persistence are covered by the mock WebKit smoke test until T2.8 adds live note citations.

Automated coverage: shared schema tests, memory tool unit tests, conversation citation persistence/replay and feedback API tests, mock API state for memory citations and feedback, and WebKit smoke coverage for memory/note provenance and feedback actions. Rendered desktop and phone checks cover the chat provenance panel and feedback actions.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify`.
3. Remove the worktree and branch after `main` passes.
