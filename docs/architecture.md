# Architecture

## Current state (M1 in progress)

The repository is a pnpm workspace:

```text
apps/web/          Vite React PWA with auth screens and live chat UI
apps/api/          Hono API and static file server
packages/shared/   Zod contracts, event types, and synthetic demo fixtures
```

The production container runs one Node 24 process. The Hono app serves `/api/*` and the built web files from `apps/web/dist`. Client routes fall back to `index.html`.

The API opens SQLite with WAL mode and applies Drizzle migrations from `apps/api/migrations` at startup. The default data root is `./data` locally and `/data` in the container. The database path is `<data>/refrisson.sqlite` and account vaults use `<data>/vaults/<userId>/`. M1 T1.1 adds the initial schema, vault directories, and atomic file writes. M1 T1.2 adds Better Auth tables, invite-only passkey onboarding, recovery codes, and database-backed sessions. M1 T1.4 adds encrypted provider credential storage and routes. M1 T1.5 adds the per-account provider call path and Pi session adapter. M1 T1.6 adds conversation and message routes with SSE streaming, stop, retry, and idempotency. M1 T1.7 adds auth screens, passkey onboarding, recovery-code sign-in, and the live chat UI. M1 T1.8 adds the canonical `MEMORY.md` table format, derived SQLite index, explicit memory save, recall context, and source message links. M1 T1.9 adds the configurable search provider client, shared search result contract, and SSRF-safe HTTPS fetcher. M1 T1.10 adds the Web search toggle, search turn integration, web citation streaming and persistence, source cards after reload, and search failure state. M1 T1.11 adds guarded first-account setup, invite management, and Settings provider credential, passkey, and session controls. M3 T3.4 adds per-account `user_settings`, `GET/PATCH /api/settings` for profile name, time zone, and notification preferences, Settings profile and notification panels, an install guide, and the `/settings/privacy` route.

The API has these routes:

- `GET /api/health` — health response.
- `GET /api/version` — app name and version.
- `POST /api/demo/chat` — synthetic SSE reply for UI tests. It calls no model, reads no vault, and writes no data. The route is registered only outside production or when `ENABLE_DEMO=true`.
- `/api/auth/*` — Better Auth handler for passkeys, recovery codes, sessions, revoke, and sign-out.
- `GET /api/setup/status` — report whether the instance needs first-account setup.
- `POST /api/setup/invite` — create a short-lived setup invite while no account exists.
- `GET /api/invites` — list invites created by the current account.
- `POST /api/invites` — create one single-use invite and return its URL once.
- `GET /api/providers/credentials` — list the current account credential metadata.
- `POST /api/providers/credentials` — add or replace one provider credential.
- `POST /api/providers/credentials/:id/test` — test a stored credential with its provider.
- `DELETE /api/providers/credentials/:id` — delete a stored credential.
- `GET/POST /api/conversations`, `GET/PATCH/DELETE /api/conversations/:id` — list, create, read, update, and delete conversations.
- `GET /api/conversations/:id/messages` — cursor paginated message list.
- `POST /api/conversations/:id/messages` — send a user message and stream the reply with SSE.
- `POST /api/conversations/:id/messages/:messageId/retry` — retry an assistant message and stream the new reply.
- `POST /api/conversations/:id/messages/:messageId/edit` — edit a user message, remove later messages, and stream a new reply.
- `POST /api/conversations/:id/stop` — stop the active reply for a conversation.
- `GET /api/memories` — list canonical memory entries for the current account, with optional text and status filters.
- `POST /api/memories` — save one confirmed memory entry with optional conversation and message source IDs.
- `PATCH /api/memories/:id` — edit an active memory entry.
- `DELETE /api/memories/:id` — mark a memory deleted (`superseded`) and record history and audit.
- `POST /api/memories/:id/forget` — permanently remove a memory from `MEMORY.md`, the index, and memory history, then write a `memory.forgotten` audit event.
- `POST /api/memories/:id/restore` — restore a deleted memory or an earlier history version.
- `GET /api/memories/:id/history` — return memory history, newest first.
- `GET /api/notes?q=&tag=&status=` — list note summaries for the current account, newest updated first, with optional text search, exact tag filter, and lifecycle status filter.
- `POST /api/notes` — create one private Markdown note with lifecycle fields and sync the derived index.
- `POST /api/notes/ingest` — capture a page from an HTTPS URL through `safeFetch`, extract structured Markdown, curate it with the configured model, or capture text into one quarantined inbox item.
- `POST /api/notes/draft` — turn a non-incognito chat reply into an editable `{ title, body, curated }` note draft without writing a note.
- `GET /api/notes/:id` — read one full note.
- `PATCH /api/notes/:id` — update supplied note title, body, tags, epistemic label, status, or review date and sync the derived index.
- `POST /api/notes/:id/review` — mark a note reviewed, set it active, and schedule the next review date.
- `DELETE /api/notes/:id` — delete one note file and its derived index row.
- `GET /api/note-reviews` — return stale, duplicate, and conflicting note review items with counts.
- `GET /api/note-contradictions` — list open note contradictions.
- `POST /api/note-contradictions/:id/resolve` — resolve one open contradiction, optionally archiving one of its notes through `{ archiveNoteId }`.
- `GET /api/note-inbox` — list quarantined raw captures for review.
- `GET /api/note-inbox/:id` — read one full inbox capture.
- `POST /api/note-inbox/:id/promote` — create a note from a reviewed inbox capture, optionally with edited fields.
- `DELETE /api/note-inbox/:id` — discard one inbox capture.
- `GET /api/usage` — return the signed-in account's current UTC month token usage summary, optional monthly cap, remaining tokens, and cap status.
- `GET /api/settings` — return the signed-in account's profile name, email, time zone, and notification preferences.
- `PATCH /api/settings` — update profile name, time zone, or notification preferences for the signed-in account.
- `GET /api/audit-events` — list recent audit events for the signed-in account, newest first, with a bounded limit.
- `POST /api/conversations/:id/messages/:messageId/memory-proposal` — generate one concise editable memory proposal from the conversation context through an assistant message.

