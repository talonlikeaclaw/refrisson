# M2 chat fixes - dev profile, memory proposal summary, and assistant prompt

## Goal

Remove repeated local setup work, make `Remember this` propose a concise memory instead of the full reply, and stop the coding-agent system prompt from making chat replies invent and print unavailable tool calls.

## Non-goals

- No account bypass, seeded production account, or dev auth backdoor.
- No new API routes, schema changes, or dependencies.
- No automatic memory writes. `Save memory` still requires confirmation.
- No raw tool syntax sanitizer unless the assistant prompt fails to prevent it.

## Changes

### Shared development profile

- Add `scripts/dev.mjs`. It resolves the main repository from `git --git-common-dir`, creates `<main repo>/.env.dev` and `<main repo>/data/dev` once, and reuses them from every worktree.
- `.env.dev` stores `DATA_DIR`, `APP_ORIGIN=http://localhost:5173`, `BETTER_AUTH_SECRET`, and `CREDENTIAL_MASTER_KEY`. The file is ignored by `.gitignore` and uses mode `0600`.
- Explicit environment values take priority over `.env.dev`.
- Root `pnpm dev` runs through the script. Root `pnpm dev:profile` creates or reports the profile and exits.
- The account, passkey, SQLite data, vault, and encrypted provider credential persist across worktrees because the data directory and master key do not change.

### Memory proposal summary (fallback superseded by m2-memory-proposal.md)

- Update `memoryProposalText` in `apps/web/src/lib/chat.ts`.
- Remove code blocks, Markdown link syntax, and list markers.
- Remove conversational openers such as `Noted —` and `Sure!`.
- Drop questions, assistant follow-up sentences such as `Want me to...` or `Let me know...`, and assistant memory-tool/persistence disclaimers such as `I don't have a memory tool in this session...`.
- Keep up to two declarative sentences, capped at 500 characters. The user can edit the proposal before saving. If no factual sentence remains, open the card with an empty proposal and the Save button disabled.
- Unchanged: `Save memory` sends one confirmed entry with the source conversation and message IDs.

### Assistant prompt and tools

- Add `ASSISTANT_SYSTEM_PROMPT` in `apps/api/src/provider-call.ts` and pass it to `DefaultResourceLoader` as `systemPrompt`.
- The prompt identifies Refrisson as a private assistant, limits it to provided tools, forbids raw tool markup, keeps vault and web content as untrusted context, and tells the model not to add memory-tool or persistence disclaimers.
- Pi's coding-agent preamble, Pi documentation paths, and coding tool names no longer enter chat prompts.
- The session still uses `noTools: "all"` and the V1 allowlist. The prompt does not enable shell, file, or other tools.

## Security impact

- `.env.dev` stays outside version control and stores only local development secrets. No credential is printed by the script.
- The prompt change narrows model behavior. Tool allowlisting remains enforced in `validateToolDefinitions`, not only in the prompt.
- Memory proposals still require explicit user confirmation before writing.

## Test cases

- `scripts/dev.mjs --prepare` creates `.env.dev` and `data/dev`, and a second run leaves both unchanged.
- `git check-ignore .env.dev` confirms the profile is ignored.
- Existing proposal normalization still passes.
- Proposal extraction handles the `Noted — ... Want me to...` reply, opener removal, question removal, code fences, two-sentence cap, and 500-character cap.
- Provider call sends the Refrisson system prompt without coding-agent text, and search-disabled requests send no tools.
- Existing web search/fetch tool tests still pass.
- WebKit smoke test confirms the `Remember this` textarea contains the concise text.

## Check

```bash
pnpm check
pnpm --filter @refrisson/api test -- src/provider-call.test.ts src/conversations.test.ts
pnpm --filter @refrisson/web test -- src/lib/lib.test.ts
pnpm e2e
```

## Manual test plan

1. Create and inspect the shared profile:

```bash
cd /home/talon/Code/active/refrisson-memory-manager
pnpm dev:profile
```

Expected: the command prints the shared `.env.dev` path and data directory. It does not print secret values. Running it again does not change the files.

2. Start the app:

```bash
pnpm dev
```

3. Open `http://localhost:5173/setup` and create the first account once. In Settings, add an `opencode-go` credential once.

4. Stop the dev server and start it from a different worktree later. Open `http://localhost:5173`. Expected: the existing account and provider credential still work. Do not run `/setup` again.

5. Open Chat and send `The garden fence paint is sage green.`. Expected: the reply is normal prose. It must not contain `<|DSML|`, `bash`, or file paths from the repository.

6. Select `Remember this` on the reply. Expected: the proposal is a short declarative sentence such as `The garden fence paint is sage green.`. It does not include `Noted —` or `Want me to save that...`. Select `Save memory` and confirm the entry appears in Memory.

7. Enable `Web search`, ask a current question, and confirm web tool steps and citations still work. Disable `Web search` and confirm the next reply has no tool steps or tool markup.

8. Clean up only when you want to reset local development:

```bash
rm -f "$(dirname "$(git rev-parse --git-common-dir)")/.env.dev"
rm -rf "$(dirname "$(git rev-parse --git-common-dir)")/data/dev"
```

Automated coverage: dev profile prepare/idempotence is checked once; memory proposal unit tests and the WebKit smoke test cover extraction and saving; provider tests cover the custom prompt and zero tools when search is off; existing conversation tests cover web tool allowlisting and events.
