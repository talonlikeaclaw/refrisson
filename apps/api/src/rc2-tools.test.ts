import { createHash, randomUUID } from "node:crypto";
import {
  conversationSchema,
  memoryEntrySchema,
  memoryListResponseSchema,
  memoryProposalAcceptResponseSchema,
  memoryProposalListResponseSchema,
  memoryReviewResponseSchema,
  noteSchema,
  pendingProposalsResponseSchema,
} from "@refrisson/shared";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  CONVERSATION_READ_TOOL_NAME,
  CONVERSATION_SEARCH_TOOL_NAME,
  createChatTools,
  RENAME_CHAT_TOOL_NAME,
} from "./chat-tools.js";
import {
  auditEvents,
  conversations,
  memoryConflictDismissals,
  memoryProposals,
  messages as messagesTable,
  noteProposals,
} from "./db/schema.js";
import {
  createCitationIndexAllocator,
  createMemoryTools,
  MEMORY_CONFLICT_DISMISS_TOOL_NAME,
  MEMORY_CONFLICT_INSPECT_TOOL_NAME,
  MEMORY_CONFLICT_RESOLVE_TOOL_NAME,
  MEMORY_CONFLICTS_LIST_TOOL_NAME,
  MEMORY_LIST_TOOL_NAME,
  MEMORY_PENDING_PROPOSAL_WITHDRAW_TOOL_NAME,
  MEMORY_PENDING_PROPOSALS_TOOL_NAME,
  MEMORY_PROPOSE_TOOL_NAME,
  MEMORY_REVIEW_SUMMARY_TOOL_NAME,
  MEMORY_SEARCH_TOOL_NAME,
  type MemoryToolRun,
} from "./memory-tools.js";
import {
  createNoteTools,
  NOTE_LIST_TOOL_NAME,
  NOTE_READ_TOOL_NAME,
  NOTE_SEARCH_TOOL_NAME,
  NOTE_WRITE_TOOL_NAME,
  type NoteToolRun,
} from "./note-tools.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
  testCredentialConfig,
  testSearchConfig,
} from "./test/support.js";
import { createWebTools, WEB_SEARCH_TOOL_NAME } from "./web-tools.js";

async function postMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  text: string,
): Promise<{ id: string; text: string }> {
  const response = await requestAs(fixture.harness.app, account, "/api/memories", {
    method: "POST",
    body: { text },
  });
  expect(response.status).toBe(201);
  return memoryEntrySchema.parse(await response.json());
}

async function createConversation(
  fixture: TwoAccountFixture,
  account: TestAccount,
  body: Record<string, unknown> = {},
): Promise<{ id: string; title: string | null }> {
  const response = await requestAs(fixture.harness.app, account, "/api/conversations", {
    method: "POST",
    body,
  });
  expect(response.status).toBe(201);
  const conversation = conversationSchema.parse(await response.json());
  return { id: conversation.id, title: conversation.title };
}

async function postNote(
  fixture: TwoAccountFixture,
  account: TestAccount,
  input: {
    title: string;
    body: string;
    tags?: string[];
    status?: "active" | "stale" | "archived";
  },
) {
  const response = await requestAs(fixture.harness.app, account, "/api/notes", {
    method: "POST",
    body: { tags: [], ...input },
  });
  expect(response.status).toBe(201);
  return noteSchema.parse(await response.json());
}

async function invokeTool(
  run: { tools: MemoryToolRun["tools"] | NoteToolRun["tools"] },
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const tool = run.tools.find((item) => item.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return tool.execute("call-1", args as never, signal, undefined, {} as never);
}

function resultText(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join("");
}

function ownerMemoryRun(
  fixture: TwoAccountFixture,
  conversationId: string,
  now: () => Date,
): MemoryToolRun {
  return createMemoryTools({
    vaultRoot: fixture.harness.vaultRoot,
    userId: fixture.owner.id,
    proposalStore: { db: fixture.harness.db.db, conversationId },
    now,
  });
}

function otherMemoryRun(
  fixture: TwoAccountFixture,
  conversationId: string,
  now: () => Date,
): MemoryToolRun {
  return createMemoryTools({
    vaultRoot: fixture.harness.vaultRoot,
    userId: fixture.other.id,
    proposalStore: { db: fixture.harness.db.db, conversationId },
    now,
  });
}

function ownerNoteRun(
  fixture: TwoAccountFixture,
  conversationId: string,
  now: () => Date,
): NoteToolRun {
  return createNoteTools({
    vaultRoot: fixture.harness.vaultRoot,
    userId: fixture.owner.id,
    proposalStore: { db: fixture.harness.db.db, conversationId },
    now,
  });
}

afterEach(async () => {
  await cleanupHarnesses();
});

describe("RC2 conflict tools", () => {
  it("lists conflicts with reasons, dismisses with audit, resolves through proposals, and isolates accounts", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const owner = fixture.owner;
    const other = fixture.other;
    const scoreLeft = await postMemory(fixture, owner, "R Score 34.8");
    const scoreRight = await postMemory(fixture, owner, "R Score 34.35");
    const colorBlue = await postMemory(fixture, owner, "Talon's favorite color is blue.");
    const colorRed = await postMemory(fixture, owner, "Talon's favorite color is red.");
    const otherLeft = await postMemory(fixture, other, "Other Score 1.2");
    await postMemory(fixture, other, "Other Score 1.3");

    const ownerConversation = await createConversation(fixture, owner);
    const otherConversation = await createConversation(fixture, other);
    const run = ownerMemoryRun(fixture, ownerConversation.id, () => fixture.harness.clock.now);
    const otherRun = otherMemoryRun(fixture, otherConversation.id, () => fixture.harness.clock.now);

    // Permission: tools that need the proposal store are absent without it.
    const noStore = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
    });
    const noStoreNames = noStore.tools.map((tool) => tool.name);
    expect(noStoreNames).toContain(MEMORY_LIST_TOOL_NAME);
    expect(noStoreNames).not.toContain(MEMORY_CONFLICTS_LIST_TOOL_NAME);
    expect(noStoreNames).not.toContain(MEMORY_CONFLICT_DISMISS_TOOL_NAME);
    expect(noStoreNames).not.toContain(MEMORY_CONFLICT_RESOLVE_TOOL_NAME);
    expect(noStoreNames).not.toContain(MEMORY_PENDING_PROPOSALS_TOOL_NAME);
    expect(noStoreNames).not.toContain(MEMORY_PROPOSE_TOOL_NAME);

    const listResult = await invokeTool(run, MEMORY_CONFLICTS_LIST_TOOL_NAME, {});
    expect(listResult.isError).toBe(false);
    const listText = resultText(listResult);
    expect(listText).toContain("R Score 34.8");
    expect(listText).toContain("R Score 34.35");
    expect(listText).toContain("Different numeric value");
    expect(listText).toContain(scoreLeft.id);
    expect(listText).toContain(scoreRight.id);
    expect(listText).toContain("Talon's favorite color is blue.");
    expect(listText).not.toContain("Other Score");

    const otherList = await invokeTool(otherRun, MEMORY_CONFLICTS_LIST_TOOL_NAME, {});
    expect(resultText(otherList)).toContain("Other Score 1.2");
    expect(resultText(otherList)).not.toContain("R Score 34.8");
    const conflictIdFor = (text: string, needle: string): string | undefined =>
      text
        .split("Conflict ID:")
        .slice(1)
        .find((block) => block.includes(needle))
        ?.split("\n")[0]
        ?.trim();
    const otherConflictId = conflictIdFor(resultText(otherList), "Other Score 1.2");
    const ownerConflictId = conflictIdFor(listText, "R Score 34.8");
    expect(ownerConflictId).toBeTruthy();
    expect(otherConflictId).toBeTruthy();
    if (!ownerConflictId || !otherConflictId) throw new Error("Missing conflict IDs");

    const emptyReason = await invokeTool(run, MEMORY_CONFLICT_DISMISS_TOOL_NAME, {
      conflictId: ownerConflictId,
      reason: "   ",
    });
    expect(emptyReason.isError).toBe(true);
    expect(
      fixture.harness.db.db
        .select()
        .from(memoryConflictDismissals)
        .where(eq(memoryConflictDismissals.userId, owner.id))
        .all(),
    ).toHaveLength(0);

    const crossDismiss = await invokeTool(run, MEMORY_CONFLICT_DISMISS_TOOL_NAME, {
      conflictId: otherConflictId,
      reason: "Not mine",
    });
    expect(crossDismiss.isError).toBe(true);
    expect(resultText(crossDismiss)).toBe("Memory conflict not found");

    const dismissed = await invokeTool(run, MEMORY_CONFLICT_DISMISS_TOOL_NAME, {
      conflictId: ownerConflictId,
      reason: "Both scores are historical snapshots",
    });
    expect(dismissed.isError).toBe(false);
    expect(resultText(dismissed)).toContain("dismissed");
    const dismissalRows = fixture.harness.db.db
      .select()
      .from(memoryConflictDismissals)
      .where(eq(memoryConflictDismissals.userId, owner.id))
      .all();
    expect(dismissalRows).toHaveLength(1);
    expect(dismissalRows[0]?.reason).toBe("Both scores are historical snapshots");
    expect(dismissalRows[0]?.leftMemoryId.localeCompare(dismissalRows[0]?.rightMemoryId)).toBe(-1);
    expect([dismissalRows[0]?.leftMemoryId, dismissalRows[0]?.rightMemoryId].sort()).toEqual(
      [scoreLeft.id, scoreRight.id].sort(),
    );
    const dismissAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.conflict_dismissed")),
      )
      .all();
    expect(dismissAudits).toHaveLength(1);
    expect(dismissAudits[0]).toMatchObject({
      targetType: "memory_conflict",
      targetId: ownerConflictId,
    });
    expect(dismissAudits[0]?.metadataJson).toContain("Both scores are historical snapshots");
    expect(
      fixture.harness.db.db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.userId, other.id),
            eq(auditEvents.action, "memory.conflict_dismissed"),
          ),
        )
        .all(),
    ).toHaveLength(0);

    const ownerReviews = memoryReviewResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memory-reviews")).json(),
    );
    expect(ownerReviews.counts.conflict).toBe(1);
    expect(
      ownerReviews.reviews.some(
        (review) =>
          review.id === ownerConflictId && review.memories.some((m) => m.id === scoreLeft.id),
      ),
    ).toBe(false);
    expect(ownerReviews.reviews.some((review) => review.reason)).toBe(true);

    const colorConflict = ownerReviews.reviews.find(
      (review) =>
        review.kind === "conflict" &&
        review.memories.some((memory) => memory.id === colorBlue.id) &&
        review.memories.some((memory) => memory.id === colorRed.id),
    );
    if (!colorConflict) throw new Error("Missing color conflict");
    expect(colorConflict.reason).toContain("Different value");

    const crossResolve = await invokeTool(run, MEMORY_CONFLICT_RESOLVE_TOOL_NAME, {
      conflictId: otherConflictId,
      memoryId: otherLeft.id,
      action: "update",
      text: "Other Score 9.9",
    });
    expect(crossResolve.isError).toBe(true);
    expect(resultText(crossResolve)).toBe("Memory conflict not found");

    const wrongSide = await invokeTool(run, MEMORY_CONFLICT_RESOLVE_TOOL_NAME, {
      conflictId: colorConflict.id,
      memoryId: scoreLeft.id,
      action: "update",
      text: "Talon's favorite color is green.",
    });
    expect(wrongSide.isError).toBe(true);

    const resolveUpdate = await invokeTool(run, MEMORY_CONFLICT_RESOLVE_TOOL_NAME, {
      conflictId: colorConflict.id,
      memoryId: colorRed.id,
      action: "update",
      text: "Talon's favorite color is green.",
      reason: "User corrected the favorite color",
    });
    expect(resolveUpdate.isError).toBe(false);
    const resolveText = resultText(resolveUpdate);
    expect(resolveText).toContain("not saved as memory yet");
    expect(resolveText).toContain("Never delete a valid memory to clear a conflict");

    const allMemories = await requestAs(fixture.harness.app, owner, "/api/memories");
    const ownerMemoryTexts = memoryListResponseSchema.parse(await allMemories.json());
    expect(ownerMemoryTexts.memories.find((memory) => memory.id === colorRed.id)).toMatchObject({
      text: "Talon's favorite color is red.",
      status: "active",
    });

    const pending = memoryProposalListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memory-proposals")).json(),
    );
    const updateProposal = pending.proposals.find(
      (proposal) =>
        proposal.action === "update" &&
        proposal.targetMemoryId === colorRed.id &&
        proposal.text === "Talon's favorite color is green.",
    );
    expect(updateProposal).toBeTruthy();
    const resolveAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.proposed")))
      .all();
    expect(resolveAudits.some((audit) => audit.targetId === updateProposal?.id)).toBe(true);

    const resolveDelete = await invokeTool(run, MEMORY_CONFLICT_RESOLVE_TOOL_NAME, {
      conflictId: colorConflict.id,
      memoryId: colorBlue.id,
      action: "delete",
      reason: "User wants to remove the old color",
    });
    expect(resolveDelete.isError).toBe(false);
    expect(resultText(resolveDelete)).toContain("Never delete a valid memory to clear a conflict");
    const deleteProposals = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(
        and(
          eq(memoryProposals.userId, owner.id),
          eq(memoryProposals.action, "delete"),
          eq(memoryProposals.targetMemoryId, colorBlue.id),
        ),
      )
      .all();
    expect(deleteProposals).toHaveLength(1);
    const memoriesAfterDelete = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories")).json(),
    );
    expect(memoriesAfterDelete.memories.find((memory) => memory.id === colorBlue.id)?.status).toBe(
      "active",
    );

    const otherProposals = memoryProposalListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, other, "/api/memory-proposals")).json(),
    );
    expect(otherProposals.proposals).toHaveLength(0);
  });

  it("summarizes duplicates and conflicts for memory hygiene", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-01-01T12:00:00.000Z");
    const owner = fixture.owner;
    const boiler = await postMemory(fixture, owner, "The boiler service is due in March.");
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    await postMemory(fixture, owner, "R Score 34.8");
    await postMemory(fixture, owner, "R Score 34.35");
    await postMemory(fixture, owner, "Bins go out on Tuesday.");
    await postMemory(fixture, owner, "bins go out on tuesday!");
    const conversation = await createConversation(fixture, owner);
    const run = ownerMemoryRun(fixture, conversation.id, () => fixture.harness.clock.now);
    const summary = await invokeTool(run, MEMORY_REVIEW_SUMMARY_TOOL_NAME, {});
    expect(summary.isError).toBe(false);
    const text = resultText(summary);
    expect(text).toContain("Memory review summary");
    expect(text).toContain("1 stale");
    expect(text).toContain("1 duplicate");
    expect(text).toContain("1 conflict");
    expect(text).toContain("Duplicate pairs:");
    expect(text).toContain("Bins go out on Tuesday.");
    expect(text).toContain("Conflicting pairs:");
    expect(text).toContain("Different numeric value");
    expect(text).toContain("Memories due for review: 1");
    const stale = (
      summary.details as {
        stale: {
          total: number;
          overflow: number;
          items: Array<{ id: string; text: string; reviewBy: string | null }>;
        };
      }
    ).stale;
    expect(stale.total).toBe(1);
    expect(stale.overflow).toBe(0);
    expect(stale.items[0]).toMatchObject({
      id: boiler.id,
      text: "The boiler service is due in March.",
    });
    expect(stale.items[0]?.reviewBy).not.toBeNull();

    const otherConversation = await createConversation(fixture, fixture.other);
    const otherRun = otherMemoryRun(fixture, otherConversation.id, () => fixture.harness.clock.now);
    const otherSummary = await invokeTool(otherRun, MEMORY_REVIEW_SUMMARY_TOOL_NAME, {});
    expect(otherSummary.isError).toBe(false);
    expect(resultText(otherSummary)).toContain("0 total");
    expect(resultText(otherSummary)).not.toContain("Bins go out on Tuesday.");
    expect(resultText(otherSummary)).not.toContain("R Score");
  });
});