The conversation API uses the Pi session adapter. Search-enabled turns expose native `web_search` and `web_fetch` tools, stream tool events, and persist web citations. Note assistant tools and note citations belong to T2.8. URL capture extracts the main article with Readability and Turndown, then asks the configured provider session (no tools, no vault context) to organize a concise JSON `{ title, body }`; missing or invalid model output falls back to structured extracted Markdown. `POST /api/notes/draft` uses the same curation session for Save to notes from chat. Curation failures fall back to extracted Markdown and a short deterministic title.
Deterministic extraction uses `turndown-plugin-gfm` tables so HTML tables become GFM pipe tables instead of stacked cell text. Before model curation, GFM tables and fenced code blocks are replaced with `[[REFRISSON_PROTECTED_BLOCK_N]]` placeholders; the curated body must keep each placeholder exactly once, and the server restores the original blocks verbatim. A missing or duplicated placeholder falls back to the extracted Markdown.
GitBook-style pages render tables as ARIA `role=table` div grids with no `<table>` elements. Extraction converts those grids to semantic tables before Readability: rows and `columnheader`/`rowheader`/`cell`/`gridcell` descendants are rebuilt as `thead`/`tbody` rows, block wrappers inside cells are flattened to inline flow, and the first row becomes the header row when no column headers exist. The same pass removes extraction boilerplate: `nav`/`footer`/`button`/`role=button` chrome, breadcrumb-labelled elements, skip links, empty fragment anchors, and stray `kbd` hints outside prose containers.
When Readability returns only weak chrome (under 2,000 text characters), extraction falls back deterministically: first to the highest prose-density content candidate in the cleaned DOM, then to React flight `T<len>,<text>` rows decoded from `__next_f.push` script payloads on pages whose tutorial body never reaches the static DOM. Semantic tables with `colspan`/`rowspan` are normalized to rectangular grids before Turndown so MediaWiki-style infoboxes convert instead of leaking raw HTML, and empty icon anchors are stripped. Note bodies cap at 1,000,000 characters; captures longer than the 24,000-character curation input skip model rewriting entirely and keep the full deterministic extraction.
If extraction is still weak (under 2,000 characters) or ends mid-fence (odd code-fence count), ingest falls back to Wayback Machine snapshots fetched through the same `safeFetch` path: latest snapshot first, then one from roughly two years earlier, keeping the longest extraction and rewriting `web.archive.org/web/<timestamp>/` link prefixes back to live URLs. Archives fail soft to the original extraction. The extractor also removes `noexcerpt` elements (Weird Gloop infobox history JSON blobs) and empty Markdown links left behind when remote images are dropped.
Tabbed documentation keeps inactive panel content behind `hidden` attributes, `aria-hidden`, or Tailwind `hidden` classes; extraction unhides those before Readability so every tab variant's code survives. Bare `<pre>` blocks without a `<code>` child (syntax-highlight spans directly under `pre`) are fenced by a custom Turndown rule. Because Mozilla Readability mutates its input document and can drop code-block containers wholesale, source `<pre>` presence is snapshotted before parsing; when Readability output loses them, the candidate fallback re-parses a fresh transformed document and competes on length. Wayback attempts probe the latest snapshot, then roughly 2, 4, and 6 years back, stopping at the first non-weak extraction.
Wayback availability probes return `application/json`, so `application/json` is in the safe-fetch content-type allowlist alongside HTML/text types; the archive loop stops early only on a strong extraction (at least 8,000 characters with balanced fences), otherwise it keeps the longest result across probes.

## Auth (M1 T1.2)

Better Auth 1.7.30 uses the Drizzle SQLite adapter and the passkey plugin. Configuration comes from `APP_ORIGIN`, `BETTER_AUTH_SECRET`, `PASSKEY_RP_ID`, `AUTH_TRUSTED_ORIGINS`, and `AUTH_TRUSTED_PROXY_HEADERS`. The passkey RP ID and origin are configuration values, not request headers.

Account creation is invite-only. `createInvite` stores a token hash and signs a short-lived invite JWT. Passkey registration uses the passkey plugin pre-auth flow: `resolveUser` validates the invite token, `afterVerification` creates the account, consumes the invite, and starts the first-account check under a process mutex, and the server forces `createSession: true` so registration creates a session. The first account deletes other unused invites. An invite link alone creates no account or session.

Recovery codes live in `recovery_codes` as keyed hashes. The custom `/api/auth/recovery-codes/generate` and `/api/auth/recovery-codes/verify` endpoints check the request origin, store only hashes, consume a code once, create a normal Better Auth session, and enforce per-account lockout after five failed attempts. Attempt checks and code consumption run in one SQLite transaction; the same error shape is returned for invalid, locked, or unknown accounts. Better Auth rate limits use the `rate_limit` table. Session creation writes an `auth.signin` audit event.

Session cookies are HttpOnly, Secure on HTTPS, SameSite=Lax, Path=/, and cookie cache is disabled. Better Auth owns `/api/auth/list-sessions`, `/api/auth/revoke-session`, `/api/auth/revoke-other-sessions`, `/api/auth/revoke-sessions`, and `/api/auth/sign-out`.

Create an invite from the command line:

```bash
pnpm --filter @refrisson/api invite:create -- --email person@example.test --name Person
```

The command prints a `/onboarding?invite=...` URL. The onboarding UI at `/onboarding` validates this token, registers a passkey, and shows recovery codes once.

For first-account setup, `GET /api/setup/status` reports whether `users` is empty. `POST /api/setup/invite` creates a short-lived invite with a signed `setup: true` claim while no account exists and is limited to 10 requests per minute. Registration rejects a setup invite once any user exists. Account creation is serialized; the first account deletes other unused invites so concurrent setup registrations cannot create extra accounts. The `/setup` page collects a name and email, then hands off to `/onboarding`. After setup, signed-in accounts create normal invites from Settings. Passkey registration for an existing session adds a passkey without an invite and does not create a new session. Invite list responses contain metadata only; the create response returns the token URL once.

## Web app (M1 T1.7)

The web app uses Better Auth's React client and passkey client plugin. `RequireAuth` checks `/api/auth/get-session` before it renders the app shell. Signed-out users go to `/sign-in`, which redirects to `/setup` while first-account setup is required. The setup page creates the setup invite and continues through `/onboarding`. The sign-in page supports passkey sign-in and recovery-code sign-in. The onboarding page accepts an invite token, registers a passkey, and shows ten recovery codes after registration. Settings shows profile name and time zone, passkeys, active sessions, notification preferences, provider credentials, usage, invites, a read-only audit log, appearance, an install guide, privacy details, and about information. Sign-out clears local storage and Cache Storage, then returns to `/sign-in`. `/settings/privacy` explains stored account data, provider and search calls, incognito behavior, and browser storage.

