import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownAnswer } from "../components/MarkdownAnswer";
import { MarkdownContent } from "../components/MarkdownContent";
import { repairChatTableDelimiters, repairNoteTables } from "./markdown";

function renderMarkdown(content: string): string {
  return renderToStaticMarkup(
    createElement(MarkdownAnswer, {
      content,
      citations: [],
      activeCitationId: null,
      onCitationSelect: () => undefined,
    }),
  );
}

function renderMode(content: string, mode: "note" | "prompt"): string {
  return renderToStaticMarkup(createElement(MarkdownContent, { content, mode }));
}

describe("Markdown XSS safety", () => {
  it("drops raw HTML, event handlers, and dangerous URLs while keeping safe HTTPS links", () => {
    const html = renderMarkdown(
      [
        "# Safe title",
        "",
        '<script>window.__xss = "script"</script>',
        "",
        '<img src="x" onerror="window.__xss = \'event\'">',
        "",
        "[safe](https://example.com/path?x=1)",
        "",
        "[script](javascript:alert(1))",
        "",
        "[data](data:text/html,<script>alert(1)</script>)",
        "",
        '<a href="javascript:alert(2)">raw link</a>',
      ].join("\n"),
    );

    expect(html).toContain("Safe title");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:text/html");
    expect(html).toContain("<p>raw link</p>");
    expect(html).toContain(
      '<a href="https://example.com/path?x=1" target="_blank" rel="noreferrer noopener">safe</a>',
    );
  });

  it("allows only canonical app proposal and chat links and rejects other app paths", () => {
    const html = renderMarkdown(
      [
        "[proposal](/proposals?kind=memory&id=123e4567-e89b-12d3-a456-426614174000)",
        "",
        "[chat](/?conversation=123e4567-e89b-12d3-a456-426614174000&message=223e4567-e89b-12d3-a456-426614174000)",
        "",
        "[bad extra](/proposals?kind=memory&id=abc&extra=1)",
        "",
        "[bad encoded](/proposals?kind=memory&id=%2e%2e%2fetc)",
        "",
        "[bad network](//evil.test/proposals?kind=memory&id=abc)",
        "",
        "[bad path](/settings)",
      ].join("\n"),
    );
    expect(html).toContain(
      'href="/proposals?kind=memory&amp;id=123e4567-e89b-12d3-a456-426614174000"',
    );
    expect(html).toContain(
      'href="/?conversation=123e4567-e89b-12d3-a456-426614174000&amp;message=223e4567-e89b-12d3-a456-426614174000"',
    );
    expect(html).not.toContain('href="/proposals?kind=memory&amp;id=abc"');
    expect(html).not.toContain('href="/proposals?kind=memory&amp;id=%2e');
    expect(html).not.toContain('href="//evil.test');
    expect(html).not.toContain('href="/settings"');
    expect(html).not.toContain('target="_blank"');
  });
});

describe("shared MarkdownContent modes", () => {
  const dangerousLinks = [
    "[safe](https://example.com/path?x=1)",
    "",
    "[script](javascript:alert(1))",
    "",
    "[data](data:text/html,<script>alert(1)</script>)",
    "",
    "[hand footnote](#user-content-fn-example)",
    "",
    "[proposal](/proposals?kind=memory&id=123e4567-e89b-12d3-a456-426614174000)",
  ].join("\n");

  it("keeps rejected URLs and hand-authored footnote fragments inert in every mode", () => {
    const rendered = {
      answer: renderMarkdown(dangerousLinks),
      note: renderMode(dangerousLinks, "note"),
      prompt: renderMode(dangerousLinks, "prompt"),
    };
    for (const html of Object.values(rendered)) {
      expect(html).toContain(
        '<a href="https://example.com/path?x=1" target="_blank" rel="noreferrer noopener">safe</a>',
      );
      expect(html).not.toContain("javascript:");
      expect(html).not.toContain("data:text/html");
      expect(html).not.toContain('href="#user-content-fn-example"');
      expect(html).toContain("script");
      expect(html).toContain("hand footnote");
    }
    expect(rendered.answer).toContain(
      'href="/proposals?kind=memory&amp;id=123e4567-e89b-12d3-a456-426614174000"',
    );
    expect(rendered.prompt).toContain(
      '<a href="/proposals?kind=memory&amp;id=123e4567-e89b-12d3-a456-426614174000">proposal</a>',
    );
  });

  it("skips HTML in notes but shows pasted markup as literal text in prompts", () => {
    const content = [
      '<script>window.__xss = "script"</script>',
      "",
      '<img src="x" onerror="window.__xss = \'event\'">',
      "",
      "Visible <example>tag</example> text.",
    ].join("\n");
    const note = renderMode(content, "note");
    expect(note).not.toContain("<script");
    expect(note).not.toContain("<example");
    expect(note).not.toContain("onerror");
    const prompt = renderMode(content, "prompt");
    expect(prompt).not.toContain("<script");
    expect(prompt).not.toContain("<example");
    expect(prompt).toContain("&lt;example&gt;tag&lt;/example&gt;");
  });

  it("resolves parsed GFM footnote references with per-instance targets", () => {
    const content = "Text[^a] and again[^a].\n\n[^a]: Footnote body.";
    for (const mode of ["note", "prompt"] as const) {
      const html = renderMode(content, mode);
      expect(html).toContain(">Footnotes</h2>");
      expect(html).toMatch(/id="markdown-[^"]+-footnote-label"/);
      expect(html).toMatch(/href="#markdown-[^"]+-fn-a"/);
      expect(html).toMatch(/id="markdown-[^"]+-fn-a"/);
      expect(html).toMatch(/id="markdown-[^"]+-fnref-a"/);
      expect(html).toMatch(/id="markdown-[^"]+-fnref-a-2"/);
      expect(html).toMatch(/aria-describedby="markdown-[^"]+-footnote-label"/);
      expect(html).toContain("Footnote body.");
      expect(html).not.toContain("user-content-");
    }
    const answer = renderMarkdown(content);
    expect(answer).toMatch(/href="#markdown-[^"]+-fn-a"/);
    expect(answer).toContain(">Footnotes</h2>");
  });

  it("renders a soft line break in prompt paragraphs", () => {
    const html = renderMode("First line\nSecond line", "prompt");
    expect(html).toContain("<br");
    expect(html).toContain("First line");
    expect(html).toContain("Second line");
  });

  it("never emits an off-origin image request target in notes", () => {
    const html = renderMode("![Remote chart](https://example.com/chart.png)", "note");
    expect(html).toContain("Remote chart");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("example.com/chart.png");
  });
});