describe("RC3 conflict inspection and batch dismissal", () => {
  it("inspects RC3 pairs, follows edits, and isolates missing or foreign memories", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const owner = fixture.owner;
    const other = fixture.other;
    const seven = await postMemory(fixture, owner, "Talon's test favorite number is 7.");
    const nine = await postMemory(fixture, owner, "Talon's test favorite number is 9.");
    const uses = await postMemory(
      fixture,
      owner,
      "Talon uses Flyx as his main LLM inference engine.",
    );
    const denies = await postMemory(
      fixture,
      owner,
      "Talon does not use Flyx for local LLM inference.",
    );
    const foreign = await postMemory(fixture, other, "Other favorite color is blue.");
    await postMemory(fixture, other, "Other favorite color is red.");

    const ownerConversation = await createConversation(fixture, owner);
    await createConversation(fixture, other);
    const run = ownerMemoryRun(fixture, ownerConversation.id, () => fixture.harness.clock.now);

    const list = await invokeTool(run, MEMORY_CONFLICTS_LIST_TOOL_NAME, {});
    expect(list.isError).toBe(false);
    const listDetails = (list as { details: Record<string, unknown> }).details;
    expect(listDetails.total).toBe(2);
    const conflicts = listDetails.conflicts as Array<{
      conflictId: string;
      memories: Array<{ id: string; text: string }>;
      reason: string;
    }>;
    expect(conflicts).toHaveLength(2);
    const numericConflict = conflicts.find((item) =>
      item.memories.some((memory) => memory.id === seven.id),
    );
    const negatedConflict = conflicts.find((item) =>
      item.memories.some((memory) => memory.id === uses.id),
    );
    expect(numericConflict?.conflictId).toBe(`conflict:${[seven.id, nine.id].sort().join(":")}`);
    expect(numericConflict?.reason).toMatch(
      /^Different numeric value for the same field: (7 vs 9|9 vs 7)\.$/,
    );
    expect(negatedConflict?.reason).toBe("Negation differs for the same use of flyx.");
    expect(negatedConflict?.memories.map((memory) => memory.id).sort()).toEqual(
      [uses.id, denies.id].sort(),
    );

    const summary = await invokeTool(run, MEMORY_REVIEW_SUMMARY_TOOL_NAME, {});
    const summaryDetails = (summary as { details: Record<string, unknown> }).details;
    expect(summaryDetails.conflicts).toMatchObject({ total: 2, overflow: 0 });
    expect(resultText(summary)).toContain("Different numeric value for the same field:");
    expect(resultText(summary)).toContain("Negation differs for the same use of flyx.");

    const named = await invokeTool(run, MEMORY_CONFLICT_INSPECT_TOOL_NAME, {
      leftMemoryId: seven.id,
      rightMemoryId: nine.id,
    });
    expect(named.isError).toBe(false);
    expect(named.details).toMatchObject({
      mode: "pair",
      score: 0.95,
      flagged: true,
      dismissed: false,
    });
    expect((named.details as { reason: string }).reason).toMatch(
      /^Different numeric value for the same field: (7 vs 9|9 vs 7)\.$/,
    );
    const namedText = resultText(named);
    expect(namedText).toContain(seven.id);
    expect(namedText).toContain(nine.id);
    expect(namedText).toContain("0.95");
    expect(namedText).toContain("Flagged: yes");
    expect(namedText).toContain("Different numeric value");

    const inferred = await invokeTool(run, MEMORY_CONFLICT_INSPECT_TOOL_NAME, {
      leftMemoryId: uses.id,
      rightMemoryId: denies.id,
    });
    expect(inferred.details).toMatchObject({
      flagged: true,
      score: 1,
      reason: "Negation differs for the same use of flyx.",
    });

    const foreignInspect = await invokeTool(run, MEMORY_CONFLICT_INSPECT_TOOL_NAME, {
      leftMemoryId: seven.id,
      rightMemoryId: foreign.id,
    });
    expect(foreignInspect.isError).toBe(true);
    expect(resultText(foreignInspect)).toBe("Memory pair not found");
    const missingInspect = await invokeTool(run, MEMORY_CONFLICT_INSPECT_TOOL_NAME, {
      leftMemoryId: seven.id,
      rightMemoryId: "missing-memory",
    });
    expect(resultText(missingInspect)).toBe("Memory pair not found");
    const invalidInspect = await invokeTool(run, MEMORY_CONFLICT_INSPECT_TOOL_NAME, {
      leftMemoryId: seven.id,
    });
    expect(invalidInspect.isError).toBe(true);
    const limitNamed = await invokeTool(run, MEMORY_CONFLICT_INSPECT_TOOL_NAME, {
      leftMemoryId: seven.id,
      rightMemoryId: nine.id,
      limit: 3,
    });
    expect(limitNamed.isError).toBe(true);

    const top = await invokeTool(run, MEMORY_CONFLICT_INSPECT_TOOL_NAME, { limit: 20 });
    expect(top.isError).toBe(false);
    const topDetails = top.details as {
      mode: string;
      items: Array<{ pairId: string; score: number; flagged: boolean; reason: string }>;
    };
    expect(topDetails.mode).toBe("top");
    expect(
      topDetails.items.some((item) => item.pairId === [seven.id, nine.id].sort().join(":")),
    ).toBe(false);
    expect(
      topDetails.items.some((item) => item.pairId === [uses.id, denies.id].sort().join(":")),
    ).toBe(false);
    for (const item of topDetails.items) {
      expect(item.flagged).toBe(false);
      expect(item.score).toBeGreaterThan(0);
      expect(item.score).toBeLessThanOrEqual(0.49);
    }
    for (let index = 1; index < topDetails.items.length; index += 1) {
      const previous = topDetails.items[index - 1];
      const current = topDetails.items[index];
      if (!previous || !current) continue;
      expect(
        previous.score > current.score ||
          (previous.score === current.score && previous.pairId < current.pairId),
      ).toBe(true);
    }

    const edited = await requestAs(fixture.harness.app, owner, `/api/memories/${nine.id}`, {
      method: "PATCH",
      body: { text: "Talon's test favorite number is 7." },
    });
    expect(edited.status).toBe(200);
    const editedRun = ownerMemoryRun(
      fixture,
      ownerConversation.id,
      () => fixture.harness.clock.now,
    );
    const editedInspect = await invokeTool(editedRun, MEMORY_CONFLICT_INSPECT_TOOL_NAME, {
      leftMemoryId: seven.id,
      rightMemoryId: nine.id,
    });
    expect(editedInspect.details).toMatchObject({
      score: 0,
      flagged: false,
      reason: "Normalized statements are identical.",
    });
    const afterEditList = await invokeTool(editedRun, MEMORY_CONFLICTS_LIST_TOOL_NAME, {});
    expect((afterEditList.details as { total: number }).total).toBe(1);
  });

  it("dismisses batches atomically with reasons, audits, and conflict pagination", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const owner = fixture.owner;
    const other = fixture.other;
    const firstLeft = await postMemory(fixture, owner, "R Score 34.8");
    const firstRight = await postMemory(fixture, owner, "R Score 34.35");
    const secondLeft = await postMemory(fixture, owner, "Favorite color: blue.");
    const secondRight = await postMemory(fixture, owner, "Favorite color: red.");
    const thirdLeft = await postMemory(fixture, owner, "Talon is my girlfriend.");
    const _thirdRight = await postMemory(fixture, owner, "Talon is my wife.");
    const otherLeft = await postMemory(fixture, other, "Other Score 1.2");
    await postMemory(fixture, other, "Other Score 1.3");

    const ownerConversation = await createConversation(fixture, owner);
    await createConversation(fixture, other);
    const run = ownerMemoryRun(fixture, ownerConversation.id, () => fixture.harness.clock.now);

    const firstPage = await invokeTool(run, MEMORY_CONFLICTS_LIST_TOOL_NAME, { limit: 1 });
    const firstDetails = firstPage.details as {
      total: number;
      nextOffset: number | null;
      conflicts: Array<{ conflictId: string }>;
    };
    expect(firstDetails.total).toBe(3);
    expect(firstDetails.nextOffset).toBe(1);
    expect(firstDetails.conflicts).toHaveLength(1);
    const secondPage = await invokeTool(run, MEMORY_CONFLICTS_LIST_TOOL_NAME, {
      limit: 1,
      offset: 1,
    });
    const secondDetails = secondPage.details as {
      total: number;
      nextOffset: number | null;
      conflicts: Array<{ conflictId: string }>;
    };
    expect(secondDetails.nextOffset).toBe(2);
    const thirdPage = await invokeTool(run, MEMORY_CONFLICTS_LIST_TOOL_NAME, {
      limit: 1,
      offset: 2,
    });
    const thirdDetails = thirdPage.details as {
      total: number;
      nextOffset: number | null;
      conflicts: Array<{ conflictId: string }>;
    };
    expect(thirdDetails.nextOffset).toBeNull();
    const conflictIds = [
      firstDetails.conflicts[0]?.conflictId,
      secondDetails.conflicts[0]?.conflictId,
      thirdDetails.conflicts[0]?.conflictId,
    ].filter((id): id is string => typeof id === "string");
    expect(conflictIds).toHaveLength(3);

    const fullList = await invokeTool(run, MEMORY_CONFLICTS_LIST_TOOL_NAME, {});
    const fullDetails = fullList.details as {
      conflicts: Array<{
        conflictId: string;
        memories: Array<{ id: string; text: string }>;
        reason: string;
      }>;
    };
    const firstConflict = fullDetails.conflicts.find((item) =>
      item.memories.some((memory) => memory.id === firstLeft.id),
    );
    const secondConflict = fullDetails.conflicts.find((item) =>
      item.memories.some((memory) => memory.id === secondLeft.id),
    );
    const thirdConflict = fullDetails.conflicts.find((item) =>
      item.memories.some((memory) => memory.id === thirdLeft.id),
    );
    if (!firstConflict || !secondConflict || !thirdConflict) {
      throw new Error("Missing RC3 conflicts");
    }

    const blankReason = await invokeTool(run, MEMORY_CONFLICT_DISMISS_TOOL_NAME, {
      conflictIds: [firstConflict.conflictId, secondConflict.conflictId],
      reason: "   ",
    });
    expect(blankReason.isError).toBe(true);
    const duplicateIds = await invokeTool(run, MEMORY_CONFLICT_DISMISS_TOOL_NAME, {
      conflictIds: [firstConflict.conflictId, firstConflict.conflictId],
      reason: "Duplicate batch",
    });
    expect(duplicateIds.isError).toBe(true);
    const bothFields = await invokeTool(run, MEMORY_CONFLICT_DISMISS_TOOL_NAME, {
      conflictId: firstConflict.conflictId,
      conflictIds: [secondConflict.conflictId],
      reason: "Both fields",
    });
    expect(bothFields.isError).toBe(true);

    const otherList = await invokeTool(
      otherMemoryRun(
        fixture,
        (await createConversation(fixture, other)).id,
        () => fixture.harness.clock.now,
      ),
      MEMORY_CONFLICTS_LIST_TOOL_NAME,
      {},
    );
    const otherConflictId = (otherList.details as { conflicts: Array<{ conflictId: string }> })
      .conflicts[0]?.conflictId;
    expect(otherConflictId).toBeTruthy();

    const mixed = await invokeTool(run, MEMORY_CONFLICT_DISMISS_TOOL_NAME, {
      conflictIds: [firstConflict.conflictId, otherConflictId ?? "missing"],
      reason: "Mixed ownership",
    });
    expect(mixed.isError).toBe(true);
    expect(resultText(mixed)).toBe("Memory conflict not found");
    expect(
      fixture.harness.db.db
        .select()
        .from(memoryConflictDismissals)
        .where(eq(memoryConflictDismissals.userId, owner.id))
        .all(),
    ).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.userId, owner.id),
            eq(auditEvents.action, "memory.conflict_dismissed"),
          ),
        )
        .all(),
    ).toHaveLength(0);
    void otherLeft;

    const batch = await invokeTool(run, MEMORY_CONFLICT_DISMISS_TOOL_NAME, {
      conflictIds: [firstConflict.conflictId, secondConflict.conflictId],
      reason: "User confirmed both are false positives",
    });
    expect(batch.isError).toBe(false);
    expect(batch.details).toMatchObject({
      dismissedIds: [firstConflict.conflictId, secondConflict.conflictId],
      dismissedCount: 2,
    });
    const dismissalRows = fixture.harness.db.db
      .select()
      .from(memoryConflictDismissals)
      .where(eq(memoryConflictDismissals.userId, owner.id))
      .all();
    expect(dismissalRows).toHaveLength(2);
    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.conflict_dismissed")),
      )
      .all();
    expect(audits).toHaveLength(2);
    expect(audits.map((audit) => audit.targetId).sort()).toEqual(
      [firstConflict.conflictId, secondConflict.conflictId].sort(),
    );
    for (const audit of audits) {
      const metadata = JSON.parse(audit.metadataJson) as { reason: string; detectorReason: string };
      expect(metadata.reason).toBe("User confirmed both are false positives");
      expect(metadata.detectorReason.length).toBeGreaterThan(0);
    }
    const memories = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories")).json(),
    );
    for (const id of [firstLeft.id, firstRight.id, secondLeft.id, secondRight.id]) {
      expect(memories.memories.find((memory) => memory.id === id)?.status).toBe("active");
    }
    const remaining = await invokeTool(run, MEMORY_CONFLICTS_LIST_TOOL_NAME, {});
    expect((remaining.details as { total: number }).total).toBe(1);
    expect(resultText(remaining)).toContain(thirdConflict.reason);
    expect(thirdConflict.memories.length).toBe(2);
  });
});

