import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import {
  buildNoteReviewResponse,
  NOTE_BODY_MAX_CHARS,
  NOTE_REVIEW_DAYS,
  type Note,
  type NoteInboxItem,
  type NoteIngestInput,
  type NoteProposalAcceptInput,
  type NoteProposalChanges,
  type NoteProposalSnapshot,
  type NoteSummary,
  noteBacklinksResponseSchema,
  noteContradictionListResponseSchema,
  noteContradictionResolveInputSchema,
  noteContradictionResolveResponseSchema,
  noteContradictionSchema,
  noteCreateInputSchema,
  noteDeleteResponseSchema,
  noteDraftRequestSchema,
  noteDraftResponseSchema,
  noteExcerpt,
  noteIdSchema,
  noteInboxDeleteResponseSchema,
  noteInboxItemSchema,
  noteInboxListResponseSchema,
  noteInboxPromoteInputSchema,
  noteInboxPromoteResponseSchema,
  noteInboxSummarySchema,
  noteIngestInputSchema,
  noteListQuerySchema,
  noteListResponseSchema,
  noteProposalAcceptInputSchema,
  noteProposalAcceptResponseSchema,
  noteProposalChangesSchema,
  noteProposalDismissResponseSchema,
  noteProposalListResponseSchema,
  noteProposalStatusSchema,
  noteRelatedInputSchema,
  noteRelatedResponseSchema,
  noteReviewResponseSchema,
  noteSchema,
  noteSourceUrlSchema,
  noteSummaryFrom,
  noteUpdateInputSchema,
  proposalActionSchema,
  type StoredNoteProposal,
} from "@refrisson/shared";
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import { resolveAutoApprove } from "./auto-approval.js";
import type { CredentialConfig, UsageConfig } from "./config.js";
import { loadCitationsForMessages } from "./conversation-data.js";
import type { AppDatabase } from "./db/index.js";
import {
  auditEvents,
  conversations,
  messages,
  noteContradictions,
  noteInbox as noteInboxTable,
  noteProposals,
  notes as notesTable,
} from "./db/schema.js";
import { createKeyedMutex } from "./lock.js";
import {
  curateCapturedPage,
  draftChatNote,
  type NoteCurationContext,
  noteTitleFromText,
} from "./note-curation.js";
import {
  brokenLinkIssues,
  buildNoteTitleIndex,
  extractNoteLinks,
  findNoteBacklinks,
  findRelatedNotes,
} from "./note-links.js";
import { renderNoteSources } from "./note-sources.js";
import { type ExtractedPageContent, extractPageContent } from "./page-extract.js";
import type { ProviderCatalog } from "./provider-catalog.js";
import { SafeFetchError, type SafeFetchResult, safeFetch } from "./safe-fetch.js";
import { ensureAccountVault, writeVaultFile } from "./vault.js";
import type { PageFetcher } from "./web-tools.js";

export const NOTE_FORMAT = "refrisson-note-v1";
const NOTE_FILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.md$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function fetchErrorStatus(error: SafeFetchError): 400 | 502 | 504 {
  if (error.code === "TIMEOUT") return 504;
  if (
    error.code === "INVALID_URL" ||
    error.code === "BLOCKED_HOST" ||
    error.code === "BLOCKED_ADDRESS" ||
    error.code === "DNS_FAILED" ||
    error.code === "UNSUPPORTED_CONTENT_TYPE"
  ) {
    return 400;
  }
  return 502;
}

function hasUnbalancedFence(markdown: string): boolean {
  return (markdown.match(/```/g)?.length ?? 0) % 2 === 1;
}

function restoreArchivedLinks(markdown: string): string {
  return markdown
    .replace(/https:\/\/web\.archive\.org\/web\/\d+(?:[a-z]+_)?\//g, "")
    .replace(/\(\/web\/\d+(?:[a-z]+_)?\//g, "(");
}

async function extractViaArchive(
  fetchPage: PageFetcher,
  originalUrl: string,
  signal: AbortSignal,
): Promise<ExtractedPageContent | null> {
  const timestamps = [undefined, 2, 4, 6].map((yearsAgo) =>
    yearsAgo === undefined
      ? undefined
      : new Date(Date.now() - yearsAgo * 365 * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10)
          .replaceAll("-", ""),
  );
  let best: ExtractedPageContent | null = null;
  for (const timestamp of timestamps) {
    try {
      const availabilityUrl = `https://archive.org/wayback/available?url=${encodeURIComponent(originalUrl)}${timestamp ? `&timestamp=${timestamp}` : ""}`;
      const availability = await fetchPage(availabilityUrl, { signal });
      if (availability.status < 200 || availability.status >= 300) continue;
      const parsed: unknown = JSON.parse(availability.body);
      if (!parsed || typeof parsed !== "object" || !("archived_snapshots" in parsed)) continue;
      const snapshots = parsed.archived_snapshots;
      if (!snapshots || typeof snapshots !== "object" || !("closest" in snapshots)) continue;
      const closest = snapshots.closest;
      if (!closest || typeof closest !== "object" || !("url" in closest)) continue;
      if (typeof closest.url !== "string" || closest.url.length === 0) continue;
      const snapshotUrl = closest.url.replace(/^http:\/\//, "https://");
      const snapshot = await fetchPage(snapshotUrl, { signal });
      if (snapshot.status < 200 || snapshot.status >= 300) continue;
      const extracted = extractPageContent(
        snapshot.body,
        snapshot.contentType,
        NOTE_BODY_MAX_CHARS,
      );
      if (extracted.markdown.length === 0) continue;
      const restored: ExtractedPageContent = {
        title: extracted.title,
        markdown: restoreArchivedLinks(extracted.markdown),
        text: restoreArchivedLinks(extracted.text),
      };
      if (!best || restored.markdown.length > best.markdown.length) best = restored;
      if (restored.markdown.length >= 8000 && !hasUnbalancedFence(restored.markdown)) break;
    } catch {
      // Try the next snapshot.
    }
  }
  return best;
}

export class NoteFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoteFileError";
  }
}

function noteRelativePath(noteId: string): string {
  const parsedId = noteIdSchema.safeParse(noteId);
  if (!parsedId.success) throw new NoteFileError("Note ID is invalid");
  return path.join("notes", `${parsedId.data}.md`);
}

export function serializeNoteFile(note: Note): string {
  const parsed = noteSchema.parse(note);
  const header = [
    "---",
    `format: ${NOTE_FORMAT}`,
    `id: ${parsed.id}`,
    `title: ${parsed.title}`,
    `tags: ${parsed.tags.join(", ")}`,
    `source_url: ${parsed.sourceUrl ?? ""}`,
    `source_message_id: ${parsed.sourceMessageId ?? ""}`,
    `epistemic: ${parsed.epistemic ?? ""}`,
    `status: ${parsed.status}`,
    `review_by: ${parsed.reviewBy ?? ""}`,
    `created_at: ${parsed.createdAt}`,
    `updated_at: ${parsed.updatedAt}`,
    "---",
  ].join("\n");
  return `${header}\n\n${parsed.body}`;
}

