import { describe, expect, it } from "vitest";
import { diffLines, diffWords } from "./textDiff";

describe("textDiff bounds", () => {
  it("handles identical and empty inputs", () => {
    expect(diffWords("", "")).toEqual([{ type: "same", value: "" }]);
    expect(diffLines("", "")).toEqual([]);
    expect(diffWords("same text", "same text")).toEqual([{ type: "same", value: "same text" }]);
    expect(diffLines("same\ntext", "same\ntext")).toEqual([]);
  });

  it("keeps small line and word edits with context", () => {
    expect(diffWords("hello world", "hello there")).toEqual([
      { type: "same", value: "hello " },
      { type: "remove", value: "world" },
      { type: "add", value: "there" },
    ]);
    const lines = diffLines("a\nb\nc\nd\ne\nf\ng", "a\nb\nx\nd\ne\nf\ng");
    expect(lines).not.toBeNull();
    expect(lines?.map((l) => l.value)).toContain("x");
    expect(lines?.some((l) => l.type === "gap")).toBe(false);
  });

  it("trims common ends and emits gaps for distant line changes", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line${i}`).join("\n");
    const afterLines = Array.from({ length: 20 }, (_, i) => `line${i}`);
    afterLines[0] = "changed0";
    afterLines[19] = "changed19";
    const result = diffLines(before, afterLines.join("\n"));
    expect(result).not.toBeNull();
    expect(result?.some((l) => l.type === "gap")).toBe(true);
    expect(result?.map((l) => l.value)).toContain("changed0");
    expect(result?.map((l) => l.value)).toContain("changed19");
  });

  it("allows 499x499 differing lines but rejects 500x499", () => {
    const b499 = Array.from({ length: 499 }, (_, i) => `b${i}`).join("\n");
    const a499 = Array.from({ length: 499 }, (_, i) => `a${i}`).join("\n");
    // total lines 998 <=2000, cells (499+1)*(499+1)=250000 exactly
    expect(diffLines(b499, a499)).not.toBeNull();
    const a500 = Array.from({ length: 500 }, (_, i) => `a${i}`).join("\n");
    expect(diffLines(b499, a500)).toBeNull();
  });

  it("returns null for 5000 differing lines and oversized word input", () => {
    const b = Array.from({ length: 2500 }, (_, i) => `b${i}`).join("\n");
    const a = Array.from({ length: 2500 }, (_, i) => `a${i}`).join("\n");
    expect(diffLines(b, a)).toBeNull();
    expect(diffWords("x ".repeat(3000), "y ".repeat(3000))).toBeNull();
    expect(diffWords("x".repeat(45_000), "y".repeat(45_000))).toBeNull();
  });

  it("handles empty changed side without matrix", () => {
    expect(diffLines("", "new line")).toEqual([
      { type: "remove", value: "" },
      { type: "add", value: "new line" },
    ]);
    expect(diffWords("", "hello")).toEqual([{ type: "add", value: "hello" }]);
  });
});
