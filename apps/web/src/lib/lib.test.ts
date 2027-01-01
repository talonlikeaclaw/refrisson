import { type Conversation, idempotencyKeySchema } from "@refrisson/shared";
import { describe, expect, it, vi } from "vitest";
import { safeReturnTo, signInPath } from "./authNavigation";
import {
  contextUsagePercent,
  formatDateTime,
  formatMemoryDate,
  formatMessageTimestamp,
  formatModelLabel,
  formatModelOptionMeta,
  formatPercent,
  formatTokenCount,
  memoryProposalText,
  modelSelectionKey,
  sortConversations,
  toUiMessage,
} from "./chat";
import {
  distanceFromBottom,
  isNearThreadBottom,
  nextEndMarkerFollowState,
  nextThreadFollowState,
  scrollTopForBottom,
  scrollTopForEndMarker,
} from "./chatScroll";
import { createIdempotencyKey } from "./conversationApi";
import {
  citationIndexFromHref,
  expandCitationNodes,
  type MarkdownNode,
  safeMarkdownUrl,
} from "./markdown";
import {
  clearChatDraft,
  clearLegacyChatStorage,
  readChatDraft,
  readLastConversationId,
  saveLastConversation,
  transferChatDraft,
  writeChatDraft,
} from "./preferences";
import { shouldShowInstallHint } from "./pwa";
import { parseSseChunk } from "./sse";

describe("parseSseChunk", () => {
  it("parses complete frames and keeps the rest", () => {
    const input =
      'event: message.delta\ndata: {"type":"message.delta","delta":"Hi"}\n\nevent: done\ndata: {"type":"do';
    const result = parseSseChunk(input);
    expect(result.frames).toHaveLength(1);
    expect(result.frames[0]?.event).toBe("message.delta");
    expect(result.frames[0]?.data).toBe('{"type":"message.delta","delta":"Hi"}');
    expect(result.rest).toContain('"type":"do');
  });

  it("joins multiple data lines", () => {
    const result = parseSseChunk("event: note\ndata: one\ndata: two\n\n");
    expect(result.frames[0]).toEqual({ event: "note", data: "one\ntwo" });
    expect(result.rest).toBe("");
  });
});

describe("chat scroll helpers", () => {
  it("measures distance and pins to the latest bottom", () => {
    expect(distanceFromBottom({ scrollTop: 200, scrollHeight: 900, clientHeight: 400 })).toBe(300);
    expect(distanceFromBottom({ scrollTop: 500, scrollHeight: 900, clientHeight: 400 })).toBe(0);
    expect(scrollTopForBottom({ scrollTop: 200, scrollHeight: 900, clientHeight: 400 })).toBe(500);
    expect(scrollTopForBottom({ scrollTop: 0, scrollHeight: 250, clientHeight: 400 })).toBe(0);
  });

  it("keeps follow within threshold and ignores layout-driven scroll growth", () => {
    expect(isNearThreadBottom({ scrollTop: 450, scrollHeight: 900, clientHeight: 400 })).toBe(true);
    expect(isNearThreadBottom({ scrollTop: 300, scrollHeight: 900, clientHeight: 400 })).toBe(
      false,
    );
    expect(
      nextThreadFollowState({
        following: true,
        previousScrollTop: 500,
        scrollTop: 500,
        nearBottom: false,
      }),
    ).toBe(true);
    expect(
      nextThreadFollowState({
        following: true,
        previousScrollTop: 500,
        scrollTop: 420,
        nearBottom: false,
      }),
    ).toBe(false);
    expect(
      nextThreadFollowState({
        following: true,
        previousScrollTop: 500,
        scrollTop: 420,
        nearBottom: true,
      }),
    ).toBe(true);
    expect(
      nextThreadFollowState({
        following: false,
        previousScrollTop: 200,
        scrollTop: 480,
        nearBottom: true,
      }),
    ).toBe(true);
    expect(
      nextThreadFollowState({
        following: false,
        previousScrollTop: 200,
        scrollTop: 100,
        nearBottom: false,
      }),
    ).toBe(false);
  });

  it("pins the end marker above the viewport bottom and clamps to thread bounds", () => {
    expect(
      scrollTopForEndMarker({
        scrollTop: 100,
        markerOffset: 60,
        scrollHeight: 900,
        clientHeight: 400,
      }),
    ).toBe(168);
    expect(
      scrollTopForEndMarker({
        scrollTop: 480,
        markerOffset: 80,
        scrollHeight: 900,
        clientHeight: 400,
      }),
    ).toBe(500);
    expect(
      scrollTopForEndMarker({
        scrollTop: 10,
        markerOffset: -40,
        scrollHeight: 900,
        clientHeight: 400,
      }),
    ).toBe(0);
  });

  it("disengages on upward scroll and past the marker, rejoins within threshold", () => {
    expect(
      nextEndMarkerFollowState({
        following: true,
        previousScrollTop: 300,
        scrollTop: 240,
        markerOffset: -8,
      }),
    ).toBe(false);
    expect(
      nextEndMarkerFollowState({
        following: true,
        previousScrollTop: 300,
        scrollTop: 360,
        markerOffset: -300,
      }),
    ).toBe(false);
    expect(
      nextEndMarkerFollowState({
        following: false,
        previousScrollTop: 200,
        scrollTop: 300,
        markerOffset: 100,
      }),
    ).toBe(true);
    expect(
      nextEndMarkerFollowState({
        following: true,
        previousScrollTop: 300,
        scrollTop: 340,
        markerOffset: -8,
      }),
    ).toBe(false);
    expect(
      nextEndMarkerFollowState({
        following: true,
        previousScrollTop: 300,
        scrollTop: 340,
        markerOffset: 40,
      }),
    ).toBe(true);
    expect(
      nextEndMarkerFollowState({
        following: true,
        previousScrollTop: 300,
        scrollTop: 120,
        markerOffset: 200,
        layoutShift: true,
      }),
    ).toBe(true);
    expect(
      nextEndMarkerFollowState({
        following: false,
        previousScrollTop: 200,
        scrollTop: 300,
        markerOffset: 400,
      }),
    ).toBe(false);
  });
});

