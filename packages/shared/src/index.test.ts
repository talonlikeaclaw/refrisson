import { describe, expect, it } from "vitest";
import {
  buildDemoChatEvents,
  chatStreamEventSchema,
  demoChatRequestSchema,
  demoConversation,
  demoConversationSchema,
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
});
