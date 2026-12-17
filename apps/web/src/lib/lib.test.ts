import { type Conversation, idempotencyKeySchema } from "@refrisson/shared";
import { describe, expect, it } from "vitest";
import {
  formatMemoryDate,
  formatModelLabel,
  memoryProposalText,
  sortConversations,
  toUiMessage,
} from "./chat";
import { createIdempotencyKey } from "./conversationApi";
import {
  citationIndexFromHref,
  expandCitationNodes,
  type MarkdownNode,
  safeMarkdownUrl,
} from "./markdown";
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

  it("hides on desktop", () => {
    expect(
      shouldShowInstallHint({
        userAgent: "Mozilla Macintosh",
        standalone: false,
        dismissed: false,
      }),
    ).toBe(false);
  });
});

describe("chat helpers", () => {
  it("formats model labels and converts messages", () => {
    expect(formatModelLabel(null)).toBe("Auto");
    expect(formatModelLabel("opencode-go/deepseek-v4.1-flash")).toBe("deepseek-v4.1-flash");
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
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    });
    expect(message.content).toBe("Hello");
    expect(message.citations).toHaveLength(1);
    expect(message.citations[0]?.kind).toBe("web");
  });

  it("sorts pinned conversations first and then by update time", () => {
    const base: Conversation = {
      id: "conversation-a",
      title: "A",
      incognito: false,
      pinnedAt: null,
      archivedAt: null,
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

  it("prepares memory proposal text and formats review dates", () => {
    expect(memoryProposalText("  The fence\n\npaint is  sage green.  ")).toBe(
      "The fence paint is sage green.",
    );
    expect(memoryProposalText("x".repeat(2100))).toHaveLength(2000);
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
