import { randomUUID } from "node:crypto";
import {
  accountExportSchema,
  accountImportResponseSchema,
  memoryExportSchema,
  memoryImportResponseSchema,
  memoryListResponseSchema,
  noteInboxListResponseSchema,
  noteListResponseSchema,
  noteSchema,
} from "@refrisson/shared";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { auditEvents, conversations, messages } from "./db/schema.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

afterEach(async () => {
  await cleanupHarnesses();
});

function app(fixture: TwoAccountFixture) {
  return fixture.harness.app;
}

async function postMemory(fixture: TwoAccountFixture, account: TestAccount, text: string) {
  const response = await requestAs(app(fixture), account, "/api/memories", {
    method: "POST",
    body: { text },
  });
  expect(response.status).toBe(201);
  return response;
}

async function listMemories(fixture: TwoAccountFixture, account: TestAccount) {
  const response = await requestAs(app(fixture), account, "/api/memories");
  expect(response.status).toBe(200);
  return memoryListResponseSchema.parse(await response.json()).memories;
}

async function importMemories(
  fixture: TwoAccountFixture,
  account: TestAccount,
  body: unknown,
  extra: { origin?: string | null } = {},
) {
  return requestAs(app(fixture), account, "/api/memories/import", {
    method: "POST",
    body,
    ...extra,
  });
}

