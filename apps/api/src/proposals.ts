import {
  memoryProposalStatusSchema,
  type NoteProposalChanges,
  noteProposalChangesSchema,
  noteProposalStatusSchema,
  type PendingProposalItem,
  type PendingProposalKind,
  pendingProposalItemSchema,
  pendingProposalsQuerySchema,
  pendingProposalsResponseSchema,
  proposalActionSchema,
  type StoredMemoryProposal,
  type StoredNoteProposal,
  storedMemoryProposalSchema,
  storedNoteProposalSchema,
} from "@refrisson/shared";
import { and, eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { AppDatabase } from "./db/index.js";
import { conversations, memoryProposals, noteProposals } from "./db/schema.js";

type MemoryProposalRow = typeof memoryProposals.$inferSelect;
type NoteProposalRow = typeof noteProposals.$inferSelect;

export type PendingProposalQueueEntry =
  | {
      kind: "memory";
      conversationId: string;
      proposal: StoredMemoryProposal;
      createdAtMs: number;
    }
  | {
      kind: "note";
      conversationId: string;
      proposal: StoredNoteProposal;
      createdAtMs: number;
    };

export interface PendingProposalQueueResult {
  count: number;
  memoryCount: number;
  noteCount: number;
  entries: PendingProposalQueueEntry[];
  nextCursor: string | null;
  requestedEntry?: PendingProposalQueueEntry | null;
}

export class ProposalQueueError extends Error {
  readonly code: "INVALID_CURSOR" | "FORBIDDEN" | "NOT_FOUND" | "INCOGNITO";
  constructor(code: "INVALID_CURSOR" | "FORBIDDEN" | "NOT_FOUND" | "INCOGNITO", message: string) {
    super(message);
    this.name = "ProposalQueueError";
    this.code = code;
  }
}

interface QueueCursorTuple {
  createdAt: number;
  kind: PendingProposalKind;
  id: string;
}

function parseNoteChanges(changesJson: string | null): NoteProposalChanges | null {
  if (changesJson === null) return null;
  try {
    const parsed = noteProposalChangesSchema.safeParse(JSON.parse(changesJson));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function parseNoteTags(tagsJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(tagsJson);
    return Array.isArray(parsed)
      ? parsed.filter((tag): tag is string => typeof tag === "string")
      : [];
  } catch {
    return [];
  }
}

export function storedMemoryProposalFromRow(row: MemoryProposalRow): StoredMemoryProposal {
  return storedMemoryProposalSchema.parse({
    id: row.id,
    action: proposalActionSchema.parse(row.action),
    text: row.text,
    ...(row.previousText ? { previousText: row.previousText } : {}),
    ...(row.targetMemoryId ? { targetMemoryId: row.targetMemoryId } : {}),
    ...(row.secondaryMemoryId ? { secondaryMemoryId: row.secondaryMemoryId } : {}),
    ...(row.reason ? { reason: row.reason } : {}),
    ...(row.sourceMessageId ? { sourceMessageId: row.sourceMessageId } : {}),
    status: memoryProposalStatusSchema.parse(row.status),
    createdAt: row.createdAt.toISOString(),
  });
}

export function storedNoteProposalFromRow(row: NoteProposalRow): StoredNoteProposal {
  const changes = parseNoteChanges(row.changesJson);
  return storedNoteProposalSchema.parse({
    id: row.id,
    action: proposalActionSchema.parse(row.action),
    ...(row.targetNoteId ? { targetNoteId: row.targetNoteId } : {}),
    ...(row.targetTitle ? { targetTitle: row.targetTitle } : {}),
    title: row.title,
    body: row.body,
    tags: parseNoteTags(row.tagsJson),
    ...(changes?.changedFields !== undefined ? { changedFields: changes.changedFields } : {}),
    ...(changes?.noteStatus !== undefined ? { noteStatus: changes.noteStatus } : {}),
    ...(changes?.epistemic !== undefined ? { epistemic: changes.epistemic } : {}),
    ...(changes?.reviewBy !== undefined ? { reviewBy: changes.reviewBy } : {}),
    ...(row.reason ? { reason: row.reason } : {}),
    ...(row.sourceMessageId ? { sourceMessageId: row.sourceMessageId } : {}),
    status: noteProposalStatusSchema.parse(row.status),
    createdAt: row.createdAt.toISOString(),
  });
}

function encodeCursor(entry: PendingProposalQueueEntry): string {
  const tuple: QueueCursorTuple = {
    createdAt: entry.createdAtMs,
    kind: entry.kind,
    id: entry.proposal.id,
  };
  return Buffer.from(JSON.stringify(tuple), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): QueueCursorTuple {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") throw new Error("invalid");
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.createdAt !== "number" ||
      !Number.isInteger(record.createdAt) ||
      record.createdAt < 0 ||
      (record.kind !== "memory" && record.kind !== "note") ||
      typeof record.id !== "string" ||
      record.id.length === 0
    ) {
      throw new Error("invalid");
    }
    return {
      createdAt: record.createdAt,
      kind: record.kind,
      id: record.id,
    };
  } catch {
    throw new ProposalQueueError("INVALID_CURSOR", "Invalid proposal cursor");
  }
}

function compareQueueEntries(left: PendingProposalQueueEntry, right: QueueCursorTuple): number {
  if (left.createdAtMs !== right.createdAt) return right.createdAt - left.createdAtMs;
  if (left.kind !== right.kind) return left.kind < right.kind ? -1 : 1;
  if (left.proposal.id === right.id) return 0;
  return left.proposal.id < right.id ? -1 : 1;
}

function memoryEntry(row: MemoryProposalRow): PendingProposalQueueEntry {
  return {
    kind: "memory",
    conversationId: row.conversationId,
    proposal: storedMemoryProposalFromRow(row),
    createdAtMs: row.createdAt.getTime(),
  };
}

function noteEntry(row: NoteProposalRow): PendingProposalQueueEntry {
  return {
    kind: "note",
    conversationId: row.conversationId,
    proposal: storedNoteProposalFromRow(row),
    createdAtMs: row.createdAt.getTime(),
  };
}

export function pendingProposalQueue(
  db: AppDatabase,
  userId: string,
  options: {
    limit: number;
    cursor?: string;
    conversationId?: string;
    kind?: PendingProposalKind;
    id?: string;
  },
): PendingProposalQueueResult {
  const memoryRows = db
    .select()
    .from(memoryProposals)
    .where(and(eq(memoryProposals.userId, userId), eq(memoryProposals.status, "pending")))
    .all();
  const noteRows = db
    .select()
    .from(noteProposals)
    .where(and(eq(noteProposals.userId, userId), eq(noteProposals.status, "pending")))
    .all();
  const memoryCount = memoryRows.length;
  const noteCount = noteRows.length;
  let count = memoryCount + noteCount;
  let entries: PendingProposalQueueEntry[] = [
    ...memoryRows.map(memoryEntry),
    ...noteRows.map(noteEntry),
  ];
  entries.sort((left, right) => {
    if (left.createdAtMs !== right.createdAtMs) return right.createdAtMs - left.createdAtMs;
    if (left.kind !== right.kind) return left.kind < right.kind ? -1 : 1;
    return left.proposal.id.localeCompare(right.proposal.id);
  });
  if (options.kind !== undefined) {
    entries = entries.filter((entry) => entry.kind === options.kind);
    count = entries.length;
  }
  if (options.conversationId !== undefined) {
    entries = entries.filter((entry) => entry.conversationId === options.conversationId);
  }
  if (options.cursor !== undefined) {
    const tuple = decodeCursor(options.cursor);
    entries = entries.filter((entry) => compareQueueEntries(entry, tuple) > 0);
  }
  const page = entries.slice(0, options.limit);
  const hasMore = entries.length > options.limit;
  const last = page.at(-1);
  const nextCursor = hasMore && last ? encodeCursor(last) : null;
  const result: PendingProposalQueueResult = {
    count,
    memoryCount,
    noteCount,
    entries: page,
    nextCursor,
  };
  if (options.kind !== undefined && options.id !== undefined) {
    const row =
      options.kind === "memory"
        ? db.select().from(memoryProposals).where(eq(memoryProposals.id, options.id)).get()
        : db.select().from(noteProposals).where(eq(noteProposals.id, options.id)).get();
    if (row && row.userId !== userId) {
      throw new ProposalQueueError("FORBIDDEN", "Forbidden");
    }
    result.requestedEntry =
      row && row.userId === userId && row.status === "pending"
        ? options.kind === "memory"
          ? memoryEntry(row as MemoryProposalRow)
          : noteEntry(row as NoteProposalRow)
        : null;
  }
  return result;
}

export function pendingProposalItemFromEntry(
  entry: PendingProposalQueueEntry,
): PendingProposalItem {
  return pendingProposalItemSchema.parse({
    kind: entry.kind,
    conversationId: entry.conversationId,
    proposal: entry.proposal,
  });
}

export interface ProposalRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  now?: () => Date;
}

