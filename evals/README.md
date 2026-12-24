# Evals

This directory records the minimum eval cases from `AGENTS.md`, runs the deterministic baseline, and records each run in `REPORT.md`.

```bash
pnpm eval
```

`evals/run.mjs` validates that every required case exists in `cases/minimum.json` and runs the mapped deterministic tests. A missing case fails the run. The runner prints one covered or pending line per case.

The deterministic baseline covers:

- Memory save, recall, delete, restore, permanent forget, audit, and canonical history.
- Stale, duplicate, and conflicting memory review detection and review-date refresh.
- Incognito in-memory isolation, no stored rows, and memory/tool exclusion.
- Cross-account isolation, including canonical note files, search, tag filters, and delete.
- Structured URL/text note capture, Readability/Turndown Markdown extraction, model curation and fallback, chat draft generation, source URL storage, safe fetch failure mapping, and Save to notes API boundaries.
- Web search, fetch, citation persistence, and tool allowlists.
- Active-only memory tool citations, persisted memory source rows, and answer feedback persistence.
- Ambiguous requests: the system prompt requires a clarifying question before any write, and a scripted proposal of uncertain text stays pending until the user accepts it.
- Prompt-injection data handling, hostile HTML page fixtures, unchanged rules and tool allowlists, blocked exfiltration fetches, and blocked tool definitions.

All 15 cases are covered deterministically after T2.10 and the chat retrieval/UX follow-up. Live-model judgment remains manual for three assertions: ambiguous-request wording, cited-answer wording, and prompt-injection model behavior. Whether a live model searches saved context or proposes a note unprompted is also manual. See `REPORT.md` for the baseline and result runs and the exact manual procedure. Do not call live providers in the default test suite.
