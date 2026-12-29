import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownAnswer } from "../components/MarkdownAnswer";
import { repairChatTableDelimiters } from "./markdown";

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