export function registerProposalRoutes(app: Hono, options: ProposalRoutesOptions): void {
  async function requireUserId(c: Context): Promise<string | null> {
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    return session?.user.id ?? null;
  }

  app.get("/api/proposals/pending", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const rawQuery: Record<string, string> = {};
    for (const key of ["limit", "cursor", "kind", "id", "conversationId"] as const) {
      const value = c.req.query(key);
      if (value !== undefined) rawQuery[key] = value;
    }
    const parsed = pendingProposalsQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid query",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }
    const query = parsed.data;
    try {
      if (query.conversationId !== undefined) {
        const conversation = options.db
          .select({ userId: conversations.userId, incognito: conversations.incognito })
          .from(conversations)
          .where(eq(conversations.id, query.conversationId))
          .get();
        if (!conversation) return c.json({ error: "Conversation not found" }, 404);
        if (conversation.userId !== userId) return c.json({ error: "Forbidden" }, 403);
        if (conversation.incognito) {
          return c.json({ error: "Incognito conversations have no proposals" }, 400);
        }
      }
      const result = pendingProposalQueue(options.db, userId, {
        limit: query.limit,
        ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
        ...(query.conversationId !== undefined ? { conversationId: query.conversationId } : {}),
        ...(query.kind !== undefined ? { kind: query.kind } : {}),
        ...(query.id !== undefined ? { id: query.id } : {}),
      });
      return c.json(
        pendingProposalsResponseSchema.parse({
          count: result.count,
          items: result.entries.map((entry) => pendingProposalItemFromEntry(entry)),
          nextCursor: result.nextCursor,
          ...(result.requestedEntry !== undefined
            ? {
                requestedItem:
                  result.requestedEntry === null
                    ? null
                    : pendingProposalItemFromEntry(result.requestedEntry),
              }
            : {}),
        }),
        200,
      );
    } catch (error) {
      if (error instanceof ProposalQueueError) {
        if (error.code === "INVALID_CURSOR") return c.json({ error: error.message }, 400);
        if (error.code === "FORBIDDEN") return c.json({ error: "Forbidden" }, 403);
        return c.json({ error: error.message }, 404);
      }
      return c.json({ error: "Proposal queue request failed" }, 500);
    }
  });
}