describe("repairNoteTables", () => {
  const tutorialFragment = [
    "|",
    "[v](/w/v) [t](/w/t) [e](/w/e)",
    "",
    "[Tutorials](/w/Tutorials) |  |",
    "| --- | --- |",
    "|",
    "",
    "|  Introductory |  |",
    "| --- | --- |",
    "| Basics |",
    "Menu screen",
    "",
    " |",
    "| Beginner guides |",
    "",
    " [Beginner's guide](https://example.com/beginner)",
    " |",
    "| Newcomer survival |",
    "",
    " [Best biomes](https://example.com/biomes)",
  ].join("\n");

  it("unwraps navbox group fragments and drops lone pipes in notes", () => {
    const repaired = repairNoteTables(tutorialFragment);
    expect(repaired).not.toContain("| Beginner guides |");
    expect(repaired).not.toContain("| Newcomer survival |");
    expect(repaired).toContain("\nBeginner guides\n");
    expect(repaired).not.toMatch(/^\s*\|+\s*$/m);
    expect(repaired).toContain("Introductory |");
    expect(repaired).not.toContain("|  Introductory |  |");
    expect(repaired).toContain("| Basics |");
    const html = renderMode(tutorialFragment, "note");
    expect(html).toContain("<table");
    expect(html).toContain("Introductory");
    expect(html).toContain("Beginner guides");
    expect(html).not.toContain("| Beginner guides |");
    expect(html).toContain('href="https://example.com/beginner"');
  });

  it("keeps prompt text literal", () => {
    const html = renderMode(tutorialFragment, "prompt");
    expect(html).toContain("| Beginner guides |");
  });

  it("unwraps orphan timeline scale rows and header-only mini tables", () => {
    const fragment = [
      "| [Life timeline](/wiki/Life) |  |  |",
      "| --- | --- | --- |",
      "| This box:",
      "[view](/wiki/view)[talk](/wiki/talk)",
      "",
      " |  |  |",
      "| -4500 to 0 — | [Water](/wiki/Water) |",
      "",
      "| ← | [Earth formed](/wiki/Earth) |",
      "| --- | --- |",
      "",
      "| ← | [Earliest water](/wiki/Water-origin) |",
      "| --- | --- |",
    ].join("\n");
    const repaired = repairNoteTables(fragment);
    expect(repaired).not.toMatch(/^\s*\|[\s|]*$/m);
    expect(repaired).not.toContain("| -4500");
    expect(repaired).toContain("[Water](/wiki/Water)");
    expect(repaired).not.toContain("| ← |");
    expect(repaired).toContain("← [Earth formed](/wiki/Earth)");
    expect(repaired).toContain("← [Earliest water](/wiki/Water-origin)");
    expect(repaired).toContain("| [Life timeline](/wiki/Life) |");
    expect(repaired).not.toContain("| --- | --- |");
  });

  it("collapses the real Photosynthesis life-timeline fragment", () => {
    const fragment = [
      "| [Life timeline](https://en.wikipedia.org/wiki/Timeline_of_the_evolutionary_history_of_life) |  |  |",
      "| --- | --- | --- |",
      "| This box:",
      "[view](https://en.wikipedia.org/wiki/Template:Life_timeline)[talk](https://en.wikipedia.org/wiki/Template_talk:Life_timeline)[edit](https://en.wikipedia.org/wiki/Special:EditPage/Template:Life_timeline)",
      "",
      " |  |  |",
      "| −4500 — 0 — | [Water](https://en.wikipedia.org/wiki/Origin_of_water_on_Earth) |",
      "",
      "| ← | [Earth formed](https://en.wikipedia.org/wiki/Age_of_Earth) |",
      "| --- | --- |",
      "",
      "| ← | [LUCA](https://en.wikipedia.org/wiki/Last_universal_common_ancestor) |",
      "| --- | --- |",
    ].join("\n");
    const repaired = repairNoteTables(fragment);
    expect(repaired).not.toContain("| --- | --- |");
    expect(repaired).not.toContain("| ← |");
    expect(repaired).toContain("← [Earth formed](https://en.wikipedia.org/wiki/Age_of_Earth)");
    expect(repaired).toContain(
      "← [LUCA](https://en.wikipedia.org/wiki/Last_universal_common_ancestor)",
    );
    expect(repaired).toContain(
      "| [Life timeline](https://en.wikipedia.org/wiki/Timeline_of_the_evolutionary_history_of_life) |",
    );
    expect(repaired).not.toMatch(/^\s*\|[\s|]*$/m);
    const html = renderMode(fragment, "note");
    expect(html).toContain("This box:");
    expect(html).toContain("Earth formed");
    expect(html).not.toContain("| ← |");
  });

  it("leaves fenced code and well-formed tables untouched", () => {
    const wellFormed = "| A | B |\n| --- | --- |\n| 1 | 2 |\n";
    expect(repairNoteTables(wellFormed)).toBe(wellFormed);
    const fenced = "```md\n| not a table |\n|\n```\n\n| lone |\n";
    const repaired = repairNoteTables(fenced);
    expect(repaired).toContain("```md\n| not a table |\n|\n```");
    expect(repaired).toContain("\nlone\n");
    expect(repaired).not.toContain("| lone |");
  });
});