describe("RC2 proposal tools", () => {
  it("supports batches, pending-proposal checks, duplicate signals, merges, and audits", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const owner = fixture.owner;
    const other = fixture.other;
    const conversation = await createConversation(fixture, owner);
    const otherConversation = await createConversation(fixture, other);
    const run = ownerMemoryRun(fixture, conversation.id, () => fixture.harness.clock.now);
    const emitted: Array<{ id: string; action: string; secondaryMemoryId?: string; text: string }> =
      [];
    run.setProposalEmitter((proposal) => emitted.push(proposal));

    const items = Array.from({ length: 22 }, (_, index) => ({
      text: `Batch fact ${String.fromCharCode(97 + Math.floor(index / 26))}${String.fromCharCode(97 + (index % 26))}.`,
      reason: "User asked to store batch facts",
    }));
    const batch = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, { items });
    expect(batch.isError).toBe(false);
    expect(resultText(batch)).toContain("22 recorded, 0 failed");
    expect(emitted).toHaveLength(22);
    const proposalRows = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(and(eq(memoryProposals.userId, owner.id), eq(memoryProposals.status, "pending")))
      .all();
    expect(proposalRows).toHaveLength(22);
    const proposedAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.proposed")))
      .all();
    expect(proposedAudits).toHaveLength(22);

    const otherNote = await postNote(fixture, other, {
      title: "Other account note",
      body: "Other account secret.",
    });
    const pendingResult = await invokeTool(run, MEMORY_PENDING_PROPOSALS_TOOL_NAME, {});
    expect(pendingResult.isError).toBe(false);
    const pendingText = resultText(pendingResult);
    expect(pendingText).toContain("Pending memory proposals: 22");
    expect(pendingText).toContain(emitted[0]?.id ?? "missing");
    expect(pendingText).toContain("Batch fact aa.");
    expect(pendingText).not.toContain("Other account secret");

    const otherRun = otherMemoryRun(fixture, otherConversation.id, () => fixture.harness.clock.now);
    const otherPending = await invokeTool(otherRun, MEMORY_PENDING_PROPOSALS_TOOL_NAME, {});
    expect(resultText(otherPending)).toContain("Pending memory proposals: 0");
    expect(resultText(otherPending)).not.toContain("Batch fact aa.");
    void otherNote;

    const duplicatePending = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      text: "Batch fact aa.",
      reason: "Check duplicate signal",
    });
    expect(duplicatePending.isError).toBe(false);
    const duplicateText = resultText(duplicatePending);
    expect(duplicateText).toContain("Duplicate signal:");
    expect(duplicateText).toContain('"duplicate":true');
    expect(duplicateText).toContain('"proposedText":"Batch fact aa."');
    expect(duplicateText).toContain('"source":"pending_proposal"');
    expect(duplicateText).toContain('"text":"Batch fact aa."');

    const saved = await postMemory(fixture, owner, "The garden fence paint is sage green.");
    const duplicateSaved = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      text: "The garden fence paint is sage green.",
    });
    expect(duplicateSaved.isError).toBe(false);
    expect(resultText(duplicateSaved)).toContain('"duplicate":true');
    expect(resultText(duplicateSaved)).toContain('"source":"memory"');
    expect(resultText(duplicateSaved)).toContain(saved.id);
    expect(resultText(duplicateSaved)).toContain("The garden fence paint is sage green.");

    const blueProposal = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      text: "Talon's favorite color is blue.",
    });
    expect(blueProposal.isError).toBe(false);
    const blueProposalId = emitted.at(-1)?.id;
    const pendingConflict = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      text: "Talon's favorite color is red.",
    });
    expect(pendingConflict.isError).toBe(false);
    const conflictText = resultText(pendingConflict);
    expect(conflictText).toContain("Potential conflict with existing or pending memories");
    expect(conflictText).toContain("pending proposal");
    expect(conflictText).toContain(blueProposalId ?? "missing");
    expect(conflictText).toContain("Different value for the same field");

    const nearDuplicate = await postMemory(
      fixture,
      owner,
      "The garden fence paint should be sage green.",
    );
    const mergeResult = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      action: "merge",
      memoryId: saved.id,
      secondaryMemoryId: nearDuplicate.id,
      text: "The garden fence paint is sage green.",
      reason: "Merge duplicate memories",
    });
    expect(mergeResult.isError).toBe(false);
    const mergeProposal = emitted.at(-1);
    expect(mergeProposal).toMatchObject({
      action: "merge",
      targetMemoryId: saved.id,
      secondaryMemoryId: nearDuplicate.id,
      text: "The garden fence paint is sage green.",
    });
    if (!mergeProposal) throw new Error("Missing merge proposal");
    const mergeRow = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.id, mergeProposal.id))
      .get();
    expect(mergeRow).toMatchObject({
      action: "merge",
      targetMemoryId: saved.id,
      secondaryMemoryId: nearDuplicate.id,
    });

    const crossAccept = await requestAs(
      fixture.harness.app,
      other,
      `/api/memory-proposals/${mergeProposal.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(crossAccept.status).toBe(403);
    const accepted = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${mergeProposal.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(accepted.status).toBe(200);
    const acceptedBody = memoryProposalAcceptResponseSchema.parse(await accepted.json());
    expect(acceptedBody.memory).toMatchObject({
      id: saved.id,
      text: "The garden fence paint is sage green.",
      status: "active",
    });
    const allMemoriesAfter = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories")).json(),
    );
    expect(allMemoriesAfter.memories.find((memory) => memory.id === nearDuplicate.id)?.status).toBe(
      "superseded",
    );
    const mergeAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.merged")))
      .all();
    expect(mergeAudits).toHaveLength(1);
    expect(mergeAudits[0]).toMatchObject({ targetType: "memory", targetId: saved.id });
  });
});

describe("RC2 browse, read, and search tools", () => {
  it("browses memories and notes by scope, tag, and date with account isolation", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;
    fixture.harness.clock.now = new Date("2026-12-15T10:00:00.000Z");
    const first = await postMemory(fixture, owner, "First private memory.");
    fixture.harness.clock.now = new Date("2026-12-17T10:00:00.000Z");
    const second = await postMemory(fixture, owner, "Second private memory.");
    const otherMemory = await postMemory(fixture, other, "Other private memory.");

    const run = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
      now: () => fixture.harness.clock.now,
    });
    const scopeResult = await invokeTool(run, MEMORY_LIST_TOOL_NAME, {
      scope: "private",
      limit: 1,
    });
    expect(scopeResult.isError).toBe(false);
    expect(resultText(scopeResult)).toContain("Showing 1 of 2");
    expect(resultText(scopeResult)).toContain(first.id);
    expect(resultText(scopeResult)).toContain("offset 1");
    expect(resultText(scopeResult)).not.toContain(otherMemory.id);
    const secondPage = await invokeTool(run, MEMORY_LIST_TOOL_NAME, {
      scope: "private",
      limit: 1,
      offset: 1,
    });
    expect(resultText(secondPage)).toContain(second.id);
    const dateResult = await invokeTool(run, MEMORY_LIST_TOOL_NAME, {
      createdAfter: "2026-12-16T00:00:00.000Z",
    });
    expect(resultText(dateResult)).toContain(second.id);
    expect(resultText(dateResult)).not.toContain(first.id);
    const invalidDate = await invokeTool(run, MEMORY_LIST_TOOL_NAME, {
      createdAfter: "not-a-date",
    });
    expect(invalidDate.isError).toBe(true);
    expect(resultText(invalidDate)).toBe("Memory list filter is invalid");

    fixture.harness.clock.now = new Date("2026-12-15T10:00:00.000Z");
    const activeGarden = await postNote(fixture, owner, {
      title: "Garden plan",
      body: "Plant tomatoes.",
      tags: ["garden"],
    });
    fixture.harness.clock.now = new Date("2026-12-17T10:00:00.000Z");
    const staleHome = await postNote(fixture, owner, {
      title: "Bins schedule",
      body: "Bins go out Tuesday.",
      tags: ["home"],
      status: "stale",
    });
    const archivedGarden = await postNote(fixture, owner, {
      title: "Old garden ideas",
      body: "Plant lettuce.",
      tags: ["garden"],
      status: "archived",
    });
    const otherNote = await postNote(fixture, other, {
      title: "Other garden plan",
      body: "Other account garden secret.",
      tags: ["garden"],
    });
    const noteRun = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
    });
    const activeList = await invokeTool(noteRun, NOTE_LIST_TOOL_NAME, {});
    expect(activeList.isError).toBe(false);
    expect(resultText(activeList)).toContain(activeGarden.id);
    expect(resultText(activeList)).toContain("Garden plan");
    expect(resultText(activeList)).toContain("Tags: garden");
    expect(resultText(activeList)).not.toContain(staleHome.id);
    expect(resultText(activeList)).not.toContain(archivedGarden.id);
    expect(resultText(activeList)).not.toContain(otherNote.id);
    const gardenAll = await invokeTool(noteRun, NOTE_LIST_TOOL_NAME, {
      tag: "garden",
      status: "all",
    });
    expect(resultText(gardenAll)).toContain(activeGarden.id);
    expect(resultText(gardenAll)).toContain(archivedGarden.id);
    expect(resultText(gardenAll)).not.toContain(staleHome.id);
    const staleList = await invokeTool(noteRun, NOTE_LIST_TOOL_NAME, { status: "stale" });
    expect(resultText(staleList)).toContain(staleHome.id);
    const dateList = await invokeTool(noteRun, NOTE_LIST_TOOL_NAME, {
      status: "all",
      updatedAfter: "2026-12-16T00:00:00.000Z",
    });
    expect(resultText(dateList)).toContain(staleHome.id);
    expect(resultText(dateList)).toContain(archivedGarden.id);
    expect(resultText(dateList)).not.toContain(activeGarden.id);
    const invalidNoteList = await invokeTool(noteRun, NOTE_LIST_TOOL_NAME, {
      updatedBefore: "nope",
    });
    expect(invalidNoteList.isError).toBe(true);
  });

  it("reads full note bodies with a content hash and shares one citation sequence across sources", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const longBody = `${"A".repeat(5000)} END`;
    const longNote = await postNote(fixture, owner, {
      title: "Long note",
      body: longBody,
      tags: ["long"],
    });
    const noteRun = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
    });
    const read = await invokeTool(noteRun, NOTE_READ_TOOL_NAME, { id: longNote.id });
    expect(read.isError).toBe(false);
    const readText = resultText(read);
    expect(readText).toContain("END");
    expect(readText).not.toContain("Body truncated at");
    expect(readText).toContain(
      `Content hash: sha256:${createHash("sha256").update(longBody, "utf8").digest("hex")}`,
    );
    const readList = await invokeTool(noteRun, NOTE_LIST_TOOL_NAME, { tag: "long" });
    expect(resultText(readList)).toContain(
      `Content hash: sha256:${createHash("sha256").update(longBody, "utf8").digest("hex")}`,
    );
  });

  it("raises default search limits and shares one citation sequence across memory, note, and web", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    for (let index = 1; index <= 8; index += 1) {
      await postMemory(fixture, owner, `Paint memory sample ${String.fromCharCode(96 + index)}.`);
      await postNote(fixture, owner, {
        title: `Paint note sample ${String.fromCharCode(96 + index)}`,
        body: `Paint note body ${String.fromCharCode(96 + index)}.`,
      });
    }
    const allocator = createCitationIndexAllocator();
    const memoryRun = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
      citationAllocator: allocator,
    });
    const noteRun = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
      citationAllocator: allocator,
    });
    const webRun = createWebTools({
      db: fixture.harness.db.db,
      credentialConfig: testCredentialConfig(),
      searchConfig: testSearchConfig({
        provider: "searxng",
        baseUrl: "https://search.example.test",
      }),
      userId: owner.id,
      citationAllocator: allocator,
      searchClient: async () => [
        {
          title: "Web paint result",
          url: "https://example.com/paint",
          snippet: "Paint sample.",
        },
      ],
    });

    const memorySearch = await invokeTool(memoryRun, MEMORY_SEARCH_TOOL_NAME, { query: "paint" });
    expect(memorySearch.isError).toBe(false);
    expect(memoryRun.citations()).toHaveLength(8);
    const noteSearch = await invokeTool(noteRun, NOTE_SEARCH_TOOL_NAME, { query: "paint" });
    expect(noteSearch.isError).toBe(false);
    expect(noteRun.citations()).toHaveLength(8);
    const webSearch = await invokeTool(webRun, WEB_SEARCH_TOOL_NAME, { query: "paint" });
    expect(webSearch.isError).toBe(false);
    const allCitations = [...memoryRun.citations(), ...noteRun.citations(), ...webRun.citations()];
    const indexes = allCitations.map((citation) => citation.index).sort((a, b) => a - b);
    expect(indexes).toEqual(Array.from({ length: 17 }, (_, index) => index + 1));
    expect(new Set(allCitations.map((citation) => citation.id)).size).toBe(17);
    expect(webRun.citations()[0]?.index).toBe(17);
  });
});

describe("RC2 rename chat tool", () => {
  it("renames a conversation, audits it, and isolates other accounts", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const owner = fixture.owner;
    const other = fixture.other;
    const conversation = await createConversation(fixture, owner);
    const run = createChatTools({
      db: fixture.harness.db.db,
      userId: owner.id,
      conversationId: conversation.id,
      now: () => fixture.harness.clock.now,
    });
    const emitted: string[] = [];
    run.setRenamedEmitter((title) => emitted.push(title));
    expect(run.tools.map((tool) => tool.name)).toContain(RENAME_CHAT_TOOL_NAME);

    const invalid = await invokeTool(run, RENAME_CHAT_TOOL_NAME, { title: "   " });
    expect(invalid.isError).toBe(true);
    expect(resultText(invalid)).toBe("Conversation title is invalid");

    const renamed = await invokeTool(run, RENAME_CHAT_TOOL_NAME, {
      title: "  Garden   fence plan  ",
    });
    expect(renamed.isError).toBe(false);
    expect(resultText(renamed)).toContain("Garden fence plan");
    expect(emitted).toEqual(["Garden fence plan"]);
    const listed = conversationSchema.parse(
      await (
        await requestAs(fixture.harness.app, owner, `/api/conversations/${conversation.id}`)
      ).json(),
    );
    expect(listed.title).toBe("Garden fence plan");
    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "conversation.renamed")))
      .all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      targetType: "conversation",
      targetId: conversation.id,
    });

    const otherRun = createChatTools({
      db: fixture.harness.db.db,
      userId: other.id,
      conversationId: conversation.id,
      now: () => fixture.harness.clock.now,
    });
    const cross = await invokeTool(otherRun, RENAME_CHAT_TOOL_NAME, { title: "Hijacked title" });
    expect(cross.isError).toBe(true);
    expect(resultText(cross)).toBe("Conversation not found");
    const unchanged = conversationSchema.parse(
      await (
        await requestAs(fixture.harness.app, owner, `/api/conversations/${conversation.id}`)
      ).json(),
    );
    expect(unchanged.title).toBe("Garden fence plan");
    expect(
      fixture.harness.db.db
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.userId, other.id), eq(auditEvents.action, "conversation.renamed")),
        )
        .all(),
    ).toHaveLength(0);
  });
});

describe("RC3 proposal lifecycle and queue", () => {
  it("supersedes and withdraws pending proposals atomically with audits and closure events", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const owner = fixture.owner;
    const other = fixture.other;
    const memory = await postMemory(fixture, owner, "The garden gate is oak.");
    const ownerConversation = await createConversation(fixture, owner);
    const otherConversation = await createConversation(fixture, other);
    const run = ownerMemoryRun(fixture, ownerConversation.id, () => fixture.harness.clock.now);
    const otherRun = otherMemoryRun(fixture, otherConversation.id, () => fixture.harness.clock.now);
    const noteRun = ownerNoteRun(fixture, ownerConversation.id, () => fixture.harness.clock.now);
    const note = await postNote(fixture, owner, { title: "Gate plan", body: "Paint the gate." });
    const closures: Array<{
      kind: "memory" | "note";
      proposalId: string;
      status: "withdrawn" | "superseded";
      replacementId?: string;
    }> = [];
    run.setProposalClosedEmitter((closure) => closures.push(closure));
    noteRun.setProposalClosedEmitter((closure) => closures.push(closure));

    const oldMemory = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      text: "The garden gate is pine.",
    });
    const oldMemoryId = (oldMemory.details as { id: string }).id;
    expect((oldMemory.details as { reviewPath: string }).reviewPath).toBe(
      `/proposals?kind=memory&id=${encodeURIComponent(oldMemoryId)}`,
    );
    const replacement = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      text: "The garden gate is oak.",
      supersedesProposalId: oldMemoryId,
    });
    expect(replacement.isError).toBe(false);
    const replacementId = (replacement.details as { id: string }).id;
    expect(replacement.details).toMatchObject({
      supersedesProposalId: oldMemoryId,
      kind: "memory",
    });
    const oldRow = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.id, oldMemoryId))
      .get();
    expect(oldRow?.status).toBe("superseded");
    const replacementRow = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.id, replacementId))
      .get();
    expect(replacementRow?.status).toBe("pending");
    const supersedeAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.proposal_superseded")),
      )
      .all();
    expect(supersedeAudits).toHaveLength(1);
    expect(supersedeAudits[0]).toMatchObject({
      targetType: "memory_proposal",
      targetId: oldMemoryId,
    });
    expect(JSON.parse(supersedeAudits[0]?.metadataJson ?? "{}")).toEqual({
      replacementId,
    });
    expect(closures.at(-1)).toEqual({
      kind: "memory",
      proposalId: oldMemoryId,
      status: "superseded",
      replacementId,
    });

    // Target mismatch and foreign replacement leave the old proposal pending.
    const wrongTarget = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      action: "update",
      memoryId: memory.id,
      text: "The garden gate is cedar.",
      supersedesProposalId: replacementId,
    });
    expect(wrongTarget.isError).toBe(true);
    expect(resultText(wrongTarget)).toContain("target does not match");
    expect(
      fixture.harness.db.db
        .select()
        .from(memoryProposals)
        .where(eq(memoryProposals.id, replacementId))
        .get()?.status,
    ).toBe("pending");

    const foreignProposal = await invokeTool(otherRun, MEMORY_PROPOSE_TOOL_NAME, {
      text: "Other account fact.",
    });
    const foreignId = (foreignProposal.details as { id: string }).id;
    const foreignSupersede = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      text: "Trying to replace foreign.",
      supersedesProposalId: foreignId,
    });
    expect(foreignSupersede.isError).toBe(true);
    expect(resultText(foreignSupersede)).toBe("Superseding memory proposal not found");
    expect(
      fixture.harness.db.db
        .select()
        .from(memoryProposals)
        .where(eq(memoryProposals.id, foreignId))
        .get()?.status,
    ).toBe("pending");

    const withdrawn = await invokeTool(run, MEMORY_PENDING_PROPOSAL_WITHDRAW_TOOL_NAME, {
      kind: "memory",
      proposalId: replacementId,
    });
    expect(withdrawn.isError).toBe(false);
    expect(withdrawn.details).toMatchObject({
      kind: "memory",
      proposalId: replacementId,
      status: "withdrawn",
    });
    expect(
      fixture.harness.db.db
        .select()
        .from(memoryProposals)
        .where(eq(memoryProposals.id, replacementId))
        .get()?.status,
    ).toBe("withdrawn");
    const withdrawAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.proposal_withdrawn")),
      )
      .all();
    expect(withdrawAudits).toHaveLength(1);
    expect(withdrawAudits[0]).toMatchObject({
      targetType: "memory_proposal",
      targetId: replacementId,
    });
    expect(closures.at(-1)).toEqual({
      kind: "memory",
      proposalId: replacementId,
      status: "withdrawn",
    });
    const secondWithdraw = await invokeTool(run, MEMORY_PENDING_PROPOSAL_WITHDRAW_TOOL_NAME, {
      kind: "memory",
      proposalId: replacementId,
    });
    expect(secondWithdraw.isError).toBe(true);
    expect(resultText(secondWithdraw)).toBe("Proposal already resolved");
    const foreignWithdraw = await invokeTool(run, MEMORY_PENDING_PROPOSAL_WITHDRAW_TOOL_NAME, {
      kind: "memory",
      proposalId: foreignId,
    });
    expect(foreignWithdraw.isError).toBe(true);
    expect(resultText(foreignWithdraw)).toBe("Proposal not found");
    const withdrawnAccept = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${replacementId}/accept`,
      { method: "POST", body: {} },
    );
    expect(withdrawnAccept.status).toBe(409);

    // Note proposal supersession and withdrawal.
    const oldNote = await invokeTool(noteRun, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: note.id,
      body: "Paint the gate blue.",
    });
    const oldNoteId = (oldNote.details as { id: string }).id;
    const newNote = await invokeTool(noteRun, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: note.id,
      body: "Paint the gate green.",
      supersedesProposalId: oldNoteId,
    });
    expect(newNote.isError).toBe(false);
    const newNoteId = (newNote.details as { id: string }).id;
    expect(
      fixture.harness.db.db
        .select()
        .from(noteProposals)
        .where(eq(noteProposals.id, oldNoteId))
        .get()?.status,
    ).toBe("superseded");
    expect(closures.at(-1)).toEqual({
      kind: "note",
      proposalId: oldNoteId,
      status: "superseded",
      replacementId: newNoteId,
    });
    const noteSupersedeAudit = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "note.proposal_superseded")),
      )
      .get();
    expect(noteSupersedeAudit).toMatchObject({
      targetType: "note_proposal",
      targetId: oldNoteId,
    });
    expect(JSON.parse(noteSupersedeAudit?.metadataJson ?? "{}")).toEqual({
      replacementId: newNoteId,
    });
    const crossTarget = await invokeTool(noteRun, NOTE_WRITE_TOOL_NAME, {
      action: "create",
      title: "Wrong target",
      body: "Wrong target body.",
      supersedesProposalId: newNoteId,
    });
    expect(crossTarget.isError).toBe(true);
    expect(resultText(crossTarget)).toContain("target does not match");
    const withdrawNote = await invokeTool(run, MEMORY_PENDING_PROPOSAL_WITHDRAW_TOOL_NAME, {
      kind: "note",
      proposalId: newNoteId,
    });
    expect(withdrawNote.isError).toBe(false);
    expect(
      fixture.harness.db.db
        .select()
        .from(noteProposals)
        .where(eq(noteProposals.id, newNoteId))
        .get()?.status,
    ).toBe("withdrawn");
    expect(
      fixture.harness.db.db
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "note.proposal_withdrawn")),
        )
        .all(),
    ).toHaveLength(1);
    const noteAfterWithdraw = noteSchema.parse(
      await (await requestAs(fixture.harness.app, owner, `/api/notes/${note.id}`)).json(),
    );
    expect(noteAfterWithdraw.body).toBe("Paint the gate.");

    // Controlled accept-versus-withdraw race: one wins and the other is rejected.
    const raceProposal = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      action: "update",
      memoryId: memory.id,
      text: "The garden gate is teak.",
    });
    const raceId = (raceProposal.details as { id: string }).id;
    const [acceptResponse, withdrawResult] = await Promise.all([
      requestAs(fixture.harness.app, owner, `/api/memory-proposals/${raceId}/accept`, {
        method: "POST",
        body: {},
      }),
      invokeTool(run, MEMORY_PENDING_PROPOSAL_WITHDRAW_TOOL_NAME, {
        kind: "memory",
        proposalId: raceId,
      }),
    ]);
    const raceRow = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.id, raceId))
      .get();
    expect(["accepted", "withdrawn"]).toContain(raceRow?.status);
    const acceptWon = acceptResponse.status === 200;
    const withdrawWon = withdrawResult.isError === false;
    expect(acceptWon).not.toBe(withdrawWon);
    if (acceptWon) {
      expect(withdrawResult.isError).toBe(true);
      expect(raceRow?.status).toBe("accepted");
    } else {
      expect(acceptResponse.status).toBe(409);
      expect(withdrawResult.isError).toBe(false);
      expect(raceRow?.status).toBe("withdrawn");
    }
  });

  it("serves the account-scoped pending proposal queue with cursors, filters, and deep links", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;
    const ownerConversation = await createConversation(fixture, owner);
    const ownerConversationTwo = await createConversation(fixture, owner);
    await createConversation(fixture, other);
    const note = await postNote(fixture, owner, { title: "Queue note", body: "Queue body" });
    const run = ownerMemoryRun(fixture, ownerConversation.id, () => fixture.harness.clock.now);
    const noteRun = ownerNoteRun(fixture, ownerConversation.id, () => fixture.harness.clock.now);
    const otherConversation = await createConversation(fixture, other);
    const otherRun = otherMemoryRun(fixture, otherConversation.id, () => fixture.harness.clock.now);

    fixture.harness.clock.now = new Date("2026-12-19T10:00:00.000Z");
    const memoryProposal = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, { text: "Queue fact." });
    const memoryId = (memoryProposal.details as { id: string }).id;
    fixture.harness.clock.now = new Date("2026-12-19T10:01:00.000Z");
    const noteProposal = await invokeTool(noteRun, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: note.id,
      body: "Queue updated body.",
    });
    const noteId = (noteProposal.details as { id: string }).id;
    fixture.harness.clock.now = new Date("2026-12-19T10:02:00.000Z");
    const runTwo = ownerMemoryRun(
      fixture,
      ownerConversationTwo.id,
      () => fixture.harness.clock.now,
    );
    const secondMemory = await invokeTool(runTwo, MEMORY_PROPOSE_TOOL_NAME, {
      text: "Second chat fact.",
    });
    const secondMemoryId = (secondMemory.details as { id: string }).id;
    await invokeTool(otherRun, MEMORY_PROPOSE_TOOL_NAME, { text: "Other queue fact." });

    const page = await requestAs(fixture.harness.app, owner, "/api/proposals/pending?limit=2");
    expect(page.status).toBe(200);
    const parsed = pendingProposalsResponseSchema.parse(await page.json());
    expect(parsed.count).toBe(3);
    expect(parsed.items).toHaveLength(2);
    // Newest first: secondMemory (10:02), note (10:01), memory (10:00).
    expect(parsed.items.map((item) => item.proposal.id)).toEqual([secondMemoryId, noteId]);
    expect(parsed.nextCursor).not.toBeNull();
    const nextPage = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?limit=2&cursor=${encodeURIComponent(parsed.nextCursor ?? "")}`,
    );
    expect(nextPage.status).toBe(200);
    const nextParsed = pendingProposalsResponseSchema.parse(await nextPage.json());
    expect(nextParsed.items.map((item) => item.proposal.id)).toEqual([memoryId]);
    expect(nextParsed.nextCursor).toBeNull();

    const invalidCursor = await requestAs(
      fixture.harness.app,
      owner,
      "/api/proposals/pending?cursor=bad",
    );
    expect(invalidCursor.status).toBe(400);
    const invalidPair = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?id=${encodeURIComponent(memoryId)}`,
    );
    expect(invalidPair.status).toBe(400);
    const memoryOnly = await requestAs(
      fixture.harness.app,
      owner,
      "/api/proposals/pending?kind=memory",
    );
    expect(memoryOnly.status).toBe(200);
    const memoryOnlyParsed = pendingProposalsResponseSchema.parse(await memoryOnly.json());
    expect(memoryOnlyParsed.count).toBe(2);
    expect(memoryOnlyParsed.items.every((item) => item.kind === "memory")).toBe(true);
    expect(memoryOnlyParsed.items.map((item) => item.proposal.id)).toEqual([
      secondMemoryId,
      memoryId,
    ]);
    const noteOnly = await requestAs(
      fixture.harness.app,
      owner,
      "/api/proposals/pending?kind=note",
    );
    expect(noteOnly.status).toBe(200);
    const noteOnlyParsed = pendingProposalsResponseSchema.parse(await noteOnly.json());
    expect(noteOnlyParsed.count).toBe(1);
    expect(noteOnlyParsed.items.map((item) => item.proposal.id)).toEqual([noteId]);
    expect((await apiRequest(fixture.harness.app, "/api/proposals/pending")).status).toBe(401);

    const deep = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?limit=1&kind=memory&id=${encodeURIComponent(memoryId)}`,
    );
    expect(deep.status).toBe(200);
    const deepParsed = pendingProposalsResponseSchema.parse(await deep.json());
    expect(deepParsed.count).toBe(2);
    expect(deepParsed.items.map((item) => item.proposal.id)).toEqual([secondMemoryId]);
    expect(deepParsed.requestedItem?.proposal.id).toBe(memoryId);
    expect(deepParsed.requestedItem?.kind).toBe("memory");

    const filtered = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?conversationId=${encodeURIComponent(ownerConversationTwo.id)}`,
    );
    expect(filtered.status).toBe(200);
    const filteredParsed = pendingProposalsResponseSchema.parse(await filtered.json());
    expect(filteredParsed.count).toBe(3);
    expect(filteredParsed.items.map((item) => item.proposal.id)).toEqual([secondMemoryId]);

    const otherRow = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(
        eq(
          memoryProposals.id,
          fixture.harness.db.db
            .select()
            .from(memoryProposals)
            .all()
            .find((row) => row.userId === other.id)?.id ?? "",
        ),
      )
      .get();
    const foreignDeep = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?kind=memory&id=${encodeURIComponent(otherRow?.id ?? "")}`,
    );
    expect(foreignDeep.status).toBe(403);

    const incognitoResponse = await requestAs(fixture.harness.app, owner, "/api/conversations", {
      method: "POST",
      body: { title: "Private", incognito: true },
    });
    expect(incognitoResponse.status).toBe(201);
    const incognito = conversationSchema.parse(await incognitoResponse.json());
    const incognitoFilter = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?conversationId=${encodeURIComponent(incognito.id)}`,
    );
    expect(incognitoFilter.status).toBe(404);
    const foreignConversation = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?conversationId=${encodeURIComponent(otherConversation.id)}`,
    );
    expect(foreignConversation.status).toBe(403);
    // Tied timestamp + BINARY id order (locale would put "a-" before "Z-").
    const tiedAt = new Date("2026-12-19T10:10:00.000Z");
    fixture.harness.db.db
      .insert(memoryProposals)
      .values([
        {
          id: "a-tie-memory",
          userId: owner.id,
          conversationId: ownerConversation.id,
          sourceMessageId: null,
          action: "create",
          text: "tied a",
          status: "pending",
          createdAt: tiedAt,
          updatedAt: tiedAt,
        },
        {
          id: "Z-tie-memory",
          userId: owner.id,
          conversationId: ownerConversation.id,
          sourceMessageId: null,
          action: "create",
          text: "x".repeat(5000),
          status: "pending",
          createdAt: tiedAt,
          updatedAt: tiedAt,
        },
        {
          id: "closed-memory",
          userId: owner.id,
          conversationId: ownerConversation.id,
          sourceMessageId: null,
          action: "create",
          text: "closed",
          status: "accepted",
          createdAt: tiedAt,
          updatedAt: tiedAt,
        },
        {
          id: "foreign-memory",
          userId: other.id,
          conversationId: otherConversation.id,
          sourceMessageId: null,
          action: "create",
          text: "foreign",
          status: "pending",
          createdAt: tiedAt,
          updatedAt: tiedAt,
        },
      ])
      .run();
    fixture.harness.db.db
      .insert(noteProposals)
      .values([
        {
          id: "A-tie-note",
          userId: owner.id,
          conversationId: ownerConversation.id,
          sourceMessageId: null,
          action: "create",
          title: "Tied note",
          body: "tied note body",
          tagsJson: "[]",
          status: "pending",
          createdAt: tiedAt,
          updatedAt: tiedAt,
        },
      ])
      .run();
    const expectedOrder = [
      "Z-tie-memory",
      "a-tie-memory",
      "A-tie-note",
      secondMemoryId,
      noteId,
      memoryId,
    ];
    const seenIds: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i += 1) {
      const res = await requestAs(
        fixture.harness.app,
        owner,
        `/api/proposals/pending?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      expect(res.status).toBe(200);
      const parsed = pendingProposalsResponseSchema.parse(await res.json());
      expect(parsed.memoryCount).toBe(4);
      expect(parsed.noteCount).toBe(2);
      expect(parsed.count).toBe(6);
      if (parsed.items.length === 0) break;
      seenIds.push(parsed.items[0]?.proposal.id ?? "");
      cursor = parsed.nextCursor;
      if (!cursor) break;
    }
    expect(seenIds).toEqual(expectedOrder);
    expect(new Set(seenIds).size).toBe(seenIds.length);
    // Non-second-aligned cursor (ms +500): tied rows are older by real-second comparison.
    const fractional = Buffer.from(
      JSON.stringify({ createdAt: tiedAt.getTime() + 500, kind: "note", id: "A-tie-note" }),
      "utf8",
    ).toString("base64url");
    const fracRes = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?limit=1&cursor=${encodeURIComponent(fractional)}`,
    );
    expect(fracRes.status).toBe(200);
    const fracParsed = pendingProposalsResponseSchema.parse(await fracRes.json());
    expect(fracParsed.items.map((item) => item.proposal.id)).toEqual(["Z-tie-memory"]);
    // Counts endpoint + conversation filter independence.
    const countsRes = await requestAs(fixture.harness.app, owner, "/api/proposals/pending/counts");
    expect(countsRes.status).toBe(200);
    expect(await countsRes.json()).toEqual({ memoryCount: 4, noteCount: 2 });
    expect((await apiRequest(fixture.harness.app, "/api/proposals/pending/counts")).status).toBe(
      401,
    );
    const convRes = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?conversationId=${encodeURIComponent(ownerConversation.id)}`,
    );
    const convParsed = pendingProposalsResponseSchema.parse(await convRes.json());
    expect(convParsed.count).toBe(6);
    expect(convParsed.memoryCount).toBe(4);
    // Invalid-action row as sentinel: counts must not deserialize it.
    const invalidAt = new Date("2026-12-19T10:09:00.000Z");
    fixture.harness.db.db
      .insert(memoryProposals)
      .values({
        id: "invalid-action-row",
        userId: owner.id,
        conversationId: ownerConversation.id,
        sourceMessageId: null,
        action: "bogus",
        text: "bad",
        status: "pending",
        createdAt: invalidAt,
        updatedAt: invalidAt,
      })
      .run();
    const countsAfterInvalid = await requestAs(
      fixture.harness.app,
      owner,
      "/api/proposals/pending/counts",
    );
    expect(countsAfterInvalid.status).toBe(200);
    expect(await countsAfterInvalid.json()).toEqual({ memoryCount: 5, noteCount: 2 });
    const firstAfterInvalid = await requestAs(
      fixture.harness.app,
      owner,
      "/api/proposals/pending?limit=3",
    );
    expect(firstAfterInvalid.status).toBe(200);
    expect(
      pendingProposalsResponseSchema
        .parse(await firstAfterInvalid.json())
        .items.map((item) => item.proposal.id),
    ).toEqual(["Z-tie-memory", "a-tie-memory", "A-tie-note"]);
    // Remove invalid row so later assertions in this test are unaffected.
    fixture.harness.db.db
      .delete(memoryProposals)
      .where(eq(memoryProposals.id, "invalid-action-row"))
      .run();
    // Ordered indexes, no temp sort, for both scopes.
    const explain = (sqlText: string, ...params: string[]) =>
      (
        fixture.harness.db.sqlite.prepare(`EXPLAIN QUERY PLAN ${sqlText}`).all(...params) as Array<{
          detail: string;
        }>
      ).map((row) => row.detail);
    const accountPlan = explain(
      `SELECT * FROM memory_proposals WHERE user_id = ? AND status = 'pending' ORDER BY "created_at" DESC, id ASC LIMIT 2`,
      owner.id,
    ).join("\n");
    expect(accountPlan).toContain("memory_proposals_user_status_idx");
    expect(accountPlan).not.toContain("USE TEMP B-TREE");
    const convPlan = explain(
      `SELECT * FROM memory_proposals WHERE conversation_id = ? AND user_id = ? AND status = 'pending' ORDER BY "created_at" DESC, id ASC LIMIT 2`,
      ownerConversation.id,
      owner.id,
    ).join("\n");
    expect(convPlan).toContain("memory_proposals_conversation_idx");
    expect(convPlan).not.toContain("USE TEMP B-TREE");

    fixture.harness.db.db
      .delete(memoryProposals)
      .where(eq(memoryProposals.id, "Z-tie-memory"))
      .run();
    fixture.harness.db.db
      .delete(memoryProposals)
      .where(eq(memoryProposals.id, "a-tie-memory"))
      .run();
    fixture.harness.db.db
      .delete(memoryProposals)
      .where(eq(memoryProposals.id, "closed-memory"))
      .run();
    fixture.harness.db.db
      .delete(memoryProposals)
      .where(eq(memoryProposals.id, "foreign-memory"))
      .run();
    fixture.harness.db.db.delete(noteProposals).where(eq(noteProposals.id, "A-tie-note")).run();
    // Withdraw one, then deep-link it: requestedItem is null but queue remains usable.
    const withdraw = await invokeTool(run, MEMORY_PENDING_PROPOSAL_WITHDRAW_TOOL_NAME, {
      kind: "memory",
      proposalId: memoryId,
    });
    expect(withdraw.isError).toBe(false);
    const noLongerPending = await requestAs(
      fixture.harness.app,
      owner,
      `/api/proposals/pending?kind=memory&id=${encodeURIComponent(memoryId)}`,
    );
    expect(noLongerPending.status).toBe(200);
    expect(
      pendingProposalsResponseSchema.parse(await noLongerPending.json()).requestedItem,
    ).toBeNull();

    // pending_proposals_list paging, age, review path, and preview truncation.
    const longBody = `${"Preview text ".repeat(200)}END`;
    const longNote = await postNote(fixture, owner, {
      title: "Long proposal note",
      body: "Start.",
    });
    fixture.harness.clock.now = new Date("2026-12-19T10:04:00.000Z");
    const longProposal = await invokeTool(noteRun, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: longNote.id,
      body: longBody,
    });
    expect(longProposal.isError).toBe(false);
    const longProposalId = (longProposal.details as { id: string }).id;
    fixture.harness.clock.now = new Date("2026-12-19T10:05:00.000Z");
    const list = await invokeTool(run, MEMORY_PENDING_PROPOSALS_TOOL_NAME, {
      limit: 1,
      resurface: true,
    });
    expect(list.isError).toBe(false);
    const details = list.details as {
      count: number;
      resurface: boolean;
      nextCursor: string | null;
      items: Array<{
        id: string;
        kind: string;
        action: string;
        target: string;
        text: string;
        preview?: string;
        createdAt: string;
        ageSeconds: number;
        reviewPath: string;
      }>;
    };
    expect(details.count).toBe(3);
    expect(details.resurface).toBe(true);
    expect(details.nextCursor).not.toBeNull();
    expect(details.items).toHaveLength(1);
    const longItem = details.items[0];
    expect(longItem?.kind).toBe("note");
    expect(longItem?.reviewPath).toBe(
      `/proposals?kind=note&id=${encodeURIComponent(longProposalId)}`,
    );
    expect(longItem?.ageSeconds).toBeGreaterThanOrEqual(0);
    expect((longItem?.preview ?? "").length).toBeLessThanOrEqual(1000);
    expect(resultText(list)).toContain("ageSeconds");
    expect(resultText(list)).toContain(longItem?.reviewPath ?? "missing");
    const listPageTwo = await invokeTool(run, MEMORY_PENDING_PROPOSALS_TOOL_NAME, {
      limit: 1,
      cursor: details.nextCursor ?? "",
    });
    expect(listPageTwo.isError).toBe(false);
    expect((listPageTwo.details as { items: unknown[] }).items).toHaveLength(1);
    const badCursor = await invokeTool(run, MEMORY_PENDING_PROPOSALS_TOOL_NAME, {
      cursor: "not-a-cursor",
    });
    expect(badCursor.isError).toBe(true);
    // Exact lookup by ID returns the full proposed note body beyond page 1.
    const lookup = await invokeTool(run, MEMORY_PENDING_PROPOSALS_TOOL_NAME, {
      proposalId: longProposalId,
    });
    expect(lookup.isError).toBe(false);
    const lookupDetails = lookup.details as {
      items: Array<{ id: string; kind: string; body?: string; tags?: string[] }>;
    };
    expect(lookupDetails.items).toHaveLength(1);
    expect(lookupDetails.items[0]?.kind).toBe("note");
    expect(lookupDetails.items[0]?.body).toContain("END");
    expect(resultText(lookup)).toContain(longBody);
    const wrongKind = await invokeTool(run, MEMORY_PENDING_PROPOSALS_TOOL_NAME, {
      proposalId: longProposalId,
      kind: "memory",
    });
    expect(wrongKind.isError).toBe(true);
    expect(resultText(wrongKind)).toContain("Proposal not found");
    const missing = await invokeTool(run, MEMORY_PENDING_PROPOSALS_TOOL_NAME, {
      proposalId: "no-such-proposal",
    });
    expect(missing.isError).toBe(true);
    expect(resultText(missing)).toContain("Proposal not found");
    const mixedLookup = await invokeTool(run, MEMORY_PENDING_PROPOSALS_TOOL_NAME, {
      proposalId: longProposalId,
      limit: 1,
    });
    expect(mixedLookup.isError).toBe(true);
    expect(resultText(mixedLookup)).toContain("Invalid pending proposal lookup");
    const kindAlone = await invokeTool(run, MEMORY_PENDING_PROPOSALS_TOOL_NAME, { kind: "note" });
    expect(kindAlone.isError).toBe(true);
    expect(resultText(kindAlone)).toContain("Invalid pending proposal lookup");
    // memory_propose rejects mixing top-level fields with items before any write.
    const mixedPropose = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      action: "create",
      text: "Mixed top level text",
      items: [{ action: "create", text: "Mixed item text" }],
    });
    expect(mixedPropose.isError).toBe(true);
    expect(resultText(mixedPropose)).toContain(
      "Use either top-level proposal fields or items, not both.",
    );
  });
});