describe("shouldShowInstallHint", () => {
  it("shows on an iOS browser tab", () => {
    expect(
      shouldShowInstallHint({ userAgent: "Mozilla iPhone", standalone: false, dismissed: false }),
    ).toBe(true);
  });

  it("hides in standalone mode and after dismissal", () => {
    expect(
      shouldShowInstallHint({ userAgent: "Mozilla iPhone", standalone: true, dismissed: false }),
    ).toBe(false);
    expect(
      shouldShowInstallHint({ userAgent: "Mozilla iPhone", standalone: false, dismissed: true }),
    ).toBe(false);
  });

  it("shows on an iPadOS browser tab with touch support", () => {
    expect(
      shouldShowInstallHint({
        userAgent: "Mozilla Macintosh",
        standalone: false,
        dismissed: false,
        maxTouchPoints: 5,
      }),
    ).toBe(true);
    expect(
      shouldShowInstallHint({
        userAgent: "Mozilla Macintosh",
        standalone: false,
        dismissed: false,
        maxTouchPoints: 0,
      }),
    ).toBe(false);
  });

  it("hides on desktop without an install prompt", () => {
    expect(
      shouldShowInstallHint({
        userAgent: "Mozilla Macintosh",
        standalone: false,
        dismissed: false,
      }),
    ).toBe(false);
  });

  it("shows on desktop when the browser offers an install prompt", () => {
    expect(
      shouldShowInstallHint({
        userAgent: "Mozilla Macintosh",
        standalone: false,
        dismissed: false,
        installPromptAvailable: true,
      }),
    ).toBe(true);
  });

  it("hides after installation and in standalone mode", () => {
    expect(
      shouldShowInstallHint({
        userAgent: "Mozilla Macintosh",
        standalone: false,
        dismissed: false,
        installPromptAvailable: true,
        installed: true,
      }),
    ).toBe(false);
    expect(
      shouldShowInstallHint({
        userAgent: "Mozilla Macintosh",
        standalone: true,
        dismissed: false,
        installPromptAvailable: true,
      }),
    ).toBe(false);
  });
});

