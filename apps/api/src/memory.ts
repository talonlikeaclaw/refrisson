import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  buildMemoryReviewResponse,
  findPlanTransitionTargets,
  type MemoryEntry,
  type MemoryHistoryAction,
  type MemoryHistoryEntry,
  memoryClaimSchema,
  memoryClaimsEqualExceptAsserted,
  memoryCreateInputSchema,
  memoryEntrySchema,
  memoryForgetDeletedResponseSchema,
  memoryForgetResponseSchema,
  memoryHistoryEntrySchema,
  memoryHistoryResponseSchema,
  memoryListQuerySchema,
  memoryListResponseSchema,
  memoryProposalAcceptInputSchema,
  memoryProposalAcceptResponseSchema,
  memoryProposalDismissResponseSchema,
  memoryProposalListResponseSchema,
  memoryProposalStatusSchema,
  memoryRestoreInputSchema,
  memoryStatusSchema,
  memoryTextSchema,
  memoryUpdateInputSchema,
  parseMemoryClaim,
  proposalActionSchema,
  type StoredMemoryProposal,
} from "@refrisson/shared";
import { and, desc, eq, notInArray } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AppAuth } from "./auth.js";
import { resolveAutoApprove } from "./auto-approval.js";
import type { AppDatabase } from "./db/index.js";
import {
  auditEvents,
  conversations,
  memoryConflictDismissals,
  memoryIndex,
  memoryProposals,
  messages,
} from "./db/schema.js";
import { createKeyedMutex } from "./lock.js";
import { ensureAccountVault, writeVaultFile } from "./vault.js";

export const MEMORY_FILE_PATH = "MEMORY.md";
export const MEMORY_FORMAT = "refrisson-memory-v1";
export const MEMORY_FORMAT_V2 = "refrisson-memory-v2";
export const MEMORY_HISTORY_FORMAT = "refrisson-memory-history-v1";
export const MEMORY_HISTORY_FORMAT_V2 = "refrisson-memory-history-v2";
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

const MEMORY_COLUMNS_V2 = [...MEMORY_COLUMNS, "claim"] as const;
const MEMORY_HISTORY_COLUMNS = ["event_id", "action", "at", ...MEMORY_COLUMNS] as const;
const MEMORY_HISTORY_COLUMNS_V2 = [...MEMORY_HISTORY_COLUMNS, "claim"] as const;
const MEMORY_HISTORY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}\.md$/;
const TABLE_SEPARATOR = `| ${MEMORY_COLUMNS.map(() => "---").join(" | ")} |`;
const TABLE_SEPARATOR_V2 = `| ${MEMORY_COLUMNS_V2.map(() => "---").join(" | ")} |`;
const HISTORY_TABLE_SEPARATOR = `| ${MEMORY_HISTORY_COLUMNS.map(() => "---").join(" | ")} |`;
const HISTORY_TABLE_SEPARATOR_V2 = `| ${MEMORY_HISTORY_COLUMNS_V2.map(() => "---").join(" | ")} |`;
const DAY_MS = 24 * 60 * 60 * 1000;
const memoryIdSchema = z.string().trim().min(1).max(128);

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

function memoryValues(entry: MemoryEntry, includeClaim = true): string[] {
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
  if (includeClaim) values.push(entry.claim ? JSON.stringify(entry.claim) : "");
  return values;
}

function memoryRow(entry: MemoryEntry, includeClaim = true): string {
  return `| ${memoryValues(entry, includeClaim).map(escapeCell).join(" | ")} |`;
}

function parseMemoryCells(cells: readonly string[]): MemoryEntry {
  if (cells.length !== MEMORY_COLUMNS.length && cells.length !== MEMORY_COLUMNS_V2.length) {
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
    claimText,
  ] = cells;
  let claim: MemoryEntry["claim"];
  if (cells.length === MEMORY_COLUMNS_V2.length && claimText) {
    let parsedClaim: unknown;
    try {
      parsedClaim = JSON.parse(claimText);
    } catch {
      throw new MemoryFileError("Memory claim is invalid JSON");
    }
    const claimParsed = memoryClaimSchema.safeParse(parsedClaim);
    if (!claimParsed.success) throw new MemoryFileError("Memory claim is invalid");
    claim = claimParsed.data;
  }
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
    ...(claim ? { claim } : {}),
  });
  if (!parsed.success) {
    throw new MemoryFileError("Memory table row is invalid");
  }
  return parsed.data;
}

function parseMemoryRow(line: string): MemoryEntry {
  return parseMemoryCells(splitRow(line));
}

export function serializeMemoryFile(
  entries: readonly MemoryEntry[],
  options?: { includeClaims?: boolean },
): string {
  const includeClaims = options?.includeClaims ?? true;
  const v2 = includeClaims && entries.some((entry) => entry.claim);
  const lines = [
    "---",
    `format: ${v2 ? MEMORY_FORMAT_V2 : MEMORY_FORMAT}`,
    "---",
    "",
    "# Memory",
    "",
    `| ${(v2 ? MEMORY_COLUMNS_V2 : MEMORY_COLUMNS).join(" | ")} |`,
    v2 ? TABLE_SEPARATOR_V2 : TABLE_SEPARATOR,
    ...entries.map((entry) => memoryRow(entry, v2)),
    "",
  ];
  return lines.join("\n");
}

