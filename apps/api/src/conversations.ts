import { createHash, randomUUID } from "node:crypto";
import {
  type ChatStreamEvent,
  type Citation,
  type ConversationMode,
  chatStreamEventSchema,
  citationSchema,
  conversationCompactResponseSchema,
  conversationCreateInputSchema,
  conversationListQuerySchema,
  conversationListResponseSchema,
  conversationMessageListQuerySchema,
  conversationMessageListResponseSchema,
  conversationMessageSchema,
  conversationModeSchema,
  conversationSchema,
  conversationUpdateInputSchema,
  DEFAULT_MESSAGE_TURN_CONTROLS,
  deleteConversationResponseSchema,
  idempotencyKeySchema,
  isToolAllowedInMode,
  type MemoryProposal,
  type MessageFeedback,
  type MessageStatus,
  type MessageTurnControls,
  memoryProposalResponseSchema,
  messageEditInputSchema,
  messageFeedbackInputSchema,
  messageFeedbackResponseSchema,
  messageRetryInputSchema,
  messageSendInputSchema,
  type NoteProposal,
  stopConversationResponseSchema,
  thinkingLevelSchema,
  type WebDomainPolicy,
} from "@refrisson/shared";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { AppAuth } from "./auth.js";
import { createChatTools } from "./chat-tools.js";
import type { CredentialConfig, SearchConfig, UsageConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { conversations, messageRequests, messageSources, messages } from "./db/schema.js";
import { createCitationIndexAllocator, createMemoryTools } from "./memory-tools.js";
import {
  resolveConversationModelSelection,
  resolveConversationThinkingLevel,
  resolveRoleModelSelection,
  roleForConversationMode,
} from "./model-defaults.js";
import { validateModelSelection } from "./models.js";
import { createNoteTools } from "./note-tools.js";
import {
  type AssistantHistoryMessage,
  type AssistantRunUsage,
  type AssistantSession,
  CONVERSATION_COMPACTION_PROMPT,
  CONVERSATION_COMPACTION_SYSTEM_PROMPT,
  createAssistantSession,
  MEMORY_PROPOSAL_PROMPT,
  MEMORY_PROPOSAL_SYSTEM_PROMPT,
  ProviderCallError,
  TITLE_PROMPT,
  TITLE_SYSTEM_PROMPT,
} from "./provider-call.js";
import type { ProviderCatalog } from "./provider-catalog.js";
import { SearchError } from "./search.js";
import { readWebDomainPolicy } from "./settings.js";
import { type ActiveTurn, createTurnRegistry, type TurnRegistry } from "./turns.js";
import { createWebTools, type PageFetcher, type WebToolRun } from "./web-tools.js";
import type { WorkspaceService } from "./workspace.js";
import { createWorkspaceTools, type WorkspaceToolRun } from "./workspace-tools.js";

type TurnToolRun = Pick<WebToolRun, "tools" | "citations" | "setCitationEmitter"> & {
  prepareContext?: (query: string) => Promise<string>;
  setProposalEmitter?: (emitter: ((proposal: MemoryProposal) => void) | undefined) => void;
  setProposalSource?: (messageId: string | null) => void;
  setNoteProposalEmitter?: (emitter: ((proposal: NoteProposal) => void) | undefined) => void;
  setRenamedEmitter?: (emitter: ((title: string) => void) | undefined) => void;
  setWorkspaceApprovalEmitter?: WorkspaceToolRun["setApprovalEmitter"];
  setWorkspaceApprovalResolvedEmitter?: WorkspaceToolRun["setApprovalResolvedEmitter"];
};
type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;
type MessageRequestRow = typeof messageRequests.$inferSelect;
type MessageSourceRow = typeof messageSources.$inferSelect;
type RequestScope = "send" | "retry" | "edit";

interface EphemeralMessage {
  id: string;
  conversationId: string;
  userId: string;
  role: "user" | "assistant";
  content: string;
  status: MessageStatus;
  model: string | null;
  mode: ConversationMode | null;
  thinkingLevel: string | null;
  controls: MessageTurnControls | null;
  feedback: MessageFeedback | null;
  sequence: number;
  citations: Citation[];
  createdAt: Date;
  updatedAt: Date;
}

interface EphemeralRequest {
  id: string;
  userId: string;
  conversationId: string;
  scope: RequestScope;
  idempotencyKey: string;
  requestHash: string;
  userMessageId: string | null;
  assistantMessageId: string | null;
  status: MessageStatus;
  errorMessage: string | null;
  responseContent: string;
  createdAt: Date;
  updatedAt: Date;
}

interface EphemeralConversation {
  id: string;
  userId: string;
  title: string | null;
  mode: ConversationMode;
  provider: string | null;
  model: string | null;
  thinkingLevel: string | null;
  contextTokens: number | null;
  contextWindow: number | null;
  summary: string | null;
  summaryThroughSequence: number | null;
  pinnedAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  messages: EphemeralMessage[];
}

type OwnedConversation =
  | { kind: "persistent"; row: ConversationRow }
  | { kind: "ephemeral"; record: EphemeralConversation };

interface LiveTurn extends ActiveTurn {
  events: ChatStreamEvent[];
  subscribers: Set<(event: ChatStreamEvent) => void>;
  finished: boolean;
  subscribe: (listener: (event: ChatStreamEvent) => void) => () => void;
}

interface TurnRunInput {
  session: AssistantSession;
  userId: string;
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  requestId: string;
  prompt: string;
  sentAt: Date;
  model: string;
  toolRun?: TurnToolRun;
  ephemeral?: EphemeralConversation;
}

const HISTORY_MAX_MESSAGES = 40;
const HISTORY_MAX_CHARS = 60_000;
const MEMORY_PROPOSAL_MAX_CHARS = 500;
const INCOGNITO_IDLE_MS = 60 * 60 * 1000;
const COMPACTION_KEEP_MESSAGES = 6;
const COMPACTION_MAX_INPUT_CHARS = 120_000;
const COMPACTION_MAX_SUMMARY_CHARS = 8_000;
const AUTO_COMPACT_MESSAGE_THRESHOLD = 30;
const AUTO_COMPACT_CHAR_THRESHOLD = 48_000;
const PARTIAL_STREAM_FLUSH_MS = 100;

const conversationIdSchema = z.uuid();
const messageIdSchema = z.uuid();
const conversationCursorSchema = z.object({
  u: z.iso.datetime(),
  i: z.string().min(1),
});

export interface ConversationRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  credentialConfig: CredentialConfig;
  usageConfig?: UsageConfig;
  catalog?: ProviderCatalog;
  searchConfig: SearchConfig;
  vaultRoot: string;
  workspace?: WorkspaceService;
  trustedOrigins: string[];
  fetchPage?: PageFetcher;
  turns?: TurnRegistry;
  now?: () => Date;
}

export function recoverInterruptedTurns(
  db: AppDatabase,
  now: () => Date = () => new Date(),
): number {
  const timestamp = now();
  let interrupted = 0;
  db.transaction((tx) => {
    const updated = tx
      .update(messages)
      .set({ status: "error", updatedAt: timestamp })
      .where(and(eq(messages.role, "assistant"), eq(messages.status, "streaming")))
      .run();
    interrupted = updated.changes;
    tx.update(messageRequests)
      .set({
        status: "error",
        errorMessage: "The reply was interrupted by a server restart.",
        updatedAt: timestamp,
      })
      .where(eq(messageRequests.status, "streaming"))
      .run();
  });
  return interrupted;
}

