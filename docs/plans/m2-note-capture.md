# M2 T2.7 - URL/text note capture and Save to notes from chat

## Goal

Let an account capture a web page or plain text into a useful private Markdown note on the Notes screen, and let the user review a chat reply as a draft note before saving. URL capture must use the SSRF-safe fetcher, extract the main article with structure, organize it into a concise note with the configured model, keep the final page URL, and fall back to structured extracted Markdown when curation is unavailable.

## Non-goals

- Note assistant tools (`note_search`, `note_read`, `note_write`) and note citations. T2.8 owns them.
- Automatic model writes to notes without user action. URL capture is explicitly submitted by the user; Save to notes requires review of the draft.
- PDF, image, or binary page capture.
- Export, import, or full account export.
- Schema changes. The `notes` table already has `source_url`.
- Background capture jobs or capture history.

## Research notes

- Obsidian Web Clipper extracts the main article by default, converts page content with templates, and uses its Interpreter feature to run natural-language LLM prompts such as summaries over page context. This matches a two-stage approach: structural extraction first, then optional model curation. Sources: https://obsidian.md/help/web-clipper/capture and https://obsidian.md/help/web-clipper/interpreter
- Rather than flattening HTML into one line, use Mozilla Readability for main-content extraction and Turndown for Markdown conversion. This keeps headings, bullets, links, code blocks, quotes, and paragraphs while dropping navigation and boilerplate.
- Obsidian-style conversion is deterministic by default; AI interpretation is an optional layer over extracted content, not the HTML-to-Markdown converter. Use `turndown-plugin-gfm` tables for deterministic GFM pipe tables, then let the model organize prose around protected table/code placeholders instead of rewriting those blocks.
- Readability can also return only site chrome on modern app-shell pages. Add deterministic fallbacks in order: best prose-density DOM candidate, then React flight `T<len>,<text>` rows from `__next_f.push` scripts. Normalize semantic `colspan`/`rowspan` tables to rectangular grids, strip empty icon anchors, raise the body cap to 1,000,000 characters, and skip model curation for over-long captures so long wiki pages are kept whole instead of summarized from a truncated prefix.
- Some app-shell pages ship only a truncated first segment in static HTML/flight (remaining sections load via client-side RSC segment requests). When extraction is weak or ends mid-fence, retry through Wayback Machine snapshots (latest, then ~2 years older) via the same safe-fetch path, keep the longest result, and rewrite archive link prefixes back to live URLs. Strip `noexcerpt` infobox-history JSON blobs and empty links left by dropped remote images.
- Tabbed docs hide inactive variants behind `hidden`/`aria-hidden`/Tailwind `hidden`; unhide them pre-Readability. Bare `<pre>` elements without `<code>` children need a custom fence rule. Readability mutates its input and can drop code containers entirely, so snapshot `<pre>` presence first and let a freshly re-parsed candidate compete on length. Probe Wayback at latest, −2y, −4y, and −6y.
- GitBook-style doc sites render tables as ARIA `role=table` div grids with zero `<table>` elements. Convert those grids to semantic tables (flattening block wrappers inside cells) before Readability so the GFM plugin sees real rows; strip nav/footer/button/breadcrumb/skip-link/search-chrome boilerplate in the same pass.
- Send extracted Markdown to the existing Pi provider session with no tools, no vault context, and a JSON-only prompt. Do not send raw HTML or page credentials. Treat page content as untrusted data.
- Model output is a convenience layer, not a correctness requirement. Invalid or unavailable model output falls back to the extracted Markdown and deterministic title. User-supplied titles always win.

## Acceptance criteria

- `POST /api/notes/ingest` accepts one capture request:
  - `{ kind: "url", url, title?, tags? }` fetches an HTTPS URL through `safeFetch`, extracts the main article as Markdown with Readability and Turndown, asks the configured model for a concise title and structured Markdown body, stores the final page URL in `source_url`, and writes one canonical note.
  - `{ kind: "text", text, title?, tags? }` writes one canonical note from submitted text.