export function parseMemoryFile(content: string): MemoryEntry[] {
  if (content.trim().length === 0) return [];

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let index = 0;
  let parsedFormat: string | undefined;

  if (lines[0]?.trim() === "---") {
    const closeIndex = lines.findIndex((line, lineIndex) => lineIndex > 0 && line.trim() === "---");
    if (closeIndex < 1) throw new MemoryFileError("Memory frontmatter is not closed");
    const formatLine = lines
      .slice(1, closeIndex)
      .map((line) => line.trim())
      .find((line) => line.startsWith("format:"));
    const formatValue = formatLine?.slice("format:".length).trim();
    if (formatValue && formatValue !== MEMORY_FORMAT && formatValue !== MEMORY_FORMAT_V2) {
      throw new MemoryFileError("Memory file format is not supported");
    }
    parsedFormat = formatValue || undefined;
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
  const isV1Header = header.join(",") === MEMORY_COLUMNS.join(",");
  const isV2Header = header.join(",") === MEMORY_COLUMNS_V2.join(",");
  if (
    (!isV1Header && !isV2Header) ||
    (parsedFormat === MEMORY_FORMAT_V2 && !isV2Header) ||
    (parsedFormat === MEMORY_FORMAT && !isV1Header)
  ) {
    throw new MemoryFileError("Memory table header is not supported");
  }
  const columnCount = header.length;

  const separator = lines[headerIndex + 1];
  if (!separator || !/^\|\s*-{3}/.test(separator.trim())) {
    throw new MemoryFileError("Memory table separator is missing");
  }

  const entries: MemoryEntry[] = [];
  const seen = new Set<string>();
  for (let rowIndex = headerIndex + 2; rowIndex < lines.length; rowIndex += 1) {
    const line = lines[rowIndex] ?? "";
    if (line.trim().length === 0) continue;
    if (!line.trim().startsWith("|")) {
      throw new MemoryFileError("Unexpected content after the memory table");
    }
    if (splitRow(line).length !== columnCount) {
      throw new MemoryFileError("Memory table row has the wrong number of columns");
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

function historyRow(event: MemoryHistoryEntry, includeClaim = true): string {
  const values = [
    event.eventId,
    event.action,
    event.at,
    ...memoryValues(event.snapshot, includeClaim),
  ];
  return `| ${values.map(escapeCell).join(" | ")} |`;
}

export function serializeMemoryHistoryFile(
  date: string,
  events: readonly MemoryHistoryEntry[],
): string {
  const v2 = events.some((event) => event.snapshot.claim);
  const lines = [
    "---",
    `format: ${v2 ? MEMORY_HISTORY_FORMAT_V2 : MEMORY_HISTORY_FORMAT}`,
    `date: ${date}`,
    "---",
    "",
    `# Memory history - ${date}`,
    "",
    `| ${(v2 ? MEMORY_HISTORY_COLUMNS_V2 : MEMORY_HISTORY_COLUMNS).join(" | ")} |`,
    v2 ? HISTORY_TABLE_SEPARATOR_V2 : HISTORY_TABLE_SEPARATOR,
    ...events.map((event) => historyRow(event, v2)),
    "",
  ];
  return lines.join("\n");
}

export function parseMemoryHistoryFile(content: string): MemoryHistoryEntry[] {
  if (content.trim().length === 0) return [];

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let index = 0;
  let parsedFormat: string | undefined;

  if (lines[0]?.trim() === "---") {
    const closeIndex = lines.findIndex((line, lineIndex) => lineIndex > 0 && line.trim() === "---");
    if (closeIndex < 1) throw new MemoryFileError("Memory history frontmatter is not closed");
    const formatLine = lines
      .slice(1, closeIndex)
      .map((line) => line.trim())
      .find((line) => line.startsWith("format:"));
    const formatValue = formatLine?.slice("format:".length).trim();
    if (
      formatValue &&
      formatValue !== MEMORY_HISTORY_FORMAT &&
      formatValue !== MEMORY_HISTORY_FORMAT_V2
    ) {
      throw new MemoryFileError("Memory history file format is not supported");
    }
    parsedFormat = formatValue || undefined;
    index = closeIndex + 1;
  }

  const headerIndex = lines.findIndex((line, lineIndex) => {
    if (lineIndex < index) return false;
    const trimmed = line.trim();
    return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.includes("event_id");
  });
  if (headerIndex < 0) {
    throw new MemoryFileError("Memory history file has content but no history table");
  }

  const header = splitRow(lines[headerIndex] ?? "");
  const isV1Header = header.join(",") === MEMORY_HISTORY_COLUMNS.join(",");
  const isV2Header = header.join(",") === MEMORY_HISTORY_COLUMNS_V2.join(",");
  if (
    (!isV1Header && !isV2Header) ||
    (parsedFormat === MEMORY_HISTORY_FORMAT_V2 && !isV2Header) ||
    (parsedFormat === MEMORY_HISTORY_FORMAT && !isV1Header)
  ) {
    throw new MemoryFileError("Memory history table header is not supported");
  }
  const columnCount = header.length;

  const separator = lines[headerIndex + 1];
  if (!separator || !/^\|\s*-{3}/.test(separator.trim())) {
    throw new MemoryFileError("Memory history table separator is missing");
  }

  const events: MemoryHistoryEntry[] = [];
  const seen = new Set<string>();
  for (let rowIndex = headerIndex + 2; rowIndex < lines.length; rowIndex += 1) {
    const line = lines[rowIndex] ?? "";
    if (line.trim().length === 0) continue;
    if (!line.trim().startsWith("|")) {
      throw new MemoryFileError("Unexpected content after the memory history table");
    }
    const cells = splitRow(line);
    if (cells.length !== columnCount) {
      throw new MemoryFileError("Memory history row has the wrong number of columns");
    }
    const [eventId, action, at, ...snapshotCells] = cells;
    const parsed = memoryHistoryEntrySchema.safeParse({
      eventId,
      action,
      at,
      snapshot: parseMemoryCells(snapshotCells),
    });
    if (!parsed.success) {
      throw new MemoryFileError("Memory history row is invalid");
    }
    if (seen.has(parsed.data.eventId)) {
      throw new MemoryFileError("Memory history file contains a duplicate event ID");
    }
    seen.add(parsed.data.eventId);
    events.push(parsed.data);
  }

  return events;
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function readMemories(vaultRoot: string, userId: string): Promise<MemoryEntry[]> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const content = await readFile(path.join(vault, MEMORY_FILE_PATH), "utf8");
  return parseMemoryFile(content);
}

async function historyFileNames(vault: string): Promise<string[]> {
  const directory = path.join(vault, "memory");
  return (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && MEMORY_HISTORY_DATE_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

export async function readMemoryHistory(
  vaultRoot: string,
  userId: string,
): Promise<MemoryHistoryEntry[]> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const directory = path.join(vault, "memory");
  const events: MemoryHistoryEntry[] = [];
  for (const file of await historyFileNames(vault)) {
    const content = await readFile(path.join(directory, file), "utf8");
    events.push(...parseMemoryHistoryFile(content));
  }
  return events;
}

export async function removeMemoryHistory(
  vaultRoot: string,
  userId: string,
  memoryIds: ReadonlySet<string>,
): Promise<void> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const directory = path.join(vault, "memory");
  for (const file of await historyFileNames(vault)) {
    const events = parseMemoryHistoryFile(await readFile(path.join(directory, file), "utf8"));
    const remaining = events.filter((event) => !memoryIds.has(event.snapshot.id));
    if (remaining.length === events.length) continue;
    await writeVaultFile(
      vaultRoot,
      userId,
      path.join("memory", file),
      serializeMemoryHistoryFile(file.slice(0, 10), remaining),
    );
  }
}

function historyRelativePath(at: string): string {
  const date = at.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new MemoryFileError("Memory history date is invalid");
  }
  return path.join("memory", `${date}.md`);
}

export async function appendMemoryHistory(
  vaultRoot: string,
  userId: string,
  input: { action: MemoryHistoryAction; at: string; snapshot: MemoryEntry },
): Promise<MemoryHistoryEntry> {
  const event = memoryHistoryEntrySchema.parse({
    eventId: randomUUID(),
    action: input.action,
    at: input.at,
    snapshot: input.snapshot,
  });
  const relativePath = historyRelativePath(event.at);
  const vault = await ensureAccountVault(vaultRoot, userId);
  let existing: MemoryHistoryEntry[] = [];
  try {
    existing = parseMemoryHistoryFile(await readFile(path.join(vault, relativePath), "utf8"));
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  existing.push(event);
  await writeVaultFile(
    vaultRoot,
    userId,
    relativePath,
    serializeMemoryHistoryFile(event.at.slice(0, 10), existing),
  );
  return event;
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

export function readMemoryConflictDismissals(db: AppDatabase, userId: string): Map<string, string> {
  const rows = db
    .select()
    .from(memoryConflictDismissals)
    .where(eq(memoryConflictDismissals.userId, userId))
    .all();
  return new Map(rows.map((row) => [`${row.leftMemoryId}:${row.rightMemoryId}`, row.fingerprint]));
}

export function recordMemoryConflictDismissal(
  db: AppDatabase,
  userId: string,
  input: {
    leftMemoryId: string;
    rightMemoryId: string;
    fingerprint: string;
    reason: string;
  },
  now: Date = new Date(),
): void {
  const [leftMemoryId, rightMemoryId] = [input.leftMemoryId, input.rightMemoryId].sort();
  if (!leftMemoryId || !rightMemoryId) throw new MemoryFileError("Conflict pair is invalid");
  db.insert(memoryConflictDismissals)
    .values({
      id: randomUUID(),
      userId,
      leftMemoryId,
      rightMemoryId,
      fingerprint: input.fingerprint,
      reason: input.reason,
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: [
        memoryConflictDismissals.userId,
        memoryConflictDismissals.leftMemoryId,
        memoryConflictDismissals.rightMemoryId,
      ],
      set: {
        fingerprint: input.fingerprint,
        reason: input.reason,
        createdAt: now,
      },
    })
    .run();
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

export const memoryUserLock = createKeyedMutex<string>();

function claimForText(
  text: string,
  assertedAt: string,
  previous?: MemoryEntry,
): MemoryEntry["claim"] {
  const derived = parseMemoryClaim(text, assertedAt);
  if (!derived) return undefined;
  if (previous?.claim && memoryClaimsEqualExceptAsserted(previous.claim, derived)) {
    return previous.claim;
  }
  return derived;
}

function hasPlanTransitionTarget(
  entries: readonly MemoryEntry[],
  text: string,
  assertedAt: string,
): boolean {
  const claim = parseMemoryClaim(text, assertedAt);
  if (!claim) return false;
  return findPlanTransitionTargets(entries, claim).length > 0;
}

export type MemoryProposalAcceptInput = z.infer<typeof memoryProposalAcceptInputSchema>;

type ProposalRow = typeof memoryProposals.$inferSelect;

function toStoredProposal(row: ProposalRow) {
  return {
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
  };
}

export type { StoredMemoryProposal };

function findMemoryProposal(db: AppDatabase, id: string): ProposalRow | undefined {
  return db.select().from(memoryProposals).where(eq(memoryProposals.id, id)).get();
}

function insertMemoryAuditEvent(
  options: MemoryRoutesOptions,
  now: () => Date,
  userId: string,
  action: string,
  targetId: string,
  targetType = "memory",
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

async function persistMemory(
  options: MemoryRoutesOptions,
  userId: string,
  text: string,
  source: { sourceConversationId: string | null; sourceMessageId: string | null },
  createId: string = randomUUID(),
): Promise<{ entry: MemoryEntry; created: boolean }> {
  const now = options.now ?? (() => new Date());
  const entries = await readMemories(options.vaultRoot, userId);
  const duplicate = entries.find(
    (entry) =>
      entry.status === "active" &&
      entry.text === text &&
      entry.sourceMessageId === source.sourceMessageId,
  );
  if (duplicate) return { entry: memoryEntrySchema.parse(duplicate), created: false };

  const timestamp = now();
  const entry = memoryEntrySchema.parse({
    id: createId,
    scope: "private",
    text,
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
    ...(parseMemoryClaim(text, timestamp.toISOString())
      ? { claim: parseMemoryClaim(text, timestamp.toISOString()) }
      : {}),
  });
  const nextEntries = [...entries, entry];
  await writeVaultFile(
    options.vaultRoot,
    userId,
    MEMORY_FILE_PATH,
    serializeMemoryFile(nextEntries),
  );
  syncMemoryIndex(options.db, userId, nextEntries);
  return { entry, created: true };
}

export type AcceptStoredMemoryResult =
  | { ok: true; proposal: StoredMemoryProposal; memory: MemoryEntry }
  | { ok: false; status: number; code?: string; error: string };

function memoryAcceptFailure(error: unknown): AcceptStoredMemoryResult {
  if (error instanceof MemoryFileError) {
    return { ok: false, status: 500, code: "MEMORY_FILE_INVALID", error: error.message };
  }
  return { ok: false, status: 500, error: "Memory request failed" };
}

export async function acceptStoredMemoryProposal(
  options: MemoryRoutesOptions,
  args: {
    userId: string;
    proposalId: string;
    input: MemoryProposalAcceptInput;
    mode: "manual" | "automatic";
    autoContext?: { conversationId: string; messageId: string };
  },
): Promise<AcceptStoredMemoryResult> {
  const now = options.now ?? (() => new Date());
  const userId = args.userId;
  return memoryUserLock(userId, async (): Promise<AcceptStoredMemoryResult> => {
    const row = findMemoryProposal(options.db, args.proposalId);
    if (!row) return { ok: false, status: 404, error: "Memory proposal not found" };
    if (row.userId !== userId) return { ok: false, status: 403, error: "Forbidden" };
    if (row.status !== "pending") {
      return {
        ok: false,
        status: 409,
        code: "MEMORY_PROPOSAL_RESOLVED",
        error: "Memory proposal already resolved",
      };
    }

    const automatic = args.mode === "automatic";
    const input = automatic ? {} : args.input;
    const action = proposalActionSchema.parse(row.action);
    if (automatic) {
      if (action !== "create" && action !== "update") {
        return {
          ok: false,
          status: 409,
          code: "AUTO_APPROVAL_INELIGIBLE",
          error: "This proposal cannot be approved automatically.",
        };
      }
      if (action === "update" && row.previousText === null) {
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
      let entry: MemoryEntry;
      let startedAuditId: string | null = null;
      let recoveredEntry: MemoryEntry | null = null;
      if (action === "create") {
        const createText = input.text ?? row.text;
        const existingEntries = await readMemories(options.vaultRoot, userId);
        if (hasPlanTransitionTarget(existingEntries, createText, now().toISOString())) {
          return {
            ok: false,
            status: 409,
            code: "MEMORY_CLAIM_TARGET_REQUIRED",
            error:
              "Open Memory and edit the existing plan, or dismiss this proposal and ask for an update.",
          };
        }
        const createId = randomUUID();
        if (!automatic) {
          const startedRow = options.db
            .select()
            .from(auditEvents)
            .where(
              and(
                eq(auditEvents.userId, userId),
                eq(auditEvents.action, "memory.proposal_auto_approval_started"),
              ),
            )
            .all()
            .find((auditRow) => {
              try {
                return (
                  (JSON.parse(auditRow.metadataJson) as { proposalId?: unknown }).proposalId ===
                  args.proposalId
                );
              } catch {
                return false;
              }
            });
          if (startedRow) {
            const existing = existingEntries.find((item) => item.id === startedRow.targetId);
            if (existing && existing.text !== createText) {
              return {
                ok: false,
                status: 409,
                code: "MEMORY_PROPOSAL_CONFLICT",
                error:
                  "This memory already exists with different contents. Review it before continuing.",
              };
            }
            if (existing) {
              recoveredEntry = existing;
              startedAuditId = startedRow.id;
            }
          }
        }
        if (automatic) {
          startedAuditId = insertMemoryAuditEvent(
            options,
            now,
            userId,
            "memory.proposal_auto_approval_started",
            createId,
            "memory",
            JSON.stringify({
              proposalId: row.id,
              action,
              conversationId: args.autoContext?.conversationId,
              messageId: args.autoContext?.messageId,
            }),
          );
        }
        entry =
          recoveredEntry ??
          (
            await persistMemory(
              options,
              userId,
              createText,
              {
                sourceConversationId: row.conversationId,
                sourceMessageId: row.sourceMessageId,
              },
              createId,
            )
          ).entry;
      } else if (action === "merge") {
        if (!row.targetMemoryId || !row.secondaryMemoryId) {
          return { ok: false, status: 404, error: "Memory not found" };
        }
        const entries = await readMemories(options.vaultRoot, userId);
        const primary = entries.find((item) => item.id === row.targetMemoryId);
        const secondary = entries.find((item) => item.id === row.secondaryMemoryId);
        if (!primary || !secondary || primary.id === secondary.id) {
          return { ok: false, status: 404, error: "Memory not found" };
        }
        if (primary.status !== "active" || secondary.status !== "active") {
          return {
            ok: false,
            status: 409,
            code: "MEMORY_NOT_ACTIVE",
            error: "Restore this memory before merging",
          };
        }
        const primaryChanged = row.previousText !== null && primary.text !== row.previousText;
        const secondaryChanged = Date.parse(secondary.updatedAt) > row.createdAt.getTime();
        if (primaryChanged || secondaryChanged) {
          return {
            ok: false,
            status: 409,
            code: "MEMORY_PROPOSAL_STALE",
            error:
              "This memory changed after the proposal was created. Review it again before confirming.",
          };
        }
        const text = input.text ?? row.text;
        const at = now().toISOString();
        const kept = memoryEntrySchema.parse({
          ...primary,
          text,
          claim: claimForText(text, at, primary),
          updatedAt: at,
        });
        const removed = memoryEntrySchema.parse({
          ...secondary,
          status: "superseded",
          updatedAt: at,
        });
        if (text !== primary.text) {
          await appendMemoryHistory(options.vaultRoot, userId, {
            action: "edited",
            at,
            snapshot: primary,
          });
        }
        await appendMemoryHistory(options.vaultRoot, userId, {
          action: "deleted",
          at,
          snapshot: secondary,
        });
        const nextEntries = entries.map((item) => {
          if (item.id === kept.id) return kept;
          if (item.id === removed.id) return removed;
          return item;
        });
        await writeVaultFile(
          options.vaultRoot,
          userId,
          MEMORY_FILE_PATH,
          serializeMemoryFile(nextEntries),
        );
        syncMemoryIndex(options.db, userId, nextEntries);
        insertMemoryAuditEvent(options, now, userId, "memory.merged", kept.id);
        entry = kept;
      } else {
        if (!row.targetMemoryId) {
          return { ok: false, status: 404, error: "Memory not found" };
        }
        const entries = await readMemories(options.vaultRoot, userId);
        const current = entries.find((item) => item.id === row.targetMemoryId);
        if (!current) return { ok: false, status: 404, error: "Memory not found" };
        if (row.previousText !== null && current.text !== row.previousText) {
          return {
            ok: false,
            status: 409,
            code: "MEMORY_PROPOSAL_STALE",
            error:
              "This memory changed after the proposal was created. Review it again before confirming.",
          };
        }
        const at = now().toISOString();
        if (action === "delete") {
          if (current.status === "superseded") {
            entry = current;
          } else {
            entry = memoryEntrySchema.parse({
              ...current,
              status: "superseded",
              updatedAt: at,
            });
            await appendMemoryHistory(options.vaultRoot, userId, {
              action: "deleted",
              at,
              snapshot: current,
            });
            const nextEntries = entries.map((item) => (item.id === current.id ? entry : item));
            await writeVaultFile(
              options.vaultRoot,
              userId,
              MEMORY_FILE_PATH,
              serializeMemoryFile(nextEntries),
            );
            syncMemoryIndex(options.db, userId, nextEntries);
            insertMemoryAuditEvent(options, now, userId, "memory.deleted", current.id);
          }
        } else {
          if (current.status !== "active") {
            return {
              ok: false,
              status: 409,
              code: "MEMORY_NOT_ACTIVE",
              error: "Restore this memory before editing",
            };
          }
          const text = input.text ?? row.text;
          if (automatic && startedAuditId === null) {
            startedAuditId = insertMemoryAuditEvent(
              options,
              now,
              userId,
              "memory.proposal_auto_approval_started",
              current.id,
              "memory",
              JSON.stringify({
                proposalId: row.id,
                action,
                conversationId: args.autoContext?.conversationId,
                messageId: args.autoContext?.messageId,
              }),
            );
          }
          if (text === current.text) {
            entry = current;
          } else {
            entry = memoryEntrySchema.parse({
              ...current,
              text,
              claim: claimForText(text, at, current),
              updatedAt: at,
            });
            await appendMemoryHistory(options.vaultRoot, userId, {
              action: "edited",
              at,
              snapshot: current,
            });
            const nextEntries = entries.map((item) => (item.id === current.id ? entry : item));
            await writeVaultFile(
              options.vaultRoot,
              userId,
              MEMORY_FILE_PATH,
              serializeMemoryFile(nextEntries),
            );
            syncMemoryIndex(options.db, userId, nextEntries);
            insertMemoryAuditEvent(options, now, userId, "memory.edited", current.id);
          }
        }
      }
      const timestamp = now();
      options.db.transaction((tx) => {
        tx.update(memoryProposals)
          .set({
            status: "accepted",
            text: action === "delete" ? row.text : entry.text,
            updatedAt: timestamp,
          })
          .where(eq(memoryProposals.id, row.id))
          .run();
        if (automatic) {
          if (startedAuditId !== null) {
            tx.update(auditEvents)
              .set({ action: "memory.proposal_auto_accepted" })
              .where(eq(auditEvents.id, startedAuditId))
              .run();
          }
        } else {
          tx.insert(auditEvents)
            .values({
              id: randomUUID(),
              userId,
              action: "memory.proposal_accepted",
              targetType: "memory_proposal",
              targetId: row.id,
              metadataJson: "{}",
              createdAt: now(),
            })
            .run();
          if (startedAuditId !== null) {
            tx.update(auditEvents)
              .set({ action: "memory.proposal_auto_accepted" })
              .where(eq(auditEvents.id, startedAuditId))
              .run();
          }
        }
      });
      const updated = findMemoryProposal(options.db, row.id);
      if (!updated) return { ok: false, status: 404, error: "Memory proposal not found" };
      return { ok: true, proposal: toStoredProposal(updated), memory: entry };
    } catch (error) {
      return memoryAcceptFailure(error);
    }
  });
}

export function registerMemoryRoutes(app: Hono, options: MemoryRoutesOptions): void {
  const now = options.now ?? (() => new Date());
  const withUserLock = memoryUserLock;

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

  async function readOptionalJson(c: Context): Promise<{ value: unknown } | { error: Response }> {
    let text: string;
    try {
      text = await c.req.text();
    } catch {
      return { error: c.json({ error: "Invalid JSON body" }, 400) };
    }
    if (text.trim().length === 0) return { value: {} };
    try {
      return { value: JSON.parse(text) };
    } catch {
      return { error: c.json({ error: "Invalid JSON body" }, 400) };
    }
  }

  function memoryIdFrom(c: Context): string | null {
    const parsed = memoryIdSchema.safeParse(c.req.param("id"));
    return parsed.success ? parsed.data : null;
  }

  function ownershipError(c: Context, userId: string, memoryId: string): Response | null {
    const indexed = options.db
      .select({ userId: memoryIndex.userId })
      .from(memoryIndex)
      .where(eq(memoryIndex.id, memoryId))
      .get();
    if (indexed && indexed.userId !== userId) {
      return c.json({ error: "Forbidden" }, 403);
    }
    return null;
  }

  function writeAuditEvent(
    userId: string,
    action: string,
    targetId: string,
    targetType = "memory",
  ): void {
    options.db
      .insert(auditEvents)
      .values({
        id: randomUUID(),
        userId,
        action,
        targetType,
        targetId,
        metadataJson: "{}",
        createdAt: now(),
      })
      .run();
  }

  function hasForgottenAudit(userId: string, memoryId: string): boolean {
    return Boolean(
      options.db
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.userId, userId),
            eq(auditEvents.action, "memory.forgotten"),
            eq(auditEvents.targetId, memoryId),
          ),
        )
        .get(),
    );
  }

  async function forgetMemoryEntries(
    userId: string,
    entries: readonly MemoryEntry[],
    ids: ReadonlySet<string>,
  ): Promise<void> {
    await removeMemoryHistory(options.vaultRoot, userId, ids);
    const nextEntries = entries.filter((entry) => !ids.has(entry.id));
    await writeVaultFile(
      options.vaultRoot,
      userId,
      MEMORY_FILE_PATH,
      serializeMemoryFile(nextEntries),
    );
    syncMemoryIndex(options.db, userId, nextEntries);
    for (const id of ids) {
      if (!hasForgottenAudit(userId, id)) writeAuditEvent(userId, "memory.forgotten", id);
    }
  }

  function findProposal(id: string): ProposalRow | undefined {
    return findMemoryProposal(options.db, id);
  }

  function proposalOwnershipError(
    c: Context,
    userId: string,
    row: ProposalRow | undefined,
  ): Response | null {
    if (!row) return c.json({ error: "Memory proposal not found" }, 404);
    if (row.userId !== userId) return c.json({ error: "Forbidden" }, 403);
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
      const status = parsedQuery.data.status;
      const filtered = entries.filter(
        (entry) =>
          (!status || entry.status === status) &&
          (!query || entry.text.toLowerCase().includes(query)),
      );
      const sorted = [...filtered]
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .map((entry) => ({
          ...entry,
          ...resolveIndexSource(options.db, userId, entry),
        }));
      return c.json(memoryListResponseSchema.parse({ memories: sorted }), 200);
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/memory-reviews", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    try {
      const entries = await readMemories(options.vaultRoot, userId);
      const resolved = entries.map((entry) => ({
        ...entry,
        ...resolveIndexSource(options.db, userId, entry),
      }));
      return c.json(
        buildMemoryReviewResponse(
          resolved,
          now(),
          readMemoryConflictDismissals(options.db, userId),
        ),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/memory-proposals", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const statusParam = c.req.query("status");
    const status = memoryProposalStatusSchema.safeParse(statusParam ?? "pending");
    if (!status.success) {
      return c.json({ error: "Invalid query" }, 400);
    }

    try {
      const rows = options.db
        .select()
        .from(memoryProposals)
        .where(and(eq(memoryProposals.userId, userId), eq(memoryProposals.status, status.data)))
        .orderBy(desc(memoryProposals.createdAt), desc(memoryProposals.id))
        .limit(100)
        .all();
      return c.json(
        memoryProposalListResponseSchema.parse({
          proposals: rows.map(toStoredProposal),
        }),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/memory-proposals/:id/accept", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const proposalId = c.req.param("id");
    if (!proposalId) return c.json({ error: "Memory proposal not found" }, 404);

    let body: unknown = {};
    try {
      const text = await c.req.text();
      body = text.trim().length === 0 ? {} : JSON.parse(text);
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = memoryProposalAcceptInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const result = await acceptStoredMemoryProposal(options, {
      userId,
      proposalId,
      input: parsed.data,
      mode: "manual",
    });
    if (!result.ok) {
      return c.json(
        { error: result.error, ...(result.code ? { code: result.code } : {}) },
        result.status as 403 | 404 | 409 | 500,
      );
    }
    return c.json(
      memoryProposalAcceptResponseSchema.parse({
        proposal: result.proposal,
        memory: result.memory,
      }),
      200,
    );
  });

  app.post("/api/memory-proposals/:id/dismiss", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const proposalId = c.req.param("id");
    if (!proposalId) return c.json({ error: "Memory proposal not found" }, 404);

    return withUserLock(userId, async () => {
      const row = findProposal(proposalId);
      const ownership = proposalOwnershipError(c, userId, row);
      if (ownership) return ownership;
      if (!row) return c.json({ error: "Memory proposal not found" }, 404);
      if (row.status !== "pending") {
        return c.json(
          { error: "Memory proposal already resolved", code: "MEMORY_PROPOSAL_RESOLVED" },
          409,
        );
      }
      options.db
        .update(memoryProposals)
        .set({ status: "dismissed", updatedAt: now() })
        .where(eq(memoryProposals.id, row.id))
        .run();
      writeAuditEvent(userId, "memory.proposal_dismissed", row.id, "memory_proposal");
      const updated = findProposal(row.id);
      if (!updated) return c.json({ error: "Memory proposal not found" }, 404);
      return c.json(
        memoryProposalDismissResponseSchema.parse({ proposal: toStoredProposal(updated) }),
        200,
      );
    });
  });

  app.get("/api/memories/:id/history", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const memoryId = memoryIdFrom(c);
    if (!memoryId) return c.json({ error: "Memory not found" }, 404);
    const ownership = ownershipError(c, userId, memoryId);
    if (ownership) return ownership;

    try {
      const entries = await readMemories(options.vaultRoot, userId);
      const history = (await readMemoryHistory(options.vaultRoot, userId)).filter(
        (event) => event.snapshot.id === memoryId,
      );
      if (!entries.some((entry) => entry.id === memoryId) && history.length === 0) {
        return c.json({ error: "Memory not found" }, 404);
      }
      return c.json(
        memoryHistoryResponseSchema.parse({
          history: [...history].reverse().map((event) => ({
            ...event,
            snapshot: {
              ...event.snapshot,
              ...resolveIndexSource(options.db, userId, event.snapshot),
            },
          })),
        }),
        200,
      );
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

    return withUserLock(userId, async () => {
      const source = resolveSource(c, userId, parsed.data);
      if ("error" in source) return source.error;

      try {
        const existingEntries = await readMemories(options.vaultRoot, userId);
        if (hasPlanTransitionTarget(existingEntries, parsed.data.text, now().toISOString())) {
          return c.json(
            {
              error: "Open Memory and edit the existing plan.",
              code: "MEMORY_CLAIM_TARGET_REQUIRED",
            },
            409,
          );
        }
        const { entry, created } = await persistMemory(options, userId, parsed.data.text, source);
        return c.json(entry, created ? 201 : 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.patch("/api/memories/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const memoryId = memoryIdFrom(c);
    if (!memoryId) return c.json({ error: "Memory not found" }, 404);
    const ownership = ownershipError(c, userId, memoryId);
    if (ownership) return ownership;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = memoryUpdateInputSchema.safeParse(body);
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
        const entries = await readMemories(options.vaultRoot, userId);
        const current = entries.find((entry) => entry.id === memoryId);
        if (!current) return c.json({ error: "Memory not found" }, 404);
        if (current.status !== "active") {
          return c.json(
            { error: "Restore this memory before editing", code: "MEMORY_NOT_ACTIVE" },
            409,
          );
        }
        const textChanged = parsed.data.text !== undefined && parsed.data.text !== current.text;
        const reviewByChanged =
          parsed.data.reviewBy !== undefined && parsed.data.reviewBy !== current.reviewBy;
        if (!textChanged && !reviewByChanged) {
          return c.json(current, 200);
        }

        const at = now().toISOString();
        const updated = memoryEntrySchema.parse({
          ...current,
          ...(textChanged
            ? { text: parsed.data.text, claim: claimForText(parsed.data.text ?? "", at, current) }
            : {}),
          ...(reviewByChanged ? { reviewBy: parsed.data.reviewBy } : {}),
          updatedAt: at,
        });
        await appendMemoryHistory(options.vaultRoot, userId, {
          action: "edited",
          at,
          snapshot: current,
        });
        const nextEntries = entries.map((entry) => (entry.id === memoryId ? updated : entry));
        await writeVaultFile(
          options.vaultRoot,
          userId,
          MEMORY_FILE_PATH,
          serializeMemoryFile(nextEntries),
        );
        syncMemoryIndex(options.db, userId, nextEntries);
        writeAuditEvent(userId, "memory.edited", memoryId);
        return c.json(updated, 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.post("/api/memories/:id/review", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const memoryId = memoryIdFrom(c);
    if (!memoryId) return c.json({ error: "Memory not found" }, 404);
    const ownership = ownershipError(c, userId, memoryId);
    if (ownership) return ownership;

    return withUserLock(userId, async () => {
      try {
        const entries = await readMemories(options.vaultRoot, userId);
        const current = entries.find((entry) => entry.id === memoryId);
        if (!current) return c.json({ error: "Memory not found" }, 404);
        if (current.status !== "active") {
          return c.json(
            { error: "Restore this memory before reviewing", code: "MEMORY_NOT_ACTIVE" },
            409,
          );
        }

        const timestamp = now();
        const at = timestamp.toISOString();
        const updated = memoryEntrySchema.parse({
          ...current,
          reviewBy: new Date(timestamp.getTime() + MEMORY_REVIEW_DAYS * DAY_MS).toISOString(),
          updatedAt: at,
        });
        await appendMemoryHistory(options.vaultRoot, userId, {
          action: "reviewed",
          at,
          snapshot: current,
        });
        const nextEntries = entries.map((entry) => (entry.id === memoryId ? updated : entry));
        await writeVaultFile(
          options.vaultRoot,
          userId,
          MEMORY_FILE_PATH,
          serializeMemoryFile(nextEntries),
        );
        syncMemoryIndex(options.db, userId, nextEntries);
        writeAuditEvent(userId, "memory.reviewed", memoryId);
        return c.json(updated, 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.delete("/api/memories/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const memoryId = memoryIdFrom(c);
    if (!memoryId) return c.json({ error: "Memory not found" }, 404);
    const ownership = ownershipError(c, userId, memoryId);
    if (ownership) return ownership;

    return withUserLock(userId, async () => {
      try {
        const entries = await readMemories(options.vaultRoot, userId);
        const current = entries.find((entry) => entry.id === memoryId);
        if (!current) return c.json({ error: "Memory not found" }, 404);
        if (current.status === "superseded") {
          return c.json(current, 200);
        }

        const at = now().toISOString();
        const updated = memoryEntrySchema.parse({
          ...current,
          status: "superseded",
          updatedAt: at,
        });
        await appendMemoryHistory(options.vaultRoot, userId, {
          action: "deleted",
          at,
          snapshot: current,
        });
        const nextEntries = entries.map((entry) => (entry.id === memoryId ? updated : entry));
        await writeVaultFile(
          options.vaultRoot,
          userId,
          MEMORY_FILE_PATH,
          serializeMemoryFile(nextEntries),
        );
        syncMemoryIndex(options.db, userId, nextEntries);
        writeAuditEvent(userId, "memory.deleted", memoryId);
        return c.json(updated, 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.post("/api/memories/forget-deleted", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    return withUserLock(userId, async () => {
      try {
        const entries = await readMemories(options.vaultRoot, userId);
        const forgottenIds = entries
          .filter((entry) => entry.status === "superseded")
          .map((entry) => entry.id);
        if (forgottenIds.length === 0) {
          return c.json(
            memoryForgetDeletedResponseSchema.parse({ ok: true, forgottenIds: [] }),
            200,
          );
        }
        await forgetMemoryEntries(userId, entries, new Set(forgottenIds));
        return c.json(memoryForgetDeletedResponseSchema.parse({ ok: true, forgottenIds }), 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.post("/api/memories/:id/forget", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const memoryId = memoryIdFrom(c);
    if (!memoryId) return c.json({ error: "Memory not found" }, 404);
    const ownership = ownershipError(c, userId, memoryId);
    if (ownership) return ownership;

    return withUserLock(userId, async () => {
      try {
        const forgottenAudit = hasForgottenAudit(userId, memoryId);
        const entries = await readMemories(options.vaultRoot, userId);
        const current = entries.find((entry) => entry.id === memoryId);
        if (!current) {
          if (forgottenAudit) return c.json(memoryForgetResponseSchema.parse({ ok: true }), 200);
          return c.json({ error: "Memory not found" }, 404);
        }
        await forgetMemoryEntries(userId, entries, new Set([memoryId]));
        return c.json(memoryForgetResponseSchema.parse({ ok: true }), 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.post("/api/memories/:id/restore", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const memoryId = memoryIdFrom(c);
    if (!memoryId) return c.json({ error: "Memory not found" }, 404);
    const ownership = ownershipError(c, userId, memoryId);
    if (ownership) return ownership;

    const body = await readOptionalJson(c);
    if ("error" in body) return body.error;
    const parsed = memoryRestoreInputSchema.safeParse(body.value);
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
        const entries = await readMemories(options.vaultRoot, userId);
        const current = entries.find((entry) => entry.id === memoryId);
        if (!current) return c.json({ error: "Memory not found" }, 404);

        let target: MemoryEntry | null = null;
        if (parsed.data.eventId) {
          const history = await readMemoryHistory(options.vaultRoot, userId);
          const event = history.find(
            (candidate) =>
              candidate.eventId === parsed.data.eventId && candidate.snapshot.id === memoryId,
          );
          if (!event) return c.json({ error: "History version not found" }, 404);
          target = event.snapshot;
        } else if (current.status === "active") {
          return c.json(current, 200);
        }

        const at = now().toISOString();
        const updated = memoryEntrySchema.parse({
          ...current,
          text: target?.text ?? current.text,
          sourceConversationId: target?.sourceConversationId ?? current.sourceConversationId,
          sourceMessageId: target?.sourceMessageId ?? current.sourceMessageId,
          status: "active",
          confidence: target?.confidence ?? current.confidence,
          reviewBy: target?.reviewBy ?? current.reviewBy,
          epistemic: target?.epistemic ?? current.epistemic,
          updatedAt: at,
        });
        if (target) {
          if (target.claim) updated.claim = target.claim;
          else delete updated.claim;
        }
        await appendMemoryHistory(options.vaultRoot, userId, {
          action: "restored",
          at,
          snapshot: current,
        });
        const nextEntries = entries.map((entry) => (entry.id === memoryId ? updated : entry));
        await writeVaultFile(
          options.vaultRoot,
          userId,
          MEMORY_FILE_PATH,
          serializeMemoryFile(nextEntries),
        );
        syncMemoryIndex(options.db, userId, nextEntries);
        writeAuditEvent(userId, "memory.restored", memoryId);
        return c.json(updated, 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });
}
