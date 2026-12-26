import { createHash } from "node:crypto";
import {
  conversationSchema,
  memoryEntrySchema,
  memoryListResponseSchema,
  memoryProposalAcceptResponseSchema,
  memoryProposalListResponseSchema,
  memoryReviewResponseSchema,
  noteSchema,
} from "@refrisson/shared";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createChatTools, RENAME_CHAT_TOOL_NAME } from "./chat-tools.js";
import { auditEvents, memoryConflictDismissals, memoryProposals } from "./db/schema.js";
import {
  createCitationIndexAllocator,
  createMemoryTools,
  MEMORY_CONFLICT_DISMISS_TOOL_NAME,
  MEMORY_CONFLICT_RESOLVE_TOOL_NAME,
  MEMORY_CONFLICTS_LIST_TOOL_NAME,
  MEMORY_LIST_TOOL_NAME,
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
  type NoteToolRun,
} from "./note-tools.js";
import {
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
    await postMemory(fixture, owner, "The boiler service is due in March.");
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

    const otherConversation = await createConversation(fixture, fixture.other);
    const otherRun = otherMemoryRun(fixture, otherConversation.id, () => fixture.harness.clock.now);
    const otherSummary = await invokeTool(otherRun, MEMORY_REVIEW_SUMMARY_TOOL_NAME, {});
    expect(otherSummary.isError).toBe(false);
    expect(resultText(otherSummary)).toContain("0 total");
    expect(resultText(otherSummary)).not.toContain("Bins go out on Tuesday.");
    expect(resultText(otherSummary)).not.toContain("R Score");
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