describe("repairChatTableDelimiters", () => {
  const malformed =
    "| # | Words |\n|---|---|---|\n| 1-10 | the, be, to |\n| 11-20 | it, for, not |\n\nWant one word per row?";

  it("repairs the observed three-cell delimiter and renders a two-column table", () => {
    expect(repairChatTableDelimiters(malformed)).toContain("|---|---|");
    expect(repairChatTableDelimiters(malformed)).not.toContain("|---|---|---|");
    const html = renderMarkdown(malformed);
    expect(html).toContain("<th>#</th>");
    expect(html).toContain("<th>Words</th>");
    expect(html).toContain("<td>1-10</td>");
    expect(html).toContain("<td>11-20</td>");
    expect(html.match(/<tr>/g)).toHaveLength(3);
    expect(html).toContain("Want one word per row?");
  });

  it("keeps escaped pipes, alignment, and CRLF endings intact", () => {
    const input = "| A \\| B | C |\r\n|:---|---:|---|\r\n| x \\| y | z |\r\n";
    expect(repairChatTableDelimiters(input)).toBe(
      "| A \\| B | C |\r\n|:---|---:|\r\n| x \\| y | z |\r\n",
    );
  });

  it("leaves incomplete streams, valid tables, and lookalike prose unchanged", () => {
    const incomplete = "| # | Words |\n|---|---|---|";
    expect(repairChatTableDelimiters(incomplete)).toBe(incomplete);
    const valid = "| A | B |\n|---|---|\n| 1 | 2 |";
    expect(repairChatTableDelimiters(valid)).toBe(valid);
    const prose = "Use a | b | c pattern in text.\n|---|---|---|\nplain line";
    expect(repairChatTableDelimiters(prose)).toBe(prose);
    const tooMany = "| A | B |\n|---|---|---|---|\n| 1 | 2 |";
    expect(repairChatTableDelimiters(tooMany)).toBe(tooMany);
    const quoted = "> | A | B |\n> |---|---|---|\n> | 1 | 2 |";
    expect(repairChatTableDelimiters(quoted)).toBe(quoted);
  });

  it("does not repair fenced or indented code", () => {
    const fenced = "```\n| A | B |\n|---|---|---|\n| 1 | 2 |\n```";
    expect(repairChatTableDelimiters(fenced)).toBe(fenced);
    const tildeFence = "~~~\n```\n| A | B |\n|---|---|---|\n| 1 | 2 |\n~~~";
    expect(repairChatTableDelimiters(tildeFence)).toBe(tildeFence);
    const shortClose = "````\n```\n| A | B |\n|---|---|---|\n| 1 | 2 |\n````";
    expect(repairChatTableDelimiters(shortClose)).toBe(shortClose);
    const indented = "    | A | B |\n    |---|---|---|\n    | 1 | 2 |";
    expect(repairChatTableDelimiters(indented)).toBe(indented);
  });

  it("keeps citation markers inside repaired cells", () => {
    const input = "| A | B |\n|---|---|---|\n| value [1] | 2 |";
    expect(repairChatTableDelimiters(input)).toBe("| A | B |\n|---|---|\n| value [1] | 2 |");
    expect(renderMarkdown(input)).toContain("[1]");
  });
});
