import { Readability } from "@mozilla/readability";
import { NOTE_BODY_MAX_CHARS } from "@refrisson/shared";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { tables as gfmTables } from "turndown-plugin-gfm";

export const PAGE_EXCERPT_MAX_CHARS = 2000;
export const PAGE_MARKDOWN_MAX_CHARS = NOTE_BODY_MAX_CHARS;

interface PageElementLike {
  children: Iterable<PageElementLike>;
  innerHTML: string;
  outerHTML: string;
  querySelectorAll(selector: string): Iterable<PageElementLike>;
  remove(): void;
  textContent: string | null;
}

const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const HTML_DROP_ELEMENTS =
  /<(script|style|noscript|template|svg|head)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi;
const HTML_BLOCK_TAGS =
  /<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)[^>]*>/gi;
const HTML_ANY_TAG = /<[^>]*>/g;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    const lower = body.toLowerCase();
    if (lower.startsWith("#x") || lower.startsWith("#")) {
      const code = lower.startsWith("#x")
        ? Number.parseInt(lower.slice(2), 16)
        : Number.parseInt(lower.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return " ";
      try {
        return String.fromCodePoint(code);
      } catch {
        return " ";
      }
    }
    return NAMED_ENTITIES[lower] ?? match;
  });
}

function stripControlChars(value: string): string {
  let result = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      result += " ";
      continue;
    }
    result += char;
  }
  return result;
}

function normalizeWhitespace(value: string): string {
  return stripControlChars(value).replace(/\s+/g, " ").trim();
}

export function extractReadableText(
  body: string,
  contentType: string,
  maxChars = PAGE_EXCERPT_MAX_CHARS,
): string {
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  let text = body;
  if (type === "text/html" || type === "application/xhtml+xml") {
    text = text
      .replace(HTML_COMMENT, " ")
      .replace(HTML_DROP_ELEMENTS, " ")
      .replace(HTML_BLOCK_TAGS, " ")
      .replace(HTML_ANY_TAG, " ");
    text = decodeEntities(text);
  }
  const normalized = normalizeWhitespace(text);
  const limit = Math.max(1, Math.trunc(maxChars));
  if (normalized.length <= limit) return normalized;
  return normalized.slice(0, limit).trimEnd();
}

const HTML_TITLE_PATTERNS = [/<title\b[^>]*>([\s\S]*?)<\/title>/i, /<h1\b[^>]*>([\s\S]*?)<\/h1>/i];

export function extractPageTitle(body: string, contentType: string): string {
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (type !== "text/html" && type !== "application/xhtml+xml") return "";
  for (const pattern of HTML_TITLE_PATTERNS) {
    const match = pattern.exec(body);
    if (!match) continue;
    const raw = (match[1] ?? "")
      .replace(HTML_COMMENT, " ")
      .replace(HTML_DROP_ELEMENTS, " ")
      .replace(HTML_ANY_TAG, " ");
    const title = normalizeWhitespace(decodeEntities(raw));
    if (title.length > 0) return title;
  }
  return "";
}

export interface ExtractedPageContent {
  title: string;
  markdown: string;
  text: string;
}

const turndown = new TurndownService({
  headingStyle: "atx",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
  emDelimiter: "*",
});
turndown.use(gfmTables);
turndown.addRule("dropRemoteImages", {
  filter: "img",
  replacement: () => "",
});
turndown.addRule("fencedPreBlocks", {
  filter: (node) =>
    node.nodeName === "PRE" && !(node.firstChild && node.firstChild.nodeName === "CODE"),
  replacement: (_content, node) => {
    const text = (node.textContent ?? "").replace(/\n$/, "");
    return text ? `\n\n\`\`\`\n${text}\n\`\`\`\n\n` : "";
  },
});

