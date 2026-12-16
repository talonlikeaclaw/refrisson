import { describe, expect, it } from "vitest";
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