export function parseNoteFile(content: string, expectedId?: string): Note {
  if (content.trim().length === 0) throw new NoteFileError("Note file is empty");
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") throw new NoteFileError("Note frontmatter is missing");
  const closeIndex = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (closeIndex < 1) throw new NoteFileError("Note frontmatter is not closed");

  const fields = new Map<string, string>();
  for (const line of lines.slice(1, closeIndex)) {
    if (line.trim().length === 0) continue;
    const separator = line.indexOf(":");
    if (separator < 1) throw new NoteFileError("Note frontmatter row is invalid");
    const key = line.slice(0, separator).trim();
    if (fields.has(key)) throw new NoteFileError("Note frontmatter has a duplicate field");
    fields.set(key, line.slice(separator + 1).trim());
  }
  if (fields.get("format") !== NOTE_FORMAT) {
    throw new NoteFileError("Note file format is not supported");
  }

  const bodyLines = lines.slice(closeIndex + 1);
  if (bodyLines[0] === "") bodyLines.shift();
  const tagsText = fields.get("tags") ?? "";
  const tags = tagsText
    ? tagsText
        .split(",")
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0)
    : [];
  const parsed = noteSchema.safeParse({
    id: fields.get("id"),
    title: fields.get("title"),
    body: bodyLines.join("\n"),
    tags,
    sourceUrl: fields.get("source_url") || null,
    sourceMessageId: fields.get("source_message_id") || null,
    epistemic: fields.get("epistemic") || null,
    status: fields.get("status") || "active",
    reviewBy: fields.get("review_by") || null,
    createdAt: fields.get("created_at"),
    updatedAt: fields.get("updated_at"),
  });
  if (!parsed.success) throw new NoteFileError("Note file is invalid");
  if (expectedId !== undefined && parsed.data.id !== expectedId) {
    throw new NoteFileError("Note file ID does not match file name");
  }
  return parsed.data;
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function readNotes(vaultRoot: string, userId: string): Promise<Note[]> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const directory = path.join(vault, "notes");
  const entries = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && NOTE_FILE_NAME_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const notes: Note[] = [];
  for (const name of entries) {
    const content = await readFile(path.join(directory, name), "utf8");
    notes.push(parseNoteFile(content, name.slice(0, -3)));
  }
  return notes;
}

export async function readNote(
  vaultRoot: string,
  userId: string,
  noteId: string,
): Promise<Note | null> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const relativePath = noteRelativePath(noteId);
  const target = path.join(vault, relativePath);
  try {
    const stat = await lstat(target);
    if (stat.isSymbolicLink()) throw new NoteFileError("Note file is a symlink");
    if (!stat.isFile()) throw new NoteFileError("Note path is not a file");
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  const content = await readFile(target, "utf8");
  return parseNoteFile(content, noteId);
}

export async function writeNoteFile(vaultRoot: string, userId: string, note: Note): Promise<void> {
  await writeVaultFile(vaultRoot, userId, noteRelativePath(note.id), serializeNoteFile(note));
}

export async function removeNoteFile(
  vaultRoot: string,
  userId: string,
  noteId: string,
): Promise<void> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const target = path.join(vault, noteRelativePath(noteId));
  try {
    const stat = await lstat(target);
    if (stat.isSymbolicLink()) throw new NoteFileError("Note file is a symlink");
    if (!stat.isFile()) throw new NoteFileError("Note path is not a file");
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  await unlink(target);
}

export function syncNoteIndex(db: AppDatabase, userId: string, notes: readonly Note[]): void {
  db.transaction((tx) => {
    const ids = notes.map((note) => note.id);
    if (ids.length === 0) {
      tx.delete(notesTable).where(eq(notesTable.userId, userId)).run();
      return;
    }
    tx.delete(notesTable)
      .where(and(eq(notesTable.userId, userId), notInArray(notesTable.id, ids)))
      .run();
    for (const note of notes) {
      const values = {
        id: note.id,
        userId,
        spaceId: null,
        title: note.title,
        body: note.body,
        tagsJson: JSON.stringify(note.tags),
        sourceUrl: note.sourceUrl,
        epistemic: note.epistemic,
        status: note.status,
        reviewBy: note.reviewBy ? new Date(note.reviewBy) : null,
        createdAt: new Date(note.createdAt),
        updatedAt: new Date(note.updatedAt),
      };
      tx.insert(notesTable)
        .values(values)
        .onConflictDoUpdate({ target: notesTable.id, set: values })
        .run();
    }
  });
}

function notePairFingerprint(left: Note, right: Note): string {
  const [first, second] = [left, right].sort((a, b) => a.id.localeCompare(b.id));
  return createHash("sha256")
    .update(JSON.stringify([first?.title, first?.body, second?.title, second?.body]))
    .digest("hex");
}