The visual system is Liquid Glasshouse (ADR 0006): CSS custom properties define the ambient light, glass rims, shadows, and signal colors; Tailwind CSS v4 utilities and verbatim vendored Liquid Glass UI components render the glass buttons, action buttons, button groups, tabs, inputs, cards, and switch. `LiquidControls` wraps those components with opaque CSS fallbacks for solid surfaces and reduced transparency. The top bar, side rail, and bottom dock are translucent Bottle Green glass; panels, cards, the composer, history sheet, and auth card use tinted frosted glass over the warm Stone ambient ground. Long prose and textareas sit on tinted panel backing rather than unbacked blur. The sign-in page uses a glass auth card with a GlassActionButton for the passkey commit; appearance, memory, note, and history filters use segmented GlassTabs; composer and chat toolbars use GlassButtonGroup; short auth, settings, and note inputs use tinted GlassInput. Solid mode swaps every library control to an opaque native/CSS fallback and removes blur and ambient light.

The chat page uses `/api/conversations` and stores persistent selected conversations in the `conversation` query parameter. Incognito conversations stay in component state and never enter the query string. It loads recent messages, supports older message pages, streams replies over SSE, and reloads server state after each turn. Markdown uses `react-markdown`, `remark-gfm`, and `rehype-highlight`. Raw HTML stays disabled. Links allow only HTTP, HTTPS, mailto, and internal citation targets. Code blocks include a copy button. Message actions cover copy, edit-and-resend, regenerate, `Helpful`, `Not helpful`, and `Remember this`. `Remember this` opens an editable proposal card, calls the memory-proposal API, and shows `Drafting a concise memory…` while the server generates one. `Forget` dismisses the proposal without saving it. The API seeds conversation history through the selected assistant message, uses `MEMORY_PROPOSAL_SYSTEM_PROMPT` with no tools and no vault memory, and returns trimmed plain text capped at 500 characters. An error leaves the card editable for manual entry. `Save memory` sends the confirmed text with the conversation and message IDs, and the card scrolls its Save and Forget actions into view. The assistant prompt also tells chat sessions not to mention memory tools or persistence limits in replies. The history dialog covers search, new chat, rename, pin, archive, restore, and delete. Live web tool calls appear as a collapsed `details` step during the turn. Chat also shows the conversation title and model chip in the top bar and scrolls to a linked source message from `?message=`. The composer has `Web search` and `Incognito` toggles with `aria-pressed`, and always shows one short status line explaining the current saved-context scope so toggles do not change composer height. Web search is off by default and applies to send, retry, edit, and retry of a failed send. The Incognito toggle creates an in-memory draft, shows an Incognito marker in the top bar, hides Remember this, and closes the conversation on toggle off, New chat, history selection, or page hide. Search failures appear in the chat error state with Try again and Dismiss. Web source cards render from streamed citations and remain after a conversation reload. The empty chat replaces static suggested prompts with a compact three-row guide to Web search, Incognito, and Notes and memory behavior; each row has a five-word-max single-line description and fixed height so switching incognito does not shift the layout. On phones, message actions are a single row of 44px icon buttons; Remember this and Save to notes sit behind a More actions disclosure. The provenance shelf starts collapsed with its source count and can be expanded with Show, while citation selection expands it.
The standalone header's Refresh control dispatches an in-place screen refresh: the chat reloads the active conversation and history without replacing the shell or showing the auth carafe, and other routes refetch their data in place. Composer tools start collapsed and remember explicit expansion; the mobile empty state centers between the chat toolbar and composer with the carafe free of CSS filters and scroll masks. Chat request errors render above the composer rather than inside the scrollable thread, so they stay visible without scrolling; missing or unreadable provider credentials use a red alert with `Configure provider` linking to `#provider-credentials` in Settings. Empty chats with no stored credential show a `Connect a model provider` notice in the same pinned slot above the composer with the same setup link.

During streaming the thread follows layout growth through a ResizeObserver on the thread content while the reader stays at the bottom. Scroll positions written by the follow logic are ignored as reader input, so late scroll events cannot disable following. Scrolling up pauses following and shows a Latest button; scrolling back to the bottom or pressing Latest resumes it. Opening a saved conversation starts at the latest message unless a message query parameter targets a specific message.

`POST /api/conversations/:id/messages/:messageId/memory-proposal` requires a session and trusted `Origin`, checks account ownership of the conversation and assistant message, rejects incognito conversations with `403`, and rejects user messages with `400`. It loads bounded history through the target assistant message, runs an isolated no-tool Pi session with `MEMORY_PROPOSAL_SYSTEM_PROMPT` and `includeVaultMemory: false`, normalizes the returned text to one trimmed plain-text statement capped at 500 characters, and returns `{ text }`. Provider failures return a sanitized `502` JSON error. It writes nothing to memory or `MEMORY.md`.

The Memory page loads `/api/memories` and `/api/memory-reviews` and supports search, an Active/Deleted/All glass segmented filter, inline edit, delete confirmation, permanent forget with confirmation, restore, a per-entry history disclosure, and a frosted-glass review panel with a weekly digest. The review panel shows stale, duplicate, and conflict items, and active cards show matching review badges. Stale items and stale cards provide a `Mark reviewed` action. Deleted entries show a `deleted` status and can be restored. Forget removes the card from every status list and shows `Memory forgotten.` Each entry shows its text, status, saved date, updated date when changed, review date, and a link to the source conversation message.

The Notes page loads `/api/notes`, `/api/note-reviews`, `/api/note-contradictions`, and `/api/note-inbox`. It supports search, tag filters and a segmented status filter, glass New note and Capture actions, a Capture action with URL and Text modes and optional title and tags, note selection, tinted glass title and comma-separated tags inputs, an optional Evidence selector (`verified`, `assumption`, `opinion`, or unspecified), a Status selector (`active`, `stale`, `archived`), an optional Review by date, a Markdown body editor, a Preview disclosure with safe Markdown rendering, Save note, and inline Delete note confirmation. Captures wait in the Capture inbox until the user promotes or discards them, and the review and contradiction panels support Mark reviewed, archive-one-note resolution, and Keep both actions. URL capture extracts and curates structured Markdown, and captured notes show a source link in the editor. A non-incognito chat reply shows Save to notes, which requests a concise curated draft from `/api/notes/draft`, opens an editable note draft, and links to `/notes` after saving. List cards show title, Markdown-free excerpt, tags, updated date, and an Evidence badge when set. On desktop the list and editor sit side by side. On phones the editor replaces the list while open and Preview sits above the in-flow Save and Delete actions, with no sticky floating action bar. Empty, filtered-empty, loading, error, and success states are covered.

