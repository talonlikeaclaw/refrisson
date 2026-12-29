import {
  type Citation,
  type ConversationMessage,
  citationSchema,
  conversationMessageSchema,
} from "@refrisson/shared";
import { and, asc, desc, eq, inArray, lt } from "drizzle-orm";
import type { AppDatabase } from "./db/index.js";
import { messageSources, messages } from "./db/schema.js";

type MessageRow = typeof messages.$inferSelect;
type MessageSourceRow = typeof messageSources.$inferSelect;

export function conversationMessageFromRow(
  row: MessageRow,
  citations: Citation[] = [],
): ConversationMessage {
  return conversationMessageSchema.parse({
    id: row.id,
    conversationId: row.conversationId,
    role: row.role,
    content: row.content,
    status: row.status,
    model: row.model,
    sequence: row.sequence,
    citations,
    feedback: row.feedback,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export function citationFromSourceRow(row: MessageSourceRow): Citation | null {
  const parsed = citationSchema.safeParse({
    id: row.refId ?? `source-${row.position}`,
    index: Math.max(1, row.position),
    kind: row.kind,
    title: row.title,
    ...(row.meta ? { meta: row.meta } : {}),
    ...(row.snippet ? { snippet: row.snippet } : {}),
    ...(row.quote ? { quote: row.quote } : {}),
    ...(row.url ? { url: row.url } : {}),
    ...(row.contentHash ? { contentHash: row.contentHash } : {}),
    ...(row.excerptHash ? { excerptHash: row.excerptHash } : {}),
  });
  return parsed.success ? parsed.data : null;
}

export function loadCitationsForMessages(
  db: AppDatabase,
  userId: string,
  messageIds: string[],
): Map<string, Citation[]> {
  const byMessage = new Map<string, Citation[]>();
  if (messageIds.length === 0) return byMessage;
  const rows = db
    .select()
    .from(messageSources)
    .where(and(inArray(messageSources.messageId, messageIds), eq(messageSources.userId, userId)))
    .orderBy(asc(messageSources.position))
    .all();
  for (const row of rows) {
    const citation = citationFromSourceRow(row);
    if (!citation) continue;
    const list = byMessage.get(row.messageId) ?? [];
    list.push(citation);
    byMessage.set(row.messageId, list);
  }
  return byMessage;
}

export function encodeConversationCursor(row: { updatedAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({ u: row.updatedAt.toISOString(), i: row.id }),
    "utf8",
  ).toString("base64url");
}

export function decodeConversationCursor(value: string): { updatedAt: Date; id: string } | null {
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown;
    if (!decoded || typeof decoded !== "object") return null;
    const record = decoded as Record<string, unknown>;
    if (typeof record.u !== "string" || typeof record.i !== "string" || record.i.length === 0) {
      return null;
    }
    const updatedAt = new Date(record.u);
    if (Number.isNaN(updatedAt.getTime())) return null;
    return { updatedAt, id: record.i };
  } catch {
    return null;
  }
}

export function loadConversationMessagePage(
  db: AppDatabase,
  userId: string,
  conversationId: string,
  query: { cursor?: number; limit: number },
): { messages: ConversationMessage[]; nextCursor: string | null } {
  const filters = [eq(messages.conversationId, conversationId), eq(messages.userId, userId)];
  if (query.cursor !== undefined) {
    filters.push(lt(messages.sequence, query.cursor));
  }
  const rowsDesc = db
    .select()
    .from(messages)
    .where(and(...filters))
    .orderBy(desc(messages.sequence))
    .limit(query.limit + 1)
    .all();
  const hasMore = rowsDesc.length > query.limit;
  const pageDesc = rowsDesc.slice(0, query.limit);
  const oldestPageMessage = pageDesc[pageDesc.length - 1];
  const nextCursor = hasMore && oldestPageMessage ? String(oldestPageMessage.sequence) : null;
  const pageAsc = [...pageDesc].reverse();
  const citationsByMessage = loadCitationsForMessages(
    db,
    userId,
    pageAsc.map((row) => row.id),
  );
  return {
    messages: pageAsc.map((row) =>
      conversationMessageFromRow(row, citationsByMessage.get(row.id) ?? []),
    ),
    nextCursor,
  };
}
