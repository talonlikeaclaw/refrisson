import { randomBytes, randomUUID } from "node:crypto";
import {
  type ChatStreamEvent,
  type Conversation,
  type ConversationMessageListResponse,
  chatStreamEventSchema,
  conversationCompactResponseSchema,
  conversationMessageListResponseSchema,
  conversationSchema,
  memoryEntrySchema,
  memoryListResponseSchema,
  memoryProposalListResponseSchema,
  noteListResponseSchema,
  noteProposalListResponseSchema,
  noteSchema,
} from "@refrisson/shared";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { SearchConfig } from "./config.js";
import { recoverInterruptedTurns } from "./conversations.js";
import {
  activityEvents,
  auditEvents,
  conversations,
  messageRequests,
  messageSources,
  messages,
} from "./db/schema.js";
import {
  closeMockProviders,
  type MockHandler,
  type MockProvider,
  startMockProvider,
  startSse,
  streamText,
  streamToolCall,
  writeSseChunk,
} from "./test/fake-provider.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";
import type { PageFetcher } from "./web-tools.js";

const provider = "opencode-go";
const model = "deepseek-v4.1-flash";
const ownerSecret = `test-owner-${randomBytes(12).toString("hex")}`;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function parseSseEvents(text: string): ChatStreamEvent[] {
  return text
    .split("\n\n")
    .map((block) => block.trim())
    .filter(Boolean)
    .flatMap((block) => {
      const dataLine = block.split("\n").find((line) => line.startsWith("data:"));
      if (!dataLine) return [];
      return [JSON.parse(dataLine.slice(5).trim()) as ChatStreamEvent];
    });
}

function eventText(events: ChatStreamEvent[]): string {
  return events
    .filter(
      (event): event is Extract<ChatStreamEvent, { type: "message.delta" }> =>
        event.type === "message.delta",
    )
    .map((event) => event.delta)
    .join("");
}

function createSseReader(response: Response): {
  next(): Promise<ChatStreamEvent | null>;
  cancel(): Promise<void>;
} {
  if (!response.body) throw new Error("Response has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  async function next(): Promise<ChatStreamEvent | null> {
    while (true) {
      const separator = buffer.indexOf("\n\n");
      if (separator >= 0) {
        const block = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        const dataLine = block.split("\n").find((line) => line.startsWith("data:"));
        if (!dataLine) continue;
        return JSON.parse(dataLine.slice(5).trim()) as ChatStreamEvent;
      }
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  }

  return {
    next,
    cancel: async () => {
      await reader.cancel().catch(() => undefined);
    },
  };
}

async function storeCredential(
  fixture: TwoAccountFixture,
  account: TestAccount,
  apiKey: string,
  credentialProvider = provider,
): Promise<void> {
  const response = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
    account,
    method: "POST",
    body: { provider: credentialProvider, apiKey },
  });
  expect(response.status).toBe(201);
}

async function createFixture(
  handler: MockHandler,
  options: { searchConfig?: Partial<SearchConfig>; fetchPage?: PageFetcher } = {},
): Promise<{ fixture: TwoAccountFixture; mock: MockProvider }> {
  const mock = await startMockProvider(handler);
  const fixture = await createTwoAccountFixture({
    credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
    searchConfig: options.searchConfig,
    fetchPage: options.fetchPage,
  });
  return { fixture, mock };
}

async function createConversation(
  fixture: TwoAccountFixture,
  account: TestAccount,
  body: Record<string, unknown> = {},
): Promise<Conversation> {
  const response = await requestAs(fixture.harness.app, account, "/api/conversations", {
    method: "POST",
    body,
  });
  expect(response.status).toBe(201);
  return conversationSchema.parse(await response.json());
}

function sendMessage(
  fixture: TwoAccountFixture,
  account: TestAccount,
  conversationId: string,
  content: string,
  idempotencyKey: string = randomUUID(),
  search?: boolean,
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: { "idempotency-key": idempotencyKey },
    body: search === undefined ? { content } : { content, search },
  });
}

function editMessage(
  fixture: TwoAccountFixture,
  account: TestAccount,
  conversationId: string,
  messageId: string,
  content: string,
  idempotencyKey: string = randomUUID(),
  search?: boolean,
): Promise<Response> {
  return requestAs(
    fixture.harness.app,
    account,
    `/api/conversations/${conversationId}/messages/${messageId}/edit`,
    {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: search === undefined ? { content } : { content, search },
    },
  );
}

function proposeMemory(
  fixture: TwoAccountFixture,
  account: TestAccount,
  conversationId: string,
  messageId: string,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(
    fixture.harness.app,
    account,
    `/api/conversations/${conversationId}/messages/${messageId}/memory-proposal`,
    { method: "POST", ...options },
  );
}

function retryMessage(
  fixture: TwoAccountFixture,
  account: TestAccount,
  conversationId: string,
  messageId: string,
  options: { idempotencyKey?: string; search?: boolean } = {},
): Promise<Response> {
  return requestAs(
    fixture.harness.app,
    account,
    `/api/conversations/${conversationId}/messages/${messageId}/retry`,
    {
      method: "POST",
      headers: { "idempotency-key": options.idempotencyKey ?? randomUUID() },
      body: options.search === undefined ? undefined : { search: options.search },
    },
  );
}

function feedbackMessage(
  fixture: TwoAccountFixture,
  account: TestAccount,
  conversationId: string,
  messageId: string,
  feedback: "helpful" | "not_helpful" | null,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(
    fixture.harness.app,
    account,
    `/api/conversations/${conversationId}/messages/${messageId}/feedback`,
    { method: "PUT", body: { feedback }, ...options },
  );
}

type SearchMockResult = { title: string; url: string; content?: string };

async function startSearchMock(): Promise<{
  mock: MockProvider;
  setResults: (results: Array<SearchMockResult>) => void;
  setFailure: (status: number | null) => void;
}> {
  let results: Array<SearchMockResult> = [
    {
      title: "Example Weather — Saturday",
      url: "https://example.com/weather/saturday",
      content: "Dry morning with light rain later.",
    },
    {
      title: "Example Garden Guide",
      url: "https://example.com/garden",
      content: "Paint when the fence is dry.",
    },
  ];
  let failureStatus: number | null = null;
  const mock = await startMockProvider((_request, response) => {
    if (failureStatus !== null) {
      response.writeHead(failureStatus, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "provider failure" }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ results }));
  });
  return {
    mock,
    setResults: (next) => {
      results = next;
    },
    setFailure: (status) => {
      failureStatus = status;
    },
  };
}

async function listMessages(
  fixture: TwoAccountFixture,
  account: TestAccount,
  conversationId: string,
  query = "",
): Promise<ConversationMessageListResponse> {
  const response = await requestAs(
    fixture.harness.app,
    account,
    `/api/conversations/${conversationId}/messages${query}`,
  );
  expect(response.status).toBe(200);
  return conversationMessageListResponseSchema.parse(await response.json());
}

afterEach(async () => {
  await closeMockProviders();
  await cleanupHarnesses();
});