Incognito conversations live only in a per-app in-memory map. Creation returns `incognito: true` with no database write. Sends, message pages, retries, edits, feedback, stop, and deletion use memory state, and the list route omits incognito entries. Another account receives `403`. Unused records expire after one hour without activity. The server excludes all vault context files, exposes no tools for non-search incognito turns, exposes only web tools when search is enabled, and rejects memory proposals with `403`. Legacy database rows with `incognito = true` return `403 INCOGNITO_UNAVAILABLE`. The browser does not put incognito IDs in the URL and requests deletion on page hide or chat teardown.

## Memory (M1 T1.8)

`MEMORY.md` is the canonical memory file in each account vault. It has flat frontmatter with `format: refrisson-memory-v1` and one Markdown table row per entry. Columns are `id`, `scope`, `text`, `source_conversation_id`, `source_message_id`, `created_at`, `updated_at`, `status`, `confidence`, `review_by`, `privacy`, and `epistemic`. The writer escapes backslash, pipe, and line breaks and replaces the file atomically.

The `memory_index` table is derived from the file. Create and rebuild operations parse `MEMORY.md`, upsert rows for the account, remove stale rows, and null source IDs when the source conversation or message no longer exists. Every index query filters by `user_id`.

`GET /api/memories` reads the canonical file and filters with case-insensitive text search when `q` is present and with optional `status` (`active` or `superseded`). `POST /api/memories` requires a session and trusted `Origin`, checks source ownership, writes one active entry with confidence `1`, and updates the index. A repeated save of the same text and source message returns the existing entry. Cross-account source IDs return `403`.

`GET /api/memory-reviews` requires a session and derives the review queue from the account's active memories. It returns `generatedAt`, the Monday UTC `weekOf` date, digest counts for stale, duplicate, conflict, and total items, and sorted review items. A stale item has an active entry with `reviewBy` at or before the current time. A duplicate item pairs active entries with the same normalized statement after case, punctuation, and leading-article normalization. A conflict item pairs active entries with the same leading subject tokens and different following tokens, including simple negation pairs. Detection never changes memory text or status and both sides of a conflict stay active. `POST /api/memories/:id/review` requires a session, trusted `Origin`, and memory ownership. It sets `reviewBy` 180 days after the current time, appends a `reviewed` history snapshot, syncs the index, writes a `memory.reviewed` audit event with empty metadata, and returns the updated entry. A deleted entry returns `409 MEMORY_NOT_ACTIVE`.

Memory change history is canonical in `memory/YYYY-MM-DD.md` files in the account vault. Each file has flat frontmatter `format: refrisson-memory-history-v1`, a `date` field, and a table with `event_id`, `action`, `at`, and the standard memory snapshot columns. Each event stores the entry state before an edit, delete, restore, or review. `PATCH /api/memories/:id` edits an active entry. `DELETE /api/memories/:id` sets `status` to `superseded`, keeps the provenance row in `MEMORY.md`, appends history, and writes a `memory.deleted` audit event. `POST /api/memories/:id/restore` activates a deleted entry or restores a version by history `eventId`. `POST /api/memories/:id/forget` removes the entry from `MEMORY.md`, deletes its `memory_index` row, scrubs its events from `memory/YYYY-MM-DD.md`, writes a `memory.forgotten` audit event with empty metadata, and is idempotent for the same account. `GET /api/memories/:id/history` returns events newest first. Every route filters by the signed-in account; cross-account IDs return `403`, and mutating routes require a trusted `Origin`.

`GET /api/audit-events` requires a session, filters by the signed-in account, orders events newest first, parses metadata as an object, defaults to 50 rows, caps at 100, and returns no memory text or secret values. Reading the log prunes the account's events to the newest 1,000 (`AUDIT_RETENTION_LIMIT`), so the table stays bounded; account exports therefore also carry at most 1,000 audit events. Settings shows the recent events in a read-only Audit log panel that is folded behind a chevron toggle by default.

The Pi resource loader parses `MEMORY.md` and sends only `active` entries to later sessions. Superseded entries stay in the file for history and restore but leave assistant context. Forgotten entries are removed from `MEMORY.md`, `memory_index`, and history. A disabled context flag excludes `AGENTS.md`, `USER.md`, and `MEMORY.md`; incognito conversations and search-enabled turns use that path. Non-search persistent conversation turns expose the allowlisted `memory_search`, `memory_get`, `note_search`, and `note_read` tools to Pi. Non-search incognito turns expose no tools. `memory_search` reads only active entries from the signed-in account's `MEMORY.md`, matches query tokens, caps results at 5, emits numbered `memory` citations, and reuses citation indices for the same memory. `memory_get` reads one active memory by ID and reuses or emits its citation. Limits are 4 searches and 6 reads per turn; aborted calls return tool errors and emit no citations. Memory citations persist in `message_sources`, replay on idempotency, and are replaced by retry and edit. `note_search` reads only the signed-in account's notes from the vault, matches query tokens against title (weighted highest), tags, and body, caps results at 5 with bounded excerpts, and emits numbered `note` citations (title, updated date and tags as meta, a bounded body snippet, and the source URL when the note has one). `note_read` reads one account note by ID with a 4,000-character body bound and reuses or emits its citation. Memory and note tools in one turn share a single citation index sequence, so bracket numbers never collide across kinds. Deleted notes leave search and read results immediately.
Before a non-search, non-incognito turn runs, the server deterministically matches the user prompt against active memories and saved notes. Tokenization drops function words and normalizes simple plurals. A memory needs two matched query tokens or one token that is rare across the account's active memories; a note needs a title or tag hit, two matched tokens, or one rare matched token. Weak overlapping matches are dropped, and at most 3 memories and 3 notes are injected as clearly labelled private reference data with shared citation indices emitted before the model runs. The model also receives a bounded saved-notes index (up to 20 unmatched notes with title, tags, Note ID, and epistemic label) so it knows notes exist and can call `note_read` or `note_search` for content not injected. Matched note bodies are capped at 2,000 characters in the prompt. The model can still call `memory_search`, `memory_get`, `memory_propose`, `note_search`, `note_read`, and `note_write` for deeper reads and proposals; no automatic model writes occur. Incognito and search-enabled turns receive no saved-context block, no notes index, and no memory or note tools. The system prompt tells the model to check saved context and the notes index first, cite only provided bracket numbers, and ignore irrelevant matches silently. `note_write` (at most one call per turn) stores a pending note proposal (`note_proposals`, `note.proposed` SSE event, text-free `note.proposed` audit event) and never writes a note by itself. `GET /api/note-proposals` lists pending proposals; accept creates the note from the confirmed, possibly edited title/body/tags; dismiss writes nothing. Cross-account accept or dismiss returns `403`, already-resolved returns `409`.

