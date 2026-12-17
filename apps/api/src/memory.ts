import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  type MemoryEntry,
  memoryCreateInputSchema,
  memoryEntrySchema,
  memoryListQuerySchema,
  memoryListResponseSchema,
  memoryStatusSchema,
  memoryTextSchema,
} from "@refrisson/shared";
import { and, eq, notInArray } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { AppDatabase } from "./db/index.js";
import { conversations, memoryIndex, messages } from "./db/schema.js";
import { ensureAccountVault, writeVaultFile } from "./vault.js";

export const MEMORY_FILE_PATH = "MEMORY.md";
export const MEMORY_FORMAT = "refrisson-memory-v1";
export const MEMORY_REVIEW_DAYS = 180;

const MEMORY_COLUMNS = [
  "id",
  "scope",
  "text",
  "source_conversation_id",
  "source_message_id",
  "created_at",
  "updated_at",
  "status",
  "confidence",
  "review_by",
  "privacy",
  "epistemic",
] as const;

const TABLE_SEPARATOR = `| ${MEMORY_COLUMNS.map(() => "---").join(" | ")} |`;
const DAY_MS = 24 * 60 * 60 * 1000;

export class MemoryFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemoryFileError";
  }
}

function escapeCell(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "\\n");
}

function unescapeCell(value: string): string {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "\\" && index + 1 < value.length) {
      const next = value[index + 1];
      if (next === "\\" || next === "|") {
        result += next;
        index += 1;
        continue;
      }
      if (next === "n") {
        result += "\n";
        index += 1;
        continue;
      }
    }
    result += char;
  }
  return result;
}

function splitRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) {
    throw new MemoryFileError("Memory table row must start and end with a pipe");
  }
  const body = trimmed.slice(1, -1);
  const cells: string[] = [];
  let current = "";
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === "\\" && index + 1 < body.length) {
      current += char + body[index + 1];
      index += 1;
      continue;
    }
    if (char === "|") {
      cells.push(unescapeCell(current.trim()));
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(unescapeCell(current.trim()));
  return cells;
}

function memoryRow(entry: MemoryEntry): string {
  const values = [
    entry.id,
    entry.scope,
    entry.text,
    entry.sourceConversationId ?? "",
    entry.sourceMessageId ?? "",
    entry.createdAt,
    entry.updatedAt,
    entry.status,
    String(entry.confidence),
    entry.reviewBy ?? "",
    entry.privacy,
    entry.epistemic ?? "",
  ];
  return `| ${values.map(escapeCell).join(" | ")} |`;
}

export function serializeMemoryFile(entries: readonly MemoryEntry[]): string {
  const lines = [
    "---",
    `format: ${MEMORY_FORMAT}`,
    "---",
    "",
    "# Memory",
    "",
    `| ${MEMORY_COLUMNS.join(" | ")} |`,
    TABLE_SEPARATOR,
    ...entries.map(memoryRow),
    "",
  ];
  return lines.join("\n");
}

function parseMemoryRow(line: string): MemoryEntry {
  const cells = splitRow(line);
  if (cells.length !== MEMORY_COLUMNS.length) {
    throw new MemoryFileError("Memory table row has the wrong number of columns");
  }
  const [
    id,
    scope,
    text,
    sourceConversationId,
    sourceMessageId,
    createdAt,
    updatedAt,
    status,
    confidenceText,
    reviewBy,
    privacy,
    epistemic,
  ] = cells;
  const confidence = Number(confidenceText);
  if (!Number.isFinite(confidence)) {
    throw new MemoryFileError("Memory confidence must be a number");
  }
  let normalizedText: string;
  try {
    normalizedText = memoryTextSchema.parse(text ?? "");
  } catch {
    throw new MemoryFileError("Memory text is invalid");
  }
  const parsed = memoryEntrySchema.safeParse({
    id,
    scope,
    text: normalizedText,
    sourceConversationId: sourceConversationId || null,
    sourceMessageId: sourceMessageId || null,
    status: memoryStatusSchema.safeParse(status).success ? status : "",
    confidence,
    reviewBy: reviewBy || null,
    privacy,
    epistemic: epistemic || null,
    filePath: MEMORY_FILE_PATH,
    createdAt,
    updatedAt,
  });
  if (!parsed.success) {
    throw new MemoryFileError("Memory table row is invalid");
  }
  return parsed.data;
}

