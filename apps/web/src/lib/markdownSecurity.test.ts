import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownAnswer } from "../components/MarkdownAnswer";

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
});
