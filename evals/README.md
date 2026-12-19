# Evals

This directory records the minimum eval cases from `AGENTS.md` and runs the deterministic baseline.

```bash
pnpm eval
```

`evals/run.mjs` validates that every required case exists in `cases/minimum.json` and runs the mapped deterministic tests. Cases that need a live model run are marked `pending` until T2.10. A pending case does not hide a missing entry: a missing case fails the run.

The deterministic baseline covers:

- Memory save, recall, delete, restore, permanent forget, audit, and canonical history.
- Stale, duplicate, and conflicting memory review detection and review-date refresh.
- Incognito in-memory isolation, no stored rows, and memory/tool exclusion.
- Cross-account isolation, including canonical note files, search, tag filters, and delete.
- Structured URL/text note capture, Readability/Turndown Markdown extraction, model curation and fallback, chat draft generation, source URL storage, safe fetch failure mapping, and Save to notes API boundaries.
- Web search, fetch, citation persistence, and tool allowlists.
- Active-only memory tool citations, persisted memory source rows, and answer feedback persistence.
- Prompt-injection data handling and blocked tool definitions.

Live-model cases that remain open are export/restore, ambiguous-request confirmation, and model-output prompt-injection assertions. Record each live run after T2.10 when a provider is configured. Do not call live providers in the default test suite.
