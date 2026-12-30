import { describe, expect, it } from "vitest";
import {
  extractPageContent,
  extractPageTitle,
  extractReadableText,
  PAGE_EXCERPT_MAX_CHARS,
} from "./page-extract.js";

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

describe("extractPageTitle", () => {
  it("extracts HTML titles, decodes entities, and falls back to h1", () => {
    expect(
      extractPageTitle(
        "<html><head><title> Garden &amp; fence </title></head><body></body></html>",
        "text/html; charset=utf-8",
      ),
    ).toBe("Garden & fence");
    expect(
      extractPageTitle(
        "<html><body><h1>Paint <em>guide</em></h1></body></html>",
        "application/xhtml+xml",
      ),
    ).toBe("Paint guide");
    expect(extractPageTitle("<title><!-- comment --></title><h1>Fallback</h1>", "text/html")).toBe(
      "Fallback",
    );
  });

  it("returns an empty title for plain text, Markdown, and empty HTML", () => {
    expect(extractPageTitle("# Heading", "text/markdown")).toBe("");
    expect(extractPageTitle("Plain title", "text/plain")).toBe("");
    expect(extractPageTitle("<html><body><p>Body</p></body></html>", "text/html")).toBe("");
  });
});

describe("extractPageContent", () => {
  it("extracts the main article as structured Markdown and drops boilerplate", () => {
    const html = `<!doctype html>
      <html>
        <head><title>Garden &amp; fence guide</title><script>alert("ignore")</script></head>
        <body>
          <nav>Home About Contact</nav>
          <main>
            <article>
              <h1>Garden fence guide</h1>
              <p>Use <strong>sage green</strong> paint for a calm garden look. See <a href="https://example.test/paint">our paint pick</a>.</p>
              <h2>Steps</h2>
              <ol><li>Clean the fence.</li><li>Apply two coats.</li></ol>
              <ul><li>Exterior grade only.</li></ul>
              <blockquote>Check the weather first.</blockquote>
              <pre><code>paint --green</code></pre>
              <img src="https://example.test/fence.png" alt="Fence">
            </article>
          </main>
          <footer>Copyright footer</footer>
        </body>
      </html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.title).toBe("Garden & fence guide");
    expect(extracted.markdown).toContain("Use **sage green** paint");
    expect(extracted.markdown).toContain("[our paint pick](https://example.test/paint)");
    expect(extracted.markdown).toContain("## Steps");
    expect(extracted.markdown).toContain("Clean the fence.");
    expect(extracted.markdown).toContain("Exterior grade only.");
    expect(extracted.markdown).toContain("> Check the weather first.");
    expect(extracted.markdown).toContain("```\npaint --green\n```");
    expect(extracted.markdown).not.toContain("Home About Contact");
    expect(extracted.markdown).not.toContain("Copyright footer");
    expect(extracted.markdown).not.toContain("alert(");
    expect(extracted.markdown).not.toContain("fence.png");
    expect(extracted.text).toContain("Use sage green paint");
    expect(extracted.text).not.toContain("Copyright footer");
  });

  it("preserves HTML tables as GFM Markdown rows instead of stacked cell text", () => {
    const html = `<!doctype html>
      <html><head><title>Vision benchmarks</title></head><body><main><article>
        <h2>Vision benchmarks</h2>
        <p>We tested 300 items on an A100 80GB, greedy, thinking off, <code>mmproj-BF16</code>.</p>
        <table>
          <thead><tr><th>Quant</th><th>ChartQA</th><th>DocVQA</th><th>Overall</th><th>Delta</th><th>CI</th></tr></thead>
          <tbody>
            <tr><td>UD-Q4_K_M</td><td>0.880</td><td>0.840</td><td>0.953</td><td>+0.8</td><td>[-1.2, +2.8]</td></tr>
            <tr><td><code>UD-Q4_K_XL</code></td><td>0.880</td><td>0.850</td><td>0.942</td><td>+0.7</td><td>[-1.6, +3.1]</td></tr>
            <tr><td><a href="https://example.test/details">Full details</a></td><td colspan="2">a | b</td><td>0.900</td><td>-0.4</td><td>[-2.9, +2.0]</td></tr>
          </tbody>
        </table>
      </article></main></body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.markdown).toContain("| Quant | ChartQA | DocVQA | Overall | Delta | CI |");
    expect(extracted.markdown).toContain(
      "| UD-Q4\\_K\\_M | 0.880 | 0.840 | 0.953 | +0.8 | \\[-1.2, +2.8\\] |",
    );
    expect(extracted.markdown).toContain("`UD-Q4_K_XL`");
    expect(extracted.markdown).toContain("[Full details](https://example.test/details)");
    expect(extracted.markdown).not.toContain("\n0.880\n0.840\n");
    expect(extracted.markdown).not.toContain("UD-Q4_K_M\n0.880");
  });

  it("converts ARIA role=table grids into GFM tables", () => {
    const html = `<!doctype html>
      <html><head><title>Sampling settings</title></head><body><main><article>
        <h2>Recommended settings</h2>
        <p>Use thinking mode for coding tasks.</p>
        <div role="table">
          <div role="rowgroup">
            <div role="row">
              <div role="columnheader">Parameter</div>
              <div role="columnheader">Thinking Mode</div>
              <div role="columnheader">Non-thinking Mode</div>
            </div>
            <div role="row">
              <div role="cell"><p><code>temperature</code></p></div>
              <div role="cell"><p>1.0</p></div>
              <div role="cell"><p>0.7</p></div>
            </div>
            <div role="row">
              <div role="cell"><div><p>top_p</p></div></div>
              <div role="cell"><div><p>0.95</p></div></div>
              <div role="cell"><div><p>0.80</p></div></div>
            </div>
          </div>
        </div>
        <div role="table">
          <div role="rowgroup">
            <div role="row">
              <div role="cell">VRAM</div>
              <div role="cell">Decode with speed</div>
            </div>
            <div role="row">
              <div role="cell">24 GB</div>
              <div role="cell">131-138 (2x faster)</div>
            </div>
          </div>
        </div>
      </article></main></body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.markdown).toContain("| Parameter | Thinking Mode | Non-thinking Mode |");
    expect(extracted.markdown).toContain("| `temperature` | 1.0 | 0.7 |");
    expect(extracted.markdown).toContain("| top\\_p | 0.95 | 0.80 |");
    expect(extracted.markdown).toContain("| VRAM | Decode with speed |");
    expect(extracted.markdown).toContain("| 24 GB | 131-138 (2x faster) |");
    expect(extracted.markdown).not.toContain("`temperature`\n\n1.0");
  });

  it("strips skip links, navigation, search chrome, and empty heading anchors", () => {
    const html = `<!doctype html>
      <html><head><title>Paint guide</title></head><body>
        <a href="#main-content">Skip to content</a>
        <nav aria-label="Breadcrumb"><ol><li><a href="/docs/models">Models</a></li></ol></nav>
        <div role="button"><span>Search</span><kbd>Ctrl</kbd><kbd>K</kbd></div>
        <main><article>
          <h1>Garden fence guide</h1>
          <p>A calm garden fence guide with practical paint notes for wooden fences and outdoor wood surfaces.</p>
          <h2>Paint guide<a href="#paint-guide"></a></h2>
          <p>Use sage green paint for fences.<a href="#paint-source"></a></p>
          <ul><li>Clean the fence first.</li><li>Apply two coats.</li></ul>
          <button type="button">Ask AI</button>
        </article></main>
        <footer>Copyright footer text</footer>
      </body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.markdown).toContain("## Garden fence guide");
    expect(extracted.markdown).toContain("Use sage green paint for fences.");
    expect(extracted.markdown).not.toContain("Skip to content");
    expect(extracted.markdown).not.toContain("Models");
    expect(extracted.markdown).not.toContain("Ctrl");
    expect(extracted.markdown).not.toContain("Ask AI");
    expect(extracted.markdown).not.toContain("](#paint-source)");
    expect(extracted.markdown).not.toContain("Copyright footer text");
  });

  it("normalizes colspan and rowspan semantic tables into rectangular GFM rows", () => {
    const html = `<!doctype html>
      <html><head><title>Version table</title></head><body><main><article>
        <h1>Version table</h1>
        <p>Release details for this version follow in the table below.</p>
        <table>
          <tbody>
            <tr><th colspan="2">Banner</th></tr>
            <tr><th>Edition</th><td>Java</td></tr>
            <tr><td rowspan="2">Deep</td><td>Freeze</td></tr>
            <tr><td>Freezing</td></tr>
          </tbody>
        </table>
      </article></main></body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.markdown).toContain("| Banner |  |");
    expect(extracted.markdown).toContain("| Edition | Java |");
    expect(extracted.markdown).toContain("| Deep | Freeze |");
    expect(extracted.markdown).toContain("|  | Freezing |");
    expect(extracted.markdown).not.toContain("<table>");
  });

  it("flattens nested tables inside cells into readable row text", () => {
    const html = `<!doctype html>
      <html><head><title>Navbox</title></head><body><main><article>
        <h1>Navbox</h1>
        <p>Guide links follow in the nested table below.</p>
        <table>
          <tbody>
            <tr><th colspan="2">Tutorials</th></tr>
            <tr><th>Beginner guides</th><td><table><tbody>
              <tr><td><a href="https://example.test/beginner">Beginner's guide</a></td><td><a href="https://example.test/first">Your first 10 minutes</a></td></tr>
              <tr><td><a href="https://example.test/biomes">Best biomes</a></td><td>Survival tips</td></tr>
            </tbody></table></td></tr>
          </tbody>
        </table>
      </article></main></body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    const guideLine = extracted.markdown
      .split("\n")
      .find((line) => line.includes("Beginner guides"));
    expect(guideLine).toContain("[Beginner's guide](https://example.test/beginner)");
    expect(guideLine).toContain("Your first 10 minutes");
    expect(guideLine).toContain("Best biomes");
    expect(guideLine).toContain("Survival tips");
    expect(extracted.markdown).not.toMatch(/^\s*\|+\s*$/m);
  });

  it("falls back to the best prose candidate when Readability returns only chrome", () => {
    const html = `<!doctype html>
      <html><head><title>Install the package</title></head><body>
        <header><nav><ul>
          <li><a href="/login">Community login portal</a></li>
          <li><a href="/signup">Create an account</a></li>
        </ul></nav></header>
        <div class="comment-body">
          <h2>Install steps</h2>
          <p>${"Update the package index and install prerequisites for the server. ".repeat(30)}</p>
          <p>${"Add the repository signing key before installing the latest package version. ".repeat(30)}</p>
          <pre>sudo apt update
sudo apt install docker-ce</pre>
        </div>
        <footer><p>Footer marketing text</p></footer>
      </body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.markdown).toContain("Add the repository signing key");
    expect(extracted.markdown).toContain("sudo apt install docker-ce");
    expect(extracted.markdown).not.toContain("Community login portal");
    expect(extracted.markdown).not.toContain("Footer marketing text");
  });

  it("recovers tutorial text from React flight text rows when the DOM is chrome only", () => {
    const tutorial = [
      "## Introduction",
      "",
      "Docker simplifies managing containers. ".repeat(80),
      "",
      "```bash",
      "sudo apt update",
      "```",
      "",
      "Next step details follow here. ".repeat(60),
    ].join("\n");
    const flight = `5c:T${tutorial.length},${tutorial}`;
    const html = `<!doctype html>
      <html><head><title>Install Docker</title></head><body>
        <header><nav><ul><li><a href="/login">Log in</a></li></ul></nav></header>
        <main><p>Welcome to the community home page.</p></main>
        <script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>
      </body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.markdown).toContain("## Introduction");
    expect(extracted.markdown).toContain("sudo apt update");
    expect(extracted.markdown).toContain("```bash");
    expect(extracted.markdown).not.toContain("Log in");
  });

  it("strips noexcerpt infobox history JSON while keeping the table", () => {
    const html = `<!doctype html>
      <html><head><title>Version release</title></head><body><main><article>
        <h1>Version release</h1>
        <p>Release details for this version follow in the infobox below.</p>
        <div class="infobox">
          <pre class="history-json noexcerpt navigation-not-searchable">{ "title": "Example 1.0", "rows": [ { "field": "Initial release" } ] }</pre>
          <table>
            <tbody>
              <tr><th>Edition</th><td>Java</td></tr>
              <tr><th>Release date</th><td>December 8, 2026</td></tr>
            </tbody>
          </table>
        </div>
        <p>The release adds new blocks and fixes bugs in this update.</p>
      </article></main></body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.markdown).toContain("| Edition | Java |");
    expect(extracted.markdown).toContain("December 8, 2026");
    expect(extracted.markdown).not.toContain("history-json");
    expect(extracted.markdown).not.toContain('"rows"');
    expect(extracted.markdown).not.toContain("Initial release");
  });

  it("unhides tab panels so tabbed code blocks survive extraction", () => {
    const html = `<!doctype html>
      <html><head><title>Install the app</title></head><body><main><article>
        <h1>Install the app</h1>
        <p>Run the matching command block for your package manager below to create the project.</p>
        <div role="tablist"><button role="tab">npm</button><button role="tab">pnpm</button></div>
        <div role="tabpanel"><pre><code>npx create-app --yes</code></pre></div>
        <div role="tabpanel" hidden aria-hidden="true"><pre><code>pnpm create-app --yes</code></pre></div>
        <div role="tabpanel" class="hidden"><pre><code>yarn create-app --yes</code></pre></div>
        <p>After installation, start the development server.</p>
      </article></main></body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.markdown).toContain("npx create-app --yes");
    expect(extracted.markdown).toContain("pnpm create-app --yes");
    expect(extracted.markdown).toContain("yarn create-app --yes");
  });

  it("fences bare pre blocks that have no code child", () => {
    const html = `<!doctype html>
      <html><head><title>Commands</title></head><body><main><article>
        <h1>Commands</h1>
        <p>Run these commands to create and start the project locally.</p>
        <pre><span>pnpm create next-app@latest my-app</span>
<span>cd my-app</span>
<span>pnpm dev</span></pre>
        <p>Then open the local address in your browser.</p>
      </article></main></body></html>`;
    const extracted = extractPageContent(html, "text/html; charset=utf-8");
    expect(extracted.markdown).toContain(
      "```\npnpm create next-app@latest my-app\ncd my-app\npnpm dev\n```",
    );
  });

  it("keeps Markdown and plain text structure while capping the body", () => {
    expect(extractPageContent("# Title\r\n\r\n- item", "text/markdown")).toEqual({
      title: "",
      markdown: "# Title\n\n- item",
      text: "# Title - item",
    });
    expect(extractPageContent("Plain\n\ntext", "text/plain")).toMatchObject({
      title: "",
      markdown: "Plain\n\ntext",
      text: "Plain text",
    });
    const long = `## Section\n\n${"word ".repeat(200)}`;
    const capped = extractPageContent(long, "text/markdown", 120);
    expect(capped.markdown.length).toBeLessThanOrEqual(120);
    expect(capped.markdown.endsWith("…")).toBe(true);
  });

  it("falls back to readable text for empty HTML and keeps XHTML headings", () => {
    expect(extractPageContent("<html><body></body></html>", "text/html")).toMatchObject({
      title: "",
      markdown: "",
      text: "",
    });
    const xhtml = extractPageContent(
      "<html><body><h2>Paint</h2><p>Use sage green.</p></body></html>",
      "application/xhtml+xml",
    );
    expect(xhtml.markdown).toContain("## Paint");
    expect(xhtml.markdown).toContain("Use sage green.");
  });
});
