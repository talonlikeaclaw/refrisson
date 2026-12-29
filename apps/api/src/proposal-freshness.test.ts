import { randomUUID } from "node:crypto";
import {
  conversationSchema,
  memoryEntrySchema,
  memoryListResponseSchema,
  memoryProposalDismissResponseSchema,
  noteListResponseSchema,
  noteProposalDismissResponseSchema,
  noteSchema,
} from "@refrisson/shared";
import { afterEach, describe, expect, it } from "vitest";
import { memoryProposals, noteProposals } from "./db/schema.js";
import { createNoteTools, NOTE_WRITE_TOOL_NAME } from "./note-tools.js";
import {
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

async function createConversation(
  fixture: TwoAccountFixture,
  account: TestAccount,
): Promise<string> {
  const response = await requestAs(fixture.harness.app, account, "/api/conversations", {
    method: "POST",
    body: {},
  });
  expect(response.status).toBe(201);
  return conversationSchema.parse(await response.json()).id;
}

describe("proposal freshness", () => {
  afterEach(cleanupHarnesses);

  it("rejects stale memory update and delete proposals but accepts fresh ones", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const conversationId = await createConversation(fixture, owner);
    const createdResponse = await requestAs(fixture.harness.app, owner, "/api/memories", {
      method: "POST",
      body: { text: "The fence paint is sage green." },
    });
    expect(createdResponse.status).toBe(201);
    const memory = memoryEntrySchema.parse(await createdResponse.json());
    const timestamp = new Date("2026-12-19T12:00:00.000Z");
    const staleUpdateId = randomUUID();
    const staleDeleteId = randomUUID();
    const staleDismissId = randomUUID();
    fixture.harness.db.db
      .insert(memoryProposals)
      .values([
        {
          id: staleUpdateId,
          userId: owner.id,
          conversationId,
          sourceMessageId: null,
          action: "update",
          targetMemoryId: memory.id,
          previousText: "The fence paint is white.",
          text: "The fence paint is forest green.",
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: staleDeleteId,
          userId: owner.id,
          conversationId,
          sourceMessageId: null,
          action: "delete",
          targetMemoryId: memory.id,
          previousText: "The fence paint is white.",
          text: "The fence paint is white.",
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: staleDismissId,
          userId: owner.id,
          conversationId,
          sourceMessageId: null,
          action: "update",
          targetMemoryId: memory.id,
          previousText: "The fence paint is white.",
          text: "The fence paint is blue.",
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      ])
      .run();

    const staleUpdate = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${staleUpdateId}/accept`,
      { method: "POST", body: { text: "The fence paint is forest green." } },
    );
    expect(staleUpdate.status).toBe(409);
    expect(await staleUpdate.json()).toMatchObject({
      code: "MEMORY_PROPOSAL_STALE",
      error: expect.stringContaining("changed"),
    });
    const afterStaleUpdate = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories")).json(),
    );
    expect(afterStaleUpdate.memories.find((entry) => entry.id === memory.id)?.text).toBe(
      memory.text,
    );

    const staleDelete = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${staleDeleteId}/accept`,
      { method: "POST", body: {} },
    );
    expect(staleDelete.status).toBe(409);
    expect(await staleDelete.json()).toMatchObject({ code: "MEMORY_PROPOSAL_STALE" });
    const afterStaleDelete = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories?status=active")).json(),
    );
    expect(afterStaleDelete.memories.some((entry) => entry.id === memory.id)).toBe(true);

    const dismissResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${staleDismissId}/dismiss`,
      { method: "POST" },
    );
    expect(dismissResponse.status).toBe(200);
    expect(
      memoryProposalDismissResponseSchema.parse(await dismissResponse.json()).proposal.status,
    ).toBe("dismissed");

    const freshUpdateId = randomUUID();
    fixture.harness.db.db
      .insert(memoryProposals)
      .values({
        id: freshUpdateId,
        userId: owner.id,
        conversationId,
        sourceMessageId: null,
        action: "update",
        targetMemoryId: memory.id,
        previousText: memory.text,
        text: "The fence paint is forest green.",
        reason: null,
        status: "pending",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    const freshUpdate = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${freshUpdateId}/accept`,
      { method: "POST", body: {} },
    );
    expect(freshUpdate.status).toBe(200);
    const updatedBody = (await freshUpdate.json()) as {
      memory: { id: string; text: string };
    };
    expect(updatedBody.memory).toMatchObject({
      id: memory.id,
      text: "The fence paint is forest green.",
    });

    const freshDeleteId = randomUUID();
    fixture.harness.db.db
      .insert(memoryProposals)
      .values({
        id: freshDeleteId,
        userId: owner.id,
        conversationId,
        sourceMessageId: null,
        action: "delete",
        targetMemoryId: memory.id,
        previousText: "The fence paint is forest green.",
        text: "The fence paint is forest green.",
        reason: null,
        status: "pending",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    const freshDelete = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${freshDeleteId}/accept`,
      { method: "POST", body: {} },
    );
    expect(freshDelete.status).toBe(200);
    const activeMemories = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories?status=active")).json(),
    );
    expect(activeMemories.memories).toHaveLength(0);
  });

  it("rejects stale note update and delete proposals but accepts fresh ones", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const conversationId = await createConversation(fixture, owner);
    const createdResponse = await requestAs(fixture.harness.app, owner, "/api/notes", {
      method: "POST",
      body: { title: "Garden plan", body: "Paint the fence.", tags: ["garden"] },
    });
    expect(createdResponse.status).toBe(201);
    const note = noteSchema.parse(await createdResponse.json());
    const snapshot = {
      title: note.title,
      body: note.body,
      tags: note.tags,
      status: note.status,
      epistemic: note.epistemic,
      reviewBy: note.reviewBy,
    };
    const timestamp = new Date("2026-12-19T12:00:00.000Z");
    const staleUpdateId = randomUUID();
    const staleDeleteId = randomUUID();
    const staleDismissId = randomUUID();
    fixture.harness.db.db
      .insert(noteProposals)
      .values([
        {
          id: staleUpdateId,
          userId: owner.id,
          conversationId,
          sourceMessageId: null,
          action: "update",
          targetNoteId: note.id,
          targetTitle: note.title,
          title: note.title,
          body: "Paint the fence sage green.",
          tagsJson: "[]",
          changesJson: JSON.stringify({ changedFields: ["body"], snapshot }),
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: staleDeleteId,
          userId: owner.id,
          conversationId,
          sourceMessageId: null,
          action: "delete",
          targetNoteId: note.id,
          targetTitle: note.title,
          title: note.title,
          body: "",
          tagsJson: "[]",
          changesJson: JSON.stringify({ changedFields: [], snapshot }),
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: staleDismissId,
          userId: owner.id,
          conversationId,
          sourceMessageId: null,
          action: "update",
          targetNoteId: note.id,
          targetTitle: note.title,
          title: note.title,
          body: "Paint the fence blue.",
          tagsJson: "[]",
          changesJson: JSON.stringify({ changedFields: ["body"], snapshot }),
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      ])
      .run();

    const concurrentEdit = await requestAs(fixture.harness.app, owner, `/api/notes/${note.id}`, {
      method: "PATCH",
      body: { body: "Paint the fence blue." },
    });
    expect(concurrentEdit.status).toBe(200);

    const staleUpdate = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${staleUpdateId}/accept`,
      { method: "POST", body: {} },
    );
    expect(staleUpdate.status).toBe(409);
    expect(await staleUpdate.json()).toMatchObject({
      code: "NOTE_PROPOSAL_STALE",
      error: expect.stringContaining("changed"),
    });
    const afterStaleUpdate = await requestAs(fixture.harness.app, owner, `/api/notes/${note.id}`);
    expect(noteSchema.parse(await afterStaleUpdate.json()).body).toBe("Paint the fence blue.");

    const staleDelete = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${staleDeleteId}/accept`,
      { method: "POST", body: {} },
    );
    expect(staleDelete.status).toBe(409);
    expect(await staleDelete.json()).toMatchObject({ code: "NOTE_PROPOSAL_STALE" });
    expect((await requestAs(fixture.harness.app, owner, `/api/notes/${note.id}`)).status).toBe(200);

    const dismissResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${staleDismissId}/dismiss`,
      { method: "POST" },
    );
    expect(dismissResponse.status).toBe(200);
    expect(
      noteProposalDismissResponseSchema.parse(await dismissResponse.json()).proposal.status,
    ).toBe("dismissed");

    const currentSnapshot = {
      ...snapshot,
      body: "Paint the fence blue.",
    };
    const freshUpdateId = randomUUID();
    fixture.harness.db.db
      .insert(noteProposals)
      .values({
        id: freshUpdateId,
        userId: owner.id,
        conversationId,
        sourceMessageId: null,
        action: "update",
        targetNoteId: note.id,
        targetTitle: note.title,
        title: note.title,
        body: "Paint the fence sage green.",
        tagsJson: JSON.stringify(note.tags),
        changesJson: JSON.stringify({
          changedFields: ["body"],
          snapshot: currentSnapshot,
        }),
        reason: null,
        status: "pending",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    const freshUpdate = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${freshUpdateId}/accept`,
      { method: "POST", body: {} },
    );
    expect(freshUpdate.status).toBe(200);
    const updatedNote = noteSchema.parse(
      await (await requestAs(fixture.harness.app, owner, `/api/notes/${note.id}`)).json(),
    );
    expect(updatedNote.body).toBe("Paint the fence sage green.");

    const freshSnapshot = { ...currentSnapshot, body: updatedNote.body };
    const freshDeleteId = randomUUID();
    fixture.harness.db.db
      .insert(noteProposals)
      .values({
        id: freshDeleteId,
        userId: owner.id,
        conversationId,
        sourceMessageId: null,
        action: "delete",
        targetNoteId: note.id,
        targetTitle: note.title,
        title: note.title,
        body: "",
        tagsJson: "[]",
        changesJson: JSON.stringify({ changedFields: [], snapshot: freshSnapshot }),
        reason: null,
        status: "pending",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    const freshDelete = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${freshDeleteId}/accept`,
      { method: "POST", body: {} },
    );
    expect(freshDelete.status).toBe(200);
    const afterDelete = noteListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/notes")).json(),
    );
    expect(afterDelete.notes).toHaveLength(0);
  });

  it("rejects a stale memory merge when the secondary memory changed", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const conversationId = await createConversation(fixture, owner);
    const createdAt = new Date("2026-12-19T12:00:00.000Z");
    fixture.harness.clock.now = createdAt;
    const primaryResponse = await requestAs(fixture.harness.app, owner, "/api/memories", {
      method: "POST",
      body: { text: "The garden fence paint is sage green." },
    });
    expect(primaryResponse.status).toBe(201);
    const primary = memoryEntrySchema.parse(await primaryResponse.json());
    const secondaryResponse = await requestAs(fixture.harness.app, owner, "/api/memories", {
      method: "POST",
      body: { text: "The garden gate is oak." },
    });
    expect(secondaryResponse.status).toBe(201);
    const secondary = memoryEntrySchema.parse(await secondaryResponse.json());
    const staleMergeId = randomUUID();
    fixture.harness.db.db
      .insert(memoryProposals)
      .values({
        id: staleMergeId,
        userId: owner.id,
        conversationId,
        sourceMessageId: null,
        action: "merge",
        targetMemoryId: primary.id,
        secondaryMemoryId: secondary.id,
        previousText: primary.text,
        text: "The garden fence paint is sage green. The garden gate is oak.",
        reason: "Merge duplicate memories",
        status: "pending",
        createdAt,
        updatedAt: createdAt,
      })
      .run();

    fixture.harness.clock.now = new Date("2026-12-19T12:05:00.000Z");
    const editedSecondary = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memories/${secondary.id}`,
      { method: "PATCH", body: { text: "The garden gate is cedar." } },
    );
    expect(editedSecondary.status).toBe(200);

    const staleMerge = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${staleMergeId}/accept`,
      { method: "POST", body: {} },
    );
    expect(staleMerge.status).toBe(409);
    expect(await staleMerge.json()).toMatchObject({
      code: "MEMORY_PROPOSAL_STALE",
      error: expect.stringContaining("changed"),
    });
    const memoriesAfter = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories?status=active")).json(),
    );
    expect(memoriesAfter.memories.find((entry) => entry.id === secondary.id)?.text).toBe(
      "The garden gate is cedar.",
    );
    expect(memoriesAfter.memories.find((entry) => entry.id === primary.id)?.text).toBe(
      primary.text,
    );

    const freshMergeId = randomUUID();
    fixture.harness.db.db
      .insert(memoryProposals)
      .values({
        id: freshMergeId,
        userId: owner.id,
        conversationId,
        sourceMessageId: null,
        action: "merge",
        targetMemoryId: primary.id,
        secondaryMemoryId: secondary.id,
        previousText: primary.text,
        text: "The garden fence paint is sage green. The garden gate is cedar.",
        reason: "Merge duplicate memories",
        status: "pending",
        createdAt: fixture.harness.clock.now,
        updatedAt: fixture.harness.clock.now,
      })
      .run();
    const freshMerge = await requestAs(
      fixture.harness.app,
      owner,
      `/api/memory-proposals/${freshMergeId}/accept`,
      { method: "POST", body: {} },
    );
    expect(freshMerge.status).toBe(200);
    const memoriesFinal = memoryListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/memories")).json(),
    );
    expect(memoriesFinal.memories.find((entry) => entry.id === secondary.id)?.status).toBe(
      "superseded",
    );
  });

  it("stores a note snapshot when a note tool creates an update proposal", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const conversationId = await createConversation(fixture, owner);
    const createdResponse = await requestAs(fixture.harness.app, owner, "/api/notes", {
      method: "POST",
      body: { title: "Garden plan", body: "Paint the fence.", tags: ["garden"] },
    });
    expect(createdResponse.status).toBe(201);
    const note = noteSchema.parse(await createdResponse.json());
    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
      proposalStore: { db: fixture.harness.db.db, conversationId },
    });
    const tool = run.tools.find((item) => item.name === NOTE_WRITE_TOOL_NAME);
    if (!tool) throw new Error("Missing note_write tool");
    const result = await tool.execute(
      "call-1",
      {
        action: "update",
        noteId: note.id,
        body: "Paint the fence sage green.",
      } as never,
      undefined,
      undefined,
      {} as never,
    );
    expect(result.isError).toBe(false);
    const row = fixture.harness.db.db.select().from(noteProposals).get();
    if (!row) throw new Error("Expected a pending note proposal");
    const changes = JSON.parse(row.changesJson ?? "{}") as {
      snapshot?: { title: string; body: string; tags: string[] };
    };
    expect(changes.snapshot).toMatchObject({
      title: note.title,
      body: note.body,
      tags: note.tags,
    });

    const concurrentEdit = await requestAs(fixture.harness.app, owner, `/api/notes/${note.id}`, {
      method: "PATCH",
      body: { body: "Paint the fence blue." },
    });
    expect(concurrentEdit.status).toBe(200);
    const accept = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${row.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(accept.status).toBe(409);
    expect(await accept.json()).toMatchObject({ code: "NOTE_PROPOSAL_STALE" });
  });
});