- URL capture requires a trusted `Origin` and a session. Invalid, non-HTTPS, blocked, failed, empty, or unsupported page captures return a clear `400`, `422`, `502`, or `504` error with a code and write no note.
- Model curation is best effort. Missing credentials, provider errors, timeouts, aborts, and invalid JSON fall back to structured extracted Markdown and a deterministic title. A supplied title is never overwritten.
- A URL capture without a supplied title derives a short fallback title from the page title, or the first clause of the extracted text, then the hostname. A text capture derives a short title from a heading or the first clause of the first non-empty line, then `Captured note`.
- Note files store optional `source_url` in flat frontmatter. Existing files without `source_url` parse with `sourceUrl: null`. The derived `notes` row stores the same value.
- `POST /api/notes/draft` accepts `{ text }` from a non-incognito chat reply, returns `{ title, body, curated }`, and never writes a note. It uses the same model curation and fallback rules.
- The Notes screen has a Capture action for URL or text. Capture shows loading, error, and success states, then opens the saved note in the editor. URL-captured notes show a source link.
- Non-incognito assistant replies show a Save to notes action. It drafts an editable note with a concise title, tags, and curated body, then saves through the notes API and shows a link to `/notes`.
- Incognito conversations do not show Save to notes.
- WebKit smoke tests cover URL capture, text capture, and Save to notes from chat.

## Files and interfaces

Shared contracts in `packages/shared/src/index.ts`:

- `noteSourceUrlSchema` validates an HTTPS source URL capped at 2048 characters.
- `noteSchema` gets `sourceUrl` as a nullable field with default `null`.
- `noteIngestInputSchema` validates `{ kind: "url", url, title?, tags? }` or `{ kind: "text", text, title?, tags? }`.
- `noteDraftRequestSchema` validates `{ text }` for chat draft curation.
- `noteDraftResponseSchema` validates `{ title, body, curated }`.
- Newline normalization and whitespace-only text rejection apply to captured text. Title and tag validation reuse the note schemas.

Page extraction in `apps/api/src/page-extract.ts`:

- `extractReadableText` and `extractPageTitle` remain for web tool excerpts and title fallback.
- `extractPageContent(body, contentType, maxChars)` uses `linkedom` + `@mozilla/readability` for HTML/XHTML main content, converts the article to Markdown with `turndown`, removes remote images, normalizes list spacing, and caps the body at the note limit. Plain text and Markdown pass through normalized. It falls back to `extractReadableText` for empty or failed DOM extraction.

Model curation in `apps/api/src/note-curation.ts`:

- `NOTE_CAPTURE_CURATION_SYSTEM_PROMPT` asks for JSON `{ title, body }` with a short noun-phrase title and structured Markdown sections such as Summary, Key points, Details, Steps, and Caveats.
- `NOTE_DRAFT_SYSTEM_PROMPT` asks for a concise title and structured note body from a chat reply while preserving material details.
- `curateCapturedPage` and `draftChatNote` run on the configured Pi provider session with no tools, no vault memory, a 30-second timeout, and abort propagation.
- `protectMarkdown` replaces GFM tables and fenced code blocks with `[[REFRISSON_PROTECTED_BLOCK_N]]` placeholders before curation; `restoreProtectedMarkdown` restores them verbatim and rejects bodies with missing or duplicated placeholders.
- `noteTitleFromText` produces a short deterministic fallback title by taking a Markdown heading or first clause before sentence end or em dash, capped at 80 characters. Explicit user titles are preserved up to 200 characters.
- Model JSON parsing tolerates fenced output and surrounding text; title/body are sanitized and bounded.

Notes API in `apps/api/src/notes.ts`:

- `NoteRoutesOptions` includes `credentialConfig` and accepts an optional `fetchPage` function for tests. Production uses `safeFetch`.
- Canonical note files include `source_url: <URL or empty>` in flat frontmatter. `parseNoteFile` accepts files without the field.
- `syncNoteIndex` writes `sourceUrl` to the derived `notes.source_url` column.
- `POST /api/notes/ingest` requires a session and trusted `Origin`, validates the input, checks `safeFetch` errors, rejects empty URL extraction, curates URL captures, writes the note under the per-account lock, syncs the index, and returns the full note.
- `POST /api/notes/draft` requires a session and trusted `Origin`, validates `{ text }`, returns a draft, and writes no note.
- URL capture runs the network fetch and model curation before taking the per-account write lock.

Web:

- `apps/web/src/lib/chat.ts` adds the fallback title derivation shared in behavior with the server.
- `apps/web/src/lib/notesApi.ts` adds `ingestNote(input)` and `draftNote(text)` with shared schema parsing.
- `apps/web/src/pages/NotesPage.tsx` adds a Capture action and a capture pane with URL/Text modes, optional title, tags, curation hint, and capture action. A captured URL note shows a source link in the editor.
- `apps/web/src/components/AssistantTurn.tsx` adds the Save to notes action with a "Drafting note…" busy state, editable title/tags/body draft, fallback draft on network error, save state, and saved link.
- `apps/web/src/pages/ChatPage.tsx` supplies the draft and note creation callbacks for non-incognito replies.
- `apps/web/src/styles/app.css` adds capture and chat note draft styles using current tokens.
- `apps/web/e2e/mockApi.ts` adds ingest and draft handling, note `sourceUrl`, and structured mock capture content.
- `apps/web/e2e/smoke.spec.ts` covers URL capture, text capture, Save to notes, and incognito action hiding.

## Data and security notes

- URL ingest accepts HTTPS only. `safeFetch` handles URL credentials, DNS checks, private and link-local address blocking, DNS pinning, redirect checks, content-type checks, header and body size limits, and timeout.
- The route rejects empty extracted text and writes no note on capture failure. Errors do not include credentials or raw page content.
- Readability parses HTML as a static DOM; scripts are not executed. Remote images are removed from extracted Markdown, so opening a captured note does not fetch third-party page images. The Preview disclosure keeps raw HTML disabled and uses the safe Markdown URL transform.
- Captured page content and chat replies sent for curation are explicitly tagged as untrusted data in the model prompt. The curation session exposes no tools, loads no vault context, and receives only bounded extracted content plus the source URL/title metadata.
- Curation uses the account's configured provider credentials and default model. Provider failures do not leak secrets; fallback uses local extracted Markdown.
- Model output is parsed strictly as JSON with title/body validation. Invalid, empty, or oversized titles/bodies are sanitized or rejected in favor of fallback.
- All note reads, writes, and index syncs filter by the signed-in account. Ingest writes only that account's vault. Draft generation writes nothing.
- Save to notes requires an explicit user action and review of an editable draft. Incognito conversations hide the action. No assistant tool or automatic model write reaches notes in this slice.
- Errors are sanitized. Capture failures use the `SafeFetchError` code and do not expose page bytes.

## Test cases