## Notes (M2 T2.6 and T2.7)

`notes/<id>.md` is the canonical note file in each account vault. It has flat frontmatter with `format: refrisson-note-v1`, `id`, `title`, `tags`, `source_url`, `epistemic`, `status`, `review_by`, `created_at`, and `updated_at`. Tags use a comma-separated list. The Markdown body follows the closing delimiter. `epistemic` is optional and accepts `verified`, `assumption`, `opinion`, or empty/absent for unspecified; malformed values fail with `NOTE_FILE_INVALID`. Titles collapse whitespace and cap at 200 characters. Bodies cap at 1,000,000 characters and store LF newlines. Tags trim, lowercase, collapse spaces, forbid commas, cap at 20 unique tags of 32 characters each, and deduplicate. The writer replaces the file atomically.

The SQLite `notes` table is derived from the note files. Create, update, delete, promote, and review operations sync the account rows and remove stale rows. `rebuildNoteIndex` recreates the index from canonical files and syncs contradiction rows. Every index query filters by `user_id`. `source_url` stores the final HTTPS page URL for URL-captured notes and stays `null` for editor and text notes. `status` is `active`, `stale`, or `archived` (legacy files parse as `active`), and `review_by` is an optional ISO review date.

`note_contradictions` stores account-owned open or resolved contradiction rows for conflicting non-archived note pairs. Sync creates rows for new conflicts, reopens a resolved row when either note changes, keeps an unchanged resolved row closed, and removes rows when the pair no longer conflicts. `GET /api/note-reviews` derives stale and duplicate items plus conflicts, excludes archived notes and resolved pairs, and never changes note text or status. `GET /api/note-contradictions` lists open rows only. `POST /api/note-contradictions/:id/resolve` closes one row and writes a `note.contradiction_resolved` audit event. With `{ archiveNoteId }` matching one side of the pair, it also writes that note as archived, syncs the index, and lets sync remove the conflict; without it, both notes stay active and the pair is marked resolved.

`note_inbox` stores quarantined raw captures from `/api/notes/ingest`. Inbox items are not note files, not indexed, and not used by note tools or saved-note context. `POST /api/note-inbox/:id/promote` writes the reviewed note as active, syncs the index and contradictions, removes the inbox row, and writes a `note.capture_promoted` audit event. `DELETE /api/note-inbox/:id` discards the row and writes a `note.capture_discarded` audit event. Note tools and automatic saved-note context read only `active` notes. Account export and import carry lifecycle fields and inbox items.

`GET /api/notes` reads canonical files, filters by optional case-insensitive text over title, body, and tags, by optional exact normalized tag, and by optional lifecycle status, then sorts by `updatedAt` desc and `id` desc. It returns summaries only. Each summary contains title, tags, timestamps, optional epistemic label, lifecycle status, review date, and a Markdown-free whitespace-collapsed excerpt capped at 160 characters. `POST /api/notes` requires a session and trusted `Origin` and returns the full note. `GET /api/notes/:id` returns the full body. `PATCH /api/notes/:id` updates any supplied fields (including setting or clearing `epistemic`), preserves omitted fields, keeps `updatedAt` unchanged for a no-op update, writes the canonical file, and syncs the index. `DELETE /api/notes/:id` removes the canonical file and index row and returns `{ ok: true }`.

`POST /api/notes/ingest` accepts `{ kind: "url", url, title?, tags? }` or `{ kind: "text", text, title?, tags? }`. It requires a session and trusted `Origin`. URL capture accepts HTTPS only, calls `safeFetch` before taking the per-account lock, extracts the main article as Markdown with `extractPageContent` (Readability + Turndown with candidate and flight-payload fallbacks, max 1,000,000 characters), rejects empty extraction with `422 NOTE_INGEST_EMPTY`, curates title/body through the configured provider session (skipped for captures over the curation input limit, which keep the full extraction), stores the final page URL in `source_url`, and maps fetch failures to `400`, `502`, or `504` codes. The curation session receives no tools or vault context, treats page content as untrusted data, and has a 30-second timeout. Missing credentials, provider errors, timeouts, or invalid JSON fall back to structured extracted Markdown and a short deterministic title. A supplied title always wins. Text capture uses the first heading or clause as title and preserves submitted text.

`POST /api/notes/draft` accepts `{ text }` from a non-incognito chat reply, requires a session and trusted `Origin`, and returns `{ title, body, curated }`. It uses the same curation session with no tools or vault context, never writes a note, and falls back to a concise first-clause title and the original reply body.

Note routes require a session. Mutating routes require a trusted `Origin`. Note IDs must match a strict safe-name pattern before path use. Cross-account note IDs return `403`, unknown or malformed IDs return `404`, invalid JSON, bodies, or queries return `400`, and a malformed canonical file returns `500 NOTE_FILE_INVALID` without returning file contents. Note content and captured page text are untrusted data. Readability parses HTML as static DOM and remote images are stripped from extracted Markdown. The Preview disclosure disables raw HTML and passes URLs through the safe Markdown transform. `Save to notes` requires an explicit user action and review of an editable draft. Incognito conversations hide the action. Notes expose the allowlisted `note_search`, `note_read`, and proposal-gated `note_write` tools on non-search, non-incognito turns and carry their optional epistemic label into citations and saved-context blocks. Notes are never written directly by the model; `note_write` stores pending proposals only.
The Markdown preview wraps tables in a horizontally scrollable `.table-scroll` container and renders long code lines in a scrollable `pre` with `overflow-wrap: normal`, so wide benchmarks and shell commands scroll inside the pane instead of overflowing it.

## Export and import (M2 T2.9)

`GET /api/memories/export?format=json|markdown` downloads every memory entry (active and superseded) as JSON (`refrisson-memory-export-v1`) or as the canonical `MEMORY.md` file. `POST /api/memories/import` accepts `{ format: "json", memories }` or `{ format: "markdown", content }` with a session and trusted `Origin`, creates fresh-ID entries preserving status, confidence, review date, epistemic kind, and creation time, and skips entries whose normalized text already exists, returning `{ imported, skipped }` counts. Imports run under the same per-user memory lock as memory writes and write a `memory.imported` audit event with counts only.

`GET /api/account/export` downloads one JSON archive (`refrisson-account-export-v1`) containing memories, full notes with lifecycle fields, quarantined inbox captures, non-incognito conversations with user/assistant messages and feedback, and the account's audit events. `POST /api/account/import` restores memories, notes (deduplicated by text and by title+body), inbox captures (deduplicated by title+body), and conversations with messages under fresh IDs, then writes an `account.imported` audit event. Audit events are export-only and are never restored. No export includes credentials, passkeys, sessions, recovery codes, or push subscriptions. The two import endpoints accept bodies up to 16MB (every other API route stays at 512KB), so an exported archive can always be re-imported. Settings exposes the three downloads and a memories file import in its Data panel.