export function parseMemoryFile(content: string): MemoryEntry[] {
  if (content.trim().length === 0) return [];

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let index = 0;

  if (lines[0]?.trim() === "---") {
    const closeIndex = lines.findIndex((line, lineIndex) => lineIndex > 0 && line.trim() === "---");
    if (closeIndex < 1) throw new MemoryFileError("Memory frontmatter is not closed");
    const formatLine = lines
      .slice(1, closeIndex)
      .map((line) => line.trim())
      .find((line) => line.startsWith("format:"));
    if (formatLine && formatLine.slice("format:".length).trim() !== MEMORY_FORMAT) {
      throw new MemoryFileError("Memory file format is not supported");
    }
    index = closeIndex + 1;
  }

  const headerIndex = lines.findIndex((line, lineIndex) => {
    if (lineIndex < index) return false;
    const trimmed = line.trim();
    return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.includes("id");
  });
  if (headerIndex < 0) {
    throw new MemoryFileError("Memory file has content but no memory table");
  }

  const header = splitRow(lines[headerIndex] ?? "");
  if (header.join(",") !== MEMORY_COLUMNS.join(",")) {
    throw new MemoryFileError("Memory table header is not supported");
  }

  const separator = lines[headerIndex + 1];
  if (!separator || !/^\|\s*-{3}/.test(separator.trim())) {
    throw new MemoryFileError("Memory table separator is missing");
  }

  const entries: MemoryEntry[] = [];
  const seen = new Set<string>();
  for (let rowIndex = headerIndex + 2; rowIndex < lines.length; rowIndex += 1) {
    const line = lines[rowIndex] ?? "";
    if (line.trim().length === 0) break;
    if (!line.trim().startsWith("|")) {
      throw new MemoryFileError("Unexpected content after the memory table");
    }
    const entry = parseMemoryRow(line);
    if (seen.has(entry.id)) {
      throw new MemoryFileError("Memory file contains a duplicate entry ID");
    }
    seen.add(entry.id);
    entries.push(entry);
  }

  return entries;
}

export async function readMemories(vaultRoot: string, userId: string): Promise<MemoryEntry[]> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const content = await readFile(path.join(vault, MEMORY_FILE_PATH), "utf8");
  return parseMemoryFile(content);
}

export function resolveIndexSource(
  db: AppDatabase,
  userId: string,
  entry: Pick<MemoryEntry, "sourceConversationId" | "sourceMessageId">,
): { sourceConversationId: string | null; sourceMessageId: string | null } {
  let sourceConversationId = entry.sourceConversationId;
  let sourceMessageId = entry.sourceMessageId;
  if (sourceConversationId) {
    const conversation = db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, sourceConversationId), eq(conversations.userId, userId)))
      .get();
    if (!conversation) sourceConversationId = null;
  }
  if (sourceMessageId) {
    const message = db
      .select({ id: messages.id, conversationId: messages.conversationId })
      .from(messages)
      .where(and(eq(messages.id, sourceMessageId), eq(messages.userId, userId)))
      .get();
    if (!message || (sourceConversationId && message.conversationId !== sourceConversationId)) {
      sourceMessageId = null;
    } else if (!sourceConversationId) {
      sourceConversationId = message.conversationId;
    }
  }
  return { sourceConversationId, sourceMessageId };
}

export function syncMemoryIndex(
  db: AppDatabase,
  userId: string,
  entries: readonly MemoryEntry[],
): void {
  db.transaction((tx) => {
    const ids = entries.map((entry) => entry.id);
    if (ids.length === 0) {
      tx.delete(memoryIndex).where(eq(memoryIndex.userId, userId)).run();
      return;
    }
    tx.delete(memoryIndex)
      .where(and(eq(memoryIndex.userId, userId), notInArray(memoryIndex.id, ids)))
      .run();
    for (const entry of entries) {
      const source = resolveIndexSource(db, userId, entry);
      const values = {
        id: entry.id,
        userId,
        spaceId: null,
        scope: entry.scope,
        text: entry.text,
        sourceConversationId: source.sourceConversationId,
        sourceMessageId: source.sourceMessageId,
        status: entry.status,
        confidence: entry.confidence,
        reviewBy: entry.reviewBy ? new Date(entry.reviewBy) : null,
        privacy: entry.privacy,
        epistemic: entry.epistemic,
        filePath: entry.filePath,
        createdAt: new Date(entry.createdAt),
        updatedAt: new Date(entry.updatedAt),
      };
      tx.insert(memoryIndex)
        .values(values)
        .onConflictDoUpdate({ target: memoryIndex.id, set: values })
        .run();
    }
  });
}

