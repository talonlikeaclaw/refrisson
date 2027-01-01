import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  memoryEntrySchema,
  memoryForgetDeletedResponseSchema,
  memoryHistoryEntrySchema,
  memoryHistoryResponseSchema,
  memoryListResponseSchema,
  memoryProposalAcceptResponseSchema,
  memoryProposalDismissResponseSchema,
  memoryProposalListResponseSchema,
  memoryReviewResponseSchema,
} from "@refrisson/shared";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { auditEvents, conversations, memoryIndex, memoryProposals, messages } from "./db/schema.js";
import {
  acceptStoredMemoryProposal,
  MEMORY_HISTORY_FORMAT,
  MEMORY_REVIEW_DAYS,
  MemoryFileError,
  parseMemoryFile,
  parseMemoryHistoryFile,
  rebuildMemoryIndex,
  serializeMemoryFile,
  serializeMemoryHistoryFile,
} from "./memory.js";
import { closeMockProviders, startMockProvider, streamText } from "./test/fake-provider.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

const provider = "opencode-go";
const ownerSecret = `test-owner-${randomBytes(12).toString("hex")}`;

function entryFixture(overrides: Record<string, unknown> = {}) {
  return memoryEntrySchema.parse({
    id: "memory-1",
    scope: "private",
    text: "Fence paint is sage green.",
    sourceConversationId: "conversation-1",
    sourceMessageId: "message-1",
    status: "active",
    confidence: 1,
    reviewBy: "2027-06-15T12:00:00.000Z",
    privacy: "private",
    epistemic: null,
    filePath: "MEMORY.md",
    createdAt: "2026-12-17T12:00:00.000Z",
    updatedAt: "2026-12-17T12:00:00.000Z",
    ...overrides,
  });
}

async function createSourceMessage(
  fixture: TwoAccountFixture,
  account: TestAccount,
  content = "The fence paint is sage green.",
): Promise<{ conversationId: string; messageId: string }> {
  const conversationResponse = await requestAs(fixture.harness.app, account, "/api/conversations", {
    method: "POST",
    body: { title: "Garden" },
  });
  expect(conversationResponse.status).toBe(201);
  const conversation = (await conversationResponse.json()) as { id: string };
  const messageId = randomUUID();
  const timestamp = new Date("2026-12-17T12:00:00.000Z");
  fixture.harness.db.db
    .insert(messages)
    .values({
      id: messageId,
      conversationId: conversation.id,
      userId: account.id,
      role: "assistant",
      content,
      status: "complete",
      model: null,
      sequence: 2,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run();
  return { conversationId: conversation.id, messageId };
}

function postMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  body: unknown,
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, "/api/memories", {
    method: "POST",
    body,
    ...extra,
  });
}

function patchMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  body: unknown,
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/memories/${id}`, {
    method: "PATCH",
    body,
    ...extra,
  });
}

function deleteMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/memories/${id}`, {
    method: "DELETE",
    ...extra,
  });
}

function restoreMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  body: unknown = {},
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/memories/${id}/restore`, {
    method: "POST",
    body,
    ...extra,
  });
}

function forgetMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/memories/${id}/forget`, {
    method: "POST",
    ...extra,
  });
}

function forgetDeletedMemories(
  fixture: TwoAccountFixture,
  account: TestAccount,
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, "/api/memories/forget-deleted", {
    method: "POST",
    ...extra,
  });
}

function memoryHistory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/memories/${id}/history`);
}

function reviewMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/memories/${id}/review`, {
    method: "POST",
    ...extra,
  });
}

afterEach(async () => {
  await closeMockProviders();
  await cleanupHarnesses();
});

describe("memory format", () => {
  it("round-trips entries with escaped characters", () => {
    const entry = entryFixture({ text: "Fence | paint \\ sage green" });
    const file = serializeMemoryFile([entry]);
    expect(file).toContain("| Fence \\| paint \\\\ sage green |");
    expect(parseMemoryFile(file)).toEqual([entry]);
    expect(parseMemoryFile("  \n")).toEqual([]);
  });

  it("keeps memory rows after blank lines instead of dropping them", () => {
    const first = entryFixture({ id: "memory-1", text: "First fact." });
    const second = entryFixture({ id: "memory-2", text: "Second fact." });
    const lines = serializeMemoryFile([first, second]).split("\n");
    const secondRow = lines.findIndex((line) => line.includes("| memory-2 |"));
    lines.splice(secondRow, 0, "");
    expect(parseMemoryFile(lines.join("\n"))).toEqual([first, second]);
  });

  it("rejects unsupported content, duplicate IDs, and bad rows", () => {
    expect(() => parseMemoryFile("Plain notes without a memory table.")).toThrow(MemoryFileError);
    const entry = entryFixture();
    expect(() => parseMemoryFile(serializeMemoryFile([entry, entry]))).toThrow(MemoryFileError);
    const file = serializeMemoryFile([entry]).replace("| active |", "| unknown |");
    expect(() => parseMemoryFile(file)).toThrow(MemoryFileError);
  });

  it("round-trips history snapshots and rejects invalid history rows", () => {
    const entry = entryFixture();
    const event = memoryHistoryEntrySchema.parse({
      eventId: "event-1",
      action: "edited",
      at: "2026-12-17T12:00:00.000Z",
      snapshot: entry,
    });
    const file = serializeMemoryHistoryFile("2026-12-17", [event]);
    expect(file).toContain(`format: ${MEMORY_HISTORY_FORMAT}`);
    expect(parseMemoryHistoryFile(file)).toEqual([event]);
    expect(parseMemoryHistoryFile("")).toEqual([]);
    expect(() =>
      parseMemoryHistoryFile(serializeMemoryHistoryFile("2026-12-17", [event, event])),
    ).toThrow(MemoryFileError);
    expect(() => parseMemoryHistoryFile(file.replace("| edited |", "| unknown |"))).toThrow(
      MemoryFileError,
    );
  });
});

