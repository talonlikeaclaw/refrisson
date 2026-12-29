import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const apiRoot = path.resolve(root, "apps", "api");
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
  "memory-answer-provenance",
  "semantic-conversation-title",
  "memory-propose-pending",
  "note-write-proposal",
  "memory-conflict-tools",
  "proposal-batch-pending-merge",
  "memory-review-summary-tool",
  "search-browse-note-hash-tools",
  "rename-chat-tool",
  "pwa-stream-lifecycle",
  "rc3-conflict-validation",
  "rc3-proposal-grounding",
  "rc3-saved-chat-tools",
  "rc3-web-evidence",
];

const cases = JSON.parse(readFileSync(path.join(here, "cases", "minimum.json"), "utf8"));
if (!Array.isArray(cases) || cases.length === 0) {
  console.error("Eval cases must be a non-empty JSON array.");
  process.exit(1);
}

const failures = [];
const seen = new Set();
const duplicates = [];
for (const item of cases) {
  if (seen.has(item.id)) duplicates.push(item.id);
  seen.add(item.id);
}
if (duplicates.length > 0) {
  failures.push(`Duplicate eval case IDs: ${duplicates.join(", ")}`);
}

const missing = requiredIds.filter((id) => !seen.has(id));
if (missing.length > 0) {
  failures.push(`Missing required eval cases: ${missing.join(", ")}`);
}

const pending = cases.filter((item) => item.status !== "covered");
if (pending.length > 0) {
  failures.push(`Pending eval cases: ${pending.map((item) => item.id).join(", ")}`);
}

const invalidTests = cases.filter((item) => {
  if (!Array.isArray(item.tests) || item.tests.length === 0) return true;
  return item.tests.some((test) => {
    if (typeof test !== "string") return true;
    const file = path.resolve(apiRoot, test);
    return !file.startsWith(`${apiRoot}${path.sep}`) || !existsSync(file);
  });
});
if (invalidTests.length > 0) {
  failures.push(
    `Cases with invalid test mappings: ${invalidTests.map((item) => item.id).join(", ")}`,
  );
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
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

const coveredCount = cases.filter((item) => item.status === "covered").length;
const pendingCount = cases.length - coveredCount;
console.log(`summary: ${coveredCount} covered, ${pendingCount} pending`);

if (result.status !== 0) process.exit(result.status ?? 1);
