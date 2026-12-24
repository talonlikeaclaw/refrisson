# Evals

This directory records the finalized eval cases, validates them, runs the deterministic baseline, and records each run in `REPORT.md`.

```bash
pnpm eval
```

`evals/run.mjs` requires all 15 finalized case IDs in `cases/minimum.json`, rejects duplicate IDs, rejects empty test lists or missing test files, and fails if any case is not `covered`. It runs the mapped deterministic tests and prints one case line plus a covered and pending summary.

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
- Security headers, CSRF, rate limits, cross-account isolation, path traversal, SSRF, prompt-injection labelling, and key leakage through mapped security tests.

All 15 cases are finalized and covered deterministically for the release candidate. Live-model judgment remains manual for ambiguous-request wording, cited-answer wording, and prompt-injection model behavior. Whether a live model searches saved context or proposes a note unprompted, account context replies, product guidance, style compliance, and semantic titles are also manual checks. See `REPORT.md` for the baseline, follow-up, and release candidate runs and the exact manual procedure. Do not call live providers in the default test suite.
