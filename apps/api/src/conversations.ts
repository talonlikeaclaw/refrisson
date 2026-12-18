import { createHash, randomUUID } from "node:crypto";
import {
  type ChatStreamEvent,
  type Citation,
  chatStreamEventSchema,
  citationSchema,
  conversationCreateInputSchema,
  conversationListQuerySchema,
  conversationListResponseSchema,
  conversationMessageListQuerySchema,
  conversationMessageListResponseSchema,
  conversationMessageSchema,
  conversationSchema,
  conversationUpdateInputSchema,
  deleteConversationResponseSchema,
  idempotencyKeySchema,
  type MessageStatus,
  memoryProposalResponseSchema,
  messageEditInputSchema,
  messageFeedbackInputSchema,
  messageFeedbackResponseSchema,
  messageRetryInputSchema,
  messageSendInputSchema,
  stopConversationResponseSchema,
} from "@refrisson/shared";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { AppAuth } from "./auth.js";
import type { CredentialConfig, SearchConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { conversations, messageRequests, messageSources, messages } from "./db/schema.js";
import { createMemoryTools } from "./memory-tools.js";
import {
  type AssistantHistoryMessage,
  type AssistantSession,
  createAssistantSession,
  MEMORY_PROPOSAL_PROMPT,
  MEMORY_PROPOSAL_SYSTEM_PROMPT,
  ProviderCallError,
} from "./provider-call.js";
import { SearchError } from "./search.js";
import { type ActiveTurn, createTurnRegistry, type TurnRegistry } from "./turns.js";
import { createWebTools, type PageFetcher, type WebToolRun } from "./web-tools.js";

type TurnToolRun = Pick<WebToolRun, "tools" | "citations" | "setCitationEmitter">;
type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;
type MessageRequestRow = typeof messageRequests.$inferSelect;
type MessageSourceRow = typeof messageSources.$inferSelect;

const HISTORY_MAX_MESSAGES = 40;
const HISTORY_MAX_CHARS = 60_000;
const MEMORY_PROPOSAL_MAX_CHARS = 500;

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
  searchConfig: SearchConfig;
  vaultRoot: string;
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

function conversationFromRow(row: ConversationRow) {
  return conversationSchema.parse({
    id: row.id,
    title: row.title,
    incognito: row.incognito,
    pinnedAt: row.pinnedAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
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
    sequence: row.sequence,
    citations,
    feedback: row.feedback,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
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

function loadConversationHistory(
  db: AppDatabase,
  userId: string,
  conversationId: string,
  beforeSequence?: number,
): AssistantHistoryMessage[] {
  const filters = [eq(messages.conversationId, conversationId), eq(messages.userId, userId)];
  if (beforeSequence !== undefined) {
    filters.push(lt(messages.sequence, beforeSequence));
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

function ssePayload(event: ChatStreamEvent): { event: string; data: string } {
  const parsed = chatStreamEventSchema.parse(event);
  return { event: parsed.type, data: JSON.stringify(parsed) };
}

export function registerConversationRoutes(app: Hono, options: ConversationRoutesOptions): void {
  const now = options.now ?? (() => new Date());
  const turns = options.turns ?? createTurnRegistry();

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
  ): { row: ConversationRow } | { error: Response } {
    const row = options.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .get();
    if (!row) return { error: c.json({ error: "Conversation not found" }, 404) };
    if (row.userId !== userId) return { error: c.json({ error: "Forbidden" }, 403) };
    return { row };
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
    scope: "send" | "retry" | "edit",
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

  function existingRequestResponse(
    c: Context,
    existing: MessageRequestRow | undefined,
    conversationId: string,
    hash: string,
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
    return replayRequest(c, existing);
  }

  function activeConflict(c: Context): Response {
    return c.json({ error: "Conversation has an active reply", code: "CONVERSATION_BUSY" }, 409);
  }

  function incognitoUnavailable(c: Context, status: 400 | 403 = 400): Response {
    return c.json(
      {
        error: "Incognito conversations are not available yet",
        code: "INCOGNITO_UNAVAILABLE",
      },
      status,
    );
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

  function createTurnTools(userId: string, search: boolean): TurnToolRun {
    if (search) {
      return createWebTools({
        db: options.db,
        credentialConfig: options.credentialConfig,
        searchConfig: options.searchConfig,
        userId,
        fetchPage: options.fetchPage,
      });
    }
    return createMemoryTools({ vaultRoot: options.vaultRoot, userId });
  }

  async function disposeSession(session: AssistantSession): Promise<void> {
    await session.dispose().catch(() => undefined);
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
      tx.update(conversations)
        .set({ updatedAt: timestamp })
        .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
        .run();
    });
  }

  function streamTurn(
    c: Context,
    input: {
      session: AssistantSession;
      userId: string;
      conversationId: string;
      userMessageId: string;
      assistantMessageId: string;
      requestId: string;
      prompt: string;
      model: string;
      toolRun?: TurnToolRun;
    },
  ): Response {
    let stopped = false;
    const { promise: done, resolve: resolveDone } = Promise.withResolvers<void>();
    const activeTurn: ActiveTurn = {
      assistantMessageId: input.assistantMessageId,
      stop: async () => {
        stopped = true;
        await input.session.abort();
      },
      done,
    };
    turns.set(input.userId, input.conversationId, activeTurn);
    c.header("X-User-Message-Id", input.userMessageId);
    c.header("X-Assistant-Message-Id", input.assistantMessageId);
    c.header("X-Model", input.model);

    try {
      return streamSSE(c, async (stream) => {
        let clientDisconnected = false;
        let content = "";
        let sawError = false;
        let errorMessage: string | null = null;
        let writeChain: Promise<void> = Promise.resolve();

        const queueWrite = (event: ChatStreamEvent): void => {
          const parsed = chatStreamEventSchema.parse(event);
          if (parsed.type === "message.delta") content += parsed.delta;
          if (parsed.type === "error") {
            sawError = true;
            errorMessage = parsed.message;
          }
          writeChain = writeChain.then(async () => {
            if (clientDisconnected) return;
            try {
              await stream.writeSSE({ event: parsed.type, data: JSON.stringify(parsed) });
            } catch {
              clientDisconnected = true;
              stopped = true;
              await input.session.abort().catch(() => undefined);
            }
          });
        };

        stream.onAbort(() => {
          clientDisconnected = true;
          stopped = true;
          void input.session.abort().catch(() => undefined);
        });

        let status: MessageStatus = "error";
        input.toolRun?.setCitationEmitter((citation) => {
          queueWrite({ type: "citation", citation });
        });
        try {
          try {
            await input.session.run(input.prompt, queueWrite);
          } catch {
            if (!sawError) {
              sawError = true;
              errorMessage = "Assistant reply failed";
              queueWrite({ type: "error", message: errorMessage });
            }
          }
          await writeChain;
          status = sawError ? "error" : stopped ? "stopped" : "complete";
        } finally {
          try {
            persistTurn(
              input.requestId,
              input.userId,
              input.conversationId,
              input.assistantMessageId,
              status,
              content,
              errorMessage,
              input.toolRun?.citations() ?? [],
            );
          } catch {
            // The conversation may have been deleted while the stream was active.
          }
          input.toolRun?.setCitationEmitter(undefined);
          turns.delete(input.userId, input.conversationId, activeTurn);
          await disposeSession(input.session);
          resolveDone();
        }
      });
    } catch (error) {
      turns.delete(input.userId, input.conversationId, activeTurn);
      void disposeSession(input.session).finally(resolveDone);
      throw error;
    }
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

    if (parsed.data.incognito) return incognitoUnavailable(c);

    const timestamp = now();
    const [created] = await options.db
      .insert(conversations)
      .values({
        id: randomUUID(),
        userId,
        title: parsed.data.title ?? null,
        incognito: false,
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
    return c.json(conversationFromRow(owned.row), 200);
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

    const timestamp = now();
    const updates: Partial<typeof conversations.$inferInsert> = {
      updatedAt: timestamp,
    };
    if (parsed.data.title !== undefined) updates.title = parsed.data.title;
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
    if (owned.row.incognito) return incognitoUnavailable(c, 403);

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
    if (owned.row.incognito) return incognitoUnavailable(c, 403);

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
    const search = parsed.data.search;
    const hash = requestHash(["send", conversationId, content, search]);

    const preExisting = findRequest(userId, "send", idempotency.key);
    const preResponse = existingRequestResponse(c, preExisting, conversationId, hash);
    if (preResponse) return preResponse;

    if (turns.has(userId, conversationId)) return activeConflict(c);

    let toolRun: TurnToolRun | undefined;
    try {
      toolRun = createTurnTools(userId, search);
    } catch (error) {
      return turnSetupErrorResponse(c, error);
    }

    const history = loadConversationHistory(options.db, userId, conversationId);
    let session: AssistantSession;
    try {
      session = await createAssistantSession({
        db: options.db,
        credentialConfig: options.credentialConfig,
        vaultRoot: options.vaultRoot,
        userId,
        history,
        includeVaultMemory: !search,
        tools: toolRun?.tools,
      });
    } catch (error) {
      return sessionErrorResponse(c, error);
    }

    const postExisting = findRequest(userId, "send", idempotency.key);
    const postResponse = existingRequestResponse(c, postExisting, conversationId, hash);
    if (postResponse) {
      await disposeSession(session);
      return postResponse;
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const finalExisting = findRequest(userId, "send", idempotency.key);
    const finalResponse = existingRequestResponse(c, finalExisting, conversationId, hash);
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
    const assistantMessageId = randomUUID();
    const requestId = randomUUID();
    const requestScope = "send";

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

    return streamTurn(c, {
      session,
      userId,
      conversationId,
      userMessageId,
      assistantMessageId,
      requestId,
      prompt: content,
      toolRun,
      model,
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
    if (owned.row.incognito) {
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
    let session: AssistantSession;
    try {
      session = await createAssistantSession({
        db: options.db,
        credentialConfig: options.credentialConfig,
        vaultRoot: options.vaultRoot,
        userId,
        history,
        systemPrompt: MEMORY_PROPOSAL_SYSTEM_PROMPT,
        includeVaultMemory: false,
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
    if (owned.row.incognito) return incognitoUnavailable(c, 403);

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
    const search = parsedBody.data.search;
    const hash = requestHash(["retry", conversationId, messageId, search]);

    const preExisting = findRequest(userId, "retry", idempotency.key);
    const preResponse = existingRequestResponse(c, preExisting, conversationId, hash);
    if (preResponse) return preResponse;

    if (turns.has(userId, conversationId)) return activeConflict(c);

    const target = options.db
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
    if (!target) return c.json({ error: "Message not found" }, 404);
    if (target.role !== "assistant") {
      return c.json({ error: "Only assistant messages can be retried" }, 400);
    }
    const previousUser = options.db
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
    if (!previousUser) {
      return c.json({ error: "No user message precedes this reply" }, 400);
    }

    const history = loadConversationHistory(
      options.db,
      userId,
      conversationId,
      previousUser.sequence,
    );
    let toolRun: TurnToolRun | undefined;
    try {
      toolRun = createTurnTools(userId, search);
    } catch (error) {
      return turnSetupErrorResponse(c, error);
    }

    let session: AssistantSession;
    try {
      session = await createAssistantSession({
        db: options.db,
        credentialConfig: options.credentialConfig,
        vaultRoot: options.vaultRoot,
        userId,
        history,
        includeVaultMemory: !search,
        tools: toolRun?.tools,
      });
    } catch (error) {
      return sessionErrorResponse(c, error);
    }

    const postExisting = findRequest(userId, "retry", idempotency.key);
    const postResponse = existingRequestResponse(c, postExisting, conversationId, hash);
    if (postResponse) {
      await disposeSession(session);
      return postResponse;
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const finalExisting = findRequest(userId, "retry", idempotency.key);
    const finalResponse = existingRequestResponse(c, finalExisting, conversationId, hash);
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
    options.db.transaction((tx) => {
      tx.delete(messageSources)
        .where(and(eq(messageSources.messageId, messageId), eq(messageSources.userId, userId)))
        .run();
      tx.update(messages)
        .set({ content: "", status: "streaming", model, feedback: null, updatedAt: timestamp })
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
          userMessageId: previousUser.id,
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

    return streamTurn(c, {
      session,
      userId,
      conversationId,
      userMessageId: previousUser.id,
      assistantMessageId: messageId,
      requestId,
      prompt: previousUser.content,
      toolRun,
      model,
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
    if (owned.row.incognito) return incognitoUnavailable(c, 403);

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
    const search = parsed.data.search;
    const hash = requestHash(["edit", conversationId, messageId, content, search]);

    const preExisting = findRequest(userId, "edit", idempotency.key);
    const preResponse = existingRequestResponse(c, preExisting, conversationId, hash);
    if (preResponse) return preResponse;

    if (turns.has(userId, conversationId)) return activeConflict(c);

    const target = options.db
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
    if (!target) return c.json({ error: "Message not found" }, 404);
    if (target.role !== "user") {
      return c.json({ error: "Only user messages can be edited" }, 400);
    }

    const history = loadConversationHistory(options.db, userId, conversationId, target.sequence);
    let toolRun: TurnToolRun | undefined;
    try {
      toolRun = createTurnTools(userId, search);
    } catch (error) {
      return turnSetupErrorResponse(c, error);
    }

    let session: AssistantSession;
    try {
      session = await createAssistantSession({
        db: options.db,
        credentialConfig: options.credentialConfig,
        vaultRoot: options.vaultRoot,
        userId,
        history,
        includeVaultMemory: !search,
        tools: toolRun?.tools,
      });
    } catch (error) {
      return sessionErrorResponse(c, error);
    }

    const postExisting = findRequest(userId, "edit", idempotency.key);
    const postResponse = existingRequestResponse(c, postExisting, conversationId, hash);
    if (postResponse) {
      await disposeSession(session);
      return postResponse;
    }
    if (turns.has(userId, conversationId)) {
      await disposeSession(session);
      return activeConflict(c);
    }

    const finalExisting = findRequest(userId, "edit", idempotency.key);
    const finalResponse = existingRequestResponse(c, finalExisting, conversationId, hash);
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
    const assistantMessageId = randomUUID();
    const requestId = randomUUID();

    options.db.transaction((tx) => {
      tx.delete(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.userId, userId),
            gt(messages.sequence, target.sequence),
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
          sequence: target.sequence + 1,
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
      const oldDerivedTitle = deriveTitle(target.content);
      const nextTitle =
        target.sequence === 1 && (oldTitle === null || oldTitle === oldDerivedTitle)
          ? deriveTitle(content)
          : oldTitle;
      tx.update(conversations)
        .set({ title: nextTitle, updatedAt: timestamp })
        .where(eq(conversations.id, conversationId))
        .run();
    });

    return streamTurn(c, {
      session,
      userId,
      conversationId,
      userMessageId: messageId,
      assistantMessageId,
      requestId,
      prompt: content,
      toolRun,
      model,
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
    if (owned.row.incognito) return incognitoUnavailable(c, 403);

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
    return c.json(
      messageFeedbackResponseSchema.parse({
        messageId,
        feedback: parsed.data.feedback,
      }),
      200,
    );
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
}