describe("chat helpers", () => {
  it("formats model labels and converts messages", () => {
    expect(formatModelLabel(null)).toBe("Auto");
    expect(formatModelLabel("opencode-go/deepseek-v4.1-flash")).toBe("deepseek-v4.1-flash");
    expect(modelSelectionKey({ provider: "opencode-go", model: "deepseek-v4.1-flash" })).toBe(
      "opencode-go/deepseek-v4.1-flash",
    );
    expect(formatTokenCount(1_000_000)).toBe("1M");
    expect(formatTokenCount(200_000)).toBe("200K");
    expect(
      formatModelOptionMeta({
        contextWindow: 1_000_000,
        maxOutputTokens: 384_000,
        cost: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
      }),
    ).toBe("1M context · $0.15 in / $0.6 out /1M");
    expect(formatModelOptionMeta({ contextWindow: null, maxOutputTokens: null, cost: null })).toBe(
      "Context and pricing unavailable",
    );
    expect(contextUsagePercent(125_000, 1_000_000)).toBe(12.5);
    expect(contextUsagePercent(null, 1_000_000)).toBeNull();
    expect(formatPercent(12.5)).toBe("13%");
    const message = toUiMessage({
      id: "message-1",
      conversationId: "conversation-1",
      role: "assistant",
      content: "Hello",
      status: "complete",
      model: "opencode-go/deepseek-v4.1-flash",
      sequence: 2,
      citations: [
        {
          id: "web-1",
          index: 1,
          kind: "web",
          title: "Example",
          url: "https://example.com/",
        },
      ],
      feedback: null,
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    });
    expect(message.content).toBe("Hello");
    expect(message.citations).toHaveLength(1);
    expect(message.citations[0]?.kind).toBe("web");
    expect(message.feedback).toBeNull();
    expect(message.updatedAt).toBe("2026-12-16T10:00:00.000Z");
  });

  it("formats message timestamps in the selected time zone", () => {
    const value = "2026-12-16T10:00:00.000Z";
    const utc = formatMessageTimestamp(value, "UTC");
    const tokyo = formatMessageTimestamp(value, "Asia/Tokyo");
    expect(utc).toContain("UTC");
    expect(tokyo).not.toBe(utc);
    expect(formatMessageTimestamp("not-a-date", "UTC")).toBe("not-a-date");
    expect(formatDateTime(value)).not.toBe("");
  });

  it("sorts pinned conversations first and then by update time", () => {
    const base: Conversation = {
      id: "conversation-a",
      title: "A",
      incognito: false,
      autoApproveProposals: false,
      pinnedAt: null,
      archivedAt: null,
      provider: null,
      model: null,
      thinkingLevel: null,
      contextTokens: null,
      contextWindow: null,
      compacted: false,
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    };
    const conversations: Conversation[] = [
      base,
      {
        ...base,
        id: "conversation-b",
        updatedAt: "2026-12-16T11:00:00.000Z",
      },
      {
        ...base,
        id: "conversation-c",
        pinnedAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:30:00.000Z",
      },
    ];
    expect(sortConversations(conversations).map((conversation) => conversation.id)).toEqual([
      "conversation-c",
      "conversation-b",
      "conversation-a",
    ]);
  });

  it("creates a valid idempotency key", () => {
    const key = createIdempotencyKey();
    expect(idempotencyKeySchema.parse(key)).toBe(key);
  });

  it("prepares a concise memory proposal and formats review dates", () => {
    expect(memoryProposalText("  The fence\n\npaint is  sage green.  ")).toBe(
      "The fence paint is sage green.",
    );
    expect(
      memoryProposalText(
        "Noted — the garden fence paint is sage green. Want me to save that to a memory/file, or is there something else you'd like done with it?",
      ),
    ).toBe("The garden fence paint is sage green.");
    expect(
      memoryProposalText(
        "Noted — garden fence paint: sage green. I don't have a memory tool in this session, so I can't store it permanently; if you'd like it kept, tell me and I'll flag it for saving when a memory tool is available.",
      ),
    ).toBe("Garden fence paint: sage green.");
    expect(
      memoryProposalText(
        "The fence paint is sage green, but I don't have a memory tool in this session.",
      ),
    ).toBe("The fence paint is sage green.");
    expect(
      memoryProposalText("I don't have a memory tool in this session, so I can't store it."),
    ).toBe("");
    expect(memoryProposalText("You can store it permanently in the freezer.")).toBe(
      "You can store it permanently in the freezer.",
    );
    expect(
      memoryProposalText(
        "```ts\nconst x = 1;\n```\nThe spare key is under the blue pot. Let me know if you need anything else.",
      ),
    ).toBe("The spare key is under the blue pot.");
    expect(memoryProposalText("The fence is green. Bins go out on Tuesday. Extra sentence.")).toBe(
      "The fence is green. Bins go out on Tuesday.",
    );
    expect(memoryProposalText("x".repeat(2100))).toHaveLength(500);
    expect(formatMemoryDate("2026-12-17T12:00:00.000Z")).toMatch(/2026/);
    expect(formatMemoryDate("not-a-date")).toBe("not-a-date");
  });

  it("handles markdown citations and safe links", () => {
    expect(citationIndexFromHref("#citation-2")).toBe(2);
    expect(citationIndexFromHref("https://example.com")).toBeNull();
    expect(safeMarkdownUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(safeMarkdownUrl("javascript:alert(1)")).toBe("");
    expect(safeMarkdownUrl("/relative")).toBe("");
    const tree: MarkdownNode = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [{ type: "text", value: "Answer [1] and [2]." }],
        },
      ],
    };
    expandCitationNodes(tree);
    const paragraph = tree.children?.[0];
    const links = paragraph?.children?.filter((child) => child.type === "link") ?? [];
    expect(links.map((link) => link.url)).toEqual(["#citation-1", "#citation-2"]);
  });
});