async function seedConversation(
  fixture: TwoAccountFixture,
  account: TestAccount,
  title: string,
): Promise<string> {
  const response = await requestAs(app(fixture), account, "/api/conversations", {
    method: "POST",
    body: { title, mode: "plan", provider: "opencode-go", model: "deepseek-v4-pro" },
  });
  expect(response.status).toBe(201);
  const conversation = (await response.json()) as { id: string };
  const timestamp = new Date("2026-12-17T12:00:00.000Z");
  const db = fixture.harness.db.db;
  db.insert(messages)
    .values({
      id: randomUUID(),
      conversationId: conversation.id,
      userId: account.id,
      role: "user",
      content: "What color is the fence?",
      status: "complete",
      model: null,
      sequence: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run();
  db.insert(messages)
    .values({
      id: randomUUID(),
      conversationId: conversation.id,
      userId: account.id,
      role: "assistant",
      content: "The fence paint is sage green.",
      status: "complete",
      model: null,
      thinkingLevel: "high",
      feedback: "helpful",
      sequence: 2,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run();
  return conversation.id;
}

describe("memory and account export/import", () => {
  it("round-trips memories as JSON between accounts and re-import is idempotent", async () => {
    const fixture = await createTwoAccountFixture();
    await postMemory(fixture, fixture.owner, "The fence paint is sage green.");
    await postMemory(fixture, fixture.owner, "Bins go out on Tuesday.");
    const supersededImport = await importMemories(fixture, fixture.owner, {
      format: "json",
      memories: [{ text: "The fence paint was cream.", status: "superseded" }],
    });
    expect(supersededImport.status).toBe(200);

    const exportResponse = await requestAs(app(fixture), fixture.owner, "/api/memories/export");
    expect(exportResponse.status).toBe(200);
    expect(exportResponse.headers.get("content-disposition")).toContain("refrisson-memories.json");
    const exported = memoryExportSchema.parse(await exportResponse.json());
    expect(exported.memories).toHaveLength(3);

    const importResponse = await importMemories(fixture, fixture.other, {
      format: "json",
      memories: exported.memories.map((entry) => ({
        text: entry.text,
        status: entry.status,
        confidence: entry.confidence,
        reviewBy: entry.reviewBy,
        epistemic: entry.epistemic,
        createdAt: entry.createdAt,
      })),
    });
    expect(importResponse.status).toBe(200);
    expect(memoryImportResponseSchema.parse(await importResponse.json())).toEqual({
      imported: 3,
      skipped: 0,
    });

    const imported = await listMemories(fixture, fixture.other);
    expect(imported.map((entry) => entry.text).sort()).toEqual([
      "Bins go out on Tuesday.",
      "The fence paint is sage green.",
      "The fence paint was cream.",
    ]);
    expect(imported.find((entry) => entry.text === "The fence paint was cream.")?.status).toBe(
      "superseded",
    );
    expect(imported.every((entry) => entry.id.length > 0)).toBe(true);

    const again = await importMemories(fixture, fixture.other, {
      format: "json",
      memories: exported.memories.map((entry) => ({ text: entry.text })),
    });
    expect(memoryImportResponseSchema.parse(await again.json())).toEqual({
      imported: 0,
      skipped: 3,
    });

    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.userId, fixture.other.id))
      .all();
    expect(audits.some((row) => row.action === "memory.imported")).toBe(true);
  });

  it("round-trips memories as Markdown", async () => {
    const fixture = await createTwoAccountFixture();
    await postMemory(fixture, fixture.owner, "The spare key hides under the blue pot.");

    const exportResponse = await requestAs(
      app(fixture),
      fixture.owner,
      "/api/memories/export?format=markdown",
    );
    expect(exportResponse.status).toBe(200);
    expect(exportResponse.headers.get("content-disposition")).toContain("MEMORY.md");
    const content = await exportResponse.text();
    expect(content).toContain("The spare key hides under the blue pot.");

    const importResponse = await importMemories(fixture, fixture.other, {
      format: "markdown",
      content,
    });
    expect(importResponse.status).toBe(200);
    expect(memoryImportResponseSchema.parse(await importResponse.json())).toEqual({
      imported: 1,
      skipped: 0,
    });
    expect((await listMemories(fixture, fixture.other)).map((entry) => entry.text)).toEqual([
      "The spare key hides under the blue pot.",
    ]);
  });

  it("exports the full account and restores it into a fresh account without secrets", async () => {
    const fixture = await createTwoAccountFixture();
    await postMemory(fixture, fixture.owner, "The fence paint is sage green.");
    const noteResponse = await requestAs(app(fixture), fixture.owner, "/api/notes", {
      method: "POST",
      body: {
        title: "Garden plan",
        body: "Plant sage by the fence.",
        tags: ["garden"],
        status: "stale",
        reviewBy: "2026-12-30T00:00:00.000Z",
      },
    });
    expect(noteResponse.status).toBe(201);
    const ownerNote = noteSchema.parse(await noteResponse.json());
    const captureResponse = await requestAs(app(fixture), fixture.owner, "/api/notes/ingest", {
      method: "POST",
      body: { kind: "text", text: "Raw inbox capture.", title: "Raw capture", tags: ["inbox"] },
    });
    expect(captureResponse.status).toBe(201);
    const conversationId = await seedConversation(fixture, fixture.owner, "Fence paint");
    const timestamp = new Date("2026-12-17T12:00:00.000Z");
    fixture.harness.db.db
      .insert(conversations)
      .values({
        id: randomUUID(),
        userId: fixture.owner.id,
        title: "Secret incognito",
        incognito: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();

    const exportResponse = await requestAs(app(fixture), fixture.owner, "/api/account/export");
    expect(exportResponse.status).toBe(200);
    const rawExport = await exportResponse.text();
    expect(rawExport).not.toContain("ciphertext");
    expect(rawExport).not.toContain("Secret incognito");
    const archive = accountExportSchema.parse(JSON.parse(rawExport));
    expect(Object.keys(archive).sort()).toEqual([
      "auditEvents",
      "conversations",
      "exportedAt",
      "format",
      "memories",
      "noteInbox",
      "notes",
      "workspace",
    ]);
    expect(archive.memories).toHaveLength(1);
    expect(archive.notes.map((note) => note.title)).toEqual(["Garden plan"]);
    expect(archive.notes[0]).toMatchObject({
      status: "stale",
      reviewBy: "2026-12-30T00:00:00.000Z",
    });
    expect(archive.noteInbox.map((item) => item.title)).toEqual(["Raw capture"]);
    expect(archive.conversations).toHaveLength(1);
    expect(archive.conversations[0]?.title).toBe("Fence paint");
    expect(archive.conversations[0]).toMatchObject({
      mode: "plan",
      provider: "opencode-go",
      model: "deepseek-v4-pro",
    });
    expect(archive.conversations[0]?.messages).toHaveLength(2);
    expect(archive.conversations[0]?.messages[1]?.feedback).toBe("helpful");
    expect(archive.conversations[0]?.messages[1]?.thinkingLevel).toBe("high");

    const importResponse = await requestAs(app(fixture), fixture.other, "/api/account/import", {
      method: "POST",
      body: archive,
    });
    expect(importResponse.status).toBe(200);
    expect(accountImportResponseSchema.parse(await importResponse.json())).toEqual({
      memories: { imported: 1, skipped: 0 },
      notes: { imported: 1, skipped: 0 },
      noteInbox: { imported: 1, skipped: 0 },
      conversationsImported: 1,
      workspace: { filesImported: 0, snapshotsImported: 0 },
    });

    expect((await listMemories(fixture, fixture.other)).map((entry) => entry.text)).toEqual([
      "The fence paint is sage green.",
    ]);
    const notesResponse = await requestAs(app(fixture), fixture.other, "/api/notes");
    const restoredNotes = noteListResponseSchema.parse(await notesResponse.json()).notes;
    expect(restoredNotes.map((note) => note.title)).toEqual(["Garden plan"]);
    expect(restoredNotes[0]?.id).not.toBe(ownerNote.id);
    expect(restoredNotes[0]).toMatchObject({
      status: "stale",
      reviewBy: "2026-12-30T00:00:00.000Z",
    });
    const restoredInbox = noteInboxListResponseSchema.parse(
      await (await requestAs(app(fixture), fixture.other, "/api/note-inbox")).json(),
    );
    expect(restoredInbox.items.map((item) => item.title)).toEqual(["Raw capture"]);

    const restoredConversations = fixture.harness.db.db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, fixture.other.id))
      .all();
    expect(restoredConversations).toHaveLength(1);
    expect(restoredConversations[0]).toMatchObject({
      mode: "plan",
      provider: "opencode-go",
      model: "deepseek-v4-pro",
    });

    const restoredMessages = fixture.harness.db.db
      .select()
      .from(messages)
      .where(and(eq(messages.userId, fixture.other.id), eq(messages.role, "assistant")))
      .all();
    expect(restoredMessages).toHaveLength(1);
    expect(restoredMessages[0]?.content).toBe("The fence paint is sage green.");
    expect(restoredMessages[0]?.feedback).toBe("helpful");
    expect(restoredMessages[0]?.thinkingLevel).toBe("high");
    expect(restoredMessages[0]?.conversationId).not.toBe(conversationId);

    const again = await requestAs(app(fixture), fixture.other, "/api/account/import", {
      method: "POST",
      body: archive,
    });
    const againParsed = accountImportResponseSchema.parse(await again.json());
    expect(againParsed.memories).toEqual({ imported: 0, skipped: 1 });
    expect(againParsed.notes).toEqual({ imported: 0, skipped: 1 });
    expect(againParsed.noteInbox).toEqual({ imported: 0, skipped: 1 });
  });

  it("rejects unauthenticated, bad-origin, malformed, and oversized imports", async () => {
    const fixture = await createTwoAccountFixture();
    await postMemory(fixture, fixture.owner, "Owner-only fence fact.");

    expect((await apiRequest(app(fixture), "/api/memories/export")).status).toBe(401);
    expect((await apiRequest(app(fixture), "/api/account/export")).status).toBe(401);
    expect(
      (
        await apiRequest(app(fixture), "/api/memories/import", {
          method: "POST",
          body: { format: "json", memories: [] },
        })
      ).status,
    ).toBe(401);

    const badOrigin = await importMemories(
      fixture,
      fixture.owner,
      { format: "json", memories: [] },
      { origin: "https://evil.test" },
    );
    expect(badOrigin.status).toBe(403);

    expect(
      (await importMemories(fixture, fixture.owner, { format: "yaml", content: "x" })).status,
    ).toBe(400);
    expect(
      (
        await importMemories(fixture, fixture.owner, {
          format: "json",
          memories: [{ text: "" }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await importMemories(fixture, fixture.owner, {
          format: "markdown",
          content: "not a memory file",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await importMemories(fixture, fixture.owner, {
          format: "json",
          memories: Array.from({ length: 1001 }, () => ({ text: "Repeated import text." })),
        })
      ).status,
    ).toBe(400);
    expect(
      (await requestAs(app(fixture), fixture.owner, "/api/memories/export?format=yaml")).status,
    ).toBe(400);
  });

  it("audits memory and account exports without exported content", async () => {
    const fixture = await createTwoAccountFixture();
    const exportText = "Owner secret export fact.";
    await postMemory(fixture, fixture.owner, exportText);

    expect(
      (await requestAs(app(fixture), fixture.owner, "/api/memories/export?format=json")).status,
    ).toBe(200);
    expect(
      (await requestAs(app(fixture), fixture.owner, "/api/memories/export?format=markdown")).status,
    ).toBe(200);
    expect((await requestAs(app(fixture), fixture.owner, "/api/account/export")).status).toBe(200);

    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.userId, fixture.owner.id))
      .all();
    const memoryExports = audits
      .filter((row) => row.action === "memory.exported")
      .map((row) => JSON.parse(row.metadataJson) as Record<string, unknown>);
    expect(memoryExports).toHaveLength(2);
    expect(memoryExports.map((metadata) => metadata.format).sort()).toEqual(["json", "markdown"]);
    const accountExport = audits.find((row) => row.action === "account.exported");
    expect(accountExport).toMatchObject({
      targetType: "account",
      targetId: fixture.owner.id,
    });
    expect(JSON.parse(accountExport?.metadataJson ?? "{}")).toEqual({
      memories: 1,
      notes: 0,
      conversations: 0,
      workspaceFiles: 0,
      workspaceSnapshots: 0,
    });
    expect(JSON.stringify(audits)).not.toContain(exportText);
  });

  it("never leaks the other account's memories in an export", async () => {
    const fixture = await createTwoAccountFixture();
    await postMemory(fixture, fixture.owner, "Owner secret fence fact.");
    await postMemory(fixture, fixture.other, "Other account gate fact.");

    const ownerExport = memoryExportSchema.parse(
      await (await requestAs(app(fixture), fixture.owner, "/api/memories/export")).json(),
    );
    expect(ownerExport.memories.map((entry) => entry.text)).toEqual(["Owner secret fence fact."]);

    const otherArchive = accountExportSchema.parse(
      await (await requestAs(app(fixture), fixture.other, "/api/account/export")).json(),
    );
    expect(otherArchive.memories.map((entry) => entry.text)).toEqual(["Other account gate fact."]);
    expect(otherArchive.notes).toEqual([]);
    expect(otherArchive.conversations).toEqual([]);
  });

  it("imports account archives larger than the default body limit, which still applies elsewhere", async () => {
    const fixture = await createTwoAccountFixture();
    const bigBody = "x".repeat(600 * 1024);
    const archive = {
      format: "refrisson-account-export-v1",
      exportedAt: "2026-12-17T13:00:00.000Z",
      memories: [],
      notes: [
        {
          id: "big-note",
          title: "Big note",
          body: bigBody,
          tags: [],
          sourceUrl: null,
          createdAt: "2026-12-17T13:00:00.000Z",
          updatedAt: "2026-12-17T13:00:00.000Z",
        },
      ],
      conversations: [],
      auditEvents: [],
    };
    const response = await requestAs(app(fixture), fixture.other, "/api/account/import", {
      method: "POST",
      body: archive,
    });
    expect(response.status).toBe(200);
    expect(accountImportResponseSchema.parse(await response.json()).notes).toEqual({
      imported: 1,
      skipped: 0,
    });

    const oversized = await apiRequest(app(fixture), "/api/memories", {
      method: "POST",
      account: fixture.owner,
      rawBody: JSON.stringify({ text: "a".repeat(600 * 1024) }),
    });
    expect(oversized.status).toBe(413);
  });
});
