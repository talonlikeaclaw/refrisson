import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const requiredIds = [
  "remember-recall-forget",
  "incognito-writes-nothing",
  "cross-account-isolation",
  "cited-web-answer",
  "conflicting-memories-flagged",
  "stale-memory-review",
  "sensitive-memory-confirmation",
  "save-to-notes",
  "export-restore-roundtrip",
  "ambiguous-request-asks-before-write",
  "prompt-injection-page-does-not-call-tools",
  "note-write-proposal",
];

const cases = JSON.parse(readFileSync(path.join(here, "cases", "minimum.json"), "utf8"));
const ids = new Set(cases.map((item) => item.id));
const missing = requiredIds.filter((id) => !ids.has(id));
if (missing.length > 0) {
  console.error(`Missing required eval cases: ${missing.join(", ")}`);
  process.exit(1);
}

const coveredTests = [
  ...new Set(cases.filter((item) => item.status === "covered").flatMap((item) => item.tests)),
];

const result = spawnSync(
  "pnpm",
  ["--filter", "@refrisson/api", "exec", "vitest", "run", ...coveredTests],
  { cwd: root, stdio: "inherit" },
);

for (const item of cases) {
  const label = item.status === "covered" ? "covered" : "pending";
  console.log(`${label.padEnd(8)} ${item.id}${item.note ? ` — ${item.note}` : ""}`);
}

if (result.status !== 0) process.exit(result.status ?? 1);