describe("RC3 saved chat tools", () => {
  it("searches and reads only owned saved chats with dates, snippets, paging, and limits", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-18T09:00:00.000Z");
    const owner = fixture.owner;
    const other = fixture.other;
    const ownerConv = await createConversation(fixture, owner, { title: "Garden plans" });
    const archivedConv = await createConversation(fixture, owner, { title: "Orchard notes" });
    const emptyConv = await createConversation(fixture, owner, { title: "Empty orchard reminder" });
    const otherConv = await createConversation(fixture, other, { title: "Other orchard" });
    const archivedResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${archivedConv.id}`,
      { method: "PATCH", body: { archived: true } },
    );
    expect(archivedResponse.status).toBe(200);

    const insertMessage = (
      conversationId: string,
      userId: string,
      role: "user" | "assistant",
      content: string,
      createdAt: string,
      sequence: number,
      status = "complete",
    ) => {
      fixture.harness.db.db
        .insert(messagesTable)
        .values({
          id: randomUUID(),
          conversationId,
          userId,
          role,
          content,
          status,
          model: null,
          sequence,
          createdAt: new Date(createdAt),
          updatedAt: new Date(createdAt),
        })
        .run();
    };
    const orchardBody = `Before planting, check the orchard rows. ${"context ".repeat(30)}The orchard needs pruning in spring.`;
    insertMessage(
      ownerConv.id,
      owner.id,
      "user",
      "We planted apple trees by the orchard.",
      "2026-12-18T10:00:00.000Z",
      1,
    );
    insertMessage(ownerConv.id, owner.id, "assistant", orchardBody, "2026-12-18T10:01:00.000Z", 2);
    insertMessage(
      ownerConv.id,
      owner.id,
      "assistant",
      "streaming orchard message",
      "2026-12-18T10:02:00.000Z",
      3,
      "streaming",
    );
    insertMessage(
      archivedConv.id,
      owner.id,
      "user",
      "Archived orchard note body.",
      "2026-12-17T10:00:00.000Z",
      1,
    );
    insertMessage(
      otherConv.id,
      other.id,
      "user",
      "Other account orchard secret.",
      "2026-12-18T10:00:00.000Z",
      1,
    );
    // Update conversation activity timestamps for date-boundary checks.
    fixture.harness.db.db
      .update(conversations)
      .set({ updatedAt: new Date("2026-12-18T10:01:00.000Z") })
      .where(eq(conversations.id, ownerConv.id))
      .run();
    fixture.harness.db.db
      .update(conversations)
      .set({ updatedAt: new Date("2026-12-17T10:00:00.000Z") })
      .where(eq(conversations.id, archivedConv.id))
      .run();
    fixture.harness.db.db
      .update(conversations)
      .set({ updatedAt: new Date("2026-12-16T10:00:00.000Z") })
      .where(eq(conversations.id, emptyConv.id))
      .run();
    fixture.harness.db.db
      .update(conversations)
      .set({ updatedAt: new Date("2026-12-19T10:00:00.000Z") })
      .where(eq(conversations.id, otherConv.id))
      .run();

    // Legacy incognito row stored in SQLite must stay invisible.
    const legacyIncognitoId = randomUUID();
    const legacyTime = new Date("2026-12-19T11:00:00.000Z");
    fixture.harness.db.db
      .insert(conversations)
      .values({
        id: legacyIncognitoId,
        userId: owner.id,
        title: "Legacy incognito orchard",
        incognito: true,
        createdAt: legacyTime,
        updatedAt: legacyTime,
      })
      .run();
    insertMessage(
      legacyIncognitoId,
      owner.id,
      "user",
      "Legacy incognito orchard text.",
      "2026-12-19T11:00:00.000Z",
      1,
    );
    const ephemeralResponse = await requestAs(fixture.harness.app, owner, "/api/conversations", {
      method: "POST",
      body: { title: "Ephemeral orchard", incognito: true },
    });
    expect(ephemeralResponse.status).toBe(201);
    const ephemeral = conversationSchema.parse(await ephemeralResponse.json());

    const run = createChatTools({
      db: fixture.harness.db.db,
      userId: owner.id,
      conversationId: ownerConv.id,
      now: () => fixture.harness.clock.now,
    });
    const search = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {
      query: "orchard",
      limit: 1,
    });
    expect(search.isError).toBe(false);
    const searchDetails = search.details as {
      items: Array<{
        conversationId: string;
        title: string;
        updatedAt: string;
        snippet: string;
        messageId?: string;
        url: string;
      }>;
      nextCursor: string | null;
    };
    expect(searchDetails.items).toHaveLength(1);
    expect(searchDetails.nextCursor).not.toBeNull();
    const firstItem = searchDetails.items[0];
    expect(firstItem?.conversationId).toBe(ownerConv.id);
    expect(firstItem?.snippet).toContain("orchard");
    expect((firstItem?.snippet ?? "").length).toBeLessThanOrEqual(240);
    expect(firstItem?.messageId).toBeTruthy();
    expect(firstItem?.url).toBe(
      `/?conversation=${encodeURIComponent(ownerConv.id)}&message=${encodeURIComponent(firstItem?.messageId ?? "")}`,
    );
    const searchAll = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, { query: "orchard" });
    const allDetails = searchAll.details as typeof searchDetails;
    const conversationIds = allDetails.items.map((item) => item.conversationId);
    expect(conversationIds).toContain(ownerConv.id);
    expect(conversationIds).toContain(archivedConv.id);
    expect(conversationIds).toContain(emptyConv.id);
    expect(conversationIds).not.toContain(otherConv.id);
    expect(conversationIds).not.toContain(legacyIncognitoId);
    expect(conversationIds).not.toContain(ephemeral.id);
    expect(resultText(searchAll)).toContain("Last activity:");
    expect(resultText(searchAll)).not.toContain("Other account orchard secret");
    expect(resultText(searchAll)).not.toContain("Legacy incognito orchard");
    // Newest first, stable cursor page two matches remainder.
    expect((allDetails.items[0]?.updatedAt ?? "") >= (allDetails.items[1]?.updatedAt ?? "")).toBe(
      true,
    );
    const secondPage = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {
      query: "orchard",
      limit: 1,
      cursor: searchDetails.nextCursor ?? "",
    });
    expect(secondPage.isError).toBe(false);
    expect((secondPage.details as typeof searchDetails).items).toHaveLength(1);

    // Title-only match uses title or latest visible message without messageId.
    const titleOnly = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {
      query: "Empty orchard",
    });
    const titleItem = (titleOnly.details as typeof searchDetails).items.find(
      (item) => item.conversationId === emptyConv.id,
    );
    expect(titleItem).toBeDefined();
    expect(titleItem?.messageId).toBeUndefined();
    expect(titleItem?.url).toBe(`/?conversation=${encodeURIComponent(emptyConv.id)}`);

    // Date bounds: date-only UTC midnight, after inclusive, before exclusive.
    const dated = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {
      after: "2026-12-18",
      before: "2026-12-19",
    });
    const datedIds = (dated.details as typeof searchDetails).items.map(
      (item) => item.conversationId,
    );
    expect(datedIds).toContain(ownerConv.id);
    expect(datedIds).not.toContain(archivedConv.id);
    expect(datedIds).not.toContain(emptyConv.id);
    const exact = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {
      after: "2026-12-18T10:01:00.000Z",
      before: "2026-12-18T10:02:00.000Z",
    });
    expect(
      (exact.details as typeof searchDetails).items.map((item) => item.conversationId),
    ).toEqual([ownerConv.id]);
    const inverted = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {
      after: "2026-12-19",
      before: "2026-12-18",
    });
    expect(inverted.isError).toBe(true);
    const badDate = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {
      after: "2026-02-30",
    });
    expect(badDate.isError).toBe(true);
    const malformedDate = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {
      before: "2026-12-18T10:00:00+01:00",
    });
    expect(malformedDate.isError).toBe(true);
    const noCriteria = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {});
    expect(noCriteria.isError).toBe(true);
    const badCursor = await invokeTool(run, CONVERSATION_SEARCH_TOOL_NAME, {
      query: "orchard",
      cursor: "not-a-cursor",
    });
    expect(badCursor.isError).toBe(true);

    // Read returns chronological messages within a newest-first page and does not update activity.
    const readBefore = fixture.harness.db.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, ownerConv.id))
      .get();
    const read = await invokeTool(run, CONVERSATION_READ_TOOL_NAME, {
      conversationId: ownerConv.id,
      limit: 1,
    });
    expect(read.isError).toBe(false);
    const readDetails = read.details as {
      title: string;
      messages: Array<{
        id: string;
        role: string;
        content: string;
        createdAt: string;
        truncated: boolean;
      }>;
      nextCursor: string | null;
    };
    expect(readDetails.title).toBe("Garden plans");
    expect(readDetails.messages).toHaveLength(1);
    expect(readDetails.messages[0]?.content).toBe("streaming orchard message");
    expect(readDetails.messages[0]?.truncated).toBe(false);
    expect(readDetails.nextCursor).toBe("3");
    const older = await invokeTool(run, CONVERSATION_READ_TOOL_NAME, {
      conversationId: ownerConv.id,
      limit: 1,
      cursor: readDetails.nextCursor ?? "",
    });
    const olderDetails = older.details as typeof readDetails;
    expect(olderDetails.messages[0]?.content).toBe(orchardBody);
    expect(olderDetails.nextCursor).toBe("2");
    const oldest = await invokeTool(run, CONVERSATION_READ_TOOL_NAME, {
      conversationId: ownerConv.id,
      limit: 1,
      cursor: olderDetails.nextCursor ?? "",
    });
    expect((oldest.details as typeof readDetails).messages[0]?.content).toBe(
      "We planted apple trees by the orchard.",
    );
    const readAfter = fixture.harness.db.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, ownerConv.id))
      .get();
    expect(readAfter?.updatedAt.getTime()).toBe(readBefore?.updatedAt.getTime());
    expect(
      (await invokeTool(run, CONVERSATION_READ_TOOL_NAME, { conversationId: otherConv.id }))
        .isError,
    ).toBe(true);
    expect(
      resultText(
        await invokeTool(run, CONVERSATION_READ_TOOL_NAME, { conversationId: otherConv.id }),
      ),
    ).toBe("Conversation not found");
    expect(
      (await invokeTool(run, CONVERSATION_READ_TOOL_NAME, { conversationId: legacyIncognitoId }))
        .isError,
    ).toBe(true);
    expect(
      resultText(
        await invokeTool(run, CONVERSATION_READ_TOOL_NAME, { conversationId: legacyIncognitoId }),
      ),
    ).toBe("Conversation not found");
    expect(
      (await invokeTool(run, CONVERSATION_READ_TOOL_NAME, { conversationId: ephemeral.id }))
        .isError,
    ).toBe(true);
    expect(
      resultText(
        await invokeTool(run, CONVERSATION_READ_TOOL_NAME, { conversationId: randomUUID() }),
      ),
    ).toBe("Conversation not found");

    // Long content is bounded per message and across the total response cap without skipping rows.
    const longConv = await createConversation(fixture, owner, { title: "Long chat" });
    for (let index = 1; index <= 4; index += 1) {
      insertMessage(
        longConv.id,
        owner.id,
        "user",
        `${index}:${"x".repeat(4500)}`,
        `2026-12-18T12:0${index}:00.000Z`,
        index,
      );
    }
    const longRead = await invokeTool(run, CONVERSATION_READ_TOOL_NAME, {
      conversationId: longConv.id,
      limit: 4,
    });
    expect(longRead.isError).toBe(false);
    const longDetails = longRead.details as typeof readDetails;
    expect(longDetails.messages).toHaveLength(4);
    let totalContent = 0;
    for (const message of longDetails.messages) {
      expect(message.content.length).toBeLessThanOrEqual(2000);
      expect(message.truncated).toBe(true);
      totalContent += message.content.length;
    }
    expect(totalContent).toBeLessThanOrEqual(12_000);
    expect(resultText(longRead).length).toBeLessThanOrEqual(12_000);
    // Chronological order within the newest-first page.
    expect(longDetails.messages.map((message) => message.content.slice(0, 2))).toEqual([
      "1:",
      "2:",
      "3:",
      "4:",
    ]);

    // Call limits: six searches/reads per turn.
    const limitedRun = createChatTools({
      db: fixture.harness.db.db,
      userId: owner.id,
      conversationId: ownerConv.id,
      now: () => fixture.harness.clock.now,
    });
    for (let call = 0; call < 6; call += 1) {
      expect(
        (await invokeTool(limitedRun, CONVERSATION_SEARCH_TOOL_NAME, { query: "orchard" })).isError,
      ).toBe(false);
    }
    const seventh = await invokeTool(limitedRun, CONVERSATION_SEARCH_TOOL_NAME, {
      query: "orchard",
    });
    expect(seventh.isError).toBe(true);
    for (let call = 0; call < 6; call += 1) {
      expect(
        (
          await invokeTool(limitedRun, CONVERSATION_READ_TOOL_NAME, {
            conversationId: ownerConv.id,
          })
        ).isError,
      ).toBe(false);
    }
    const seventhRead = await invokeTool(limitedRun, CONVERSATION_READ_TOOL_NAME, {
      conversationId: ownerConv.id,
    });
    expect(seventhRead.isError).toBe(true);
  });
});
