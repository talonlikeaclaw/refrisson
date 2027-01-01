import type { Citation } from "@refrisson/shared";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

export interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

interface MarkerReplacement {
  start: number;
  end: number;
  text: string;
}

interface CollectedMarkers {
  replacements: MarkerReplacement[];
  usedIndexes: Set<number>;
  hasSourcesHeading: boolean;
}

const SKIPPED_ANCESTORS: Record<string, true> = {
  link: true,
  image: true,
  linkReference: true,
  imageReference: true,
  definition: true,
};

export function parseMarkdown(markdown: string): MdNode {
  return fromMarkdown(markdown, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  }) as unknown as MdNode;
}

function serializeDestination(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  return parsed
    .toString()
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/\\/g, "%5C")
    .replace(/\|/g, "%7C")
    .replace(/&/g, "&amp;");
}

function escapeTitle(title: string, index: number): string {
  const collapsed = title.replace(/\s+/g, " ").trim() || `Source ${index}`;
  return collapsed
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\*/g, "\\*")
    .replace(/_/g, "\\_")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/~/g, "\\~")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function descendantText(node: MdNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  return (node.children ?? []).map(descendantText).join("");
}

function collectMarkers(
  markdown: string,
  citationsByIndex: Map<number, Citation>,
): CollectedMarkers {
  const root = parseMarkdown(markdown);
  const replacements: MarkerReplacement[] = [];
  const usedIndexes = new Set<number>();
  let hasSourcesHeading = false;
  for (const child of root.children ?? []) {
    if (child.type !== "heading") continue;
    if (descendantText(child).replace(/\s+/g, " ").trim().toLowerCase() === "sources") {
      hasSourcesHeading = true;
    }
  }

  function walk(node: MdNode, skipped: boolean): void {
    const nodeSkipped = skipped || Boolean(SKIPPED_ANCESTORS[node.type]);
    if (node.type === "text" && !nodeSkipped) {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (typeof start === "number" && typeof end === "number" && end >= start) {
        const raw = markdown.slice(start, end);
        for (const match of raw.matchAll(/\[(\d+)\]/g)) {
          const digits = match[1] ?? "";
          const index = Number.parseInt(digits, 10);
          if (index <= 0 || String(index) !== digits) continue;
          let backslashes = 0;
          for (let i = match.index - 1; i >= 0 && raw[i] === "\\"; i -= 1) backslashes += 1;
          if (backslashes % 2 === 1) continue;
          const citation = citationsByIndex.get(index);
          if (!citation) continue;
          usedIndexes.add(index);
          const destination = serializeDestination(citation.url);
          if (!destination) continue;
          const matchStart = start + match.index;
          replacements.push({
            start: matchStart,
            end: matchStart + match[0].length,
            text: `[\\[${index}\\]](<${destination}>)`,
          });
        }
      }
    }
    for (const child of node.children ?? []) walk(child, nodeSkipped);
  }

  walk(root, false);
  return { replacements, usedIndexes, hasSourcesHeading };
}

const CITATION_ENTRY_PATTERN = /^\s{0,3}(?:-\s*)?(?:\*\*)?\[\\?\d+\\?\](?:\*\*)?(?:\s|[:.\-–—]|$)/;
const SOURCES_HEADING_PATTERN = /^\s{0,3}(?:#{1,6}\s*)?(?:Chat\s+)?Sources\s*:?\s*$/i;

function isCitationEntryLine(line: string): boolean {
  if (!CITATION_ENTRY_PATTERN.test(line)) return false;
  return (
    line.includes("**") ||
    line.includes("](") ||
    /https?:\/\//.test(line) ||
    /\(no link available\)\s*$/.test(line)
  );
}

// Models often append their own "Sources:" list to a proposed body. Strip that
// trailing block (and remember its indexes) so the canonical section appended
// below is the only one.
function stripTrailingSourceList(body: string): { body: string; indexes: Set<number> } {
  const lines = body.split("\n");
  let end = lines.length;
  while (end > 0 && lines[end - 1]?.trim() === "") end -= 1;
  let start = end;
  while (start > 0 && isCitationEntryLine(lines[start - 1] ?? "")) start -= 1;
  if (start === end) return { body, indexes: new Set() };
  if (start > 0 && SOURCES_HEADING_PATTERN.test(lines[start - 1] ?? "")) start -= 1;
  // A trailing block with no heading must follow other content to be a list.
  if (start === 0) return { body, indexes: new Set() };
  const indexes = new Set<number>();
  for (const line of lines.slice(start, end)) {
    const match = line.match(/\[\\?(\d+)\\?\]/);
    if (match?.[1]) indexes.add(Number(match[1]));
  }
  if (indexes.size === 0) return { body, indexes: new Set() };
  const stripped = lines.slice(0, start).join("\n").replace(/\n+$/u, "");
  return { body: stripped, indexes };
}

export function renderNoteSources(
  body: string,
  citations: readonly Citation[],
  originalReply?: string,
): string {
  if (citations.length === 0) return body;
  const citationsByIndex = new Map<number, Citation>();
  for (const citation of citations) {
    if (!citationsByIndex.has(citation.index)) citationsByIndex.set(citation.index, citation);
  }
  const stripped = stripTrailingSourceList(body);
  const effectiveBody = stripped.body;

  let collected: CollectedMarkers;
  try {
    collected = collectMarkers(effectiveBody, citationsByIndex);
  } catch {
    return body;
  }

  const usedIndexes = new Set(collected.usedIndexes);
  for (const index of stripped.indexes) {
    if (citationsByIndex.has(index)) usedIndexes.add(index);
  }
  if (originalReply !== undefined) {
    try {
      const original = collectMarkers(originalReply, citationsByIndex);
      for (const index of original.usedIndexes) usedIndexes.add(index);
    } catch {
      // Retention from the original reply is best-effort.
    }
  }

  if (usedIndexes.size === 0) return body;

  let replacedBody = effectiveBody;
  const sortedReplacements = [...collected.replacements].sort((a, b) => b.start - a.start);
  for (const replacement of sortedReplacements) {
    replacedBody =
      replacedBody.slice(0, replacement.start) +
      replacement.text +
      replacedBody.slice(replacement.end);
  }

  const rows = [...usedIndexes]
    .sort((a, b) => a - b)
    .map((index) => {
      const citation = citationsByIndex.get(index) as Citation;
      const title = escapeTitle(citation.title, index);
      const destination = serializeDestination(citation.url);
      return destination
        ? `- **[${index}]** [${title}](<${destination}>)`
        : `- **[${index}]** ${title} (no link available)`;
    });

  const heading = collected.hasSourcesHeading ? "Chat sources" : "Sources";
  const sectionBody = `## ${heading}\n\n${rows.join("\n")}`;
  const separator =
    replacedBody.length === 0
      ? ""
      : replacedBody.endsWith("\n\n")
        ? ""
        : replacedBody.endsWith("\n")
          ? "\n"
          : "\n\n";
  const joined = `${replacedBody}${separator}${sectionBody}\n`;
  const headingOffset = replacedBody.length + separator.length;

  try {
    const reparsed = parseMarkdown(joined);
    const headingParses = (reparsed.children ?? []).some(
      (child) =>
        child.type === "heading" &&
        child.position?.start.offset === headingOffset &&
        descendantText(child).replace(/\s+/g, " ").trim() === heading,
    );
    if (headingParses) return joined;
  } catch {
    return joined;
  }
  return `${sectionBody}\n\n${replacedBody}`;
}
