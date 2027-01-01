import { randomUUID } from "node:crypto";
import {
  conversationSchema,
  type NoteProposal,
  noteListResponseSchema,
  noteProposalAcceptResponseSchema,
  noteSchema,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { auditEvents, noteProposals } from "./db/schema.js";
import {
  createCitationIndexAllocator,
  createMemoryTools,
  MEMORY_SEARCH_TOOL_NAME,
} from "./memory-tools.js";
import {
  createNoteTools,
  NOTE_LIST_TOOL_NAME,
  NOTE_READ_TOOL_NAME,
  NOTE_SEARCH_MAX_CALLS,
  NOTE_SEARCH_MAX_LIMIT,
  NOTE_SEARCH_TOOL_NAME,
  NOTE_WRITE_MAX_CALLS,
  NOTE_WRITE_TOOL_NAME,
  type NoteToolRun,
} from "./note-tools.js";
import { writeNoteFile } from "./notes.js";
import {
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

async function postNote(
  fixture: TwoAccountFixture,
  account: TestAccount,
  input: { title: string; body: string; tags?: string[] },
) {
  const response = await requestAs(fixture.harness.app, account, "/api/notes", {
    method: "POST",
    body: { tags: [], ...input },
  });
  expect(response.status).toBe(201);
  return noteSchema.parse(await response.json());
}

async function deleteNote(fixture: TwoAccountFixture, account: TestAccount, id: string) {
  const response = await requestAs(fixture.harness.app, account, `/api/notes/${id}`, {
    method: "DELETE",
  });
  expect(response.status).toBe(200);
}

async function invokeTool(
  run: NoteToolRun,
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

describe("note tools", () => {
  it("searches and reads only active notes", async () => {
    const fixture = await createTwoAccountFixture();
    const active = await postNote(fixture, fixture.owner, {
      title: "Active fence note",
      body: "Paint the fence sage green.",
    });
    const staleResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/notes", {
      method: "POST",
      body: {
        title: "Stale fence note",
        body: "Paint the fence blue.",
        status: "stale",
      },
    });
    expect(staleResponse.status).toBe(201);
    const stale = noteSchema.parse(await staleResponse.json());
    const archivedResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/notes", {
      method: "POST",
      body: {
        title: "Archived fence note",
        body: "Paint the fence white.",
        status: "archived",
      },
    });
    expect(archivedResponse.status).toBe(201);
    const archived = noteSchema.parse(await archivedResponse.json());

    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const result = await invokeTool(run, NOTE_SEARCH_TOOL_NAME, { query: "fence paint" });
    expect(result.isError).toBe(false);
    const text = resultText(result);
    expect(text).toContain(active.title);
    expect(text).not.toContain(stale.title);
    expect(text).not.toContain(archived.title);
    const archivedRead = await invokeTool(run, NOTE_READ_TOOL_NAME, { id: archived.id });
    expect(archivedRead.isError).toBe(true);
    const context = await run.prepareContext("fence paint");
    expect(context).toContain(active.title);
    expect(context).not.toContain(stale.title);
    expect(context).not.toContain(archived.title);
  });

  it("searches account notes, emits stable citations, and reads by ID", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const nodeNote = await postNote(fixture, fixture.owner, {
      title: "Installing Node.js on Ubuntu 22.04",
      body: "Install Node with the NodeSource setup script, then verify with node --version.",
      tags: ["nodejs", "ubuntu"],
    });
    const fenceNote = await postNote(fixture, fixture.owner, {
      title: "Garden fence repaint",
      body: "The fence paint is sage green this year.",
    });
    const otherNote = await postNote(fixture, fixture.other, {
      title: "Installing Node.js on Ubuntu 22.04",
      body: "Other account NodeSource secret setup.",
      tags: ["nodejs"],
    });
    const sourcedId = randomUUID();
    await writeNoteFile(fixture.harness.vaultRoot, fixture.owner.id, {
      id: sourcedId,
      title: "Archived Symfony release notes",
      body: "Upgrade notes from the archived page.",
      tags: [],
      sourceUrl: "https://example.com/symfony/upgrade",
      sourceMessageId: null,
      epistemic: "verified",
      status: "active",
      reviewBy: null,
      createdAt: "2026-12-19T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:00.000Z",
    });

    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const emitted: unknown[] = [];
    run.setCitationEmitter((citation) => emitted.push(citation));

    const first = await invokeTool(run, NOTE_SEARCH_TOOL_NAME, {
      query: "installing node ubuntu",
    });
    expect(first.isError).toBe(false);
    const firstText = resultText(first);
    expect(firstText).toContain(`Note ID: ${nodeNote.id}`);
    expect(firstText).toContain("[1]");
    expect(firstText).toContain("Install Node with the NodeSource setup script");
    expect(firstText).toContain("Do not invent note citations");
    expect(firstText).not.toContain("secret setup");

    expect(run.citations()).toEqual([
      {
        id: `note-${nodeNote.id}`,
        index: 1,
        kind: "note",
        title: "Installing Node.js on Ubuntu 22.04",
        meta: "Note · Updated 2026-12-19 · Evidence: none · Status: active · Review by: none · Tags: nodejs, ubuntu",
        snippet: "Install Node with the NodeSource setup script, then verify with node --version.",
      },
    ]);
    expect(emitted).toHaveLength(1);

    const repeated = await invokeTool(run, NOTE_SEARCH_TOOL_NAME, { query: "nodejs" });
    expect(resultText(repeated)).toContain(`Note ID: ${nodeNote.id}`);
    expect(run.citations()).toHaveLength(1);
    expect(emitted).toHaveLength(1);

    const read = await invokeTool(run, NOTE_READ_TOOL_NAME, { id: fenceNote.id });
    expect(read.isError).toBe(false);
    expect(resultText(read)).toContain("[2]");
    expect(resultText(read)).toContain("The fence paint is sage green this year.");
    expect(run.citations()[1]).toMatchObject({
      id: `note-${fenceNote.id}`,
      index: 2,
      kind: "note",
      title: "Garden fence repaint",
      meta: "Note · Updated 2026-12-19 · Evidence: none · Status: active · Review by: none · Tags: none",
    });
    expect(emitted).toHaveLength(2);

    const readAgain = await invokeTool(run, NOTE_READ_TOOL_NAME, { id: nodeNote.id });
    expect(resultText(readAgain)).toContain("[1]");
    expect(run.citations()).toHaveLength(2);
    expect(emitted).toHaveLength(2);

    const sourced = await invokeTool(run, NOTE_READ_TOOL_NAME, { id: sourcedId });
    expect(sourced.isError).toBe(false);
    expect(resultText(sourced)).toContain("Source URL: https://example.com/symfony/upgrade");
    expect(run.citations()[2]).toMatchObject({
      id: `note-${sourcedId}`,
      index: 3,
      kind: "note",
      url: "https://example.com/symfony/upgrade",
    });

    const noMatches = await invokeTool(run, NOTE_SEARCH_TOOL_NAME, { query: "spare key" });
    expect(noMatches.isError).toBe(false);
    expect(resultText(noMatches)).toContain("No notes matched");
    expect(run.citations()).toHaveLength(3);

    const otherRun = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.other.id,
    });
    const otherSearch = await invokeTool(otherRun, NOTE_SEARCH_TOOL_NAME, {
      query: "installing node",
    });
    expect(resultText(otherSearch)).toContain("secret setup");
    expect(resultText(otherSearch)).not.toContain("NodeSource setup script, then verify");
    expect(otherRun.citations()).toHaveLength(1);

    await deleteNote(fixture, fixture.owner, fenceNote.id);
    const deleted = await invokeTool(run, NOTE_READ_TOOL_NAME, { id: fenceNote.id });
    expect(deleted.isError).toBe(true);
    expect(resultText(deleted)).toBe("Note not found");
    expect(run.citations()).toHaveLength(3);

    const otherOwned = await invokeTool(run, NOTE_READ_TOOL_NAME, { id: otherNote.id });
    expect(otherOwned.isError).toBe(true);
    expect(resultText(otherOwned)).toBe("Note not found");
  });

  it("shares one citation sequence with memory tools when given an allocator", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const note = await postNote(fixture, fixture.owner, {
      title: "Fence notes",
      body: "Fence paint details.",
    });
    const memoryResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/memories", {
      method: "POST",
      body: { text: "The garden fence paint is sage green." },
    });
    expect(memoryResponse.status).toBe(201);

    const allocator = createCitationIndexAllocator();
    const memoryRun = createMemoryTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      citationAllocator: allocator,
    });
    const noteRun = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      citationAllocator: allocator,
    });
    const memoryTool = memoryRun.tools.find((item) => item.name === MEMORY_SEARCH_TOOL_NAME);
    if (!memoryTool) throw new Error("Missing memory_search tool");
    const memoryResult = await memoryTool.execute(
      "call-1",
      { query: "fence paint" } as never,
      undefined,
      undefined,
      {} as never,
    );
    expect(memoryResult.isError).toBe(false);
    expect(
      memoryResult.content
        .map((block) => (block.type === "text" ? (block.text ?? "") : ""))
        .join(""),
    ).toContain("[1]");

    const noteResult = await invokeTool(noteRun, NOTE_SEARCH_TOOL_NAME, { query: "fence" });
    expect(noteResult.isError).toBe(false);
    expect(resultText(noteResult)).toContain("[2]");
    expect(memoryRun.citations()[0]).toMatchObject({ index: 1, kind: "memory" });
    expect(noteRun.citations()[0]).toMatchObject({
      id: `note-${note.id}`,
      index: 2,
      kind: "note",
    });
  });

  it("caps search results and enforces validation, abort, and call limits", async () => {
    const fixture = await createTwoAccountFixture();
    for (let index = 1; index <= NOTE_SEARCH_MAX_LIMIT + 1; index += 1) {
      await postNote(fixture, fixture.owner, {
        title: `Paint sample ${index}`,
        body: `Paint sample number ${index}.`,
      });
    }
    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });

    const capped = await invokeTool(run, NOTE_SEARCH_TOOL_NAME, {
      query: "paint",
      limit: NOTE_SEARCH_MAX_LIMIT + 10,
    });
    expect(capped.isError).toBe(false);
    expect(run.citations()).toHaveLength(NOTE_SEARCH_MAX_LIMIT);
    expect(resultText(capped)).toContain(`[${NOTE_SEARCH_MAX_LIMIT}]`);
    expect(resultText(capped)).not.toContain(`[${NOTE_SEARCH_MAX_LIMIT + 1}]`);

    const invalid = await invokeTool(run, NOTE_SEARCH_TOOL_NAME, { query: "   !!!   " });
    expect(invalid.isError).toBe(true);
    expect(resultText(invalid)).toBe("Note search query is invalid");
    const tooLong = await invokeTool(run, NOTE_SEARCH_TOOL_NAME, {
      query: "x".repeat(201),
    });
    expect(tooLong.isError).toBe(true);
    expect(resultText(tooLong)).toBe("Note search query is invalid");

    const aborted = new AbortController();
    aborted.abort();
    const abortedSearch = await invokeTool(
      run,
      NOTE_SEARCH_TOOL_NAME,
      { query: "paint" },
      aborted.signal,
    );
    expect(abortedSearch.isError).toBe(true);
    expect(resultText(abortedSearch)).toBe("Note search was aborted");
    const abortedRead = await invokeTool(
      run,
      NOTE_READ_TOOL_NAME,
      { id: "note-1" },
      aborted.signal,
    );
    expect(abortedRead.isError).toBe(true);
    expect(resultText(abortedRead)).toBe("Note read was aborted");

    for (let index = 1; index < NOTE_SEARCH_MAX_CALLS; index += 1) {
      const result = await invokeTool(run, NOTE_SEARCH_TOOL_NAME, { query: "paint" });
      expect(result.isError).toBe(false);
    }
    const exhausted = await invokeTool(run, NOTE_SEARCH_TOOL_NAME, { query: "paint" });
    expect(exhausted.isError).toBe(true);
    expect(resultText(exhausted)).toContain("call limit reached");
  });

  it("stores a pending note proposal, emits it, audits without text, and enforces limits", async () => {
    const fixture = await createTwoAccountFixture();
    const conversationResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/conversations",
      { method: "POST", body: {} },
    );
    expect(conversationResponse.status).toBe(201);
    const conversation = conversationSchema.parse(await conversationResponse.json());

    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      proposalStore: { db: fixture.harness.db.db, conversationId: conversation.id },
    });
    expect(run.tools.map((tool) => tool.name)).toContain(NOTE_WRITE_TOOL_NAME);
    const emitted: NoteProposal[] = [];
    run.setProposalEmitter((proposal) => emitted.push(proposal));

    const invalidBody = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      title: "Staging deploy",
      body: "   ",
    });
    expect(invalidBody.isError).toBe(true);
    const invalidTags = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      title: "Staging deploy",
      body: "Clear the cache first.",
      tags: ["one", "two", "three", "four", "five", "six"],
    });
    expect(invalidTags.isError).toBe(true);

    const proposed = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      title: "  Staging   deploy  ",
      body: "Clear the cache before deploying.",
      tags: ["Deploy", "staging"],
      reason: "User asked to record the deploy step",
    });
    expect(proposed.isError).toBe(false);
    expect(resultText(proposed)).toContain("not saved as a note");

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      title: "Staging deploy",
      body: "Clear the cache before deploying.",
      tags: ["deploy", "staging"],
      reason: "User asked to record the deploy step",
    });

    const rows = fixture.harness.db.db
      .select()
      .from(noteProposals)
      .where(eq(noteProposals.userId, fixture.owner.id))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: emitted[0]?.id,
      conversationId: conversation.id,
      status: "pending",
    });

    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "note.proposed"))
      .all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ targetType: "note_proposal", targetId: emitted[0]?.id });
    expect(audits[0]?.metadataJson).not.toContain("Staging deploy");

    // No note was written.
    const notes = await requestAs(fixture.harness.app, fixture.owner, "/api/notes");
    expect(notes.status).toBe(200);
    expect(noteListResponseSchema.parse(await notes.json()).notes).toHaveLength(0);

    for (let call = 1; call < NOTE_WRITE_MAX_CALLS; call += 1) {
      const extra = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
        title: `Extra ${call}`,
        body: "Extra body.",
      });
      expect(extra.isError).toBe(false);
    }
    const exhausted = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      title: "One more",
      body: "One more body.",
    });
    expect(exhausted.isError).toBe(true);
    expect(resultText(exhausted)).toContain("call limit reached");
  });

  it("defaults evidence and review-by when an accepted agent create omits them", async () => {
    const fixture = await createTwoAccountFixture();
    const conversationResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/conversations",
      { method: "POST", body: {} },
    );
    expect(conversationResponse.status).toBe(201);
    const conversation = conversationSchema.parse(await conversationResponse.json());
    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      proposalStore: { db: fixture.harness.db.db, conversationId: conversation.id },
    });
    const emitted: NoteProposal[] = [];
    run.setProposalEmitter((proposal) => emitted.push(proposal));
    const proposed = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      title: "Rain gauge log",
      body: "Check the rain gauge weekly.",
    });
    expect(proposed.isError).toBe(false);
    const accepted = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/note-proposals/${emitted[0]?.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(accepted.status).toBe(200);
    const note = noteProposalAcceptResponseSchema.parse(await accepted.json()).note;
    expect(note?.epistemic).toBe("assumption");
    expect(note).not.toBeNull();
    expect(Date.parse(note?.reviewBy ?? "") - Date.parse(note?.createdAt ?? "")).toBe(
      30 * 24 * 60 * 60 * 1000,
    );
  });

  it("proposes updates and deletes for existing notes without changing them", async () => {
    const fixture = await createTwoAccountFixture();
    const note = await postNote(fixture, fixture.owner, {
      title: "Garden plan",
      body: "Paint the fence.",
      tags: ["garden"],
    });
    const conversationResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/conversations",
      { method: "POST", body: {} },
    );
    expect(conversationResponse.status).toBe(201);
    const conversation = conversationSchema.parse(await conversationResponse.json());
    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      proposalStore: { db: fixture.harness.db.db, conversationId: conversation.id },
    });
    const emitted: NoteProposal[] = [];
    run.setProposalEmitter((proposal) => emitted.push(proposal));

    const updateResult = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: note.id,
      body: "Paint the fence sage green.",
      reason: "User added the paint colour",
    });
    expect(updateResult.isError).toBe(false);
    expect(resultText(updateResult)).toContain("not saved as a note");
    expect(emitted[0]).toMatchObject({
      action: "update",
      targetNoteId: note.id,
      targetTitle: "Garden plan",
      title: "Garden plan",
      body: "Paint the fence sage green.",
      tags: [],
      changedFields: ["body"],
    });

    const deleteResult = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "delete",
      noteId: note.id,
      reason: "User asked to delete it",
    });
    expect(deleteResult.isError).toBe(false);
    expect(emitted[1]).toMatchObject({
      action: "delete",
      targetNoteId: note.id,
      targetTitle: "Garden plan",
      title: "Garden plan",
      body: "",
      tags: [],
      changedFields: [],
    });

    const missing = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "delete",
      noteId: "missing-note",
    });
    expect(missing.isError).toBe(true);
    expect(resultText(missing)).toBe("Note not found");

    const notes = noteListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, fixture.owner, "/api/notes")).json(),
    );
    expect(notes.notes).toEqual([
      expect.objectContaining({ id: note.id, title: "Garden plan", excerpt: "Paint the fence." }),
    ]);
    const rows = fixture.harness.db.db
      .select()
      .from(noteProposals)
      .where(eq(noteProposals.userId, fixture.owner.id))
      .all();
    expect(rows.map((row) => row.action).sort()).toEqual(["delete", "update"]);
    for (const row of rows) {
      expect(row).toMatchObject({ targetNoteId: note.id, targetTitle: "Garden plan" });
    }
  });

  it("does not offer note_write without a proposal store", async () => {
    const fixture = await createTwoAccountFixture();
    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    expect(run.tools.map((tool) => tool.name)).not.toContain(NOTE_WRITE_TOOL_NAME);
  });

  it("prepares saved note matches and an index without weak overlap", async () => {
    const fixture = await createTwoAccountFixture();
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const garden = await postNote(fixture, fixture.owner, {
      title: "Garden plan",
      body: "Plant tomatoes and basil in the raised bed in spring.",
      tags: ["garden"],
    });
    const bins = await postNote(fixture, fixture.owner, {
      title: "Bins schedule",
      body: "Bins go out on Tuesday.",
      tags: ["home"],
    });
    await postNote(fixture, fixture.owner, {
      title: "Home maintenance",
      body: "Inspect gutters and windows each spring.",
    });
    const node = await postNote(fixture, fixture.owner, {
      title: "Installing Node.js on Ubuntu 22.04",
      body: "Install Node with the NodeSource setup script, then verify with node --version.",
      tags: ["nodejs", "ubuntu"],
    });
    const evidence = await postNote(fixture, fixture.owner, {
      title: "Paint preference",
      body: "The fence paint should stay sage green.",
      tags: ["garden"],
    });
    const updated = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/notes/${evidence.id}`,
      {
        method: "PATCH",
        body: { epistemic: "opinion" },
      },
    );
    expect(updated.status).toBe(200);

    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const emitted: unknown[] = [];
    run.setCitationEmitter((citation) => emitted.push(citation));

    const plantContext = await run.prepareContext(
      "What should I plant in the raised bed this spring?",
    );
    expect(plantContext).toContain("Saved notes matched");
    expect(plantContext).toContain(`Note ID: ${garden.id}`);
    expect(plantContext).toContain("Plant tomatoes and basil");
    expect(plantContext).toContain("[1]");
    expect(plantContext).not.toContain("Inspect gutters");
    expect(run.citations()).toHaveLength(1);
    expect(emitted).toHaveLength(1);

    const titleContext = await run.prepareContext("When are the bins collected?");
    expect(titleContext).toContain(`Note ID: ${bins.id}`);
    expect(titleContext).toContain("Bins go out on Tuesday.");
    expect(run.citations()).toHaveLength(2);

    const distinctive = await run.prepareContext("What does NodeSource install?");
    expect(distinctive).toContain(`Note ID: ${node.id}`);
    expect(distinctive).toContain("NodeSource setup script");

    const weak = await run.prepareContext("What is spring?");
    expect(weak).toContain("Saved notes index");
    expect(weak).not.toContain("Saved notes matched");
    expect(weak).not.toContain("Plant tomatoes");

    const opinionContext = await run.prepareContext("What paint should the fence stay?");
    expect(opinionContext).toContain(`Note ID: ${evidence.id}`);
    expect(opinionContext).toContain("Evidence: opinion");
    expect(opinionContext).toContain("[4]");

    const unrelated = await run.prepareContext("What is the capital of France?");
    expect(unrelated).toContain("Saved notes index");
    expect(unrelated).toContain("Garden plan");
    expect(unrelated).toContain("Bins schedule");
    expect(unrelated).toContain("Call note_read");
    expect(unrelated).not.toContain("Inspect gutters and windows each spring.");
    expect(emitted).toHaveLength(4);

    const otherRun = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.other.id,
    });
    expect(await otherRun.prepareContext("What should I plant?")).toBe("");
  });

  it("proposes note metadata without including untouched bodies and applies clears on accept", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const longBody = `${"Long note paragraph. ".repeat(1500)}END`;
    expect(longBody.length).toBeGreaterThan(20_000);
    const longNote = await postNote(fixture, owner, {
      title: "Long garden note",
      body: longBody,
      tags: ["garden"],
    });
    const emptyNote = await postNote(fixture, owner, {
      title: "Empty garden note",
      body: "",
      tags: ["garden"],
    });
    const conversationResponse = await requestAs(fixture.harness.app, owner, "/api/conversations", {
      method: "POST",
      body: {},
    });
    const conversation = conversationSchema.parse(await conversationResponse.json());
    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
      proposalStore: { db: fixture.harness.db.db, conversationId: conversation.id },
    });
    const emitted: NoteProposal[] = [];
    run.setProposalEmitter((proposal) => emitted.push(proposal));

    const archive = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: longNote.id,
      status: "archived",
      epistemic: "verified",
      reviewBy: "2027-02-10T00:00:00.000Z",
    });
    expect(archive.isError).toBe(false);
    expect(archive.details).toMatchObject({
      kind: "note",
      action: "update",
      status: "pending",
    });
    const reviewPath = (archive.details as { reviewPath: string }).reviewPath;
    expect(reviewPath).toBe(
      `/proposals?kind=note&id=${encodeURIComponent((archive.details as { id: string }).id)}`,
    );
    expect(resultText(archive)).toContain((archive.details as { id: string }).id);
    expect(resultText(archive)).toContain(reviewPath);
    expect(emitted[0]).toMatchObject({
      action: "update",
      targetNoteId: longNote.id,
      title: "Long garden note",
      body: "",
      tags: [],
      changedFields: [],
      noteStatus: "archived",
      epistemic: "verified",
      reviewBy: "2027-02-10T00:00:00.000Z",
    });
    expect(resultText(archive).length).toBeLessThan(1000);
    const row = fixture.harness.db.db
      .select()
      .from(noteProposals)
      .where(eq(noteProposals.id, emitted[0]?.id ?? ""))
      .get();
    expect(row?.body).toBe("");
    expect(row?.changesJson).toContain("changedFields");

    const notesBefore = noteListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/notes")).json(),
    );
    expect(notesBefore.notes.find((note) => note.id === longNote.id)).toMatchObject({
      status: "active",
      epistemic: null,
      reviewBy: null,
    });

    // Concurrent body edit must survive a metadata-only proposal acceptance.
    const concurrentBody = "Concurrent edit preserved.";
    const patched = await requestAs(fixture.harness.app, owner, `/api/notes/${longNote.id}`, {
      method: "PATCH",
      body: { body: concurrentBody },
    });
    expect(patched.status).toBe(200);
    const accepted = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${emitted[0]?.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(accepted.status).toBe(200);
    const acceptedBody = noteProposalAcceptResponseSchema.parse(await accepted.json());
    expect(acceptedBody.note).toMatchObject({
      id: longNote.id,
      status: "archived",
      epistemic: "verified",
      reviewBy: "2027-02-10T00:00:00.000Z",
      body: concurrentBody,
    });

    const clear = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: longNote.id,
      epistemic: null,
      reviewBy: null,
    });
    expect(clear.isError).toBe(false);
    const clearProposalId = emitted.at(-1)?.id;
    expect(emitted.at(-1)).toMatchObject({
      epistemic: null,
      reviewBy: null,
      changedFields: [],
    });
    const cleared = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${clearProposalId}/accept`,
      { method: "POST", body: {} },
    );
    expect(cleared.status).toBe(200);
    expect(noteProposalAcceptResponseSchema.parse(await cleared.json()).note).toMatchObject({
      epistemic: null,
      reviewBy: null,
      body: concurrentBody,
    });

    const emptyProposal = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: emptyNote.id,
      status: "stale",
    });
    expect(emptyProposal.isError).toBe(false);
    const emptyAccepted = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${emitted.at(-1)?.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(emptyAccepted.status).toBe(200);
    expect(noteProposalAcceptResponseSchema.parse(await emptyAccepted.json()).note).toMatchObject({
      id: emptyNote.id,
      status: "stale",
      body: "",
    });

    const noChanges = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: longNote.id,
      status: "archived",
    });
    expect(noChanges.isError).toBe(true);
    const emptyFields = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: longNote.id,
    });
    expect(emptyFields.isError).toBe(true);
    const deleteWithChange = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "delete",
      noteId: longNote.id,
      status: "archived",
    });
    expect(deleteWithChange.isError).toBe(true);
    const invalidReviewBy = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: longNote.id,
      reviewBy: "not-a-date",
    });
    expect(invalidReviewBy.isError).toBe(true);
    const otherResponse = await requestAs(
      fixture.harness.app,
      fixture.other,
      `/api/note-proposals/${emitted[0]?.id}/accept`,
      {
        method: "POST",
        body: {},
      },
    );
    expect(otherResponse.status).toBe(403);
    const rejected = await invokeTool(run, NOTE_WRITE_TOOL_NAME, {
      action: "update",
      noteId: longNote.id,
      title: "Rejected title",
    });
    const rejectedId = emitted.at(-1)?.id;
    const dismiss = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${rejectedId}/dismiss`,
      { method: "POST" },
    );
    expect(dismiss.status).toBe(200);
    const finalNote = noteSchema.parse(
      await (await requestAs(fixture.harness.app, owner, `/api/notes/${longNote.id}`)).json(),
    );
    expect(finalNote.title).toBe("Long garden note");
    void rejected;
  });

  it("counts normalized tags before note paging and varies them by status filter", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;
    await postNote(fixture, owner, {
      title: "Garden one",
      body: "Body one",
      tags: ["Garden", "Home"],
    });
    await postNote(fixture, owner, { title: "Garden two", body: "Body two", tags: ["garden"] });
    const archivedResponse = await requestAs(fixture.harness.app, owner, "/api/notes", {
      method: "POST",
      body: {
        title: "Archived garden",
        body: "Archived body",
        tags: ["GARDEN", "Archive"],
        status: "archived",
      },
    });
    expect(archivedResponse.status).toBe(201);
    await postNote(fixture, other, { title: "Other garden", body: "Other", tags: ["garden"] });
    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
    });
    const activePage = await invokeTool(run, NOTE_LIST_TOOL_NAME, { limit: 1, offset: 0 });
    expect(activePage.isError).toBe(false);
    const activeDetails = activePage.details as {
      total: number;
      tags: Array<{ tag: string; count: number }>;
      nextOffset: number | null;
    };
    expect(activeDetails.total).toBe(2);
    expect(activeDetails.tags).toEqual([
      { tag: "garden", count: 2 },
      { tag: "home", count: 1 },
    ]);
    expect(activeDetails.nextOffset).toBe(1);
    expect(resultText(activePage)).toContain("garden (2)");
    expect(resultText(activePage)).not.toContain("Archive (");
    expect(resultText(activePage)).not.toContain("other");

    const emptyPage = await invokeTool(run, NOTE_LIST_TOOL_NAME, { limit: 1, offset: 40 });
    expect(emptyPage.isError).toBe(false);
    expect(emptyPage.details).toMatchObject({
      tags: [
        { tag: "garden", count: 2 },
        { tag: "home", count: 1 },
      ],
    });
    expect(resultText(emptyPage)).toContain("garden (2)");

    const allPage = await invokeTool(run, NOTE_LIST_TOOL_NAME, {
      status: "all",
      limit: 1,
      offset: 0,
    });
    const allDetails = allPage.details as {
      total: number;
      tags: Array<{ tag: string; count: number }>;
    };
    expect(allDetails.total).toBe(3);
    expect(allDetails.tags).toEqual([
      { tag: "garden", count: 3 },
      { tag: "archive", count: 1 },
      { tag: "home", count: 1 },
    ]);
    expect(resultText(allPage)).toContain("archive (1)");

    const filteredTag = await invokeTool(run, NOTE_LIST_TOOL_NAME, { tag: "home" });
    const filteredDetails = filteredTag.details as { tags: Array<{ tag: string; count: number }> };
    expect(filteredDetails.tags).toEqual([
      { tag: "garden", count: 1 },
      { tag: "home", count: 1 },
    ]);
  });

  it("exposes note metadata and filters by evidence and review due date", async () => {
    const fixture = await createTwoAccountFixture();
    const base = {
      tags: ["garden"],
      sourceUrl: null,
      sourceMessageId: null,
      createdAt: "2026-12-19T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:00.000Z",
    };
    await writeNoteFile(fixture.harness.vaultRoot, fixture.owner.id, {
      ...base,
      id: "due-verified",
      title: "Due verified note",
      body: "Verified body.",
      epistemic: "verified",
      status: "active",
      reviewBy: "2026-01-01T00:00:00.000Z",
    });
    await writeNoteFile(fixture.harness.vaultRoot, fixture.owner.id, {
      ...base,
      id: "future-assumption",
      title: "Future assumption note",
      body: "Assumption body.",
      epistemic: "assumption",
      status: "active",
      reviewBy: "2027-01-01T00:00:00.000Z",
    });
    await writeNoteFile(fixture.harness.vaultRoot, fixture.owner.id, {
      ...base,
      id: "unlabeled",
      title: "Unlabeled note",
      body: "Unlabeled body.",
      epistemic: null,
      status: "active",
      reviewBy: null,
    });
    await writeNoteFile(fixture.harness.vaultRoot, fixture.owner.id, {
      ...base,
      id: "archived-due",
      title: "Archived due note",
      body: "Archived body.",
      epistemic: "verified",
      status: "archived",
      reviewBy: "2026-01-01T00:00:00.000Z",
    });
    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const read = await invokeTool(run, NOTE_READ_TOOL_NAME, { id: "due-verified" });
    expect(read.isError).toBe(false);
    expect(resultText(read)).toContain("Evidence: verified");
    expect(resultText(read)).toContain("Review by: 2026-01-01T00:00:00.000Z");
    expect(read.details).toMatchObject({
      id: "due-verified",
      epistemic: "verified",
      reviewBy: "2026-01-01T00:00:00.000Z",
      tags: ["garden"],
      status: "active",
    });
    expect((read.details as { contentHash: string }).contentHash).toMatch(/^[0-9a-f]{64}$/);
    const listIds = async (args: Record<string, unknown>) => {
      const result = await invokeTool(run, NOTE_LIST_TOOL_NAME, args);
      expect(result.isError).toBe(false);
      const details = result.details as { notes: Array<{ id: string }> };
      return details.notes.map((note) => note.id);
    };
    expect(await listIds({ epistemic: "verified" })).toEqual(["due-verified"]);
    expect(await listIds({ epistemic: "none" })).toEqual(["unlabeled"]);
    expect(await listIds({ reviewDueBefore: "2026-06-01" })).toEqual(["due-verified"]);
    expect(await listIds({ epistemic: "verified", reviewDueBefore: "2025-01-01" })).toEqual([]);
    const verifiedList = await invokeTool(run, NOTE_LIST_TOOL_NAME, { epistemic: "verified" });
    expect(verifiedList.details).toMatchObject({
      notes: [{ id: "due-verified", epistemic: "verified", reviewBy: "2026-01-01T00:00:00.000Z" }],
    });
    const invalid = await invokeTool(run, NOTE_LIST_TOOL_NAME, { reviewDueBefore: "2027-02-30" });
    expect(invalid.isError).toBe(true);
    expect(resultText(invalid)).toContain("Note list filter is invalid");
  });

  it("walks note links by depth without revisiting cycle targets", async () => {
    const fixture = await createTwoAccountFixture();
    const base = {
      tags: [],
      sourceUrl: null,
      sourceMessageId: null,
      epistemic: null,
      status: "active" as const,
      reviewBy: null,
      createdAt: "2026-12-19T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:00.000Z",
    };
    await writeNoteFile(fixture.harness.vaultRoot, fixture.owner.id, {
      ...base,
      id: "link-a",
      title: "Link A",
      body: "Go to [[Link B]].",
    });
    await writeNoteFile(fixture.harness.vaultRoot, fixture.owner.id, {
      ...base,
      id: "link-b",
      title: "Link B",
      body: "Go to [[Link C]].",
    });
    await writeNoteFile(fixture.harness.vaultRoot, fixture.owner.id, {
      ...base,
      id: "link-c",
      title: "Link C",
      body: "Back to [[Link A]].",
    });
    const run = createNoteTools({
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const depth0 = await invokeTool(run, NOTE_READ_TOOL_NAME, { id: "link-a", linkDepth: 0 });
    expect(depth0.details).toMatchObject({ links: [] });
    const depth2 = await invokeTool(run, NOTE_READ_TOOL_NAME, { id: "link-a", linkDepth: 2 });
    expect(depth2.details).toMatchObject({
      links: [
        { fromNoteId: "link-a", id: "link-b", title: "Link B", depth: 1 },
        { fromNoteId: "link-b", id: "link-c", title: "Link C", depth: 2 },
      ],
    });
    expect(resultText(depth2)).toContain("Linked notes:");
    expect(resultText(depth2)).not.toContain("link-a`");
  });
});
