import { describe, expect, it } from "vitest";
import { extractReadableText, PAGE_EXCERPT_MAX_CHARS } from "./page-extract.js";

describe("extractReadableText", () => {
  it("strips HTML boilerplate, decodes entities, and normalizes whitespace", () => {
    const html = `<!doctype html>
      <html>
        <head><title>Ignored title</title><style>.hidden { color: red; }</style></head>
        <body>
          <!-- comment -->
          <script>alert("ignore")</script>
          <h1>Garden &amp; fence</h1>
          <p>Use <strong>sage</strong> green paint&#33;</p>
          <p>Second&nbsp;line</p>
        </body>
      </html>`;
    const text = extractReadableText(html, "text/html; charset=utf-8");
    expect(text).toContain("Garden & fence");
    expect(text).toContain("Use sage green paint!");
    expect(text).toContain("Second line");
    expect(text).not.toContain("Ignored title");
    expect(text).not.toContain("hidden");
    expect(text).not.toContain("alert");
    expect(text).not.toContain("comment");
  });

  it("extracts XHTML and keeps plain text or Markdown readable", () => {
    expect(extractReadableText("<p>Hello <b>world</b></p>", "application/xhtml+xml")).toBe(
      "Hello world",
    );
    expect(extractReadableText("Plain\n\ntext", "text/plain")).toBe("Plain text");
    expect(extractReadableText("# Title\n\n- item", "text/markdown")).toBe("# Title - item");
  });

  it("removes unclosed script blocks and caps the excerpt", () => {
    expect(extractReadableText("before<script>alert(1)", "text/html")).toBe("before");
    const long = extractReadableText("a ".repeat(PAGE_EXCERPT_MAX_CHARS), "text/plain");
    expect(long.length).toBeLessThanOrEqual(PAGE_EXCERPT_MAX_CHARS);
    expect(extractReadableText("", "text/html")).toBe("");
  });
});
