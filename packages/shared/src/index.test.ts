import { describe, expect, it } from "vitest";
import {
  apiErrorResponseSchema,
  authRecoveryCodesResponseSchema,
  authRecoveryVerifyResponseSchema,
  buildDemoChatEvents,
  chatStreamEventSchema,
  conversationListQuerySchema,
  conversationSchema,
  conversationUpdateInputSchema,
  demoChatRequestSchema,
  demoConversation,
  demoConversationSchema,
  idempotencyKeySchema,
  memoryCreateInputSchema,
  memoryEntrySchema,
  memoryListResponseSchema,
  messageEditInputSchema,
  messageSendInputSchema,
  messageStatusSchema,
  providerCredentialInputSchema,
  providerCredentialMetadataSchema,
  webSearchResultSchema,
} from "./index.js";

describe("shared contracts", () => {
  it("parses the demo conversation fixture", () => {
    expect(() => demoConversationSchema.parse(demoConversation)).not.toThrow();
  });

  it("defaults search to true", () => {
    const request = demoChatRequestSchema.parse({ message: "Will it rain?" });
    expect(request.search).toBe(true);
  });

  it("builds a valid event stream with web and memory sources", () => {
    const events = buildDemoChatEvents({ message: "Will it rain?", search: true });
    for (const event of events) {
      expect(() => chatStreamEventSchema.parse(event)).not.toThrow();
    }
    expect(events.some((event) => event.type === "citation" && event.citation.kind === "web")).toBe(
      true,
    );
    expect(
      events.some((event) => event.type === "citation" && event.citation.kind === "memory"),
    ).toBe(true);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("omits the web source when search is off", () => {
    const events = buildDemoChatEvents({ message: "Paint?", search: false });
    const citations = events.filter((event) => event.type === "citation");
    expect(citations).toHaveLength(1);
    expect(citations[0]?.type === "citation" && citations[0].citation.kind).toBe("memory");
  });

  it("validates conversation, message, and idempotency contracts", () => {
    const conversation = conversationSchema.parse({
      id: "conversation-1",
      title: "Kitchen",
      incognito: false,
      pinnedAt: null,
      archivedAt: null,
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    });
    expect(conversation.title).toBe("Kitchen");
    expect(() => conversationUpdateInputSchema.parse({})).toThrow();
    expect(conversationUpdateInputSchema.parse({ pinned: true })).toEqual({ pinned: true });
    expect(conversationListQuerySchema.parse({ archived: "true" }).archived).toBe(true);
    expect(conversationListQuerySchema.parse({}).archived).toBe(false);
    expect(messageSendInputSchema.parse({ content: "  Hello  " }).content).toBe("Hello");
    expect(messageEditInputSchema.parse({ content: "  Revised  " }).content).toBe("Revised");
    expect(() => messageEditInputSchema.parse({ content: "   " })).toThrow();
    expect(() => idempotencyKeySchema.parse("short")).toThrow();
    expect(idempotencyKeySchema.parse("send-key-0001")).toBe("send-key-0001");
    expect(messageStatusSchema.options).toContain("streaming");
  });

  it("validates web search results", () => {
    const result = webSearchResultSchema.parse({
      title: "  Example   page  ",
      url: "https://example.com/page",
      snippet: "  Short snippet  ",
    });
    expect(result).toEqual({
      title: "Example page",
      url: "https://example.com/page",
      snippet: "Short snippet",
    });
    expect(webSearchResultSchema.parse({ title: "No snippet", url: "http://example.org" })).toEqual(
      {
        title: "No snippet",
        url: "http://example.org",
        snippet: "",
      },
    );
    expect(() =>
      webSearchResultSchema.parse({ title: "  ", url: "https://example.com" }),
    ).toThrow();
    expect(() => webSearchResultSchema.parse({ title: "Bad", url: "not a url" })).toThrow();
    expect(() =>
      webSearchResultSchema.parse({ title: "Bad", url: "ftp://example.com/file" }),
    ).toThrow();
  });

  it("validates tool stream events", () => {
    const start = chatStreamEventSchema.parse({
      type: "tool.start",
      toolCallId: "call-1",
      toolName: "memory_search",
      args: { query: "paint" },
    });
    expect(start.type).toBe("tool.start");
    const result = chatStreamEventSchema.parse({
      type: "tool.result",
      toolCallId: "call-1",
      toolName: "memory_search",
      isError: false,
      output: "found paint",
    });
    expect(result.type).toBe("tool.result");
  });

  it("validates provider credential contracts and rejects short keys", () => {
    const input = providerCredentialInputSchema.parse({
      provider: "opencode-go",
      apiKey: "  test-provider-secret-key  ",
    });
    expect(input.apiKey).toBe("test-provider-secret-key");
    expect(() =>
      providerCredentialInputSchema.parse({ provider: "opencode-go", apiKey: "abc" }),
    ).toThrow();

    const metadata = providerCredentialMetadataSchema.parse({
      id: "2d8b4c68-2a7b-4a3a-8d1e-0f9a5b6c7d8e",
      provider: "opencode-go",
      lastFour: "key1",
      algorithm: "aes-256-gcm",
      keyVersion: 1,
      createdAt: "2026-12-16T12:00:00.000Z",
      lastUsedAt: null,
    });
    expect(metadata.provider).toBe("opencode-go");
  });

  it("validates auth recovery responses and API errors", () => {
    expect(
      authRecoveryCodesResponseSchema.parse({
        codes: ["ABCD-EFGH", "IJKL-MNOP"],
        remainingCodes: 2,
      }).codes,
    ).toHaveLength(2);
    expect(() => authRecoveryCodesResponseSchema.parse({ codes: [], remainingCodes: 0 })).toThrow();
    expect(
      authRecoveryVerifyResponseSchema.parse({ status: true, remainingCodes: 9 }).remainingCodes,
    ).toBe(9);
    expect(apiErrorResponseSchema.parse({ error: "Forbidden", code: "FORBIDDEN" })).toEqual({
      error: "Forbidden",
      code: "FORBIDDEN",
    });
  });

  it("validates memory create and list contracts", () => {
    expect(() => memoryCreateInputSchema.parse({ text: "  " })).toThrow();
    expect(memoryCreateInputSchema.parse({ text: "  Fence\tpaint  " }).text).toBe("Fence paint");
    const entry = memoryEntrySchema.parse({
      id: "memory-1",
      scope: "private",
      text: "Fence paint is sage green.",
      sourceConversationId: "conversation-1",
      sourceMessageId: "message-1",
      status: "active",
      confidence: 1,
      reviewBy: "2027-06-15T00:00:00.000Z",
      privacy: "private",
      epistemic: null,
      filePath: "MEMORY.md",
      createdAt: "2026-12-17T00:00:00.000Z",
      updatedAt: "2026-12-17T00:00:00.000Z",
    });
    expect(memoryListResponseSchema.parse({ memories: [entry] }).memories[0]?.text).toBe(
      "Fence paint is sage green.",
    );
    expect(() => memoryEntrySchema.parse({ ...entry, status: "unknown" })).toThrow();
  });
});
