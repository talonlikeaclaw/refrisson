export const PAGE_EXCERPT_MAX_CHARS = 2000;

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
