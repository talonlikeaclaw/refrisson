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