## Search and web fetch (M1 T1.9, T1.10, and M2 T2.11)

`loadSearchConfig` reads `SEARCH_PROVIDER` and `SEARCH_BASE_URL`. `brave` is the default provider and uses `https://api.search.brave.com/res/v1`. `searxng` requires `SEARCH_BASE_URL`. Both base URLs must use HTTP or HTTPS and must not include credentials, a query, or a hash.

`createSearchClient` returns normalized `WebSearchResult` entries. The shared contract validates the title, URL, and snippet. Titles and snippets collapse whitespace and have length limits. Results keep only HTTP and HTTPS URLs, drop credential-bearing URLs, and cap the result count. Brave requires a credential and sends it in the `x-subscription-token` header. SearXNG sends an optional credential as a Bearer token. Requests reject redirects, enforce a timeout, limit response bytes, and map failures to typed `SearchError` codes without the credential. No results return an empty array.

`safeFetch` allows HTTPS only. It rejects URL credentials, `localhost` names, and invalid URLs. DNS checks every resolved address against loopback, private, carrier-grade NAT, link-local, metadata, multicast, documentation, and reserved IPv4 and IPv6 ranges. A blocked or mixed answer fails before any request. The fetcher pins the validated address in the request lookup and repeats URL and DNS checks on each redirect. Redirects are limited. Responses must be `text/html`, `text/plain`, `text/markdown`, or `application/xhtml+xml`. Header and streamed body sizes are limited, the whole fetch has a timeout, and the request sends a fixed user agent with no cookies or authorization headers.

`apps/api/src/web-tools.ts` exposes the `web_search` and `web_fetch` custom tools to a Pi session when the turn `search` flag is true. Search-disabled turns expose only account tools (`memory_search`, `memory_get`, `memory_propose`, `note_search`, `note_read`, `note_write`); search-enabled turns expose only web tools and never mix vault context with untrusted web content. `createWebTools` resolves the account credential for `SEARCH_PROVIDER` once per turn. Brave requires a stored account credential; missing or unreadable Brave credentials return `SEARCH_NOT_CONFIGURED` before any message or request row is stored. SearXNG can run without one. The credential stays in the tool closure and never enters prompts, tool output, events, or errors.

`memory_propose` (M2 T2.13/T2.14) lets the model propose one concise durable fact during a non-search, non-incognito turn (at most 2 calls per turn, text normalized to 1-500 chars). A valid call inserts a `pending` row in `memory_proposals` (conversation cascade, source message set-null), emits a `memory.proposed` SSE event with the shared proposal shape, and writes a `memory.proposed` audit event with no proposal text; it never writes `MEMORY.md` or `memory_index`. The chat UI turns the event into an editable "Save this as a memory?" card on the assistant turn (reason shown when present), restored after reload by attaching `GET /api/memory-proposals` pending rows to their source messages. `POST /api/memory-proposals/:id/accept` (session + trusted Origin, optional edited `text` to 500 chars) creates the memory from the confirmed text under the user lock, marks the proposal `accepted`, and audits `memory.proposal_accepted`; `POST .../dismiss` marks it `dismissed` and audits `memory.proposal_dismissed`. Resolving a non-pending proposal returns `409 MEMORY_PROPOSAL_RESOLVED`; cross-account IDs return `403`. No server-initiated extraction runs after turns: only model tool calls during a turn create proposals.

`web_search` accepts a query and an optional count capped at 5 results, returns numbered results marked as untrusted reference data, and assigns stable citation indices. Repeating a URL reuses its citation index. `web_fetch` accepts only an HTTPS URL returned by `web_search` in the same turn. It calls `safeFetch`, extracts readable text with `apps/api/src/page-extract.ts`, returns an untrusted excerpt capped at 2000 characters, and updates the matching citation `quote` with at most 400 characters. Tool failures become `isError` tool results; no citation is fabricated. Limits are 4 `web_search` calls and 6 `web_fetch` calls per turn. Abort signals pass to search and fetch.

Conversation send, retry, and edit bodies accept an optional `search` boolean that defaults to `false`. When enabled, the model can iterate through `web_search` and `web_fetch`, and the server emits `tool.start`, `tool.result`, and `citation` events. Citations persist in `message_sources` with the assistant message and account ID. Retry replaces old source rows. Edit removes later message sources. Message list responses include citations from `message_sources`, filtered by account ID. Idempotent replays emit stored citations without another search or provider call. The chat UI shows live tool steps in a collapsed disclosure. Tool steps are not restored after a page reload; source cards remain. The provenance shelf renders web, memory, and note source cards with distinct kind labels and ribbons; it shows only sources whose bracket numbers appear in the answer (the first three when none are cited), with the rest behind a Show-more toggle, and no source is expanded by default. On phones the shelf starts collapsed behind a source-count header, with compact rows when expanded. `PUT /api/conversations/:id/messages/:messageId/feedback` requires a session and trusted `Origin`, checks conversation and assistant message ownership, accepts `{ "feedback": "helpful" | "not_helpful" | null }`, updates `messages.feedback`, and returns `{ messageId, feedback }`. User messages return `400`, missing messages `404`, cross-account IDs `403`, and invalid values `400`. Retry resets feedback to `null`; edit creates a new assistant message with `null` feedback.

## Provider credentials (M1 T1.4)

Each account has one `provider_keys` record per provider. Configuration comes from `CREDENTIAL_MASTER_KEY`, `CREDENTIAL_KEY_VERSION`, `CREDENTIAL_PREVIOUS_MASTER_KEYS`, and `PROVIDER_BASE_URLS`. `CREDENTIAL_MASTER_KEY` is required and must be a base64-encoded 32-byte key. `CREDENTIAL_PREVIOUS_MASTER_KEYS` is an optional JSON object that maps earlier positive integer versions to base64 32-byte keys. It must not list the current `CREDENTIAL_KEY_VERSION`. `PROVIDER_BASE_URLS` is an optional JSON object that maps provider names to base URLs.

The server encrypts each credential with AES-256-GCM. The database stores ciphertext, nonce, algorithm, key version, last four characters, created time, and last-used time. The ciphertext field holds the base64 form of the 16-byte auth tag followed by the encrypted bytes. AES-GCM AAD binds each record to the account ID and provider name. Decryption selects the key for the stored key version from the current key or the previous key map. The server never returns the full credential or ciphertext to the browser.