- Shared contracts validate HTTPS source URLs, reject HTTP or invalid source URLs, default missing `sourceUrl` to `null`, normalize captured text newlines, reject whitespace-only text, reject non-HTTPS capture URLs, validate draft input/output, and validate title and tag reuse.
- Page title extraction covers HTML `<title>` with entities, `<h1>` fallback, XHTML, empty or plain text, and whitespace normalization.
- Page content extraction covers main-article Markdown with headings, links, lists, code blocks, quotes, stripping navigation/footer/scripts/images, plain text/Markdown pass-through, and length capping.
- Note file serialization round-trips `sourceUrl`, and old files without `source_url` parse with `sourceUrl: null`.
- URL capture calls the injected fetcher with the submitted URL, extracts structured Markdown, uses the final URL as `sourceUrl`, derives the fallback title, normalizes tags, writes canonical frontmatter, and syncs the `notes` row.
- Model curation sends page title, URL, and extracted Markdown to the configured mock provider, writes the returned title/body, respects explicit titles and tags, and falls back to extracted Markdown when the model returns invalid JSON.
- Chat draft generation calls the model with the reply, returns curated title/body without writing notes, enforces session/origin/validation, and falls back to a concise derived title and original body when no credential is available.
- Protected-block tests prove benchmark tables and long commands are not sent to the model, are restored after curation, and fall back to extracted Markdown when a placeholder is dropped.
- Text capture writes submitted text with LF newlines, derives the first clause title, honors explicit title and tags, and stores `sourceUrl: null`.
- URL capture maps blocked, invalid, unsupported, empty, and failed captures to the expected status and code and writes no note.
- Ingest and draft require a session and trusted `Origin`. Malformed JSON, invalid kind, HTTP URLs, and invalid text return `400`. Cross-account lists stay isolated.
- WebKit smoke test covers capturing a structured URL note with a source link, capturing a text note with a derived title, and saving an edited chat reply to notes.
- WebKit smoke test confirms incognito conversations do not show Save to notes.

## Exit check

```bash
pnpm check
pnpm eval
pnpm e2e
```

## Manual test plan

1. Start the shared development profile:

   ```bash
   cd /home/talon/Code/active/refrisson-note-capture
   unset APP_ORIGIN AUTH_TRUSTED_ORIGINS DATA_DIR PORT NODE_ENV
   pnpm dev
   ```

   Expected: the API listens on `http://localhost:3000`, Vite listens on `http://localhost:5173`, and both use `../refrisson/.env.dev` with data in `../refrisson/data/dev`.

2. Open `http://localhost:5173`, sign in, and open `/notes`. Select `Capture`.

   Expected: the capture pane opens with URL and Text modes, fields for the page URL or text, optional title, and tags. The URL hint says the article is extracted as Markdown and organized with the configured model.

3. Keep `URL` selected. Enter a real article URL and a tag such as `reference`. Select `Capture note`.

   Expected: the button shows `Capturing…` while the page is read and curated. The editor opens a note with a short title (not a full sentence), an overview paragraph, `## Key points` bullets, and additional structured sections where useful. The source hostname link is shown. Captured text is not a wall of raw page text.

4. Select `Close editor`, then `Capture` and `Text`. Paste:

   ```text
   Bins schedule

   Bins go out on Tuesday.
   ```

   Leave Title empty, add tag `home`, and select `Capture note`.

   Expected: the saved note title is `Bins schedule`, the body keeps the Markdown text, and the card appears in the list.

5. Open a chat and send `What paint for the fence?`. On the reply, select `Save to notes`.

   Expected: the action shows `Drafting note…` briefly, then an editable note draft opens with a concise title such as `Fence paint recommendation` (not the full reply sentence), the reply organized as Markdown, and empty tags. Change the title to `Fence paint`, add tag `garden`, and select `Save note`.

   Expected: `Saved to notes.` appears with an `Open notes` link. The link opens `/notes`, and the note is listed.

6. Start an incognito chat and send a message.

   Expected: the reply has no `Save to notes` action.

7. Stop `pnpm dev`. Delete test notes from `/notes` if needed.

Automated coverage: API tests cover structured Markdown extraction, model curation, prompt context, invalid-model fallback, missing-credential fallback, SSRF-safe fetch error mapping, source URL persistence, origin/session checks, and cross-account isolation. WebKit smoke tests cover both capture modes, source links, chat draft/save, and incognito hiding.
Table and preview coverage: extraction tests assert GFM pipe-table rows instead of stacked cells; WebKit smoke renders the captured table and long command in the preview and asserts the pane does not overflow horizontally.

## Post-merge

1. Rebase the slice branch on `main` and run the exit check in the worktree.
2. Merge in the primary checkout and run `pnpm verify` plus `pnpm eval`.
3. Remove the worktree and branch after `main` passes.
