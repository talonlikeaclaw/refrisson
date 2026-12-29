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