`rotateProviderCredentials` in `apps/api/src/credentials.ts` re-encrypts every non-current record to the current key and version in one SQLite transaction. It preserves record metadata and last-used time, skips current-version records, writes one provider-only `credential.rotated` audit event per rotated record, and rolls back all changes when any record cannot be decrypted. The `pnpm --filter @refrisson/api credential:rotate` command runs it for an operator with database and environment access. No HTTP route exposes bulk rotation.

- `POST /api/providers/credentials` adds or replaces the account credential for one provider. The response is metadata only.
- `GET /api/providers/credentials` lists metadata for the current account.
- `POST /api/providers/credentials/:id/test` decrypts the credential and calls `<providerBaseUrl>/models` with a Bearer token. It uses a 10-second timeout and rejects redirects. A missing provider URL returns `503`. A `401` or `403` from the provider returns `400`. Other provider failures return `502` without the credential.
- `DELETE /api/providers/credentials/:id` removes the record.

Mutating routes require a valid session and a trusted `Origin` header. Cross-account ID requests return `403`. Credential add, replace, delete, and rotation write an audit event with the provider name only.

## Provider call path (M1 T1.5)

`createAssistantSession` in `apps/api/src/provider-call.ts` creates one isolated Pi session for an account. It resolves and decrypts the account credential for the selected provider before any network request. The default provider and model come from `DEFAULT_PROVIDER` and `DEFAULT_MODEL`. The adapter does not hardcode a provider.

`apps/api/src/provider-adapter.ts` is the provider boundary. A provider that exists in the Pi runtime keeps its native Pi implementation and model catalog; a `PROVIDER_BASE_URLS` entry for that provider overrides only its base URL. A custom provider name with a `PROVIDER_BASE_URLS` entry registers an OpenAI-compatible provider for `<baseUrl>/chat/completions` with one chat model for the selected model ID. A custom provider without a base URL fails with `INVALID_CONFIGURATION` before network access. The adapter registers no credential; the per-account key still enters only through `setRuntimeApiKey`.

`apps/api/src/usage.ts` records one `usage_events` row for each session run that contains an assistant message. Rows store the account ID, provider, model, input, output, cache read, cache write, total token counts, estimated cost, and UTC time. Rows store no prompt, reply, credential, or conversation text. `GET /api/usage` aggregates the caller's rows for the current UTC calendar month and filters by account ID. The summary includes overall totals plus a `providers` breakdown by provider, including configured providers with zero usage. `MONTHLY_USAGE_CAP_TOKENS` is optional and caps the account's total tokens across all providers. `PROVIDER_MONTHLY_USAGE_CAP_TOKENS` is an optional JSON object that caps each named provider's tokens independently. `createAssistantSession` checks both the global cap and the selected provider's cap before credential decryption or provider network access and throws `USAGE_CAP_REACHED` at or above either cap. Conversation sends return `400` with `USAGE_CAP_REACHED` and store no message. Usage records are operational data and stay out of account export and import.

Each session uses a separate `ModelRuntime`, an in-memory session manager, and a temporary runtime directory outside the vault. The runtime directory holds an empty `auth.json` file. The decrypted credential is set with `setRuntimeApiKey` and stays in process memory. Session disposal removes the runtime key and temporary directory. Pi settings disable automatic compaction, retry, and cache warming for this adapter; T1.6 owns retry behavior. `createAssistantSession` accepts prior `history` entries and appends them to `SessionManager.inMemory` before `createAgentSession`, so provider requests include the conversation transcript before the current prompt. It also accepts an internal `systemPrompt` override for the memory-proposal extraction session; normal chat sessions use `ASSISTANT_SYSTEM_PROMPT`.

The Pi resource loader loads only the account vault. It sets `noExtensions`, `noSkills`, `noPromptTemplates`, `noThemes`, and `noContextFiles`, passes `ASSISTANT_SYSTEM_PROMPT` as `systemPrompt`, then adds `AGENTS.md`, `USER.md`, `MEMORY.md`, and the vault `skills/` directory from that account vault. Parent directories outside the vault cannot supply context files. The assistant prompt identifies Refrisson as a private assistant, limits tool use to definitions supplied for the turn, forbids raw tool-call syntax and local commands, and marks web data as untrusted. Pi's coding-agent preamble and Pi documentation sections are not sent.

Tools use `noTools: "all"` with the V1 allowlist. A tool definition with a name outside the allowlist fails before session creation. Pi events map to shared stream events: `text_delta` to `message.delta`, tool start and end to `tool.start` and `tool.result`, assistant errors to sanitized `error`, and run completion to `done`. Error text removes the credential and Bearer values. `abort()` stops an active run without an error event.

## Conversation API (M1 T1.6)

Conversation and message routes live in `apps/api/src/conversations.ts`. They require a session cookie. Mutating routes also require a trusted `Origin` header. Every query filters by the account ID. A known resource ID owned by another account returns `403`.

Conversations store `title`, `incognito`, `pinned_at`, and `archived_at`. A new conversation's title is derived from the first user message (collapsed whitespace, 80 characters). After the first assistant reply completes, the server asks the account's configured model for a concise semantic title in a tool-free, no-vault-context session over the first exchange, normalizes it (quotes/markdown stripped, whitespace collapsed, 80-character cap, minimum 3 characters), and stores it only if the current title still equals the derived title — so manual renames are never overwritten, and any generation failure keeps the derived title. Incognito conversations skip title generation. Incognito conversations are not stored in this table; they use in-memory maps. The list route excludes incognito rows, returns active conversations by default, and returns archived conversations when `archived=true`. It supports `q` title search and keyset pagination ordered by `updated_at` desc and `id` desc. Message rows have a per-conversation `sequence` value. Message list pages read newest entries in descending sequence order, return them in ascending order, and support a numeric `cursor`.

Message sends, retries, and edits use `message_requests` for idempotency. The unique key is `(user_id, scope, idempotency_key)`. A request stores the request hash, user and assistant message IDs, status, error text, and response snapshot. The `Idempotency-Key` header is required on sends, retries, and edits. Incognito requests use an in-memory request map with the same conflict and replay rules and never write `message_requests`.

Stream responses set `X-User-Message-Id`, `X-Assistant-Message-Id`, and `X-Model`. Idempotent replays set `X-Model` from the stored assistant message.

