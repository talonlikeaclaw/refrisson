# M2 chat retrieval and UX polish

Status: ready for review on `fix/chat-retrieval-ux` (worktree `../refrisson-chat-ux`). Nothing committed or merged.

## Goal

Fix streaming auto-scroll, make the assistant check saved notes before answering from general knowledge, and refine chat, tool, and notes UX to match the repository's Markdown-first assistant contract.

## Non-goals

- No new dependencies, shell or exec tools, or direct model writes to notes or memory.
- No live provider calls in the default test suite.
- No change to the search rule: search-enabled turns stay web-only and exclude private context.

## Changes

### Stream scroll

- Replace the `streamProgress` scroll effect with a `ResizeObserver` on the thread content. When the reader follows the latest message, every height change scrolls to the end, including tool steps, proposals, and Markdown layout.
- Treat a scroll position that matches the last programmatic scroll as auto-follow, not a reader scroll. Reader scrolls up turn following off and show `Latest`. Scrolling back to the bottom or pressing `Latest` turns following on.
- Scroll to the latest message when a saved conversation opens unless a `message` query target asks for a specific message.
- Keep the old scroll helper behavior in a small tested module.

### Saved-context retrieval

- Before a non-search, non-incognito turn, deterministically match the user prompt against active memories and saved notes.
- Gate matches on title or tag hits, at least two matched query tokens, or one distinctive token. Drop weak matches, keep at most three per kind, and share the turn citation sequence.
- Append a bounded saved-context block and a compact notes index (title, tags, id, up to 20 notes) to the turn prompt. Emit citations for matched items so the source shelf can show them.
- Keep `memory_search`, `memory_get`, `note_search`, `note_read`, `memory_propose`, and `note_write` available for deeper reads and proposals.
- Strengthen the system prompt to check the notes index and saved context before answering about the user's own notes or facts. Ignore irrelevant matches silently.

### Notes provenance

- Add nullable `epistemic` (`verified`, `assumption`, or `opinion`) to notes in shared schemas, vault frontmatter, the derived SQLite index, exports, and note tools.
- The Notes editor has an optional evidence selector. Note cards show a badge when the label is set. Existing note files without the field parse as `null`.

### Chat UX

- Tool labels cover all allowlisted tool names.
- While a tool runs, the streaming status shows the tool action and argument, and the collapsed tool summary shows a live working state.
- Add tool and progress styling in the existing Sunlit Carafe tokens.
- The composer always shows one short status line for saved-context, web-search, and incognito scope so toggles do not change composer height.
- The empty chat replaces suggested prompts with a compact three-row guide to Web search, Incognito, and Notes and memory behavior. Each description stays within five words and one line, with fixed row heights so switching incognito never shifts the layout.

### Mobile polish

- On phones the provenance shelf starts collapsed behind a source-count header and expands with Show; source rows use compact padding, clamped titles, and single-line metadata, while citation selection expands the shelf.
- On phones message actions become a single row of 44px icon buttons, with Remember this and Save to notes behind a More actions disclosure; desktop keeps the full inline labelled row. Copy swaps to a check icon when copied.
- Notes editor Preview now precedes the Save and Delete actions, and phones keep those actions in normal flow below the Preview instead of a sticky floating bar.

## Files

- `apps/web/src/lib/chatScroll.ts` and tests.
- `apps/web/src/pages/ChatPage.tsx`, `apps/web/src/components/AssistantTurn.tsx`, `apps/web/src/pages/NotesPage.tsx`, `apps/web/src/styles/app.css`.
- `apps/api/src/retrieval.ts`, `apps/api/src/memory-tools.ts`, `apps/api/src/note-tools.ts`, `apps/api/src/conversations.ts`, `apps/api/src/provider-call.ts`.
- `packages/shared/src/index.ts`, `packages/shared/src/index.test.ts`, `apps/api/src/db/schema.ts`, `apps/api/migrations/0006_jittery_shen.sql`, `apps/api/src/notes.ts`.
- `apps/web/e2e/mockApi.ts`, `apps/web/e2e/smoke.spec.ts`, docs, roadmap, evals.

## Security impact

- Auto-retrieved context and the notes index contain private account data and remain excluded from incognito and search-enabled turns.
- Retrieved content stays untrusted data in the prompt and never changes tool permissions.
- Note epistemic values use a strict enum; malformed files fail as `NOTE_FILE_INVALID`. No new secret or outbound flow is added.

## Checks

Run from the worktree root after the final edit:

- `pnpm check` — lint, typecheck, all package tests, and build passed.
- `pnpm eval` — 11 test files, 123 tests, 15 cases covered, 0 pending.
- `pnpm e2e` — 27 WebKit smoke tests passed.
- Rendered surface reviewed in Playwright WebKit dark mobile (empty-chat tool guide, collapsed/expanded sources, compact actions row and More actions disclosure, stable composer status) and mobile Notes editor bottom (Preview above in-flow Save/Delete actions). Desktop notes/chat surfaces covered by WebKit tests.

```bash
pnpm check
pnpm eval
pnpm e2e
```

## Manual test plan

1. Start the app: `cd ../refrisson-chat-ux && pnpm dev`.
2. Sign in and open Chat on a phone-sized window. Send a prompt that produces a long reply. Expected: the thread follows the streaming text and stays at the bottom. Scroll up during the reply; expected: following pauses, `Latest` appears, and the view does not jump. Press `Latest`; expected: it jumps to the bottom and follows again. Open a saved long conversation from History; expected: it starts at the latest message.
3. Save a note titled `Garden plan` with body `Plant tomatoes and basil in the raised bed in spring.` and a note titled `Bins` with body `Bins go out on Tuesday.`. With `Web search` off, ask `What should I plant in the spring?` Expected: the saved-context match is supplied automatically, the reply uses it, and the Sources shelf shows a `Note` card for Garden plan. If the model calls note tools, the tool steps show `Search notes` / `Read note`.
4. Ask a question unrelated to notes. Expected: no note citation is invented and no unrelated saved source appears.
5. Return to `/notes`, edit `Garden plan`, set Evidence to `Opinion`, save, and reload. Expected: the card shows `Opinion`, the editor keeps `Evidence` selected as `Opinion`, and `notes/<id>.md` frontmatter contains `epistemic: opinion`.
6. Turn `Web search` on. Expected: the composer status changes to `Web search pauses saved context.` without moving the composer height; a web question shows web tools and web sources only, with no note or memory citations. Turn `Incognito` on as well; expected: the composer status changes to `Incognito + web search: context off.` without a height jump, and the three-row tool guide keeps the same height while its copy switches to incognito behavior.
7. On a phone width, open a reply with three note sources. Expected: sources start as a single `Sources 3` row with Show; tap Show to see compact rows. Message actions are one row of icons; tap the More actions icon to reveal Remember this and Save to notes.
8. Open a note in the mobile Notes editor and scroll to the bottom. Expected: Preview sits above a regular in-flow Save note / Delete note row with no sticky floating panel over the page.
9. Return to a new chat. Expected: the empty state shows the Web search, Incognito, and Notes & memory guide instead of the three suggested prompts.
10. Clean up any test notes and conversations.