describe("memory API", () => {
  it("creates, indexes, lists, searches, and dedupes explicit memories", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-17T12:00:00.000Z");
    const source = await createSourceMessage(fixture, owner);

    const response = await postMemory(fixture, owner, {
      text: "  Fence | paint \\ sage   green ",
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
    });
    expect(response.status).toBe(201);
    const entry = memoryEntrySchema.parse(await response.json());
    expect(entry).toMatchObject({
      scope: "private",
      text: "Fence | paint \\ sage green",
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
      status: "active",
      confidence: 1,
      privacy: "private",
      filePath: "MEMORY.md",
    });
    expect(new Date(entry.reviewBy ?? "").getTime() - new Date(entry.createdAt).getTime()).toBe(
      MEMORY_REVIEW_DAYS * 24 * 60 * 60 * 1000,
    );

    const vaultFile = path.join(fixture.harness.vaultRoot, owner.id, "MEMORY.md");
    const content = await readFile(vaultFile, "utf8");
    expect(parseMemoryFile(content)).toEqual([entry]);

    const indexed = fixture.harness.db.db
      .select()
      .from(memoryIndex)
      .where(eq(memoryIndex.userId, owner.id))
      .all();
    expect(indexed).toHaveLength(1);
    expect(indexed[0]).toMatchObject({
      id: entry.id,
      userId: owner.id,
      text: entry.text,
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
      filePath: "MEMORY.md",
    });

    const listResponse = await requestAs(fixture.harness.app, owner, "/api/memories");
    expect(listResponse.status).toBe(200);
    expect(await listResponse.json()).toEqual({ memories: [entry] });

    const foundResponse = await requestAs(fixture.harness.app, owner, "/api/memories?q=SAGE");
    expect(await foundResponse.json()).toEqual({ memories: [entry] });
    const missResponse = await requestAs(fixture.harness.app, owner, "/api/memories?q=blue");
    expect(await missResponse.json()).toEqual({ memories: [] });

    const duplicate = await postMemory(fixture, owner, {
      text: "Fence | paint \\ sage green",
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
    });
    expect(duplicate.status).toBe(200);
    expect(memoryEntrySchema.parse(await duplicate.json()).id).toBe(entry.id);
    expect((await readFile(vaultFile, "utf8")).match(/\| [0-9a-f-]+ \| private \|/g)).toHaveLength(
      1,
    );
    const afterDuplicate = fixture.harness.db.db
      .select()
      .from(memoryIndex)
      .where(eq(memoryIndex.userId, owner.id))
      .all();
    expect(afterDuplicate).toHaveLength(1);
  });

  it("enforces source ownership, sessions, origins, and request validation", async () => {
    const fixture = await createTwoAccountFixture();
    const { owner, other } = fixture;
    const source = await createSourceMessage(fixture, owner);

    expect((await apiRequest(fixture.harness.app, "/api/memories")).status).toBe(401);
    expect(
      (await postMemory(fixture, owner, { text: "Allowed" }, { origin: "https://evil.test" }))
        .status,
    ).toBe(403);
    expect((await postMemory(fixture, owner, { text: "   " })).status).toBe(400);

    const crossSource = await postMemory(fixture, other, {
      text: "Steal source",
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
    });
    expect(crossSource.status).toBe(403);

    const otherList = await requestAs(fixture.harness.app, other, "/api/memories");
    expect(await otherList.json()).toEqual({ memories: [] });

    const saved = await postMemory(fixture, owner, {
      text: "Owned memory",
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
    });
    expect(saved.status).toBe(201);

    const otherConversationResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/conversations",
      { method: "POST", body: { title: "Other source" } },
    );
    const otherConversation = (await otherConversationResponse.json()) as { id: string };
    const mismatch = await postMemory(fixture, owner, {
      text: "Mismatched source",
      sourceConversationId: otherConversation.id,
      sourceMessageId: source.messageId,
    });
    expect(mismatch.status).toBe(400);

    const missingConversation = await postMemory(fixture, owner, {
      text: "Missing source",
      sourceConversationId: randomUUID(),
    });
    expect(missingConversation.status).toBe(404);

    const missingMessage = await postMemory(fixture, owner, {
      text: "Missing message",
      sourceConversationId: source.conversationId,
      sourceMessageId: randomUUID(),
    });
    expect(missingMessage.status).toBe(404);

    const otherVault = path.join(fixture.harness.vaultRoot, other.id, "MEMORY.md");
    expect(await readFile(otherVault, "utf8")).toBe("");
  });

  it("builds a review digest and flags stale, duplicate, and conflicting memories", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-01-01T12:00:00.000Z");
    const staleResponse = await postMemory(fixture, owner, {
      text: "The boiler service is due in March.",
    });
    expect(staleResponse.status).toBe(201);
    const stale = memoryEntrySchema.parse(await staleResponse.json());

    fixture.harness.clock.now = new Date("2026-12-16T10:00:00.000Z");
    const duplicateFirstResponse = await postMemory(fixture, owner, {
      text: "Bins go out on Tuesday.",
    });
    expect(duplicateFirstResponse.status).toBe(201);
    const duplicateFirst = memoryEntrySchema.parse(await duplicateFirstResponse.json());

    fixture.harness.clock.now = new Date("2026-12-16T10:01:00.000Z");
    const duplicateSecondResponse = await postMemory(fixture, owner, {
      text: "bins go out on tuesday!",
    });
    expect(duplicateSecondResponse.status).toBe(201);
    const duplicateSecond = memoryEntrySchema.parse(await duplicateSecondResponse.json());

    fixture.harness.clock.now = new Date("2026-12-16T10:02:00.000Z");
    const conflictFirstResponse = await postMemory(fixture, owner, {
      text: "The shed door paint is sage green.",
    });
    expect(conflictFirstResponse.status).toBe(201);
    const conflictFirst = memoryEntrySchema.parse(await conflictFirstResponse.json());

    fixture.harness.clock.now = new Date("2026-12-16T10:03:00.000Z");
    const conflictSecondResponse = await postMemory(fixture, owner, {
      text: "The shed door paint is navy blue.",
    });
    expect(conflictSecondResponse.status).toBe(201);
    const conflictSecond = memoryEntrySchema.parse(await conflictSecondResponse.json());

    fixture.harness.clock.now = new Date("2026-12-16T12:00:00.000Z");
    const queueResponse = await requestAs(fixture.harness.app, owner, "/api/memory-reviews");
    expect(queueResponse.status).toBe(200);
    const queue = memoryReviewResponseSchema.parse(await queueResponse.json());
    expect(queue.generatedAt).toBe("2026-12-16T12:00:00.000Z");
    expect(queue.weekOf).toBe("2026-12-14");
    expect(queue.counts).toEqual({ stale: 1, duplicate: 1, conflict: 1, total: 3 });
    expect(queue.reviews.map((review) => review.kind)).toEqual(["conflict", "duplicate", "stale"]);
    const conflict = queue.reviews.find((review) => review.kind === "conflict");
    expect(conflict?.memories.map((entry) => entry.id).sort()).toEqual(
      [conflictFirst.id, conflictSecond.id].sort(),
    );
    expect(conflict?.memories.every((entry) => entry.status === "active")).toBe(true);
    const duplicate = queue.reviews.find((review) => review.kind === "duplicate");
    expect(duplicate?.memories.map((entry) => entry.id).sort()).toEqual(
      [duplicateFirst.id, duplicateSecond.id].sort(),
    );
    const staleItem = queue.reviews.find((review) => review.kind === "stale");
    expect(staleItem?.memories[0]?.id).toBe(stale.id);

    const reviewedResponse = await reviewMemory(fixture, owner, stale.id);
    expect(reviewedResponse.status).toBe(200);
    const reviewed = memoryEntrySchema.parse(await reviewedResponse.json());
    expect(reviewed.id).toBe(stale.id);
    expect(reviewed.text).toBe(stale.text);
    expect(reviewed.reviewBy).toBe(
      new Date(
        new Date("2026-12-16T12:00:00.000Z").getTime() + MEMORY_REVIEW_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString(),
    );
    expect(reviewed.updatedAt).toBe("2026-12-16T12:00:00.000Z");

    const historyResponse = await memoryHistory(fixture, owner, stale.id);
    const history = memoryHistoryResponseSchema.parse(await historyResponse.json());
    expect(history.history[0]?.action).toBe("reviewed");
    expect(history.history[0]?.snapshot.reviewBy).toBe(stale.reviewBy);
    const reviewAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.reviewed")))
      .all();
    expect(reviewAudits).toHaveLength(1);
    expect(reviewAudits[0]?.targetId).toBe(stale.id);
    expect(reviewAudits[0]?.metadataJson).toBe("{}");

    const afterReviewQueue = memoryReviewResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memory-reviews")).json(),
    );
    expect(afterReviewQueue.counts).toEqual({ stale: 0, duplicate: 1, conflict: 1, total: 2 });

    fixture.harness.clock.now = new Date("2026-12-16T12:01:00.000Z");
    expect((await deleteMemory(fixture, owner, conflictSecond.id)).status).toBe(200);
    expect(
      (
        await patchMemory(fixture, owner, duplicateSecond.id, {
          text: "Recycling goes out on Tuesday.",
        })
      ).status,
    ).toBe(200);
    const resolvedQueue = memoryReviewResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memory-reviews")).json(),
    );
    expect(resolvedQueue.counts).toEqual({ stale: 0, duplicate: 0, conflict: 0, total: 0 });
  });

  it("enforces review ownership, sessions, origins, and active-only review dates", async () => {
    const fixture = await createTwoAccountFixture();
    const { owner, other } = fixture;
    fixture.harness.clock.now = new Date("2026-12-17T12:00:00.000Z");
    const createdResponse = await postMemory(fixture, owner, {
      text: "The shed door paint is sage green.",
    });
    expect(createdResponse.status).toBe(201);
    const created = memoryEntrySchema.parse(await createdResponse.json());
    const secondResponse = await postMemory(fixture, owner, {
      text: "The shed door paint is navy blue.",
    });
    expect(secondResponse.status).toBe(201);
    const deletedResponse = await postMemory(fixture, owner, {
      text: "Temporary memory.",
    });
    expect(deletedResponse.status).toBe(201);
    const deleted = memoryEntrySchema.parse(await deletedResponse.json());
    expect((await deleteMemory(fixture, owner, deleted.id)).status).toBe(200);

    expect((await apiRequest(fixture.harness.app, "/api/memory-reviews")).status).toBe(401);
    expect(
      (
        await apiRequest(fixture.harness.app, `/api/memories/${created.id}/review`, {
          method: "POST",
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await reviewMemory(fixture, owner, created.id, {
          origin: "https://evil.test",
        })
      ).status,
    ).toBe(403);
    expect((await reviewMemory(fixture, other, created.id)).status).toBe(403);
    expect((await reviewMemory(fixture, owner, randomUUID())).status).toBe(404);
    const deletedReview = await reviewMemory(fixture, owner, deleted.id);
    expect(deletedReview.status).toBe(409);
    expect(await deletedReview.json()).toMatchObject({ code: "MEMORY_NOT_ACTIVE" });

    const otherQueue = memoryReviewResponseSchema.parse(
      await (await requestAs(fixture.harness.app, other, "/api/memory-reviews")).json(),
    );
    expect(otherQueue.counts).toEqual({ stale: 0, duplicate: 0, conflict: 0, total: 0 });
    expect(otherQueue.reviews).toEqual([]);
    const ownerQueue = memoryReviewResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memory-reviews")).json(),
    );
    expect(ownerQueue.counts.conflict).toBe(1);
  });

  it("lists only the caller's pending proposals and validates status and session", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;
    const timestamp = new Date("2026-12-19T12:00:00.000Z");
    const ownerSource = await createSourceMessage(fixture, owner);
    const otherSource = await createSourceMessage(fixture, other);
    const ownerProposalId = randomUUID();
    fixture.harness.db.db
      .insert(memoryProposals)
      .values([
        {
          id: ownerProposalId,
          userId: owner.id,
          conversationId: ownerSource.conversationId,
          sourceMessageId: ownerSource.messageId,
          text: "The garden fence paint is sage green.",
          reason: "User chose sage green",
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: randomUUID(),
          userId: other.id,
          conversationId: otherSource.conversationId,
          sourceMessageId: null,
          text: "Other account proposal",
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      ])
      .run();

    const listed = memoryProposalListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memory-proposals")).json(),
    );
    expect(listed.proposals).toHaveLength(1);
    expect(listed.proposals[0]).toMatchObject({
      id: ownerProposalId,
      text: "The garden fence paint is sage green.",
      reason: "User chose sage green",
      sourceMessageId: ownerSource.messageId,
      status: "pending",
    });

    const accepted = memoryProposalListResponseSchema.parse(
      await (
        await requestAs(fixture.harness.app, owner, "/api/memory-proposals?status=accepted")
      ).json(),
    );
    expect(accepted.proposals).toEqual([]);

    expect(
      (await requestAs(fixture.harness.app, owner, "/api/memory-proposals?status=bogus")).status,
    ).toBe(400);
    expect((await apiRequest(fixture.harness.app, "/api/memory-proposals")).status).toBe(401);

    // Accept creates the memory from the (edited) proposal text and resolves it.
    const badOrigin = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${ownerProposalId}/accept`,
      { method: "POST", body: {}, origin: "https://evil.test" },
    );
    expect(badOrigin.status).toBe(403);

    const otherRow = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.userId, other.id))
      .get();
    const crossAccept = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${otherRow?.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(crossAccept.status).toBe(403);

    const acceptResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${ownerProposalId}/accept`,
      { method: "POST", body: { text: "The garden fence paint is sage green." } },
    );
    expect(acceptResponse.status).toBe(200);
    const acceptedBody = memoryProposalAcceptResponseSchema.parse(await acceptResponse.json());
    expect(acceptedBody.proposal).toMatchObject({ id: ownerProposalId, status: "accepted" });
    expect(acceptedBody.memory).toMatchObject({
      text: "The garden fence paint is sage green.",
      sourceConversationId: ownerSource.conversationId,
      sourceMessageId: ownerSource.messageId,
      status: "active",
    });

    const memories = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories")).json(),
    );
    expect(memories.memories.map((entry) => entry.id)).toEqual([acceptedBody.memory.id]);

    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.proposal_accepted")),
      )
      .all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ targetType: "memory_proposal", targetId: ownerProposalId });

    const reaccept = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${ownerProposalId}/accept`,
      { method: "POST", body: {} },
    );
    expect(reaccept.status).toBe(409);

    // Dismiss resolves without creating a memory.
    const dismissResponse = await requestAs(
      fixture.harness.app,
      other,
      `/api/memory-proposals/${otherRow?.id}/dismiss`,
      { method: "POST" },
    );
    expect(dismissResponse.status).toBe(200);
    expect(
      memoryProposalDismissResponseSchema.parse(await dismissResponse.json()).proposal,
    ).toMatchObject({
      id: otherRow?.id,
      status: "dismissed",
    });
    const redismiss = await requestAs(
      fixture.harness.app,
      other,
      `/api/memory-proposals/${otherRow?.id}/dismiss`,
      { method: "POST" },
    );
    expect(redismiss.status).toBe(409);
    const missing = await requestAs(
      fixture.harness.app,
      owner,
      "/api/memory-proposals/nope/dismiss",
      {
        method: "POST",
      },
    );
    expect(missing.status).toBe(404);
  });

  it("applies memory update and delete proposals only after acceptance", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const source = await createSourceMessage(fixture, owner);
    const createdResponse = await postMemory(fixture, owner, {
      text: "The fence paint is sage green.",
    });
    const memory = memoryEntrySchema.parse(await createdResponse.json());
    const timestamp = new Date("2026-12-19T12:00:00.000Z");
    const updateProposalId = randomUUID();
    const deleteProposalId = randomUUID();
    fixture.harness.db.db
      .insert(memoryProposals)
      .values([
        {
          id: updateProposalId,
          userId: owner.id,
          conversationId: source.conversationId,
          sourceMessageId: null,
          action: "update",
          targetMemoryId: memory.id,
          previousText: memory.text,
          text: "The fence paint is forest green.",
          reason: "User corrected the colour",
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: deleteProposalId,
          userId: owner.id,
          conversationId: source.conversationId,
          sourceMessageId: null,
          action: "delete",
          targetMemoryId: memory.id,
          previousText: null,
          text: memory.text,
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      ])
      .run();

    const updateResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${updateProposalId}/accept`,
      { method: "POST", body: { text: "The fence paint is forest green." } },
    );
    expect(updateResponse.status).toBe(200);
    const updated = memoryProposalAcceptResponseSchema.parse(await updateResponse.json());
    expect(updated.memory).toMatchObject({
      id: memory.id,
      text: "The fence paint is forest green.",
      status: "active",
    });

    const deleteResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${deleteProposalId}/accept`,
      { method: "POST", body: {} },
    );
    expect(deleteResponse.status).toBe(200);
    const deleted = memoryProposalAcceptResponseSchema.parse(await deleteResponse.json());
    expect(deleted.memory).toMatchObject({ id: memory.id, status: "superseded" });
    const afterDelete = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories?status=active")).json(),
    );
    expect(afterDelete.memories).toHaveLength(0);
  });

  it("rebuilds the derived index, removes stale rows, and nulls missing sources", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-17T12:00:00.000Z");
    const source = await createSourceMessage(fixture, owner);
    const response = await postMemory(fixture, owner, {
      text: "Indexed memory",
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
    });
    const entry = memoryEntrySchema.parse(await response.json());

    const timestamp = new Date("2026-12-17T12:00:00.000Z");
    fixture.harness.db.db
      .insert(memoryIndex)
      .values({
        id: randomUUID(),
        userId: owner.id,
        spaceId: null,
        scope: "private",
        text: "Stale row",
        sourceConversationId: null,
        sourceMessageId: null,
        status: "active",
        confidence: 0.5,
        reviewBy: null,
        privacy: "private",
        epistemic: null,
        filePath: "MEMORY.md",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();

    await fixture.harness.db.db
      .delete(conversations)
      .where(eq(conversations.id, source.conversationId));
    await rebuildMemoryIndex(fixture.harness.db.db, fixture.harness.vaultRoot, owner.id);

    const rows = fixture.harness.db.db
      .select()
      .from(memoryIndex)
      .where(eq(memoryIndex.userId, owner.id))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: entry.id,
      text: entry.text,
      sourceConversationId: null,
      sourceMessageId: null,
    });
  });

  it("loads memory into later sessions and excludes it from incognito conversations", async () => {
    const mock = await startMockProvider((_request, response) => {
      streamText(response, ["ok"]);
    });
    const fixture = await createTwoAccountFixture({
      credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
    });
    const owner = fixture.owner;
    const credentialResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/providers/credentials",
      { method: "POST", body: { provider, apiKey: ownerSecret } },
    );
    expect(credentialResponse.status).toBe(201);

    const memoryText = "The garden fence paint is sage green.";
    const memoryResponse = await postMemory(fixture, owner, { text: memoryText });
    expect(memoryResponse.status).toBe(201);

    const normalConversationResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/conversations",
      { method: "POST", body: { title: "Garden" } },
    );
    const normal = (await normalConversationResponse.json()) as { id: string };
    const normalSend = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${normal.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": randomUUID() },
        body: { content: "What paint for the fence?" },
      },
    );
    expect(normalSend.status).toBe(200);
    await normalSend.text();
    expect(mock.requests).toHaveLength(1);
    expect(JSON.stringify(mock.requests[0]?.body)).toContain(memoryText);

    const indexBefore = fixture.harness.db.db
      .select()
      .from(memoryIndex)
      .where(eq(memoryIndex.userId, owner.id))
      .all();
    const incognitoConversationResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/conversations",
      { method: "POST", body: { title: "Incognito", incognito: true } },
    );
    expect(incognitoConversationResponse.status).toBe(201);
    const incognito = (await incognitoConversationResponse.json()) as { id: string };
    const incognitoSend = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${incognito.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": randomUUID() },
        body: { content: "What paint for the fence?" },
      },
    );
    expect(incognitoSend.status).toBe(200);
    const assistantMessageId = incognitoSend.headers.get("x-assistant-message-id");
    expect(assistantMessageId).toBeTruthy();
    await incognitoSend.text();
    expect(mock.requests).toHaveLength(2);
    const incognitoBody = JSON.stringify(mock.requests[1]?.body);
    expect(incognitoBody).not.toContain(memoryText);
    expect(mock.requests[1]?.body?.tools ?? []).toEqual([]);

    const proposal = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${incognito.id}/messages/${assistantMessageId ?? ""}/memory-proposal`,
      { method: "POST" },
    );
    expect(proposal.status).toBe(403);
    expect(await proposal.json()).toMatchObject({
      error: "Memory proposals are not available in incognito conversations",
    });
    expect(mock.requests).toHaveLength(2);
    expect(
      fixture.harness.db.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, incognito.id))
        .get(),
    ).toBeUndefined();
    expect(
      fixture.harness.db.db
        .select()
        .from(memoryIndex)
        .where(eq(memoryIndex.userId, owner.id))
        .all(),
    ).toHaveLength(indexBefore.length);
  });

  it("edits, deletes, restores, and records canonical history and audit", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-17T12:00:00.000Z");
    const source = await createSourceMessage(fixture, owner);
    const createdResponse = await postMemory(fixture, owner, {
      text: "The fence paint is sage green.",
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
    });
    expect(createdResponse.status).toBe(201);
    const created = memoryEntrySchema.parse(await createdResponse.json());

    fixture.harness.clock.now = new Date("2026-12-17T13:00:00.000Z");
    const editResponse = await patchMemory(fixture, owner, created.id, {
      text: "The fence paint is forest green.",
    });
    expect(editResponse.status).toBe(200);
    const edited = memoryEntrySchema.parse(await editResponse.json());
    expect(edited.text).toBe("The fence paint is forest green.");
    expect(edited.updatedAt).toBe("2026-12-17T13:00:00.000Z");
    expect(edited.createdAt).toBe(created.createdAt);
    expect(edited.sourceMessageId).toBe(source.messageId);

    const vaultFile = path.join(fixture.harness.vaultRoot, owner.id, "MEMORY.md");
    expect(parseMemoryFile(await readFile(vaultFile, "utf8"))).toEqual([edited]);
    const indexed = fixture.harness.db.db
      .select()
      .from(memoryIndex)
      .where(eq(memoryIndex.id, created.id))
      .get();
    expect(indexed).toMatchObject({ text: edited.text, status: "active" });

    const firstHistoryResponse = await memoryHistory(fixture, owner, created.id);
    expect(firstHistoryResponse.status).toBe(200);
    const firstHistory = memoryHistoryResponseSchema.parse(await firstHistoryResponse.json());
    expect(firstHistory.history).toHaveLength(1);
    expect(firstHistory.history[0]).toMatchObject({ action: "edited", at: edited.updatedAt });
    expect(firstHistory.history[0]?.snapshot).toEqual(created);
    const editedEventId = firstHistory.history[0]?.eventId ?? "";

    fixture.harness.clock.now = new Date("2026-12-17T14:00:00.000Z");
    const deleteResponse = await deleteMemory(fixture, owner, created.id);
    expect(deleteResponse.status).toBe(200);
    const deleted = memoryEntrySchema.parse(await deleteResponse.json());
    expect(deleted).toMatchObject({ status: "superseded", text: edited.text });
    expect(parseMemoryFile(await readFile(vaultFile, "utf8"))).toEqual([deleted]);

    const activeResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/memories?status=active",
    );
    expect(await activeResponse.json()).toEqual({ memories: [] });
    const deletedListResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/memories?status=superseded&q=forest",
    );
    expect(await deletedListResponse.json()).toEqual({ memories: [deleted] });

    const deleteEditResponse = await patchMemory(fixture, owner, created.id, { text: "Nope" });
    expect(deleteEditResponse.status).toBe(409);
    expect(await deleteEditResponse.json()).toMatchObject({ code: "MEMORY_NOT_ACTIVE" });

    const secondHistoryResponse = await memoryHistory(fixture, owner, created.id);
    const secondHistory = memoryHistoryResponseSchema.parse(await secondHistoryResponse.json());
    expect(secondHistory.history.map((event) => event.action)).toEqual(["deleted", "edited"]);
    expect(secondHistory.history[0]?.snapshot).toEqual(edited);

    fixture.harness.clock.now = new Date("2026-12-17T15:00:00.000Z");
    const restoreResponse = await restoreMemory(fixture, owner, created.id);
    expect(restoreResponse.status).toBe(200);
    const restored = memoryEntrySchema.parse(await restoreResponse.json());
    expect(restored).toMatchObject({ status: "active", text: edited.text });

    fixture.harness.clock.now = new Date("2026-12-17T16:00:00.000Z");
    const blueResponse = await patchMemory(fixture, owner, created.id, {
      text: "The fence paint is blue.",
    });
    expect(blueResponse.status).toBe(200);
    const restoreVersionResponse = await restoreMemory(fixture, owner, created.id, {
      eventId: editedEventId,
    });
    expect(restoreVersionResponse.status).toBe(200);
    const versionRestored = memoryEntrySchema.parse(await restoreVersionResponse.json());
    expect(versionRestored).toMatchObject({
      status: "active",
      text: created.text,
      updatedAt: "2026-12-17T16:00:00.000Z",
    });
    expect(parseMemoryFile(await readFile(vaultFile, "utf8"))).toEqual([versionRestored]);

    const historyFile = path.join(fixture.harness.vaultRoot, owner.id, "memory", "2026-12-17.md");
    const historyContent = await readFile(historyFile, "utf8");
    expect(historyContent).toContain(`format: ${MEMORY_HISTORY_FORMAT}`);
    const storedEvents = parseMemoryHistoryFile(historyContent);
    expect(storedEvents.map((event) => event.action)).toEqual([
      "edited",
      "deleted",
      "restored",
      "edited",
      "restored",
    ]);

    const auditRows = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, owner.id), eq(auditEvents.targetId, created.id)))
      .all();
    expect(auditRows.map((row) => row.action).sort()).toEqual(
      [
        "memory.deleted",
        "memory.edited",
        "memory.edited",
        "memory.restored",
        "memory.restored",
      ].sort(),
    );
    for (const row of auditRows) {
      expect(row.targetType).toBe("memory");
      expect(row.metadataJson).not.toContain("fence");
    }
  });

  it("filters memories and enforces ownership, sessions, origins, and validation", async () => {
    const fixture = await createTwoAccountFixture();
    const { owner, other } = fixture;
    fixture.harness.clock.now = new Date("2026-12-17T12:00:00.000Z");
    const firstResponse = await postMemory(fixture, owner, {
      text: "The fence paint is sage green.",
    });
    expect(firstResponse.status).toBe(201);
    const first = memoryEntrySchema.parse(await firstResponse.json());

    fixture.harness.clock.now = new Date("2026-12-17T12:01:00.000Z");
    const secondResponse = await postMemory(fixture, owner, { text: "Bins go out on Tuesday." });
    expect(secondResponse.status).toBe(201);
    const second = memoryEntrySchema.parse(await secondResponse.json());

    fixture.harness.clock.now = new Date("2026-12-17T12:02:00.000Z");
    expect((await deleteMemory(fixture, owner, second.id)).status).toBe(200);

    const active = await requestAs(fixture.harness.app, owner, "/api/memories?status=active");
    expect(await active.json()).toEqual({ memories: [first] });
    const superseded = await requestAs(
      fixture.harness.app,
      owner,
      "/api/memories?status=superseded",
    );
    const supersededBody = (await superseded.json()) as { memories: Array<{ id: string }> };
    expect(supersededBody.memories.map((entry) => entry.id)).toEqual([second.id]);
    const search = await requestAs(fixture.harness.app, owner, "/api/memories?q=SAGE");
    expect(await search.json()).toEqual({ memories: [first] });
    expect(
      (await requestAs(fixture.harness.app, owner, "/api/memories?status=deleted")).status,
    ).toBe(400);

    expect((await patchMemory(fixture, owner, first.id, { text: "   " })).status).toBe(400);
    const missingOrigin = await forgetMemory(fixture, owner, first.id, { origin: null });
    expect(missingOrigin.status).toBe(403);
    expect(await missingOrigin.json()).toEqual({ error: "Invalid origin" });
    expect(
      (
        await patchMemory(
          fixture,
          owner,
          first.id,
          { text: "Updated" },
          { origin: "https://evil.test" },
        )
      ).status,
    ).toBe(403);
    expect(
      (await deleteMemory(fixture, owner, first.id, { origin: "https://evil.test" })).status,
    ).toBe(403);
    expect(
      (await restoreMemory(fixture, owner, first.id, {}, { origin: "https://evil.test" })).status,
    ).toBe(403);
    expect(
      (await forgetMemory(fixture, owner, first.id, { origin: "https://evil.test" })).status,
    ).toBe(403);

    expect(
      (
        await apiRequest(fixture.harness.app, `/api/memories/${first.id}`, {
          method: "PATCH",
          body: { text: "No session" },
        })
      ).status,
    ).toBe(401);
    expect(
      (await apiRequest(fixture.harness.app, `/api/memories/${first.id}/history`)).status,
    ).toBe(401);
    expect(
      (
        await apiRequest(fixture.harness.app, `/api/memories/${first.id}/forget`, {
          method: "POST",
        })
      ).status,
    ).toBe(401);

    expect((await patchMemory(fixture, other, first.id, { text: "Steal" })).status).toBe(403);
    expect((await deleteMemory(fixture, other, first.id)).status).toBe(403);
    expect((await restoreMemory(fixture, other, first.id)).status).toBe(403);
    expect((await forgetMemory(fixture, other, first.id)).status).toBe(403);
    expect((await memoryHistory(fixture, other, first.id)).status).toBe(403);

    const missing = randomUUID();
    expect((await patchMemory(fixture, owner, missing, { text: "Missing" })).status).toBe(404);
    expect((await deleteMemory(fixture, owner, missing)).status).toBe(404);
    expect((await restoreMemory(fixture, owner, missing)).status).toBe(404);
    expect((await forgetMemory(fixture, owner, missing)).status).toBe(404);
    expect((await memoryHistory(fixture, owner, missing)).status).toBe(404);
    expect(
      (await restoreMemory(fixture, owner, first.id, { eventId: "missing-event" })).status,
    ).toBe(404);

    const otherList = await requestAs(fixture.harness.app, other, "/api/memories");
    expect(await otherList.json()).toEqual({ memories: [] });
  });

  it("updates only the review date by PATCH and leaves text and claim unchanged", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const created = memoryEntrySchema.parse(
      await (
        await postMemory(fixture, owner, { text: "The boiler was serviced in March." })
      ).json(),
    );
    expect((await patchMemory(fixture, owner, created.id, {})).status).toBe(400);
    expect(
      (
        await patchMemory(fixture, fixture.other, created.id, {
          reviewBy: "2027-01-15T00:00:00.000Z",
        })
      ).status,
    ).toBe(403);
    const response = await patchMemory(fixture, owner, created.id, {
      reviewBy: "2027-01-15T00:00:00.000Z",
    });
    expect(response.status).toBe(200);
    const updated = memoryEntrySchema.parse(await response.json());
    expect(updated.text).toBe(created.text);
    expect(updated.claim).toEqual(created.claim);
    expect(updated.reviewBy).toBe("2027-01-15T00:00:00.000Z");
    const cleared = memoryEntrySchema.parse(
      await (await patchMemory(fixture, owner, created.id, { reviewBy: null })).json(),
    );
    expect(cleared.reviewBy).toBeNull();
    expect(cleared.text).toBe(created.text);
  });

  it("forgets a memory permanently, scrubs history, records audit, and is idempotent", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const firstResponse = await postMemory(fixture, owner, {
      text: "The fence paint is sage green.",
    });
    expect(firstResponse.status).toBe(201);
    const first = memoryEntrySchema.parse(await firstResponse.json());

    fixture.harness.clock.now = new Date("2026-12-19T12:01:00.000Z");
    const secondResponse = await postMemory(fixture, owner, { text: "Bins go out on Tuesday." });
    expect(secondResponse.status).toBe(201);
    const second = memoryEntrySchema.parse(await secondResponse.json());
    expect(
      (
        await patchMemory(fixture, owner, second.id, {
          text: "Bins go out on Wednesday.",
        })
      ).status,
    ).toBe(200);

    fixture.harness.clock.now = new Date("2026-12-19T13:00:00.000Z");
    expect(
      (await patchMemory(fixture, owner, first.id, { text: "The fence paint is forest green." }))
        .status,
    ).toBe(200);
    expect((await deleteMemory(fixture, owner, first.id)).status).toBe(200);

    fixture.harness.clock.now = new Date("2026-12-19T14:00:00.000Z");
    const forgetResponse = await forgetMemory(fixture, owner, first.id);
    expect(forgetResponse.status).toBe(200);
    expect(await forgetResponse.json()).toEqual({ ok: true });

    const vaultFile = path.join(fixture.harness.vaultRoot, owner.id, "MEMORY.md");
    expect(parseMemoryFile(await readFile(vaultFile, "utf8"))).toEqual([
      memoryEntrySchema.parse({ ...second, text: "Bins go out on Wednesday." }),
    ]);
    const indexed = fixture.harness.db.db
      .select()
      .from(memoryIndex)
      .where(eq(memoryIndex.userId, owner.id))
      .all();
    expect(indexed.map((entry) => entry.id)).toEqual([second.id]);

    const historyFile = path.join(fixture.harness.vaultRoot, owner.id, "memory", "2026-12-19.md");
    const historyContent = await readFile(historyFile, "utf8");
    expect(historyContent).not.toContain("fence");
    expect(historyContent).not.toContain("forest");
    const remainingHistory = parseMemoryHistoryFile(historyContent);
    expect(remainingHistory).toHaveLength(1);
    expect(remainingHistory[0]?.snapshot.id).toBe(second.id);
    expect(remainingHistory[0]?.snapshot.text).toBe("Bins go out on Tuesday.");
    expect((await memoryHistory(fixture, owner, first.id)).status).toBe(404);
    const secondHistory = memoryHistoryResponseSchema.parse(
      await (await memoryHistory(fixture, owner, second.id)).json(),
    );
    expect(secondHistory.history).toHaveLength(1);

    const auditRows = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, owner.id), eq(auditEvents.targetId, first.id)))
      .all();
    expect(auditRows.map((row) => row.action).sort()).toEqual(
      ["memory.deleted", "memory.edited", "memory.forgotten"].sort(),
    );
    expect(JSON.stringify(auditRows)).not.toContain("fence");
    expect(JSON.stringify(auditRows)).not.toContain("forest");
    const forgottenRow = auditRows.find((row) => row.action === "memory.forgotten");
    expect(forgottenRow?.metadataJson).toBe("{}");
    expect(forgottenRow?.targetType).toBe("memory");

    const repeatResponse = await forgetMemory(fixture, owner, first.id);
    expect(repeatResponse.status).toBe(200);
    expect(await repeatResponse.json()).toEqual({ ok: true });
    const repeatAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.userId, owner.id),
          eq(auditEvents.targetId, first.id),
          eq(auditEvents.action, "memory.forgotten"),
        ),
      )
      .all();
    expect(repeatAudits).toHaveLength(1);
  });

  it("forgets all deleted memories for the signed-in account", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;

    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const first = memoryEntrySchema.parse(
      await (await postMemory(fixture, owner, { text: "Alpha quokka fact." })).json(),
    );
    expect(
      (await patchMemory(fixture, owner, first.id, { text: "Alpha quokka revised." })).status,
    ).toBe(200);
    expect((await deleteMemory(fixture, owner, first.id)).status).toBe(200);

    fixture.harness.clock.now = new Date("2026-12-20T12:00:00.000Z");
    const second = memoryEntrySchema.parse(
      await (await postMemory(fixture, owner, { text: "Bravo lemur fact." })).json(),
    );
    expect(
      (await patchMemory(fixture, owner, second.id, { text: "Bravo lemur revised." })).status,
    ).toBe(200);
    expect((await deleteMemory(fixture, owner, second.id)).status).toBe(200);

    const restored = memoryEntrySchema.parse(
      await (await postMemory(fixture, owner, { text: "Charlie heron fact." })).json(),
    );
    expect((await deleteMemory(fixture, owner, restored.id)).status).toBe(200);
    const restoredResponse = await restoreMemory(fixture, owner, restored.id);
    expect(restoredResponse.status).toBe(200);
    expect(memoryEntrySchema.parse(await restoredResponse.json()).status).toBe("active");

    const otherDeleted = memoryEntrySchema.parse(
      await (await postMemory(fixture, other, { text: "Delta ibis secret." })).json(),
    );
    expect((await deleteMemory(fixture, other, otherDeleted.id)).status).toBe(200);

    expect(
      (await forgetDeletedMemories(fixture, owner, { origin: "https://evil.example" })).status,
    ).toBe(403);
    expect((await forgetDeletedMemories(fixture, owner, { origin: null })).status).toBe(403);
    expect(
      (
        await apiRequest(fixture.harness.app, "/api/memories/forget-deleted", {
          method: "POST",
        })
      ).status,
    ).toBe(401);
    expect(
      parseMemoryFile(
        await readFile(path.join(fixture.harness.vaultRoot, owner.id, "MEMORY.md"), "utf8"),
      ).map((entry) => entry.id),
    ).toContain(first.id);

    const response = await forgetDeletedMemories(fixture, owner);
    expect(response.status).toBe(200);
    const parsed = memoryForgetDeletedResponseSchema.parse(await response.json());
    expect(parsed.ok).toBe(true);
    expect([...parsed.forgottenIds].sort()).toEqual([first.id, second.id].sort());

    const ownerEntries = parseMemoryFile(
      await readFile(path.join(fixture.harness.vaultRoot, owner.id, "MEMORY.md"), "utf8"),
    );
    expect(ownerEntries.map((entry) => entry.id)).toEqual([restored.id]);
    expect(ownerEntries[0]?.status).toBe("active");
    const indexed = fixture.harness.db.db
      .select()
      .from(memoryIndex)
      .where(eq(memoryIndex.userId, owner.id))
      .all();
    expect(indexed.map((entry) => entry.id)).toEqual([restored.id]);

    const otherEntries = parseMemoryFile(
      await readFile(path.join(fixture.harness.vaultRoot, other.id, "MEMORY.md"), "utf8"),
    );
    expect(otherEntries.map((entry) => entry.id)).toEqual([otherDeleted.id]);
    expect(otherEntries[0]?.status).toBe("superseded");

    const dayOneHistory = parseMemoryHistoryFile(
      await readFile(
        path.join(fixture.harness.vaultRoot, owner.id, "memory", "2026-12-19.md"),
        "utf8",
      ),
    );
    expect(dayOneHistory.some((event) => event.snapshot.id === first.id)).toBe(false);
    const dayTwoHistory = parseMemoryHistoryFile(
      await readFile(
        path.join(fixture.harness.vaultRoot, owner.id, "memory", "2026-12-20.md"),
        "utf8",
      ),
    );
    expect(dayTwoHistory.some((event) => event.snapshot.id === second.id)).toBe(false);
    expect(dayTwoHistory.some((event) => event.snapshot.id === restored.id)).toBe(true);
    const otherHistory = parseMemoryHistoryFile(
      await readFile(
        path.join(fixture.harness.vaultRoot, other.id, "memory", "2026-12-20.md"),
        "utf8",
      ),
    );
    expect(otherHistory.some((event) => event.snapshot.id === otherDeleted.id)).toBe(true);

    const forgottenAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.forgotten")))
      .all();
    expect(forgottenAudits.map((row) => row.targetId).sort()).toEqual([first.id, second.id].sort());
    for (const row of forgottenAudits) {
      expect(row.metadataJson).toBe("{}");
      expect(row.targetType).toBe("memory");
    }
    expect(JSON.stringify(forgottenAudits)).not.toContain("quokka");
    expect(JSON.stringify(forgottenAudits)).not.toContain("lemur");
    const otherAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, other.id), eq(auditEvents.action, "memory.forgotten")))
      .all();
    expect(otherAudits).toHaveLength(0);

    const repeatResponse = await forgetDeletedMemories(fixture, owner);
    expect(repeatResponse.status).toBe(200);
    expect(memoryForgetDeletedResponseSchema.parse(await repeatResponse.json())).toEqual({
      ok: true,
      forgottenIds: [],
    });
    const repeatAudits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userId, owner.id), eq(auditEvents.action, "memory.forgotten")))
      .all();
    expect(repeatAudits).toHaveLength(2);
  });

  it("keeps deleted memories out of later assistant context until restored", async () => {
    const mock = await startMockProvider((_request, response) => {
      streamText(response, ["ok"]);
    });
    const fixture = await createTwoAccountFixture({
      credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
    });
    const owner = fixture.owner;
    const credentialResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/providers/credentials",
      { method: "POST", body: { provider, apiKey: ownerSecret } },
    );
    expect(credentialResponse.status).toBe(201);

    const memoryText = "The spare key hides under the blue pot.";
    const createResponse = await postMemory(fixture, owner, { text: memoryText });
    expect(createResponse.status).toBe(201);
    const entry = memoryEntrySchema.parse(await createResponse.json());
    expect((await deleteMemory(fixture, owner, entry.id)).status).toBe(200);

    const deleteConversationResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/conversations",
      { method: "POST", body: { title: "Deleted memory" } },
    );
    const deletedConversation = (await deleteConversationResponse.json()) as { id: string };
    const deletedSend = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${deletedConversation.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": randomUUID() },
        body: { content: "Where is the spare key?" },
      },
    );
    expect(deletedSend.status).toBe(200);
    await deletedSend.text();
    expect(mock.requests).toHaveLength(1);
    expect(JSON.stringify(mock.requests[0]?.body)).not.toContain(memoryText);

    expect((await restoreMemory(fixture, owner, entry.id)).status).toBe(200);
    const restoreConversationResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/conversations",
      { method: "POST", body: { title: "Restored memory" } },
    );
    const restoredConversation = (await restoreConversationResponse.json()) as { id: string };
    const restoredSend = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${restoredConversation.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": randomUUID() },
        body: { content: "Where is the spare key?" },
      },
    );
    expect(restoredSend.status).toBe(200);
    await restoredSend.text();
    expect(mock.requests).toHaveLength(2);
    expect(JSON.stringify(mock.requests[1]?.body)).toContain(memoryText);
  });

  it("keeps forgotten memories out of later assistant context", async () => {
    const mock = await startMockProvider((_request, response) => {
      streamText(response, ["ok"]);
    });
    const fixture = await createTwoAccountFixture({
      credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
    });
    const owner = fixture.owner;
    const credentialResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/providers/credentials",
      { method: "POST", body: { provider, apiKey: ownerSecret } },
    );
    expect(credentialResponse.status).toBe(201);

    const memoryText = "The spare key hides under the blue pot.";
    const createResponse = await postMemory(fixture, owner, { text: memoryText });
    expect(createResponse.status).toBe(201);
    const entry = memoryEntrySchema.parse(await createResponse.json());
    expect((await forgetMemory(fixture, owner, entry.id)).status).toBe(200);
    expect(
      parseMemoryFile(
        await readFile(path.join(fixture.harness.vaultRoot, owner.id, "MEMORY.md"), "utf8"),
      ),
    ).toEqual([]);

    const conversationResponse = await requestAs(fixture.harness.app, owner, "/api/conversations", {
      method: "POST",
      body: { title: "Forgotten memory" },
    });
    const conversation = (await conversationResponse.json()) as { id: string };
    const send = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${conversation.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": randomUUID() },
        body: { content: "Where is the spare key?" },
      },
    );
    expect(send.status).toBe(200);
    await send.text();
    expect(mock.requests).toHaveLength(1);
    expect(JSON.stringify(mock.requests[0]?.body)).not.toContain(memoryText);
  });

  it("serializes concurrent memory creates so no entry is lost", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const responses = await Promise.all(
      ["First fact.", "Second fact.", "Third fact."].map((text) =>
        postMemory(fixture, owner, { text }),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201]);
    const listResponse = await requestAs(fixture.harness.app, owner, "/api/memories");
    expect(listResponse.status).toBe(200);
    const list = memoryListResponseSchema.parse(await listResponse.json());
    expect(list.memories.map((entry) => entry.text).sort()).toEqual([
      "First fact.",
      "Second fact.",
      "Third fact.",
    ]);
  });

  it("redacts memory source references after the source conversation is deleted", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const source = await createSourceMessage(fixture, owner);
    const createdResponse = await postMemory(fixture, owner, {
      text: "The fence paint is sage green.",
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
    });
    expect(createdResponse.status).toBe(201);

    const deleted = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${source.conversationId}`,
      { method: "DELETE" },
    );
    expect(deleted.status).toBe(200);
    const listResponse = await requestAs(fixture.harness.app, owner, "/api/memories");
    const list = memoryListResponseSchema.parse(await listResponse.json());
    expect(list.memories).toHaveLength(1);
    expect(list.memories[0]).toMatchObject({
      sourceConversationId: null,
      sourceMessageId: null,
    });
  });

  it("finalizes an automatic memory create with one started-to-accepted audit row", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const source = await createSourceMessage(fixture, owner);
    const proposalId = randomUUID();
    const timestamp = new Date("2026-12-19T12:00:00.000Z");
    const text = "Automatic memory approval works.";
    fixture.harness.db.db
      .insert(memoryProposals)
      .values({
        id: proposalId,
        userId: owner.id,
        conversationId: source.conversationId,
        sourceMessageId: source.messageId,
        text,
        reason: "User stated the fact",
        status: "pending",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    const enableAccount = await requestAs(fixture.harness.app, owner, "/api/settings", {
      method: "PATCH",
      body: { autoApproveProposals: true },
    });
    expect(enableAccount.status).toBe(200);
    const options = {
      auth: fixture.harness.auth,
      db: fixture.harness.db.db,
      vaultRoot: fixture.harness.vaultRoot,
      trustedOrigins: fixture.harness.config.trustedOrigins,
      now: () => fixture.harness.clock.now,
    };
    const result = await acceptStoredMemoryProposal(options, {
      userId: owner.id,
      proposalId,
      input: {},
      mode: "automatic",
      autoContext: { conversationId: source.conversationId, messageId: source.messageId },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected automatic accept");
    expect(result.memory).toMatchObject({
      text,
      sourceConversationId: source.conversationId,
      sourceMessageId: source.messageId,
    });
    expect(result.proposal).toMatchObject({ id: proposalId, status: "accepted" });
    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.userId, owner.id))
      .all()
      .filter((audit) =>
        [
          "memory.proposal_auto_approval_started",
          "memory.proposal_auto_accepted",
          "memory.proposal_accepted",
        ].includes(audit.action),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: "memory.proposal_auto_accepted",
      targetType: "memory",
      targetId: result.memory.id,
    });
    expect(JSON.parse(audits[0]?.metadataJson ?? "{}")).toEqual({
      proposalId,
      action: "create",
      conversationId: source.conversationId,
      messageId: source.messageId,
    });
    const list = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories")).json(),
    );
    expect(list.memories.map((entry) => entry.id)).toEqual([result.memory.id]);
  });
});