export function syncNoteContradictions(
  db: AppDatabase,
  userId: string,
  notes: readonly Note[],
  now: Date = new Date(),
): void {
  const conflicts = buildNoteReviewResponse(notes, now).reviews.filter(
    (review) => review.kind === "conflict",
  );
  const byId = new Map(notes.map((note) => [note.id, note]));
  db.transaction((tx) => {
    const existing = tx
      .select()
      .from(noteContradictions)
      .where(eq(noteContradictions.userId, userId))
      .all();
    const existingByPair = new Map(
      existing.map((row) => [`${row.leftNoteId}:${row.rightNoteId}`, row]),
    );
    const seen = new Set<string>();
    for (const review of conflicts) {
      const ids = review.notes.map((note) => note.id).sort();
      const leftNote = ids[0] ? byId.get(ids[0]) : undefined;
      const rightNote = ids[1] ? byId.get(ids[1]) : undefined;
      if (!leftNote || !rightNote) continue;
      const pairKey = `${leftNote.id}:${rightNote.id}`;
      seen.add(pairKey);
      const fingerprint = notePairFingerprint(leftNote, rightNote);
      const row = existingByPair.get(pairKey);
      if (!row) {
        tx.insert(noteContradictions)
          .values({
            id: randomUUID(),
            userId,
            spaceId: null,
            leftNoteId: leftNote.id,
            rightNoteId: rightNote.id,
            fingerprint,
            summary: review.summary,
            status: "open",
            resolvedAt: null,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      } else if (row.fingerprint !== fingerprint) {
        tx.update(noteContradictions)
          .set({
            fingerprint,
            summary: review.summary,
            status: "open",
            resolvedAt: null,
            updatedAt: now,
          })
          .where(eq(noteContradictions.id, row.id))
          .run();
      } else if (row.status === "open" && row.summary !== review.summary) {
        tx.update(noteContradictions)
          .set({ summary: review.summary, updatedAt: now })
          .where(eq(noteContradictions.id, row.id))
          .run();
      }
    }
    const removeIds = existing
      .filter((row) => !seen.has(`${row.leftNoteId}:${row.rightNoteId}`))
      .map((row) => row.id);
    if (removeIds.length > 0) {
      tx.delete(noteContradictions)
        .where(
          and(eq(noteContradictions.userId, userId), inArray(noteContradictions.id, removeIds)),
        )
        .run();
    }
  });
}

export async function rebuildNoteIndex(
  db: AppDatabase,
  vaultRoot: string,
  userId: string,
): Promise<Note[]> {
  const notes = await readNotes(vaultRoot, userId);
  syncNoteIndex(db, userId, notes);
  syncNoteContradictions(db, userId, notes);
  return notes;
}

type NoteInboxRow = typeof noteInboxTable.$inferSelect;
type NoteContradictionRow = typeof noteContradictions.$inferSelect;

export function parseTagsJson(tagsJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(tagsJson);
    return Array.isArray(parsed)
      ? parsed.filter((tag): tag is string => typeof tag === "string")
      : [];
  } catch {
    return [];
  }
}

function toStoredInboxItem(row: NoteInboxRow) {
  return noteInboxItemSchema.parse({
    id: row.id,
    title: row.title,
    body: row.body,
    tags: parseTagsJson(row.tagsJson),
    sourceUrl: row.sourceUrl,
    epistemic: row.epistemic,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function toInboxSummary(row: NoteInboxRow) {
  return noteInboxSummarySchema.parse({
    id: row.id,
    title: row.title,
    tags: parseTagsJson(row.tagsJson),
    excerpt: noteExcerpt(row.body),
    sourceUrl: row.sourceUrl,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function findOwnedNonIncognitoMessage(db: AppDatabase, userId: string, messageId: string) {
  const row = db
    .select({
      id: messages.id,
      role: messages.role,
      content: messages.content,
      status: messages.status,
      sequence: messages.sequence,
    })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(
      and(
        eq(messages.id, messageId),
        eq(conversations.userId, userId),
        eq(conversations.incognito, false),
      ),
    )
    .get();
  return row ?? null;
}

// A proposal made in a later turn ("save this as a note") points at that turn's
// reply, which may have no citations of its own; the cited reply being saved is
// an earlier assistant message in the same conversation.
function findLatestCitedAssistantMessage(
  db: AppDatabase,
  userId: string,
  conversationId: string,
  before: Date,
  excludeMessageId: string | null,
  beforeSequence: number | null,
) {
  const rows = db
    .select({
      id: messages.id,
      content: messages.content,
      status: messages.status,
      createdAt: messages.createdAt,
      sequence: messages.sequence,
    })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.role, "assistant"),
        eq(conversations.userId, userId),
        eq(conversations.incognito, false),
      ),
    )
    .orderBy(desc(messages.sequence))
    .limit(10)
    .all();
  for (const row of rows) {
    if (row.id === excludeMessageId) continue;
    if (row.status === "streaming") continue;
    if (
      beforeSequence !== null
        ? row.sequence >= beforeSequence
        : row.createdAt.getTime() > before.getTime()
    )
      continue;
    const citations = loadCitationsForMessages(db, userId, [row.id]).get(row.id) ?? [];
    if (citations.length > 0) return { ...row, citations };
  }
  return null;
}

export interface NoteRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  credentialConfig: CredentialConfig;
  usageConfig?: UsageConfig;
  catalog?: ProviderCatalog;
  vaultRoot: string;
  trustedOrigins: string[];
  fetchPage?: PageFetcher;
  now?: () => Date;
}

function hasTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

function errorResponse(c: Context, error: unknown): Response {
  if (error instanceof NoteFileError) {
    return c.json({ error: error.message, code: "NOTE_FILE_INVALID" }, 500);
  }
  return c.json({ error: "Note request failed" }, 500);
}

export const noteUserLock = createKeyedMutex<string>();

type NoteProposalRow = typeof noteProposals.$inferSelect;

function rowTags(row: NoteProposalRow): string[] {
  try {
    const parsed: unknown = JSON.parse(row.tagsJson);
    return Array.isArray(parsed)
      ? parsed.filter((tag): tag is string => typeof tag === "string")
      : [];
  } catch {
    return [];
  }
}

function parseProposalChanges(changesJson: string | null) {
  if (changesJson === null) return null;
  try {
    const parsed = noteProposalChangesSchema.safeParse(JSON.parse(changesJson));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function toStoredNoteProposal(row: NoteProposalRow) {
  const changes = parseProposalChanges(row.changesJson);
  return {
    id: row.id,
    action: proposalActionSchema.parse(row.action),
    ...(row.targetNoteId ? { targetNoteId: row.targetNoteId } : {}),
    ...(row.targetTitle ? { targetTitle: row.targetTitle } : {}),
    title: row.title,
    body: row.body,
    tags: rowTags(row),
    ...(changes?.changedFields !== undefined ? { changedFields: changes.changedFields } : {}),
    ...(changes?.noteStatus !== undefined ? { noteStatus: changes.noteStatus } : {}),
    ...(changes?.epistemic !== undefined ? { epistemic: changes.epistemic } : {}),
    ...(changes?.reviewBy !== undefined ? { reviewBy: changes.reviewBy } : {}),
    ...(row.reason ? { reason: row.reason } : {}),
    ...(row.sourceMessageId ? { sourceMessageId: row.sourceMessageId } : {}),
    status: noteProposalStatusSchema.parse(row.status),
    createdAt: row.createdAt.toISOString(),
  };
}

export type { StoredNoteProposal };

function findNoteProposal(db: AppDatabase, id: string): NoteProposalRow | undefined {
  return db.select().from(noteProposals).where(eq(noteProposals.id, id)).get();
}

function proposalStale(
  current: Note,
  row: NoteProposalRow,
  action: "create" | "update" | "delete" | "merge",
  changedContent: ReadonlySet<"title" | "body" | "tags">,
  changes: NoteProposalChanges | null,
): boolean {
  if (action === "create") return false;
  if (changes?.snapshot) {
    const snapshot: NoteProposalSnapshot = changes.snapshot;
    const tagsChanged =
      current.tags.length !== snapshot.tags.length ||
      current.tags.some((tag, index) => tag !== snapshot.tags[index]);
    if (action === "delete") {
      return (
        current.title !== snapshot.title ||
        current.body !== snapshot.body ||
        tagsChanged ||
        current.status !== snapshot.status ||
        current.epistemic !== snapshot.epistemic ||
        current.reviewBy !== snapshot.reviewBy
      );
    }
    if (action !== "update") return false;
    if (changedContent.has("title") && current.title !== snapshot.title) return true;
    if (changedContent.has("body") && current.body !== snapshot.body) return true;
    if (changedContent.has("tags") && tagsChanged) return true;
    if (changes.noteStatus !== undefined && current.status !== snapshot.status) return true;
    if (changes.epistemic !== undefined && current.epistemic !== snapshot.epistemic) return true;
    if (changes.reviewBy !== undefined && current.reviewBy !== snapshot.reviewBy) return true;
    return false;
  }
  return row.targetTitle !== null && current.title !== row.targetTitle;
}

function insertNoteAuditEvent(
  options: NoteRoutesOptions,
  now: () => Date,
  userId: string,
  action: string,
  targetType: string,
  targetId: string,
  metadataJson = "{}",
): string {
  const id = randomUUID();
  options.db
    .insert(auditEvents)
    .values({
      id,
      userId,
      action,
      targetType,
      targetId,
      metadataJson,
      createdAt: now(),
    })
    .run();
  return id;
}

function findStartedNoteApprovalAudits(
  options: NoteRoutesOptions,
  userId: string,
  proposalId: string,
) {
  const rows = options.db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.userId, userId),
        eq(auditEvents.action, "note.proposal_auto_approval_started"),
      ),
    )
    .orderBy(desc(auditEvents.createdAt))
    .all();
  return rows.filter((row) => {
    try {
      const metadata: unknown = JSON.parse(row.metadataJson);
      return (
        typeof metadata === "object" &&
        metadata !== null &&
        "proposalId" in metadata &&
        metadata.proposalId === proposalId
      );
    } catch {
      return false;
    }
  });
}

export type AcceptStoredNoteResult =
  | { ok: true; proposal: StoredNoteProposal; note: Note | null }
  | { ok: false; status: number; code?: string; error: string };

function noteAcceptFailure(error: unknown): AcceptStoredNoteResult {
  if (error instanceof NoteFileError) {
    return { ok: false, status: 500, code: "NOTE_FILE_INVALID", error: error.message };
  }
  return { ok: false, status: 500, error: "Note request failed" };
}

export async function acceptStoredNoteProposal(
  options: NoteRoutesOptions,
  args: {
    userId: string;
    proposalId: string;
    input: NoteProposalAcceptInput;
    mode: "manual" | "automatic";
    autoContext?: { conversationId: string; messageId: string };
  },
): Promise<AcceptStoredNoteResult> {
  const now = options.now ?? (() => new Date());
  const userId = args.userId;
  return noteUserLock(userId, async (): Promise<AcceptStoredNoteResult> => {
    const row = findNoteProposal(options.db, args.proposalId);
    if (!row) return { ok: false, status: 404, error: "Note proposal not found" };
    if (row.userId !== userId) return { ok: false, status: 403, error: "Forbidden" };
    if (row.status !== "pending") {
      return {
        ok: false,
        status: 409,
        code: "NOTE_PROPOSAL_RESOLVED",
        error: "Note proposal already resolved",
      };
    }

    const automatic = args.mode === "automatic";
    const input = automatic ? {} : args.input;
    const action = proposalActionSchema.parse(row.action);
    const changes = parseProposalChanges(row.changesJson);
    if (automatic) {
      if (action !== "create" && action !== "update") {
        return {
          ok: false,
          status: 409,
          code: "AUTO_APPROVAL_INELIGIBLE",
          error: "This proposal cannot be approved automatically.",
        };
      }
      if (action === "update" && changes === null) {
        return {
          ok: false,
          status: 409,
          code: "AUTO_APPROVAL_INELIGIBLE",
          error: "This proposal cannot be approved automatically.",
        };
      }
      if (!args.autoContext) {
        return {
          ok: false,
          status: 409,
          code: "AUTO_APPROVAL_INELIGIBLE",
          error: "This proposal cannot be approved automatically.",
        };
      }
      if (
        row.conversationId !== args.autoContext.conversationId ||
        row.sourceMessageId !== args.autoContext.messageId
      ) {
        return {
          ok: false,
          status: 409,
          code: "AUTO_APPROVAL_INELIGIBLE",
          error: "This proposal cannot be approved automatically.",
        };
      }
      const conversationRow = options.db
        .select({
          userId: conversations.userId,
          archivedAt: conversations.archivedAt,
          autoApproveProposals: conversations.autoApproveProposals,
        })
        .from(conversations)
        .where(eq(conversations.id, args.autoContext.conversationId))
        .get();
      if (
        !conversationRow ||
        conversationRow.userId !== userId ||
        conversationRow.archivedAt !== null ||
        !resolveAutoApprove(options.db, userId, conversationRow.autoApproveProposals)
      ) {
        return {
          ok: false,
          status: 409,
          code: "AUTO_APPROVAL_INELIGIBLE",
          error: "This proposal cannot be approved automatically.",
        };
      }
    }

    try {
      const existing = await readNotes(options.vaultRoot, userId);
      const timestamp = now().toISOString();
      const legacy = changes === null;
      const changedContent = new Set<"title" | "body" | "tags">(
        legacy ? (["title", "body", "tags"] as const) : (changes.changedFields ?? []),
      );
      let note: Note | null = null;
      let startedAuditId: string | null = null;
      let recoveredStartedAuditId: string | null = null;
      if (action === "create") {
        const sourceMessage = row.sourceMessageId
          ? findOwnedNonIncognitoMessage(options.db, userId, row.sourceMessageId)
          : null;
        let effectiveSourceId = automatic
          ? (row.sourceMessageId ?? null)
          : sourceMessage
            ? sourceMessage.id
            : null;
        let proposalBody = input.body ?? row.body;
        if (!automatic) {
          if (sourceMessage?.role === "assistant" && sourceMessage.status === "streaming") {
            return {
              ok: false,
              status: 409,
              code: "NOTE_SOURCE_STREAMING",
              error: "Wait for the reply to finish before saving the note.",
            };
          }
          if (sourceMessage === null || sourceMessage.role === "assistant") {
            let citations =
              sourceMessage?.role === "assistant"
                ? (loadCitationsForMessages(options.db, userId, [sourceMessage.id]).get(
                    sourceMessage.id,
                  ) ?? [])
                : [];
            let originalReply: string | undefined;
            if (citations.length === 0) {
              const fallback = findLatestCitedAssistantMessage(
                options.db,
                userId,
                row.conversationId,
                row.createdAt,
                sourceMessage?.id ?? null,
                sourceMessage?.sequence ?? null,
              );
              if (fallback) {
                citations = fallback.citations;
                originalReply = fallback.content;
                effectiveSourceId = fallback.id;
              }
            }
            if (citations.length > 0) {
              proposalBody = renderNoteSources(proposalBody, citations, originalReply);
              if (proposalBody.length > NOTE_BODY_MAX_CHARS) {
                return {
                  ok: false,
                  status: 400,
                  code: "NOTE_BODY_TOO_LONG",
                  error: "Shorten the note to leave room for its sources.",
                };
              }
            }
          }
        }
        const proposedEpistemic = changes?.epistemic;
        const proposedReviewBy = changes?.reviewBy;
        const effectiveTitle = input.title ?? row.title;
        const effectiveTags = input.tags ?? rowTags(row);
        const effectiveStatus = input.status ?? changes?.noteStatus ?? "active";
        const effectiveEpistemic =
          input.epistemic !== undefined
            ? input.epistemic
            : proposedEpistemic !== undefined
              ? proposedEpistemic
              : "assumption";
        const effectiveReviewBy =
          input.reviewBy !== undefined
            ? input.reviewBy
            : proposedReviewBy !== undefined
              ? proposedReviewBy
              : new Date(Date.parse(timestamp) + NOTE_REVIEW_DAYS * DAY_MS).toISOString();
        if (!automatic) {
          const statusDeterminable =
            input.status !== undefined || changes?.noteStatus !== undefined;
          const epistemicDeterminable =
            input.epistemic !== undefined || changes?.epistemic !== undefined;
          const reviewDeterminable =
            input.reviewBy !== undefined || changes?.reviewBy !== undefined;
          for (const event of findStartedNoteApprovalAudits(options, userId, row.id)) {
            const recovered = existing.find((item) => item.id === event.targetId);
            if (!recovered) continue;
            const tagsMatch =
              recovered.tags.length === effectiveTags.length &&
              recovered.tags.every((tag, index) => tag === effectiveTags[index]);
            const matches =
              recovered.title === effectiveTitle &&
              recovered.body === proposalBody &&
              tagsMatch &&
              (!statusDeterminable || recovered.status === effectiveStatus) &&
              (!epistemicDeterminable || recovered.epistemic === effectiveEpistemic) &&
              (!reviewDeterminable || recovered.reviewBy === effectiveReviewBy);
            if (!matches) {
              return {
                ok: false,
                status: 409,
                code: "NOTE_PROPOSAL_CONFLICT",
                error:
                  "This note already exists with different contents. Review it before continuing.",
              };
            }
            note = recovered;
            recoveredStartedAuditId = event.id;
            break;
          }
        }
        if (!note) {
          const noteId = randomUUID();
          const built = noteSchema.parse({
            id: noteId,
            title: effectiveTitle,
            body: proposalBody,
            tags: effectiveTags,
            sourceMessageId: effectiveSourceId,
            status: effectiveStatus,
            epistemic: effectiveEpistemic,
            reviewBy: effectiveReviewBy,
            createdAt: timestamp,
            updatedAt: timestamp,
          });
          if (automatic) {
            startedAuditId = insertNoteAuditEvent(
              options,
              now,
              userId,
              "note.proposal_auto_approval_started",
              "note",
              noteId,
              JSON.stringify({
                proposalId: row.id,
                action,
                conversationId: args.autoContext?.conversationId,
                messageId: args.autoContext?.messageId,
              }),
            );
          }
          await writeNoteFile(options.vaultRoot, userId, built);
          const nextNotes = [...existing, built];
          syncNoteIndex(options.db, userId, nextNotes);
          syncNoteContradictions(options.db, userId, nextNotes, now());
          note = built;
        }
      } else {
        if (!row.targetNoteId) return { ok: false, status: 404, error: "Note not found" };
        const current = existing.find((item) => item.id === row.targetNoteId);
        if (!current) return { ok: false, status: 404, error: "Note not found" };
        if (proposalStale(current, row, action, changedContent, changes)) {
          return {
            ok: false,
            status: 409,
            code: "NOTE_PROPOSAL_STALE",
            error:
              "This note changed after the proposal was created. Review it again before confirming.",
          };
        }
        if (action === "delete") {
          await removeNoteFile(options.vaultRoot, userId, current.id);
          const nextNotes = existing.filter((item) => item.id !== current.id);
          syncNoteIndex(options.db, userId, nextNotes);
          syncNoteContradictions(options.db, userId, nextNotes, now());
        } else {
          const proposedNoteStatus = changes?.noteStatus;
          const proposedEpistemic = changes?.epistemic;
          const proposedReviewBy = changes?.reviewBy;
          const updatedNote = noteSchema.parse({
            ...current,
            title:
              input.title !== undefined
                ? input.title
                : changedContent.has("title")
                  ? row.title
                  : current.title,
            body:
              input.body !== undefined
                ? input.body
                : changedContent.has("body")
                  ? row.body
                  : current.body,
            tags:
              input.tags !== undefined
                ? input.tags
                : changedContent.has("tags")
                  ? rowTags(row)
                  : current.tags,
            status:
              input.status !== undefined
                ? input.status
                : proposedNoteStatus !== undefined
                  ? proposedNoteStatus
                  : current.status,
            epistemic:
              input.epistemic !== undefined
                ? input.epistemic
                : proposedEpistemic !== undefined
                  ? proposedEpistemic
                  : current.epistemic,
            reviewBy:
              input.reviewBy !== undefined
                ? input.reviewBy
                : proposedReviewBy !== undefined
                  ? proposedReviewBy
                  : current.reviewBy,
            updatedAt: timestamp,
          });
          if (automatic) {
            startedAuditId = insertNoteAuditEvent(
              options,
              now,
              userId,
              "note.proposal_auto_approval_started",
              "note",
              current.id,
              JSON.stringify({
                proposalId: row.id,
                action,
                conversationId: args.autoContext?.conversationId,
                messageId: args.autoContext?.messageId,
              }),
            );
          }
          note = updatedNote;
          await writeNoteFile(options.vaultRoot, userId, updatedNote);
          const nextNotes = existing.map((item) => (item.id === current.id ? updatedNote : item));
          syncNoteIndex(options.db, userId, nextNotes);
          syncNoteContradictions(options.db, userId, nextNotes, now());
        }
      }
      options.db.transaction((tx) => {
        tx.update(noteProposals)
          .set({
            status: "accepted",
            ...(note
              ? {
                  title: note.title,
                  ...(action === "create" || changedContent.has("body") || input.body !== undefined
                    ? { body: note.body }
                    : {}),
                  ...(action === "create" || changedContent.has("tags") || input.tags !== undefined
                    ? { tagsJson: JSON.stringify(note.tags) }
                    : {}),
                }
              : {}),
            updatedAt: now(),
          })
          .where(eq(noteProposals.id, row.id))
          .run();
        if (automatic) {
          if (startedAuditId !== null) {
            tx.update(auditEvents)
              .set({ action: "note.proposal_auto_accepted" })
              .where(eq(auditEvents.id, startedAuditId))
              .run();
          }
        } else {
          tx.insert(auditEvents)
            .values({
              id: randomUUID(),
              userId,
              action: "note.proposal_accepted",
              targetType: "note_proposal",
              targetId: row.id,
              metadataJson: "{}",
              createdAt: now(),
            })
            .run();
          if (recoveredStartedAuditId !== null) {
            tx.update(auditEvents)
              .set({ action: "note.proposal_auto_accepted" })
              .where(eq(auditEvents.id, recoveredStartedAuditId))
              .run();
          }
        }
      });
      const updated = findNoteProposal(options.db, row.id);
      if (!updated) return { ok: false, status: 404, error: "Note proposal not found" };
      return { ok: true, proposal: toStoredNoteProposal(updated), note };
    } catch (error) {
      return noteAcceptFailure(error);
    }
  });
}

export class NoteCaptureError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "NoteCaptureError";
    this.code = code;
    this.status = status;
  }
}

