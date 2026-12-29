import {
  buildMemoryReviewResponse,
  conversationSchema,
  type MemoryClaim,
  type MemoryEntry,
  memoryConflictFingerprint,
  memoryConflictPairId,
  memoryEntrySchema,
  memoryListResponseSchema,
  parseMemoryClaim,
  scoreMemoryConflict,
  scoreMemoryEntryConflict,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { memoryProposals } from "./db/schema.js";
import {
  MemoryFileError,
  parseMemoryFile,
  parseMemoryHistoryFile,
  serializeMemoryFile,
  serializeMemoryHistoryFile,
} from "./memory.js";
import { createMemoryTools, MEMORY_PROPOSE_TOOL_NAME, type MemoryToolRun } from "./memory-tools.js";
import {
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

const T0 = "2026-12-29T12:00:00.000Z";
const T1 = "2026-12-30T12:00:00.000Z";

function entryInput(text: string, createdAt = T0) {
  return { text, createdAt, claim: parseMemoryClaim(text, createdAt) };
}

interface FrozenPair {
  category: string;
  left: string;
  right: string;
  leftAt?: string;
  rightAt?: string;
  flagged: boolean;
}

const FROZEN_PAIRS: FrozenPair[] = [
  {
    category: "identity",
    left: "My dog's name is Pepper",
    right: "My dog's name is Biscuit",
    flagged: true,
  },
  {
    category: "number",
    left: "The fence is 40 m long",
    right: "The fence is 20 m long",
    flagged: true,
  },
  {
    category: "attribute",
    left: "The fence paint color is sage green",
    right: "The fence paint color is charcoal grey",
    flagged: true,
  },
  {
    category: "day",
    left: "I plan to paint the fence on Saturday",
    right: "I plan to paint the fence on Sunday",
    flagged: true,
  },
  {
    category: "preference-polarity",
    left: "Prefers oat milk",
    right: "Dislikes oat milk",
    flagged: true,
  },
  {
    category: "preference-substitution",
    left: "Prefers oat milk",
    right: "Prefers cow's milk",
    flagged: true,
  },
  {
    category: "plan-lifecycle",
    left: "Plans to paint the fence",
    right: "Cancelled the fence painting plan",
    rightAt: T1,
    flagged: false,
  },
  {
    category: "frequency",
    left: "Paints the fence",
    right: "Never repaints the fence",
    flagged: true,
  },
  {
    category: "plan-overlap",
    left: "Plans to paint the fence from 2026-12-29 until 2027-01-02",
    right: "Cancelled the fence painting plan from 2026-12-30 until 2027-01-03",
    flagged: true,
  },
  {
    category: "preference-succession",
    left: "Prefers oat milk as of 2026-12-29",
    right: "Prefers cow's milk as of 2026-12-30",
    flagged: false,
  },
];

const GUARD_PAIRS: Array<{
  name: string;
  left: string;
  right: string;
  leftAt?: string;
  rightAt?: string;
}> = [
  { name: "cross-subject", left: "Alex prefers oat milk", right: "Sam prefers cow's milk" },
  {
    name: "different-context",
    left: "Prefers oat milk in coffee",
    right: "Dislikes oat milk in tea",
  },
  { name: "different-object", left: "Paints the fence", right: "Never paints the gate" },
  { name: "not-only", left: "I not only prefer oat milk", right: "I prefer oat milk" },
  {
    name: "shared-subject-different-field",
    left: "My dog's name is Pepper",
    right: "My dog's breed is a labrador",
  },
  {
    name: "local-vs-remote",
    left: "The local fence by the gate is 40 m long",
    right: "The remote fence by the house is 40 m long",
  },
  {
    name: "boundary-touching-dates",
    left: "Plans to paint the fence from 2026-12-29 until 2027-01-02",
    right: "Cancelled the fence painting plan from 2027-01-02 until 2027-01-05",
  },
  {
    name: "malformed-dates",
    left: "The fence is 40 m long from 2026-02-30 until 2026-03-01",
    right: "The fence is 20 m long from 2026-02-30 until 2026-03-01",
  },
  {
    name: "scoped-stopped",
    left: "Stopped painting the fence in spring",
    right: "Paints the fence in summer",
  },
  {
    name: "always-sometimes",
    left: "Always paints the fence",
    right: "Sometimes paints the fence",
  },
  { name: "unrelated-values-no-slot", left: "Prefers tea", right: "Prefers coffee" },
  {
    name: "rc3-different-field",
    left: "Talon's favorite color is blue.",
    right: "Talon's MacBook is silver.",
  },
  {
    name: "rc3-different-field-2",
    left: "Talon's favorite color is blue.",
    right: "Talon's favorite food is pizza.",
  },
  { name: "rc3-unrelated-values", left: "Talon owns a MacBook.", right: "Talon owns a Pixel." },
];

describe("memory conflict regression (legacy vs entry scorer)", () => {
  it("scores the frozen ten pairs deterministically in both orders", () => {
    let legacyTp = 0;
    let legacyFp = 0;
    let entryTp = 0;
    let entryFp = 0;
    const entryRecall = new Map<string, { tp: number; fn: number }>();

    for (const pair of FROZEN_PAIRS) {
      const legacy = scoreMemoryConflict(pair.left, pair.right).flagged;
      const entry = scoreMemoryEntryConflict(
        entryInput(pair.left, pair.leftAt ?? T0),
        entryInput(pair.right, pair.rightAt ?? T0),
      ).flagged;
      const reversed = scoreMemoryEntryConflict(
        entryInput(pair.right, pair.rightAt ?? T0),
        entryInput(pair.left, pair.leftAt ?? T0),
      ).flagged;
      expect(entry, pair.category).toBe(pair.flagged);
      expect(reversed, `${pair.category} reversed`).toBe(pair.flagged);
      if (pair.flagged) {
        if (legacy) legacyTp += 1;
        if (entry) entryTp += 1;
        const counts = entryRecall.get(pair.category) ?? { tp: 0, fn: 0 };
        if (entry) counts.tp += 1;
        else counts.fn += 1;
        entryRecall.set(pair.category, counts);
      } else {
        if (legacy) legacyFp += 1;
        if (entry) entryFp += 1;
      }
    }

    const positives = FROZEN_PAIRS.filter((pair) => pair.flagged).length;
    const negatives = FROZEN_PAIRS.length - positives;
    const legacyPrecision = legacyTp === 0 ? 1 : legacyTp / (legacyTp + legacyFp);
    const entryPrecision = entryTp === 0 ? 1 : entryTp / (entryTp + entryFp);
    // Measured on this frozen set only; not a production accuracy claim.
    console.log(
      `frozen-ten legacy TP=${legacyTp}/${positives} FP=${legacyFp}/${negatives} precision=${legacyPrecision.toFixed(2)}; ` +
        `entry TP=${entryTp}/${positives} FP=${entryFp}/${negatives} precision=${entryPrecision.toFixed(2)}`,
    );
    expect(entryTp).toBe(positives);
    expect(entryFp).toBe(0);
    expect(entryPrecision).toBe(1);
    for (const [category, counts] of entryRecall) {
      expect(counts.tp / (counts.tp + counts.fn), category).toBe(1);
    }
    expect(legacyTp).toBeLessThan(entryTp);
  });

  it("flags no guard pair", () => {
    for (const guard of GUARD_PAIRS) {
      const result = scoreMemoryEntryConflict(
        entryInput(guard.left, guard.leftAt ?? T0),
        entryInput(guard.right, guard.rightAt ?? T0),
      );
      expect(result.flagged, guard.name).toBe(false);
    }
  });

  it("flags the live manual cases in both orders", () => {
    const liveCases: Array<{
      name: string;
      left: string;
      right: string;
      rightAt?: string;
      flagged: boolean;
    }> = [
      {
        name: "weekday-long-form",
        left: "Plans to paint the garden fence on Saturday morning.",
        right: "Plans to paint the garden fence on Sunday morning.",
        flagged: true,
      },
      {
        name: "substitution-minutes-apart",
        left: "Prefers oat milk in coffee.",
        right: "Prefers cow's milk in coffee.",
        rightAt: "2026-12-29T12:03:00.000Z",
        flagged: true,
      },
      {
        name: "cancelled-vs-weekday-plan",
        left: "Cancelled the garden fence painting plan.",
        right: "Plans to paint the garden fence on Saturday morning.",
        flagged: true,
      },
      {
        name: "never-vs-weekday-plan",
        left: "Never repaints the garden fence.",
        right: "Plans to paint the garden fence on Saturday morning.",
        flagged: true,
      },
      {
        name: "cancelled-vs-weekday-cleaning-plan",
        left: "Cancelled the garden fence painting plan.",
        right: "Plans to clean the garden fence on Saturday morning.",
        flagged: false,
      },
      {
        name: "never-vs-weekday-cleaning-plan",
        left: "Never repaints the garden fence.",
        right: "Plans to clean the garden fence on Saturday morning.",
        flagged: false,
      },
      {
        name: "cancelled-vs-weekday-other-object",
        left: "Cancelled the garden fence painting plan.",
        right: "Plans to paint the shed on Saturday morning.",
        flagged: false,
      },
    ];
    for (const liveCase of liveCases) {
      const forward = scoreMemoryEntryConflict(
        entryInput(liveCase.left, T0),
        entryInput(liveCase.right, liveCase.rightAt ?? T0),
      );
      expect(forward.flagged, liveCase.name).toBe(liveCase.flagged);
      const reversed = scoreMemoryEntryConflict(
        entryInput(liveCase.right, liveCase.rightAt ?? T0),
        entryInput(liveCase.left, T0),
      );
      expect(reversed.flagged, `${liveCase.name} reversed`).toBe(liveCase.flagged);
    }
  });

  it("keeps a legacy dismissal hiding a pair in review responses", () => {
    const base = {
      scope: "private" as const,
      sourceConversationId: null,
      sourceMessageId: null,
      status: "active" as const,
      confidence: 1,
      reviewBy: null,
      privacy: "private" as const,
      epistemic: null,
      filePath: "MEMORY.md",
      createdAt: T0,
      updatedAt: T0,
    };
    const left = memoryEntrySchema.parse({ ...base, id: "reg-left", text: "R Score 34.8" });
    const right = memoryEntrySchema.parse({
      ...base,
      id: "reg-right",
      text: "R Score 34.35",
      createdAt: T1,
      updatedAt: T1,
    });
    const pairId = memoryConflictPairId(left.id, right.id);
    const dismissed = buildMemoryReviewResponse(
      [left, right],
      new Date(T1),
      new Map([[pairId, memoryConflictFingerprint(left.text, right.text)]]),
    );
    expect(dismissed.counts.conflict).toBe(0);
    const open = buildMemoryReviewResponse([left, right], new Date(T1));
    expect(open.counts.conflict).toBe(1);
  });
});

function makeEntry(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  const claim: MemoryClaim | undefined =
    overrides.claim ?? parseMemoryClaim(overrides.text ?? "Prefers oat milk", T0);
  return memoryEntrySchema.parse({
    id: "entry-1",
    scope: "private",
    text: "Prefers oat milk",
    sourceConversationId: null,
    sourceMessageId: null,
    status: "active",
    confidence: 1,
    reviewBy: null,
    privacy: "private",
    epistemic: null,
    filePath: "MEMORY.md",
    createdAt: T0,
    updatedAt: T0,
    ...(claim ? { claim } : {}),
    ...overrides,
  });
}

describe("memory claim persistence", () => {
  it("round-trips v1, v2, and mixed claim files and rejects bad claim cells", () => {
    const structured = makeEntry();
    const plain = makeEntry({ id: "entry-2", text: "The fence is 40 m long", claim: undefined });
    const v2 = serializeMemoryFile([structured, plain]);
    expect(v2).toContain("format: refrisson-memory-v2");
    expect(v2).toContain("claim");
    const parsed = parseMemoryFile(v2);
    expect(parsed[0]?.claim).toEqual(structured.claim);
    expect(parsed[1]?.claim).toBeUndefined();

    const v1 = serializeMemoryFile([plain]);
    expect(v1).toContain("format: refrisson-memory-v1");
    expect(parseMemoryFile(v1)[0]?.claim).toBeUndefined();
    const stripped = serializeMemoryFile([structured], { includeClaims: false });
    expect(stripped).toContain("format: refrisson-memory-v1");
    expect(parseMemoryFile(stripped)[0]?.claim).toBeUndefined();

    const claimJson = structured.claim ? JSON.stringify(structured.claim) : "";
    expect(() => parseMemoryFile(v2.replace(claimJson, "{broken"))).toThrow(MemoryFileError);

    const history = serializeMemoryHistoryFile("2026-12-29", [
      { eventId: "evt-1", action: "edited", at: T1, snapshot: structured },
    ]);
    expect(history).toContain("refrisson-memory-history-v2");
    expect(parseMemoryHistoryFile(history)[0]?.snapshot.claim).toEqual(structured.claim);
  });
});

async function postMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  text: string,
): Promise<MemoryEntry> {
  const response = await requestAs(fixture.harness.app, account, "/api/memories", {
    method: "POST",
    body: { text },
  });
  expect([200, 201]).toContain(response.status);
  return memoryEntrySchema.parse(await response.json());
}

async function listMemories(
  fixture: TwoAccountFixture,
  account: TestAccount,
): Promise<MemoryEntry[]> {
  const response = await requestAs(fixture.harness.app, account, "/api/memories");
  expect(response.status).toBe(200);
  return memoryListResponseSchema.parse(await response.json()).memories;
}

async function makeTools(
  fixture: TwoAccountFixture,
): Promise<{ run: MemoryToolRun; emitted: MemoryEntry[] }> {
  const conversationResponse = await requestAs(
    fixture.harness.app,
    fixture.owner,
    "/api/conversations",
    {
      method: "POST",
      body: {},
    },
  );
  expect(conversationResponse.status).toBe(201);
  const conversation = conversationSchema.parse(await conversationResponse.json());
  const run = createMemoryTools({
    vaultRoot: fixture.harness.vaultRoot,
    userId: fixture.owner.id,
    proposalStore: { db: fixture.harness.db.db, conversationId: conversation.id },
    now: () => fixture.harness.clock.now,
  });
  return { run, emitted: [] };
}

async function invokeTool(run: MemoryToolRun, args: Record<string, unknown>) {
  const tool = run.tools.find((item) => item.name === MEMORY_PROPOSE_TOOL_NAME);
  if (!tool) throw new Error("missing memory_propose");
  return tool.execute("call-1", args as never, undefined, undefined, {} as never);
}

afterEach(async () => {
  await cleanupHarnesses();
});

describe("memory claim transitions over HTTP and tools", () => {
  it("turns a cancellation create proposal into a targeted update and accepts it on the same record", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date(T0);
    const planned = await postMemory(fixture, fixture.owner, "Plans to paint the fence");
    expect(planned.claim?.kind).toBe("plan");

    const { run } = await makeTools(fixture);
    const proposed = await invokeTool(run, { text: "Cancelled the fence painting plan" });
    expect(proposed.isError).toBe(false);
    const rows = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.userId, fixture.owner.id))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "update",
      targetMemoryId: planned.id,
      previousText: "Plans to paint the fence",
      text: "Cancelled the fence painting plan",
    });
    expect((await listMemories(fixture, fixture.owner)).map((e) => e.text)).toEqual([
      "Plans to paint the fence",
    ]);

    const proposalId = rows[0]?.id ?? "";
    const accept = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/memory-proposals/${proposalId}/accept`,
      {
        method: "POST",
        body: {},
      },
    );
    expect(accept.status).toBe(200);
    const after = await listMemories(fixture, fixture.owner);
    expect(after).toHaveLength(1);
    expect(after[0]?.id).toBe(planned.id);
    expect(after[0]?.text).toBe("Cancelled the fence painting plan");
    expect(after[0]?.claim).toMatchObject({ kind: "plan", state: "cancelled" });
  });

  it("rejects a direct save that transitions an existing plan without naming it", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date(T0);
    await postMemory(fixture, fixture.owner, "Plans to paint the fence");
    const response = await requestAs(fixture.harness.app, fixture.owner, "/api/memories", {
      method: "POST",
      body: { text: "Cancelled the fence painting plan" },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "MEMORY_CLAIM_TARGET_REQUIRED",
      error: "Open Memory and edit the existing plan.",
    });
    expect(await listMemories(fixture, fixture.owner)).toHaveLength(1);
  });

  it("matches a cancellation against a weekday-scheduled plan", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date(T0);
    const planned = await postMemory(
      fixture,
      fixture.owner,
      "Plans to paint the garden fence on Saturday morning.",
    );
    expect(planned.claim).toBeUndefined();

    const direct = await requestAs(fixture.harness.app, fixture.owner, "/api/memories", {
      method: "POST",
      body: { text: "Cancelled the garden fence painting plan." },
    });
    expect(direct.status).toBe(409);
    expect(await direct.json()).toMatchObject({ code: "MEMORY_CLAIM_TARGET_REQUIRED" });

    const { run } = await makeTools(fixture);
    const proposed = await invokeTool(run, {
      text: "Cancelled the garden fence painting plan.",
    });
    expect(proposed.isError).toBe(false);
    const rows = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.userId, fixture.owner.id))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "update",
      targetMemoryId: planned.id,
      previousText: "Plans to paint the garden fence on Saturday morning.",
    });

    const accept = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/memory-proposals/${rows[0]?.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(accept.status).toBe(200);
    const after = await listMemories(fixture, fixture.owner);
    expect(after).toHaveLength(1);
    expect(after[0]?.id).toBe(planned.id);
    expect(after[0]?.text).toBe("Cancelled the garden fence painting plan.");
    expect(after[0]?.claim).toMatchObject({ kind: "plan", state: "cancelled" });
  });

  it("does not let a deleted plan block a direct save", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date(T0);
    const planned = await postMemory(fixture, fixture.owner, "Plans to paint the fence");
    const deleted = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/memories/${planned.id}`,
      {
        method: "DELETE",
      },
    );
    expect(deleted.status).toBe(200);
    const response = await requestAs(fixture.harness.app, fixture.owner, "/api/memories", {
      method: "POST",
      body: { text: "Cancelled the fence painting plan" },
    });
    expect(response.status).toBe(201);
    const entries = await listMemories(fixture, fixture.owner);
    expect(entries).toHaveLength(2);
    expect(entries.find((entry) => entry.id === planned.id)?.status).toBe("superseded");
    expect(entries.some((entry) => entry.text === "Cancelled the fence painting plan")).toBe(true);
  });

  it("keeps a queued create proposal pending when its acceptance would transition a plan", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date(T0);
    const { run } = await makeTools(fixture);
    const proposed = await invokeTool(run, { text: "Cancelled the fence painting plan" });
    expect(proposed.isError).toBe(false);
    await postMemory(fixture, fixture.owner, "Plans to paint the fence");

    const rows = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.userId, fixture.owner.id))
      .all();
    expect(rows[0]).toMatchObject({ action: "create" });
    const accept = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/memory-proposals/${rows[0]?.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(accept.status).toBe(409);
    expect(await accept.json()).toMatchObject({ code: "MEMORY_CLAIM_TARGET_REQUIRED" });
    const pending = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.userId, fixture.owner.id))
      .all();
    expect(pending[0]?.status).toBe("pending");
    expect(await listMemories(fixture, fixture.owner)).toHaveLength(1);
  });

  it("asks which memory to update when a transition matches more than one record", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date(T0);
    await postMemory(fixture, fixture.owner, "Plans to paint the fence");
    await postMemory(fixture, fixture.owner, "Plans to paint the fence.");
    const { run } = await makeTools(fixture);
    const proposed = await invokeTool(run, { text: "Cancelled the fence painting plan" });
    expect(proposed.isError).toBe(true);
    const rows = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.userId, fixture.owner.id))
      .all();
    expect(rows).toHaveLength(0);
  });

  it("round-trips a structured claim through JSON and Markdown import without duplicating it", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date(T0);
    const claim = parseMemoryClaim("Prefers oat milk", T0);
    const body = { format: "json", memories: [{ text: "Prefers oat milk", claim }] };
    const first = await requestAs(fixture.harness.app, fixture.owner, "/api/memories/import", {
      method: "POST",
      body,
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ imported: 1, skipped: 0 });
    const again = await requestAs(fixture.harness.app, fixture.owner, "/api/memories/import", {
      method: "POST",
      body,
    });
    expect(await again.json()).toEqual({ imported: 0, skipped: 1 });

    const [imported] = await listMemories(fixture, fixture.owner);
    expect(imported?.claim).toEqual(claim);
    const markdown = serializeMemoryFile([imported as MemoryEntry]);
    const other = await requestAs(fixture.harness.app, fixture.other, "/api/memories/import", {
      method: "POST",
      body: { format: "markdown", content: markdown },
    });
    expect(other.status).toBe(200);
    expect(await other.json()).toEqual({ imported: 1, skipped: 0 });
    const [copied] = await listMemories(fixture, fixture.other);
    expect(copied?.claim).toEqual(claim);
  });
});