function storedConversationThinkingLevel(value: string | null | undefined) {
  if (!value) return null;
  const parsed = thinkingLevelSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function storedConversationMode(value: string | null | undefined): ConversationMode {
  const parsed = conversationModeSchema.safeParse(value);
  return parsed.success ? parsed.data : "act";
}

function storedMessageMode(value: string | null | undefined): ConversationMode | null {
  if (!value) return null;
  const parsed = conversationModeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function controlsFromUserMessage(message: MessageRow | EphemeralMessage): MessageTurnControls {
  if ("controls" in message) return message.controls ?? DEFAULT_MESSAGE_TURN_CONTROLS;
  return {
    search: message.searchEnabled,
    fetch: message.fetchEnabled,
    memory: message.memoryEnabled,
  };
}

function conversationFromRow(row: ConversationRow) {
  return conversationSchema.parse({
    id: row.id,
    title: row.title,
    incognito: row.incognito,
    mode: storedConversationMode(row.mode),
    provider: row.provider,
    model: row.model,
    thinkingLevel: storedConversationThinkingLevel(row.thinkingLevel),
    contextTokens: row.contextTokens,
    contextWindow: row.contextWindow,
    compacted: row.summary !== null && row.summaryThroughSequence !== null,
    pinnedAt: row.pinnedAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function conversationFromEphemeral(record: EphemeralConversation) {
  return conversationSchema.parse({
    id: record.id,
    title: record.title,
    incognito: true,
    mode: record.mode,
    provider: record.provider,
    model: record.model,
    thinkingLevel: storedConversationThinkingLevel(record.thinkingLevel),
    contextTokens: record.contextTokens,
    contextWindow: record.contextWindow,
    compacted: record.summary !== null && record.summaryThroughSequence !== null,
    pinnedAt: record.pinnedAt?.toISOString() ?? null,
    archivedAt: record.archivedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  });
}

function messageFromRow(row: MessageRow, citations: Citation[] = []) {
  return conversationMessageSchema.parse({
    id: row.id,
    conversationId: row.conversationId,
    role: row.role,
    content: row.content,
    status: row.status,
    model: row.model,
    mode: storedMessageMode(row.mode),
    thinkingLevel: storedConversationThinkingLevel(row.thinkingLevel),
    controls:
      row.role === "user"
        ? {
            search: row.searchEnabled,
            fetch: row.fetchEnabled,
            memory: row.memoryEnabled,
          }
        : null,
    sequence: row.sequence,
    citations,
    feedback: row.feedback,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function messageFromEphemeral(message: EphemeralMessage) {
  return conversationMessageSchema.parse({
    id: message.id,
    conversationId: message.conversationId,
    role: message.role,
    content: message.content,
    status: message.status,
    model: message.model,
    mode: message.mode,
    thinkingLevel: storedConversationThinkingLevel(message.thinkingLevel),
    controls: message.controls,
    sequence: message.sequence,
    citations: message.citations,
    feedback: message.feedback,
    createdAt: message.createdAt.toISOString(),
    updatedAt: message.updatedAt.toISOString(),
  });
}

function citationFromSourceRow(row: MessageSourceRow): Citation | null {
  const parsed = citationSchema.safeParse({
    id: row.refId ?? `source-${row.position}`,
    index: Math.max(1, row.position),
    kind: row.kind,
    title: row.title,
    ...(row.meta ? { meta: row.meta } : {}),
    ...(row.snippet ? { snippet: row.snippet } : {}),
    ...(row.quote ? { quote: row.quote } : {}),
    ...(row.url ? { url: row.url } : {}),
  });
  return parsed.success ? parsed.data : null;
}

function buildConversationHistory(
  rows: ReadonlyArray<{
    role: string;
    content: string;
    status: string;
    createdAt: Date;
  }>,
): AssistantHistoryMessage[] {
  const selected: AssistantHistoryMessage[] = [];
  let selectedChars = 0;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row || selected.length >= HISTORY_MAX_MESSAGES) break;
    if (row.role !== "user" && row.role !== "assistant") continue;
    if (row.status === "streaming" || row.content.trim().length === 0) continue;
    if (selected.length > 0 && selectedChars + row.content.length > HISTORY_MAX_CHARS) break;
    selected.push({
      role: row.role,
      content: row.content,
      createdAt: row.createdAt,
    });
    selectedChars += row.content.length;
  }
  selected.reverse();
  while (selected[0]?.role === "assistant") {
    selected.shift();
  }
  return selected;
}

function loadConversationHistory(
  db: AppDatabase,
  userId: string,
  conversationId: string,
  beforeSequence?: number,
  afterSequence?: number,
): AssistantHistoryMessage[] {
  const filters = [eq(messages.conversationId, conversationId), eq(messages.userId, userId)];
  if (beforeSequence !== undefined) {
    filters.push(lt(messages.sequence, beforeSequence));
  }
  if (afterSequence !== undefined) {
    filters.push(gt(messages.sequence, afterSequence));
  }
  const rows = db
    .select({
      role: messages.role,
      content: messages.content,
      status: messages.status,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(and(...filters))
    .orderBy(asc(messages.sequence))
    .all();
  return buildConversationHistory(rows);
}

function loadEphemeralHistory(
  record: EphemeralConversation,
  beforeSequence?: number,
  afterSequence?: number,
): AssistantHistoryMessage[] {
  const rows = record.messages.filter(
    (message) =>
      (beforeSequence === undefined || message.sequence < beforeSequence) &&
      (afterSequence === undefined || message.sequence > afterSequence),
  );
  return buildConversationHistory(rows);
}

function loadConversationModelContext(
  db: AppDatabase,
  userId: string,
  conversationId: string,
  beforeSequence?: number,
): { history: AssistantHistoryMessage[]; summary: string | null } {
  const row = db
    .select({
      summary: conversations.summary,
      summaryThroughSequence: conversations.summaryThroughSequence,
    })
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
    .get();
  const throughSequence = row?.summaryThroughSequence ?? undefined;
  return {
    history: loadConversationHistory(db, userId, conversationId, beforeSequence, throughSequence),
    summary: row?.summary ?? null,
  };
}

function loadEphemeralModelContext(
  record: EphemeralConversation,
  beforeSequence?: number,
): { history: AssistantHistoryMessage[]; summary: string | null } {
  return {
    history: loadEphemeralHistory(
      record,
      beforeSequence,
      record.summaryThroughSequence ?? undefined,
    ),
    summary: record.summary,
  };
}

function loadCitationsForMessages(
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

function hasTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

function deriveTitle(content: string): string {
  return content.replace(/\s+/g, " ").trim().slice(0, 80);
}

function requestHash(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function encodeConversationCursor(row: ConversationRow): string {
  return Buffer.from(
    JSON.stringify({ u: row.updatedAt.toISOString(), i: row.id }),
    "utf8",
  ).toString("base64url");
}

function decodeConversationCursor(value: string): { updatedAt: Date; id: string } | null {
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const parsed = conversationCursorSchema.safeParse(decoded);
    if (!parsed.success) return null;
    return { updatedAt: new Date(parsed.data.u), id: parsed.data.i };
  } catch {
    return null;
  }
}

function normalizeMemoryProposal(value: string): string {
  return value
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .trim()
    .slice(0, MEMORY_PROPOSAL_MAX_CHARS)
    .trim();
}

const TITLE_MAX_CHARS = 80;

function normalizeConversationTitle(value: string): string {
  return value
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”#>*\-*`]+|["'“”`]+$/g, "")
    .trim()
    .replace(/\.+$/, "")
    .trim()
    .slice(0, TITLE_MAX_CHARS)
    .trim();
}

function ssePayload(event: ChatStreamEvent): { event: string; data: string } {
  const parsed = chatStreamEventSchema.parse(event);
  return { event: parsed.type, data: JSON.stringify(parsed) };
}

export function registerConversationRoutes(
  app: Hono,
  options: ConversationRoutesOptions,
): { clearUserState: (userId: string) => Promise<void> } {
  const now = options.now ?? (() => new Date());
  const turns = options.turns ?? createTurnRegistry();
  const ephemeralConversations = new Map<string, EphemeralConversation>();
  const ephemeralRequests = new Map<string, EphemeralRequest>();
  const liveTurns = new Map<string, LiveTurn>();

  function liveTurnKey(userId: string, conversationId: string): string {
    return `${userId}:${conversationId}`;
  }

  function ephemeralRequestKey(userId: string, scope: RequestScope, key: string): string {
    return `${userId}:${scope}:${key}`;
  }

  function sweepEphemeralConversations(): void {
    const cutoff = now().getTime() - INCOGNITO_IDLE_MS;
    for (const [id, record] of ephemeralConversations) {
      if (record.updatedAt.getTime() > cutoff) continue;
      if (turns.has(record.userId, id)) continue;
      ephemeralConversations.delete(id);
      for (const [key, request] of ephemeralRequests) {
        if (request.conversationId === id) ephemeralRequests.delete(key);
      }
    }
  }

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

  async function readJson(c: Context): Promise<{ value: unknown } | { error: Response }> {
    try {
      return { value: await c.req.json() };
    } catch {
      return { error: c.json({ error: "Invalid JSON body" }, 400) };
    }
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

  function findOwnedConversation(
    c: Context,
    userId: string,
    conversationId: string,
  ): OwnedConversation | { error: Response } {
    sweepEphemeralConversations();
    const ephemeral = ephemeralConversations.get(conversationId);
    if (ephemeral) {
      if (ephemeral.userId !== userId) return { error: c.json({ error: "Forbidden" }, 403) };
      return { kind: "ephemeral", record: ephemeral };
    }
    const row = options.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .get();
    if (!row) return { error: c.json({ error: "Conversation not found" }, 404) };
    if (row.userId !== userId) return { error: c.json({ error: "Forbidden" }, 403) };
    if (row.incognito) {
      return {
        error: c.json(
          {
            error: "Incognito conversation is not available",
            code: "INCOGNITO_UNAVAILABLE",
          },
          403,
        ),
      };
    }
    return { kind: "persistent", row };
  }

  function parseIdempotencyKey(c: Context): { key: string } | { error: Response } {
    const parsed = idempotencyKeySchema.safeParse(c.req.header("idempotency-key"));
    if (!parsed.success) {
      return {
        error: c.json(
          {
            error: "A valid Idempotency-Key header is required",
            code: "INVALID_IDEMPOTENCY_KEY",
          },
          400,
        ),
      };
    }
    return { key: parsed.data };
  }

  function findRequest(
    userId: string,
    scope: RequestScope,
    key: string,
  ): MessageRequestRow | undefined {
    return options.db
      .select()
      .from(messageRequests)
      .where(
        and(
          eq(messageRequests.userId, userId),
          eq(messageRequests.scope, scope),
          eq(messageRequests.idempotencyKey, key),
        ),
      )
      .get();
  }

  function findRequestFor(
    owned: OwnedConversation,
    userId: string,
    scope: RequestScope,
    key: string,
  ): MessageRequestRow | EphemeralRequest | undefined {
    if (owned.kind === "ephemeral") {
      return ephemeralRequests.get(ephemeralRequestKey(userId, scope, key));
    }
    return findRequest(userId, scope, key);
  }

  function replayRequest(c: Context, request: MessageRequestRow): Response {
    if (request.userMessageId) c.header("X-User-Message-Id", request.userMessageId);
    if (request.assistantMessageId) {
      c.header("X-Assistant-Message-Id", request.assistantMessageId);
      const assistant = options.db
        .select({ model: messages.model })
        .from(messages)
        .where(eq(messages.id, request.assistantMessageId))
        .get();
      if (assistant?.model) c.header("X-Model", assistant.model);
    }
    c.header("X-Idempotent-Replay", "true");
    return streamSSE(c, async (stream) => {
      if (request.assistantMessageId) {
        const citations =
          loadCitationsForMessages(options.db, request.userId, [request.assistantMessageId]).get(
            request.assistantMessageId,
          ) ?? [];
        for (const citation of citations) {
          await stream.writeSSE(ssePayload({ type: "citation", citation }));
        }
      }
      if (request.status === "error") {
        const event = ssePayload({
          type: "error",
          message: request.errorMessage || "Provider request failed",
        });
        await stream.writeSSE(event);
        return;
      }
      if (request.responseContent.length > 0) {
        await stream.writeSSE(
          ssePayload({ type: "message.delta", delta: request.responseContent }),
        );
      }
      await stream.writeSSE(ssePayload({ type: "done" }));
    });
  }

  function replayEphemeralRequest(c: Context, request: EphemeralRequest): Response {
    const record = ephemeralConversations.get(request.conversationId);
    const assistant = request.assistantMessageId
      ? record?.messages.find((message) => message.id === request.assistantMessageId)
      : undefined;
    if (request.userMessageId) c.header("X-User-Message-Id", request.userMessageId);
    if (request.assistantMessageId) {
      c.header("X-Assistant-Message-Id", request.assistantMessageId);
      if (assistant?.model) c.header("X-Model", assistant.model);
    }
    c.header("X-Idempotent-Replay", "true");
    return streamSSE(c, async (stream) => {
      for (const citation of assistant?.citations ?? []) {
        await stream.writeSSE(ssePayload({ type: "citation", citation }));
      }
      if (request.status === "error") {
        const event = ssePayload({
          type: "error",
          message: request.errorMessage || "Provider request failed",
        });
        await stream.writeSSE(event);
        return;
      }
      if (request.responseContent.length > 0) {
        await stream.writeSSE(
          ssePayload({ type: "message.delta", delta: request.responseContent }),
        );
      }
      await stream.writeSSE(ssePayload({ type: "done" }));
    });
  }

  function existingRequestResponse(
    c: Context,
    existing: MessageRequestRow | EphemeralRequest | undefined,
    conversationId: string,
    hash: string,
    ephemeral: boolean,
  ): Response | null {
    if (!existing) return null;
    if (existing.conversationId !== conversationId || existing.requestHash !== hash) {
      return c.json(
        {
          error: "Idempotency-Key was used for a different request",
          code: "IDEMPOTENCY_CONFLICT",
        },
        409,
      );
    }
    if (existing.status === "streaming") {
      return c.json(
        { error: "Request is already in progress", code: "IDEMPOTENCY_IN_PROGRESS" },
        409,
      );
    }
    return ephemeral
      ? replayEphemeralRequest(c, existing as EphemeralRequest)
      : replayRequest(c, existing as MessageRequestRow);
  }

  function activeConflict(c: Context): Response {
    return c.json({ error: "Conversation has an active reply", code: "CONVERSATION_BUSY" }, 409);
  }

  function sessionErrorResponse(c: Context, error: unknown): Response {
    if (error instanceof ProviderCallError) {
      return c.json({ error: error.message, code: error.code }, 400);
    }
    return c.json({ error: "Assistant session could not be created" }, 500);
  }

  function turnSetupErrorResponse(c: Context, error: unknown): Response {
    if (error instanceof SearchError) {
      const status =
        error.code === "SEARCH_RATE_LIMITED"
          ? 429
          : error.code === "SEARCH_UNAVAILABLE" ||
              error.code === "SEARCH_TIMEOUT" ||
              error.code === "SEARCH_INVALID_RESPONSE"
            ? 502
            : 400;
      return c.json({ error: error.message, code: error.code }, status);
    }
    return sessionErrorResponse(c, error);
  }

  function resolveTurnSettings(owned: OwnedConversation, userId: string) {
    const row = owned.kind === "ephemeral" ? owned.record : owned.row;
    const mode =
      owned.kind === "ephemeral" ? owned.record.mode : storedConversationMode(owned.row.mode);
    const roleModel = resolveRoleModelSelection(
      options.db,
      options.credentialConfig,
      userId,
      roleForConversationMode(mode),
    );
    return {
      mode,
      model: resolveConversationModelSelection(row, roleModel.selection),
      thinkingLevel: resolveConversationThinkingLevel(row, roleModel.thinkingLevel),
    };
  }

  function summarizeToolArgs(args: unknown): Record<string, unknown> {
    if (!args || typeof args !== "object" || Array.isArray(args)) return {};
    const record = args as Record<string, unknown>;
    const summary: Record<string, unknown> = {};
    for (const key of ["path", "from", "to", "query", "id", "title", "url", "action", "status"]) {
      const value = record[key];
      if (typeof value === "string") summary[key] = value.slice(0, 300);
    }
    for (const key of ["content", "body", "text"]) {
      const value = record[key];
      if (typeof value === "string") summary[`${key}Bytes`] = Buffer.byteLength(value, "utf8");
    }
    return summary;
  }

  function createToolActivityRecorder(
    userId: string,
    conversationId: string,
    ephemeral: boolean,
  ): ((event: ChatStreamEvent) => void) | undefined {
    const workspace = options.workspace;
    if (!workspace || ephemeral) return undefined;
    const activityIds = new Map<string, string>();
    return (event) => {
      try {
        if (event.type === "tool.start") {
          const id = workspace.recordActivity(userId, {
            conversationId,
            kind: "tool_call",
            action: event.toolName,
            status: "running",
            summary: `${event.toolName} started`,
            metadata: { toolCallId: event.toolCallId, args: summarizeToolArgs(event.args) },
          });
          activityIds.set(event.toolCallId, id);
          return;
        }
        if (event.type === "tool.result") {
          const id = activityIds.get(event.toolCallId);
          if (id) {
            workspace.updateActivity(id, {
              status: event.isError ? "error" : "complete",
              summary: `${event.toolName} ${event.isError ? "failed" : "completed"}`,
            });
          } else {
            workspace.recordActivity(userId, {
              conversationId,
              kind: "tool_call",
              action: event.toolName,
              status: event.isError ? "error" : "complete",
              summary: `${event.toolName} ${event.isError ? "failed" : "completed"}`,
              metadata: { toolCallId: event.toolCallId },
            });
          }
        }
      } catch {
        // Activity recording must not interrupt the reply.
      }
    };
  }

  function createTurnTools(
    userId: string,
    conversationId: string,
    assistantMessageId: string,
    incognito: boolean,
    mode: ConversationMode,
    controls: MessageTurnControls,
  ): TurnToolRun | undefined {
    if (mode === "chat") return undefined;
    const webDomainPolicy: WebDomainPolicy = readWebDomainPolicy(options.db, userId);
    if (mode === "private") {
      if (!incognito || !controls.search) return undefined;
      return createWebTools({
        db: options.db,
        credentialConfig: options.credentialConfig,
        searchConfig: options.searchConfig,
        userId,
        webDomainPolicy,
        enableFetch: controls.fetch,
        fetchPage: options.fetchPage,
      });
    }
    if (incognito) return undefined;
    const allocator = createCitationIndexAllocator();
    const memoryRun = controls.memory
      ? createMemoryTools({
          vaultRoot: options.vaultRoot,
          userId,
          citationAllocator: allocator,
          proposalStore: { db: options.db, conversationId },
          now,
        })
      : undefined;
    const noteRun = createNoteTools({
      vaultRoot: options.vaultRoot,
      userId,
      citationAllocator: allocator,
      proposalStore: { db: options.db, conversationId },
    });
    const chatRun = createChatTools({
      db: options.db,
      userId,
      conversationId,
      now,
    });
    const workspaceRun =
      options.workspace && (mode === "plan" || mode === "act")
        ? createWorkspaceTools({
            service: options.workspace,
            userId,
            conversationId,
            assistantMessageId,
            mode,
          })
        : undefined;
    const webRun = controls.search
      ? createWebTools({
          db: options.db,
          credentialConfig: options.credentialConfig,
          searchConfig: options.searchConfig,
          userId,
          webDomainPolicy,
          enableFetch: controls.fetch,
          fetchPage: options.fetchPage,
          citationAllocator: allocator,
        })
      : undefined;
    const allTools = [
      ...(memoryRun?.tools ?? []),
      ...(noteRun?.tools ?? []),
      ...(webRun?.tools ?? []),
      ...(workspaceRun?.tools ?? []),
      ...chatRun.tools,
    ];
    return {
      tools: allTools.filter((tool) => isToolAllowedInMode(mode, tool.name)),
      citations() {
        return [
          ...(memoryRun?.citations() ?? []),
          ...(noteRun?.citations() ?? []),
          ...(webRun?.citations() ?? []),
        ].sort((left, right) => left.index - right.index);
      },
      async prepareContext(query) {
        if (controls.search) return "";
        const blocks: string[] = [];
        if (memoryRun) {
          const memoryContext = await memoryRun.prepareContext(query);
          if (memoryContext) blocks.push(memoryContext);
        }
        if (noteRun) {
          const noteContext = await noteRun.prepareContext(query);
          if (noteContext) blocks.push(noteContext);
        }
        return blocks.join("\n\n");
      },
      setCitationEmitter(emitter) {
        memoryRun?.setCitationEmitter(emitter);
        noteRun?.setCitationEmitter(emitter);
        webRun?.setCitationEmitter(emitter);
      },
      setProposalEmitter(emitter) {
        memoryRun?.setProposalEmitter(emitter);
      },
      setProposalSource(messageId) {
        memoryRun?.setProposalSource(messageId);
        noteRun?.setProposalSource(messageId);
      },
      setNoteProposalEmitter(emitter) {
        noteRun?.setProposalEmitter(emitter);
      },
      setRenamedEmitter(emitter) {
        chatRun.setRenamedEmitter(emitter);
      },
      setWorkspaceApprovalEmitter(emitter) {
        workspaceRun?.setApprovalEmitter(emitter);
      },
      setWorkspaceApprovalResolvedEmitter(emitter) {
        workspaceRun?.setApprovalResolvedEmitter(emitter);
      },
    };
  }

  async function disposeSession(session: AssistantSession): Promise<void> {
    await session.dispose().catch(() => undefined);
  }

  interface CompactionMessage {
    sequence: number;
    role: string;
    content: string;
    status: string;
  }

  function loadUncompactedMessages(
    owned: OwnedConversation,
    userId: string,
    beforeSequence?: number,
  ): CompactionMessage[] {
    const throughSequence =
      owned.kind === "ephemeral"
        ? owned.record.summaryThroughSequence
        : owned.row.summaryThroughSequence;
    if (owned.kind === "ephemeral") {
      return owned.record.messages
        .filter(
          (message) =>
            message.sequence > (throughSequence ?? 0) &&
            (beforeSequence === undefined || message.sequence < beforeSequence),
        )
        .sort((left, right) => left.sequence - right.sequence)
        .map((message) => ({
          sequence: message.sequence,
          role: message.role,
          content: message.content,
          status: message.status,
        }));
    }
    const filters = [
      eq(messages.conversationId, owned.row.id),
      eq(messages.userId, userId),
      gt(messages.sequence, throughSequence ?? 0),
    ];
    if (beforeSequence !== undefined) filters.push(lt(messages.sequence, beforeSequence));
    return options.db
      .select({
        sequence: messages.sequence,
        role: messages.role,
        content: messages.content,
        status: messages.status,
      })
      .from(messages)
      .where(and(...filters))
      .orderBy(asc(messages.sequence))
      .all();
  }

  function eligibleCompactionMessages(rows: readonly CompactionMessage[]): CompactionMessage[] {
    return rows.filter(
      (row) =>
        (row.role === "user" || row.role === "assistant") &&
        row.status !== "streaming" &&
        row.content.trim().length > 0,
    );
  }

  function shouldAutoCompact(rows: readonly CompactionMessage[]): boolean {
    const eligible = eligibleCompactionMessages(rows);
    if (eligible.length <= COMPACTION_KEEP_MESSAGES + 1) return false;
    const characters = eligible.reduce((total, row) => total + row.content.trim().length, 0);
    return (
      eligible.length >= AUTO_COMPACT_MESSAGE_THRESHOLD || characters >= AUTO_COMPACT_CHAR_THRESHOLD
    );
  }

  function normalizeCompactionSummary(value: string): string {
    return value.replace(/\r\n/g, "\n").trim().slice(0, COMPACTION_MAX_SUMMARY_CHARS).trim();
  }

  async function compactConversation(
    owned: OwnedConversation,
    userId: string,
    input: { beforeSequence?: number } = {},
  ): Promise<{ compacted: boolean; message: string; throughSequence?: number }> {
    const rows = loadUncompactedMessages(owned, userId, input.beforeSequence);
    const eligible = eligibleCompactionMessages(rows);
    const minimumMessages = COMPACTION_KEEP_MESSAGES + 2;
    if (eligible.length < minimumMessages) {
      return {
        compacted: false,
        message: `Keep at least ${minimumMessages} messages before compacting this conversation.`,
      };
    }
    const candidates = eligible.slice(0, -COMPACTION_KEEP_MESSAGES);
    const selected: CompactionMessage[] = [];
    let characters = 0;
    for (const row of candidates) {
      const length = row.content.trim().length + 10;
      if (selected.length >= 2 && characters + length > COMPACTION_MAX_INPUT_CHARS) break;
      selected.push(row);
      characters += length;
    }
    if (selected.length === 0) {
      return { compacted: false, message: "There is not enough older context to compact yet." };
    }
    const throughSequence = selected[selected.length - 1]?.sequence;
    if (throughSequence === undefined) {
      return { compacted: false, message: "There is not enough older context to compact yet." };
    }
    const previousSummary = owned.kind === "ephemeral" ? owned.record.summary : owned.row.summary;
    const transcript = selected
      .map((row) => `${row.role === "user" ? "User" : "Assistant"}: ${row.content.trim()}`)
      .join("\n\n");
    const promptParts: string[] = [];
    if (previousSummary?.trim()) {
      promptParts.push(`<previous_summary>\n${previousSummary.trim()}\n</previous_summary>`);
    }
    promptParts.push(`<messages_to_summarize>\n${transcript}\n</messages_to_summarize>`);
    promptParts.push(CONVERSATION_COMPACTION_PROMPT);
    const prompt = promptParts.join("\n\n");

    const supportModel = resolveRoleModelSelection(
      options.db,
      options.credentialConfig,
      userId,
      "support",
    );
    const session = await createAssistantSession({
      db: options.db,
      credentialConfig: options.credentialConfig,
      usageConfig: options.usageConfig,
      catalog: options.catalog,
      vaultRoot: options.vaultRoot,
      userId,
      provider: supportModel.selection.provider,
      model: supportModel.selection.model,
      systemPrompt: CONVERSATION_COMPACTION_SYSTEM_PROMPT,
      includeVaultMemory: false,
      thinkingLevel: supportModel.thinkingLevel,
      now,
    });
    let output = "";
    let failure: string | null = null;
    let runUsage: AssistantRunUsage | null = null;
    try {
      runUsage = await session.run(prompt, (event) => {
        if (event.type === "message.delta") output += event.delta;
        else if (event.type === "error" && failure === null) failure = event.message;
      });
    } catch {
      failure = "Compaction failed";
    } finally {
      await disposeSession(session);
    }
    if (failure !== null) throw new Error(failure);
    const summary = normalizeCompactionSummary(output);
    if (!summary) {
      return { compacted: false, message: "The model returned an empty summary." };
    }
    const timestamp = now();
    const contextWindow =
      runUsage?.contextWindow ??
      (owned.kind === "ephemeral" ? owned.record.contextWindow : owned.row.contextWindow);
    if (owned.kind === "ephemeral") {
      const record = owned.record;
      record.summary = summary;
      record.summaryThroughSequence = throughSequence;
      record.contextTokens = null;
      record.contextWindow = contextWindow;
      record.updatedAt = timestamp;
    } else {
      options.db
        .update(conversations)
        .set({
          summary,
          summaryThroughSequence: throughSequence,
          contextTokens: null,
          contextWindow,
          updatedAt: timestamp,
        })
        .where(and(eq(conversations.id, owned.row.id), eq(conversations.userId, userId)))
        .run();
    }
    return {
      compacted: true,
      message: "Context compacted. Older messages were replaced by a summary.",
      throughSequence,
    };
  }

  async function maybeAutoCompactConversation(
    owned: OwnedConversation,
    userId: string,
    beforeSequence?: number,
  ): Promise<void> {
    const rows = loadUncompactedMessages(owned, userId, beforeSequence);
    if (!shouldAutoCompact(rows)) return;
    try {
      await compactConversation(owned, userId, { beforeSequence });
    } catch {
      // Automatic compaction is best-effort; the normal turn still runs.
    }
  }

  function currentConversation(owned: OwnedConversation, userId: string) {
    if (owned.kind === "ephemeral") return conversationFromEphemeral(owned.record);
    const row = options.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, owned.row.id), eq(conversations.userId, userId)))
      .get();
    if (!row) throw new Error("Conversation not found");
    return conversationFromRow(row);
  }

  // ponytail: detection-based manual-rename guard (title still equals the derived
  // first-message title); add a title_source column if heuristics ever misfire.
  async function maybeGenerateConversationTitle(input: {
    userId: string;
    conversationId: string;
    assistantMessageId: string;
  }): Promise<void> {
    try {
      const assistant = options.db
        .select({ sequence: messages.sequence })
        .from(messages)
        .where(and(eq(messages.id, input.assistantMessageId), eq(messages.userId, input.userId)))
        .get();
      if (!assistant) return;
      const assistantRows = options.db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, input.conversationId),
            eq(messages.userId, input.userId),
            eq(messages.role, "assistant"),
          ),
        )
        .all();
      if (assistantRows.length !== 1) return;
      const firstUser = options.db
        .select({ content: messages.content })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, input.conversationId),
            eq(messages.userId, input.userId),
            eq(messages.role, "user"),
          ),
        )
        .orderBy(asc(messages.sequence))
        .limit(1)
        .get();
      const conversation = options.db
        .select({ title: conversations.title })
        .from(conversations)
        .where(
          and(eq(conversations.id, input.conversationId), eq(conversations.userId, input.userId)),
        )
        .get();
      if (!conversation || !firstUser) return;
      const derivedTitle = deriveTitle(firstUser.content);
      if (conversation.title !== derivedTitle) return;

      const history = loadConversationHistory(
        options.db,
        input.userId,
        input.conversationId,
        assistant.sequence + 1,
      );
      const supportModel = resolveRoleModelSelection(
        options.db,
        options.credentialConfig,
        input.userId,
        "support",
      );
      let session: AssistantSession;
      try {
        session = await createAssistantSession({
          db: options.db,
          credentialConfig: options.credentialConfig,
          usageConfig: options.usageConfig,
          catalog: options.catalog,
          vaultRoot: options.vaultRoot,
          userId: input.userId,
          provider: supportModel.selection.provider,
          model: supportModel.selection.model,
          history,
          systemPrompt: TITLE_SYSTEM_PROMPT,
          includeVaultMemory: false,
          thinkingLevel: supportModel.thinkingLevel,
          now,
        });
      } catch {
        return;
      }
      let output = "";
      try {
        await session.run(TITLE_PROMPT, (event) => {
          if (event.type === "message.delta") output += event.delta;
        });
      } catch {
        return;
      } finally {
        await disposeSession(session);
      }
      const title = normalizeConversationTitle(output);
      if (title.length < 3) return;
      options.db
        .update(conversations)
        .set({ title, updatedAt: now() })
        .where(
          and(
            eq(conversations.id, input.conversationId),
            eq(conversations.userId, input.userId),
            eq(conversations.title, derivedTitle),
          ),
        )
        .run();
    } catch {
      // Any failure keeps the derived first-message title.
    }
  }

  function persistTurn(
    requestId: string,
    userId: string,
    conversationId: string,
    assistantMessageId: string,
    status: MessageStatus,
    content: string,
    errorMessage: string | null,
    citations: Citation[],
    runUsage: AssistantRunUsage | null = null,
  ): void {
    const timestamp = now();
    options.db.transaction((tx) => {
      tx.update(messages)
        .set({ content, status, updatedAt: timestamp })
        .where(and(eq(messages.id, assistantMessageId), eq(messages.userId, userId)))
        .run();
      tx.update(messageRequests)
        .set({
          status,
          responseContent: content,
          errorMessage,
          updatedAt: timestamp,
        })
        .where(eq(messageRequests.id, requestId))
        .run();
      tx.delete(messageSources)
        .where(
          and(eq(messageSources.messageId, assistantMessageId), eq(messageSources.userId, userId)),
        )
        .run();
      if (citations.length > 0) {
        tx.insert(messageSources)
          .values(
            citations.map((citation) => ({
              id: randomUUID(),
              messageId: assistantMessageId,
              userId,
              spaceId: null,
              position: citation.index,
              kind: citation.kind,
              refId: citation.id,
              title: citation.title,
              meta: citation.meta ?? null,
              snippet: citation.snippet ?? null,
              quote: citation.quote ?? null,
              url: citation.url ?? null,
              createdAt: timestamp,
            })),
          )
          .run();
      }
      const conversationUpdates: Partial<typeof conversations.$inferInsert> = {
        updatedAt: timestamp,
      };
      if (runUsage?.contextTokens !== null && runUsage?.contextTokens !== undefined) {
        conversationUpdates.contextTokens = runUsage.contextTokens;
      }
      if (runUsage?.contextWindow !== null && runUsage?.contextWindow !== undefined) {
        conversationUpdates.contextWindow = runUsage.contextWindow;
      }
      tx.update(conversations)
        .set(conversationUpdates)
        .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
        .run();
    });
  }

  function persistEphemeralTurn(
    record: EphemeralConversation,
    requestId: string,
    assistantMessageId: string,
    status: MessageStatus,
    content: string,
    errorMessage: string | null,
    citations: Citation[],
    runUsage: AssistantRunUsage | null = null,
  ): void {
    const timestamp = now();
    const assistant = record.messages.find((message) => message.id === assistantMessageId);
    if (assistant) {
      assistant.content = content;
      assistant.status = status;
      assistant.citations = citations;
      assistant.updatedAt = timestamp;
    }
    for (const request of ephemeralRequests.values()) {
      if (request.id !== requestId) continue;
      request.status = status;
      request.responseContent = content;
      request.errorMessage = errorMessage;
      request.updatedAt = timestamp;
    }
    if (runUsage?.contextTokens !== null && runUsage?.contextTokens !== undefined) {
      record.contextTokens = runUsage.contextTokens;
    }
    if (runUsage?.contextWindow !== null && runUsage?.contextWindow !== undefined) {
      record.contextWindow = runUsage.contextWindow;
    }
    record.updatedAt = timestamp;
  }

  function attachLiveTurn(c: Context, live: LiveTurn): Response {
    return streamSSE(c, async (stream) => {
      if (live.finished) {
        for (const event of live.events) {
          await stream.writeSSE(ssePayload(event));
        }
        return;
      }
      let closed = false;
      let unsubscribe = () => {};
      const aborted = Promise.withResolvers<void>();
      let writeChain: Promise<void> = Promise.resolve();
      const enqueue = (event: ChatStreamEvent): void => {
        if (closed) return;
        writeChain = writeChain
          .then(async () => {
            if (closed) return;
            try {
              await stream.writeSSE(ssePayload(event));
            } catch {
              closed = true;
              unsubscribe();
            }
          })
          .catch(() => undefined);
      };
      stream.onAbort(() => {
        closed = true;
        unsubscribe();
        aborted.resolve();
      });
      const replay = [...live.events];
      unsubscribe = live.subscribe(enqueue);
      for (const event of replay) enqueue(event);
      await Promise.race([live.done, aborted.promise]);
      unsubscribe();
      if (closed) return;
      await writeChain;
    });
  }

  async function runLiveTurn(
    live: LiveTurn,
    input: TurnRunInput,
    isStopped: () => boolean,
    resolveDone: () => void,
  ): Promise<void> {
    let content = "";
    let sawError = false;
    let errorMessage: string | null = null;
    let status: MessageStatus = "error";
    let runUsage: AssistantRunUsage | null = null;
    let partialTimer: ReturnType<typeof setTimeout> | null = null;
    let lastPartialAt = 0;
    let lastPersistedContent = "";

    const publish = (event: ChatStreamEvent): void => {
      live.events.push(event);
      for (const subscriber of live.subscribers) {
        try {
          subscriber(event);
        } catch {
          // A dropped subscriber must not stop generation.
        }
      }
    };

    const clearPartialTimer = (): void => {
      if (!partialTimer) return;
      clearTimeout(partialTimer);
      partialTimer = null;
    };

    const writePartial = (): void => {
      if (content.length === 0 || content === lastPersistedContent) return;
      lastPersistedContent = content;
      const timestamp = now();
      if (input.ephemeral) {
        const assistant = input.ephemeral.messages.find(
          (message) => message.id === input.assistantMessageId,
        );
        if (assistant) {
          assistant.content = content;
          assistant.updatedAt = timestamp;
        }
        for (const request of ephemeralRequests.values()) {
          if (request.id !== input.requestId) continue;
          request.responseContent = content;
          request.updatedAt = timestamp;
        }
        return;
      }
      try {
        options.db.transaction((tx) => {
          tx.update(messages)
            .set({ content, updatedAt: timestamp })
            .where(
              and(eq(messages.id, input.assistantMessageId), eq(messages.userId, input.userId)),
            )
            .run();
          tx.update(messageRequests)
            .set({ responseContent: content, updatedAt: timestamp })
            .where(
              and(
                eq(messageRequests.id, input.requestId),
                eq(messageRequests.userId, input.userId),
              ),
            )
            .run();
        });
      } catch {
        // The conversation may have been deleted while the stream was active.
      }
    };

    const schedulePartial = (): void => {
      const current = Date.now();
      if (lastPersistedContent.length === 0 || current - lastPartialAt >= PARTIAL_STREAM_FLUSH_MS) {
        clearPartialTimer();
        lastPartialAt = current;
        writePartial();
        return;
      }
      if (partialTimer) return;
      partialTimer = setTimeout(
        () => {
          partialTimer = null;
          lastPartialAt = Date.now();
          writePartial();
        },
        Math.max(1, PARTIAL_STREAM_FLUSH_MS - (current - lastPartialAt)),
      );
      partialTimer.unref?.();
    };

    const queueWrite = (event: ChatStreamEvent): void => {
      const parsed = chatStreamEventSchema.parse(event);
      if (parsed.type === "done") return;
      if (parsed.type === "message.delta") {
        content += parsed.delta;
        schedulePartial();
      }
      if (parsed.type === "error") {
        if (isStopped()) return;
        sawError = true;
        errorMessage = parsed.message;
      }
      publish(parsed);
    };

    input.toolRun?.setCitationEmitter((citation) => {
      queueWrite({ type: "citation", citation });
    });
    input.toolRun?.setProposalEmitter?.((proposal) => {
      queueWrite({ type: "memory.proposed", proposal });
    });
    input.toolRun?.setNoteProposalEmitter?.((proposal) => {
      queueWrite({ type: "note.proposed", proposal });
    });
    input.toolRun?.setRenamedEmitter?.((title) => {
      queueWrite({ type: "conversation.renamed", title });
    });
    input.toolRun?.setWorkspaceApprovalEmitter?.((approval) => {
      queueWrite({ type: "workspace.approval", approval });
    });
    input.toolRun?.setWorkspaceApprovalResolvedEmitter?.((approvalId, status) => {
      queueWrite({ type: "workspace.approval.resolved", approvalId, status });
    });
    input.toolRun?.setProposalSource?.(input.assistantMessageId);

    try {
      let prompt = input.prompt;
      if (input.toolRun?.prepareContext) {
        try {
          const context = await input.toolRun.prepareContext(input.prompt);
          if (context.trim()) prompt = `${input.prompt}\n\n${context}`;
        } catch {
          // Saved-context lookup is best-effort; the original prompt still runs.
        }
      }
      try {
        runUsage = await input.session.run(prompt, queueWrite, input.sentAt);
      } catch {
        if (!sawError && !isStopped()) {
          sawError = true;
          errorMessage = "Assistant reply failed";
          queueWrite({ type: "error", message: errorMessage });
        }
      }
      status = sawError ? "error" : isStopped() ? "stopped" : "complete";
    } catch {
      if (!sawError && !isStopped()) {
        sawError = true;
        errorMessage = "Assistant reply failed";
        queueWrite({ type: "error", message: errorMessage });
      }
      status = sawError ? "error" : isStopped() ? "stopped" : "complete";
    } finally {
      clearPartialTimer();
      try {
        const citations = input.toolRun?.citations() ?? [];
        if (input.ephemeral) {
          persistEphemeralTurn(
            input.ephemeral,
            input.requestId,
            input.assistantMessageId,
            status,
            content,
            errorMessage,
            citations,
            runUsage,
          );
        } else {
          persistTurn(
            input.requestId,
            input.userId,
            input.conversationId,
            input.assistantMessageId,
            status,
            content,
            errorMessage,
            citations,
            runUsage,
          );
        }
      } catch {
        // The conversation may have been deleted while the stream was active.
      }
      if (!input.ephemeral && status === "complete") {
        try {
          await maybeGenerateConversationTitle(input);
        } catch {
          // Title generation is best-effort and never blocks completion.
        }
      }
      input.toolRun?.setCitationEmitter(undefined);
      input.toolRun?.setProposalEmitter?.(undefined);
      input.toolRun?.setNoteProposalEmitter?.(undefined);
      input.toolRun?.setRenamedEmitter?.(undefined);
      input.toolRun?.setWorkspaceApprovalEmitter?.(undefined);
      input.toolRun?.setWorkspaceApprovalResolvedEmitter?.(undefined);
      input.toolRun?.setProposalSource?.(null);
      try {
        options.workspace?.revokeTurnGrants(
          input.userId,
          input.conversationId,
          input.assistantMessageId,
        );
      } catch {
        // Grant cleanup must not block turn completion.
      }
      turns.delete(input.userId, input.conversationId, live);
      const key = liveTurnKey(input.userId, input.conversationId);
      if (liveTurns.get(key) === live) liveTurns.delete(key);
      try {
        await disposeSession(input.session);
      } catch {
        // Session cleanup must not block turn completion.
      }
      live.finished = true;
      if (status !== "error") publish({ type: "done" });
      resolveDone();
    }
  }

  function streamTurn(c: Context, input: TurnRunInput): Response {
    let stopped = false;
    const { promise: done, resolve: resolveDone } = Promise.withResolvers<void>();
    const subscribers = new Set<(event: ChatStreamEvent) => void>();
    const live: LiveTurn = {
      assistantMessageId: input.assistantMessageId,
      stop: async () => {
        stopped = true;
        await input.session.abort();
      },
      done,
      events: [],
      subscribers,
      finished: false,
      subscribe(listener) {
        subscribers.add(listener);
        return () => subscribers.delete(listener);
      },
    };
    turns.set(input.userId, input.conversationId, live);
    liveTurns.set(liveTurnKey(input.userId, input.conversationId), live);
    c.header("X-User-Message-Id", input.userMessageId);
    c.header("X-Assistant-Message-Id", input.assistantMessageId);
    c.header("X-Model", input.model);
    c.header("Cache-Control", "no-store");
    void runLiveTurn(live, input, () => stopped, resolveDone).catch(() => undefined);
    return attachLiveTurn(c, live);
  }

  app.get("/api/conversations", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const parsedQuery = conversationListQuerySchema.safeParse(c.req.query());
    if (!parsedQuery.success) {
      return c.json(
        {
          error: "Invalid query",
          issues: parsedQuery.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }
    const query = parsedQuery.data;

    const filters = [eq(conversations.userId, userId), eq(conversations.incognito, false)];
    filters.push(
      query.archived ? isNotNull(conversations.archivedAt) : isNull(conversations.archivedAt),
    );
    if (query.q) {
      filters.push(sql`instr(lower(coalesce(${conversations.title}, '')), lower(${query.q})) > 0`);
    }
    if (query.cursor) {
      const cursor = decodeConversationCursor(query.cursor);
      if (!cursor) return c.json({ error: "Invalid cursor" }, 400);
      const cursorFilter = or(
        lt(conversations.updatedAt, cursor.updatedAt),
        and(eq(conversations.updatedAt, cursor.updatedAt), lt(conversations.id, cursor.id)),
      );
      if (!cursorFilter) return c.json({ error: "Invalid cursor" }, 400);
      filters.push(cursorFilter);
    }

    const rows = options.db
      .select()
      .from(conversations)
      .where(and(...filters))
      .orderBy(desc(conversations.updatedAt), desc(conversations.id))
      .limit(query.limit + 1)
      .all();
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    const lastPageRow = page[page.length - 1];
    const nextCursor = hasMore && lastPageRow ? encodeConversationCursor(lastPageRow) : null;
    return c.json(
      conversationListResponseSchema.parse({
        conversations: page.map(conversationFromRow),
        nextCursor,
      }),
      200,
    );
  });

  app.post("/api/conversations", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const body = await readJson(c);
    if ("error" in body) return body.error;
    const parsed = conversationCreateInputSchema.safeParse(body.value);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const mode = parsed.data.mode ?? (parsed.data.incognito ? "private" : "act");
    if (parsed.data.incognito && mode !== "private") {
      return c.json({ error: "Incognito conversations use private mode" }, 400);
    }
    if (!parsed.data.incognito && mode === "private") {
      return c.json({ error: "Private mode is only available in incognito conversations" }, 400);
    }

    if (parsed.data.provider && parsed.data.model) {
      try {
        await validateModelSelection(
          options.credentialConfig,
          { provider: parsed.data.provider, model: parsed.data.model },
          options.catalog,
        );
      } catch (error) {
        return sessionErrorResponse(c, error);
      }
    }

    const timestamp = now();
    if (parsed.data.incognito) {
      sweepEphemeralConversations();
      const record: EphemeralConversation = {
        id: randomUUID(),
        userId,
        title: parsed.data.title ?? null,
        mode,
        provider: parsed.data.provider ?? null,
        model: parsed.data.model ?? null,
        thinkingLevel: parsed.data.thinkingLevel ?? null,
        contextTokens: null,
        contextWindow: null,
        summary: null,
        summaryThroughSequence: null,
        pinnedAt: null,
        archivedAt: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        messages: [],
      };
      ephemeralConversations.set(record.id, record);
      return c.json(conversationFromEphemeral(record), 201);
    }

    const [created] = await options.db
      .insert(conversations)
      .values({
        id: randomUUID(),
        userId,
        title: parsed.data.title ?? null,
        incognito: false,
        mode,
        provider: parsed.data.provider ?? null,
        model: parsed.data.model ?? null,
        thinkingLevel: parsed.data.thinkingLevel ?? null,
        pinnedAt: null,
        archivedAt: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .returning();
    if (!created) throw new Error("Conversation insert failed");
    return c.json(conversationFromRow(created), 201);
  });

  app.get("/api/conversations/:id", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const owned = findOwnedConversation(c, userId, parsedId.data);
    if ("error" in owned) return owned.error;
    return c.json(
      owned.kind === "ephemeral"
        ? conversationFromEphemeral(owned.record)
        : conversationFromRow(owned.row),
      200,
    );
  });

  app.patch("/api/conversations/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const owned = findOwnedConversation(c, userId, parsedId.data);
    if ("error" in owned) return owned.error;

    const body = await readJson(c);
    if ("error" in body) return body.error;
    const parsed = conversationUpdateInputSchema.safeParse(body.value);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    if (parsed.data.mode !== undefined) {
      if (owned.kind === "ephemeral" && parsed.data.mode !== "private") {
        return c.json({ error: "Incognito conversations use private mode" }, 400);
      }
      if (owned.kind !== "ephemeral" && parsed.data.mode === "private") {
        return c.json({ error: "Private mode is only available in incognito conversations" }, 400);
      }
    }

    if (parsed.data.provider && parsed.data.model) {
      try {
        await validateModelSelection(
          options.credentialConfig,
          { provider: parsed.data.provider, model: parsed.data.model },
          options.catalog,
        );
      } catch (error) {
        return sessionErrorResponse(c, error);
      }
    }

    const timestamp = now();
    if (owned.kind === "ephemeral") {
      const record = owned.record;
      if (parsed.data.title !== undefined) record.title = parsed.data.title;
      if (parsed.data.mode !== undefined) record.mode = parsed.data.mode;
      if (parsed.data.provider !== undefined && parsed.data.model !== undefined) {
        record.provider = parsed.data.provider;
        record.model = parsed.data.model;
      }
      if (parsed.data.thinkingLevel !== undefined) {
        record.thinkingLevel = parsed.data.thinkingLevel;
      }
      if (parsed.data.pinned !== undefined) {
        record.pinnedAt = parsed.data.pinned ? timestamp : null;
      }
      if (parsed.data.archived !== undefined) {
        record.archivedAt = parsed.data.archived ? timestamp : null;
      }
      record.updatedAt = timestamp;
      return c.json(conversationFromEphemeral(record), 200);
    }
    const updates: Partial<typeof conversations.$inferInsert> = {
      updatedAt: timestamp,
    };
    if (parsed.data.title !== undefined) updates.title = parsed.data.title;
    if (parsed.data.mode !== undefined) updates.mode = parsed.data.mode;
    if (parsed.data.provider !== undefined && parsed.data.model !== undefined) {
      updates.provider = parsed.data.provider;
      updates.model = parsed.data.model;
    }
    if (parsed.data.thinkingLevel !== undefined) {
      updates.thinkingLevel = parsed.data.thinkingLevel;
    }
    if (parsed.data.pinned !== undefined) {
      updates.pinnedAt = parsed.data.pinned ? timestamp : null;
    }
    if (parsed.data.archived !== undefined) {
      updates.archivedAt = parsed.data.archived ? timestamp : null;
    }
    const [updated] = await options.db
      .update(conversations)
      .set(updates)
      .where(and(eq(conversations.id, parsedId.data), eq(conversations.userId, userId)))
      .returning();
    if (!updated) return c.json({ error: "Conversation not found" }, 404);
    return c.json(conversationFromRow(updated), 200);
  });

  app.delete("/api/conversations/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const owned = findOwnedConversation(c, userId, parsedId.data);
    if ("error" in owned) return owned.error;

    const active = turns.get(userId, parsedId.data);
    if (active) {
      await active.stop().catch(() => undefined);
      await active.done;
    }
    if (owned.kind === "ephemeral") {
      ephemeralConversations.delete(owned.record.id);
      for (const [key, request] of ephemeralRequests) {
        if (request.conversationId === owned.record.id) ephemeralRequests.delete(key);
      }
      return c.json(deleteConversationResponseSchema.parse({ ok: true }), 200);
    }
    try {
      options.workspace?.revokePendingApprovalsForConversation(userId, parsedId.data);
    } catch {
      // Conversation deletion must still proceed if approval cleanup fails.
    }
    options.db
      .delete(conversations)
      .where(and(eq(conversations.id, parsedId.data), eq(conversations.userId, userId)))
      .run();
    return c.json(deleteConversationResponseSchema.parse({ ok: true }), 200);
  });

  app.get("/api/conversations/:id/messages", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const owned = findOwnedConversation(c, userId, parsedId.data);
    if ("error" in owned) return owned.error;

    const parsedQuery = conversationMessageListQuerySchema.safeParse(c.req.query());
    if (!parsedQuery.success) {
      return c.json(
        {
          error: "Invalid query",
          issues: parsedQuery.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }
    const query = parsedQuery.data;
    if (owned.kind === "ephemeral") {
      const candidates = owned.record.messages.filter(
        (message) => query.cursor === undefined || message.sequence < query.cursor,
      );
      const rowsDesc = [...candidates]
        .sort((left, right) => right.sequence - left.sequence)
        .slice(0, query.limit + 1);
      const hasMore = rowsDesc.length > query.limit;
      const pageDesc = rowsDesc.slice(0, query.limit);
      const oldestPageMessage = pageDesc[pageDesc.length - 1];
      const nextCursor = hasMore && oldestPageMessage ? String(oldestPageMessage.sequence) : null;
      const pageAsc = pageDesc.reverse();
      return c.json(
        conversationMessageListResponseSchema.parse({
          messages: pageAsc.map(messageFromEphemeral),
          nextCursor,
        }),
        200,
      );
    }
    const filters = [eq(messages.conversationId, parsedId.data), eq(messages.userId, userId)];
    if (query.cursor !== undefined) {
      filters.push(lt(messages.sequence, query.cursor));
    }
    const rowsDesc = options.db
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
    const pageAsc = pageDesc.reverse();
    const citationsByMessage = loadCitationsForMessages(
      options.db,
      userId,
      pageAsc.map((row) => row.id),
    );
    return c.json(
      conversationMessageListResponseSchema.parse({
        messages: pageAsc.map((row) => messageFromRow(row, citationsByMessage.get(row.id) ?? [])),
        nextCursor,
      }),
      200,
    );
  });

  app.post("/api/conversations/:id/messages", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const conversationId = parsedId.data;
    const owned = findOwnedConversation(c, userId, conversationId);
    if ("error" in owned) return owned.error;
    const ephemeral = owned.kind === "ephemeral";

    const idempotency = parseIdempotencyKey(c);
    if ("error" in idempotency) return idempotency.error;
    const body = await readJson(c);
    if ("error" in body) return body.error;
    const parsed = messageSendInputSchema.safeParse(body.value);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }
    const content = parsed.data.content;
    const controls: MessageTurnControls = ephemeral
      ? { search: parsed.data.search, fetch: parsed.data.fetch, memory: false }
      : {
          search: parsed.data.search,
          fetch: parsed.data.fetch,
          memory: parsed.data.memory,
        };
    const hash = requestHash([
      "send",
      conversationId,
      content,
      controls.search,
      controls.fetch,
      controls.memory,
    ]);

    const preExisting = findRequestFor(owned, userId, "send", idempotency.key);
    const preResponse = existingRequestResponse(c, preExisting, conversationId, hash, ephemeral);
    if (preResponse) return preResponse;

    if (turns.has(userId, conversationId)) return activeConflict(c);

    await maybeAutoCompactConversation(owned, userId);
    const turn = resolveTurnSettings(owned, userId);
    const webSearch = controls.search && turn.mode !== "chat";
    const assistantMessageId = randomUUID();
    let toolRun: TurnToolRun | undefined;
    try {
      toolRun = createTurnTools(
        userId,
        conversationId,
        assistantMessageId,
        ephemeral,
        turn.mode,
        controls,
      );
    } catch (error) {
      return turnSetupErrorResponse(c, error);
    }

    const modelContext =
      owned.kind === "ephemeral"
        ? loadEphemeralModelContext(owned.record)
        : loadConversationModelContext(options.db, userId, conversationId);
    let session: AssistantSession;
    try {
      session = await createAssistantSession({
        db: options.db,
        credentialConfig: options.credentialConfig,
        usageConfig: options.usageConfig,
        catalog: options.catalog,
        vaultRoot: options.vaultRoot,
        userId,
        provider: turn.model.provider,
        model: turn.model.model,
        mode: turn.mode,
        history: modelContext.history,
        conversationSummary: modelContext.summary,
        includeVaultMemory: !webSearch && !ephemeral,
        includeMemoryContext: controls.memory,
        tools: toolRun?.tools,
        thinkingLevel: turn.thinkingLevel,
        onEvent: createToolActivityRecorder(userId, conversationId, ephemeral),
        now,
      });
    } catch (error) {
      return sessionErrorResponse(c, error);
    }

    const postExisting = findRequestFor(owned, userId, "send", idempotency.key);
    const postResponse = existingRequestResponse(c, postExisting, conversationId, hash, ephemeral);
    if (postResponse) {
      await disposeSession(session);
      return postResponse;
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const finalExisting = findRequestFor(owned, userId, "send", idempotency.key);
    const finalResponse = existingRequestResponse(
      c,
      finalExisting,
      conversationId,
      hash,
      ephemeral,
    );
    if (finalResponse) {
      await disposeSession(session);
      return finalResponse;
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const timestamp = now();
    const model = `${session.provider}/${session.model}`;
    const userMessageId = randomUUID();
    const requestId = randomUUID();
    const requestScope = "send";

    if (owned.kind === "ephemeral") {
      const record = owned.record;
      const last = record.messages.reduce(
        (maximum, message) => Math.max(maximum, message.sequence),
        0,
      );
      const sequence = last + 1;
      record.messages.push(
        {
          id: userMessageId,
          conversationId,
          userId,
          role: "user",
          content,
          status: "complete",
          model: null,
          mode: null,
          thinkingLevel: null,
          controls,
          feedback: null,
          sequence,
          citations: [],
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: assistantMessageId,
          conversationId,
          userId,
          role: "assistant",
          content: "",
          status: "streaming",
          model,
          mode: turn.mode,
          thinkingLevel: session.thinkingLevel,
          controls: null,
          feedback: null,
          sequence: sequence + 1,
          citations: [],
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      );
      record.title = record.title ?? deriveTitle(content);
      record.updatedAt = timestamp;
      ephemeralRequests.set(ephemeralRequestKey(userId, requestScope, idempotency.key), {
        id: requestId,
        userId,
        conversationId,
        scope: requestScope,
        idempotencyKey: idempotency.key,
        requestHash: hash,
        userMessageId,
        assistantMessageId,
        status: "streaming",
        errorMessage: null,
        responseContent: "",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    } else {
      options.db.transaction((tx) => {
        const titleRow = tx
          .select({ title: conversations.title })
          .from(conversations)
          .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
          .get();
        const last = tx
          .select({ sequence: messages.sequence })
          .from(messages)
          .where(eq(messages.conversationId, conversationId))
          .orderBy(desc(messages.sequence))
          .limit(1)
          .get();
        const sequence = (last?.sequence ?? 0) + 1;
        tx.insert(messages)
          .values([
            {
              id: userMessageId,
              conversationId,
              userId,
              role: "user",
              content,
              status: "complete",
              model: null,
              searchEnabled: controls.search,
              fetchEnabled: controls.fetch,
              memoryEnabled: controls.memory,
              sequence,
              createdAt: timestamp,
              updatedAt: timestamp,
            },
            {
              id: assistantMessageId,
              conversationId,
              userId,
              role: "assistant",
              content: "",
              status: "streaming",
              model,
              mode: turn.mode,
              thinkingLevel: session.thinkingLevel,
              sequence: sequence + 1,
              createdAt: timestamp,
              updatedAt: timestamp,
            },
          ])
          .run();
        tx.insert(messageRequests)
          .values({
            id: requestId,
            userId,
            conversationId,
            scope: requestScope,
            idempotencyKey: idempotency.key,
            requestHash: hash,
            userMessageId,
            assistantMessageId,
            status: "streaming",
            errorMessage: null,
            responseContent: "",
            createdAt: timestamp,
            updatedAt: timestamp,
          })
          .run();
        tx.update(conversations)
          .set({
            title: titleRow?.title ?? deriveTitle(content),
            updatedAt: timestamp,
          })
          .where(eq(conversations.id, conversationId))
          .run();
      });
    }

    return streamTurn(c, {
      session,
      userId,
      conversationId,
      userMessageId,
      assistantMessageId,
      requestId,
      prompt: content,
      sentAt: timestamp,
      toolRun,
      model,
      ephemeral: owned.kind === "ephemeral" ? owned.record : undefined,
    });
  });

  app.post("/api/conversations/:id/messages/:messageId/memory-proposal", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const conversationId = parsedId.data;
    const owned = findOwnedConversation(c, userId, conversationId);
    if ("error" in owned) return owned.error;
    if (owned.kind === "ephemeral") {
      return c.json(
        { error: "Memory proposals are not available in incognito conversations" },
        403,
      );
    }
    const parsedMessageId = messageIdSchema.safeParse(c.req.param("messageId"));
    if (!parsedMessageId.success) return c.json({ error: "Message not found" }, 404);
    const target = options.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, parsedMessageId.data),
          eq(messages.conversationId, conversationId),
          eq(messages.userId, userId),
        ),
      )
      .get();
    if (!target) return c.json({ error: "Message not found" }, 404);
    if (target.role !== "assistant") {
      return c.json({ error: "Only assistant messages can be proposed" }, 400);
    }
    if (turns.has(userId, conversationId)) return activeConflict(c);

    const history = loadConversationHistory(
      options.db,
      userId,
      conversationId,
      target.sequence + 1,
    );
    const supportModel = resolveRoleModelSelection(
      options.db,
      options.credentialConfig,
      userId,
      "support",
    );
    let session: AssistantSession;
    try {
      session = await createAssistantSession({
        db: options.db,
        credentialConfig: options.credentialConfig,
        usageConfig: options.usageConfig,
        catalog: options.catalog,
        vaultRoot: options.vaultRoot,
        userId,
        provider: supportModel.selection.provider,
        model: supportModel.selection.model,
        history,
        systemPrompt: MEMORY_PROPOSAL_SYSTEM_PROMPT,
        includeVaultMemory: false,
        thinkingLevel: supportModel.thinkingLevel,
        now,
      });
    } catch (error) {
      return sessionErrorResponse(c, error);
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const { promise: done, resolve: resolveDone } = Promise.withResolvers<void>();
    const activeTurn: ActiveTurn = {
      assistantMessageId: target.id,
      stop: async () => {
        await session.abort();
      },
      done,
    };
    turns.set(userId, conversationId, activeTurn);
    const onAbort = () => {
      void session.abort().catch(() => undefined);
    };
    c.req.raw.signal.addEventListener("abort", onAbort, { once: true });

    let output = "";
    let failure: string | null = null;
    try {
      await session.run(MEMORY_PROPOSAL_PROMPT, (event) => {
        if (event.type === "message.delta") {
          output += event.delta;
        } else if (event.type === "error" && failure === null) {
          failure = event.message;
        }
      });
    } catch {
      failure = "Memory proposal failed";
    } finally {
      c.req.raw.signal.removeEventListener("abort", onAbort);
      turns.delete(userId, conversationId, activeTurn);
      await disposeSession(session);
      resolveDone();
    }
    if (failure !== null) {
      return c.json({ error: failure }, 502);
    }
    return c.json(
      memoryProposalResponseSchema.parse({ text: normalizeMemoryProposal(output) }),
      200,
    );
  });

  app.post("/api/conversations/:id/messages/:messageId/retry", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const conversationId = parsedId.data;
    const owned = findOwnedConversation(c, userId, conversationId);
    if ("error" in owned) return owned.error;
    const ephemeral = owned.kind === "ephemeral";

    const parsedMessageId = messageIdSchema.safeParse(c.req.param("messageId"));
    if (!parsedMessageId.success) return c.json({ error: "Message not found" }, 404);
    const messageId = parsedMessageId.data;

    const idempotency = parseIdempotencyKey(c);
    if ("error" in idempotency) return idempotency.error;
    const body = await readOptionalJson(c);
    if ("error" in body) return body.error;
    const parsedBody = messageRetryInputSchema.safeParse(body.value);
    if (!parsedBody.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsedBody.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }
    let target: MessageRow | EphemeralMessage | undefined;
    if (owned.kind === "ephemeral") {
      target = owned.record.messages.find((message) => message.id === messageId);
    } else {
      target = options.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, messageId),
            eq(messages.conversationId, conversationId),
            eq(messages.userId, userId),
          ),
        )
        .get();
    }
    if (!target) return c.json({ error: "Message not found" }, 404);
    if (target.role !== "assistant") {
      return c.json({ error: "Only assistant messages can be retried" }, 400);
    }
    let previousUser: MessageRow | EphemeralMessage | undefined;
    if (owned.kind === "ephemeral") {
      previousUser = owned.record.messages
        .filter((message) => message.role === "user" && message.sequence < target.sequence)
        .sort((left, right) => right.sequence - left.sequence)[0];
    } else {
      previousUser = options.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.userId, userId),
            eq(messages.role, "user"),
            lt(messages.sequence, target.sequence),
          ),
        )
        .orderBy(desc(messages.sequence))
        .limit(1)
        .get();
    }
    if (!previousUser) {
      return c.json({ error: "No user message precedes this reply" }, 400);
    }
    const precedingUser = previousUser;
    const controls = controlsFromUserMessage(precedingUser);
    const hash = requestHash([
      "retry",
      conversationId,
      messageId,
      controls.search,
      controls.fetch,
      controls.memory,
    ]);

    const preExisting = findRequestFor(owned, userId, "retry", idempotency.key);
    const preResponse = existingRequestResponse(c, preExisting, conversationId, hash, ephemeral);
    if (preResponse) return preResponse;

    if (turns.has(userId, conversationId)) return activeConflict(c);

    await maybeAutoCompactConversation(owned, userId, precedingUser.sequence);
    const modelContext =
      owned.kind === "ephemeral"
        ? loadEphemeralModelContext(owned.record, precedingUser.sequence)
        : loadConversationModelContext(options.db, userId, conversationId, precedingUser.sequence);
    const turn = resolveTurnSettings(owned, userId);
    const webSearch = controls.search && turn.mode !== "chat";
    const assistantMessageId = messageId;
    let toolRun: TurnToolRun | undefined;
    try {
      toolRun = createTurnTools(
        userId,
        conversationId,
        assistantMessageId,
        ephemeral,
        turn.mode,
        controls,
      );
    } catch (error) {
      return turnSetupErrorResponse(c, error);
    }

    let session: AssistantSession;
    try {
      session = await createAssistantSession({
        db: options.db,
        credentialConfig: options.credentialConfig,
        usageConfig: options.usageConfig,
        catalog: options.catalog,
        vaultRoot: options.vaultRoot,
        userId,
        provider: turn.model.provider,
        model: turn.model.model,
        mode: turn.mode,
        history: modelContext.history,
        conversationSummary: modelContext.summary,
        includeVaultMemory: !webSearch && !ephemeral,
        includeMemoryContext: controls.memory,
        tools: toolRun?.tools,
        thinkingLevel: turn.thinkingLevel,
        onEvent: createToolActivityRecorder(userId, conversationId, ephemeral),
        now,
      });
    } catch (error) {
      return sessionErrorResponse(c, error);
    }

    const postExisting = findRequestFor(owned, userId, "retry", idempotency.key);
    const postResponse = existingRequestResponse(c, postExisting, conversationId, hash, ephemeral);
    if (postResponse) {
      await disposeSession(session);
      return postResponse;
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const finalExisting = findRequestFor(owned, userId, "retry", idempotency.key);
    const finalResponse = existingRequestResponse(
      c,
      finalExisting,
      conversationId,
      hash,
      ephemeral,
    );
    if (finalResponse) {
      await disposeSession(session);
      return finalResponse;
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const timestamp = now();
    const model = `${session.provider}/${session.model}`;
    const requestId = randomUUID();
    if (owned.kind === "ephemeral") {
      const record = owned.record;
      const targetMessage = target as EphemeralMessage;
      targetMessage.content = "";
      targetMessage.status = "streaming";
      targetMessage.model = model;
      targetMessage.mode = turn.mode;
      targetMessage.thinkingLevel = session.thinkingLevel;
      targetMessage.feedback = null;
      targetMessage.citations = [];
      targetMessage.updatedAt = timestamp;
      record.updatedAt = timestamp;
      ephemeralRequests.set(ephemeralRequestKey(userId, "retry", idempotency.key), {
        id: requestId,
        userId,
        conversationId,
        scope: "retry",
        idempotencyKey: idempotency.key,
        requestHash: hash,
        userMessageId: precedingUser.id,
        assistantMessageId: messageId,
        status: "streaming",
        errorMessage: null,
        responseContent: "",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    } else {
      options.db.transaction((tx) => {
        tx.delete(messageSources)
          .where(and(eq(messageSources.messageId, messageId), eq(messageSources.userId, userId)))
          .run();
        tx.update(messages)
          .set({
            content: "",
            status: "streaming",
            model,
            mode: turn.mode,
            thinkingLevel: session.thinkingLevel,
            feedback: null,
            updatedAt: timestamp,
          })
          .where(and(eq(messages.id, messageId), eq(messages.userId, userId)))
          .run();
        tx.insert(messageRequests)
          .values({
            id: requestId,
            userId,
            conversationId,
            scope: "retry",
            idempotencyKey: idempotency.key,
            requestHash: hash,
            userMessageId: precedingUser.id,
            assistantMessageId: messageId,
            status: "streaming",
            errorMessage: null,
            responseContent: "",
            createdAt: timestamp,
            updatedAt: timestamp,
          })
          .run();
        tx.update(conversations)
          .set({ updatedAt: timestamp })
          .where(eq(conversations.id, conversationId))
          .run();
      });
    }

    return streamTurn(c, {
      session,
      userId,
      conversationId,
      userMessageId: precedingUser.id,
      assistantMessageId: messageId,
      requestId,
      prompt: precedingUser.content,
      sentAt: precedingUser.createdAt,
      toolRun,
      model,
      ephemeral: owned.kind === "ephemeral" ? owned.record : undefined,
    });
  });

  app.post("/api/conversations/:id/messages/:messageId/edit", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const conversationId = parsedId.data;
    const owned = findOwnedConversation(c, userId, conversationId);
    if ("error" in owned) return owned.error;
    const ephemeral = owned.kind === "ephemeral";

    const parsedMessageId = messageIdSchema.safeParse(c.req.param("messageId"));
    if (!parsedMessageId.success) return c.json({ error: "Message not found" }, 404);
    const messageId = parsedMessageId.data;

    const idempotency = parseIdempotencyKey(c);
    if ("error" in idempotency) return idempotency.error;
    const body = await readJson(c);
    if ("error" in body) return body.error;
    const parsed = messageEditInputSchema.safeParse(body.value);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }
    const content = parsed.data.content;
    let target: MessageRow | EphemeralMessage | undefined;
    if (owned.kind === "ephemeral") {
      target = owned.record.messages.find((message) => message.id === messageId);
    } else {
      target = options.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, messageId),
            eq(messages.conversationId, conversationId),
            eq(messages.userId, userId),
          ),
        )
        .get();
    }
    if (!target) return c.json({ error: "Message not found" }, 404);
    if (target.role !== "user") {
      return c.json({ error: "Only user messages can be edited" }, 400);
    }
    const matchedTarget = target;
    const controls = controlsFromUserMessage(matchedTarget);
    const hash = requestHash([
      "edit",
      conversationId,
      messageId,
      content,
      controls.search,
      controls.fetch,
      controls.memory,
    ]);

    const preExisting = findRequestFor(owned, userId, "edit", idempotency.key);
    const preResponse = existingRequestResponse(c, preExisting, conversationId, hash, ephemeral);
    if (preResponse) return preResponse;

    if (turns.has(userId, conversationId)) return activeConflict(c);

    await maybeAutoCompactConversation(owned, userId, matchedTarget.sequence);
    const modelContext =
      owned.kind === "ephemeral"
        ? loadEphemeralModelContext(owned.record, matchedTarget.sequence)
        : loadConversationModelContext(options.db, userId, conversationId, matchedTarget.sequence);
    const turn = resolveTurnSettings(owned, userId);
    const webSearch = controls.search && turn.mode !== "chat";
    const assistantMessageId = randomUUID();
    let toolRun: TurnToolRun | undefined;
    try {
      toolRun = createTurnTools(
        userId,
        conversationId,
        assistantMessageId,
        ephemeral,
        turn.mode,
        controls,
      );
    } catch (error) {
      return turnSetupErrorResponse(c, error);
    }

    let session: AssistantSession;
    try {
      session = await createAssistantSession({
        db: options.db,
        credentialConfig: options.credentialConfig,
        usageConfig: options.usageConfig,
        catalog: options.catalog,
        vaultRoot: options.vaultRoot,
        userId,
        provider: turn.model.provider,
        model: turn.model.model,
        mode: turn.mode,
        history: modelContext.history,
        conversationSummary: modelContext.summary,
        includeVaultMemory: !webSearch && !ephemeral,
        includeMemoryContext: controls.memory,
        tools: toolRun?.tools,
        thinkingLevel: turn.thinkingLevel,
        onEvent: createToolActivityRecorder(userId, conversationId, ephemeral),
        now,
      });
    } catch (error) {
      return sessionErrorResponse(c, error);
    }

    const postExisting = findRequestFor(owned, userId, "edit", idempotency.key);
    const postResponse = existingRequestResponse(c, postExisting, conversationId, hash, ephemeral);
    if (postResponse) {
      await disposeSession(session);
      return postResponse;
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const finalExisting = findRequestFor(owned, userId, "edit", idempotency.key);
    const finalResponse = existingRequestResponse(
      c,
      finalExisting,
      conversationId,
      hash,
      ephemeral,
    );
    if (finalResponse) {
      await disposeSession(session);
      return finalResponse;
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const timestamp = now();
    const model = `${session.provider}/${session.model}`;
    const requestId = randomUUID();

    if (owned.kind === "ephemeral") {
      const record = owned.record;
      const targetMessage = matchedTarget as EphemeralMessage;
      const oldTitle = record.title;
      const oldDerivedTitle = deriveTitle(targetMessage.content);
      record.messages = record.messages.filter(
        (message) => message.sequence <= targetMessage.sequence,
      );
      targetMessage.content = content;
      targetMessage.updatedAt = timestamp;
      record.messages.push({
        id: assistantMessageId,
        conversationId,
        userId,
        role: "assistant",
        content: "",
        status: "streaming",
        model,
        mode: turn.mode,
        thinkingLevel: session.thinkingLevel,
        controls: null,
        feedback: null,
        sequence: targetMessage.sequence + 1,
        citations: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      if (targetMessage.sequence === 1 && (oldTitle === null || oldTitle === oldDerivedTitle)) {
        record.title = deriveTitle(content);
      }
      record.updatedAt = timestamp;
      ephemeralRequests.set(ephemeralRequestKey(userId, "edit", idempotency.key), {
        id: requestId,
        userId,
        conversationId,
        scope: "edit",
        idempotencyKey: idempotency.key,
        requestHash: hash,
        userMessageId: messageId,
        assistantMessageId,
        status: "streaming",
        errorMessage: null,
        responseContent: "",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    } else {
      options.db.transaction((tx) => {
        tx.delete(messages)
          .where(
            and(
              eq(messages.conversationId, conversationId),
              eq(messages.userId, userId),
              gt(messages.sequence, matchedTarget.sequence),
            ),
          )
          .run();
        tx.update(messages)
          .set({ content, updatedAt: timestamp })
          .where(and(eq(messages.id, messageId), eq(messages.userId, userId)))
          .run();
        tx.insert(messages)
          .values({
            id: assistantMessageId,
            conversationId,
            userId,
            role: "assistant",
            content: "",
            status: "streaming",
            model,
            mode: turn.mode,
            thinkingLevel: session.thinkingLevel,
            sequence: matchedTarget.sequence + 1,
            createdAt: timestamp,
            updatedAt: timestamp,
          })
          .run();
        tx.insert(messageRequests)
          .values({
            id: requestId,
            userId,
            conversationId,
            scope: "edit",
            idempotencyKey: idempotency.key,
            requestHash: hash,
            userMessageId: messageId,
            assistantMessageId,
            status: "streaming",
            errorMessage: null,
            responseContent: "",
            createdAt: timestamp,
            updatedAt: timestamp,
          })
          .run();
        const titleRow = tx
          .select({ title: conversations.title })
          .from(conversations)
          .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
          .get();
        const oldTitle = titleRow?.title ?? null;
        const oldDerivedTitle = deriveTitle(matchedTarget.content);
        const nextTitle =
          matchedTarget.sequence === 1 && (oldTitle === null || oldTitle === oldDerivedTitle)
            ? deriveTitle(content)
            : oldTitle;
        tx.update(conversations)
          .set({ title: nextTitle, updatedAt: timestamp })
          .where(eq(conversations.id, conversationId))
          .run();
      });
    }

    return streamTurn(c, {
      session,
      userId,
      conversationId,
      userMessageId: messageId,
      assistantMessageId,
      requestId,
      prompt: content,
      sentAt: timestamp,
      toolRun,
      model,
      ephemeral: owned.kind === "ephemeral" ? owned.record : undefined,
    });
  });

  app.put("/api/conversations/:id/messages/:messageId/feedback", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const conversationId = parsedId.data;
    const owned = findOwnedConversation(c, userId, conversationId);
    if ("error" in owned) return owned.error;

    const parsedMessageId = messageIdSchema.safeParse(c.req.param("messageId"));
    if (!parsedMessageId.success) return c.json({ error: "Message not found" }, 404);
    const messageId = parsedMessageId.data;

    const body = await readJson(c);
    if ("error" in body) return body.error;
    const parsed = messageFeedbackInputSchema.safeParse(body.value);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    if (owned.kind === "ephemeral") {
      const target = owned.record.messages.find((message) => message.id === messageId);
      if (!target) return c.json({ error: "Message not found" }, 404);
      if (target.role !== "assistant") {
        return c.json({ error: "Only assistant messages can receive feedback" }, 400);
      }
      const timestamp = now();
      target.feedback = parsed.data.feedback;
      target.updatedAt = timestamp;
      owned.record.updatedAt = timestamp;
    } else {
      const target = options.db
        .select({ id: messages.id, role: messages.role })
        .from(messages)
        .where(
          and(
            eq(messages.id, messageId),
            eq(messages.conversationId, conversationId),
            eq(messages.userId, userId),
          ),
        )
        .get();
      if (!target) return c.json({ error: "Message not found" }, 404);
      if (target.role !== "assistant") {
        return c.json({ error: "Only assistant messages can receive feedback" }, 400);
      }

      options.db
        .update(messages)
        .set({ feedback: parsed.data.feedback, updatedAt: now() })
        .where(and(eq(messages.id, messageId), eq(messages.userId, userId)))
        .run();
    }
    return c.json(
      messageFeedbackResponseSchema.parse({
        messageId,
        feedback: parsed.data.feedback,
      }),
      200,
    );
  });

  app.post("/api/conversations/:id/compact", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const owned = findOwnedConversation(c, userId, parsedId.data);
    if ("error" in owned) return owned.error;
    if (turns.has(userId, parsedId.data)) return activeConflict(c);
    try {
      const result = await compactConversation(owned, userId);
      return c.json(
        conversationCompactResponseSchema.parse({
          conversation: currentConversation(owned, userId),
          compacted: result.compacted,
          message: result.message,
        }),
        200,
      );
    } catch (error) {
      if (error instanceof ProviderCallError) return sessionErrorResponse(c, error);
      return c.json({ error: "Could not compact this conversation." }, 502);
    }
  });

  app.get("/api/conversations/:id/stream", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const owned = findOwnedConversation(c, userId, parsedId.data);
    if ("error" in owned) return owned.error;
    const live = liveTurns.get(liveTurnKey(userId, parsedId.data));
    if (!live) {
      return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
    }
    c.header("Cache-Control", "no-store");
    return attachLiveTurn(c, live);
  });

  app.post("/api/conversations/:id/stop", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedId = conversationIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Conversation not found" }, 404);
    const owned = findOwnedConversation(c, userId, parsedId.data);
    if ("error" in owned) return owned.error;

    const active = turns.get(userId, parsedId.data);
    if (!active) {
      return c.json(stopConversationResponseSchema.parse({ ok: true, stopped: false }), 200);
    }
    await active.stop().catch(() => undefined);
    return c.json(stopConversationResponseSchema.parse({ ok: true, stopped: true }), 200);
  });

  return {
    async clearUserState(userId) {
      await turns.abortUser(userId);
      for (const [id, record] of ephemeralConversations) {
        if (record.userId !== userId) continue;
        ephemeralConversations.delete(id);
        for (const [key, request] of ephemeralRequests) {
          if (request.conversationId === id) ephemeralRequests.delete(key);
        }
      }
    },
  };
}