function captureAbortedError(): NoteCaptureError {
  return new NoteCaptureError("ABORTED", "URL capture was aborted", 502);
}

async function saveNoteInboxItem(
  context: NoteCurationContext,
  input: { title: string; body: string; tags: string[]; sourceUrl: string | null },
  options: { checkAborted?: boolean } = {},
): Promise<NoteInboxItem> {
  return noteUserLock(context.userId, async () => {
    if (options.checkAborted && context.signal?.aborted) throw captureAbortedError();
    const timestamp = (context.now ?? (() => new Date()))();
    const timestampIso = timestamp.toISOString();
    const item = noteInboxItemSchema.parse({
      id: randomUUID(),
      title: input.title,
      body: input.body,
      tags: input.tags,
      sourceUrl: input.sourceUrl,
      epistemic: null,
      createdAt: timestampIso,
      updatedAt: timestampIso,
    });
    context.db
      .insert(noteInboxTable)
      .values({
        id: item.id,
        userId: context.userId,
        spaceId: null,
        title: item.title,
        body: item.body,
        tagsJson: JSON.stringify(item.tags),
        sourceUrl: item.sourceUrl,
        epistemic: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    return item;
  });
}

export async function captureUrlNote(
  context: NoteCurationContext & { fetchPage: PageFetcher },
  input: Extract<NoteIngestInput, { kind: "url" }>,
): Promise<NoteInboxItem> {
  if (context.signal?.aborted) throw captureAbortedError();
  let page: SafeFetchResult;
  try {
    page = await context.fetchPage(input.url, { signal: context.signal });
  } catch (error) {
    if (error instanceof SafeFetchError) {
      throw new NoteCaptureError(error.code, error.message, fetchErrorStatus(error));
    }
    if (context.signal?.aborted) throw captureAbortedError();
    throw new NoteCaptureError("NOTE_INGEST_FAILED", "URL capture failed", 502);
  }
  if (page.status < 200 || page.status >= 300) {
    throw new NoteCaptureError("HTTP_ERROR", `Fetch failed with HTTP ${page.status}`, 502);
  }
  const parsedSourceUrl = noteSourceUrlSchema.safeParse(page.url);
  if (!parsedSourceUrl.success) {
    throw new NoteCaptureError("NOTE_INGEST_SOURCE_INVALID", "Page URL is invalid", 502);
  }
  let extracted = extractPageContent(page.body, page.contentType, NOTE_BODY_MAX_CHARS);
  if (extracted.markdown.length === 0) {
    throw new NoteCaptureError(
      "NOTE_INGEST_EMPTY",
      "No readable text could be extracted from this page",
      422,
    );
  }
  if (extracted.markdown.length < 2000 || hasUnbalancedFence(extracted.markdown)) {
    const signal = context.signal ?? new AbortController().signal;
    const archived = await extractViaArchive(context.fetchPage, parsedSourceUrl.data, signal);
    if (archived && archived.markdown.length > extracted.markdown.length) {
      extracted = archived;
    }
  }
  if (context.signal?.aborted) throw captureAbortedError();
  const hostname = new URL(parsedSourceUrl.data).hostname;
  const curated = await curateCapturedPage(context, {
    markdown: extracted.markdown,
    pageTitle: extracted.title,
    sourceUrl: parsedSourceUrl.data,
    hostname,
    requestedTitle: input.title,
  });
  return saveNoteInboxItem(
    context,
    { title: curated.title, body: curated.body, tags: input.tags, sourceUrl: parsedSourceUrl.data },
    { checkAborted: true },
  );
}

export function registerNoteRoutes(app: Hono, options: NoteRoutesOptions): void {
  const now = options.now ?? (() => new Date());
  const withUserLock = noteUserLock;
  const fetchPage: PageFetcher =
    options.fetchPage ?? ((url, fetchOptions) => safeFetch(url, { signal: fetchOptions?.signal }));

  async function requireUserId(c: Context): Promise<string | null> {
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    return session?.user.id ?? null;
  }

  function rejectUntrustedOrigin(c: Context): Response | null {
    if (!hasTrustedOrigin(c.req.header("origin"), options.trustedOrigins)) {
      return c.json({ error: "Invalid origin" }, 403);
    }
    return null;
  }

  function noteIdFrom(c: Context): string | null {
    const parsed = noteIdSchema.safeParse(c.req.param("id"));
    return parsed.success ? parsed.data : null;
  }

  function ownershipError(c: Context, userId: string, noteId: string): Response | null {
    const indexed = options.db
      .select({ userId: notesTable.userId })
      .from(notesTable)
      .where(eq(notesTable.id, noteId))
      .get();
    if (indexed && indexed.userId !== userId) {
      return c.json({ error: "Forbidden" }, 403);
    }
    return null;
  }

  function proposalOwnershipError(
    c: Context,
    userId: string,
    row: NoteProposalRow | undefined,
  ): Response | null {
    if (!row) return c.json({ error: "Note proposal not found" }, 404);
    if (row.userId !== userId) return c.json({ error: "Forbidden" }, 403);
    return null;
  }

  function writeProposalAudit(userId: string, action: string, proposalId: string): void {
    writeNoteAudit(userId, action, "note_proposal", proposalId);
  }

  function writeNoteAudit(
    userId: string,
    action: string,
    targetType: string,
    targetId: string,
  ): void {
    insertNoteAuditEvent(options, now, userId, action, targetType, targetId);
  }

  function noteSummaries(notes: readonly Note[]): Map<string, NoteSummary> {
    return new Map(notes.map((note) => [note.id, noteSummaryFrom(note)]));
  }

  function toStoredContradiction(row: NoteContradictionRow, notesById: Map<string, NoteSummary>) {
    const left = notesById.get(row.leftNoteId);
    const right = notesById.get(row.rightNoteId);
    if (!left || !right) return null;
    return noteContradictionSchema.parse({
      id: row.id,
      status: row.status,
      left,
      right,
      summary: row.summary,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    });
  }

  app.get("/api/notes", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedQuery = noteListQuerySchema.safeParse(c.req.query());
    if (!parsedQuery.success) {
      return c.json(
        {
          error: "Invalid query",
          issues: parsedQuery.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    try {
      const query = parsedQuery.data.q?.toLowerCase();
      const tag = parsedQuery.data.tag;
      const status = parsedQuery.data.status;
      const epistemic = parsedQuery.data.epistemic;
      const notes = (await readNotes(options.vaultRoot, userId))
        .filter(
          (note) =>
            (!epistemic ||
              (epistemic === "none" ? note.epistemic === null : note.epistemic === epistemic)) &&
            (!status || note.status === status) &&
            (!tag || note.tags.includes(tag)) &&
            (!query ||
              note.title.toLowerCase().includes(query) ||
              note.body.toLowerCase().includes(query) ||
              note.tags.some((noteTag) => noteTag.includes(query))),
        )
        .sort(
          (left, right) =>
            right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id),
        );
      return c.json(
        noteListResponseSchema.parse({ notes: notes.map((note) => noteSummaryFrom(note)) }),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/notes/:id", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const noteId = noteIdFrom(c);
    if (!noteId) return c.json({ error: "Note not found" }, 404);
    const ownership = ownershipError(c, userId, noteId);
    if (ownership) return ownership;

    try {
      const note = await readNote(options.vaultRoot, userId, noteId);
      if (!note) return c.json({ error: "Note not found" }, 404);
      return c.json(noteSchema.parse(note), 200);
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/notes/:id/backlinks", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const noteId = noteIdFrom(c);
    if (!noteId) return c.json({ error: "Note not found" }, 404);
    const ownership = ownershipError(c, userId, noteId);
    if (ownership) return ownership;

    try {
      const note = await readNote(options.vaultRoot, userId, noteId);
      if (!note) return c.json({ error: "Note not found" }, 404);
      const notes = await readNotes(options.vaultRoot, userId);
      return c.json(
        noteBacklinksResponseSchema.parse({ backlinks: findNoteBacklinks(notes, noteId) }),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/notes/related", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteRelatedInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }
    if (parsed.data.noteId) {
      const ownership = ownershipError(c, userId, parsed.data.noteId);
      if (ownership) return ownership;
    }

    try {
      const notes = await readNotes(options.vaultRoot, userId);
      if (parsed.data.noteId && !notes.some((note) => note.id === parsed.data.noteId)) {
        return c.json({ error: "Note not found" }, 404);
      }
      const index = buildNoteTitleIndex(notes);
      return c.json(
        noteRelatedResponseSchema.parse({
          links: extractNoteLinks(parsed.data.body, index),
          related: findRelatedNotes({
            notes,
            noteId: parsed.data.noteId,
            title: parsed.data.title,
            tags: parsed.data.tags,
            body: parsed.data.body,
          }),
        }),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/note-reviews", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    try {
      const timestamp = now();
      const notes = await readNotes(options.vaultRoot, userId);
      syncNoteContradictions(options.db, userId, notes, timestamp);
      const resolvedRows = options.db
        .select()
        .from(noteContradictions)
        .where(
          and(eq(noteContradictions.userId, userId), eq(noteContradictions.status, "resolved")),
        )
        .all();
      const resolvedPairs = new Set(
        resolvedRows.map((row) => `${row.leftNoteId}:${row.rightNoteId}`),
      );
      const base = buildNoteReviewResponse(notes, timestamp, resolvedPairs);
      const titleIndex = buildNoteTitleIndex(notes);
      const summaries = noteSummaries(notes);
      const brokenLinkReviews = notes.flatMap((note) => {
        if (note.status === "archived") return [];
        const issues = brokenLinkIssues(note.body, titleIndex);
        const summary = summaries.get(note.id);
        if (issues.length === 0 || !summary) return [];
        return [
          {
            id: `broken-link:${note.id}`,
            kind: "broken-link" as const,
            notes: [summary],
            summary: "This note has links that need attention.",
            linkIssues: issues.slice(0, 50),
          },
        ];
      });
      const kindOrder: Record<string, number> = {
        conflict: 0,
        "broken-link": 1,
        duplicate: 2,
        stale: 3,
      };
      const reviews = [...base.reviews, ...brokenLinkReviews].sort(
        (left, right) =>
          (kindOrder[left.kind] ?? 99) - (kindOrder[right.kind] ?? 99) ||
          left.id.localeCompare(right.id),
      );
      return c.json(
        noteReviewResponseSchema.parse({
          generatedAt: base.generatedAt,
          weekOf: base.weekOf,
          counts: {
            ...base.counts,
            brokenLink: brokenLinkReviews.length,
            total: base.counts.total + brokenLinkReviews.length,
          },
          reviews,
        }),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/note-contradictions", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    try {
      const notes = await readNotes(options.vaultRoot, userId);
      syncNoteContradictions(options.db, userId, notes, now());
      const rows = options.db
        .select()
        .from(noteContradictions)
        .where(and(eq(noteContradictions.userId, userId), eq(noteContradictions.status, "open")))
        .orderBy(desc(noteContradictions.createdAt), desc(noteContradictions.id))
        .all();
      const notesById = noteSummaries(notes);
      const contradictions = rows
        .map((row) => toStoredContradiction(row, notesById))
        .filter((item): item is NonNullable<typeof item> => item !== null);
      return c.json(noteContradictionListResponseSchema.parse({ contradictions }), 200);
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/note-contradictions/:id/resolve", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const contradictionId = c.req.param("id");
    if (!contradictionId) return c.json({ error: "Contradiction not found" }, 404);

    let body: unknown = {};
    try {
      const text = await c.req.text();
      body = text.trim().length === 0 ? {} : JSON.parse(text);
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteContradictionResolveInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    return withUserLock(userId, async () => {
      const row = options.db
        .select()
        .from(noteContradictions)
        .where(eq(noteContradictions.id, contradictionId))
        .get();
      if (!row) return c.json({ error: "Contradiction not found" }, 404);
      if (row.userId !== userId) return c.json({ error: "Forbidden" }, 403);
      if (row.status !== "open") {
        return c.json(
          { error: "Contradiction already resolved", code: "NOTE_CONTRADICTION_RESOLVED" },
          409,
        );
      }
      const archiveNoteId = parsed.data.archiveNoteId ?? null;
      if (
        archiveNoteId !== null &&
        archiveNoteId !== row.leftNoteId &&
        archiveNoteId !== row.rightNoteId
      ) {
        return c.json({ error: "Archived note must be part of the contradiction" }, 400);
      }
      try {
        const timestamp = now();
        const notes = await readNotes(options.vaultRoot, userId);
        let nextNotes = notes;
        if (archiveNoteId) {
          const target = notes.find((note) => note.id === archiveNoteId);
          if (!target) return c.json({ error: "Note not found" }, 404);
          const archived = noteSchema.parse({
            ...target,
            status: "archived",
            updatedAt: timestamp.toISOString(),
          });
          await writeNoteFile(options.vaultRoot, userId, archived);
          nextNotes = notes.map((note) => (note.id === archiveNoteId ? archived : note));
          syncNoteIndex(options.db, userId, nextNotes);
          syncNoteContradictions(options.db, userId, nextNotes, timestamp);
        } else {
          options.db
            .update(noteContradictions)
            .set({ status: "resolved", resolvedAt: timestamp, updatedAt: timestamp })
            .where(eq(noteContradictions.id, row.id))
            .run();
        }
        writeNoteAudit(userId, "note.contradiction_resolved", "note_contradiction", row.id);
        const contradiction = toStoredContradiction(
          { ...row, status: "resolved", resolvedAt: timestamp, updatedAt: timestamp },
          noteSummaries(nextNotes),
        );
        if (!contradiction) return c.json({ error: "Contradiction not found" }, 404);
        return c.json(noteContradictionResolveResponseSchema.parse({ contradiction }), 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  function inboxRow(id: string): NoteInboxRow | undefined {
    return options.db.select().from(noteInboxTable).where(eq(noteInboxTable.id, id)).get();
  }

  function inboxOwnershipError(
    c: Context,
    userId: string,
    row: NoteInboxRow | undefined,
  ): Response | null {
    if (!row) return c.json({ error: "Inbox item not found" }, 404);
    if (row.userId !== userId) return c.json({ error: "Forbidden" }, 403);
    return null;
  }

  app.get("/api/note-inbox", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    try {
      const rows = options.db
        .select()
        .from(noteInboxTable)
        .where(eq(noteInboxTable.userId, userId))
        .orderBy(desc(noteInboxTable.createdAt), desc(noteInboxTable.id))
        .all();
      return c.json(
        noteInboxListResponseSchema.parse({ items: rows.map((row) => toInboxSummary(row)) }),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/note-inbox/:id", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const inboxId = noteIdFrom(c);
    if (!inboxId) return c.json({ error: "Inbox item not found" }, 404);
    const row = inboxRow(inboxId);
    const ownership = inboxOwnershipError(c, userId, row);
    if (ownership) return ownership;
    if (!row) return c.json({ error: "Inbox item not found" }, 404);
    return c.json(toStoredInboxItem(row), 200);
  });

  app.post("/api/note-inbox/:id/promote", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const inboxId = noteIdFrom(c);
    if (!inboxId) return c.json({ error: "Inbox item not found" }, 404);

    let body: unknown = {};
    try {
      const text = await c.req.text();
      body = text.trim().length === 0 ? {} : JSON.parse(text);
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteInboxPromoteInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    return withUserLock(userId, async () => {
      const row = inboxRow(inboxId);
      const ownership = inboxOwnershipError(c, userId, row);
      if (ownership) return ownership;
      if (!row) return c.json({ error: "Inbox item not found" }, 404);
      try {
        const existing = await readNotes(options.vaultRoot, userId);
        const timestamp = now().toISOString();
        const item = toStoredInboxItem(row);
        const note = noteSchema.parse({
          id: randomUUID(),
          title: parsed.data.title ?? item.title,
          body: parsed.data.body ?? item.body,
          tags: parsed.data.tags ?? item.tags,
          sourceUrl: item.sourceUrl,
          epistemic: parsed.data.epistemic === undefined ? item.epistemic : parsed.data.epistemic,
          status: "active",
          reviewBy: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        await writeNoteFile(options.vaultRoot, userId, note);
        const nextNotes = [...existing, note];
        syncNoteIndex(options.db, userId, nextNotes);
        syncNoteContradictions(options.db, userId, nextNotes, now());
        options.db.delete(noteInboxTable).where(eq(noteInboxTable.id, row.id)).run();
        writeNoteAudit(userId, "note.capture_promoted", "note", note.id);
        return c.json(noteInboxPromoteResponseSchema.parse({ note }), 201);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.delete("/api/note-inbox/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const inboxId = noteIdFrom(c);
    if (!inboxId) return c.json({ error: "Inbox item not found" }, 404);

    return withUserLock(userId, async () => {
      const row = inboxRow(inboxId);
      const ownership = inboxOwnershipError(c, userId, row);
      if (ownership) return ownership;
      if (!row) return c.json({ error: "Inbox item not found" }, 404);
      try {
        options.db.delete(noteInboxTable).where(eq(noteInboxTable.id, row.id)).run();
        writeNoteAudit(userId, "note.capture_discarded", "note_inbox", row.id);
        return c.json(noteInboxDeleteResponseSchema.parse({ ok: true }), 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.post("/api/notes/:id/review", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const noteId = noteIdFrom(c);
    if (!noteId) return c.json({ error: "Note not found" }, 404);
    const ownership = ownershipError(c, userId, noteId);
    if (ownership) return ownership;

    return withUserLock(userId, async () => {
      try {
        const notes = await readNotes(options.vaultRoot, userId);
        const current = notes.find((note) => note.id === noteId);
        if (!current) return c.json({ error: "Note not found" }, 404);
        const timestamp = now();
        const updated = noteSchema.parse({
          ...current,
          status: "active",
          reviewBy: new Date(timestamp.getTime() + NOTE_REVIEW_DAYS * DAY_MS).toISOString(),
          updatedAt: timestamp.toISOString(),
        });
        await writeNoteFile(options.vaultRoot, userId, updated);
        const nextNotes = notes.map((note) => (note.id === noteId ? updated : note));
        syncNoteIndex(options.db, userId, nextNotes);
        syncNoteContradictions(options.db, userId, nextNotes, timestamp);
        writeNoteAudit(userId, "note.reviewed", "note", noteId);
        return c.json(updated, 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.post("/api/notes", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteCreateInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const sourceMessage = parsed.data.sourceMessageId
      ? findOwnedNonIncognitoMessage(options.db, userId, parsed.data.sourceMessageId)
      : null;
    if (parsed.data.sourceMessageId && !sourceMessage) {
      return c.json({ error: "Source message not found" }, 400);
    }
    if (sourceMessage?.role === "assistant" && sourceMessage.status === "streaming") {
      return c.json(
        {
          error: "Wait for the reply to finish before saving the note.",
          code: "NOTE_SOURCE_STREAMING",
        },
        409,
      );
    }

    return withUserLock(userId, async () => {
      try {
        const existing = await readNotes(options.vaultRoot, userId);
        const timestamp = now().toISOString();
        let noteBody = parsed.data.body;
        if (sourceMessage?.role === "assistant") {
          const citations =
            loadCitationsForMessages(options.db, userId, [sourceMessage.id]).get(
              sourceMessage.id,
            ) ?? [];
          noteBody = renderNoteSources(parsed.data.body, citations, sourceMessage.content);
          if (noteBody.length > NOTE_BODY_MAX_CHARS) {
            return c.json(
              {
                error: "Shorten the note to leave room for its sources.",
                code: "NOTE_BODY_TOO_LONG",
              },
              400,
            );
          }
        }
        const note = noteSchema.parse({
          id: randomUUID(),
          title: parsed.data.title,
          body: noteBody,
          tags: parsed.data.tags,
          sourceMessageId: parsed.data.sourceMessageId ?? null,
          epistemic: parsed.data.epistemic,
          status: parsed.data.status,
          reviewBy: parsed.data.reviewBy,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        await writeNoteFile(options.vaultRoot, userId, note);
        const nextNotes = [...existing, note];
        syncNoteIndex(options.db, userId, nextNotes);
        syncNoteContradictions(options.db, userId, nextNotes, now());
        return c.json(note, 201);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.get("/api/note-proposals", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const statusParam = c.req.query("status");
    const status = noteProposalStatusSchema.safeParse(statusParam ?? "pending");
    if (!status.success) {
      return c.json({ error: "Invalid query" }, 400);
    }

    try {
      const rows = options.db
        .select()
        .from(noteProposals)
        .where(and(eq(noteProposals.userId, userId), eq(noteProposals.status, status.data)))
        .orderBy(desc(noteProposals.createdAt), desc(noteProposals.id))
        .limit(100)
        .all();
      return c.json(
        noteProposalListResponseSchema.parse({
          proposals: rows.map(toStoredNoteProposal),
        }),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/note-proposals/:id/accept", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const proposalId = c.req.param("id");
    if (!proposalId) return c.json({ error: "Note proposal not found" }, 404);

    let body: unknown = {};
    try {
      const text = await c.req.text();
      body = text.trim().length === 0 ? {} : JSON.parse(text);
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteProposalAcceptInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const result = await acceptStoredNoteProposal(options, {
      userId,
      proposalId,
      input: parsed.data,
      mode: "manual",
    });
    if (!result.ok) {
      return c.json(
        { error: result.error, ...(result.code ? { code: result.code } : {}) },
        result.status as 400 | 403 | 404 | 409 | 500,
      );
    }
    return c.json(
      noteProposalAcceptResponseSchema.parse({
        proposal: result.proposal,
        note: result.note,
      }),
      200,
    );
  });

  app.post("/api/note-proposals/:id/dismiss", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const proposalId = c.req.param("id");
    if (!proposalId) return c.json({ error: "Note proposal not found" }, 404);

    return withUserLock(userId, async () => {
      const row = findNoteProposal(options.db, proposalId);
      const ownership = proposalOwnershipError(c, userId, row);
      if (ownership) return ownership;
      if (!row) return c.json({ error: "Note proposal not found" }, 404);
      if (row.status !== "pending") {
        return c.json(
          { error: "Note proposal already resolved", code: "NOTE_PROPOSAL_RESOLVED" },
          409,
        );
      }
      options.db
        .update(noteProposals)
        .set({ status: "dismissed", updatedAt: now() })
        .where(eq(noteProposals.id, row.id))
        .run();
      writeProposalAudit(userId, "note.proposal_dismissed", row.id);
      const updated = findNoteProposal(options.db, row.id);
      if (!updated) return c.json({ error: "Note proposal not found" }, 404);
      return c.json(
        noteProposalDismissResponseSchema.parse({ proposal: toStoredNoteProposal(updated) }),
        200,
      );
    });
  });

  app.post("/api/notes/ingest", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteIngestInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const context: NoteCurationContext & { fetchPage: PageFetcher } = {
      db: options.db,
      credentialConfig: options.credentialConfig,
      usageConfig: options.usageConfig,
      catalog: options.catalog,
      vaultRoot: options.vaultRoot,
      userId,
      signal: c.req.raw.signal,
      now,
      fetchPage,
    };
    try {
      if (parsed.data.kind === "url") {
        const item = await captureUrlNote(context, parsed.data);
        return c.json(item, 201);
      }
      const item = await saveNoteInboxItem(context, {
        title: parsed.data.title ?? noteTitleFromText(parsed.data.text, "Captured note"),
        body: parsed.data.text,
        tags: parsed.data.tags,
        sourceUrl: null,
      });
      return c.json(item, 201);
    } catch (error) {
      if (error instanceof NoteCaptureError) {
        return c.json(
          { error: error.message, code: error.code },
          error.status as 400 | 422 | 502 | 504,
        );
      }
      return errorResponse(c, error);
    }
  });

  app.post("/api/notes/draft", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteDraftRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const draft = await draftChatNote(
      {
        db: options.db,
        credentialConfig: options.credentialConfig,
        usageConfig: options.usageConfig,
        catalog: options.catalog,
        vaultRoot: options.vaultRoot,
        userId,
        signal: c.req.raw.signal,
        now,
      },
      parsed.data.text,
    );
    return c.json(noteDraftResponseSchema.parse(draft), 200);
  });

  app.patch("/api/notes/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const noteId = noteIdFrom(c);
    if (!noteId) return c.json({ error: "Note not found" }, 404);
    const ownership = ownershipError(c, userId, noteId);
    if (ownership) return ownership;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteUpdateInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    return withUserLock(userId, async () => {
      try {
        const notes = await readNotes(options.vaultRoot, userId);
        const current = notes.find((note) => note.id === noteId);
        if (!current) return c.json({ error: "Note not found" }, 404);

        const title = parsed.data.title ?? current.title;
        const noteBody = parsed.data.body ?? current.body;
        const tags = parsed.data.tags ?? current.tags;
        const epistemic =
          parsed.data.epistemic === undefined ? current.epistemic : parsed.data.epistemic;
        const status = parsed.data.status ?? current.status;
        const reviewBy =
          parsed.data.reviewBy === undefined ? current.reviewBy : parsed.data.reviewBy;
        if (
          title === current.title &&
          noteBody === current.body &&
          tags === current.tags &&
          epistemic === current.epistemic &&
          status === current.status &&
          reviewBy === current.reviewBy
        ) {
          return c.json(current, 200);
        }

        const updated = noteSchema.parse({
          ...current,
          title,
          body: noteBody,
          tags,
          epistemic,
          status,
          reviewBy,
          updatedAt: now().toISOString(),
        });
        await writeNoteFile(options.vaultRoot, userId, updated);
        const nextNotes = notes.map((note) => (note.id === noteId ? updated : note));
        syncNoteIndex(options.db, userId, nextNotes);
        syncNoteContradictions(options.db, userId, nextNotes, now());
        return c.json(updated, 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.delete("/api/notes/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const noteId = noteIdFrom(c);
    if (!noteId) return c.json({ error: "Note not found" }, 404);
    const ownership = ownershipError(c, userId, noteId);
    if (ownership) return ownership;

    return withUserLock(userId, async () => {
      try {
        const notes = await readNotes(options.vaultRoot, userId);
        const current = notes.find((note) => note.id === noteId);
        if (!current) return c.json({ error: "Note not found" }, 404);
        await removeNoteFile(options.vaultRoot, userId, noteId);
        const nextNotes = notes.filter((note) => note.id !== noteId);
        syncNoteIndex(options.db, userId, nextNotes);
        syncNoteContradictions(options.db, userId, nextNotes, now());
        return c.json(noteDeleteResponseSchema.parse({ ok: true }), 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });
}
