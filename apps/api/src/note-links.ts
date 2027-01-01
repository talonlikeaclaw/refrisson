import type { NoteLinkOccurrence, NoteLinkTarget, NoteRelatedSuggestion } from "@refrisson/shared";
import { type MdNode, parseMarkdown } from "./note-sources.js";
import { isDistinctiveToken, tokenizeText } from "./retrieval.js";

export interface LinkableNote {
  id: string;
  title: string;
  tags: string[];
  status: string;
  body: string;
  updatedAt: string;
}

const SKIPPED_ANCESTORS: Record<string, true> = {
  link: true,
  image: true,
  linkReference: true,
  imageReference: true,
  definition: true,
  code: true,
  inlineCode: true,
  html: true,
};

export function normalizeNoteTitle(title: string): string {
  return title.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function buildNoteTitleIndex(
  notes: readonly Pick<LinkableNote, "id" | "title">[],
): Map<string, NoteLinkTarget[]> {
  const index = new Map<string, NoteLinkTarget[]>();
  for (const note of notes) {
    const key = normalizeNoteTitle(note.title);
    const existing = index.get(key);
    const target = { id: note.id, title: note.title };
    if (existing) existing.push(target);
    else index.set(key, [target]);
  }
  return index;
}

function resolveTitle(
  index: Map<string, NoteLinkTarget[]>,
  title: string,
): { target: NoteLinkTarget; issue: null } | { target: null; issue: "missing" | "ambiguous" } {
  const matches = index.get(normalizeNoteTitle(title)) ?? [];
  if (matches.length === 1) return { target: matches[0] as NoteLinkTarget, issue: null };
  return { target: null, issue: matches.length === 0 ? "missing" : "ambiguous" };
}

function decodeLinkTitle(raw: string): string {
  return raw.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
}

export function extractNoteLinks(
  body: string,
  index: Map<string, NoteLinkTarget[]>,
): NoteLinkOccurrence[] {
  if (!body.includes("[[")) return [];
  const occurrences: NoteLinkOccurrence[] = [];
  const root = parseMarkdown(body);

  function walk(node: MdNode, skipped: boolean): void {
    const nodeSkipped = skipped || Boolean(SKIPPED_ANCESTORS[node.type]);
    if (node.type === "text" && !nodeSkipped) {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (typeof start === "number" && typeof end === "number" && end >= start) {
        const raw = body.slice(start, end);
        for (const match of raw.matchAll(/\[\[((?:\\[\s\S]|[^[\]\n]){1,400}?)\]\]/g)) {
          let backslashes = 0;
          for (let i = match.index - 1; i >= 0 && raw[i] === "\\"; i -= 1) backslashes += 1;
          if (backslashes % 2 === 1) continue;
          const decoded = decodeLinkTitle(match[1] ?? "");
          const title = decoded.trim();
          if (title.length === 0 || title.length > 200 || /[\r\n]/.test(title)) continue;
          const resolved = resolveTitle(index, title);
          const matchStart = start + match.index;
          occurrences.push({
            start: matchStart,
            end: matchStart + match[0].length,
            title,
            target: resolved.target,
            issue: resolved.issue,
          });
        }
      }
    }
    for (const child of node.children ?? []) walk(child, nodeSkipped);
  }

  walk(root, false);
  return occurrences;
}

export function findNoteBacklinks(
  notes: readonly LinkableNote[],
  noteId: string,
): NoteLinkTarget[] {
  const index = buildNoteTitleIndex(notes);
  const byId = new Map<string, NoteLinkTarget>();
  for (const note of notes) {
    if (note.id === noteId || !note.body.includes("[[")) continue;
    const links = extractNoteLinks(note.body, index);
    if (links.some((link) => link.target?.id === noteId)) {
      byId.set(note.id, { id: note.id, title: note.title });
    }
  }
  return [...byId.values()].sort(
    (left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id),
  );
}

export interface BrokenLinkIssue {
  title: string;
  issue: "missing" | "ambiguous";
}

export function brokenLinkIssues(
  body: string,
  index: Map<string, NoteLinkTarget[]>,
): BrokenLinkIssue[] {
  const seen = new Map<string, BrokenLinkIssue>();
  for (const link of extractNoteLinks(body, index)) {
    if (link.issue === null) continue;
    const key = `${link.issue}:${normalizeNoteTitle(link.title)}`;
    if (!seen.has(key)) seen.set(key, { title: link.title, issue: link.issue });
  }
  return [...seen.values()];
}

const RELATED_BODY_TOKEN_LIMIT = 4000;
const RELATED_DRAFT_TOKEN_LIMIT = 32;

export function findRelatedNotes(input: {
  notes: readonly LinkableNote[];
  noteId?: string;
  title: string;
  tags: readonly string[];
  body: string;
}): NoteRelatedSuggestion[] {
  const index = buildNoteTitleIndex(input.notes);
  const draftLinks = extractNoteLinks(input.body, index);
  const linkedIds = new Set(draftLinks.flatMap((link) => (link.target ? [link.target.id] : [])));
  const draftTagSet = new Set(input.tags.map((tag) => tag.trim().toLowerCase()));
  const draftTokens = [
    ...new Set(tokenizeText(`${input.title} ${input.body.slice(0, RELATED_BODY_TOKEN_LIMIT)}`)),
  ].slice(0, RELATED_DRAFT_TOKEN_LIMIT);
  const candidates = input.notes.filter(
    (note) => note.status !== "archived" && note.id !== input.noteId && !linkedIds.has(note.id),
  );
  const candidateTokens = new Map<string, Set<string>>();
  const documentFrequency = new Map<string, number>();
  for (const candidate of candidates) {
    const tokens = new Set(
      tokenizeText(`${candidate.title} ${candidate.body.slice(0, RELATED_BODY_TOKEN_LIMIT)}`),
    );
    candidateTokens.set(candidate.id, tokens);
    for (const token of tokens) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }
  const ranked: Array<{
    suggestion: NoteRelatedSuggestion;
    sharedTagCount: number;
    overlap: number;
    updatedAt: string;
  }> = [];
  for (const candidate of candidates) {
    const sharedTags = candidate.tags.filter((tag) => draftTagSet.has(tag.trim().toLowerCase()));
    const tokens = candidateTokens.get(candidate.id) ?? new Set<string>();
    let overlap = 0;
    for (const token of draftTokens) {
      if (!tokens.has(token)) continue;
      if (isDistinctiveToken(documentFrequency.get(token) ?? 0, Math.max(1, candidates.length))) {
        overlap += 1;
      }
    }
    if (sharedTags.length === 0 && overlap < 2) continue;
    const titleMatches = index.get(normalizeNoteTitle(candidate.title)) ?? [];
    ranked.push({
      suggestion: {
        id: candidate.id,
        title: candidate.title,
        reason: sharedTags.length > 0 ? "shared-tags" : "content-overlap",
        tags: sharedTags,
        linkable: titleMatches.length === 1 && titleMatches[0]?.id === candidate.id,
      },
      sharedTagCount: sharedTags.length,
      overlap,
      updatedAt: candidate.updatedAt,
    });
  }
  ranked.sort(
    (left, right) =>
      right.sharedTagCount - left.sharedTagCount ||
      right.overlap - left.overlap ||
      right.updatedAt.localeCompare(left.updatedAt) ||
      left.suggestion.id.localeCompare(right.suggestion.id),
  );
  return ranked.slice(0, 3).map((entry) => entry.suggestion);
}
