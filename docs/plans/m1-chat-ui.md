# M1 T1.7 — Auth screens and live chat UI

## Goal

Replace the synthetic chat preview with the live conversation API. Add the minimum
account UI needed to sign in with a passkey or recovery code, complete an invite,
and sign out. Keep the chat screen usable on mobile and desktop.

## Scope

- Auth screens for invite onboarding, passkey sign-in, recovery-code sign-in, and
  sign-out. Add a session gate around the signed-in app.
- Live chat screen against `/api/conversations`.
- Streaming Markdown with safe rendering, code highlighting, and code copy.
- Message actions: copy, edit-and-resend, retry, and regenerate.
- Conversation history: list, search, new chat, rename, pin, archive, restore,
  and delete. Show the active conversation title and model chip.
- Add an edit-and-resend API route for the chat edit action.
- Add an `X-Model` response header to stream responses for the model chip.
- Remove the synthetic chat client from the running UI. Keep the demo API route
  for existing tests until the demo/seed mode slice.

## Out of scope

- Incognito behavior. T2.5 owns incognito reads and writes. Hide the preview
  toggle until then so the UI cannot claim a privacy behavior it does not have.
- Search toggle and citations. T1.10 owns web search UI.
- Memory proposals and note capture. T1.8 and M2 own these behaviors.
- Credential settings UI. T1.11 owns it now; pulled forward from T3.4.
- Session list and revoke UI.

## Interfaces

### Shared contracts

Add `messageEditInputSchema` with `{ content }`, using the same rules as
`messageSendInputSchema`.

### Conversation API

Add `POST /api/conversations/:id/messages/:messageId/edit`.

- Requires a session cookie, a trusted `Origin`, and an `Idempotency-Key`.
- Body: `{ content }`.
- Target must be a user message in a conversation owned by the account.
- A new request creates an assistant message and stream of events.
- The transaction updates the target user message, deletes later messages in the
  conversation, and inserts the new assistant placeholder.
- The transaction updates the title when the edited message is the first message
  and the title is missing or equals the old derived title.
- The request record uses scope `edit`, stores the target user message ID and the
  new assistant message ID, and supports replay and conflict checks.
- A busy conversation returns `409 CONVERSATION_BUSY`.
- A missing credential returns `400 CREDENTIAL_REQUIRED` without a change.
- Delete the synthetic chat client from the web app when the live client lands.

Add `X-Model` to all stream responses, including idempotent replays.

### Web

- `apps/web/src/lib/authClient.ts` creates the Better Auth browser client with
  the passkey plugin.
- `apps/web/src/lib/AuthContext.tsx` loads `/api/auth/get-session` and exposes
  `user`, `loading`, and `refresh`.
- `apps/web/src/lib/conversationApi.ts` wraps conversation REST and SSE calls.
  It parses shared schemas, sends cookies, sets idempotency keys, and returns
  streamed events.
- `apps/web/src/pages/SignInPage.tsx` supports passkey sign-in and recovery-code
  sign-in.
- `apps/web/src/pages/OnboardingPage.tsx` registers a passkey for an invite,
  creates recovery codes, and shows them once.
- `apps/web/src/pages/ChatPage.tsx` owns conversation state, streaming, history,
  and message actions.
- `apps/web/src/components/ConversationHistory.tsx` renders the history panel.
- `apps/web/src/components/MarkdownAnswer.tsx` renders sanitized Markdown, inline
  citation controls, highlighted code, and a code copy button.
- `apps/web/src/components/AssistantTurn.tsx` renders a message, sources, and
  actions.
- `apps/web/src/components/AppShell.tsx` receives the active title and model
  from the chat page through the router outlet context.
- `apps/web/src/pages/SettingsPage.tsx` adds the signed-in account row and sign
  out action. Sign out clears browser caches before it returns to sign-in.

## Security and privacy

- Keep raw HTML disabled in Markdown. Allow only HTTP, HTTPS, mailto, and
  internal citation targets in links.
- Keep session cookies HttpOnly. Do not put tokens in `localStorage`.
- Keep the private API cache disabled in the service worker.
- Edit-and-resend checks account ownership before any mutation. Cross-account
  requests return `403`.
- Sign out calls `/api/auth/sign-out`, clears Cache Storage and local app
  storage, and sends the browser to `/sign-in`.
- Do not show the incognito toggle until T2.5 implements the full privacy rules.

## Test cases

- Shared contract accepts and trims edit content. Empty content fails.
- Edit route updates the user message, deletes later messages, inserts one new
  assistant message, streams the reply, and updates the title for the first
  message.
- Edit route replay returns the saved answer with no extra provider call.
- Edit route rejects an assistant target, a missing idempotency key, invalid JSON,
  no credential, and a busy conversation.
- Cross-account edit returns `403`; missing session returns `401`; untrusted
  origin returns `403`.
- Stream responses include `X-Model`.
- Web unit tests cover Markdown citation handling helpers and conversation API
  helpers.
- Playwright WebKit smoke tests cover signed-in chat with mocked session and API:
  history list, send stream with Markdown code and copy, edit, regenerate, search,
  rename, pin, archive, delete, and sign-in gate.
- Playwright offline shell test still loads the app shell.
- Render check at 390x844 and desktop width. Confirm no overflow, visible focus,
  and correct contrast in light and dark themes.

## Exit check

- `pnpm check` passes.
- Focused API conversation tests pass.
- `pnpm e2e` WebKit smoke tests pass.
- Rendered screenshots verify mobile and desktop chat screens.
- Docs, roadmap, plan, and architecture match the implemented behavior.
