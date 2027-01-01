import {
  memoryProposalStatusSchema,
  type NoteProposalChanges,
  noteProposalChangesSchema,
  noteProposalStatusSchema,
  type PendingProposalCounts,
  type PendingProposalItem,
  type PendingProposalKind,
  pendingProposalCountsSchema,
  pendingProposalItemSchema,
  pendingProposalsQuerySchema,
  pendingProposalsResponseSchema,
  proposalActionSchema,
  type StoredMemoryProposal,
  type StoredNoteProposal,
  storedMemoryProposalSchema,
  storedNoteProposalSchema,
} from "@refrisson/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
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

function countPendingProposals(db: AppDatabase, userId: string): PendingProposalCounts {
  const memory = db
    .select({ value: sql<number>`count(*)` })
    .from(memoryProposals)
    .where(and(eq(memoryProposals.userId, userId), eq(memoryProposals.status, "pending")))
    .get();
  const note = db
    .select({ value: sql<number>`count(*)` })
    .from(noteProposals)
    .where(and(eq(noteProposals.userId, userId), eq(noteProposals.status, "pending")))
    .get();
  return pendingProposalCountsSchema.parse({
    memoryCount: memory?.value ?? 0,
    noteCount: note?.value ?? 0,
  });
}

function cursorCondition(
  createdAt: typeof memoryProposals.createdAt | typeof noteProposals.createdAt,
  id: typeof memoryProposals.id | typeof noteProposals.id,
  kind: PendingProposalKind,
  cursor: QueueCursorTuple,
) {
  const cursorSec = cursor.createdAt / 1000;
  if (kind === cursor.kind) {
    return sql`(${createdAt} < ${cursorSec} OR (${createdAt} = ${cursorSec} AND ${id} COLLATE BINARY > ${cursor.id}))`;
  }
  return kind > cursor.kind ? sql`${createdAt} <= ${cursorSec}` : sql`${createdAt} < ${cursorSec}`;
}

export function findPendingProposalEntry(
  db: AppDatabase,
  userId: string,
  kind: PendingProposalKind,
  id: string,
): PendingProposalQueueEntry | null {
  const row =
    kind === "memory"
      ? db.select().from(memoryProposals).where(eq(memoryProposals.id, id)).get()
      : db.select().from(noteProposals).where(eq(noteProposals.id, id)).get();
  if (row && row.userId !== userId) {
    throw new ProposalQueueError("FORBIDDEN", "Forbidden");
  }
  if (!row || row.userId !== userId || row.status !== "pending") return null;
  return kind === "memory"
    ? memoryEntry(row as MemoryProposalRow)
    : noteEntry(row as NoteProposalRow);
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
  const cursor = options.cursor !== undefined ? decodeCursor(options.cursor) : null;
  const counts = countPendingProposals(db, userId);
  const count =
    options.kind === "memory"
      ? counts.memoryCount
      : options.kind === "note"
        ? counts.noteCount
        : counts.memoryCount + counts.noteCount;
  const merged: Array<
    { kind: "memory"; row: MemoryProposalRow } | { kind: "note"; row: NoteProposalRow }
  > = [];
  let memoryRows: MemoryProposalRow[] = [];
  let noteRows: NoteProposalRow[] = [];
  if (options.kind === undefined || options.kind === "memory") {
    const conds = [
      eq(memoryProposals.userId, userId),
      eq(memoryProposals.status, "pending"),
      ...(options.conversationId !== undefined
        ? [eq(memoryProposals.conversationId, options.conversationId)]
        : []),
      ...(cursor
        ? [cursorCondition(memoryProposals.createdAt, memoryProposals.id, "memory", cursor)]
        : []),
    ];
    memoryRows = db
      .select()
      .from(memoryProposals)
      .where(and(...conds))
      .orderBy(sql.raw('"created_at" DESC'), asc(memoryProposals.id))
      .limit(options.limit + 1)
      .all();
  }
  if (options.kind === undefined || options.kind === "note") {
    const conds = [
      eq(noteProposals.userId, userId),
      eq(noteProposals.status, "pending"),
      ...(options.conversationId !== undefined
        ? [eq(noteProposals.conversationId, options.conversationId)]
        : []),
      ...(cursor
        ? [cursorCondition(noteProposals.createdAt, noteProposals.id, "note", cursor)]
        : []),
    ];
    noteRows = db
      .select()
      .from(noteProposals)
      .where(and(...conds))
      .orderBy(sql.raw('"created_at" DESC'), asc(noteProposals.id))
      .limit(options.limit + 1)
      .all();
  }
  let mi = 0;
  let ni = 0;
  while (mi < memoryRows.length || ni < noteRows.length) {
    const m = memoryRows[mi];
    const n = noteRows[ni];
    if (!n || (m && m.createdAt.getTime() >= n.createdAt.getTime())) {
      merged.push({ kind: "memory", row: m as MemoryProposalRow });
      mi += 1;
    } else {
      merged.push({ kind: "note", row: n });
      ni += 1;
    }
  }
  const hasMore = merged.length > options.limit;
  const pageRows = merged.slice(0, options.limit);
  const entries: PendingProposalQueueEntry[] = pageRows.map((entry) =>
    entry.kind === "memory" ? memoryEntry(entry.row) : noteEntry(entry.row),
  );
  const last = entries.at(-1);
  const nextCursor = hasMore && last ? encodeCursor(last) : null;
  const result: PendingProposalQueueResult = {
    count,
    memoryCount: counts.memoryCount,
    noteCount: counts.noteCount,
    entries,
    nextCursor,
  };
  if (options.kind !== undefined && options.id !== undefined) {
    result.requestedEntry = findPendingProposalEntry(db, userId, options.kind, options.id);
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

export function pendingProposalItemsForMessages(
  db: AppDatabase,
  userId: string,
  conversationId: string,
  messageIds: readonly string[],
): PendingProposalItem[] {
  if (messageIds.length === 0) return [];
  const memoryRows = db
    .select()
    .from(memoryProposals)
    .where(
      and(
        eq(memoryProposals.userId, userId),
        eq(memoryProposals.conversationId, conversationId),
        eq(memoryProposals.status, "pending"),
        inArray(memoryProposals.sourceMessageId, [...messageIds]),
      ),
    )
    .orderBy(sql.raw('"created_at" DESC'), asc(memoryProposals.id))
    .all();
  const noteRows = db
    .select()
    .from(noteProposals)
    .where(
      and(
        eq(noteProposals.userId, userId),
        eq(noteProposals.conversationId, conversationId),
        eq(noteProposals.status, "pending"),
        inArray(noteProposals.sourceMessageId, [...messageIds]),
      ),
    )
    .orderBy(sql.raw('"created_at" DESC'), asc(noteProposals.id))
    .all();
  const items: PendingProposalItem[] = [];
  let mi = 0;
  let ni = 0;
  while (mi < memoryRows.length || ni < noteRows.length) {
    const m = memoryRows[mi];
    const n = noteRows[ni];
    if (!n || (m && m.createdAt.getTime() >= n.createdAt.getTime())) {
      items.push(pendingProposalItemFromEntry(memoryEntry(m as MemoryProposalRow)));
      mi += 1;
    } else {
      items.push(pendingProposalItemFromEntry(noteEntry(n)));
      ni += 1;
    }
  }
  return items;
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
          memoryCount: result.memoryCount,
          noteCount: result.noteCount,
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

  app.get("/api/proposals/pending/counts", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    return c.json(
      pendingProposalCountsSchema.parse(countPendingProposals(options.db, userId)),
      200,
    );
  });
}