- Message sends, retries, and edits load prior conversation history and pass it to the Pi session: a send includes all earlier turns, a retry includes turns before the retried user message, and an edit includes turns before the edited user message. History is scoped to the account and conversation, excludes streaming or empty messages, and keeps at most the newest 40 messages and 60,000 characters. A leading assistant message after trimming is removed so the transcript starts with a user turn.
- A new send stores the user message and an assistant placeholder in one transaction, sets the title from the first message when the title is null, and creates a `streaming` request row.
- A repeated key after completion returns `200` SSE replay with `X-Idempotent-Replay: true` and no provider call.
- A repeated key while streaming returns `409 IDEMPOTENCY_IN_PROGRESS`. A different request with the same key returns `409 IDEMPOTENCY_CONFLICT`.
- One active turn per account and conversation is tracked in a shared registry. Another send, retry, edit, or memory proposal returns `409 CONVERSATION_BUSY`.
- A retry resets the target assistant message and runs again from the preceding user message.
- An edit updates the target user message, deletes later messages, inserts a new assistant message, and runs from the edited content. It updates an automatic title when the edited message is the first message. Automatic title updates read the current title inside the write transaction so a concurrent rename is not lost.
- A final stream persists assistant content, status (`complete`, `stopped`, or `error`), model, and request snapshot.
- Startup finalizes orphan `streaming` messages and requests as errors so idempotency keys do not stay locked after a crash. Graceful shutdown aborts active turns, waits for persistence, then closes SQLite.
- `stop` aborts the active Pi session. A stopped turn stores partial content with status `stopped` and sends `done`.
- Provider or session creation failures return a `4xx` JSON error before any message is stored.
- Conversation deletion aborts an active reply and cascades messages and request rows.
- Incognito sends, retries, and edits use the same validation and stream flow but mutate in-memory messages and request snapshots only. Deleting an incognito conversation stops its active turn and removes its conversation, messages, and requests.

## Stack (from ADR 0001 and ADR 0006)

- **Web:** Vite, React, TypeScript, React Router, CSS custom properties, Tailwind CSS v4 (Preflight and utilities), vendored Liquid Glass UI components with pinned UI SDK 0.1.0-beta.13, self-hosted Work Sans and JetBrains Mono, Better Auth React and passkey clients, `react-markdown`, `remark-gfm`, and `rehype-highlight`.
- **API:** Node 24, Hono, Drizzle ORM, SQLite WAL on local disk, Better Auth 1.7.30 with the passkey plugin, and `@earendil-works/pi-coding-agent` 1.10.0 (ADR 0004).
- **Contracts:** Zod schemas and shared TypeScript types in `packages/shared`.
- **Tests:** Vitest and Playwright WebKit.
- **Container:** multi-stage Docker build with Node 24. The app serves on port 3000 on loopback by default.

## Request and stream flow

1. The PWA sends REST requests to `/api/*`.
2. Private responses set `Cache-Control: no-store`.
3. The message stream uses SSE. Event types are `message.delta`, `tool.start`, `tool.result`, `citation`, `memory.proposed`, `done`, and `error`.
4. The client validates each event with the shared Zod schema.
5. The optional demo route emits `message.delta`, `citation`, `memory.proposed`, and `done` only. It is for tests and local UI review; the live chat UI uses the conversation routes.

## Target data model (M1)

SQLite tables:

- `users`, `user_settings`, `invites`
- `sessions`, `auth_accounts`, `verifications`, `passkeys`
- `recovery_codes`, `recovery_attempts`, `rate_limit`
- `conversations`, `messages`, `message_requests`, `message_sources`
- `notes`, `note_inbox`, `note_contradictions`, `memory_index`, `memory_reviews`
- `provider_keys`, `push_subscriptions`, `jobs`, `audit_events`, `evals`

Keep nullable `space_id` and `user_id` columns where a future shared space needs them. V1 has no shared space tables.

Canonical vault files live under `data/vaults/<userId>/`:

```text
AGENTS.md
USER.md
MEMORY.md
memory/YYYY-MM-DD.md
notes/
projects/          (optional, M1+)
skills/
```

Markdown is canonical. SQLite is a rebuildable index. Write vault files atomically.

Each memory entry has an `id`, scope, text, source conversation or message, created time, updated time, status, confidence, `review_by`, privacy label, and optional epistemic label. Frontmatter stays flat. The canonical `MEMORY.md` file uses flat table columns and atomic writes. SQLite `memory_index` is derived and rebuildable.

Each note lives in `notes/<id>.md` with flat frontmatter and a Markdown body. The SQLite `notes` table is derived and rebuildable from those files. Every account query filters by `user_id`.

Provider credentials use one record per account and provider: `user_id`, `provider`, ciphertext, nonce, algorithm and version, last four characters, created time, and last-used time. The server encrypts credentials with AES-256-GCM.

## API rules

- Validate every boundary with Zod.
- Filter every account-owned query by `user_id` on the server.
- Return `403` for cross-account resource access.
- Use cursor pagination and idempotency keys on sends and retries.
- Write audit events for sign-in, credential changes, memory deletes, exports, and account deletion.
- Allow only these assistant tools in V1: `note_search`, `note_read`, `note_write`, `memory_search`, `memory_get`, `memory_propose`, `web_search`, and `web_fetch`.

## Web and PWA

- `vite-plugin-pwa` generates the manifest and Workbox service worker.
- The service worker precaches the app shell only. It does not cache `/api/*` responses or auth data.
- The API sends a strict Content Security Policy and security headers.
- The install hint appears only in an iOS browser tab outside standalone mode.
- Routes: `/` Chat, `/memory` Memory, `/notes` Notes, `/settings` Settings, `/settings/privacy` Privacy.
- The live UI uses the conversation, memory, notes, auth, and settings APIs. Synthetic demo fixtures are used only in tests.

## Deployment

One container serves the PWA and API. Docker Compose binds port `3000` to `127.0.0.1` by default. Put an HTTPS reverse proxy or private TLS terminator in front. Keep the deployment hostname stable because it becomes the passkey RP ID.

SQLite must live on local disk, not a network file system. See [`deployment.md`](deployment.md).

## Related decisions

- [`0001-workspace-and-tooling.md`](decisions/0001-workspace-and-tooling.md)
- [`0002-sqlite-driver-drizzle-fts5-wal.md`](decisions/0002-sqlite-driver-drizzle-fts5-wal.md)
- [`0003-auth-library-passkey-session-model.md`](decisions/0003-auth-library-passkey-session-model.md)
- [`0004-pi-sdk-credentials-streaming.md`](decisions/0004-pi-sdk-credentials-streaming.md)
- [`0005-first-account-setup-and-settings.md`](decisions/0005-first-account-setup-and-settings.md)