function normalizeMarkdown(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/^(\s*(?:[-*+]|\d+[.)]))[ \t]{2,}/gm, "$1 ")
    .replace(/\[\]\((?:[^()]|\([^()]*\))*\)/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function truncateMarkdown(value: string, maxChars: number): string {
  const limit = Math.max(1, Math.trunc(maxChars));
  if (value.length <= limit) return value;
  if (limit === 1) return "…";
  const slice = value.slice(0, limit - 1);
  const newline = slice.lastIndexOf("\n\n");
  const line = slice.lastIndexOf("\n");
  const space = slice.lastIndexOf(" ");
  const cut =
    newline > limit * 0.6 ? newline : line > limit * 0.7 ? line : space > limit * 0.8 ? space : -1;
  return `${(cut > 0 ? slice.slice(0, cut) : slice).trimEnd()}…`;
}

const FLIGHT_PUSH_PATTERN = /__next_f\.push\(\[\d+,\s*("(?:\\.|[^"\\])*")\]/gs;
const FLIGHT_SCRIPT_PATTERN = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
const FLIGHT_ROW_PATTERN = /(?:^|\n)[0-9a-f]+:/g;
const FLIGHT_TEXT_ROW_PATTERN = /^T(\d+),/;

function flightTextRows(html: string): string[] {
  let flightText = "";
  for (const scriptMatch of html.matchAll(FLIGHT_SCRIPT_PATTERN)) {
    const script = scriptMatch[1] ?? "";
    if (!script.includes("__next_f.push")) continue;
    for (const pushMatch of script.matchAll(FLIGHT_PUSH_PATTERN)) {
      try {
        flightText += JSON.parse(pushMatch[1] ?? "") as string;
      } catch {
        // Ignore malformed flight chunks.
      }
    }
  }
  if (!flightText) return [];
  const starts = [...flightText.matchAll(FLIGHT_ROW_PATTERN)];
  const texts: string[] = [];
  starts.forEach((match, index) => {
    const payloadStart = (match.index ?? 0) + match[0].length;
    const nextStart = starts[index + 1];
    const payloadEnd = nextStart?.index ?? flightText.length;
    const payload = flightText.slice(payloadStart, payloadEnd).replace(/\n$/, "");
    const textMatch = FLIGHT_TEXT_ROW_PATTERN.exec(payload);
    if (!textMatch) return;
    const textLength = Number(textMatch[1]);
    const prefixLength = (textMatch[0] ?? "").length;
    texts.push(payload.slice(prefixLength, prefixLength + textLength));
  });
  return texts;
}

function markdownFromFlightPayload(html: string, maxChars: number): string {
  const texts = flightTextRows(html).filter((text) => text.length >= 200);
  if (texts.length === 0) return "";
  let best = "";
  let bestScore = -1;
  for (const candidate of [...texts, texts.join("")]) {
    const score =
      candidate.length +
      (candidate.match(/```/g)?.length ?? 0) * 500 +
      (candidate.match(/\n\n/g)?.length ?? 0) * 20;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  if (best.length < 2000 || !best.includes("\n\n")) return "";
  return truncateMarkdown(normalizeMarkdown(best), maxChars);
}

function htmlContentType(contentType: string): boolean {
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return type === "text/html" || type === "application/xhtml+xml";
}

export function extractPageContent(
  body: string,
  contentType: string,
  maxChars = PAGE_MARKDOWN_MAX_CHARS,
): ExtractedPageContent {
  if (!htmlContentType(contentType)) {
    const markdown = truncateMarkdown(normalizeMarkdown(body.replace(/\r\n?/g, "\n")), maxChars);
    return { title: "", markdown, text: normalizeWhitespace(markdown) };
  }

  const fallbackTitle = extractPageTitle(body, contentType);
  try {
    let { document } = parseHTML(body);
    const ARIA_CELL_SELECTOR =
      '[role="columnheader"],[role="rowheader"],[role="cell"],[role="gridcell"]';
    function convertAriaTables(): void {
      const tables = [...document.querySelectorAll('[role="table"]')];
      for (const table of tables) {
        const rows = [...table.querySelectorAll('[role="row"]')].filter(
          (row) => row.closest('[role="table"]') === table,
        );
        if (rows.length === 0) continue;
        const semantic = document.createElement("table");
        const thead = document.createElement("thead");
        const tbody = document.createElement("tbody");
        let addedRows = 0;
        for (const row of rows) {
          const cells = [...row.querySelectorAll(ARIA_CELL_SELECTOR)].filter(
            (cell) =>
              cell.closest('[role="row"]') === row && cell.closest('[role="table"]') === table,
          );
          if (cells.length === 0) continue;
          const tr = document.createElement("tr");
          for (const cell of cells) {
            const role = cell.getAttribute("role");
            const isHeader = addedRows === 0 || role === "columnheader" || role === "rowheader";
            const td = document.createElement(isHeader ? "th" : "td");
            [...cell.childNodes].forEach((child) => {
              td.appendChild(child);
            });
            [...td.querySelectorAll("p, div, li")].forEach((block) => {
              const blockParent = block.parentElement;
              if (!blockParent) return;
              while (block.firstChild) blockParent.insertBefore(block.firstChild, block);
              blockParent.removeChild(block);
            });
            [...td.querySelectorAll("br")].forEach((br) => {
              const brParent = br.parentElement;
              if (!brParent) return;
              brParent.insertBefore(document.createTextNode(" "), br);
              brParent.removeChild(br);
            });
            if (td.childNodes.length === 0) td.textContent = cell.textContent ?? "";
            tr.appendChild(td);
          }
          (addedRows === 0 ? thead : tbody).appendChild(tr);
          addedRows += 1;
        }
        if (addedRows === 0) continue;
        if (thead.childNodes.length > 0) semantic.appendChild(thead);
        if (tbody.childNodes.length > 0) semantic.appendChild(tbody);
        const parent = table.parentElement;
        if (parent) parent.replaceChild(semantic, table);
      }
    }
    function normalizeSemanticTables(): void {
      for (const table of [...document.querySelectorAll("table")]) {
        const rows = [...table.querySelectorAll("tr")].filter(
          (row) => row.closest("table") === table,
        );
        if (rows.length === 0) continue;
        const grid: PageElementLike[][] = [];
        const gridRow = (index: number): PageElementLike[] => {
          let gridCells = grid[index];
          if (!gridCells) {
            gridCells = [];
            grid[index] = gridCells;
          }
          return gridCells;
        };
        let rowIndex = 0;
        for (const row of rows) {
          const cells = [...row.childNodes].filter(
            (node) => node.nodeName === "TD" || node.nodeName === "TH",
          );
          const currentRow = gridRow(rowIndex);
          let column = 0;
          for (const cell of cells) {
            while (currentRow[column] !== undefined) column += 1;
            const colspan = Math.min(
              20,
              Math.max(1, Number.parseInt(cell.getAttribute("colspan") ?? "1", 10) || 1),
            );
            const rowspan = Math.min(
              50,
              Math.max(1, Number.parseInt(cell.getAttribute("rowspan") ?? "1", 10) || 1),
            );
            const isHeader = rowIndex === 0 || cell.tagName === "TH";
            const created = document.createElement(isHeader ? "th" : "td");
            [...cell.childNodes].forEach((child) => {
              created.appendChild(child);
            });
            [...created.querySelectorAll("p, div, li")].forEach((block) => {
              const blockParent = block.parentElement;
              if (!blockParent) return;
              while (block.firstChild) blockParent.insertBefore(block.firstChild, block);
              blockParent.removeChild(block);
            });
            [...created.querySelectorAll("br")].forEach((br) => {
              const brParent = br.parentElement;
              if (!brParent) return;
              brParent.insertBefore(document.createTextNode(" "), br);
              brParent.removeChild(br);
            });
            [...created.querySelectorAll("table")].forEach((nested) => {
              const nestedParent = nested.parentElement;
              if (!nestedParent) return;
              const nestedRows = [...nested.querySelectorAll("tr")].filter(
                (nestedRow) => nestedRow.closest("table") === nested,
              );
              nestedRows.forEach((nestedRow, rowIndex2) => {
                if (rowIndex2 > 0) {
                  nestedParent.insertBefore(document.createTextNode(" · "), nested);
                }
                const nestedCells = [...nestedRow.childNodes].filter(
                  (nestedCell) => nestedCell.nodeName === "TD" || nestedCell.nodeName === "TH",
                );
                nestedCells.forEach((nestedCell, cellIndex) => {
                  if (cellIndex > 0) {
                    nestedParent.insertBefore(document.createTextNode(" "), nested);
                  }
                  while (nestedCell.firstChild) {
                    nestedParent.insertBefore(nestedCell.firstChild, nested);
                  }
                });
              });
              nestedParent.removeChild(nested);
            });
            if (created.childNodes.length === 0) created.textContent = cell.textContent ?? "";
            for (let dCol = 0; dCol < colspan; dCol += 1) {
              currentRow[column + dCol] =
                dCol === 0 ? created : document.createElement(isHeader ? "th" : "td");
              for (let dRow = 1; dRow < rowspan; dRow += 1) {
                const targetRow = gridRow(rowIndex + dRow);
                if (targetRow[column + dCol] === undefined) {
                  targetRow[column + dCol] = document.createElement("td");
                }
              }
            }
            column += colspan;
          }
          rowIndex += 1;
        }
        if (grid.length === 0) continue;
        const maxColumns = Math.max(1, ...grid.map((gridCells) => gridCells.length));
        const semantic = document.createElement("table");
        const thead = document.createElement("thead");
        const tbody = document.createElement("tbody");
        grid.forEach((gridCells, index) => {
          const tr = document.createElement("tr");
          for (let c = 0; c < maxColumns; c += 1) {
            tr.appendChild(gridCells[c] ?? document.createElement(index === 0 ? "th" : "td"));
          }
          (index === 0 ? thead : tbody).appendChild(tr);
        });
        semantic.appendChild(thead);
        if (tbody.childNodes.length > 0) semantic.appendChild(tbody);
        const parent = table.parentElement;
        if (parent) parent.replaceChild(semantic, table);
      }
    }
    function markdownFromBestCandidate(): string {
      const proseMetric = (root: PageElementLike): number => {
        let total = 0;
        for (const selector of ["p", "pre"]) {
          for (const part of root.querySelectorAll(selector)) {
            total += (part.textContent ?? "").trim().length;
          }
        }
        return total;
      };
      let best: PageElementLike | null = null;
      let bestScore = 0;
      for (const element of document.querySelectorAll(
        "main, article, [role='main'], section, div",
      )) {
        const candidate: PageElementLike = element;
        const score = proseMetric(candidate);
        if (score > bestScore) {
          bestScore = score;
          best = candidate;
        }
      }
      if (!best || bestScore < 500) return "";
      let descended = true;
      while (descended) {
        descended = false;
        const currentMetric = proseMetric(best);
        if (currentMetric <= 0) break;
        for (const child of best.children) {
          if (proseMetric(child) >= currentMetric * 0.8) {
            best = child;
            descended = true;
            break;
          }
        }
      }
      for (const unwanted of best.querySelectorAll(
        "nav, footer, aside, form, button, script, style, [aria-hidden='true']",
      )) {
        unwanted.remove();
      }
      const html = best.outerHTML || best.innerHTML;
      if (!html) return "";
      return truncateMarkdown(normalizeMarkdown(turndown.turndown(html)), maxChars);
    }
    function stripBoilerplate(): void {
      document
        .querySelectorAll("[hidden]")
        .forEach((element: { removeAttribute(name: string): void }) => {
          element.removeAttribute("hidden");
        });
      document
        .querySelectorAll("[aria-hidden]")
        .forEach((element: { removeAttribute(name: string): void }) => {
          element.removeAttribute("aria-hidden");
        });
      document
        .querySelectorAll('[class~="hidden"]')
        .forEach(
          (element: {
            getAttribute(name: string): string | null;
            setAttribute(name: string, value: string): void;
          }) => {
            const classes = (element.getAttribute("class") ?? "")
              .split(/\s+/)
              .filter((token) => token.length > 0 && token !== "hidden");
            element.setAttribute("class", classes.join(" "));
          },
        );
      document.querySelectorAll("nav, footer, button").forEach((element: { remove(): void }) => {
        element.remove();
      });
      document.querySelectorAll('[role="button"]').forEach((element: { remove(): void }) => {
        element.remove();
      });
      document.querySelectorAll(".noexcerpt").forEach((element: { remove(): void }) => {
        element.remove();
      });
      document
        .querySelectorAll("kbd")
        .forEach((kbd: { closest(selector: string): unknown; remove(): void }) => {
          if (!kbd.closest("p, li, td, th, pre, code, h1, h2, h3, h4, h5, h6, blockquote")) {
            kbd.remove();
          }
        });
      document
        .querySelectorAll("[aria-label]")
        .forEach((element: { getAttribute(name: string): string | null; remove(): void }) => {
          if ((element.getAttribute("aria-label") ?? "").toLowerCase().includes("breadcrumb")) {
            element.remove();
          }
        });
      document
        .querySelectorAll("a")
        .forEach(
          (anchor: {
            textContent: string | null;
            querySelector(selector: string): unknown;
            closest(selector: string): { remove(): void } | null;
            remove(): void;
          }) => {
            const anchorText = (anchor.textContent ?? "").trim();
            const hasImage = anchor.querySelector("img") !== null;
            if ((anchorText.length === 0 && !hasImage) || /^skip\b/i.test(anchorText)) {
              (anchor.closest("li") ?? anchor).remove();
            }
          },
        );
    }
    convertAriaTables();
    normalizeSemanticTables();
    stripBoilerplate();
    const sourceHasPre = document.querySelectorAll("pre").length > 0;
    const article = new Readability(document, {
      charThreshold: 0,
      keepClasses: false,
    }).parse();
    const readableMarkdown = article?.content
      ? truncateMarkdown(normalizeMarkdown(turndown.turndown(article.content)), maxChars)
      : "";
    const readableTextLength = (article?.textContent ?? "").trim().length;
    const readableHasPre = (article?.content ?? "").includes("<pre");
    const title = normalizeWhitespace(article?.title ?? "") || fallbackTitle;
    if (
      readableMarkdown.length > 0 &&
      readableTextLength >= 2000 &&
      (readableHasPre || !sourceHasPre)
    ) {
      return {
        title,
        markdown: readableMarkdown,
        text: normalizeWhitespace(article?.textContent ?? readableMarkdown),
      };
    }
    document = parseHTML(body).document;
    convertAriaTables();
    normalizeSemanticTables();
    stripBoilerplate();
    const candidateMarkdown = markdownFromBestCandidate();
    const flightMarkdown = markdownFromFlightPayload(body, maxChars);
    const bestFallbackMarkdown =
      candidateMarkdown.length >= flightMarkdown.length ? candidateMarkdown : flightMarkdown;
    if (bestFallbackMarkdown.length > readableMarkdown.length) {
      return { title, markdown: bestFallbackMarkdown, text: bestFallbackMarkdown };
    }
    if (readableMarkdown.length > 0) {
      return {
        title,
        markdown: readableMarkdown,
        text: normalizeWhitespace(article?.textContent ?? readableMarkdown),
      };
    }
  } catch {
    // Fall back to regex text extraction for malformed or unsupported DOM input.
  }

  const readable = extractReadableText(body, contentType, maxChars);
  return { title: fallbackTitle, markdown: readable, text: readable };
}
