import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { memoryEntrySchema } from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { conversations, memoryIndex, messages } from "./db/schema.js";
import {
  MEMORY_REVIEW_DAYS,
  MemoryFileError,
  parseMemoryFile,
  rebuildMemoryIndex,
  serializeMemoryFile,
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

  it("rejects unsupported content, duplicate IDs, and bad rows", () => {
    expect(() => parseMemoryFile("Plain notes without a memory table.")).toThrow(MemoryFileError);
    const entry = entryFixture();
    expect(() => parseMemoryFile(serializeMemoryFile([entry, entry]))).toThrow(MemoryFileError);
    const file = serializeMemoryFile([entry]).replace("| active |", "| unknown |");
    expect(() => parseMemoryFile(file)).toThrow(MemoryFileError);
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

  it("loads memory into later sessions and excludes it from incognito sessions", async () => {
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

    const incognitoConversationResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/conversations",
      { method: "POST", body: { title: "Incognito", incognito: true } },
    );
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
    await incognitoSend.text();
    expect(mock.requests).toHaveLength(2);
    expect(JSON.stringify(mock.requests[1]?.body)).not.toContain(memoryText);
  });
});
