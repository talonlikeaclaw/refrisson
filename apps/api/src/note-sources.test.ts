import type { Citation } from "@refrisson/shared";
import { describe, expect, it } from "vitest";
import { renderNoteSources } from "./note-sources.js";

function citation(overrides: Partial<Citation> & { index: number }): Citation {
  return {
    id: `web-${overrides.index}`,
    kind: "web",
    title: `Title ${overrides.index}`,
    url: `https://public.test/source-${overrides.index}`,
    ...overrides,
  };
}

const guideDestination = "https://public.test/guide?q=a&amp;b=c";

describe("renderNoteSources", () => {
  it("links known markers, lists used sources once in ascending order, and leaves URL-less markers plain", () => {
    const citations = [
      citation({ index: 1, title: "Guide", url: "https://public.test/guide?q=a&b=c" }),
      citation({ index: 2, title: "Unused", url: "https://public.test/unused" }),
      citation({ index: 3, kind: "note", title: "Local note", url: undefined }),
      citation({ index: 4, title: "Four", url: "https://public.test/guide?q=a&b=c" }),
    ];
    expect(renderNoteSources("See [1], [3] and [4].", citations)).toBe(
      `See [\\[1\\]](<${guideDestination}>), [3] and [\\[4\\]](<${guideDestination}>).\n\n## Sources\n\n- **[1]** [Guide](<${guideDestination}>)\n- **[3]** Local note (no link available)\n- **[4]** [Four](<${guideDestination}>)\n`,
    );
  });

  it("renders the documented source 4 destination example exactly", () => {
    const citations = [
      citation({ index: 4, title: "Guide", url: "https://public.test/guide?q=a&b=c" }),
    ];
    expect(renderNoteSources("Claim [4].", citations)).toContain(
      `[\\[4\\]](<https://public.test/guide?q=a&amp;b=c>)`,
    );
  });

  it("skips escaped, code, link, image, reference, and autolink markers", () => {
    const citations = [citation({ index: 1, title: "One" })];
    const body = [
      "Real [1]. Escaped \\[1\\]. Inline `[1]`.",
      "",
      "Link [[1]](https://example.test/x) and ref [1][r] and image ![alt [1]](https://example.test/i.png).",
      "",
      "[r]: https://example.test/r",
      "",
      "```",
      "[1]",
      "```",
      "",
      "    [1]",
      "",
      "<https://example.test/auto>",
    ].join("\n");
    const result = renderNoteSources(body, citations);
    expect(result).toContain("Real [\\[1\\]](<https://public.test/source-1>).");
    expect(result).toContain("Escaped \\[1\\].");
    expect(result).toContain("Inline `[1]`.");
    expect(result).toContain("Link [[1]](https://example.test/x)");
    expect(result).toContain("ref [1][r]");
    expect(result).toContain("![alt [1]](https://example.test/i.png)");
    expect(result).toContain("```\n[1]\n```");
    expect(result).toContain("\n\n    [1]\n");
    expect(result.match(/\[\\\[1\\\]\]\(</g)).toHaveLength(1);
    expect(result).toContain("- **[1]** [One](<https://public.test/source-1>)");
  });

  it("rewrites markers in GFM table cells but not code spans there", () => {
    const citations = [citation({ index: 1, title: "One" })];
    const body = "| A | B |\n| --- | --- |\n| [1] | `[1]` |";
    expect(renderNoteSources(body, citations)).toBe(
      `| A | B |\n| --- | --- |\n| [\\[1\\]](<https://public.test/source-1>) | \`[1]\` |\n\n## Sources\n\n- **[1]** [One](<https://public.test/source-1>)\n`,
    );
  });

  it("handles duplicate markers with one Sources row", () => {
    const citations = [citation({ index: 1 })];
    const result = renderNoteSources("[1] again [1]", citations);
    expect(result.match(/\\\[1\\\]/g)).toHaveLength(2);
    expect(result.match(/- \*\*\[1\]\*\*/g)).toHaveLength(1);
  });

  it("puts sources before a body ending in an unbalanced fence", () => {
    const citations = [citation({ index: 1 })];
    const body = "Intro [1]\n\n```\nunterminated";
    expect(renderNoteSources(body, citations)).toBe(
      "## Sources\n\n- **[1]** [Title 1](<https://public.test/source-1>)\n\nIntro [\\[1\\]](<https://public.test/source-1>)\n\n```\nunterminated",
    );
  });

  it("uses Chat sources when a Sources heading already exists", () => {
    const citations = [citation({ index: 1 })];
    const result = renderNoteSources("## Sources\n\nOld.\n\nText [1].", citations);
    expect(result).toContain("Text [\\[1\\]](<https://public.test/source-1>).");
    expect(result).toContain("\n## Chat sources\n");
    expect(result).not.toContain("\n## Sources\n\n- **");
  });

  it("retains original-reply citations when the final body has no markers", () => {
    const citations = [citation({ index: 2 }), citation({ index: 4 })];
    expect(renderNoteSources("No markers.", citations, "Reply [4] then [2].")).toBe(
      "No markers.\n\n## Sources\n\n- **[2]** [Title 2](<https://public.test/source-2>)\n- **[4]** [Title 4](<https://public.test/source-4>)\n",
    );
  });

  it("escapes title punctuation and ampersands in destinations", () => {
    const citations = [
      citation({
        index: 1,
        title: "Fish & Chips *Guide* [Draft] <2026>",
        url: "https://public.test/g?q=a|b<c>&d=e",
      }),
    ];
    const result = renderNoteSources("See [1].", citations);
    expect(result).toContain(
      "- **[1]** [Fish &amp; Chips \\*Guide\\* \\[Draft\\] &lt;2026&gt;](<https://public.test/g?q=a%7Cb%3Cc%3E&amp;d=e>)",
    );
  });

  it("leaves invalid-scheme and credential URLs unlinked with plain source rows", () => {
    const citations = [
      citation({ index: 1, title: "Script", url: "javascript:alert(1)" }),
      citation({ index: 2, title: "Creds", url: "https://user:pass@public.test/x" }),
    ];
    expect(renderNoteSources("See [1] and [2].", citations)).toBe(
      "See [1] and [2].\n\n## Sources\n\n- **[1]** Script (no link available)\n- **[2]** Creds (no link available)\n",
    );
  });

  it("returns the body byte-for-byte with no citations, unknown markers, or non-positive markers", () => {
    const body = "See [9], [0] and [01].";
    expect(renderNoteSources(body, [])).toBe(body);
    expect(renderNoteSources(body, [citation({ index: 1 })])).toBe(body);
    expect(renderNoteSources("Entity &#91;1&#93; only.", [citation({ index: 1 })])).toBe(
      "Entity &#91;1&#93; only.",
    );
    expect(renderNoteSources("Escaped \\[1\\] only.", [citation({ index: 1 })])).toBe(
      "Escaped \\[1\\] only.",
    );
  });

  it("collapses title whitespace", () => {
    const citations = [citation({ index: 1, title: "  Spaced\n\t title  " })];
    expect(renderNoteSources("[1]", citations)).toContain(
      "- **[1]** [Spaced title](<https://public.test/source-1>)",
    );
  });
  it("replaces a trailing model-written source list with the canonical section", () => {
    const citations = [
      citation({ index: 1, title: "One" }),
      citation({ index: 3, title: "Three" }),
    ];
    const body = [
      "Claim [1] and [3].",
      "",
      "Sources:",
      "[1] https://public.test/source-1",
      "[3] https://public.test/source-3",
    ].join("\n");
    expect(renderNoteSources(body, citations)).toBe(
      "Claim [\\[1\\]](<https://public.test/source-1>) and [\\[3\\]](<https://public.test/source-3>).\n\n## Sources\n\n- **[1]** [One](<https://public.test/source-1>)\n- **[3]** [Three](<https://public.test/source-3>)\n",
    );
  });

  it("does not strip a trailing source list when no known indexes are used", () => {
    const body = "Text.\n\nSources:\n[9] https://public.test/source-9";
    expect(renderNoteSources(body, [citation({ index: 1 })])).toBe(body);
  });
});
