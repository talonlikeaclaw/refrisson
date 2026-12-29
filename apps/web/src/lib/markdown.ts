export interface MarkdownNode {
  type?: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
}

export function citationIndexFromHref(href: string): number | null {
  const match = /^#citation-(\d+)$/.exec(href);
  if (!match) return null;
  const index = Number(match[1]);
  return Number.isInteger(index) && index > 0 ? index : null;
}

const CANONICAL_PROPOSAL_PATH = /^\/proposals\?kind=(?:memory|note)&id=[A-Za-z0-9._-]{1,128}$/;
const CANONICAL_CHAT_PATH =
  /^\/\?conversation=[A-Za-z0-9._-]{1,128}(?:&message=[A-Za-z0-9._-]{1,128})?$/;

export function canonicalAppPath(url: string): string | null {
  const trimmed = url.trim();
  if (CANONICAL_PROPOSAL_PATH.test(trimmed) || CANONICAL_CHAT_PATH.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function safeMarkdownUrl(url: string): string {
  const trimmed = url.trim();
  if (citationIndexFromHref(trimmed) !== null) return trimmed;
  if (canonicalAppPath(trimmed) !== null) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    ) {
      return parsed.toString();
    }
  } catch {
    // Reject relative or malformed URLs from untrusted model output.
  }
  return "";
}

export function expandCitationNodes(node: MarkdownNode): void {
  if (!node.children) return;
  const next: MarkdownNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string") {
      const parts = child.value.split(/(\[\d+\])/g);
      for (const part of parts) {
        if (!part) continue;
        const match = /^\[(\d+)\]$/.exec(part);
        if (match) {
          next.push({
            type: "link",
            url: `#citation-${match[1]}`,
            children: [{ type: "text", value: part }],
          });
        } else {
          next.push({ type: "text", value: part });
        }
      }
    } else {
      if (child.type !== "link") expandCitationNodes(child);
      next.push(child);
    }
  }
  node.children = next;
}

function splitTableRow(line: string): string[] | null {
  const row = line.trimEnd();
  if (!row.startsWith("|")) return null;
  const cells: string[] = [];
  let current = "";
  let backslashes = 0;
  let sawTrailingPipe = false;
  for (let index = 1; index < row.length; index += 1) {
    const char = row[index] as string;
    if (char === "\\") {
      backslashes += 1;
      current += char;
      sawTrailingPipe = false;
      continue;
    }
    if (char === "|" && backslashes % 2 === 0) {
      cells.push(current);
      current = "";
      sawTrailingPipe = true;
    } else {
      current += char;
      sawTrailingPipe = false;
    }
    backslashes = 0;
  }
  if (!sawTrailingPipe || current !== "") return null;
  return cells;
}

const DELIMITER_CELL = /^:?-{3,}:?$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

export function repairChatTableDelimiters(content: string): string {
  const parts = content.split(/(\r\n|\n|\r)/);
  const lines: Array<{ text: string; ending: string }> = [];
  for (let index = 0; index < parts.length; index += 1) {
    const ending = parts[index + 1] ?? "";
    lines.push({ text: parts[index] as string, ending });
    index += 1;
  }
  let changed = false;
  let fence: { char: string; length: number } | null = null;
  for (let index = 0; index + 2 < lines.length; index += 1) {
    const line = lines[index]?.text ?? "";
    const fenceMatch = FENCE_OPEN.exec(line);
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence.char === "`" ? "`" : "~"}{${fence.length},}\\s*$`);
      if (close.test(line)) fence = null;
      continue;
    }
    if (fenceMatch) {
      const marker = fenceMatch[1] as string;
      fence = { char: marker[0] as string, length: marker.length };
      continue;
    }
    const header = splitTableRow(line);
    if (!header || header.length < 2) continue;
    const delimiter = splitTableRow(lines[index + 1]?.text ?? "");
    const body = splitTableRow(lines[index + 2]?.text ?? "");
    if (!delimiter || !body) continue;
    if (body.length !== header.length || delimiter.length !== header.length + 1) continue;
    if (!delimiter.every((cell) => DELIMITER_CELL.test(cell.trim()))) continue;
    const kept = delimiter.slice(0, header.length);
    const target = lines[index + 1];
    if (!target) continue;
    target.text = `|${kept.join("|")}|`;
    changed = true;
    index += 2;
  }
  if (!changed) return content;
  return lines.map((line) => `${line.text}${line.ending}`).join("");
}