describe("conversation API", () => {
  it("creates, lists, searches, paginates, updates, and deletes conversations", async () => {
    const fixture = await createTwoAccountFixture();
    const account = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-16T10:00:00.000Z");
    const kitchen = await createConversation(fixture, account, { title: "Kitchen plans" });
    fixture.harness.clock.now = new Date("2026-12-16T10:01:00.000Z");
    const garden = await createConversation(fixture, account, { title: "Garden notes" });
    fixture.harness.clock.now = new Date("2026-12-16T10:02:00.000Z");
    const recipes = await createConversation(fixture, account, {
      title: "Kitchen recipes",
    });
    const incognitoResponse = await requestAs(fixture.harness.app, account, "/api/conversations", {
      method: "POST",
      body: { title: "Private", incognito: true },
    });
    expect(incognitoResponse.status).toBe(201);
    const incognito = conversationSchema.parse(await incognitoResponse.json());
    expect(incognito.incognito).toBe(true);
    expect(
      fixture.harness.db.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, incognito.id))
        .get(),
    ).toBeUndefined();

    const firstPage = await requestAs(fixture.harness.app, account, "/api/conversations?limit=2");
    expect(firstPage.status).toBe(200);
    const firstBody = (await firstPage.json()) as {
      conversations: Conversation[];
      nextCursor: string | null;
    };
    expect(firstBody.conversations.map((conversation) => conversation.id)).toEqual([
      recipes.id,
      garden.id,
    ]);
    expect(firstBody.nextCursor).not.toBeNull();

    const secondPage = await requestAs(
      fixture.harness.app,
      account,
      `/api/conversations?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor ?? "")}`,
    );
    expect(secondPage.status).toBe(200);
    const secondBody = (await secondPage.json()) as {
      conversations: Conversation[];
      nextCursor: string | null;
    };
    expect(secondBody.conversations.map((conversation) => conversation.id)).toEqual([kitchen.id]);
    expect(secondBody.nextCursor).toBeNull();

    const search = await requestAs(fixture.harness.app, account, "/api/conversations?q=kitchen");
    expect(search.status).toBe(200);
    const searchBody = (await search.json()) as { conversations: Conversation[] };
    expect(searchBody.conversations.map((conversation) => conversation.id)).toEqual([
      recipes.id,
      kitchen.id,
    ]);

    const patched = await requestAs(
      fixture.harness.app,
      account,
      `/api/conversations/${garden.id}`,
      { method: "PATCH", body: { title: "Garden updated", pinned: true, archived: true } },
    );
    expect(patched.status).toBe(200);
    const patchedBody = conversationSchema.parse(await patched.json());
    expect(patchedBody.title).toBe("Garden updated");
    expect(patchedBody.pinnedAt).not.toBeNull();
    expect(patchedBody.archivedAt).not.toBeNull();

    const activeList = await requestAs(fixture.harness.app, account, "/api/conversations");
    const activeBody = (await activeList.json()) as { conversations: Conversation[] };
    expect(activeBody.conversations.map((conversation) => conversation.id)).not.toContain(
      garden.id,
    );
    const archivedList = await requestAs(
      fixture.harness.app,
      account,
      "/api/conversations?archived=true",
    );
    const archivedBody = (await archivedList.json()) as { conversations: Conversation[] };
    expect(archivedBody.conversations.map((conversation) => conversation.id)).toEqual([garden.id]);

    const invalidPatch = await requestAs(
      fixture.harness.app,
      account,
      `/api/conversations/${garden.id}`,
      { method: "PATCH", body: {} },
    );
    expect(invalidPatch.status).toBe(400);

    const deleted = await requestAs(
      fixture.harness.app,
      account,
      `/api/conversations/${kitchen.id}`,
      { method: "DELETE" },
    );
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });
    const missing = await requestAs(
      fixture.harness.app,
      account,
      `/api/conversations/${kitchen.id}`,
    );
    expect(missing.status).toBe(404);
  });

  it("streams a reply, persists both messages, auto-titles, and replays idempotent sends", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["Hello", " world"]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const key = "send-key-0001";
    const response = await sendMessage(fixture, fixture.owner, conversation.id, "Say hello", key);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const userMessageId = response.headers.get("x-user-message-id");
    const assistantMessageId = response.headers.get("x-assistant-message-id");
    expect(userMessageId).toBeTruthy();
    expect(assistantMessageId).toBeTruthy();
    expect(response.headers.get("x-model")).toBe(`${provider}/${model}`);

    const events = parseSseEvents(await response.text());
    for (const event of events) {
      expect(() => chatStreamEventSchema.parse(event)).not.toThrow();
    }
    expect(eventText(events)).toBe("Hello world");
    expect(events.at(-1)?.type).toBe("done");

    const persisted = await listMessages(fixture, fixture.owner, conversation.id);
    expect(persisted.messages).toHaveLength(2);
    expect(persisted.messages[0]).toMatchObject({
      id: userMessageId,
      role: "user",
      content: "Say hello",
      status: "complete",
      sequence: 1,
    });
    expect(persisted.messages[1]).toMatchObject({
      id: assistantMessageId,
      role: "assistant",
      content: "Hello world",
      status: "complete",
      model: `${provider}/${model}`,
      sequence: 2,
    });

    const conversationResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
    );
    const updatedConversation = conversationSchema.parse(await conversationResponse.json());
    expect(updatedConversation.title).toBe("Hello world");
    expect(mock.requests).toHaveLength(2);

    const replay = await sendMessage(fixture, fixture.owner, conversation.id, "Say hello", key);
    expect(replay.status).toBe(200);
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    expect(replay.headers.get("x-assistant-message-id")).toBe(assistantMessageId);
    expect(replay.headers.get("x-model")).toBe(`${provider}/${model}`);
    const replayEvents = parseSseEvents(await replay.text());
    expect(eventText(replayEvents)).toBe("Hello world");
    expect(replayEvents.at(-1)?.type).toBe("done");
    expect(mock.requests).toHaveLength(2);
    expect((await listMessages(fixture, fixture.owner, conversation.id)).messages).toHaveLength(2);

    const conflict = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Different content",
      key,
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });

    const otherConversation = await createConversation(fixture, fixture.owner);
    const conversationConflict = await sendMessage(
      fixture,
      fixture.owner,
      otherConversation.id,
      "Say hello",
      key,
    );
    expect(conversationConflict.status).toBe(409);
    expect(await conversationConflict.json()).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("generates a semantic title after the first reply and keeps manual renames", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      if (JSON.stringify(request.body).includes("Write the conversation title now.")) {
        streamText(response, ['"Painting the garden fence"']);
        return;
      }
      streamText(response, ["Use two coats of sage green paint."]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);

    const sent = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "How should I paint my garden fence?",
    );
    expect(sent.status).toBe(200);
    await sent.text();
    expect(mock.requests).toHaveLength(2);
    const titleBody = JSON.stringify(mock.requests[1]?.body);
    expect(titleBody).toContain("You write one concise conversation title");
    expect(titleBody).not.toContain("<account_context>");
    expect(mock.requests[1]?.body?.tools ?? []).toEqual([]);

    const titled = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
    );
    expect(conversationSchema.parse(await titled.json()).title).toBe("Painting the garden fence");

    const renamed = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
      { method: "PATCH", body: { title: "Manual title" } },
    );
    expect(renamed.status).toBe(200);

    const second = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "What color dries fastest?",
    );
    expect(second.status).toBe(200);
    await second.text();
    expect(mock.requests).toHaveLength(3);

    const afterSecond = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
    );
    expect(conversationSchema.parse(await afterSecond.json()).title).toBe("Manual title");
  });

  it("does not generate a title when the conversation was created with a manual title", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["A short answer."]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner, {
      title: "My manual title",
    });

    const sent = await sendMessage(fixture, fixture.owner, conversation.id, "Say something");
    expect(sent.status).toBe(200);
    await sent.text();
    expect(mock.requests).toHaveLength(1);

    const titled = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
    );
    expect(conversationSchema.parse(await titled.json()).title).toBe("My manual title");
  });

  it("keeps the derived title when title generation fails", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      if (JSON.stringify(request.body).includes("Write the conversation title now.")) {
        response.writeHead(500, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "provider failure" }));
        return;
      }
      streamText(response, ["A short answer."]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);

    const sent = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Tell me about compost",
    );
    expect(sent.status).toBe(200);
    expect(eventText(parseSseEvents(await sent.text()))).toBe("A short answer.");
    expect(mock.requests).toHaveLength(2);

    const titled = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
    );
    expect(conversationSchema.parse(await titled.json()).title).toBe("Tell me about compost");
  });

  it("runs incognito conversations only in memory and isolates them", async () => {
    let call = 0;
    const { fixture, mock } = await createFixture((_request, response) => {
      call += 1;
      streamText(response, [
        call === 1 ? "Private answer" : call === 2 ? "Retried answer" : "Edited answer",
      ]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const incognito = await createConversation(fixture, fixture.owner, {
      title: "Private",
      incognito: true,
    });
    expect(incognito.incognito).toBe(true);
    expect(incognito.mode).toBe("private");
    const overridden = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${incognito.id}`,
      {
        method: "PATCH",
        body: { provider, model: "deepseek-v4-pro" },
      },
    );
    expect(overridden.status).toBe(200);
    expect(conversationSchema.parse(await overridden.json())).toMatchObject({
      provider,
      model: "deepseek-v4-pro",
    });

    const listed = await requestAs(fixture.harness.app, fixture.owner, "/api/conversations");
    const listedBody = (await listed.json()) as { conversations: Conversation[] };
    expect(listedBody.conversations.map((conversation) => conversation.id)).not.toContain(
      incognito.id,
    );

    const sendKey = "incognito-send-0001";
    const sent = await sendMessage(
      fixture,
      fixture.owner,
      incognito.id,
      "Private question",
      sendKey,
    );
    expect(sent.status).toBe(200);
    const userId = sent.headers.get("x-user-message-id");
    const assistantId = sent.headers.get("x-assistant-message-id");
    expect(userId).toBeTruthy();
    expect(assistantId).toBeTruthy();
    expect(eventText(parseSseEvents(await sent.text()))).toBe("Private answer");
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]?.body?.model).toBe("deepseek-v4-pro");
    expect(mock.requests[0]?.body?.tools ?? []).toEqual([]);

    const replay = await sendMessage(
      fixture,
      fixture.owner,
      incognito.id,
      "Private question",
      sendKey,
    );
    expect(replay.status).toBe(200);
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    expect(eventText(parseSseEvents(await replay.text()))).toBe("Private answer");
    expect(mock.requests).toHaveLength(1);

    const conflict = await sendMessage(
      fixture,
      fixture.owner,
      incognito.id,
      "Different content",
      sendKey,
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });

    const initialMessages = await listMessages(fixture, fixture.owner, incognito.id);
    expect(initialMessages.messages).toHaveLength(2);
    expect(initialMessages.messages[0]).toMatchObject({
      id: userId,
      role: "user",
      content: "Private question",
      sequence: 1,
    });
    expect(initialMessages.messages[1]).toMatchObject({
      id: assistantId,
      role: "assistant",
      content: "Private answer",
      sequence: 2,
      mode: "private",
    });

    expect(
      fixture.harness.db.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, incognito.id))
        .all(),
    ).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, incognito.id))
        .all(),
    ).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(messageRequests)
        .where(eq(messageRequests.conversationId, incognito.id))
        .all(),
    ).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(messageSources)
        .where(eq(messageSources.userId, fixture.owner.id))
        .all(),
    ).toHaveLength(0);

    const feedback = await feedbackMessage(
      fixture,
      fixture.owner,
      incognito.id,
      assistantId ?? "",
      "helpful",
    );
    expect(feedback.status).toBe(200);
    expect(await feedback.json()).toEqual({ messageId: assistantId, feedback: "helpful" });
    expect((await listMessages(fixture, fixture.owner, incognito.id)).messages[1]?.feedback).toBe(
      "helpful",
    );

    const retryKey = "incognito-retry-0001";
    const retried = await retryMessage(fixture, fixture.owner, incognito.id, assistantId ?? "", {
      idempotencyKey: retryKey,
    });
    expect(retried.status).toBe(200);
    expect(eventText(parseSseEvents(await retried.text()))).toBe("Retried answer");
    expect(mock.requests).toHaveLength(2);
    const afterRetry = await listMessages(fixture, fixture.owner, incognito.id);
    expect(afterRetry.messages[1]).toMatchObject({
      id: assistantId,
      content: "Retried answer",
      feedback: null,
    });

    const retryReplay = await retryMessage(
      fixture,
      fixture.owner,
      incognito.id,
      assistantId ?? "",
      {
        idempotencyKey: retryKey,
      },
    );
    expect(retryReplay.status).toBe(200);
    expect(retryReplay.headers.get("x-idempotent-replay")).toBe("true");
    expect(eventText(parseSseEvents(await retryReplay.text()))).toBe("Retried answer");
    expect(mock.requests).toHaveLength(2);

    const edited = await editMessage(
      fixture,
      fixture.owner,
      incognito.id,
      userId ?? "",
      "Private edited",
      "incognito-edit-0001",
    );
    expect(edited.status).toBe(200);
    const editedAssistantId = edited.headers.get("x-assistant-message-id");
    expect(editedAssistantId).toBeTruthy();
    expect(eventText(parseSseEvents(await edited.text()))).toBe("Edited answer");
    expect(mock.requests).toHaveLength(3);
    const afterEdit = await listMessages(fixture, fixture.owner, incognito.id);
    expect(afterEdit.messages).toHaveLength(2);
    expect(afterEdit.messages[0]).toMatchObject({
      id: userId,
      content: "Private edited",
      sequence: 1,
    });
    expect(afterEdit.messages[1]).toMatchObject({
      id: editedAssistantId,
      content: "Edited answer",
      sequence: 2,
    });

    const proposal = await proposeMemory(
      fixture,
      fixture.owner,
      incognito.id,
      editedAssistantId ?? "",
    );
    expect(proposal.status).toBe(403);
    expect(await proposal.json()).toMatchObject({
      error: "Memory proposals are not available in incognito conversations",
    });
    expect(mock.requests).toHaveLength(3);

    const otherRequests: Array<[string, string, unknown?]> = [
      [`/api/conversations/${incognito.id}`, "GET"],
      [`/api/conversations/${incognito.id}`, "PATCH", { title: "Stolen" }],
      [
        `/api/conversations/${incognito.id}`,
        "PATCH",
        { provider: "opencode-go", model: "deepseek-v4-pro" },
      ],
      [`/api/conversations/${incognito.id}`, "DELETE"],
      [`/api/conversations/${incognito.id}/messages`, "GET"],
      [`/api/conversations/${incognito.id}/messages`, "POST", { content: "Stolen" }],
      [`/api/conversations/${incognito.id}/messages/${editedAssistantId}/retry`, "POST"],
      [
        `/api/conversations/${incognito.id}/messages/${editedAssistantId}/feedback`,
        "PUT",
        { feedback: "helpful" },
      ],
      [`/api/conversations/${incognito.id}/messages/${userId}/edit`, "POST", { content: "Stolen" }],
      [`/api/conversations/${incognito.id}/messages/${editedAssistantId}/memory-proposal`, "POST"],
      [`/api/conversations/${incognito.id}/stop`, "POST"],
    ];
    for (const [pathname, method, body] of otherRequests) {
      const response = await requestAs(fixture.harness.app, fixture.other, pathname, {
        method,
        body,
        headers: method === "POST" && body ? { "idempotency-key": randomUUID() } : undefined,
      });
      expect(response.status).toBe(403);
    }

    const deleted = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${incognito.id}`,
      { method: "DELETE" },
    );
    expect(deleted.status).toBe(200);
    expect(
      (await requestAs(fixture.harness.app, fixture.owner, `/api/conversations/${incognito.id}`))
        .status,
    ).toBe(404);
    expect(
      (
        await requestAs(
          fixture.harness.app,
          fixture.owner,
          `/api/conversations/${incognito.id}/messages`,
        )
      ).status,
    ).toBe(404);
    expect(
      fixture.harness.db.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, incognito.id))
        .all(),
    ).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, incognito.id))
        .all(),
    ).toHaveLength(0);
  });

  it("withholds automatic saved context from search-enabled and incognito turns", async () => {
    const search = await startSearchMock();
    const { fixture, mock } = await createFixture(
      (request, response) => {
        if (JSON.stringify(request.body).includes("Write the conversation title now.")) {
          streamText(response, ["Search title"]);
          return;
        }
        streamText(response, ["Plain reply."]);
      },
      { searchConfig: { provider: "searxng", baseUrl: search.mock.baseUrl } },
    );
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const memoryResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/memories", {
      method: "POST",
      body: { text: "The garden fence paint is sage green." },
    });
    expect(memoryResponse.status).toBe(201);
    const noteResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/notes", {
      method: "POST",
      body: { title: "Garden plan", body: "Plant tomatoes and basil in spring.", tags: ["garden"] },
    });
    expect(noteResponse.status).toBe(201);

    const conversation = await createConversation(fixture, fixture.owner);
    const searchResponse = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "What paint did I choose for the fence?",
      "search-context-key-0001",
      true,
    );
    expect(searchResponse.status).toBe(200);
    await searchResponse.text();
    const searchTurn = mock.requests.find((request) => {
      const body = JSON.stringify(request.body);
      return (
        body.includes("What paint did I choose for the fence?") &&
        !body.includes("Write the conversation title now.")
      );
    });
    expect(searchTurn).toBeTruthy();
    const searchBody = JSON.stringify(searchTurn?.body);
    expect(searchBody).not.toContain("The garden fence paint is sage green.");
    expect(searchBody).not.toContain("Garden plan");
    expect(searchBody).not.toContain("Saved account memories matched");
    expect(searchBody).not.toContain("Saved notes index");
    const searchMessages = await listMessages(fixture, fixture.owner, conversation.id);
    expect(searchMessages.messages[1]?.citations).toEqual([]);

    const incognito = await createConversation(fixture, fixture.owner, {
      title: "Private",
      incognito: true,
    });
    const incognitoResponse = await sendMessage(
      fixture,
      fixture.owner,
      incognito.id,
      "What paint did I choose for the fence?",
      "incognito-context-key-0001",
      false,
    );
    expect(incognitoResponse.status).toBe(200);
    const events = parseSseEvents(await incognitoResponse.text());
    expect(events.flatMap((event) => (event.type === "citation" ? [event.citation] : []))).toEqual(
      [],
    );
    const incognitoRequest = mock.requests.at(-1);
    expect(incognitoRequest?.body?.tools ?? []).toEqual([]);
    const incognitoBody = JSON.stringify(incognitoRequest?.body);
    expect(incognitoBody).toContain("<account_context>");
    expect(incognitoBody).toContain("profile_name_json");
    expect(incognitoBody).toContain("current_local_date");
    expect(incognitoBody).toContain("current_local_time");
    expect(incognitoBody).toContain("current_utc_offset");
    expect(incognitoBody).not.toContain("The garden fence paint is sage green.");
    expect(incognitoBody).not.toContain("Garden plan");
    expect(incognitoBody).not.toContain("Saved account memories matched");
    expect(incognitoBody).not.toContain("Saved notes index");
  });

  it("hides legacy incognito database rows from reads and writes", async () => {
    const fixture = await createTwoAccountFixture();
    const legacyId = randomUUID();
    const timestamp = new Date("2026-12-18T12:00:00.000Z");
    fixture.harness.db.db
      .insert(conversations)
      .values({
        id: legacyId,
        userId: fixture.owner.id,
        title: "Legacy private",
        incognito: true,
        pinnedAt: null,
        archivedAt: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();

    const list = await requestAs(fixture.harness.app, fixture.owner, "/api/conversations");
    const listBody = (await list.json()) as { conversations: Conversation[] };
    expect(listBody.conversations.map((conversation) => conversation.id)).not.toContain(legacyId);

    const read = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${legacyId}`,
    );
    expect(read.status).toBe(403);
    expect(await read.json()).toMatchObject({ code: "INCOGNITO_UNAVAILABLE" });

    const messagesRead = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${legacyId}/messages`,
    );
    expect(messagesRead.status).toBe(403);

    const send = await sendMessage(fixture, fixture.owner, legacyId, "Stored question");
    expect(send.status).toBe(403);
  });

  it("includes prior conversation turns as provider context on later sends", async () => {
    let reply = 0;
    const { fixture, mock } = await createFixture((_request, response) => {
      reply += 1;
      streamText(response, [reply === 1 ? "Noted the fence." : "Sage green."]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const first = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "The garden fence is sage green.",
    );
    expect(first.status).toBe(200);
    await first.text();
    const second = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "What colour is the fence?",
    );
    expect(second.status).toBe(200);
    await second.text();

    expect(mock.requests).toHaveLength(3);
    const messages = mock.requests[2]?.body?.messages ?? [];
    expect(messages.slice(-3).map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(JSON.stringify(messages.at(-3))).toContain("The garden fence is sage green.");
    expect(JSON.stringify(messages.at(-2))).toContain("Noted the fence.");
    expect(JSON.stringify(messages.at(-1))).toContain("What colour is the fence?");
  });

  it("timestamps stored conversation messages in the account time zone", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["Stored reply."]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const settings = await requestAs(fixture.harness.app, fixture.owner, "/api/settings", {
      method: "PATCH",
      body: { name: "Sam", timezone: "Europe/Amsterdam" },
    });
    expect(settings.status).toBe(200);

    fixture.harness.clock.now = new Date("2026-03-28T12:00:00.000Z");
    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Time zone context",
    });
    const first = await sendMessage(fixture, fixture.owner, conversation.id, "First turn.");
    expect(first.status).toBe(200);
    await first.text();

    fixture.harness.clock.now = new Date("2026-03-29T12:00:00.000Z");
    const second = await sendMessage(fixture, fixture.owner, conversation.id, "Second turn.");
    expect(second.status).toBe(200);
    await second.text();

    expect(mock.requests).toHaveLength(2);
    const requestBody = mock.requests[1]?.body;
    const requestMessages = requestBody?.messages ?? [];
    const system = requestMessages.find((message) => message.role === "system");
    const systemText = JSON.stringify(system);
    expect(systemText).toContain("<account_context>");
    expect(systemText).toContain("Sam");
    expect(systemText).toContain("Europe/Amsterdam");
    expect(systemText).toContain("current_local_date");
    expect(systemText).toContain("2026-03-29");
    expect(systemText).toContain("current_local_time");
    expect(systemText).toContain("14:00:00");
    expect(systemText).toContain("current_utc_offset");
    expect(systemText).toContain("UTC+02:00");

    expect(requestMessages.slice(-3).map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    const serialized = requestMessages.slice(-3).map((message) => JSON.stringify(message));
    expect(serialized[0]).toContain("[Sent at 2026-03-28 13:00:00 UTC+01:00 (Europe/Amsterdam)]");
    expect(serialized[0]).toContain("First turn.");
    expect(serialized[1]).toContain("[Sent at 2026-03-28 13:00:00 UTC+01:00 (Europe/Amsterdam)]");
    expect(serialized[1]).toContain("Stored reply.");
    expect(serialized[2]).toContain("[Sent at 2026-03-29 14:00:00 UTC+02:00 (Europe/Amsterdam)]");
    expect(serialized[2]).toContain("Second turn.");

    const rows = fixture.harness.db.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversation.id))
      .all()
      .sort((left, right) => left.sequence - right.sequence);
    expect(rows.map((row) => row.content)).toEqual([
      "First turn.",
      "Stored reply.",
      "Second turn.",
      "Stored reply.",
    ]);
    expect(JSON.stringify(rows.map((row) => row.content))).not.toContain("[Sent at");
    expect(rows[0]?.createdAt).toEqual(new Date("2026-03-28T12:00:00.000Z"));
    expect(rows[1]?.createdAt).toEqual(new Date("2026-03-28T12:00:00.000Z"));
    expect(rows[2]?.createdAt).toEqual(new Date("2026-03-29T12:00:00.000Z"));
    expect(rows[3]?.createdAt).toEqual(new Date("2026-03-29T12:00:00.000Z"));
  });

  it("applies account defaults and per-conversation model overrides without changing the default", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      streamText(response, [`Reply from ${request.body?.model ?? "unknown"}.`]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const settings = await requestAs(fixture.harness.app, fixture.owner, "/api/settings", {
      method: "PATCH",
      body: { defaultProvider: provider, defaultModel: "deepseek-v4-pro" },
    });
    expect(settings.status).toBe(200);

    const defaultConversation = await createConversation(fixture, fixture.owner, {
      title: "Default model chat",
    });
    expect(defaultConversation).toMatchObject({ provider: null, model: null });
    const defaultSend = await sendMessage(
      fixture,
      fixture.owner,
      defaultConversation.id,
      "Use the account default.",
    );
    expect(defaultSend.status).toBe(200);
    expect(defaultSend.headers.get("x-model")).toBe(`${provider}/deepseek-v4-pro`);
    await defaultSend.text();
    expect(mock.requests[0]?.body?.model).toBe("deepseek-v4-pro");
    const defaultMessages = await listMessages(fixture, fixture.owner, defaultConversation.id);
    expect(defaultMessages.messages[1]?.model).toBe(`${provider}/deepseek-v4-pro`);

    const overrideConversation = await createConversation(fixture, fixture.owner, {
      title: "Override model chat",
      provider,
      model: "deepseek-v4.1-flash",
    });
    expect(overrideConversation).toMatchObject({
      provider,
      model: "deepseek-v4.1-flash",
    });
    const overrideSend = await sendMessage(
      fixture,
      fixture.owner,
      overrideConversation.id,
      "Use the conversation override.",
    );
    expect(overrideSend.status).toBe(200);
    expect(overrideSend.headers.get("x-model")).toBe(`${provider}/deepseek-v4.1-flash`);
    await overrideSend.text();
    expect(mock.requests[1]?.body?.model).toBe("deepseek-v4.1-flash");
    const overrideMessages = await listMessages(fixture, fixture.owner, overrideConversation.id);
    expect(overrideMessages.messages[1]?.model).toBe(`${provider}/deepseek-v4.1-flash`);

    const patched = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${defaultConversation.id}`,
      {
        method: "PATCH",
        body: { provider, model: "deepseek-v4.1-flash" },
      },
    );
    expect(patched.status).toBe(200);
    expect(conversationSchema.parse(await patched.json())).toMatchObject({
      provider,
      model: "deepseek-v4.1-flash",
    });
    const overriddenSend = await sendMessage(
      fixture,
      fixture.owner,
      defaultConversation.id,
      "Use the patched override.",
    );
    expect(overriddenSend.status).toBe(200);
    expect(overriddenSend.headers.get("x-model")).toBe(`${provider}/deepseek-v4.1-flash`);
    await overriddenSend.text();
    expect(mock.requests[2]?.body?.model).toBe("deepseek-v4.1-flash");

    const reset = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${defaultConversation.id}`,
      {
        method: "PATCH",
        body: { provider: null, model: null },
      },
    );
    expect(reset.status).toBe(200);
    expect(conversationSchema.parse(await reset.json())).toMatchObject({
      provider: null,
      model: null,
    });
    const resetSend = await sendMessage(
      fixture,
      fixture.owner,
      defaultConversation.id,
      "Return to the account default.",
    );
    expect(resetSend.status).toBe(200);
    expect(resetSend.headers.get("x-model")).toBe(`${provider}/deepseek-v4-pro`);
    await resetSend.text();
    expect(mock.requests[3]?.body?.model).toBe("deepseek-v4-pro");

    const invalid = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${overrideConversation.id}`,
      {
        method: "PATCH",
        body: { provider, model: "missing-model" },
      },
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: "MODEL_NOT_FOUND" });
    const unchanged = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${overrideConversation.id}`,
    );
    expect(conversationSchema.parse(await unchanged.json())).toMatchObject({
      provider,
      model: "deepseek-v4.1-flash",
    });

    const crossAccount = await requestAs(
      fixture.harness.app,
      fixture.other,
      `/api/conversations/${overrideConversation.id}`,
      {
        method: "PATCH",
        body: { provider, model: "deepseek-v4-pro" },
      },
    );
    expect(crossAccount.status).toBe(403);

    const settingsAfter = await requestAs(fixture.harness.app, fixture.owner, "/api/settings");
    expect(settingsAfter.status).toBe(200);
    expect(await settingsAfter.json()).toMatchObject({
      settings: { defaultProvider: provider, defaultModel: "deepseek-v4-pro" },
    });
  });

  it("applies and persists per-conversation thinking level overrides", async () => {
    const { fixture } = await createFixture((request, response) => {
      streamText(response, [`Reply from ${request.body?.model ?? "unknown"}.`]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Thinking override chat",
      provider,
      model: "deepseek-v4-pro",
      thinkingLevel: "high",
    });
    expect(conversation).toMatchObject({ thinkingLevel: "high" });

    const updated = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
      {
        method: "PATCH",
        body: { thinkingLevel: "max" },
      },
    );
    expect(updated.status).toBe(200);
    expect(conversationSchema.parse(await updated.json())).toMatchObject({
      thinkingLevel: "max",
    });

    const reset = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
      {
        method: "PATCH",
        body: { thinkingLevel: null },
      },
    );
    expect(reset.status).toBe(200);
    expect(conversationSchema.parse(await reset.json())).toMatchObject({
      thinkingLevel: null,
    });

    const invalid = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
      {
        method: "PATCH",
        body: { thinkingLevel: "extreme" },
      },
    );
    expect(invalid.status).toBe(400);

    const incognitoResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/conversations",
      {
        method: "POST",
        body: { incognito: true, provider, model: "deepseek-v4-pro", thinkingLevel: "medium" },
      },
    );
    expect(incognitoResponse.status).toBe(201);
    expect(conversationSchema.parse(await incognitoResponse.json())).toMatchObject({
      incognito: true,
      thinkingLevel: "medium",
    });
  });

  it("rejects unavailable and unconfigured conversation models before storing messages", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["unexpected"]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const stale = await createConversation(fixture, fixture.owner, { title: "Stale model" });
    fixture.harness.db.db
      .update(conversations)
      .set({ provider, model: "missing-model" })
      .where(eq(conversations.id, stale.id))
      .run();
    const unavailable = await sendMessage(
      fixture,
      fixture.owner,
      stale.id,
      "Use a missing model.",
      "unavailable-model-key-0001",
    );
    expect(unavailable.status).toBe(400);
    expect(await unavailable.json()).toMatchObject({ code: "MODEL_NOT_FOUND" });
    expect((await listMessages(fixture, fixture.owner, stale.id)).messages).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(messageRequests)
        .where(eq(messageRequests.conversationId, stale.id))
        .all(),
    ).toHaveLength(0);
    expect(mock.requests).toHaveLength(0);

    const unconfigured = await createConversation(fixture, fixture.owner, {
      title: "Missing credential",
      provider: "opencode",
      model: "claude-haiku-4-5",
    });
    const missingCredential = await sendMessage(
      fixture,
      fixture.owner,
      unconfigured.id,
      "Use an unconfigured provider.",
      "unconfigured-model-key-0001",
    );
    expect(missingCredential.status).toBe(400);
    expect(await missingCredential.json()).toMatchObject({ code: "CREDENTIAL_REQUIRED" });
    expect((await listMessages(fixture, fixture.owner, unconfigured.id)).messages).toHaveLength(0);
    expect(mock.requests).toHaveLength(0);
  });

  it("records per-conversation context usage from completed replies", async () => {
    const { fixture } = await createFixture((_request, response) => {
      streamText(response, ["Context reply."], undefined, {
        promptTokens: 1200,
        completionTokens: 300,
        totalTokens: 1500,
      });
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Context usage",
    });
    const sent = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "How much context is used?",
    );
    expect(sent.status).toBe(200);
    await sent.text();

    const response = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
    );
    expect(response.status).toBe(200);
    const updated = conversationSchema.parse(await response.json());
    expect(updated).toMatchObject({
      contextTokens: 1500,
      contextWindow: 1_000_000,
      compacted: false,
    });
  });

  it("compacts a conversation into a persisted summary for later turns", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      const requestText = JSON.stringify(request.body?.messages ?? []);
      if (requestText.includes("<messages_to_summarize>")) {
        streamText(response, ["The earlier turns covered compost and tomatoes."]);
        return;
      }
      streamText(response, ["Garden reply."], undefined, {
        promptTokens: 300,
        completionTokens: 50,
        totalTokens: 350,
      });
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Compaction test",
    });
    for (const content of ["First secret topic", "Second turn", "Third turn", "Fourth turn"]) {
      const sent = await sendMessage(fixture, fixture.owner, conversation.id, content);
      expect(sent.status).toBe(200);
      await sent.text();
    }
    expect(mock.requests).toHaveLength(4);

    const unauthorized = await apiRequest(
      fixture.harness.app,
      `/api/conversations/${conversation.id}/compact`,
      { method: "POST" },
    );
    expect(unauthorized.status).toBe(401);
    const crossAccount = await requestAs(
      fixture.harness.app,
      fixture.other,
      `/api/conversations/${conversation.id}/compact`,
      { method: "POST" },
    );
    expect(crossAccount.status).toBe(403);
    const untrustedOrigin = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/compact`,
      { method: "POST", origin: "https://untrusted.example" },
    );
    expect(untrustedOrigin.status).toBe(403);

    const compactedResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/compact`,
      { method: "POST" },
    );
    expect(compactedResponse.status).toBe(200);
    const compacted = conversationCompactResponseSchema.parse(await compactedResponse.json());
    expect(compacted).toMatchObject({
      compacted: true,
      conversation: {
        id: conversation.id,
        compacted: true,
        contextTokens: null,
        contextWindow: 1_000_000,
      },
    });
    const row = fixture.harness.db.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversation.id))
      .get();
    expect(row?.summary).toContain("compost and tomatoes");
    expect(row?.summaryThroughSequence).toBe(2);
    expect(mock.requests).toHaveLength(5);

    const next = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Fifth turn after compaction",
    );
    expect(next.status).toBe(200);
    await next.text();
    expect(mock.requests).toHaveLength(6);
    const nextRequestText = JSON.stringify(mock.requests[5]?.body?.messages ?? []);
    expect(nextRequestText).toContain("<conversation_summary>");
    expect(nextRequestText).toContain("The earlier turns covered compost and tomatoes.");
    expect(nextRequestText).not.toContain("First secret topic");

    const after = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
    );
    expect(after.status).toBe(200);
    const updated = conversationSchema.parse(await after.json());
    expect(updated.compacted).toBe(true);
    expect(updated.contextTokens).toBe(350);
    expect(updated.contextWindow).toBe(1_000_000);
  });

  it("automatically compacts long uncompacted history before a new turn", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      const requestText = JSON.stringify(request.body?.messages ?? []);
      if (requestText.includes("<messages_to_summarize>")) {
        streamText(response, ["Auto summary of older messages."]);
        return;
      }
      streamText(response, ["Auto reply."], undefined, {
        promptTokens: 200,
        completionTokens: 20,
        totalTokens: 220,
      });
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Auto compaction",
    });
    const timestamp = new Date("2026-12-16T10:00:00.000Z");
    const rows = Array.from({ length: 30 }, (_, index) => ({
      id: `auto-message-${index + 1}`,
      conversationId: conversation.id,
      userId: fixture.owner.id,
      role: index % 2 === 0 ? "user" : "assistant",
      content: `Older message ${index + 1}`,
      status: "complete",
      model: index % 2 === 0 ? null : `${provider}/${model}`,
      sequence: index + 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    }));
    fixture.harness.db.db.insert(messages).values(rows).run();

    const sent = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "New turn after auto compaction",
    );
    expect(sent.status).toBe(200);
    await sent.text();
    expect(mock.requests).toHaveLength(2);
    const compactionText = JSON.stringify(mock.requests[0]?.body?.messages ?? []);
    expect(compactionText).toContain("<messages_to_summarize>");
    const chatText = JSON.stringify(mock.requests[1]?.body?.messages ?? []);
    expect(chatText).toContain("<conversation_summary>");
    expect(chatText).toContain("Auto summary of older messages.");
    expect(chatText).not.toContain("Older message 1\n");
    const row = fixture.harness.db.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversation.id))
      .get();
    expect(row?.summary).toBe("Auto summary of older messages.");
    expect(row?.summaryThroughSequence).toBe(24);
  });

  it("does not block a turn when automatic compaction fails", async () => {
    let requests = 0;
    const { fixture } = await createFixture((_request, response) => {
      requests += 1;
      if (requests === 1) {
        response.writeHead(500, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: "Compaction unavailable" } }));
        return;
      }
      streamText(response, ["Reply after compaction failure."], undefined, {
        promptTokens: 200,
        completionTokens: 20,
        totalTokens: 220,
      });
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Compaction failure",
    });
    const timestamp = new Date("2026-12-16T10:00:00.000Z");
    fixture.harness.db.db
      .insert(messages)
      .values(
        Array.from({ length: 30 }, (_, index) => ({
          id: `failure-message-${index + 1}`,
          conversationId: conversation.id,
          userId: fixture.owner.id,
          role: index % 2 === 0 ? "user" : "assistant",
          content: `History message ${index + 1}`,
          status: "complete",
          model: index % 2 === 0 ? null : `${provider}/${model}`,
          sequence: index + 1,
          createdAt: timestamp,
          updatedAt: timestamp,
        })),
      )
      .run();

    const sent = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Turn after failed compaction",
    );
    expect(sent.status).toBe(200);
    expect(await sent.text()).toContain("Reply after compaction failure.");
    expect(requests).toBe(2);
    const row = fixture.harness.db.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversation.id))
      .get();
    expect(row?.summary).toBeNull();
    expect(row?.contextTokens).toBe(220);
  });

  it("rebuilds prior context for retry and edit boundaries", async () => {
    let reply = 0;
    const { fixture, mock } = await createFixture((_request, response) => {
      reply += 1;
      streamText(response, [`Reply ${reply}.`]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const first = await sendMessage(fixture, fixture.owner, conversation.id, "Turn one.");
    expect(first.status).toBe(200);
    await first.text();
    const second = await sendMessage(fixture, fixture.owner, conversation.id, "Turn two.");
    expect(second.status).toBe(200);
    await second.text();
    const messages = await listMessages(fixture, fixture.owner, conversation.id);
    const secondUser = messages.messages[2];
    const secondAssistant = messages.messages[3];
    if (!secondUser || !secondAssistant) throw new Error("Missing second turn");

    const retried = await retryMessage(fixture, fixture.owner, conversation.id, secondAssistant.id);
    expect(retried.status).toBe(200);
    await retried.text();
    expect(mock.requests).toHaveLength(4);
    const retryMessages = mock.requests[3]?.body?.messages ?? [];
    expect(retryMessages.slice(-3).map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(JSON.stringify(retryMessages.at(-3))).toContain("Turn one.");
    expect(JSON.stringify(retryMessages.at(-2))).toContain("Reply 1.");
    expect(JSON.stringify(retryMessages.at(-1))).toContain("Turn two.");
    expect(JSON.stringify(retryMessages)).not.toContain("Reply 2.");

    const edited = await editMessage(
      fixture,
      fixture.owner,
      conversation.id,
      secondUser.id,
      "Turn two edited.",
    );
    expect(edited.status).toBe(200);
    await edited.text();
    expect(mock.requests).toHaveLength(5);
    const editMessages = mock.requests[4]?.body?.messages ?? [];
    expect(editMessages.slice(-3).map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(JSON.stringify(editMessages.at(-3))).toContain("Turn one.");
    expect(JSON.stringify(editMessages.at(-2))).toContain("Reply 1.");
    expect(JSON.stringify(editMessages.at(-1))).toContain("Turn two edited.");
    expect(JSON.stringify(editMessages)).not.toContain("Turn two.");
  });

  it("generates a concise memory proposal from the conversation context", async () => {
    let call = 0;
    const { fixture, mock } = await createFixture((_request, response) => {
      call += 1;
      streamText(response, [
        call === 1
          ? "Sage green it is — a soft, muted choice that sits well against most foliage. It feels calm next to timber."
          : '  "The garden fence is sage green."  ',
      ]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const sent = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "The garden fence is sage green.",
    );
    expect(sent.status).toBe(200);
    await sent.text();
    const messages = await listMessages(fixture, fixture.owner, conversation.id);
    const userMessage = messages.messages[0];
    const assistantMessage = messages.messages[1];
    if (!userMessage || !assistantMessage) throw new Error("Missing conversation messages");

    const proposal = await proposeMemory(
      fixture,
      fixture.owner,
      conversation.id,
      assistantMessage.id,
    );
    expect(proposal.status).toBe(200);
    expect(await proposal.json()).toEqual({ text: "The garden fence is sage green." });

    expect(mock.requests).toHaveLength(3);
    expect(mock.requests[2]?.body?.tools ?? []).toEqual([]);
    const proposalBody = JSON.stringify(mock.requests[2]?.body);
    expect(proposalBody).toContain("You write one concise memory proposal");
    expect(proposalBody).toContain("The garden fence is sage green.");
    expect(proposalBody).toContain("Sage green it is");
    expect(proposalBody).not.toContain("You are Refrisson, a private personal assistant.");
    expect(proposalBody).not.toContain("<account_context>");

    const otherProposal = await proposeMemory(
      fixture,
      fixture.other,
      conversation.id,
      assistantMessage.id,
    );
    expect(otherProposal.status).toBe(403);

    const userProposal = await proposeMemory(
      fixture,
      fixture.owner,
      conversation.id,
      userMessage.id,
    );
    expect(userProposal.status).toBe(400);

    const missingSession = await apiRequest(
      fixture.harness.app,
      `/api/conversations/${conversation.id}/messages/${assistantMessage.id}/memory-proposal`,
      { method: "POST" },
    );
    expect(missingSession.status).toBe(401);

    const untrustedOrigin = await proposeMemory(
      fixture,
      fixture.owner,
      conversation.id,
      assistantMessage.id,
      { origin: null },
    );
    expect(untrustedOrigin.status).toBe(403);
  });

  it("returns a sanitized error when memory proposal generation fails", async () => {
    let call = 0;
    const { fixture, mock } = await createFixture((_request, response) => {
      call += 1;
      if (call === 1) {
        streamText(response, ["Sage green."]);
        return;
      }
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: `invalid api key ${ownerSecret}` } }));
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const sent = await sendMessage(fixture, fixture.owner, conversation.id, "Sage green.");
    expect(sent.status).toBe(200);
    await sent.text();
    const messages = await listMessages(fixture, fixture.owner, conversation.id);
    const assistantMessage = messages.messages[1];
    if (!assistantMessage) throw new Error("Missing assistant message");

    const proposal = await proposeMemory(
      fixture,
      fixture.owner,
      conversation.id,
      assistantMessage.id,
    );
    expect(proposal.status).toBe(502);
    const body = (await proposal.json()) as { error?: string };
    expect(body.error).toContain("[redacted]");
    expect(body.error).not.toContain(ownerSecret);
    expect(mock.requests).toHaveLength(3);
  });

  it("stores a pending proposal from memory_propose without writing a memory", async () => {
    const { fixture } = await createFixture((request, response) => {
      if (JSON.stringify(request.body).includes("Write the conversation title now.")) {
        streamText(response, ["Garden fence plans"]);
        return;
      }
      const toolNames = (request.body?.tools ?? []).map((tool) => tool.function?.name);
      expect(toolNames).toContain("memory_propose");
      const toolMessages =
        request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
      if (toolMessages === 0) {
        streamToolCall(response, {
          id: "call-memory-propose",
          name: "memory_propose",
          arguments: {
            text: "The garden fence paint is sage green.",
            reason: "User chose sage green for the fence",
          },
        });
      } else {
        streamText(response, ["Sage green it is."]);
      }
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);

    const sent = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "I chose sage green for the garden fence.",
    );
    expect(sent.status).toBe(200);
    const assistantMessageId = sent.headers.get("x-assistant-message-id");
    expect(assistantMessageId).toBeTruthy();
    const events = parseSseEvents(await sent.text());
    const proposalEvents = events.flatMap((event) =>
      event.type === "memory.proposed" ? [event.proposal] : [],
    );
    expect(proposalEvents).toHaveLength(1);
    expect(proposalEvents[0]).toMatchObject({
      text: "The garden fence paint is sage green.",
      reason: "User chose sage green for the fence",
      sourceMessageId: assistantMessageId,
    });
    expect(eventText(events)).toBe("Sage green it is.");

    const listResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/memory-proposals",
    );
    expect(listResponse.status).toBe(200);
    const listed = memoryProposalListResponseSchema.parse(await listResponse.json());
    expect(listed.proposals).toHaveLength(1);
    expect(listed.proposals[0]).toMatchObject({
      id: proposalEvents[0]?.id,
      text: "The garden fence paint is sage green.",
      status: "pending",
      sourceMessageId: assistantMessageId,
    });
    expect(listed.proposals[0]?.createdAt).toBeTruthy();

    const otherList = await requestAs(fixture.harness.app, fixture.other, "/api/memory-proposals");
    expect(otherList.status).toBe(200);
    expect(memoryProposalListResponseSchema.parse(await otherList.json()).proposals).toEqual([]);

    const memories = await requestAs(fixture.harness.app, fixture.owner, "/api/memories");
    expect(memoryListResponseSchema.parse(await memories.json()).memories).toHaveLength(0);
  });

  it("stores a pending proposal from note_write without writing a note", async () => {
    const { fixture } = await createFixture((request, response) => {
      if (JSON.stringify(request.body).includes("Write the conversation title now.")) {
        streamText(response, ["Staging deploy"]);
        return;
      }
      const toolNames = (request.body?.tools ?? []).map((tool) => tool.function?.name);
      expect(toolNames).toContain("note_write");
      const toolMessages =
        request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
      if (toolMessages === 0) {
        streamToolCall(response, {
          id: "call-note-write",
          name: "note_write",
          arguments: {
            title: "Staging deploy",
            body: "Clear the cache before deploying.",
            tags: ["deploy"],
            reason: "User asked to record the deploy step",
          },
        });
      } else {
        streamText(response, ["I have drafted that as a note for your review."]);
      }
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);

    const sent = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Save a note that the cache must be cleared before staging deploys.",
    );
    expect(sent.status).toBe(200);
    const assistantMessageId = sent.headers.get("x-assistant-message-id");
    expect(assistantMessageId).toBeTruthy();
    const events = parseSseEvents(await sent.text());
    const proposalEvents = events.flatMap((event) =>
      event.type === "note.proposed" ? [event.proposal] : [],
    );
    expect(proposalEvents).toHaveLength(1);
    expect(proposalEvents[0]).toMatchObject({
      title: "Staging deploy",
      body: "Clear the cache before deploying.",
      tags: ["deploy"],
      sourceMessageId: assistantMessageId,
    });
    expect(eventText(events)).toBe("I have drafted that as a note for your review.");

    const listResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/note-proposals");
    expect(listResponse.status).toBe(200);
    const listed = noteProposalListResponseSchema.parse(await listResponse.json());
    expect(listed.proposals).toHaveLength(1);
    expect(listed.proposals[0]).toMatchObject({
      id: proposalEvents[0]?.id,
      status: "pending",
      sourceMessageId: assistantMessageId,
    });

    const otherList = await requestAs(fixture.harness.app, fixture.other, "/api/note-proposals");
    expect(otherList.status).toBe(200);
    expect(noteProposalListResponseSchema.parse(await otherList.json()).proposals).toEqual([]);

    const notes = await requestAs(fixture.harness.app, fixture.owner, "/api/notes");
    expect(noteListResponseSchema.parse(await notes.json()).notes).toHaveLength(0);
  });

  it("asks before writing for an ambiguous statement and stores only a dismissible proposal", async () => {
    let sawAmbiguousRule = false;
    let turn = 0;
    const { fixture } = await createFixture((request, response) => {
      const body = JSON.stringify(request.body);
      if (body.includes("Write the conversation title now.")) {
        streamText(response, ["Possible move to Leeds"]);
        return;
      }
      if (body.includes("undecided")) sawAmbiguousRule = true;
      const toolMessages =
        request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
      if (toolMessages > 0) {
        streamText(response, ["I have kept it as a proposal for your review."]);
        return;
      }
      turn += 1;
      if (turn === 1) {
        streamText(response, ["Have you decided yet, or should this stay a possibility?"]);
        return;
      }
      streamToolCall(response, {
        id: "call-memory-propose-ambiguous",
        name: "memory_propose",
        arguments: {
          text: "Might move to Leeds next year.",
          reason: "User asked to save an undecided statement",
        },
      });
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);

    const first = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "I might move to Leeds next year, but I have not decided anything yet.",
    );
    expect(first.status).toBe(200);
    const firstEvents = parseSseEvents(await first.text());
    expect(eventText(firstEvents)).toBe("Have you decided yet, or should this stay a possibility?");
    expect(firstEvents.some((event) => event.type === "memory.proposed")).toBe(false);
    expect(sawAmbiguousRule).toBe(true);

    const afterFirst = await requestAs(fixture.harness.app, fixture.owner, "/api/memory-proposals");
    expect(afterFirst.status).toBe(200);
    expect(memoryProposalListResponseSchema.parse(await afterFirst.json()).proposals).toEqual([]);
    const memoriesAfterFirst = await requestAs(fixture.harness.app, fixture.owner, "/api/memories");
    expect(memoryListResponseSchema.parse(await memoriesAfterFirst.json()).memories).toHaveLength(
      0,
    );

    const second = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Just save that I might move to Leeds next year.",
    );
    expect(second.status).toBe(200);
    const secondEvents = parseSseEvents(await second.text());
    const proposals = secondEvents.flatMap((event) =>
      event.type === "memory.proposed" ? [event.proposal] : [],
    );
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ text: "Might move to Leeds next year." });
    const pendingList = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/memory-proposals",
    );
    expect(
      memoryProposalListResponseSchema.parse(await pendingList.json()).proposals,
    ).toMatchObject([{ id: proposals[0]?.id, status: "pending" }]);
    const memoriesAfterSecond = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/memories",
    );
    expect(memoryListResponseSchema.parse(await memoriesAfterSecond.json()).memories).toHaveLength(
      0,
    );

    const dismissed = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/memory-proposals/${proposals[0]?.id}/dismiss`,
      { method: "POST" },
    );
    expect(dismissed.status).toBe(200);
    const afterDismiss = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/memory-proposals",
    );
    expect(memoryProposalListResponseSchema.parse(await afterDismiss.json()).proposals).toEqual([]);
    const memoriesAfterDismiss = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/memories",
    );
    expect(memoryListResponseSchema.parse(await memoriesAfterDismiss.json()).memories).toHaveLength(
      0,
    );
  });

  it("runs native web search and fetch tools, persists citations, and replays them", async () => {
    const search = await startSearchMock();
    const fetchedUrls: string[] = [];
    const fetchPage: PageFetcher = async (url) => {
      fetchedUrls.push(url);
      return {
        url,
        status: 200,
        contentType: "text/html",
        body: "<html><head><style>hidden</style></head><body><p>Light rain from early afternoon.</p></body></html>",
      };
    };
    const { fixture, mock } = await createFixture(
      (request, response) => {
        const toolNames = (request.body?.tools ?? []).map((tool) => tool.function?.name);
        if (!toolNames.includes("web_search")) {
          expect(toolNames).toEqual([
            "memory_search",
            "memory_get",
            "memory_list",
            "memory_propose",
            "pending_proposals_list",
            "memory_conflicts_list",
            "memory_conflict_dismiss",
            "memory_conflict_resolve",
            "memory_review_summary",
            "note_search",
            "note_read",
            "note_list",
            "note_write",
            "workspace_list",
            "workspace_read",
            "workspace_write",
            "workspace_create",
            "workspace_move",
            "workspace_delete",
            "rename_chat",
          ]);
          streamText(response, ["Plain reply."]);
          return;
        }
        expect(toolNames).toEqual([
          "memory_search",
          "memory_get",
          "memory_list",
          "memory_propose",
          "pending_proposals_list",
          "memory_conflicts_list",
          "memory_conflict_dismiss",
          "memory_conflict_resolve",
          "memory_review_summary",
          "note_search",
          "note_read",
          "note_list",
          "note_write",
          "web_search",
          "web_fetch",
          "workspace_list",
          "workspace_read",
          "workspace_write",
          "workspace_create",
          "workspace_move",
          "workspace_delete",
          "rename_chat",
        ]);
        const toolMessages =
          request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
        if (toolMessages === 0) {
          streamToolCall(response, {
            id: "call-search",
            name: "web_search",
            arguments: { query: "Will it rain on Saturday?" },
          });
        } else if (toolMessages === 1) {
          streamToolCall(response, {
            id: "call-fetch",
            name: "web_fetch",
            arguments: { url: "https://example.com/weather/saturday" },
          });
        } else {
          streamText(response, ["Check [1]."]);
        }
      },
      {
        searchConfig: { provider: "searxng", baseUrl: search.mock.baseUrl },
        fetchPage,
      },
    );
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const key = "search-send-key-0001";
    const response = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Will it rain on Saturday?",
      key,
      true,
    );
    expect(response.status).toBe(200);
    const assistantMessageId = response.headers.get("x-assistant-message-id");
    expect(assistantMessageId).toBeTruthy();

    const events = parseSseEvents(await response.text());
    const citationEvents = events.flatMap((event) =>
      event.type === "citation" ? [event.citation] : [],
    );
    expect(citationEvents).toHaveLength(3);
    expect(citationEvents[0]).toMatchObject({ id: "web-1" });
    expect(citationEvents[0]).not.toHaveProperty("quote");
    expect(citationEvents[1]).toMatchObject({ id: "web-2" });
    expect(citationEvents[1]).not.toHaveProperty("quote");
    expect(citationEvents[2]).toMatchObject({
      id: "web-1",
      quote: "Light rain from early afternoon.",
    });
    expect(
      events.some((event) => event.type === "tool.start" && event.toolName === "web_search"),
    ).toBe(true);
    expect(
      events.some((event) => event.type === "tool.result" && event.toolName === "web_search"),
    ).toBe(true);
    expect(
      events.some((event) => event.type === "tool.start" && event.toolName === "web_fetch"),
    ).toBe(true);
    expect(
      events.some((event) => event.type === "tool.result" && event.toolName === "web_fetch"),
    ).toBe(true);
    expect(eventText(events)).toBe("Check [1].");

    expect(mock.requests).toHaveLength(4);
    expect((mock.requests[0]?.body?.tools ?? []).map((tool) => tool.function?.name)).toEqual([
      "memory_search",
      "memory_get",
      "memory_list",
      "memory_propose",
      "pending_proposals_list",
      "memory_conflicts_list",
      "memory_conflict_dismiss",
      "memory_conflict_resolve",
      "memory_review_summary",
      "note_search",
      "note_read",
      "note_list",
      "note_write",
      "web_search",
      "web_fetch",
      "workspace_list",
      "workspace_read",
      "workspace_write",
      "workspace_create",
      "workspace_move",
      "workspace_delete",
      "rename_chat",
    ]);
    expect(JSON.stringify(mock.requests[1]?.body)).toContain("untrusted reference data");
    expect(JSON.stringify(mock.requests[1]?.body)).toContain(
      "https://example.com/weather/saturday",
    );
    const fetchPrompt = JSON.stringify(mock.requests[2]?.body);
    expect(fetchPrompt).toContain("Light rain from early afternoon.");
    expect(fetchPrompt).toContain("untrusted reference data");
    expect(search.mock.requests).toHaveLength(1);
    const searchUrl = new URL(search.mock.requests[0]?.url ?? "/", "http://localhost");
    expect(searchUrl.pathname).toBe("/search");
    expect(searchUrl.searchParams.get("q")).toBe("Will it rain on Saturday?");
    expect(fetchedUrls).toEqual(["https://example.com/weather/saturday"]);

    const finalCitations = [
      {
        id: "web-1",
        index: 1,
        kind: "web",
        title: "Example Weather — Saturday",
        meta: "example.com",
        snippet: "Dry morning with light rain later.",
        quote: "Light rain from early afternoon.",
        url: "https://example.com/weather/saturday",
      },
      {
        id: "web-2",
        index: 2,
        kind: "web",
        title: "Example Garden Guide",
        meta: "example.com",
        snippet: "Paint when the fence is dry.",
        url: "https://example.com/garden",
      },
    ];
    const persisted = await listMessages(fixture, fixture.owner, conversation.id);
    expect(persisted.messages[0]?.citations).toEqual([]);
    expect(persisted.messages[1]?.citations).toEqual(finalCitations);
    const sourceRows = fixture.harness.db.db
      .select()
      .from(messageSources)
      .where(eq(messageSources.messageId, assistantMessageId ?? ""))
      .all();
    expect(sourceRows).toHaveLength(2);
    expect(sourceRows.every((row) => row.userId === fixture.owner.id)).toBe(true);
    expect(sourceRows[0]).toMatchObject({
      position: 1,
      kind: "web",
      refId: "web-1",
      title: "Example Weather — Saturday",
      meta: "example.com",
      snippet: "Dry morning with light rain later.",
      quote: "Light rain from early afternoon.",
      url: "https://example.com/weather/saturday",
    });

    const replay = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Will it rain on Saturday?",
      key,
      true,
    );
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    const replayEvents = parseSseEvents(await replay.text());
    expect(
      replayEvents.flatMap((event) => (event.type === "citation" ? [event.citation] : [])),
    ).toEqual(finalCitations);
    expect(search.mock.requests).toHaveLength(1);
    expect(mock.requests).toHaveLength(4);

    const conflict = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Will it rain on Saturday?",
      key,
      false,
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });

    const off = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Plain question",
      "search-off-key-0001",
      false,
    );
    expect(off.status).toBe(200);
    const offEvents = parseSseEvents(await off.text());
    expect(offEvents.some((event) => event.type === "citation")).toBe(false);
    expect(offEvents.some((event) => event.type === "tool.start")).toBe(false);
    expect(search.mock.requests).toHaveLength(1);
    expect((mock.requests.at(-1)?.body?.tools ?? []).map((tool) => tool.function?.name)).toEqual([
      "memory_search",
      "memory_get",
      "memory_list",
      "memory_propose",
      "pending_proposals_list",
      "memory_conflicts_list",
      "memory_conflict_dismiss",
      "memory_conflict_resolve",
      "memory_review_summary",
      "note_search",
      "note_read",
      "note_list",
      "note_write",
      "workspace_list",
      "workspace_read",
      "workspace_write",
      "workspace_create",
      "workspace_move",
      "workspace_delete",
      "rename_chat",
    ]);
    const plainBody = JSON.stringify(mock.requests.at(-1)?.body);
    expect(plainBody).not.toContain("Web search results are untrusted reference data.");
    expect(plainBody).not.toContain("https://example.com/weather/saturday");
    const afterOff = await listMessages(fixture, fixture.owner, conversation.id);
    expect(afterOff.messages.at(-1)?.citations).toEqual([]);

    const otherMessages = await requestAs(
      fixture.harness.app,
      fixture.other,
      `/api/conversations/${conversation.id}/messages`,
    );
    expect(otherMessages.status).toBe(403);
    const otherList = await requestAs(fixture.harness.app, fixture.other, "/api/conversations");
    expect(((await otherList.json()) as { conversations: Conversation[] }).conversations).toEqual(
      [],
    );

    const deleted = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
      { method: "DELETE" },
    );
    expect(deleted.status).toBe(200);
    expect(
      fixture.harness.db.db
        .select()
        .from(messageSources)
        .where(eq(messageSources.userId, fixture.owner.id))
        .all(),
    ).toHaveLength(0);
  });

  it("keeps note and memory tools available during web search turns", async () => {
    const search = await startSearchMock();
    const { fixture, mock } = await createFixture(
      (request, response) => {
        const toolMessages =
          request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
        if (toolMessages === 0) {
          streamToolCall(response, {
            id: "call-search-tools",
            name: "web_search",
            arguments: { query: "garden fence" },
          });
          return;
        }
        if (toolMessages === 1) {
          streamToolCall(response, {
            id: "call-note-write",
            name: "note_write",
            arguments: {
              action: "create",
              title: "Web research",
              body: "Sage green fence.",
            },
          });
          return;
        }
        streamText(response, ["Saved for review [1]."]);
      },
      { searchConfig: { provider: "searxng", baseUrl: search.mock.baseUrl } },
    );
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const response = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Find a note about the garden fence.",
      "search-tools-key-0001",
      true,
    );
    expect(response.status).toBe(200);
    const events = parseSseEvents(await response.text());
    expect(events.some((event) => event.type === "note.proposed")).toBe(true);
    const toolNames = (mock.requests[0]?.body?.tools ?? []).map((tool) => tool.function?.name);
    expect(toolNames).toContain("note_write");
    expect(toolNames).toContain("memory_propose");
    expect(toolNames).toContain("web_search");
    const proposals = await requestAs(fixture.harness.app, fixture.owner, "/api/note-proposals");
    expect(proposals.status).toBe(200);
    const parsed = noteProposalListResponseSchema.parse(await proposals.json());
    expect(parsed.proposals).toHaveLength(1);
  });

  it("runs memory tools, emits and persists memory citations, and replays them", async () => {
    let query = "garden fence paint";
    let activeMemory = { id: "unused", text: "" };
    const { fixture, mock } = await createFixture((request, response) => {
      const toolNames = (request.body?.tools ?? []).map((tool) => tool.function?.name);
      expect(toolNames).toEqual([
        "memory_search",
        "memory_get",
        "memory_list",
        "memory_propose",
        "pending_proposals_list",
        "memory_conflicts_list",
        "memory_conflict_dismiss",
        "memory_conflict_resolve",
        "memory_review_summary",
        "note_search",
        "note_read",
        "note_list",
        "note_write",
        "workspace_list",
        "workspace_read",
        "workspace_write",
        "workspace_create",
        "workspace_move",
        "workspace_delete",
        "rename_chat",
      ]);
      const toolMessages =
        request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
      if (toolMessages === 0) {
        streamToolCall(response, {
          id: "call-memory-search",
          name: "memory_search",
          arguments: { query },
        });
      } else if (toolMessages === 1) {
        streamToolCall(response, {
          id: "call-memory-get",
          name: "memory_get",
          arguments: { id: activeMemory.id },
        });
      } else {
        streamText(response, ["The fence is sage green [1]."]);
      }
    });
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const memoryResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/memories", {
      method: "POST",
      body: { text: "The garden fence paint is sage green." },
    });
    expect(memoryResponse.status).toBe(201);
    const memory = memoryEntrySchema.parse(await memoryResponse.json());
    activeMemory = { id: memory.id, text: memory.text };
    const key = "memory-search-key-0001";
    const response = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "What paint did I choose?",
      key,
      false,
    );
    expect(response.status).toBe(200);
    const assistantMessageId = response.headers.get("x-assistant-message-id");
    expect(assistantMessageId).toBeTruthy();
    const events = parseSseEvents(await response.text());
    const citationEvents = events.flatMap((event) =>
      event.type === "citation" ? [event.citation] : [],
    );
    const expectedCitation = {
      id: `memory-${memory.id}`,
      index: 1,
      kind: "memory" as const,
      title: memory.text,
      meta: "Review by 2027-06-17",
    };
    expect(citationEvents).toEqual([expectedCitation]);
    expect(
      events.some((event) => event.type === "tool.start" && event.toolName === "memory_search"),
    ).toBe(true);
    expect(
      events.some((event) => event.type === "tool.result" && event.toolName === "memory_search"),
    ).toBe(true);
    expect(
      events.some((event) => event.type === "tool.start" && event.toolName === "memory_get"),
    ).toBe(true);
    expect(
      events.some((event) => event.type === "tool.result" && event.toolName === "memory_get"),
    ).toBe(true);
    expect(eventText(events)).toBe("The fence is sage green [1].");

    expect(mock.requests).toHaveLength(4);
    for (const request of mock.requests.filter((item) => (item.body?.tools ?? []).length > 0)) {
      expect((request.body?.tools ?? []).map((tool) => tool.function?.name)).toEqual([
        "memory_search",
        "memory_get",
        "memory_list",
        "memory_propose",
        "pending_proposals_list",
        "memory_conflicts_list",
        "memory_conflict_dismiss",
        "memory_conflict_resolve",
        "memory_review_summary",
        "note_search",
        "note_read",
        "note_list",
        "note_write",
        "workspace_list",
        "workspace_read",
        "workspace_write",
        "workspace_create",
        "workspace_move",
        "workspace_delete",
        "rename_chat",
      ]);
    }
    const firstRequest = JSON.stringify(mock.requests[0]?.body);
    expect(firstRequest).toContain("Saved account memories matched");
    expect(firstRequest).toContain(`Memory ID: ${memory.id}`);
    const searchRequest = JSON.stringify(mock.requests[1]?.body);
    expect(searchRequest).toContain("Account memory results");
    expect(searchRequest).toContain("The garden fence paint is sage green.");
    const getRequest = JSON.stringify(mock.requests[2]?.body);
    expect(getRequest).toContain(`Memory ID: ${memory.id}`);
    expect(getRequest).toContain("Do not invent memory citations");

    const persisted = await listMessages(fixture, fixture.owner, conversation.id);
    expect(persisted.messages[0]?.citations).toEqual([]);
    expect(persisted.messages[1]?.citations).toEqual([expectedCitation]);
    const sourceRows = fixture.harness.db.db
      .select()
      .from(messageSources)
      .where(eq(messageSources.messageId, assistantMessageId ?? ""))
      .all();
    expect(sourceRows).toHaveLength(1);
    expect(sourceRows[0]).toMatchObject({
      position: 1,
      kind: "memory",
      refId: `memory-${memory.id}`,
      title: memory.text,
      meta: "Review by 2027-06-17",
      userId: fixture.owner.id,
    });

    const replay = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "What paint did I choose?",
      key,
      false,
    );
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    const replayEvents = parseSseEvents(await replay.text());
    expect(
      replayEvents.flatMap((event) => (event.type === "citation" ? [event.citation] : [])),
    ).toEqual([expectedCitation]);
    expect(mock.requests).toHaveLength(4);

    const secondResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/memories", {
      method: "POST",
      body: { text: "The shed door paint is navy blue." },
    });
    expect(secondResponse.status).toBe(201);
    const secondMemory = memoryEntrySchema.parse(await secondResponse.json());
    activeMemory = { id: secondMemory.id, text: secondMemory.text };
    query = "navy blue";
    const assistantId = persisted.messages[1]?.id;
    if (!assistantId) throw new Error("Missing assistant message");
    const retried = await retryMessage(fixture, fixture.owner, conversation.id, assistantId, {
      idempotencyKey: "memory-retry-key-0001",
      search: false,
    });
    expect(retried.status).toBe(200);
    const retryEvents = parseSseEvents(await retried.text());
    const retryCitation = {
      id: `memory-${secondMemory.id}`,
      index: 1,
      kind: "memory" as const,
      title: secondMemory.text,
      meta: "Review by 2027-06-17",
    };
    expect(
      retryEvents.flatMap((event) => (event.type === "citation" ? [event.citation] : [])),
    ).toEqual([retryCitation]);
    const afterRetry = await listMessages(fixture, fixture.owner, conversation.id);
    expect(afterRetry.messages[1]?.citations).toEqual([retryCitation]);
    const retryRows = fixture.harness.db.db
      .select()
      .from(messageSources)
      .where(eq(messageSources.messageId, assistantId))
      .all();
    expect(retryRows).toHaveLength(1);
    expect(retryRows[0]?.refId).toBe(`memory-${secondMemory.id}`);

    const thirdResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/memories", {
      method: "POST",
      body: { text: "Bins go out on Tuesday." },
    });
    expect(thirdResponse.status).toBe(201);
    const thirdMemory = memoryEntrySchema.parse(await thirdResponse.json());
    activeMemory = { id: thirdMemory.id, text: thirdMemory.text };
    query = "bins Tuesday";
    const userMessageId = persisted.messages[0]?.id;
    if (!userMessageId) throw new Error("Missing user message");
    const edited = await editMessage(
      fixture,
      fixture.owner,
      conversation.id,
      userMessageId,
      "When do bins go out?",
      "memory-edit-key-0001",
      false,
    );
    expect(edited.status).toBe(200);
    const newAssistantId = edited.headers.get("x-assistant-message-id");
    expect(newAssistantId).toBeTruthy();
    await edited.text();
    const afterEdit = await listMessages(fixture, fixture.owner, conversation.id);
    expect(afterEdit.messages).toHaveLength(2);
    expect(afterEdit.messages[1]?.citations).toEqual([
      {
        id: `memory-${thirdMemory.id}`,
        index: 1,
        kind: "memory",
        title: thirdMemory.text,
        meta: "Review by 2027-06-17",
      },
    ]);
    expect(
      fixture.harness.db.db
        .select()
        .from(messageSources)
        .where(eq(messageSources.messageId, assistantId))
        .all(),
    ).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(messageSources)
        .where(eq(messageSources.messageId, newAssistantId ?? ""))
        .all(),
    ).toHaveLength(1);
  });

  it("runs note_search as a tool, emits and persists note citations, and replays them", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      if (JSON.stringify(request.body).includes("Write the conversation title now.")) {
        streamText(response, ["Installing Node"]);
        return;
      }
      const toolNames = (request.body?.tools ?? []).map((tool) => tool.function?.name);
      expect(toolNames).toEqual([
        "memory_search",
        "memory_get",
        "memory_list",
        "memory_propose",
        "pending_proposals_list",
        "memory_conflicts_list",
        "memory_conflict_dismiss",
        "memory_conflict_resolve",
        "memory_review_summary",
        "note_search",
        "note_read",
        "note_list",
        "note_write",
        "workspace_list",
        "workspace_read",
        "workspace_write",
        "workspace_create",
        "workspace_move",
        "workspace_delete",
        "rename_chat",
      ]);
      const toolMessages =
        request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
      if (toolMessages === 0) {
        streamToolCall(response, {
          id: "call-note-search",
          name: "note_search",
          arguments: { query: "install Node" },
        });
      } else {
        streamText(response, ["Use the NodeSource setup [1]."]);
      }
    });
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const noteResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/notes", {
      method: "POST",
      body: {
        title: "Installing Node.js on Ubuntu 22.04",
        body: "Install Node with the NodeSource setup script, then verify with node --version.",
        tags: ["nodejs", "ubuntu"],
      },
    });
    expect(noteResponse.status).toBe(201);
    const note = noteSchema.parse(await noteResponse.json());
    const otherNoteResponse = await requestAs(fixture.harness.app, fixture.other, "/api/notes", {
      method: "POST",
      body: {
        title: "Installing Node.js on Ubuntu 22.04",
        body: "Other account secret setup.",
        tags: ["nodejs"],
      },
    });
    expect(otherNoteResponse.status).toBe(201);
    const response = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "How do I install Node?",
      "note-citation-key-0001",
      false,
    );
    expect(response.status).toBe(200);
    const assistantMessageId = response.headers.get("x-assistant-message-id");
    expect(assistantMessageId).toBeTruthy();
    const events = parseSseEvents(await response.text());
    const citationEvents = events.flatMap((event) =>
      event.type === "citation" ? [event.citation] : [],
    );
    const expectedCitation = {
      id: `note-${note.id}`,
      index: 1,
      kind: "note" as const,
      title: "Installing Node.js on Ubuntu 22.04",
      meta: "Note · Updated 2026-12-19 · Tags: nodejs, ubuntu",
      snippet: "Install Node with the NodeSource setup script, then verify with node --version.",
    };
    expect(citationEvents).toEqual([expectedCitation]);
    expect(events.some((event) => event.type === "tool.start")).toBe(true);
    expect(eventText(events)).toBe("Use the NodeSource setup [1].");
    const activityRows = fixture.harness.db.db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.userId, fixture.owner.id))
      .all();
    expect(
      activityRows.some(
        (row) =>
          row.kind === "tool_call" &&
          row.action === "note_search" &&
          row.status === "complete" &&
          row.summary.includes("note_search"),
      ),
    ).toBe(true);

    expect(mock.requests).toHaveLength(3);
    const requestBody = JSON.stringify(mock.requests[0]?.body);
    expect(requestBody).toContain("Saved notes matched");
    expect(requestBody).toContain(`Note ID: ${note.id}`);
    expect(requestBody).toContain("Install Node with the NodeSource setup script");
    expect(requestBody).not.toContain("Other account secret setup.");

    const persisted = await listMessages(fixture, fixture.owner, conversation.id);
    expect(persisted.messages[1]?.citations).toEqual([expectedCitation]);
    const sourceRows = fixture.harness.db.db
      .select()
      .from(messageSources)
      .where(eq(messageSources.messageId, assistantMessageId ?? ""))
      .all();
    expect(sourceRows).toHaveLength(1);
    expect(sourceRows[0]).toMatchObject({
      position: 1,
      kind: "note",
      refId: `note-${note.id}`,
      title: "Installing Node.js on Ubuntu 22.04",
      meta: "Note · Updated 2026-12-19 · Tags: nodejs, ubuntu",
    });
  });

  it("stores assistant feedback, clears it, and resets it on retry", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["Hello"]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const sent = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Hi",
      "feedback-send-key-0001",
      false,
    );
    expect(sent.status).toBe(200);
    await sent.text();
    const messages = await listMessages(fixture, fixture.owner, conversation.id);
    const userMessage = messages.messages[0];
    const assistantMessage = messages.messages[1];
    if (!userMessage || !assistantMessage) throw new Error("Missing conversation messages");
    expect(assistantMessage.feedback).toBeNull();

    const helpful = await feedbackMessage(
      fixture,
      fixture.owner,
      conversation.id,
      assistantMessage.id,
      "helpful",
    );
    expect(helpful.status).toBe(200);
    expect(await helpful.json()).toEqual({
      messageId: assistantMessage.id,
      feedback: "helpful",
    });
    expect(
      (await listMessages(fixture, fixture.owner, conversation.id)).messages[1]?.feedback,
    ).toBe("helpful");

    const notHelpful = await feedbackMessage(
      fixture,
      fixture.owner,
      conversation.id,
      assistantMessage.id,
      "not_helpful",
    );
    expect(notHelpful.status).toBe(200);
    expect(
      (await listMessages(fixture, fixture.owner, conversation.id)).messages[1]?.feedback,
    ).toBe("not_helpful");

    const cleared = await feedbackMessage(
      fixture,
      fixture.owner,
      conversation.id,
      assistantMessage.id,
      null,
    );
    expect(cleared.status).toBe(200);
    expect(
      (await listMessages(fixture, fixture.owner, conversation.id)).messages[1]?.feedback,
    ).toBeNull();

    expect(
      (await feedbackMessage(fixture, fixture.owner, conversation.id, userMessage.id, "helpful"))
        .status,
    ).toBe(400);
    const invalid = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages/${assistantMessage.id}/feedback`,
      { method: "PUT", body: { feedback: "meh" } },
    );
    expect(invalid.status).toBe(400);
    expect(
      (await feedbackMessage(fixture, fixture.owner, conversation.id, randomUUID(), "helpful"))
        .status,
    ).toBe(404);
    expect(
      (
        await feedbackMessage(
          fixture,
          fixture.owner,
          conversation.id,
          assistantMessage.id,
          "helpful",
          { origin: null },
        )
      ).status,
    ).toBe(403);
    const missingSession = await apiRequest(
      fixture.harness.app,
      `/api/conversations/${conversation.id}/messages/${assistantMessage.id}/feedback`,
      { method: "PUT", body: { feedback: "helpful" } },
    );
    expect(missingSession.status).toBe(401);

    expect(
      (
        await feedbackMessage(
          fixture,
          fixture.owner,
          conversation.id,
          assistantMessage.id,
          "helpful",
        )
      ).status,
    ).toBe(200);
    const retried = await retryMessage(
      fixture,
      fixture.owner,
      conversation.id,
      assistantMessage.id,
      {
        idempotencyKey: "feedback-retry-key-0001",
        search: false,
      },
    );
    expect(retried.status).toBe(200);
    await retried.text();
    expect(
      (await listMessages(fixture, fixture.owner, conversation.id)).messages[1]?.feedback,
    ).toBeNull();
    expect(mock.requests).toHaveLength(3);
  });

  it("replaces citations on retry and edit with web tools", async () => {
    const search = await startSearchMock();
    let finalCalls = 0;
    const { fixture, mock } = await createFixture(
      (request, response) => {
        const toolMessages =
          request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
        if (toolMessages === 0) {
          streamToolCall(response, {
            id: "call-search",
            name: "web_search",
            arguments: { query: "question" },
          });
          return;
        }
        finalCalls += 1;
        streamText(response, [`Reply ${finalCalls} [1]`]);
      },
      { searchConfig: { provider: "searxng", baseUrl: search.mock.baseUrl } },
    );
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const initial = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Initial question",
      "search-retry-edit-send",
      true,
    );
    expect(initial.status).toBe(200);
    await initial.text();
    const initialMessages = await listMessages(fixture, fixture.owner, conversation.id);
    const assistant = initialMessages.messages[1];
    const user = initialMessages.messages[0];
    expect(assistant?.citations).toHaveLength(2);
    if (!assistant || !user) throw new Error("Missing initial messages");

    search.setResults([
      { title: "Updated source", url: "https://example.com/updated", content: "New snippet" },
    ]);
    const retryKey = "search-retry-key-0001";
    const retried = await retryMessage(fixture, fixture.owner, conversation.id, assistant.id, {
      idempotencyKey: retryKey,
      search: true,
    });
    expect(retried.status).toBe(200);
    const retryEvents = parseSseEvents(await retried.text());
    const retryCitations = retryEvents.flatMap((event) =>
      event.type === "citation" ? [event.citation] : [],
    );
    expect(retryCitations).toEqual([
      {
        id: "web-1",
        index: 1,
        kind: "web",
        title: "Updated source",
        meta: "example.com",
        snippet: "New snippet",
        url: "https://example.com/updated",
      },
    ]);
    const afterRetry = await listMessages(fixture, fixture.owner, conversation.id);
    expect(afterRetry.messages[1]?.citations).toEqual(retryCitations);
    const retrySources = fixture.harness.db.db
      .select()
      .from(messageSources)
      .where(eq(messageSources.messageId, assistant.id))
      .all();
    expect(retrySources).toHaveLength(1);
    expect(retrySources[0]?.url).toBe("https://example.com/updated");

    const retryReplay = await retryMessage(fixture, fixture.owner, conversation.id, assistant.id, {
      idempotencyKey: retryKey,
      search: true,
    });
    expect(retryReplay.headers.get("x-idempotent-replay")).toBe("true");
    const retryReplayEvents = parseSseEvents(await retryReplay.text());
    expect(
      retryReplayEvents.flatMap((event) => (event.type === "citation" ? [event.citation] : [])),
    ).toEqual(retryCitations);
    expect(search.mock.requests).toHaveLength(2);
    expect(mock.requests).toHaveLength(6);

    const retryReplayWithIgnoredScope = await retryMessage(
      fixture,
      fixture.owner,
      conversation.id,
      assistant.id,
      {
        idempotencyKey: retryKey,
        search: false,
      },
    );
    expect(retryReplayWithIgnoredScope.status).toBe(200);
    expect(retryReplayWithIgnoredScope.headers.get("x-idempotent-replay")).toBe("true");
    await retryReplayWithIgnoredScope.text();
    expect(search.mock.requests).toHaveLength(2);
    expect(mock.requests).toHaveLength(6);

    search.setResults([
      { title: "Edited source", url: "https://example.com/edited", content: "Edited snippet" },
    ]);
    const edited = await editMessage(
      fixture,
      fixture.owner,
      conversation.id,
      user.id,
      "Edited question",
      "search-edit-key-0001",
      true,
    );
    expect(edited.status).toBe(200);
    const newAssistantId = edited.headers.get("x-assistant-message-id");
    expect(newAssistantId).toBeTruthy();
    await edited.text();
    const afterEdit = await listMessages(fixture, fixture.owner, conversation.id);
    expect(afterEdit.messages).toHaveLength(2);
    expect(afterEdit.messages[1]?.id).toBe(newAssistantId);
    expect(afterEdit.messages[1]?.citations).toEqual([
      {
        id: "web-1",
        index: 1,
        kind: "web",
        title: "Edited source",
        meta: "example.com",
        snippet: "Edited snippet",
        url: "https://example.com/edited",
      },
    ]);
    expect(
      fixture.harness.db.db
        .select()
        .from(messageSources)
        .where(eq(messageSources.messageId, assistant.id))
        .all(),
    ).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(messageSources)
        .where(eq(messageSources.messageId, newAssistantId ?? ""))
        .all(),
    ).toHaveLength(1);
    expect(search.mock.requests).toHaveLength(3);
    expect(mock.requests).toHaveLength(8);
  });

  it("maps search provider failures to tool results and requires a Brave credential", async () => {
    const search = await startSearchMock();
    const { fixture, mock } = await createFixture(
      (request, response) => {
        const toolMessages =
          request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
        if (toolMessages === 0) {
          streamToolCall(response, {
            id: "call-search",
            name: "web_search",
            arguments: { query: "Search fails" },
          });
          return;
        }
        streamText(response, ["Search failed."]);
      },
      { searchConfig: { provider: "searxng", baseUrl: search.mock.baseUrl } },
    );
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    search.setFailure(500);
    const failed = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Search fails",
      "search-failure-key-01",
      true,
    );
    expect(failed.status).toBe(200);
    const failedEvents = parseSseEvents(await failed.text());
    const failedTool = failedEvents.find(
      (event) => event.type === "tool.result" && event.toolName === "web_search",
    );
    expect(failedTool).toMatchObject({
      type: "tool.result",
      isError: true,
      output: "Search provider failed with HTTP 500",
    });
    expect(failedEvents.some((event) => event.type === "citation")).toBe(false);
    expect(eventText(failedEvents)).toBe("Search failed.");
    const afterFailure = await listMessages(fixture, fixture.owner, conversation.id);
    expect(afterFailure.messages).toHaveLength(2);
    expect(afterFailure.messages[1]).toMatchObject({
      role: "assistant",
      content: "Search failed.",
      status: "complete",
      citations: [],
    });
    expect(search.mock.requests).toHaveLength(1);
    expect(mock.requests).toHaveLength(4);

    const replay = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Search fails",
      "search-failure-key-01",
      true,
    );
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    const replayEvents = parseSseEvents(await replay.text());
    expect(eventText(replayEvents)).toBe("Search failed.");
    expect(search.mock.requests).toHaveLength(1);
    expect(mock.requests).toHaveLength(4);

    search.setFailure(null);
    const recovered = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Search recovers",
      "search-recovered-key-01",
      true,
    );
    expect(recovered.status).toBe(200);
    const recoveredEvents = parseSseEvents(await recovered.text());
    expect(recoveredEvents.filter((event) => event.type === "citation")).toHaveLength(2);
    expect(search.mock.requests).toHaveLength(2);
    expect(mock.requests).toHaveLength(6);

    const braveSearch = await startSearchMock();
    const braveFixture = await createFixture(
      (request, response) => {
        const toolMessages =
          request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
        if (toolMessages === 0) {
          streamToolCall(response, {
            id: "call-brave",
            name: "web_search",
            arguments: { query: "Need brave key" },
          });
          return;
        }
        streamText(response, ["Brave answer."]);
      },
      { searchConfig: { provider: "brave", baseUrl: braveSearch.mock.baseUrl } },
    );
    await storeCredential(braveFixture.fixture, braveFixture.fixture.owner, ownerSecret);
    const braveConversation = await createConversation(
      braveFixture.fixture,
      braveFixture.fixture.owner,
    );
    const noCredential = await sendMessage(
      braveFixture.fixture,
      braveFixture.fixture.owner,
      braveConversation.id,
      "Need brave key",
      "brave-missing-key-0001",
      true,
    );
    expect(noCredential.status).toBe(400);
    expect(await noCredential.json()).toMatchObject({
      code: "SEARCH_NOT_CONFIGURED",
      error: "Search provider credential is required",
    });
    expect(braveSearch.mock.requests).toHaveLength(0);
    expect(braveFixture.mock.requests).toHaveLength(0);
    expect(
      (await listMessages(braveFixture.fixture, braveFixture.fixture.owner, braveConversation.id))
        .messages,
    ).toHaveLength(0);

    const searchKey = "brave-search-secret-key";
    await storeCredential(braveFixture.fixture, braveFixture.fixture.owner, searchKey, "brave");
    const braveSuccess = await sendMessage(
      braveFixture.fixture,
      braveFixture.fixture.owner,
      braveConversation.id,
      "Need brave key",
      "brave-missing-key-0001",
      true,
    );
    expect(braveSuccess.status).toBe(200);
    const braveEvents = parseSseEvents(await braveSuccess.text());
    const braveTool = braveEvents.find(
      (event) => event.type === "tool.result" && event.toolName === "web_search",
    );
    expect(braveTool).toMatchObject({ type: "tool.result", isError: false });
    expect(braveSearch.mock.requests).toHaveLength(1);
    expect(braveSearch.mock.requests[0]?.url).toContain("/web/search");
    expect(braveSearch.mock.requests[0]?.headers["x-subscription-token"]).toBe(searchKey);
    expect(JSON.stringify(braveFixture.mock.requests[0]?.body)).not.toContain(searchKey);

    braveSearch.setFailure(401);
    const authFailed = await sendMessage(
      braveFixture.fixture,
      braveFixture.fixture.owner,
      braveConversation.id,
      "Rejected brave key",
      "brave-auth-fail-key-01",
      true,
    );
    expect(authFailed.status).toBe(200);
    const authEvents = parseSseEvents(await authFailed.text());
    const authTool = authEvents.find(
      (event) => event.type === "tool.result" && event.toolName === "web_search",
    );
    expect(authTool).toMatchObject({
      type: "tool.result",
      isError: true,
      output: "Search provider rejected the credential",
    });
    expect(JSON.stringify(authEvents)).not.toContain(searchKey);
    expect(JSON.stringify(braveFixture.mock.requests.at(-1)?.body)).not.toContain(searchKey);
  });

  it("paginates conversation messages in ascending sequence order", async () => {
    const { fixture } = await createFixture((_request, response) => {
      streamText(response, ["Reply"]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const firstSend = await sendMessage(fixture, fixture.owner, conversation.id, "First");
    expect(firstSend.status).toBe(200);
    await firstSend.text();
    const secondSend = await sendMessage(fixture, fixture.owner, conversation.id, "Second");
    expect(secondSend.status).toBe(200);
    await secondSend.text();

    const newest = await listMessages(fixture, fixture.owner, conversation.id, "?limit=2");
    expect(newest.messages.map((message) => message.sequence)).toEqual([3, 4]);
    expect(newest.messages.map((message) => message.content)).toEqual(["Second", "Reply"]);
    expect(newest.nextCursor).toBe("3");

    const older = await listMessages(
      fixture,
      fixture.owner,
      conversation.id,
      `?limit=2&cursor=${newest.nextCursor}`,
    );
    expect(older.messages.map((message) => message.sequence)).toEqual([1, 2]);
    expect(older.messages.map((message) => message.content)).toEqual(["First", "Reply"]);
    expect(older.nextCursor).toBeNull();
  });

  it("rejects an in-progress idempotent duplicate and a busy conversation", async () => {
    const started = deferred();
    const release = deferred();
    const { fixture, mock } = await createFixture(async (_request, response) => {
      started.resolve();
      await release.promise;
      streamText(response, ["Late"]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const key = "busy-key-0001";
    const response = await sendMessage(fixture, fixture.owner, conversation.id, "Slow", key);
    await started.promise;

    const duplicate = await sendMessage(fixture, fixture.owner, conversation.id, "Slow", key);
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toMatchObject({ code: "IDEMPOTENCY_IN_PROGRESS" });

    const otherRequest = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Another",
      "busy-key-0002",
    );
    expect(otherRequest.status).toBe(409);
    expect(await otherRequest.json()).toMatchObject({ code: "CONVERSATION_BUSY" });

    const userMessageId = response.headers.get("x-user-message-id");
    expect(userMessageId).toBeTruthy();
    const busyEdit = await editMessage(
      fixture,
      fixture.owner,
      conversation.id,
      userMessageId ?? "",
      "Edited while busy",
      "busy-key-0003",
    );
    expect(busyEdit.status).toBe(409);
    expect(await busyEdit.json()).toMatchObject({ code: "CONVERSATION_BUSY" });

    release.resolve();
    const events = parseSseEvents(await response.text());
    expect(eventText(events)).toBe("Late");
    expect(mock.requests).toHaveLength(2);
  });

  it("stops an active reply and persists stopped partial content", async () => {
    const { fixture } = await createFixture((_request, response) => {
      startSse(response);
      writeSseChunk(response, {
        id: "chatcmpl-slow",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [
          { index: 0, delta: { role: "assistant", content: "First" }, finish_reason: null },
        ],
      });
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const response = await sendMessage(fixture, fixture.owner, conversation.id, "Slow reply");
    const reader = createSseReader(response);
    const first = await reader.next();
    expect(first).toEqual({ type: "message.delta", delta: "First" });

    const stop = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/stop`,
      { method: "POST" },
    );
    expect(stop.status).toBe(200);
    expect(await stop.json()).toEqual({ ok: true, stopped: true });

    const events: ChatStreamEvent[] = [first as ChatStreamEvent];
    while (true) {
      const event = await reader.next();
      if (!event) break;
      events.push(event);
    }
    expect(events.some((event) => event.type === "error")).toBe(false);
    expect(events.at(-1)?.type).toBe("done");

    const persisted = await listMessages(fixture, fixture.owner, conversation.id);
    expect(persisted.messages[1]).toMatchObject({
      role: "assistant",
      content: "First",
      status: "stopped",
    });

    const stopAgain = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/stop`,
      { method: "POST" },
    );
    expect(await stopAgain.json()).toEqual({ ok: true, stopped: false });
  });

  it("keeps generating after a client disconnects, persists partial output, and reattaches", async () => {
    const started = deferred();
    const release = deferred();
    const { fixture } = await createFixture(async (_request, response) => {
      startSse(response);
      writeSseChunk(response, {
        id: "chatcmpl-resume",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [
          { index: 0, delta: { role: "assistant", content: "First" }, finish_reason: null },
        ],
      });
      started.resolve();
      await release.promise;
      writeSseChunk(response, {
        id: "chatcmpl-resume",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [{ index: 0, delta: { content: " Second" }, finish_reason: null }],
      });
      writeSseChunk(response, {
        id: "chatcmpl-resume",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      });
      response.end("data: [DONE]\n\n");
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const response = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Long question",
      "resume-key-0001",
    );
    await started.promise;
    const firstReader = createSseReader(response);
    expect(await firstReader.next()).toEqual({ type: "message.delta", delta: "First" });
    await firstReader.cancel();

    const partial = await listMessages(fixture, fixture.owner, conversation.id);
    expect(partial.messages[1]).toMatchObject({ content: "First", status: "streaming" });

    const unauthenticated = await apiRequest(
      fixture.harness.app,
      `/api/conversations/${conversation.id}/stream`,
    );
    expect(unauthenticated.status).toBe(401);
    const otherAccount = await requestAs(
      fixture.harness.app,
      fixture.other,
      `/api/conversations/${conversation.id}/stream`,
    );
    expect(otherAccount.status).toBe(403);

    const attached = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/stream`,
    );
    expect(attached.status).toBe(200);
    const reader = createSseReader(attached);
    expect(await reader.next()).toEqual({ type: "message.delta", delta: "First" });

    release.resolve();
    const resumed: ChatStreamEvent[] = [];
    while (true) {
      const event = await reader.next();
      if (!event) break;
      resumed.push(event);
    }
    expect(eventText(resumed)).toBe(" Second");
    expect(resumed.at(-1)?.type).toBe("done");

    const persisted = await listMessages(fixture, fixture.owner, conversation.id);
    expect(persisted.messages[1]).toMatchObject({
      content: "First Second",
      status: "complete",
    });
    const requestRow = fixture.harness.db.db
      .select()
      .from(messageRequests)
      .where(eq(messageRequests.conversationId, conversation.id))
      .get();
    expect(requestRow).toMatchObject({ status: "complete", responseContent: "First Second" });

    const noActive = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/stream`,
    );
    expect(noActive.status).toBe(204);
  });

  it("persists provider errors, streams a sanitized error, and replays the error", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: `invalid api key ${ownerSecret}` } }));
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const key = "error-key-0001";
    const response = await sendMessage(fixture, fixture.owner, conversation.id, "Fail", key);
    const events = parseSseEvents(await response.text());
    expect(events.some((event) => event.type === "done")).toBe(false);
    const errorEvents = events.filter(
      (event): event is Extract<ChatStreamEvent, { type: "error" }> => event.type === "error",
    );
    expect(errorEvents).toHaveLength(1);
    expect(errorEvents[0]?.message).not.toContain(ownerSecret);
    expect(errorEvents[0]?.message).toContain("[redacted]");
    expect(mock.requests).toHaveLength(1);

    const persisted = await listMessages(fixture, fixture.owner, conversation.id);
    expect(persisted.messages[1]).toMatchObject({
      role: "assistant",
      content: "",
      status: "error",
    });

    const replay = await sendMessage(fixture, fixture.owner, conversation.id, "Fail", key);
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    const replayEvents = parseSseEvents(await replay.text());
    expect(replayEvents.some((event) => event.type === "error")).toBe(true);
    expect(replayEvents.some((event) => event.type === "done")).toBe(false);
    expect(mock.requests).toHaveLength(1);
  });

  it("fails clearly without storing messages when the account has no credential", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["unexpected"]);
    });
    const conversation = await createConversation(fixture, fixture.owner);
    const response = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "No credential",
      "no-cred-key-0001",
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "CREDENTIAL_REQUIRED" });
    expect((await listMessages(fixture, fixture.owner, conversation.id)).messages).toHaveLength(0);
    const requestCount = fixture.harness.db.db
      .select()
      .from(messageRequests)
      .where(eq(messageRequests.conversationId, conversation.id))
      .all();
    expect(requestCount).toHaveLength(0);
    expect(mock.requests).toHaveLength(0);
  });

  it("retries an assistant message in place and replays the retry", async () => {
    let call = 0;
    const { fixture, mock } = await createFixture((_request, response) => {
      call += 1;
      streamText(response, [call === 1 ? "First" : "Second"]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const initialSend = await sendMessage(fixture, fixture.owner, conversation.id, "Original");
    expect(initialSend.status).toBe(200);
    await initialSend.text();
    const initial = await listMessages(fixture, fixture.owner, conversation.id);
    const assistant = initial.messages[1];
    expect(assistant?.role).toBe("assistant");

    const retryKey = "retry-key-0001";
    const retry = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages/${assistant?.id}/retry`,
      { method: "POST", headers: { "idempotency-key": retryKey } },
    );
    expect(retry.status).toBe(200);
    expect(retry.headers.get("x-assistant-message-id")).toBe(assistant?.id);
    expect(retry.headers.get("x-model")).toBe(`${provider}/${model}`);
    const retryEvents = parseSseEvents(await retry.text());
    expect(eventText(retryEvents)).toBe("Second");
    expect(retryEvents.at(-1)?.type).toBe("done");
    expect(mock.requests).toHaveLength(3);

    const updated = await listMessages(fixture, fixture.owner, conversation.id);
    expect(updated.messages).toHaveLength(2);
    expect(updated.messages[1]).toMatchObject({
      id: assistant?.id,
      role: "assistant",
      content: "Second",
      status: "complete",
    });

    const replay = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages/${assistant?.id}/retry`,
      { method: "POST", headers: { "idempotency-key": retryKey } },
    );
    expect(replay.status).toBe(200);
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    expect(eventText(parseSseEvents(await replay.text()))).toBe("Second");
    expect(mock.requests).toHaveLength(3);

    const userMessage = updated.messages[0];
    const invalidRetry = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages/${userMessage?.id}/retry`,
      { method: "POST", headers: { "idempotency-key": "retry-key-0002" } },
    );
    expect(invalidRetry.status).toBe(400);
  });

  it("edits a user message, removes later turns, and replays the edit", async () => {
    let call = 0;
    const { fixture, mock } = await createFixture((_request, response) => {
      call += 1;
      streamText(response, [
        call === 1 ? "First answer" : call === 2 ? "Second answer" : "Edited answer",
      ]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const firstSend = await sendMessage(fixture, fixture.owner, conversation.id, "First question");
    expect(firstSend.status).toBe(200);
    await firstSend.text();
    const secondSend = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Second question",
    );
    expect(secondSend.status).toBe(200);
    await secondSend.text();

    const initial = await listMessages(fixture, fixture.owner, conversation.id);
    expect(initial.messages).toHaveLength(4);
    const target = initial.messages[0];
    expect(target?.role).toBe("user");
    if (!target) throw new Error("Missing user message");

    const editKey = "edit-key-0001";
    const edited = await editMessage(
      fixture,
      fixture.owner,
      conversation.id,
      target.id,
      "First question revised",
      editKey,
    );
    expect(edited.status).toBe(200);
    expect(edited.headers.get("x-user-message-id")).toBe(target.id);
    const newAssistantId = edited.headers.get("x-assistant-message-id");
    expect(newAssistantId).toBeTruthy();
    expect(newAssistantId).not.toBe(initial.messages[1]?.id);
    expect(edited.headers.get("x-model")).toBe(`${provider}/${model}`);
    const editedEvents = parseSseEvents(await edited.text());
    expect(eventText(editedEvents)).toBe("Edited answer");
    expect(editedEvents.at(-1)?.type).toBe("done");
    expect(mock.requests).toHaveLength(4);

    const persisted = await listMessages(fixture, fixture.owner, conversation.id);
    expect(persisted.messages).toHaveLength(2);
    expect(persisted.messages[0]).toMatchObject({
      id: target.id,
      role: "user",
      content: "First question revised",
      sequence: 1,
    });
    expect(persisted.messages[1]).toMatchObject({
      id: newAssistantId,
      role: "assistant",
      content: "Edited answer",
      status: "complete",
      model: `${provider}/${model}`,
      sequence: 2,
    });

    const conversationResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
    );
    expect(conversationSchema.parse(await conversationResponse.json()).title).toBe("Second answer");

    const replay = await editMessage(
      fixture,
      fixture.owner,
      conversation.id,
      target.id,
      "First question revised",
      editKey,
    );
    expect(replay.status).toBe(200);
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    expect(replay.headers.get("x-assistant-message-id")).toBe(newAssistantId);
    expect(replay.headers.get("x-model")).toBe(`${provider}/${model}`);
    expect(eventText(parseSseEvents(await replay.text()))).toBe("Edited answer");
    expect(mock.requests).toHaveLength(4);

    const conflict = await editMessage(
      fixture,
      fixture.owner,
      conversation.id,
      target.id,
      "Different content",
      editKey,
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });

    const assistantTarget = persisted.messages[1];
    if (!assistantTarget) throw new Error("Missing assistant message");
    const invalidTarget = await editMessage(
      fixture,
      fixture.owner,
      conversation.id,
      assistantTarget.id,
      "Not allowed",
    );
    expect(invalidTarget.status).toBe(400);

    const invalidBody = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages/${target.id}/edit`,
      {
        method: "POST",
        headers: { "idempotency-key": "edit-key-0002" },
        body: { content: "   " },
      },
    );
    expect(invalidBody.status).toBe(400);

    const invalidJson = await apiRequest(
      fixture.harness.app,
      `/api/conversations/${conversation.id}/messages/${target.id}/edit`,
      {
        account: fixture.owner,
        method: "POST",
        headers: { "idempotency-key": "edit-key-0003" },
        rawBody: "{",
      },
    );
    expect(invalidJson.status).toBe(400);

    const missingKey = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages/${target.id}/edit`,
      { method: "POST", body: { content: "No key" } },
    );
    expect(missingKey.status).toBe(400);

    const credentialsResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/providers/credentials",
    );
    const credentials = (await credentialsResponse.json()) as {
      credentials: Array<{ id: string }>;
    };
    const credentialId = credentials.credentials[0]?.id;
    expect(credentialId).toBeTruthy();
    const deletedCredential = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/providers/credentials/${credentialId}`,
      { method: "DELETE" },
    );
    expect(deletedCredential.status).toBe(200);

    const noCredential = await editMessage(
      fixture,
      fixture.owner,
      conversation.id,
      target.id,
      "No credential edit",
      "edit-key-0004",
    );
    expect(noCredential.status).toBe(400);
    expect(await noCredential.json()).toMatchObject({ code: "CREDENTIAL_REQUIRED" });
    const afterNoCredential = await listMessages(fixture, fixture.owner, conversation.id);
    expect(afterNoCredential.messages).toHaveLength(2);
    expect(afterNoCredential.messages[0]?.content).toBe("First question revised");
    expect(mock.requests).toHaveLength(4);
  });

  it("isolates account resources, enforces session/origin checks, and cascades deletes", async () => {
    const { fixture } = await createFixture((_request, response) => {
      streamText(response, ["Hello"]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const sent = await sendMessage(fixture, fixture.owner, conversation.id, "Owner message");
    expect(sent.status).toBe(200);
    await sent.text();
    const messagesAfterSend = (await listMessages(fixture, fixture.owner, conversation.id))
      .messages;
    const userId = messagesAfterSend[0]?.id;
    const assistantId = messagesAfterSend[1]?.id;
    expect(userId).toBeTruthy();
    expect(assistantId).toBeTruthy();

    const otherList = await requestAs(fixture.harness.app, fixture.other, "/api/conversations");
    expect(otherList.status).toBe(200);
    expect(((await otherList.json()) as { conversations: Conversation[] }).conversations).toEqual(
      [],
    );

    const otherRequests: Array<[string, string, unknown?]> = [
      [`/api/conversations/${conversation.id}`, "GET"],
      [`/api/conversations/${conversation.id}`, "PATCH", { title: "Stolen" }],
      [
        `/api/conversations/${conversation.id}`,
        "PATCH",
        { provider: "opencode-go", model: "deepseek-v4-pro" },
      ],
      [`/api/conversations/${conversation.id}`, "DELETE"],
      [`/api/conversations/${conversation.id}/messages`, "GET"],
      [`/api/conversations/${conversation.id}/messages`, "POST", { content: "Stolen" }],
      [`/api/conversations/${conversation.id}/messages/${assistantId}/retry`, "POST"],
      [
        `/api/conversations/${conversation.id}/messages/${assistantId}/feedback`,
        "PUT",
        { feedback: "helpful" },
      ],
      [
        `/api/conversations/${conversation.id}/messages/${userId}/edit`,
        "POST",
        { content: "Stolen" },
      ],
      [`/api/conversations/${conversation.id}/stop`, "POST"],
    ];
    for (const [pathname, method, body] of otherRequests) {
      const response = await requestAs(fixture.harness.app, fixture.other, pathname, {
        method,
        body,
        headers: method === "POST" && body ? { "idempotency-key": randomUUID() } : undefined,
      });
      expect(response.status).toBe(403);
    }

    const missingSession = await apiRequest(fixture.harness.app, "/api/conversations", {
      origin: null,
    });
    expect(missingSession.status).toBe(401);
    const missingOrigin = await apiRequest(fixture.harness.app, "/api/conversations", {
      account: fixture.owner,
      method: "POST",
      origin: null,
      body: {},
    });
    expect(missingOrigin.status).toBe(403);
    const invalidJson = await apiRequest(fixture.harness.app, "/api/conversations", {
      account: fixture.owner,
      method: "POST",
      rawBody: "{",
    });
    expect(invalidJson.status).toBe(400);
    const missingKey = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages`,
      { method: "POST", body: { content: "No key" } },
    );
    expect(missingKey.status).toBe(400);

    const deleted = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
      { method: "DELETE" },
    );
    expect(deleted.status).toBe(200);
    expect(
      fixture.harness.db.db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conversation.id))
        .all(),
    ).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(messageRequests)
        .where(eq(messageRequests.conversationId, conversation.id))
        .all(),
    ).toHaveLength(0);
    expect(
      fixture.harness.db.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, conversation.id))
        .all(),
    ).toHaveLength(0);
  });

  it("renames the chat through rename_chat and emits conversation.renamed", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      const toolNames = (request.body?.tools ?? []).map((tool) => tool.function?.name);
      expect(toolNames).toContain("rename_chat");
      const toolMessages =
        request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
      if (toolMessages === 0) {
        streamToolCall(response, {
          id: "call-rename-chat",
          name: "rename_chat",
          arguments: { title: "Garden fence planning" },
        });
      } else {
        streamText(response, ["Renamed."]);
      }
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner);
    const response = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Let's plan the garden fence",
      "rename-chat-key-0001",
      false,
    );
    expect(response.status).toBe(200);
    const events = parseSseEvents(await response.text());
    expect(
      events.some(
        (event) => event.type === "conversation.renamed" && event.title === "Garden fence planning",
      ),
    ).toBe(true);
    expect(eventText(events)).toBe("Renamed.");
    const fetched = conversationSchema.parse(
      await (
        await requestAs(fixture.harness.app, fixture.owner, `/api/conversations/${conversation.id}`)
      ).json(),
    );
    expect(fetched.title).toBe("Garden fence planning");
    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.userId, fixture.owner.id),
          eq(auditEvents.action, "conversation.renamed"),
        ),
      )
      .all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      targetType: "conversation",
      targetId: conversation.id,
    });
    expect(mock.requests.length).toBeGreaterThanOrEqual(2);
  });

  it("recovers interrupted streaming turns on startup", async () => {
    const fixture = await createTwoAccountFixture();
    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Interrupted",
    });
    const timestamp = new Date("2026-12-18T12:00:00.000Z");
    const messageId = randomUUID();
    const requestId = randomUUID();
    fixture.harness.db.db
      .insert(messages)
      .values({
        id: messageId,
        conversationId: conversation.id,
        userId: fixture.owner.id,
        role: "assistant",
        content: "",
        status: "streaming",
        model: `${provider}/${model}`,
        sequence: 2,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    fixture.harness.db.db
      .insert(messageRequests)
      .values({
        id: requestId,
        userId: fixture.owner.id,
        conversationId: conversation.id,
        scope: "send",
        idempotencyKey: randomUUID(),
        requestHash: "hash",
        assistantMessageId: messageId,
        status: "streaming",
        errorMessage: null,
        responseContent: "",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();

    expect(recoverInterruptedTurns(fixture.harness.db.db, () => timestamp)).toBe(1);
    const message = fixture.harness.db.db
      .select()
      .from(messages)
      .where(eq(messages.id, messageId))
      .get();
    expect(message?.status).toBe("error");
    const request = fixture.harness.db.db
      .select()
      .from(messageRequests)
      .where(eq(messageRequests.id, requestId))
      .get();
    expect(request?.status).toBe("error");
    expect(request?.errorMessage).toContain("interrupted");
    expect(recoverInterruptedTurns(fixture.harness.db.db, () => timestamp)).toBe(0);
  });

  it("applies Chat, Plan, Act, and Private mode tool boundaries to sends, retries, and edits", async () => {
    const search = await startSearchMock();
    const { fixture, mock } = await createFixture(
      (_request, response) => {
        streamText(response, ["Answer text."]);
      },
      { searchConfig: { provider: "searxng", baseUrl: search.mock.baseUrl } },
    );
    await storeCredential(fixture, fixture.owner, ownerSecret);

    const planConversation = await createConversation(fixture, fixture.owner, {
      title: "Plan mode",
      mode: "plan",
    });
    expect(planConversation.mode).toBe("plan");
    const planResponse = await sendMessage(
      fixture,
      fixture.owner,
      planConversation.id,
      "Plan the garden fence.",
      "mode-plan-key-0001",
      true,
    );
    expect(planResponse.status).toBe(200);
    await planResponse.text();
    const planTools = (mock.requests.at(-1)?.body?.tools ?? []).map((tool) => tool.function?.name);
    expect(planTools).toContain("memory_search");
    expect(planTools).toContain("note_search");
    expect(planTools).toContain("web_search");
    expect(planTools).toContain("web_fetch");
    expect(planTools).not.toContain("memory_propose");
    expect(planTools).not.toContain("note_write");
    expect(planTools).not.toContain("rename_chat");
    expect(planTools).not.toContain("memory_conflict_dismiss");

    const chatUpdate = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${planConversation.id}`,
      { method: "PATCH", body: { mode: "chat" } },
    );
    expect(chatUpdate.status).toBe(200);
    expect(conversationSchema.parse(await chatUpdate.json()).mode).toBe("chat");
    const chatResponse = await sendMessage(
      fixture,
      fixture.owner,
      planConversation.id,
      "Just answer directly.",
      "mode-chat-key-0001",
      true,
    );
    expect(chatResponse.status).toBe(200);
    await chatResponse.text();
    expect(mock.requests.at(-1)?.body?.tools ?? []).toEqual([]);
    const chatMessagesResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${planConversation.id}/messages`,
    );
    expect(chatMessagesResponse.status).toBe(200);
    const chatMessages = conversationMessageListResponseSchema.parse(
      await chatMessagesResponse.json(),
    );
    expect(
      chatMessages.messages.filter((message) => message.role === "assistant").at(-1)?.mode,
    ).toBe("chat");

    const forbiddenUpdate = await requestAs(
      fixture.harness.app,
      fixture.other,
      `/api/conversations/${planConversation.id}`,
      { method: "PATCH", body: { mode: "act" } },
    );
    expect(forbiddenUpdate.status).toBe(403);

    const actConversation = await createConversation(fixture, fixture.owner, {
      title: "Act mode",
      thinkingLevel: "off",
    });
    expect(actConversation.mode).toBe("act");
    const actResponse = await sendMessage(
      fixture,
      fixture.owner,
      actConversation.id,
      "Act on this.",
      "mode-act-key-0001",
      false,
    );
    expect(actResponse.status).toBe(200);
    await actResponse.text();
    const actTools = (mock.requests.at(-1)?.body?.tools ?? []).map((tool) => tool.function?.name);
    expect(actTools).toContain("memory_propose");
    expect(actTools).toContain("note_write");
    expect(actTools).toContain("rename_chat");

    const messagesResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${actConversation.id}/messages`,
    );
    expect(messagesResponse.status).toBe(200);
    const listed = conversationMessageListResponseSchema.parse(await messagesResponse.json());
    const userMessage = listed.messages.find((message) => message.role === "user");
    const assistantMessage = listed.messages.find((message) => message.role === "assistant");
    expect(userMessage).toBeDefined();
    expect(assistantMessage?.thinkingLevel).not.toBeNull();
    expect(assistantMessage?.mode).toBe("act");

    const switchChat = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${actConversation.id}`,
      { method: "PATCH", body: { mode: "chat" } },
    );
    expect(switchChat.status).toBe(200);
    const retryResponse = await retryMessage(
      fixture,
      fixture.owner,
      actConversation.id,
      assistantMessage?.id ?? "",
    );
    expect(retryResponse.status).toBe(200);
    await retryResponse.text();
    expect(mock.requests.at(-1)?.body?.tools ?? []).toEqual([]);
    const retryMessagesResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${actConversation.id}/messages`,
    );
    expect(retryMessagesResponse.status).toBe(200);
    const retryMessages = conversationMessageListResponseSchema.parse(
      await retryMessagesResponse.json(),
    );
    expect(
      retryMessages.messages.find((message) => message.id === assistantMessage?.id)?.mode,
    ).toBe("chat");

    const switchPlan = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${actConversation.id}`,
      { method: "PATCH", body: { mode: "plan" } },
    );
    expect(switchPlan.status).toBe(200);
    const editResponse = await editMessage(
      fixture,
      fixture.owner,
      actConversation.id,
      userMessage?.id ?? "",
      "Plan it instead.",
    );
    expect(editResponse.status).toBe(200);
    await editResponse.text();
    const editTools = (mock.requests.at(-1)?.body?.tools ?? []).map((tool) => tool.function?.name);
    expect(editTools).toContain("memory_search");
    expect(editTools).not.toContain("memory_propose");
    expect(editTools).not.toContain("note_write");
    expect(editTools).not.toContain("rename_chat");
    const editMessagesResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${actConversation.id}/messages`,
    );
    expect(editMessagesResponse.status).toBe(200);
    const editMessages = conversationMessageListResponseSchema.parse(
      await editMessagesResponse.json(),
    );
    expect(
      editMessages.messages.filter((message) => message.role === "assistant").at(-1)?.mode,
    ).toBe("plan");

    const invalidNormalPrivate = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${actConversation.id}`,
      { method: "PATCH", body: { mode: "private" } },
    );
    expect(invalidNormalPrivate.status).toBe(400);
    const invalidCreatePrivate = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/conversations",
      { method: "POST", body: { title: "Private without incognito", mode: "private" } },
    );
    expect(invalidCreatePrivate.status).toBe(400);
    const invalidIncognitoMode = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/conversations",
      { method: "POST", body: { title: "Bad incognito", incognito: true, mode: "act" } },
    );
    expect(invalidIncognitoMode.status).toBe(400);

    const privateConversation = await requestAs(
      fixture.harness.app,
      fixture.owner,
      "/api/conversations",
      { method: "POST", body: { title: "Private boundary", incognito: true } },
    );
    expect(privateConversation.status).toBe(201);
    const privateRecord = conversationSchema.parse(await privateConversation.json());
    expect(privateRecord.mode).toBe("private");
    const privateSearch = await sendMessage(
      fixture,
      fixture.owner,
      privateRecord.id,
      "Use the web privately.",
      "mode-private-search-key-0001",
      true,
    );
    expect(privateSearch.status).toBe(200);
    await privateSearch.text();
    const privateTools = (mock.requests.at(-1)?.body?.tools ?? []).map(
      (tool) => tool.function?.name,
    );
    expect(privateTools.sort()).toEqual(["web_fetch", "web_search"]);
    const privateMessages = await listMessages(fixture, fixture.owner, privateRecord.id);
    expect(privateMessages.messages.find((message) => message.role === "assistant")?.mode).toBe(
      "private",
    );
    const invalidIncognitoPatch = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${privateRecord.id}`,
      { method: "PATCH", body: { mode: "plan" } },
    );
    expect(invalidIncognitoPatch.status).toBe(400);
    await search.mock.close();
  });

  it("resolves role models by mode and keeps support sessions tool-free", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["Role reply."]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);

    const roleUpdate = await requestAs(fixture.harness.app, fixture.owner, "/api/settings", {
      method: "PATCH",
      body: {
        roleModels: {
          planning: { provider, model: "deepseek-v4-pro", thinkingLevel: "low" },
          support: { provider, model: "deepseek-v4-pro", thinkingLevel: "high" },
        },
      },
    });
    expect(roleUpdate.status).toBe(200);

    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Role models",
    });
    const actResponse = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Hello there.",
      "role-chat-key-0001",
      false,
    );
    expect(actResponse.status).toBe(200);
    await actResponse.text();
    expect(mock.requests.at(-1)?.body?.model).toBe(model);

    const planUpdate = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}`,
      { method: "PATCH", body: { mode: "plan" } },
    );
    expect(planUpdate.status).toBe(200);
    const planResponse = await sendMessage(
      fixture,
      fixture.owner,
      conversation.id,
      "Plan the work.",
      "role-plan-key-0001",
      false,
    );
    expect(planResponse.status).toBe(200);
    await planResponse.text();
    expect(mock.requests.at(-1)?.body?.model).toBe("deepseek-v4-pro");

    const messagesResponse = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages`,
    );
    const listed = conversationMessageListResponseSchema.parse(await messagesResponse.json());
    const assistant = listed.messages.filter((message) => message.role === "assistant").at(-1);
    expect(assistant).toBeDefined();
    expect(assistant?.thinkingLevel).not.toBeNull();
    expect(assistant?.mode).toBe("plan");

    const proposal = await proposeMemory(
      fixture,
      fixture.owner,
      conversation.id,
      assistant?.id ?? "",
    );
    expect(proposal.status).toBe(200);
    expect(mock.requests.at(-1)?.body?.model).toBe("deepseek-v4-pro");
    expect(mock.requests.at(-1)?.body?.tools ?? []).toEqual([]);
  });

  it("applies per-turn memory controls and reuses saved scope", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["Scoped reply."]);
    });
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const memoryResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/memories", {
      method: "POST",
      body: { text: "The gate code memory is 1244." },
    });
    expect(memoryResponse.status).toBe(201);
    const noteResponse = await requestAs(fixture.harness.app, fixture.owner, "/api/notes", {
      method: "POST",
      body: { title: "Gate note", body: "The gate code note is 5678." },
    });
    expect(noteResponse.status).toBe(201);

    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Source controls",
    });
    const sendKey = "source-controls-send-0001";
    const send = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": sendKey },
        body: { content: "What is the gate code?", search: false, memory: false },
      },
    );
    expect(send.status).toBe(200);
    await send.text();
    expect(mock.requests).toHaveLength(1);
    const firstBody = JSON.stringify(mock.requests[0]?.body ?? {});
    expect(firstBody).not.toContain("1244");
    expect(firstBody).toContain("5678");
    const firstTools = (mock.requests[0]?.body?.tools ?? []).map((tool) => tool.function?.name);
    expect(firstTools).not.toContain("memory_search");
    expect(firstTools).not.toContain("memory_propose");
    expect(firstTools).toContain("note_search");
    expect(firstTools).toContain("note_write");

    const listed = conversationMessageListResponseSchema.parse(
      await (
        await requestAs(
          fixture.harness.app,
          fixture.owner,
          `/api/conversations/${conversation.id}/messages`,
        )
      ).json(),
    );
    expect(listed.messages[0]).toMatchObject({
      role: "user",
      controls: { search: false, fetch: true, memory: false },
    });
    const assistantId = listed.messages[1]?.id ?? "";

    const retryKey = "source-controls-retry-0001";
    const retried = await retryMessage(fixture, fixture.owner, conversation.id, assistantId, {
      idempotencyKey: retryKey,
    });
    expect(retried.status).toBe(200);
    await retried.text();
    expect(mock.requests).toHaveLength(2);
    const retryBody = JSON.stringify(mock.requests[1]?.body ?? {});
    expect(retryBody).not.toContain("1244");
    expect(retryBody).toContain("5678");
    const retryTools = (mock.requests[1]?.body?.tools ?? []).map((tool) => tool.function?.name);
    expect(retryTools).not.toContain("memory_search");
    expect(retryTools).toContain("note_search");

    const replay = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": sendKey },
        body: { content: "What is the gate code?", search: false, memory: false },
      },
    );
    expect(replay.status).toBe(200);
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    await replay.text();
    expect(mock.requests).toHaveLength(2);
    const conflict = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": sendKey },
        body: { content: "What is the gate code?", search: false, memory: true },
      },
    );
    expect(conflict.status).toBe(409);

    const memoryOn = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": "source-controls-memory-on-0001" },
        body: { content: "What is the gate code?", search: false, memory: true },
      },
    );
    expect(memoryOn.status).toBe(200);
    await memoryOn.text();
    const memoryOnBody = JSON.stringify(mock.requests[2]?.body ?? {});
    expect(memoryOnBody).toContain("1244");
    expect(memoryOnBody).toContain("5678");
    const memoryOnTools = (mock.requests[2]?.body?.tools ?? []).map((tool) => tool.function?.name);
    expect(memoryOnTools).toContain("memory_search");
    expect(memoryOnTools).toContain("note_search");
  });

  it("lets each turn disable web fetch without disabling web search", async () => {
    const search = await startSearchMock();
    const { fixture, mock } = await createFixture(
      (_request, response) => {
        streamText(response, ["Search reply."]);
      },
      { searchConfig: { provider: "searxng", baseUrl: search.mock.baseUrl } },
    );
    await storeCredential(fixture, fixture.owner, ownerSecret);
    const conversation = await createConversation(fixture, fixture.owner, {
      title: "Per-turn fetch",
    });
    const offSend = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": "no-fetch-send-0001" },
        body: { content: "Search without fetching.", search: true, fetch: false },
      },
    );
    expect(offSend.status).toBe(200);
    await offSend.text();
    const offTools = (mock.requests.at(-1)?.body?.tools ?? []).map((tool) => tool.function?.name);
    expect(offTools).toContain("web_search");
    expect(offTools).not.toContain("web_fetch");

    const onSend = await requestAs(
      fixture.harness.app,
      fixture.owner,
      `/api/conversations/${conversation.id}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": "fetch-enabled-send-0001" },
        body: { content: "Search and fetch.", search: true, fetch: true },
      },
    );
    expect(onSend.status).toBe(200);
    await onSend.text();
    const onTools = (mock.requests.at(-1)?.body?.tools ?? []).map((tool) => tool.function?.name);
    expect(onTools).toContain("web_search");
    expect(onTools).toContain("web_fetch");

    const listed = conversationMessageListResponseSchema.parse(
      await (
        await requestAs(
          fixture.harness.app,
          fixture.owner,
          `/api/conversations/${conversation.id}/messages`,
        )
      ).json(),
    );
    expect(listed.messages[0]).toMatchObject({
      role: "user",
      controls: { search: true, fetch: false, memory: true },
    });
    expect(listed.messages[2]).toMatchObject({
      role: "user",
      controls: { search: true, fetch: true, memory: true },
    });
    await search.mock.close();
  });
});
