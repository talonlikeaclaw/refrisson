# Follow-up - search-first prompting and proposal-gated note_write tool

Status: in progress on `fix/tool-only-context`, stacked on the uncommitted tool-only retrieval change in the same worktree.

## Goal

1. The model checks saved memory and notes before answering from general knowledge about the user's own facts, preferences, decisions, and projects.
2. The model can draft a note during a turn with a `note_write` tool. The draft is stored as a pending proposal, shown in chat as an editable confirm/dismiss card, and becomes a note only when the user accepts it. No automatic note writes.

## Non-goals

- No direct model writes to notes or memories. Confirmation stays mandatory.
- No automatic injection of matched memories or notes (removed in the preceding change in this worktree).
- No live-model evaluation in the default suite. Prompt behavior with a real model stays a manual recorded run.

## Behavior

- System prompt: search memory/notes first when a question may depend on saved context; if a search finds nothing relevant, answer normally without mentioning the search. `note_write` may be called at most once per turn for content the user asked to save or that clearly belongs in a note; a proposal is not a saved note until the user confirms it.
- `note_write` parameters: `title` (note title rules, max 200 chars), `body` (1-20000 chars), optional `tags` (note tag rules, max 5), optional `reason` (max 200 chars). Invalid input returns a tool error and stores nothing.
- A valid call inserts a `note_proposals` row (`pending`, conversation FK cascade, source message FK set null), writes a text-free `note.proposed` audit event, emits a `note.proposed` SSE event, and returns a tool result that forbids claiming the note is saved.
- The tool is offered only on non-search, non-incognito persistent turns, with the other memory/note tools.
- `GET /api/note-proposals` lists the caller's pending proposals. `POST /api/note-proposals/:id/accept` accepts optional edited title/body/tags, creates the note under the user lock, marks the proposal accepted, and audits `note.proposal_accepted`. `POST .../dismiss` marks it dismissed and audits `note.proposal_dismissed`. Cross-account `403`, missing `404`, already resolved `409 NOTE_PROPOSAL_RESOLVED`.
- Chat UI: `note.proposed` attaches an editable Save-note/Dismiss card (title, body, tags) to the assistant turn. Pending proposals restore after reload by source message, like memory proposals.

## Acceptance criteria

- Fake-provider turn calling `note_write` stores a pending proposal, emits `note.proposed`, audits without note text, and creates no note.
- Accept creates exactly one note from the confirmed (possibly edited) text; dismiss creates none; resolved proposals return `409` on re-resolve.
- Tool absent on incognito and search-enabled turns. Invalid title/body/tags and over-limit calls store nothing.
- Chat shows the editable card live and after reload; accept removes the card and the note exists in the Notes view.
- `pnpm check`, `pnpm eval`, and `pnpm e2e` pass.

## Files and interfaces

- `packages/shared/src/index.ts` — `noteProposalSchema`, stored/list/accept/dismiss schemas, `note.proposed` chat event.
- `apps/api/src/db/schema.ts` + migration 0005 — `note_proposals` table.
- `apps/api/src/note-tools.ts` — `note_write` tool, proposal store option, emitter/source setters, `NOTE_WRITE_MAX_CALLS = 1`.
- `apps/api/src/notes.ts` — proposal list/accept/dismiss routes; shared note creation under the user lock.
- `apps/api/src/conversations.ts` — proposal store wiring, `note.proposed` SSE queueing.
- `apps/api/src/provider-call.ts` — search-first rules and `note_write` guidance.
- `apps/web/src/lib/notesApi.ts`, `apps/web/src/lib/chat.ts`, `apps/web/src/pages/ChatPage.tsx`, `apps/web/src/components/AssistantTurn.tsx` — API client, UI message field, SSE attach/restore, confirm card.
- Tests: `note-tools.test.ts`, `conversations.test.ts`, `notes.test.ts`, shared contracts, WebKit smoke mock + scenario.
- Docs: architecture, security, testing, eval case and report, roadmap/plan status.

## Test cases

- Tool unit: valid call stores pending row, emits proposal, audit has no title/body; invalid and second call error.
- Conversation: fake model calls `note_write`; SSE has `note.proposed`; notes list stays empty until accept.
- Endpoints: accept/dismiss/isolation/409/401, edited accept text wins.
- Search and incognito turns offer no `note_write`.

## Check commands

```bash
pnpm check
pnpm eval
pnpm e2e
```

## Manual test plan

1. `cd ../refrisson-tool-only-context && pnpm dev`, open `http://localhost:5173`, sign in.
2. New chat. Ask: `What do I have saved about installing Node.js?` Expected: the model searches notes/memory first (collapsed tool step), then answers with citations or says nothing is saved when nothing matches.
3. Send: `Save a note that the staging deploy needs the cache cleared first.` Expected: an editable Save-note card appears; no note exists in the Notes view yet. Edit the body, save. Expected: card gone, note present in Notes with the edited body.
4. Repeat step 3 with a second request and dismiss the card. Expected: no new note.
5. Send the Leeds undecided message from the earlier test. Expected: clarifying question, no proposal card, no Sources section.
6. Cleanup: delete the test notes and conversation.
