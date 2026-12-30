import {
  conversationSchema,
  type MemoryProposal,
  memoryEntrySchema,
  memoryListResponseSchema,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { auditEvents, memoryProposals } from "./db/schema.js";
import {
  createMemoryTools,
  MEMORY_GET_TOOL_NAME,
  MEMORY_PROPOSE_MAX_CALLS,
  MEMORY_PROPOSE_TOOL_NAME,
  MEMORY_SEARCH_MAX_CALLS,
  MEMORY_SEARCH_MAX_LIMIT,
  MEMORY_SEARCH_TOOL_NAME,
  type MemoryToolRun,
} from "./memory-tools.js";
import {
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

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

async function deleteMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
): Promise<void> {
  const response = await requestAs(fixture.harness.app, account, `/api/memories/${id}`, {
    method: "DELETE",
  });
  expect(response.status).toBe(200);
}

async function invokeTool(
  run: MemoryToolRun,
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

afterEach(async () => {
  await cleanupHarnesses();
});

describe("memory tools", () => {
  it("searches active account memories, emits stable citations, and reads by ID", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const fence = await postMemory(fixture, fixture.owner, "The garden fence paint is sage green.");
    const bins = await postMemory(fixture, fixture.owner, "Bins go out on Tuesday.");
    const otherMemory = await postMemory(
      fixture,
      fixture.other,
      "The garden fence paint is purple.",
    );

    const run = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const emitted: unknown[] = [];
    run.setCitationEmitter((citation) => emitted.push(citation));

    const first = await invokeTool(run, MEMORY_SEARCH_TOOL_NAME, {
      query: "garden fence paint",
    });
    expect(first.isError).toBe(false);
    const firstText = resultText(first);
    expect(firstText).toContain(`Memory ID: ${fence.id}`);
    expect(firstText).toContain("[1]");
    expect(firstText).toContain("The garden fence paint is sage green.");
    expect(firstText).toContain("Do not invent memory citations");
    expect(firstText).not.toContain("purple");

    expect(run.citations()).toEqual([
      {
        id: `memory-${fence.id}`,
        index: 1,
        kind: "memory",
        title: "The garden fence paint is sage green.",
        meta: "Review by 2027-06-17",
      },
    ]);
    expect(emitted).toHaveLength(1);

    const repeated = await invokeTool(run, MEMORY_SEARCH_TOOL_NAME, {
      query: "paint",
    });
    expect(resultText(repeated)).toContain(`Memory ID: ${fence.id}`);
    expect(run.citations()).toHaveLength(1);
    expect(emitted).toHaveLength(1);

    const read = await invokeTool(run, MEMORY_GET_TOOL_NAME, { id: bins.id });
    expect(read.isError).toBe(false);
    expect(resultText(read)).toContain("[2]");
    expect(resultText(read)).toContain("Bins go out on Tuesday.");
    expect(run.citations()[1]).toMatchObject({
      id: `memory-${bins.id}`,
      index: 2,
      kind: "memory",
      title: "Bins go out on Tuesday.",
    });
    expect(emitted).toHaveLength(2);

    const readAgain = await invokeTool(run, MEMORY_GET_TOOL_NAME, { id: fence.id });
    expect(resultText(readAgain)).toContain("[1]");
    expect(run.citations()).toHaveLength(2);
    expect(emitted).toHaveLength(2);

    const noMatches = await invokeTool(run, MEMORY_SEARCH_TOOL_NAME, {
      query: "spare key",
    });
    expect(noMatches.isError).toBe(false);
    expect(resultText(noMatches)).toContain("No active memories matched");
    expect(run.citations()).toHaveLength(2);

    const otherRun = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.other.id,
    });
    const otherSearch = await invokeTool(otherRun, MEMORY_SEARCH_TOOL_NAME, {
      query: "garden fence",
    });
    expect(resultText(otherSearch)).toContain("purple");
    expect(resultText(otherSearch)).not.toContain("sage green");
    expect(otherRun.citations()).toHaveLength(1);

    await deleteMemory(fixture, fixture.owner, bins.id);
    const deleted = await invokeTool(run, MEMORY_GET_TOOL_NAME, { id: bins.id });
    expect(deleted.isError).toBe(true);
    expect(resultText(deleted)).toBe("Memory not found");
    expect(run.citations()).toHaveLength(2);

    const otherOwned = await invokeTool(run, MEMORY_GET_TOOL_NAME, { id: otherMemory.id });
    expect(otherOwned.isError).toBe(true);
    expect(resultText(otherOwned)).toBe("Memory not found");
  });

  it("caps search results and enforces validation, abort, and call limits", async () => {
    const fixture = await createTwoAccountFixture();
    for (let index = 1; index <= MEMORY_SEARCH_MAX_LIMIT + 1; index += 1) {
      await postMemory(fixture, fixture.owner, `Paint sample number ${index}.`);
    }
    const run = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });

    const capped = await invokeTool(run, MEMORY_SEARCH_TOOL_NAME, {
      query: "paint",
      limit: MEMORY_SEARCH_MAX_LIMIT + 10,
    });
    expect(capped.isError).toBe(false);
    expect(run.citations()).toHaveLength(MEMORY_SEARCH_MAX_LIMIT);
    expect(resultText(capped)).toContain(`[${MEMORY_SEARCH_MAX_LIMIT}]`);
    expect(resultText(capped)).not.toContain(`[${MEMORY_SEARCH_MAX_LIMIT + 1}]`);

    const invalid = await invokeTool(run, MEMORY_SEARCH_TOOL_NAME, { query: "   !!!   " });
    expect(invalid.isError).toBe(true);
    expect(resultText(invalid)).toBe("Memory search query is invalid");
    const tooLong = await invokeTool(run, MEMORY_SEARCH_TOOL_NAME, {
      query: "x".repeat(201),
    });
    expect(tooLong.isError).toBe(true);
    expect(resultText(tooLong)).toBe("Memory search query is invalid");

    const aborted = new AbortController();
    aborted.abort();
    const abortedSearch = await invokeTool(
      run,
      MEMORY_SEARCH_TOOL_NAME,
      { query: "paint" },
      aborted.signal,
    );
    expect(abortedSearch.isError).toBe(true);
    expect(resultText(abortedSearch)).toBe("Memory search was aborted");
    const abortedRead = await invokeTool(
      run,
      MEMORY_GET_TOOL_NAME,
      { id: "memory-1" },
      aborted.signal,
    );
    expect(abortedRead.isError).toBe(true);
    expect(resultText(abortedRead)).toBe("Memory read was aborted");

    for (let index = 1; index < MEMORY_SEARCH_MAX_CALLS; index += 1) {
      const result = await invokeTool(run, MEMORY_SEARCH_TOOL_NAME, { query: "paint" });
      expect(result.isError).toBe(false);
    }
    const exhausted = await invokeTool(run, MEMORY_SEARCH_TOOL_NAME, { query: "paint" });
    expect(exhausted.isError).toBe(true);
    expect(resultText(exhausted)).toContain("call limit reached");
  });

  it("stores a pending proposal, emits it, audits without text, and enforces limits", async () => {
    const fixture = await createTwoAccountFixture();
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
    });
    expect(run.tools.map((tool) => tool.name)).toContain(MEMORY_PROPOSE_TOOL_NAME);
    const emitted: MemoryProposal[] = [];
    run.setProposalEmitter((proposal) => emitted.push(proposal));

    const invalid = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, { text: "   " });
    expect(invalid.isError).toBe(true);
    const oversized = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, { text: "x".repeat(501) });
    expect(oversized.isError).toBe(true);

    const proposed = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      text: '  "The garden fence paint is sage green."  ',
      reason: "User confirmed the colour",
    });
    expect(proposed.isError).toBe(false);
    expect(resultText(proposed)).toContain("not saved as memory");

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      text: "The garden fence paint is sage green.",
      reason: "User confirmed the colour",
    });
    expect(emitted[0]?.sourceMessageId).toBeUndefined();

    const rows = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.userId, fixture.owner.id))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: emitted[0]?.id,
      conversationId: conversation.id,
      sourceMessageId: null,
      text: "The garden fence paint is sage green.",
      status: "pending",
    });

    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "memory.proposed"))
      .all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ targetType: "memory_proposal", targetId: emitted[0]?.id });
    expect(audits[0]?.metadataJson).not.toContain("sage green");

    // No memory was written.
    const memories = await requestAs(fixture.harness.app, fixture.owner, "/api/memories");
    expect(memories.status).toBe(200);
    expect(memoryListResponseSchema.parse(await memories.json()).memories).toHaveLength(0);

    for (let call = 1; call < MEMORY_PROPOSE_MAX_CALLS; call += 1) {
      const extra = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
        text: `Extra fact ${call}.`,
      });
      expect(extra.isError).toBe(false);
    }
    const exhausted = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, { text: "One more." });
    expect(exhausted.isError).toBe(true);
    expect(resultText(exhausted)).toContain("call limit reached");
  });

  it("detects conflicts and proposes memory updates and deletes", async () => {
    const fixture = await createTwoAccountFixture();
    const fence = await postMemory(fixture, fixture.owner, "The garden fence paint is sage green.");
    const conflicting = await postMemory(
      fixture,
      fixture.owner,
      "The garden fence paint is navy blue.",
    );
    const conversationResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/conversations",
      { method: "POST", body: {} },
    );
    expect(conversationResponse.status).toBe(201);
    const conversation = conversationSchema.parse(await conversationResponse.json());
    const run = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      proposalStore: { db: fixture.harness.db.db, conversationId: conversation.id },
    });
    const emitted: MemoryProposal[] = [];
    run.setProposalEmitter((proposal) => emitted.push(proposal));

    const createResult = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      text: "The garden fence paint is forest green.",
      reason: "User corrected the colour",
    });
    expect(createResult.isError).toBe(false);
    expect(resultText(createResult)).toContain("Potential conflict");
    expect(resultText(createResult)).toContain(fence.id);
    expect(resultText(createResult)).toContain(conflicting.id);
    expect(emitted[0]).toMatchObject({
      action: "create",
      text: "The garden fence paint is forest green.",
    });

    const updateResult = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      action: "update",
      memoryId: fence.id,
      text: "The garden fence paint is forest green.",
      reason: "User corrected the colour",
    });
    expect(updateResult.isError).toBe(false);
    expect(emitted[1]).toMatchObject({
      action: "update",
      targetMemoryId: fence.id,
      previousText: fence.text,
      text: "The garden fence paint is forest green.",
    });
    expect(resultText(updateResult)).toContain(conflicting.id);
    expect(resultText(updateResult)).not.toContain(`[${fence.id}]`);

    const deleteResult = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      action: "delete",
      memoryId: conflicting.id,
      reason: "Resolve the conflict",
    });
    expect(deleteResult.isError).toBe(false);
    expect(emitted[2]).toMatchObject({
      action: "delete",
      targetMemoryId: conflicting.id,
      previousText: conflicting.text,
      text: conflicting.text,
    });
    const missing = await invokeTool(run, MEMORY_PROPOSE_TOOL_NAME, {
      action: "delete",
      memoryId: "missing-memory",
    });
    expect(missing.isError).toBe(true);
    expect(resultText(missing)).toBe("Memory not found");

    const rows = fixture.harness.db.db
      .select()
      .from(memoryProposals)
      .where(eq(memoryProposals.userId, fixture.owner.id))
      .all();
    expect(rows.map((row) => row.action).sort()).toEqual(["create", "delete", "update"]);
    expect(rows.find((row) => row.action === "update")).toMatchObject({
      targetMemoryId: fence.id,
      previousText: fence.text,
    });
  });

  it("does not offer memory_propose without a proposal store", async () => {
    const fixture = await createTwoAccountFixture();
    const run = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    expect(run.tools.map((tool) => tool.name)).not.toContain(MEMORY_PROPOSE_TOOL_NAME);
  });

  it("prepares bounded saved-context matches, emits citations, and drops weak overlap", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const fence = await postMemory(fixture, fixture.owner, "The garden fence paint is sage green.");
    await postMemory(fixture, fixture.owner, "The garden gate is oak.");
    await postMemory(fixture, fixture.owner, "Bins go out on Tuesday.");
    const shed = await postMemory(fixture, fixture.owner, "The shed door paint is navy blue.");

    const run = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const emitted: unknown[] = [];
    run.setCitationEmitter((citation) => emitted.push(citation));

    const context = await run.prepareContext("What paint did I choose for the fence?");
    expect(context).toContain("Saved account memories matched");
    expect(context).toContain(`Memory ID: ${fence.id}`);
    expect(context).toContain("[1]");
    expect(context).toContain("The garden fence paint is sage green.");
    expect(context).not.toContain(shed.id);
    expect(context).not.toContain("navy blue");
    expect(run.citations()).toHaveLength(1);
    expect(emitted).toHaveLength(1);

    const repeated = await run.prepareContext("What paint did I choose for the fence?");
    expect(repeated).toContain(`Memory ID: ${fence.id}`);
    expect(run.citations()).toHaveLength(1);
    expect(emitted).toHaveLength(1);

    const weak = await run.prepareContext("What about the garden?");
    expect(weak).toBe("");
    expect(run.citations()).toHaveLength(1);

    const distinctive = await run.prepareContext("When do the bins go out?");
    expect(distinctive).toContain("Bins go out on Tuesday.");
  });
});