describe("account-scoped chat storage", () => {
  function installFakeStorage() {
    const store = new Map<string, string>();
    const localStorage = {
      get length() {
        return store.size;
      },
      key: (index: number) => [...store.keys()][index] ?? null,
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    };
    vi.stubGlobal("window", {
      localStorage,
      location: { origin: "http://localhost:4179" },
    });
    return store;
  }

  it("isolates drafts by account and clears only the matching revision", () => {
    installFakeStorage();
    writeChatDraft("alice", null, "alice draft");
    const stored = readChatDraft("alice", null);
    expect(stored?.text).toBe("alice draft");
    expect(readChatDraft("bob", null)).toBeNull();
    clearChatDraft("alice", null, "stale-revision");
    expect(readChatDraft("alice", null)?.text).toBe("alice draft");
    clearChatDraft("alice", null, stored?.revision);
    expect(readChatDraft("alice", null)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("transfers an unaccepted new draft only into an empty conversation slot", () => {
    installFakeStorage();
    writeChatDraft("alice", null, "first message");
    const revision = readChatDraft("alice", null)?.revision ?? "";
    expect(transferChatDraft("alice", null, "conv-1", revision)).toBe(true);
    expect(readChatDraft("alice", null)).toBeNull();
    expect(readChatDraft("alice", "conv-1")).toEqual({ text: "first message", revision });
    writeChatDraft("alice", "conv-2", "occupied");
    writeChatDraft("alice", null, "second");
    const secondRevision = readChatDraft("alice", null)?.revision ?? "";
    expect(transferChatDraft("alice", null, "conv-2", secondRevision)).toBe(false);
    expect(readChatDraft("alice", null)?.text).toBe("second");
    vi.unstubAllGlobals();
  });

  it("scopes the resume pointer and removes only legacy unscoped keys", () => {
    const store = installFakeStorage();
    saveLastConversation("alice", "conv-1", 1000);
    expect(readLastConversationId("alice", 2000)).toBe("conv-1");
    expect(readLastConversationId("bob", 2000)).toBeNull();
    store.set("refrisson.draft.new", "legacy");
    store.set("refrisson.draft.conv-9", "legacy");
    store.set("refrisson.chatSearch.conv-9", "1");
    store.set("refrisson.lastConversation", "{}");
    store.set("unrelated.key", "keep");
    clearLegacyChatStorage();
    expect(store.get("refrisson.draft.new")).toBeUndefined();
    expect(store.get("refrisson.draft.conv-9")).toBeUndefined();
    expect(store.get("refrisson.chatSearch.conv-9")).toBeUndefined();
    expect(store.get("refrisson.lastConversation")).toBeUndefined();
    expect(store.get("unrelated.key")).toBe("keep");
    expect(readLastConversationId("alice", 2000)).toBe("conv-1");
    vi.unstubAllGlobals();
  });

  it("validates return destinations", () => {
    installFakeStorage();
    expect(safeReturnTo("/notes?pane=note&id=1#title")).toBe("/notes?pane=note&id=1#title");
    expect(safeReturnTo("https://evil.example/notes")).toBe("/");
    expect(safeReturnTo("//evil.example/notes")).toBe("/");
    expect(safeReturnTo("/sign-in?returnTo=/notes")).toBe("/");
    expect(safeReturnTo("/api/notes")).toBe("/");
    expect(safeReturnTo("/unknown")).toBe("/");
    expect(signInPath("/memory?q=x")).toBe("/sign-in?returnTo=%2Fmemory%3Fq%3Dx");
    vi.unstubAllGlobals();
  });
});