export async function rebuildMemoryIndex(
  db: AppDatabase,
  vaultRoot: string,
  userId: string,
): Promise<MemoryEntry[]> {
  const entries = await readMemories(vaultRoot, userId);
  syncMemoryIndex(db, userId, entries);
  return entries;
}

export interface MemoryRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  vaultRoot: string;
  trustedOrigins: string[];
  now?: () => Date;
}

function hasTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

function errorResponse(c: Context, error: unknown): Response {
  if (error instanceof MemoryFileError) {
    return c.json({ error: error.message, code: "MEMORY_FILE_INVALID" }, 500);
  }
  return c.json({ error: "Memory request failed" }, 500);
}

export function registerMemoryRoutes(app: Hono, options: MemoryRoutesOptions): void {
  const now = options.now ?? (() => new Date());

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

  function resolveSource(
    c: Context,
    userId: string,
    input: { sourceConversationId?: string; sourceMessageId?: string },
  ): { sourceConversationId: string | null; sourceMessageId: string | null } | { error: Response } {
    let sourceConversationId = input.sourceConversationId ?? null;
    const sourceMessageId = input.sourceMessageId ?? null;

    if (sourceConversationId) {
      const conversation = options.db
        .select({ id: conversations.id, userId: conversations.userId })
        .from(conversations)
        .where(eq(conversations.id, sourceConversationId))
        .get();
      if (!conversation) return { error: c.json({ error: "Conversation not found" }, 404) };
      if (conversation.userId !== userId) {
        return { error: c.json({ error: "Forbidden" }, 403) };
      }
    }

    if (sourceMessageId) {
      const message = options.db
        .select({
          id: messages.id,
          userId: messages.userId,
          conversationId: messages.conversationId,
        })
        .from(messages)
        .where(eq(messages.id, sourceMessageId))
        .get();
      if (!message) return { error: c.json({ error: "Message not found" }, 404) };
      if (message.userId !== userId) return { error: c.json({ error: "Forbidden" }, 403) };
      if (sourceConversationId && message.conversationId !== sourceConversationId) {
        return { error: c.json({ error: "Message does not belong to conversation" }, 400) };
      }
      sourceConversationId = message.conversationId;
    }

    return { sourceConversationId, sourceMessageId };
  }

  app.get("/api/memories", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const parsedQuery = memoryListQuerySchema.safeParse(c.req.query());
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
      const entries = await readMemories(options.vaultRoot, userId);
      const query = parsedQuery.data.q?.toLowerCase();
      const filtered = query
        ? entries.filter((entry) => entry.text.toLowerCase().includes(query))
        : entries;
      const sorted = [...filtered].sort((left, right) =>
        right.createdAt.localeCompare(left.createdAt),
      );
      return c.json(memoryListResponseSchema.parse({ memories: sorted }), 200);
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/memories", async (c) => {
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
    const parsed = memoryCreateInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const source = resolveSource(c, userId, parsed.data);
    if ("error" in source) return source.error;

    try {
      const entries = await readMemories(options.vaultRoot, userId);
      const duplicate = entries.find(
        (entry) =>
          entry.status === "active" &&
          entry.text === parsed.data.text &&
          entry.sourceMessageId === source.sourceMessageId,
      );
      if (duplicate) {
        return c.json(memoryEntrySchema.parse(duplicate), 200);
      }

      const timestamp = now();
      const entry = memoryEntrySchema.parse({
        id: randomUUID(),
        scope: "private",
        text: parsed.data.text,
        sourceConversationId: source.sourceConversationId,
        sourceMessageId: source.sourceMessageId,
        status: "active",
        confidence: 1,
        reviewBy: new Date(timestamp.getTime() + MEMORY_REVIEW_DAYS * DAY_MS).toISOString(),
        privacy: "private",
        epistemic: null,
        filePath: MEMORY_FILE_PATH,
        createdAt: timestamp.toISOString(),
        updatedAt: timestamp.toISOString(),
      });
      const nextEntries = [...entries, entry];
      await writeVaultFile(
        options.vaultRoot,
        userId,
        MEMORY_FILE_PATH,
        serializeMemoryFile(nextEntries),
      );
      syncMemoryIndex(options.db, userId, nextEntries);
      return c.json(entry, 201);
    } catch (error) {
      return errorResponse(c, error);
    }
  });
}
