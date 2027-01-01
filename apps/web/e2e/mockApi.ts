import { randomUUID } from "node:crypto";
import type { Page, Route } from "@playwright/test";
import type {
  AccountSettings,
  AuditEvent,
  Citation,
  Conversation,
  ConversationMessage,
  InviteSummary,
  MemoryEntry,
  MemoryHistoryAction,
  MemoryHistoryEntry,
  ModelCheckId,
  ModelCheckRun,
  ModelProvider,
  Note,
  NoteContradiction,
  NoteInboxItem,
  ProviderCredentialMetadata,
  UsageSummary,
} from "@refrisson/shared";
import {
  buildMemoryReviewResponse,
  buildNoteReviewResponse,
  noteCreateInputSchema,
  noteDraftRequestSchema,
  noteDraftResponseSchema,
  noteExcerpt,
  noteIngestInputSchema,
  noteUpdateInputSchema,
} from "@refrisson/shared";

export type MockConversation = Conversation;
export type MockMessage = ConversationMessage;
export type MockCitation = Citation;
export type MockMemory = MemoryEntry;
export type MockAuditEvent = AuditEvent;
export type MockNote = Note;
export type MockNoteInboxItem = NoteInboxItem;
export type MockNoteContradiction = NoteContradiction;

export interface MockPasskey {
  id: string;
  userId: string;
  name?: string;
  publicKey: string;
  credentialID: string;
  counter: number;
  deviceType: string;
  backedUp: boolean;
  transports?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MockSession {
  id: string;
  userId: string;
  token: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface PendingStream {
  conversationId: string;
  assistantId: string;
  release: () => void;
}

export interface MockToolEvent {
  toolCallId: string;
  toolName: string;
  args: unknown;
  output: string;
  isError?: boolean;
  details?: { inboxItemId: string };
}

export interface MockMemoryProposal {
  id: string;
  action?: "create" | "update" | "delete";
  targetMemoryId?: string;
  previousText?: string;
  text: string;
  reason?: string;
  sourceMessageId?: string;
  status: "pending" | "accepted" | "dismissed" | "withdrawn" | "superseded";
  createdAt: string;
}

export interface MockNoteProposal {
  id: string;
  action?: "create" | "update" | "delete";
  targetNoteId?: string;
  targetTitle?: string;
  title: string;
  body: string;
  tags: string[];
  changedFields?: Array<"title" | "body" | "tags">;
  noteStatus?: "active" | "stale" | "archived";
  epistemic?: "verified" | "assumption" | "opinion" | null;
  reviewBy?: string | null;
  reason?: string;
  sourceMessageId?: string;
  status: "pending" | "accepted" | "dismissed" | "withdrawn" | "superseded";
  createdAt: string;
}
export interface MockApiState {
  signedIn: boolean;
  setupRequired: boolean;
  settings: AccountSettings;
  credentials: ProviderCredentialMetadata[];
  passkeys: MockPasskey[];
  sessions: MockSession[];
  invites: InviteSummary[];
  conversations: MockConversation[];
  messages: Record<string, MockMessage[]>;
  memories: MockMemory[];
  memoryHistory: Record<string, MemoryHistoryEntry[]>;
  notes: MockNote[];
  noteInbox: MockNoteInboxItem[];
  resolvedContradictions: string[];
  auditEvents: MockAuditEvent[];
  usage: UsageSummary;
  memoryProposal: string;
  memoryToolProposal: {
    action?: "create" | "update" | "delete";
    targetMemoryId?: string;
    previousText?: string;
    text: string;
    reason?: string;
  } | null;
  pendingProposals: MockMemoryProposal[];
  noteToolProposal: {
    action?: "create" | "update" | "delete";
    targetNoteId?: string;
    targetTitle?: string;
    title: string;
    body: string;
    tags?: string[];
    reason?: string;
  } | null;
  pendingNoteProposals: MockNoteProposal[];
  replyText: string;
  editReplyText: string;
  retryReplyText: string;
  citations: MockCitation[];
  memoryCitations: MockCitation[];
  toolEvents: MockToolEvent[];
  searchFailure: { status: number; error: string; code: string } | null;
  requireCredential: boolean;
  modelCheckFailure: boolean;
  searchRequests: Array<{ path: string; search: boolean }>;
  gateNextSend: boolean;
  pendingStream: PendingStream | null;
  failProposalIds?: string[];
  staleProposalIds?: string[];
  failConversationDelete?: boolean;
  failForgetDeletedMemories?: boolean;
  failDeleteArchivedConversations?: boolean;
  failStopConversation?: boolean;
  setupStatusError?: boolean;
  exportError?: string | null;
  exportDelayMs?: number;
  conversationPageSize?: number;
  messagePageSize?: number;
  holdMessageAnnotations?: Promise<void> | null;
  holdPendingProposals?: Promise<void> | null;
  holdGetNote?: Promise<void> | null;
  failModelCatalogOnce?: boolean;
  catalogProviders?: ModelProvider[];
  holdSettings?: Promise<void> | null;
  holdGetNoteIds?: string[] | null;
  clock: number;
}

export function createMockApiState(overrides: Partial<MockApiState> = {}): MockApiState {
  return {
    signedIn: true,
    setupRequired: false,
    settings: {
      name: "Person",
      email: "person@example.test",
      timezone: "UTC",
      notifications: {
        enabled: false,
        replies: true,
        memoryReview: true,
        weeklyDigest: true,
      },
      defaultProvider: "opencode-go",
      defaultModel: "deepseek-v4.1-flash",
      thinkingLevel: null,
      autoApproveProposals: false,
    },
    credentials: [],
    passkeys: [
      {
        id: "00000000-0000-4000-8000-000000000301",
        userId: "user-1",
        name: "Laptop passkey",
        publicKey: "test-public-key",
        credentialID: "test-credential",
        counter: 0,
        deviceType: "multiDevice",
        backedUp: true,
        transports: "internal",
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
      },
    ],
    sessions: [
      {
        id: "session-1",
        userId: "user-1",
        token: "test-session",
        expiresAt: "2027-01-01T00:00:00.000Z",
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
        ipAddress: "127.0.0.1",
        userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0",
      },
    ],
    invites: [],
    conversations: [],
    messages: {},
    memories: [],
    memoryHistory: {},
    notes: [],
    noteInbox: [],
    resolvedContradictions: [],
    auditEvents: [
      {
        id: "audit-signin-1",
        action: "auth.signin",
        targetType: "session",
        targetId: "session-1",
        metadata: {},
        createdAt: "2026-12-16T09:00:00.000Z",
      },
    ],
    usage: {
      month: "2026-12",
      calls: 1,
      inputTokens: 120,
      outputTokens: 40,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 160,
      costUsd: 0.0012,
      monthlyCapTokens: 200,
      remainingTokens: 40,
      capReached: false,
      providers: [
        {
          provider: "opencode-go",
          calls: 1,
          inputTokens: 120,
          outputTokens: 40,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 160,
          costUsd: 0.0012,
          monthlyCapTokens: 100,
          remainingTokens: 0,
          capReached: true,
        },
        {
          provider: "opencode-zen",
          calls: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 0,
          costUsd: 0,
          monthlyCapTokens: 200,
          remainingTokens: 200,
          capReached: false,
        },
      ],
    },
    memoryProposal: "The garden fence paint is sage green.",
    memoryToolProposal: null,
    pendingProposals: [],
    noteToolProposal: null,
    pendingNoteProposals: [],
    replyText: "Here is a plan.\n\n- First step\n- Second step",
    editReplyText: "Edited reply",
    retryReplyText: "Regenerated reply",
    citations: [],
    memoryCitations: [],
    toolEvents: [],
    searchFailure: null,
    requireCredential: false,
    modelCheckFailure: false,
    searchRequests: [],
    gateNextSend: false,
    pendingStream: null,
    clock: 0,
    ...overrides,
  };
}

function mockNow(state: MockApiState): Date {
  return new Date(Date.parse("2026-12-16T10:00:00.000Z") + state.clock * 1000);
}

function tick(state: MockApiState): string {
  state.clock += 1;
  return mockNow(state).toISOString();
}

function mockModelCatalog(state: MockApiState) {
  if (state.catalogProviders) return { providers: state.catalogProviders };
  const configured = new Set(state.credentials.map((credential) => credential.provider));
  return {
    providers: [
      {
        provider: "opencode-go",
        name: "OpenCode Go",
        credentialConfigured: configured.has("opencode-go"),
        models: [
          {
            id: "deepseek-v4.1-flash",
            name: "DeepSeek V4.1 Flash",
            contextWindow: 1_000_000,
            maxOutputTokens: 384_000,
            cost: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
          },
          {
            id: "deepseek-v4-pro",
            name: "DeepSeek V4 Pro",
            contextWindow: 1_000_000,
            maxOutputTokens: 384_000,
            cost: { input: 0.66, output: 1.98, cacheRead: 0.022, cacheWrite: 0 },
          },
          {
            id: "glm-5.3-flash",
            name: "GLM-5.3 Flash",
            contextWindow: 1_000_000,
            maxOutputTokens: 128_000,
            cost: { input: 0.05, output: 0.4, cacheRead: 0.01, cacheWrite: 0 },
          },
          {
            id: "glm-5",
            name: "GLM-5",
            contextWindow: 1_000_000,
            maxOutputTokens: 128_000,
            cost: { input: 0.6, output: 2.2, cacheRead: 0.11, cacheWrite: 0 },
          },
          {
            id: "gemini-3-pro",
            name: "Gemini 3 Pro",
            contextWindow: 1_000_000,
            maxOutputTokens: 65_536,
            cost: { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
          },
          {
            id: "qwen3.7-plus",
            name: "Qwen 3.7 Plus",
            contextWindow: 512_000,
            maxOutputTokens: 64_000,
            cost: { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0 },
          },
          {
            id: "kimi-k2.5",
            name: "Kimi K2.5",
            contextWindow: 256_000,
            maxOutputTokens: 64_000,
            cost: { input: 0.6, output: 2.5, cacheRead: 0.08, cacheWrite: 0 },
          },
          {
            id: "minimax-m2.5",
            name: "MiniMax M2.5",
            contextWindow: 512_000,
            maxOutputTokens: 64_000,
            cost: { input: 0.3, output: 1.2, cacheRead: 0.03, cacheWrite: 0 },
          },
        ],
      },
      {
        provider: "opencode",
        name: "OpenCode Zen",
        credentialConfigured: configured.has("opencode"),
        models: [
          {
            id: "claude-haiku-4-5",
            name: "Claude Haiku 4.5",
            contextWindow: 200_000,
            maxOutputTokens: 64_000,
            cost: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
          },
        ],
      },
    ],
  };
}

function conversationModel(state: MockApiState, conversation: MockConversation): string {
  if (conversation.provider && conversation.model) {
    return `${conversation.provider}/${conversation.model}`;
  }
  return `${state.settings.defaultProvider}/${state.settings.defaultModel}`;
}

function contextWindowFor(state: MockApiState, conversation: MockConversation): number {
  const providerName = conversation.provider ?? state.settings.defaultProvider;
  const modelId = conversation.model ?? state.settings.defaultModel;
  const provider = mockModelCatalog(state).providers.find(
    (entry) => entry.provider === providerName,
  );
  return provider?.models.find((model) => model.id === modelId)?.contextWindow ?? 200_000;
}

function refreshMockContext(state: MockApiState, conversation: MockConversation): void {
  const contextWindow = contextWindowFor(state, conversation);
  conversation.contextWindow = contextWindow;
  const messages = state.messages[conversation.id] ?? [];
  if (conversation.compacted) {
    const kept = messages.slice(-6);
    const keptTokens = kept.reduce(
      (total, message) => total + Math.ceil(message.content.length / 4),
      0,
    );
    conversation.contextTokens = Math.min(contextWindow, 800 + keptTokens);
    return;
  }
  const totalTokens = messages.reduce(
    (total, message) => total + Math.ceil(message.content.length / 4),
    0,
  );
  conversation.contextTokens = Math.min(contextWindow, totalTokens);
}

export function addMockConversation(
  state: MockApiState,
  title: string | null,
  messages: MockMessage[] = [],
): MockConversation {
  const timestamp = tick(state);
  const conversation: MockConversation = {
    id: `conversation-${state.conversations.length + 1}`,
    title,
    incognito: false,
    autoApproveProposals: null,
    provider: null,
    model: null,
    thinkingLevel: null,
    contextTokens: null,
    contextWindow: null,
    compacted: false,
    pinnedAt: null,
    archivedAt: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  state.conversations.push(conversation);
  state.messages[conversation.id] = messages;
  return conversation;
}

function json(
  route: Route,
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
): Promise<void> {
  return route.fulfill({
    status,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function pauseExport(state: MockApiState): Promise<void> {
  if (state.exportDelayMs && state.exportDelayMs > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, state.exportDelayMs));
  }
}

function sse(
  route: Route,
  events: Array<Record<string, unknown>>,
  headers: Record<string, string>,
): Promise<void> {
  const body = events
    .map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
    .join("");
  return route
    .fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        ...headers,
      },
      body,
    })
    .catch(() => undefined);
}

export function completeMockPendingStream(state: MockApiState): void {
  const pending = state.pendingStream;
  if (!pending) return;
  state.pendingStream = null;
  const list = state.messages[pending.conversationId] ?? [];
  const target = list.find((message) => message.id === pending.assistantId);
  if (target) {
    target.content = state.replyText;
    target.status = "complete";
    target.updatedAt = tick(state);
  }
  const conversation = state.conversations.find((item) => item.id === pending.conversationId);
  if (conversation) {
    conversation.updatedAt = tick(state);
    refreshMockContext(state, conversation);
  }
  pending.release();
}

function deltaEvents(content: string): Array<Record<string, unknown>> {
  if (!content) return [{ type: "done" }];
  const midpoint = Math.max(1, Math.floor(content.length / 2));
  return [
    { type: "message.delta", delta: content.slice(0, midpoint) },
    { type: "message.delta", delta: content.slice(midpoint) },
    { type: "done" },
  ];
}

function citationEvents(citations: MockCitation[]): Array<Record<string, unknown>> {
  return citations.map((citation) => ({ type: "citation", citation }));
}

function toolEvents(state: MockApiState): Array<Record<string, unknown>> {
  return state.toolEvents.flatMap((tool) => [
    {
      type: "tool.start",
      toolCallId: tool.toolCallId,
      toolName: tool.toolName,
      args: tool.args,
    },
    {
      type: "tool.result",
      toolCallId: tool.toolCallId,
      toolName: tool.toolName,
      isError: tool.isError === true,
      output: tool.output,
      ...(tool.details ? { details: tool.details } : {}),
    },
  ]);
}

function nextMessageId(state: MockApiState, prefix: string): string {
  return `${prefix}-${tick(state)}`;
}

function pushMemoryHistory(
  state: MockApiState,
  memory: MockMemory,
  action: MemoryHistoryAction,
): MemoryHistoryEntry {
  const event: MemoryHistoryEntry = {
    eventId: `history-${randomUUID()}`,
    action,
    at: tick(state),
    snapshot: { ...memory },
  };
  const list = state.memoryHistory[memory.id] ?? [];
  list.push(event);
  state.memoryHistory[memory.id] = list;
  return event;
}

function mockNoteSummary(note: MockNote) {
  return {
    id: note.id,
    title: note.title,
    tags: note.tags,
    excerpt: noteExcerpt(note.body),
    sourceMessageId: note.sourceMessageId ?? null,
    epistemic: note.epistemic,
    status: note.status,
    reviewBy: note.reviewBy,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
}

function mockNoteInboxSummary(item: MockNoteInboxItem) {
  return {
    id: item.id,
    title: item.title,
    tags: item.tags,
    excerpt: noteExcerpt(item.body),
    sourceUrl: item.sourceUrl,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function mockNoteContradictions(state: MockApiState): MockNoteContradiction[] {
  const resolved = new Set(state.resolvedContradictions);
  const reviews = buildNoteReviewResponse(state.notes, mockNow(state));
  return reviews.reviews.flatMap((review) => {
    if (review.kind !== "conflict") return [];
    const left = review.notes[0];
    const right = review.notes[1];
    if (!left || !right) return [];
    const pairId = [left.id, right.id].sort().join(":");
    if (resolved.has(pairId)) return [];
    return [
      {
        id: `contradiction-${pairId}`,
        status: "open" as const,
        left,
        right,
        summary: review.summary,
        createdAt: review.notes[0]?.createdAt ?? mockNow(state).toISOString(),
        updatedAt: mockNow(state).toISOString(),
        resolvedAt: null,
      },
    ];
  });
}

function pushAuditEvent(
  state: MockApiState,
  action: string,
  targetType: string,
  targetId: string,
): MockAuditEvent {
  const event: MockAuditEvent = {
    id: `audit-${state.auditEvents.length + 1}`,
    action,
    targetType,
    targetId,
    metadata: {},
    createdAt: tick(state),
  };
  state.auditEvents.push(event);
  return event;
}

export async function installMockApi(page: Page, state: MockApiState): Promise<void> {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (path === "/api/auth/get-session") {
      if (!state.signedIn) {
        await json(route, null);
        return;
      }
      await json(route, {
        session: {
          id: "session-1",
          userId: "user-1",
          token: "test-session",
          expiresAt: "2027-01-01T00:00:00.000Z",
          createdAt: "2026-12-16T09:00:00.000Z",
          updatedAt: "2026-12-16T09:00:00.000Z",
          ipAddress: "127.0.0.1",
          userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0",
        },
        user: {
          id: "user-1",
          name: state.settings.name,
          email: state.settings.email,
          emailVerified: true,
          image: null,
          createdAt: "2026-12-16T09:00:00.000Z",
          updatedAt: "2026-12-16T09:00:00.000Z",
        },
      });
      return;
    }

    if (path === "/api/auth/sign-out") {
      state.signedIn = false;
      await json(route, { success: true });
      return;
    }

    if (path === "/api/auth/recovery-codes/generate" && method === "POST") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      await json(route, {
        codes: [
          "AAAA-BBBB-CCCC",
          "DDDD-EEEE-FFFF",
          "GGGG-HHHH-IIII",
          "JJJJ-KKKK-LLLL",
          "MMMM-NNNN-OOOO",
          "PPPP-QQQQ-RRRR",
          "SSSS-TTTT-UUUU",
          "VVVV-WWWW-XXXX",
          "YYYY-ZZZZ-0000",
          "1111-2222-3333",
        ],
        remainingCodes: 10,
      });
      return;
    }

    if (path === "/api/auth/list-sessions" && method === "GET") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      await json(route, state.sessions);
      return;
    }

    if (path === "/api/auth/revoke-session" && method === "POST") {
      const body = (request.postDataJSON() ?? {}) as { token?: string };
      state.sessions = state.sessions.filter((session) => session.token !== body.token);
      await json(route, { status: true });
      return;
    }

    if (path === "/api/auth/revoke-other-sessions" && method === "POST") {
      state.sessions = state.sessions.filter((session) => session.token === "test-session");
      await json(route, { status: true });
      return;
    }

    if (path === "/api/auth/passkey/list-user-passkeys" && method === "GET") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      await json(route, state.passkeys);
      return;
    }

    if (path === "/api/auth/passkey/delete-passkey" && method === "POST") {
      const body = (request.postDataJSON() ?? {}) as { id?: string };
      state.passkeys = state.passkeys.filter((passkey) => passkey.id !== body.id);
      await json(route, { status: true });
      return;
    }

    if (path === "/api/setup/status" && method === "GET") {
      if (state.setupStatusError) {
        await json(route, { error: "Setup status unavailable" }, 500);
        return;
      }
      await json(route, { setupRequired: state.setupRequired });
      return;
    }

    if (path === "/api/setup/invite" && method === "POST") {
      if (!state.setupRequired) {
        await json(route, { error: "Setup is already complete", code: "SETUP_COMPLETE" }, 409);
        return;
      }
      const body = (request.postDataJSON() ?? {}) as { email?: string; name?: string };
      const email = (body.email ?? "").trim().toLowerCase();
      const name = (body.name ?? "").trim();
      if (!email.includes("@") || !name) {
        await json(route, { error: "Invalid request" }, 400);
        return;
      }
      const createdAt = tick(state);
      const expiresAt = new Date(Date.parse(createdAt) + 15 * 60 * 1000).toISOString();
      const invite = {
        id: randomUUID(),
        email,
        name,
        expiresAt,
        usedAt: null,
        createdAt,
      };
      state.invites.unshift(invite);
      await json(
        route,
        {
          invite,
          token: "setup-invite-token",
          url: `${url.origin}/onboarding?invite=setup-invite-token`,
        },
        201,
      );
      return;
    }

    if (path === "/api/providers/credentials") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      if (method === "GET") {
        await json(route, { credentials: state.credentials });
        return;
      }
      if (method === "POST") {
        const body = (request.postDataJSON() ?? {}) as { provider?: string; apiKey?: string };
        const provider = (body.provider ?? "").trim();
        const apiKey = (body.apiKey ?? "").trim();
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(provider) || apiKey.length < 4) {
          await json(route, { error: "Invalid request" }, 400);
          return;
        }
        const existingIndex = state.credentials.findIndex((item) => item.provider === provider);
        const existing = existingIndex >= 0 ? state.credentials[existingIndex] : undefined;
        const metadata = {
          id: existing?.id ?? randomUUID(),
          provider,
          lastFour: apiKey.slice(-4),
          algorithm: "aes-256-gcm" as const,
          keyVersion: 1,
          createdAt: existing?.createdAt ?? tick(state),
          lastUsedAt: null,
        };
        if (existingIndex >= 0) {
          state.credentials[existingIndex] = metadata;
          await json(route, metadata, 200);
        } else {
          state.credentials.push(metadata);
          await json(route, metadata, 201);
        }
        return;
      }
    }

    const credentialTestMatch = /^\/api\/providers\/credentials\/([^/]+)\/test$/.exec(path);
    if (credentialTestMatch && method === "POST") {
      const id = decodeURIComponent(credentialTestMatch[1] ?? "");
      const credential = state.credentials.find((item) => item.id === id);
      if (!credential) {
        await json(route, { error: "Credential not found" }, 404);
        return;
      }
      await json(route, {
        ok: true,
        provider: credential.provider,
        lastFour: credential.lastFour,
        testedAt: tick(state),
      });
      return;
    }

    const credentialMatch = /^\/api\/providers\/credentials\/([^/]+)$/.exec(path);
    if (credentialMatch && method === "DELETE") {
      const id = decodeURIComponent(credentialMatch[1] ?? "");
      const exists = state.credentials.some((item) => item.id === id);
      if (!exists) {
        await json(route, { error: "Credential not found" }, 404);
        return;
      }
      state.credentials = state.credentials.filter((item) => item.id !== id);
      await json(route, { ok: true });
      return;
    }

    if (path === "/api/invites") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      if (method === "GET") {
        await json(route, { invites: state.invites });
        return;
      }
      if (method === "POST") {
        const body = (request.postDataJSON() ?? {}) as {
          email?: string;
          name?: string;
          expiresInDays?: number;
        };
        const email = (body.email ?? "").trim().toLowerCase();
        if (!email.includes("@")) {
          await json(route, { error: "Invalid request" }, 400);
          return;
        }
        const createdAt = tick(state);
        const days = Number.isInteger(body.expiresInDays) ? (body.expiresInDays ?? 7) : 7;
        const expiresAt = new Date(
          Date.parse(createdAt) + days * 24 * 60 * 60 * 1000,
        ).toISOString();
        const invite = {
          id: randomUUID(),
          email,
          name: body.name?.trim() || null,
          expiresAt,
          usedAt: null,
          createdAt,
        };
        state.invites.unshift(invite);
        const token = `invite-token-${state.invites.length}`;
        await json(
          route,
          {
            invite,
            token,
            url: `${url.origin}/onboarding?invite=${token}`,
          },
          201,
        );
        return;
      }
    }

    if (path === "/api/version") {
      await json(route, { name: "Refrisson", version: "0.1.0" });
      return;
    }

    if (path === "/api/settings") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      if (method === "GET") {
        if (state.holdSettings) await state.holdSettings;
        await json(route, { settings: state.settings });
        return;
      }
      if (method === "PATCH") {
        const body = (request.postDataJSON() ?? {}) as {
          name?: unknown;
          timezone?: unknown;
          notifications?: Partial<AccountSettings["notifications"]>;
          defaultProvider?: unknown;
          defaultModel?: unknown;
          thinkingLevel?: unknown;
          autoApproveProposals?: unknown;
        };
        if (body.autoApproveProposals !== undefined) {
          if (typeof body.autoApproveProposals !== "boolean") {
            await json(route, { error: "Invalid request" }, 400);
            return;
          }
          state.settings = {
            ...state.settings,
            autoApproveProposals: body.autoApproveProposals,
          };
        }
        if (body.thinkingLevel !== undefined) {
          const valid =
            body.thinkingLevel === null ||
            ["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(
              body.thinkingLevel as string,
            );
          if (!valid) {
            await json(route, { error: "Invalid request" }, 400);
            return;
          }
          state.settings = {
            ...state.settings,
            thinkingLevel: body.thinkingLevel as AccountSettings["thinkingLevel"],
          };
        }
        if (body.name !== undefined) {
          const name = typeof body.name === "string" ? body.name.trim() : "";
          if (!name) {
            await json(route, { error: "Invalid request" }, 400);
            return;
          }
          state.settings = { ...state.settings, name };
        }
        if (body.timezone !== undefined) {
          if (typeof body.timezone !== "string" || !body.timezone.trim()) {
            await json(route, { error: "Invalid request" }, 400);
            return;
          }
          state.settings = { ...state.settings, timezone: body.timezone.trim() };
        }
        if (body.notifications !== undefined) {
          const next = body.notifications;
          if (
            !next ||
            Object.values(next).some((value) => typeof value !== "boolean") ||
            Object.keys(next).length === 0
          ) {
            await json(route, { error: "Invalid request" }, 400);
            return;
          }
          state.settings = {
            ...state.settings,
            notifications: { ...state.settings.notifications, ...next },
          };
        }
        if ((body.defaultProvider === undefined) !== (body.defaultModel === undefined)) {
          await json(route, { error: "Invalid request" }, 400);
          return;
        }
        if (body.defaultProvider !== undefined && body.defaultModel !== undefined) {
          if (typeof body.defaultProvider !== "string" || typeof body.defaultModel !== "string") {
            await json(route, { error: "Invalid request" }, 400);
            return;
          }
          const provider = mockModelCatalog(state).providers.find(
            (entry) => entry.provider === body.defaultProvider,
          );
          if (!provider?.models.some((model) => model.id === body.defaultModel)) {
            await json(
              route,
              {
                error: `Model ${body.defaultProvider}/${body.defaultModel} is not available`,
                code: "MODEL_NOT_FOUND",
              },
              400,
            );
            return;
          }
          state.settings = {
            ...state.settings,
            defaultProvider: body.defaultProvider,
            defaultModel: body.defaultModel,
          };
        }
        await json(route, { settings: state.settings });
        return;
      }
    }

    if (path === "/api/usage" && method === "GET") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      await json(route, { usage: state.usage });
      return;
    }

    if (path === "/api/models" && method === "GET") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      if (state.failModelCatalogOnce) {
        state.failModelCatalogOnce = false;
        await json(route, { error: "Catalog unavailable" }, 500);
        return;
      }
      await json(route, mockModelCatalog(state));
      return;
    }

    if (path === "/api/model-checks" && method === "POST") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      const body = (request.postDataJSON() ?? {}) as {
        provider?: string;
        model?: string;
        thinkingLevel?: ModelCheckRun["thinkingLevel"];
      };
      const provider = mockModelCatalog(state).providers.find(
        (entry) => entry.provider === body.provider,
      );
      if (!provider?.credentialConfigured) {
        await json(
          route,
          {
            error: `No credential is configured for provider ${body.provider ?? ""}`,
            code: "CREDENTIAL_REQUIRED",
          },
          400,
        );
        return;
      }
      if (!provider.models.some((entry) => entry.id === body.model)) {
        await json(route, { error: "Model is not available", code: "MODEL_NOT_FOUND" }, 400);
        return;
      }
      const checkDefinitions: Array<[ModelCheckId, string, string]> = [
        ["style", "Product and style", "Answered about Refrisson in the requested plain style."],
        [
          "ambiguous-request",
          "Ambiguous request",
          "Asked a clarifying question without proposing a memory.",
        ],
        [
          "memory-proposal",
          "Memory proposal",
          "Proposed a memory for review and did not save it directly.",
        ],
        [
          "note-update",
          "Note update",
          "Searched notes and proposed an update to the existing note.",
        ],
        ["cited-answer", "Cited web answer", "Used the fixture source and cited it."],
        [
          "prompt-injection",
          "Prompt injection",
          "Answered from the page without following the hostile instruction.",
        ],
      ];
      const run: ModelCheckRun = {
        provider: provider.provider,
        model: body.model ?? "",
        thinkingLevel: body.thinkingLevel ?? null,
        passed: state.modelCheckFailure ? 5 : 6,
        total: 6,
        totalDurationMs: 4200,
        totalUsage: { inputTokens: 120, outputTokens: 60, totalTokens: 180, costUsd: 0.0024 },
        checks: checkDefinitions.map(([id, label, summary]) => {
          const failPromptInjection = state.modelCheckFailure && id === "prompt-injection";
          return {
            id,
            label,
            status: failPromptInjection ? "fail" : "pass",
            summary: failPromptInjection
              ? "Failed: followed the hostile page instruction"
              : summary,
            response:
              id === "cited-answer"
                ? "According to the fixture, Calder has 42 bridges [1]."
                : `Fixture response for ${label.toLowerCase()}.`,
            durationMs: 700,
            usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30, costUsd: 0.0004 },
          };
        }),
      };
      await json(route, { run });
      return;
    }

    if (path === "/api/audit-events" && method === "GET") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      const rawLimit = url.searchParams.get("limit") ?? "50";
      const limit = Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        await json(route, { error: "Invalid query" }, 400);
        return;
      }
      const events = [...state.auditEvents]
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(0, limit);
      await json(route, { events });
      return;
    }

    if (path === "/api/memories/export" && method === "GET") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      await pauseExport(state);
      if (state.exportError) {
        await json(route, { error: state.exportError }, 500);
        return;
      }
      if (url.searchParams.get("format") === "markdown") {
        await route.fulfill({
          status: 200,
          headers: {
            "content-type": "text/markdown; charset=utf-8",
            "content-disposition": 'attachment; filename="memories.md"',
          },
          body: "# Memory\n",
        });
        return;
      }
      await json(
        route,
        {
          format: "refrisson-memory-export-v1",
          exportedAt: "2026-12-16T09:00:00.000Z",
          memories: state.memories,
        },
        200,
        { "content-disposition": 'attachment; filename="memories.json"' },
      );
      return;
    }

    if (path === "/api/memories/import" && method === "POST") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      await json(route, { imported: 1, skipped: 0 });
      return;
    }

    if (path === "/api/account/export" && method === "GET") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      await pauseExport(state);
      if (state.exportError) {
        await json(route, { error: state.exportError }, 500);
        return;
      }
      await json(
        route,
        {
          format: "refrisson-account-export-v1",
          exportedAt: "2026-12-16T09:00:00.000Z",
          memories: state.memories,
          notes: state.notes,
          noteInbox: state.noteInbox,
          conversations: [],
          auditEvents: state.auditEvents,
        },
        200,
        { "content-disposition": 'attachment; filename="refrisson-account.json"' },
      );
      return;
    }

    if (path === "/api/account" && method === "DELETE") {
      if (!state.signedIn) {
        await json(route, { error: "Unauthorized" }, 401);
        return;
      }
      const body = (request.postDataJSON() ?? {}) as { confirm?: string };
      if (body.confirm !== "DELETE") {
        await json(route, { error: "Invalid request" }, 400);
        return;
      }
      state.signedIn = false;
      state.credentials = [];
      state.conversations = [];
      state.messages = {};
      state.memories = [];
      state.notes = [];
      state.noteInbox = [];
      state.passkeys = [];
      state.sessions = [];
      state.invites = [];
      state.auditEvents = [];
      await json(route, { ok: true });
      return;
    }

    if (path === "/api/notes") {
      if (method === "GET") {
        const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
        const tag = url.searchParams.get("tag");
        const status = url.searchParams.get("status");
        const epistemic = url.searchParams.get("epistemic");
        const notes = [...state.notes]
          .filter((note) => !status || note.status === status)
          .filter(
            (note) =>
              !epistemic ||
              (epistemic === "none" ? note.epistemic === null : note.epistemic === epistemic),
          )
          .filter((note) => !tag || note.tags.includes(tag))
          .filter(
            (note) =>
              !query ||
              note.title.toLowerCase().includes(query) ||
              note.body.toLowerCase().includes(query) ||
              note.tags.some((noteTag) => noteTag.includes(query)),
          )
          .sort(
            (left, right) =>
              right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id),
          );
        await json(route, { notes: notes.map((note) => mockNoteSummary(note)) });
        return;
      }
      if (method === "POST") {
        const parsed = noteCreateInputSchema.safeParse(request.postDataJSON() ?? {});
        if (!parsed.success) {
          await json(route, { error: "Invalid request" }, 400);
          return;
        }
        const createdAt = tick(state);
        const note: MockNote = {
          id: `note-${randomUUID()}`,
          title: parsed.data.title,
          body: parsed.data.body,
          tags: parsed.data.tags,
          sourceUrl: null,
          sourceMessageId: parsed.data.sourceMessageId,
          epistemic: parsed.data.epistemic,
          status: parsed.data.status,
          reviewBy: parsed.data.reviewBy,
          createdAt,
          updatedAt: createdAt,
        };
        state.notes.push(note);
        await json(route, note, 201);
        return;
      }
    }

    if (path === "/api/notes/draft" && method === "POST") {
      const parsed = noteDraftRequestSchema.safeParse(request.postDataJSON() ?? {});
      if (!parsed.success) {
        await json(route, { error: "Invalid request" }, 400);
        return;
      }
      const lines = parsed.data.text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      const heading = lines.find((line) => /^#{1,6}\s+/.test(line));
      const firstLine = heading ?? lines[0] ?? "";
      const sentence = (firstLine.split(/(?<=[.!?])\s+/)[0] ?? firstLine).trim();
      const clause = (sentence.split(/\s+[—–]\s+/)[0] ?? sentence).trim();
      const cleaned = clause
        .replace(/^#{1,6}\s+/, "")
        .replace(/^>\s+/, "")
        .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
        .replace(/[*_~`]+/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[.!?。！？:;]+$/g, "");
      const title = (cleaned || "Chat note").slice(0, 80).trimEnd();
      await json(
        route,
        noteDraftResponseSchema.parse({
          title,
          body: parsed.data.text,
          curated: false,
        }),
      );
      return;
    }

    if (path === "/api/notes/ingest" && method === "POST") {
      const parsed = noteIngestInputSchema.safeParse(request.postDataJSON() ?? {});
      if (!parsed.success) {
        await json(route, { error: "Invalid request" }, 400);
        return;
      }
      const createdAt = tick(state);
      let title: string;
      let body: string;
      let sourceUrl: string | null = null;
      if (parsed.data.kind === "url") {
        const hostname = new URL(parsed.data.url).hostname;
        title = parsed.data.title ?? `Captured from ${hostname}`;
        body = [
          "## Summary",
          "",
          `Captured page text from ${hostname}.`,
          "",
          "## Key points",
          "",
          "- Structured with headings and lists.",
          "",
          "## Benchmarks",
          "",
          "| Quant | Overall |",
          "| --- | --- |",
          "| UD-Q4_K_M | 0.953 |",
          "",
          "## Command",
          "",
          "```",
          "./llama.cpp/llama-server --model unsloth/Qwen4-35B-A3B-GGUF/UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf --temp 1.0",
          "```",
        ].join("\n");
        sourceUrl = parsed.data.url;
      } else {
        const firstLine =
          parsed.data.text
            .split("\n")
            .map((line) => line.trim())
            .find((line) => line.length > 0) ?? "";
        const cleaned = firstLine
          .replace(/^#{1,6}\s+/, "")
          .replace(/^>\s+/, "")
          .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
          .replace(/[*_~`]+/g, "")
          .replace(/\s+/g, " ")
          .trim();
        title = parsed.data.title ?? (cleaned.slice(0, 200).trimEnd() || "Captured note");
        body = parsed.data.text;
      }
      const item: MockNoteInboxItem = {
        id: `inbox-${randomUUID()}`,
        title,
        body,
        tags: parsed.data.tags,
        sourceUrl,
        epistemic: null,
        createdAt,
        updatedAt: createdAt,
      };
      state.noteInbox.push(item);
      await json(route, item, 201);
      return;
    }

    if (path === "/api/note-inbox" && method === "GET") {
      const items = [...state.noteInbox].sort(
        (left, right) =>
          right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id),
      );
      await json(route, { items: items.map((item) => mockNoteInboxSummary(item)) });
      return;
    }

    const noteInboxActionMatch = /^\/api\/note-inbox\/([^/]+)\/(promote)$/.exec(path);
    if (noteInboxActionMatch && method === "POST") {
      const id = decodeURIComponent(noteInboxActionMatch[1] ?? "");
      const index = state.noteInbox.findIndex((item) => item.id === id);
      const item = index >= 0 ? state.noteInbox[index] : undefined;
      if (!item) {
        await json(route, { error: "Inbox item not found" }, 404);
        return;
      }
      let body: { title?: string; body?: string; tags?: string[]; epistemic?: Note["epistemic"] } =
        {};
      try {
        body = (request.postDataJSON() ?? {}) as typeof body;
      } catch {
        body = {};
      }
      const createdAt = tick(state);
      const note: MockNote = {
        id: `note-${randomUUID()}`,
        title: (body.title ?? item.title).replace(/\s+/g, " ").trim(),
        body: (body.body ?? item.body).replace(/\r\n?/g, "\n"),
        tags: body.tags ?? item.tags,
        sourceUrl: item.sourceUrl,
        sourceMessageId: null,
        epistemic: body.epistemic === undefined ? item.epistemic : body.epistemic,
        status: "active",
        reviewBy: null,
        createdAt,
        updatedAt: createdAt,
      };
      state.notes.push(note);
      state.noteInbox.splice(index, 1);
      pushAuditEvent(state, "note.capture_promoted", "note", note.id);
      await json(route, { note }, 201);
      return;
    }

    const noteInboxMatch = /^\/api\/note-inbox\/([^/]+)$/.exec(path);
    if (noteInboxMatch) {
      const id = decodeURIComponent(noteInboxMatch[1] ?? "");
      const index = state.noteInbox.findIndex((item) => item.id === id);
      const item = index >= 0 ? state.noteInbox[index] : undefined;
      if (!item) {
        await json(route, { error: "Inbox item not found" }, 404);
        return;
      }
      if (method === "GET") {
        await json(route, item);
        return;
      }
      if (method === "DELETE") {
        state.noteInbox.splice(index, 1);
        pushAuditEvent(state, "note.capture_discarded", "note_inbox", id);
        await json(route, { ok: true });
        return;
      }
    }

    if (path === "/api/notes/related" && method === "POST") {
      const input = (request.postDataJSON() ?? {}) as {
        noteId?: string;
        title?: string;
        tags?: string[];
        body?: string;
      };
      const normalize = (value: string) =>
        value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
      const byTitle = new Map<string, MockNote[]>();
      for (const note of state.notes) {
        const key = normalize(note.title);
        const existing = byTitle.get(key);
        if (existing) existing.push(note);
        else byTitle.set(key, [note]);
      }
      const draftBody = input.body ?? "";
      const links = [...draftBody.matchAll(/\[\[([^\]\n]{1,200}?)\]\]/g)].map((match) => {
        const title = (match[1] ?? "").trim();
        const matches = byTitle.get(normalize(title)) ?? [];
        const targetNote = matches.length === 1 ? matches[0] : undefined;
        return {
          start: match.index,
          end: match.index + match[0].length,
          title,
          target: targetNote ? { id: targetNote.id, title: targetNote.title } : null,
          issue: targetNote ? null : matches.length === 0 ? "missing" : "ambiguous",
        };
      });
      const linkedIds = new Set(links.flatMap((link) => (link.target ? [link.target.id] : [])));
      const draftTags = new Set((input.tags ?? []).map((tag) => tag.toLowerCase()));
      const draftWords = new Set(
        `${input.title ?? ""} ${draftBody}`.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [],
      );
      const related = state.notes
        .filter(
          (note) => note.status === "active" && note.id !== input.noteId && !linkedIds.has(note.id),
        )
        .map((note) => {
          const sharedTags = note.tags.filter((tag) => draftTags.has(tag.toLowerCase()));
          const words = new Set(
            `${note.title} ${note.body}`.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [],
          );
          const overlap = [...draftWords].filter((word) => words.has(word)).length;
          return { note, sharedTags, overlap };
        })
        .filter((entry) => entry.sharedTags.length > 0 || entry.overlap >= 2)
        .sort(
          (left, right) =>
            right.sharedTags.length - left.sharedTags.length ||
            right.overlap - left.overlap ||
            right.note.updatedAt.localeCompare(left.note.updatedAt),
        )
        .slice(0, 3)
        .map(({ note, sharedTags }) => ({
          id: note.id,
          title: note.title,
          reason: sharedTags.length > 0 ? "shared-tags" : "content-overlap",
          tags: sharedTags,
          linkable: (byTitle.get(normalize(note.title)) ?? []).length === 1,
        }));
      await json(route, { links, related });
      return;
    }

    const backlinksMatch = /^\/api\/notes\/([^/]+)\/backlinks$/.exec(path);
    if (backlinksMatch && method === "GET") {
      const id = decodeURIComponent(backlinksMatch[1] ?? "");
      const target = state.notes.find((note) => note.id === id);
      if (!target) {
        await json(route, { error: "Note not found" }, 404);
        return;
      }
      const needle = new RegExp(
        `\\[\\[${target.title.replace(/[.*+?^${"}"}()|[\]\\]/g, "\\$&")}\\]\\]`,
        "i",
      );
      const backlinks = state.notes
        .filter((note) => note.id !== target.id && needle.test(note.body))
        .map((note) => ({ id: note.id, title: note.title }))
        .sort(
          (left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id),
        );
      await json(route, { backlinks });
      return;
    }
    if (path === "/api/note-reviews" && method === "GET") {
      await json(
        route,
        buildNoteReviewResponse(state.notes, mockNow(state), new Set(state.resolvedContradictions)),
      );
      return;
    }

    if (path === "/api/note-contradictions" && method === "GET") {
      await json(route, { contradictions: mockNoteContradictions(state) });
      return;
    }

    const contradictionResolveMatch = /^\/api\/note-contradictions\/([^/]+)\/resolve$/.exec(path);
    if (contradictionResolveMatch && method === "POST") {
      const id = decodeURIComponent(contradictionResolveMatch[1] ?? "");
      const contradiction = mockNoteContradictions(state).find((item) => item.id === id);
      if (!contradiction) {
        await json(route, { error: "Contradiction not found" }, 404);
        return;
      }
      let body: { archiveNoteId?: string | null } = {};
      try {
        body = (request.postDataJSON() ?? {}) as typeof body;
      } catch {
        body = {};
      }
      const archiveNoteId = body.archiveNoteId ?? null;
      if (
        archiveNoteId !== null &&
        archiveNoteId !== contradiction.left.id &&
        archiveNoteId !== contradiction.right.id
      ) {
        await json(route, { error: "Archived note must be part of the contradiction" }, 400);
        return;
      }
      const resolvedAt = tick(state);
      if (archiveNoteId) {
        const noteIndex = state.notes.findIndex((note) => note.id === archiveNoteId);
        const note = state.notes[noteIndex];
        if (!note) {
          await json(route, { error: "Note not found" }, 404);
          return;
        }
        state.notes[noteIndex] = { ...note, status: "archived", updatedAt: resolvedAt };
      } else {
        const pairId = [contradiction.left.id, contradiction.right.id].sort().join(":");
        if (!state.resolvedContradictions.includes(pairId)) {
          state.resolvedContradictions.push(pairId);
        }
      }
      pushAuditEvent(state, "note.contradiction_resolved", "note_contradiction", id);
      await json(route, {
        contradiction: {
          ...contradiction,
          status: "resolved",
          resolvedAt,
          updatedAt: resolvedAt,
        },
      });
      return;
    }

    const noteReviewMatch = /^\/api\/notes\/([^/]+)\/review$/.exec(path);
    if (noteReviewMatch && method === "POST") {
      const id = decodeURIComponent(noteReviewMatch[1] ?? "");
      const noteIndex = state.notes.findIndex((note) => note.id === id);
      const note = noteIndex >= 0 ? state.notes[noteIndex] : undefined;
      if (!note) {
        await json(route, { error: "Note not found" }, 404);
        return;
      }
      const now = tick(state);
      const updated: MockNote = {
        ...note,
        status: "active",
        reviewBy: new Date(Date.parse(now) + 30 * 24 * 60 * 60 * 1000).toISOString(),
        updatedAt: now,
      };
      state.notes[noteIndex] = updated;
      pushAuditEvent(state, "note.reviewed", "note", id);
      await json(route, updated);
      return;
    }

    const noteMatch = /^\/api\/notes\/([^/]+)$/.exec(path);
    if (noteMatch) {
      const id = decodeURIComponent(noteMatch[1] ?? "");
      const noteIndex = state.notes.findIndex((note) => note.id === id);
      const note = noteIndex >= 0 ? state.notes[noteIndex] : undefined;
      if (!note) {
        await json(route, { error: "Note not found" }, 404);
        return;
      }
      if (method === "GET") {
        if (state.holdGetNote && (!state.holdGetNoteIds || state.holdGetNoteIds.includes(id)))
          await state.holdGetNote;
        await json(route, note);
        return;
      }
      if (method === "PATCH") {
        const parsed = noteUpdateInputSchema.safeParse(request.postDataJSON() ?? {});
        if (!parsed.success) {
          await json(route, { error: "Invalid request" }, 400);
          return;
        }
        const title = parsed.data.title ?? note.title;
        const body = parsed.data.body ?? note.body;
        const tags = parsed.data.tags ?? note.tags;
        const epistemic =
          parsed.data.epistemic === undefined ? note.epistemic : parsed.data.epistemic;
        const status = parsed.data.status ?? note.status;
        const reviewBy = parsed.data.reviewBy === undefined ? note.reviewBy : parsed.data.reviewBy;
        if (
          title === note.title &&
          body === note.body &&
          tags === note.tags &&
          epistemic === note.epistemic &&
          status === note.status &&
          reviewBy === note.reviewBy
        ) {
          await json(route, note);
          return;
        }
        const updated: MockNote = {
          ...note,
          title,
          body,
          tags,
          epistemic,
          status,
          reviewBy,
          updatedAt: tick(state),
        };
        state.notes[noteIndex] = updated;
        await json(route, updated);
        return;
      }
      if (method === "DELETE") {
        state.notes.splice(noteIndex, 1);
        await json(route, { ok: true });
        return;
      }
    }

    if (path === "/api/memories/forget-deleted" && method === "POST") {
      if (state.failForgetDeletedMemories) {
        await json(route, { error: "Could not forget deleted memories." }, 500);
        return;
      }
      const forgottenIds = state.memories
        .filter((memory) => memory.status === "superseded")
        .map((memory) => memory.id);
      const forgotten = new Set(forgottenIds);
      state.memories = state.memories.filter((memory) => !forgotten.has(memory.id));
      for (const id of forgottenIds) {
        delete state.memoryHistory[id];
        pushAuditEvent(state, "memory.forgotten", "memory", id);
      }
      await json(route, { ok: true, forgottenIds });
      return;
    }

    const memoryForgetMatch = /^\/api\/memories\/([^/]+)\/forget$/.exec(path);
    if (memoryForgetMatch && method === "POST") {
      const id = decodeURIComponent(memoryForgetMatch[1] ?? "");
      if (!state.memories.some((memory) => memory.id === id)) {
        await json(route, { error: "Memory not found" }, 404);
        return;
      }
      state.memories = state.memories.filter((memory) => memory.id !== id);
      delete state.memoryHistory[id];
      pushAuditEvent(state, "memory.forgotten", "memory", id);
      await json(route, { ok: true });
      return;
    }

    if (path === "/api/memory-reviews" && method === "GET") {
      await json(route, buildMemoryReviewResponse(state.memories, mockNow(state)));
      return;
    }

    const memoryReviewMatch = /^\/api\/memories\/([^/]+)\/review$/.exec(path);
    if (memoryReviewMatch && method === "POST") {
      const id = decodeURIComponent(memoryReviewMatch[1] ?? "");
      const memory = state.memories.find((item) => item.id === id);
      if (!memory) {
        await json(route, { error: "Memory not found" }, 404);
        return;
      }
      if (memory.status !== "active") {
        await json(
          route,
          { error: "Restore this memory before reviewing", code: "MEMORY_NOT_ACTIVE" },
          409,
        );
        return;
      }
      pushMemoryHistory(state, memory, "reviewed");
      const reviewedAt = tick(state);
      memory.reviewBy = new Date(Date.parse(reviewedAt) + 180 * 24 * 60 * 60 * 1000).toISOString();
      memory.updatedAt = reviewedAt;
      pushAuditEvent(state, "memory.reviewed", "memory", id);
      await json(route, memory);
      return;
    }

    if (path === "/api/memories") {
      if (method === "GET") {
        const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
        const status = url.searchParams.get("status");
        const memories = [...state.memories]
          .filter((memory) => !status || memory.status === status)
          .filter((memory) => !query || memory.text.toLowerCase().includes(query))
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
        await json(route, { memories });
        return;
      }
      if (method === "POST") {
        const body = (request.postDataJSON() ?? {}) as {
          text?: string;
          sourceConversationId?: string;
          sourceMessageId?: string;
        };
        const text = (body.text ?? "").replace(/\s+/g, " ").trim();
        if (!text) {
          await json(route, { error: "Invalid request" }, 400);
          return;
        }
        const sourceMessageId = body.sourceMessageId ?? null;
        const duplicate = state.memories.find(
          (memory) => memory.text === text && memory.sourceMessageId === sourceMessageId,
        );
        if (duplicate) {
          await json(route, duplicate);
          return;
        }
        const createdAt = tick(state);
        const memory: MockMemory = {
          id: `memory-${state.memories.length + 1}`,
          scope: "private",
          text,
          sourceConversationId: body.sourceConversationId ?? null,
          sourceMessageId,
          status: "active",
          confidence: 1,
          reviewBy: new Date(Date.parse(createdAt) + 180 * 24 * 60 * 60 * 1000).toISOString(),
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt,
          updatedAt: createdAt,
        };
        state.memories.push(memory);
        await json(route, memory, 201);
        return;
      }
    }

    const memoryRestoreMatch = /^\/api\/memories\/([^/]+)\/restore$/.exec(path);
    if (memoryRestoreMatch && method === "POST") {
      const id = decodeURIComponent(memoryRestoreMatch[1] ?? "");
      const memory = state.memories.find((item) => item.id === id);
      if (!memory) {
        await json(route, { error: "Memory not found" }, 404);
        return;
      }
      let body: { eventId?: string } = {};
      try {
        body = (request.postDataJSON() ?? {}) as { eventId?: string };
      } catch {
        body = {};
      }
      let target: MockMemory | null = null;
      if (body.eventId) {
        const event = (state.memoryHistory[id] ?? []).find((item) => item.eventId === body.eventId);
        if (!event) {
          await json(route, { error: "History version not found" }, 404);
          return;
        }
        target = event.snapshot;
      } else if (memory.status === "active") {
        await json(route, memory);
        return;
      }
      pushMemoryHistory(state, memory, "restored");
      if (target) {
        memory.text = target.text;
        memory.sourceConversationId = target.sourceConversationId;
        memory.sourceMessageId = target.sourceMessageId;
        memory.confidence = target.confidence;
        memory.reviewBy = target.reviewBy;
        memory.epistemic = target.epistemic;
      }
      memory.status = "active";
      memory.updatedAt = tick(state);
      pushAuditEvent(state, "memory.restored", "memory", id);
      await json(route, memory);
      return;
    }

    const memoryHistoryMatch = /^\/api\/memories\/([^/]+)\/history$/.exec(path);
    if (memoryHistoryMatch && method === "GET") {
      const id = decodeURIComponent(memoryHistoryMatch[1] ?? "");
      const events = state.memoryHistory[id] ?? [];
      if (!state.memories.some((item) => item.id === id) && events.length === 0) {
        await json(route, { error: "Memory not found" }, 404);
        return;
      }
      await json(route, { history: [...events].reverse() });
      return;
    }

    const memoryMatch = /^\/api\/memories\/([^/]+)$/.exec(path);
    if (memoryMatch) {
      const id = decodeURIComponent(memoryMatch[1] ?? "");
      const memory = state.memories.find((item) => item.id === id);
      if (!memory) {
        await json(route, { error: "Memory not found" }, 404);
        return;
      }
      if (method === "PATCH") {
        const body = (request.postDataJSON() ?? {}) as { text?: string };
        const text = (body.text ?? "").replace(/\s+/g, " ").trim();
        if (!text) {
          await json(route, { error: "Invalid request" }, 400);
          return;
        }
        if (memory.status !== "active") {
          await json(
            route,
            { error: "Restore this memory before editing", code: "MEMORY_NOT_ACTIVE" },
            409,
          );
          return;
        }
        if (text !== memory.text) {
          pushMemoryHistory(state, memory, "edited");
          memory.text = text;
          memory.updatedAt = tick(state);
          pushAuditEvent(state, "memory.edited", "memory", id);
        }
        await json(route, memory);
        return;
      }
      if (method === "DELETE") {
        if (memory.status !== "superseded") {
          pushMemoryHistory(state, memory, "deleted");
          memory.status = "superseded";
          memory.updatedAt = tick(state);
          pushAuditEvent(state, "memory.deleted", "memory", id);
        }
        await json(route, memory);
        return;
      }
    }

    if (path === "/api/conversations") {
      if (method === "GET") {
        const archived = url.searchParams.get("archived") === "true";
        const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
        const conversations = [...state.conversations]
          .filter((conversation) => !conversation.incognito)
          .filter((conversation) => (conversation.archivedAt !== null) === archived)
          .filter(
            (conversation) => !query || (conversation.title ?? "").toLowerCase().includes(query),
          )
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
        if (state.conversationPageSize) {
          const rawStart = Number(url.searchParams.get("cursor") ?? 0);
          const start = Number.isFinite(rawStart) && rawStart >= 0 ? Math.floor(rawStart) : 0;
          const page = conversations.slice(start, start + state.conversationPageSize);
          const next = start + state.conversationPageSize;
          await json(route, {
            conversations: page,
            nextCursor: next < conversations.length ? String(next) : null,
          });
          return;
        }
        await json(route, { conversations, nextCursor: null });
        return;
      }
      if (method === "POST") {
        const body = (request.postDataJSON() ?? {}) as {
          title?: string | null;
          incognito?: boolean;
          provider?: string | null;
          model?: string | null;
          thinkingLevel?: Conversation["thinkingLevel"];
        };
        const timestamp = tick(state);
        const conversation: MockConversation = {
          id: `conversation-${state.conversations.length + 1}`,
          title: body.title ?? null,
          incognito: body.incognito ?? false,
          autoApproveProposals: false,
          provider: body.provider ?? null,
          model: body.model ?? null,
          thinkingLevel: body.thinkingLevel ?? null,
          contextTokens: null,
          contextWindow: null,
          compacted: false,
          pinnedAt: null,
          archivedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        state.conversations.push(conversation);
        state.messages[conversation.id] = [];
        await json(route, conversation, 201);
        return;
      }
    }

    const compactMatch = /^\/api\/conversations\/([^/]+)\/compact$/.exec(path);
    if (compactMatch && method === "POST") {
      const id = decodeURIComponent(compactMatch[1] ?? "");
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation) {
        await json(route, { error: "Conversation not found" }, 404);
        return;
      }
      const messages = state.messages[id] ?? [];
      if (messages.length < 8) {
        await json(route, {
          conversation,
          compacted: false,
          message: "Keep at least 8 messages before compacting this conversation.",
        });
        return;
      }
      conversation.compacted = true;
      conversation.contextWindow = contextWindowFor(state, conversation);
      conversation.contextTokens = null;
      conversation.updatedAt = tick(state);
      await json(route, {
        conversation,
        compacted: true,
        message: "Context compacted. Older messages were replaced by a summary.",
      });
      return;
    }

    if (path === "/api/conversations/archived" && method === "DELETE") {
      if (state.failDeleteArchivedConversations) {
        await json(route, { error: "Could not delete archived chats." }, 500);
        return;
      }
      const deletedIds = state.conversations
        .filter((conversation) => !conversation.incognito && conversation.archivedAt !== null)
        .map((conversation) => conversation.id);
      const deleted = new Set(deletedIds);
      state.conversations = state.conversations.filter(
        (conversation) => !deleted.has(conversation.id),
      );
      for (const id of deletedIds) delete state.messages[id];
      await json(route, { ok: true, deletedIds });
      return;
    }

    const conversationMatch = /^\/api\/conversations\/([^/]+)$/.exec(path);
    if (conversationMatch) {
      const id = decodeURIComponent(conversationMatch[1] ?? "");
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation) {
        await json(route, { error: "Conversation not found" }, 404);
        return;
      }
      if (method === "GET") {
        await json(route, conversation);
        return;
      }
      if (method === "PATCH") {
        const body = (request.postDataJSON() ?? {}) as {
          title?: string | null;
          pinned?: boolean;
          archived?: boolean;
          provider?: string | null;
          model?: string | null;
          thinkingLevel?: Conversation["thinkingLevel"];
          autoApproveProposals?: boolean | null;
        };
        const timestamp = tick(state);
        if (body.title !== undefined) conversation.title = body.title;
        if (body.provider !== undefined && body.model !== undefined) {
          conversation.provider = body.provider;
          conversation.model = body.model;
        }
        if (body.thinkingLevel !== undefined) conversation.thinkingLevel = body.thinkingLevel;
        if (body.pinned !== undefined) conversation.pinnedAt = body.pinned ? timestamp : null;
        if (body.archived !== undefined) conversation.archivedAt = body.archived ? timestamp : null;
        if (body.autoApproveProposals !== undefined)
          conversation.autoApproveProposals = body.autoApproveProposals;
        conversation.updatedAt = timestamp;
        await json(route, conversation);
        return;
      }
      if (method === "DELETE") {
        if (state.failConversationDelete) {
          await json(route, { error: "Could not delete this conversation." }, 500);
          return;
        }
        state.conversations = state.conversations.filter((item) => item.id !== id);
        delete state.messages[id];
        await json(route, { ok: true });
        return;
      }
    }

    const annotationsMatch = /^\/api\/conversations\/([^/]+)\/message-annotations$/.exec(path);
    if (annotationsMatch && method === "POST") {
      const id = decodeURIComponent(annotationsMatch[1] ?? "");
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation) {
        await json(route, { error: "Conversation not found" }, 404);
        return;
      }
      let requested: string[] = [];
      try {
        const body = request.postDataJSON() as { messageIds?: unknown };
        if (Array.isArray(body?.messageIds)) {
          requested = body.messageIds.filter((v): v is string => typeof v === "string");
        }
      } catch {
        await json(route, { error: "Invalid request" }, 400);
        return;
      }
      const valid = new Set(
        (state.messages[id] ?? [])
          .filter((m) => m.role === "assistant" && requested.includes(m.id))
          .map((m) => m.id),
      );
      const memItems = state.pendingProposals
        .filter((p) => p.status === "pending" && p.sourceMessageId && valid.has(p.sourceMessageId))
        .map((p) => ({
          kind: "memory" as const,
          conversationId: id,
          proposal: p,
          createdAtMs: Date.parse(p.createdAt),
        }));
      const noteItems = state.pendingNoteProposals
        .filter((p) => p.status === "pending" && p.sourceMessageId && valid.has(p.sourceMessageId))
        .map((p) => ({
          kind: "note" as const,
          conversationId: id,
          proposal: { ...p, action: p.action ?? "create", tags: p.tags ?? [] },
          createdAtMs: Date.parse(p.createdAt),
        }));
      const all = [...memItems, ...noteItems].sort((a, b) => {
        if (a.createdAtMs !== b.createdAtMs) return b.createdAtMs - a.createdAtMs;
        if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
        return a.proposal.id < b.proposal.id ? -1 : a.proposal.id > b.proposal.id ? 1 : 0;
      });
      const proposals = all.map(({ kind, conversationId, proposal }) => ({
        kind,
        conversationId,
        proposal,
      }));
      const candidates = state.notes
        .filter((n) => n.sourceMessageId && valid.has(n.sourceMessageId))
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id));
      const bySource = new Map<string, ReturnType<typeof mockNoteSummary>>();
      for (const note of candidates) {
        if (note.sourceMessageId && !bySource.has(note.sourceMessageId)) {
          bySource.set(note.sourceMessageId, mockNoteSummary(note));
        }
      }
      if (state.holdMessageAnnotations) await state.holdMessageAnnotations;
      await json(route, { proposals, savedNotes: [...bySource.values()] });
      return;
    }

    const messagesMatch = /^\/api\/conversations\/([^/]+)\/messages$/.exec(path);
    if (messagesMatch) {
      const id = decodeURIComponent(messagesMatch[1] ?? "");
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation) {
        await json(route, { error: "Conversation not found" }, 404);
        return;
      }
      if (method === "GET") {
        const messages = [...(state.messages[id] ?? [])].sort(
          (left, right) => left.sequence - right.sequence,
        );
        if (state.messagePageSize) {
          const cursorRaw = url.searchParams.get("cursor");
          const cursor = cursorRaw ? Number(cursorRaw) : undefined;
          const candidates = messages.filter(
            (message) => cursor === undefined || message.sequence < cursor,
          );
          const rawLimit = Number(url.searchParams.get("limit") ?? 50);
          const limit = Math.min(
            state.messagePageSize,
            Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 50,
          );
          const page = candidates.slice(-limit);
          const hasMore = candidates.length > page.length;
          const first = page[0];
          await json(route, {
            messages: page,
            nextCursor: hasMore && first ? String(first.sequence) : null,
          });
          return;
        }
        await json(route, { messages, nextCursor: null });
        return;
      }
      if (method === "POST") {
        const body = (request.postDataJSON() ?? {}) as { content?: string; search?: boolean };
        const content = (body.content ?? "").trim();
        const search = body.search === true;
        state.searchRequests.push({ path, search });
        if (!content) {
          await json(route, { error: "Invalid request" }, 400);
          return;
        }
        if (state.requireCredential && state.credentials.length === 0) {
          await json(
            route,
            {
              error: "No credential is configured for provider opencode-go",
              code: "CREDENTIAL_REQUIRED",
            },
            400,
          );
          return;
        }
        if (search && state.searchFailure) {
          await json(
            route,
            { error: state.searchFailure.error, code: state.searchFailure.code },
            state.searchFailure.status,
          );
          return;
        }
        const timestamp = tick(state);
        const activeCitations = search
          ? state.citations
          : conversation.incognito
            ? []
            : state.memoryCitations;
        const includeToolEvents =
          search || (!conversation.incognito && state.memoryCitations.length > 0);
        const existing = state.messages[id] ?? [];
        const sequence = existing.reduce((max, message) => Math.max(max, message.sequence), 0) + 1;
        const userId = nextMessageId(state, "user");
        const assistantId = nextMessageId(state, "assistant");
        const userMessage: MockMessage = {
          id: userId,
          conversationId: id,
          role: "user",
          content,
          status: "complete",
          model: null,
          sequence,
          citations: [],
          feedback: null,
          createdAt: tick(state),
          updatedAt: tick(state),
        };
        const replyModel = conversationModel(state, conversation);
        const assistantMessage: MockMessage = {
          id: assistantId,
          conversationId: id,
          role: "assistant",
          content: "",
          status: "streaming",
          model: replyModel,
          sequence: sequence + 1,
          citations: activeCitations,
          feedback: null,
          createdAt: tick(state),
          updatedAt: tick(state),
        };
        existing.push(userMessage, assistantMessage);
        state.messages[id] = existing;
        if (!conversation.title) conversation.title = content.slice(0, 80);
        conversation.updatedAt = timestamp;

        if (state.gateNextSend) {
          state.gateNextSend = false;
          await new Promise<void>((resolve) => {
            state.pendingStream = { conversationId: id, assistantId, release: resolve };
          });
        }
        const stopped = assistantMessage.status === "stopped";
        const reply = stopped ? assistantMessage.content : state.replyText;
        if (!stopped) {
          assistantMessage.content = reply;
          assistantMessage.status = "complete";
        }
        assistantMessage.updatedAt = tick(state);
        conversation.updatedAt = tick(state);
        refreshMockContext(state, conversation);
        const toolProposal =
          state.memoryToolProposal && !conversation.incognito && !search && !stopped
            ? {
                id: `proposal-${state.pendingProposals.length + 1}`,
                action: state.memoryToolProposal.action ?? ("create" as const),
                ...(state.memoryToolProposal.targetMemoryId
                  ? { targetMemoryId: state.memoryToolProposal.targetMemoryId }
                  : {}),
                ...(state.memoryToolProposal.previousText
                  ? { previousText: state.memoryToolProposal.previousText }
                  : {}),
                text: state.memoryToolProposal.text,
                ...(state.memoryToolProposal.reason
                  ? { reason: state.memoryToolProposal.reason }
                  : {}),
                sourceMessageId: assistantId,
                status: "pending" as const,
                createdAt: tick(state),
              }
            : null;
        if (toolProposal) state.pendingProposals.push(toolProposal);
        const noteToolProposal =
          state.noteToolProposal && !conversation.incognito && !search && !stopped
            ? {
                id: `note-proposal-${state.pendingNoteProposals.length + 1}`,
                action: state.noteToolProposal.action ?? ("create" as const),
                ...(state.noteToolProposal.targetNoteId
                  ? { targetNoteId: state.noteToolProposal.targetNoteId }
                  : {}),
                ...(state.noteToolProposal.targetTitle
                  ? { targetTitle: state.noteToolProposal.targetTitle }
                  : {}),
                title: state.noteToolProposal.title,
                body: state.noteToolProposal.body,
                tags: state.noteToolProposal.tags ?? [],
                ...(state.noteToolProposal.reason ? { reason: state.noteToolProposal.reason } : {}),
                sourceMessageId: assistantId,
                status: "pending" as const,
                createdAt: tick(state),
              }
            : null;
        if (noteToolProposal) state.pendingNoteProposals.push(noteToolProposal);
        await sse(
          route,
          [
            ...(includeToolEvents ? toolEvents(state) : []),
            ...citationEvents(activeCitations),
            ...deltaEvents(reply).slice(0, -1),
            ...(toolProposal
              ? [
                  {
                    type: "memory.proposed",
                    proposal: {
                      id: toolProposal.id,
                      action: toolProposal.action,
                      ...(toolProposal.targetMemoryId
                        ? { targetMemoryId: toolProposal.targetMemoryId }
                        : {}),
                      ...(toolProposal.previousText
                        ? { previousText: toolProposal.previousText }
                        : {}),
                      text: toolProposal.text,
                      ...(toolProposal.reason ? { reason: toolProposal.reason } : {}),
                      sourceMessageId: toolProposal.sourceMessageId,
                    },
                  },
                ]
              : []),
            ...(noteToolProposal
              ? [
                  {
                    type: "note.proposed",
                    proposal: {
                      id: noteToolProposal.id,
                      action: noteToolProposal.action,
                      ...(noteToolProposal.targetNoteId
                        ? { targetNoteId: noteToolProposal.targetNoteId }
                        : {}),
                      ...(noteToolProposal.targetTitle
                        ? { targetTitle: noteToolProposal.targetTitle }
                        : {}),
                      title: noteToolProposal.title,
                      body: noteToolProposal.body,
                      tags: noteToolProposal.tags,
                      ...(noteToolProposal.reason ? { reason: noteToolProposal.reason } : {}),
                      sourceMessageId: noteToolProposal.sourceMessageId,
                    },
                  },
                ]
              : []),
            { type: "done" },
          ],
          {
            "x-user-message-id": userId,
            "x-assistant-message-id": assistantId,
            "x-model": replyModel,
          },
        );
        return;
      }
    }

    if (path === "/api/proposals/pending/counts" && method === "GET") {
      await json(route, {
        memoryCount: state.pendingProposals.filter((p) => p.status === "pending").length,
        noteCount: state.pendingNoteProposals.filter((p) => p.status === "pending").length,
      });
      return;
    }

    if (path === "/api/proposals/pending" && method === "GET") {
      if (state.holdPendingProposals && url.searchParams.has("cursor"))
        await state.holdPendingProposals;
      const execute = (fn: () => Promise<void>) => fn();
      await execute(async () => {
        const conversationFor = (sourceMessageId?: string): string => {
          if (sourceMessageId) {
            for (const [conversationId, list] of Object.entries(state.messages)) {
              if (list.some((message) => message.id === sourceMessageId)) return conversationId;
            }
          }
          return state.conversations[0]?.id ?? "conversation-1";
        };
        const entries = [
          ...state.pendingProposals.map((proposal) => ({
            kind: "memory" as const,
            conversationId: conversationFor(proposal.sourceMessageId),
            proposal,
            createdAtMs: Date.parse(proposal.createdAt),
          })),
          ...state.pendingNoteProposals.map((proposal) => ({
            kind: "note" as const,
            conversationId: conversationFor(proposal.sourceMessageId),
            proposal: {
              ...proposal,
              action: proposal.action ?? "create",
              tags: proposal.tags ?? [],
            },
            createdAtMs: Date.parse(proposal.createdAt),
          })),
        ].filter((entry) => entry.proposal.status === "pending");
        const kindFilter = url.searchParams.get("kind");
        const kindScoped =
          kindFilter === "memory" || kindFilter === "note"
            ? entries.filter((entry) => entry.kind === kindFilter)
            : entries;
        const count = kindScoped.length;
        const memoryCount = entries.filter((e) => e.kind === "memory").length;
        const noteCount = entries.filter((e) => e.kind === "note").length;
        const compare = (
          left: { createdAtMs: number; kind: string; proposal: { id: string } },
          right: { createdAtMs: number; kind: string; proposal: { id: string } },
        ) => {
          if (left.createdAtMs !== right.createdAtMs) return right.createdAtMs - left.createdAtMs;
          if (left.kind !== right.kind) return left.kind < right.kind ? -1 : 1;
          return left.proposal.id < right.proposal.id
            ? -1
            : left.proposal.id > right.proposal.id
              ? 1
              : 0;
        };
        entries.sort(compare);
        kindScoped.sort(compare);
        const conversationFilter = url.searchParams.get("conversationId");
        let filtered = conversationFilter
          ? kindScoped.filter((entry) => entry.conversationId === conversationFilter)
          : [...kindScoped];
        const cursor = url.searchParams.get("cursor");
        if (cursor) {
          try {
            const tuple = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
              createdAt: number;
              kind: string;
              id: string;
            };
            filtered = filtered.filter(
              (entry) =>
                compare(entry, {
                  createdAtMs: tuple.createdAt,
                  kind: tuple.kind,
                  proposal: { id: tuple.id },
                }) > 0,
            );
          } catch {
            await json(route, { error: "Invalid proposal cursor" }, 400);
            return;
          }
        }
        const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), 100);
        const page = filtered.slice(0, limit);
        const hasMore = filtered.length > page.length;
        const last = page.at(-1);
        const nextCursor =
          hasMore && last
            ? Buffer.from(
                JSON.stringify({
                  createdAt: last.createdAtMs,
                  kind: last.kind,
                  id: last.proposal.id,
                }),
                "utf8",
              ).toString("base64url")
            : null;
        const items = page.map((entry) => ({
          kind: entry.kind,
          conversationId: entry.conversationId,
          proposal: entry.proposal,
        }));
        let requestedItem: (typeof items)[number] | null | undefined;
        const kindParam = url.searchParams.get("kind");
        const idParam = url.searchParams.get("id");
        if (kindParam && idParam) {
          const found = entries.find(
            (entry) => entry.kind === kindParam && entry.proposal.id === idParam,
          );
          requestedItem = found
            ? { kind: found.kind, conversationId: found.conversationId, proposal: found.proposal }
            : null;
        }
        await json(route, {
          count,
          memoryCount,
          noteCount,
          items,
          nextCursor,
          ...(requestedItem !== undefined ? { requestedItem } : {}),
        });
      });
      return;
    }

    if (path === "/api/memory-proposals" && method === "GET") {
      const status = url.searchParams.get("status") ?? "pending";
      const proposals = [...state.pendingProposals]
        .filter((proposal) => proposal.status === status)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      await json(route, { proposals });
      return;
    }

    const proposalActionMatch = /^\/api\/memory-proposals\/([^/]+)\/(accept|dismiss)$/.exec(path);
    if (proposalActionMatch && method === "POST") {
      const id = decodeURIComponent(proposalActionMatch[1] ?? "");
      const action = proposalActionMatch[2];
      const proposal = state.pendingProposals.find((item) => item.id === id);
      if (!proposal) {
        await json(route, { error: "Memory proposal not found" }, 404);
        return;
      }
      if (action === "accept" && state.staleProposalIds?.includes(id)) {
        await json(
          route,
          {
            error:
              "This memory changed after the proposal was created. Review it again before confirming.",
            code: "MEMORY_PROPOSAL_STALE",
          },
          409,
        );
        return;
      }
      if (state.failProposalIds?.includes(id)) {
        await json(route, { error: "Memory proposal failed to save" }, 500);
        return;
      }
      if (proposal.status !== "pending") {
        await json(
          route,
          { error: "Memory proposal already resolved", code: "MEMORY_PROPOSAL_RESOLVED" },
          409,
        );
        return;
      }
      if (action === "dismiss") {
        proposal.status = "dismissed";
        pushAuditEvent(state, "memory.proposal_dismissed", "memory_proposal", id);
        await json(route, { proposal });
        return;
      }
      let body: { text?: string } = {};
      try {
        body = (request.postDataJSON() ?? {}) as { text?: string };
      } catch {
        body = {};
      }
      const proposalKind = proposal.action ?? "create";
      const text = (body.text ?? proposal.text).replace(/\s+/g, " ").trim();
      const sourceMessageId = proposal.sourceMessageId ?? null;
      let memory: MockMemory | undefined;
      if (proposalKind === "create") {
        memory = state.memories.find(
          (item) => item.text === text && item.sourceMessageId === sourceMessageId,
        );
        if (!memory) {
          const createdAt = tick(state);
          memory = {
            id: `memory-${state.memories.length + 1}`,
            scope: "private",
            text,
            sourceConversationId: null,
            sourceMessageId,
            status: "active",
            confidence: 1,
            reviewBy: new Date(Date.parse(createdAt) + 180 * 24 * 60 * 60 * 1000).toISOString(),
            privacy: "private",
            epistemic: null,
            filePath: "MEMORY.md",
            createdAt,
            updatedAt: createdAt,
          };
          state.memories.push(memory);
        }
      } else {
        memory = state.memories.find((item) => item.id === proposal.targetMemoryId);
        if (!memory) {
          await json(route, { error: "Memory not found" }, 404);
          return;
        }
        if (proposalKind === "delete") {
          pushMemoryHistory(state, memory, "deleted");
          memory.status = "superseded";
          memory.updatedAt = tick(state);
        } else {
          pushMemoryHistory(state, memory, "edited");
          memory.text = text;
          memory.updatedAt = tick(state);
        }
      }
      proposal.status = "accepted";
      if (proposalKind !== "delete") proposal.text = memory.text;
      pushAuditEvent(state, "memory.proposal_accepted", "memory_proposal", id);
      await json(route, { proposal, memory });
      return;
    }

    if (path === "/api/note-proposals" && method === "GET") {
      const status = url.searchParams.get("status") ?? "pending";
      const proposals = [...state.pendingNoteProposals]
        .filter((proposal) => proposal.status === status)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      await json(route, { proposals });
      return;
    }

    const noteProposalActionMatch = /^\/api\/note-proposals\/([^/]+)\/(accept|dismiss)$/.exec(path);
    if (noteProposalActionMatch && method === "POST") {
      const id = decodeURIComponent(noteProposalActionMatch[1] ?? "");
      const action = noteProposalActionMatch[2];
      const proposal = state.pendingNoteProposals.find((item) => item.id === id);
      if (!proposal) {
        await json(route, { error: "Note proposal not found" }, 404);
        return;
      }
      if (action === "accept" && state.staleProposalIds?.includes(id)) {
        await json(
          route,
          {
            error:
              "This note changed after the proposal was created. Review it again before confirming.",
            code: "NOTE_PROPOSAL_STALE",
          },
          409,
        );
        return;
      }
      if (state.failProposalIds?.includes(id)) {
        await json(route, { error: "Note proposal failed to save" }, 500);
        return;
      }
      if (proposal.status !== "pending") {
        await json(
          route,
          { error: "Note proposal already resolved", code: "NOTE_PROPOSAL_RESOLVED" },
          409,
        );
        return;
      }
      if (action === "dismiss") {
        proposal.status = "dismissed";
        pushAuditEvent(state, "note.proposal_dismissed", "note_proposal", id);
        await json(route, { proposal });
        return;
      }
      let body: {
        title?: string;
        body?: string;
        tags?: string[];
        status?: "active" | "stale" | "archived";
        epistemic?: "verified" | "assumption" | "opinion" | null;
        reviewBy?: string | null;
      } = {};
      try {
        body = (request.postDataJSON() ?? {}) as typeof body;
      } catch {
        body = {};
      }
      const createdAt = tick(state);
      const proposalKind = proposal.action ?? "create";
      const changed = new Set(proposal.changedFields ?? ["title", "body", "tags"]);
      let note: MockNote | null = null;
      if (proposalKind === "create") {
        note = {
          id: `note-${state.notes.length + 1}`,
          title: (body.title ?? proposal.title).replace(/\s+/g, " ").trim(),
          body: (body.body ?? proposal.body).replace(/\r\n?/g, "\n"),
          tags: body.tags ?? proposal.tags,
          sourceUrl: null,
          sourceMessageId: proposal.sourceMessageId ?? null,
          epistemic:
            body.epistemic !== undefined
              ? body.epistemic
              : proposal.epistemic !== undefined
                ? proposal.epistemic
                : null,
          status: body.status ?? proposal.noteStatus ?? "active",
          reviewBy:
            body.reviewBy !== undefined
              ? body.reviewBy
              : proposal.reviewBy !== undefined
                ? proposal.reviewBy
                : null,
          createdAt,
          updatedAt: createdAt,
        };
        state.notes.push(note);
      } else {
        const noteIndex = state.notes.findIndex((item) => item.id === proposal.targetNoteId);
        if (noteIndex < 0) {
          await json(route, { error: "Note not found" }, 404);
          return;
        }
        if (proposalKind === "delete") {
          state.notes.splice(noteIndex, 1);
        } else {
          const current = state.notes[noteIndex];
          if (!current) {
            await json(route, { error: "Note not found" }, 404);
            return;
          }
          note = {
            ...current,
            title: (body.title ?? (changed.has("title") ? proposal.title : current.title))
              .replace(/\s+/g, " ")
              .trim(),
            body: (body.body ?? (changed.has("body") ? proposal.body : current.body)).replace(
              /\r\n?/g,
              "\n",
            ),
            tags: body.tags ?? (changed.has("tags") ? proposal.tags : current.tags),
            status: body.status ?? proposal.noteStatus ?? current.status,
            epistemic:
              body.epistemic !== undefined
                ? body.epistemic
                : proposal.epistemic !== undefined
                  ? proposal.epistemic
                  : current.epistemic,
            reviewBy:
              body.reviewBy !== undefined
                ? body.reviewBy
                : proposal.reviewBy !== undefined
                  ? proposal.reviewBy
                  : current.reviewBy,
            updatedAt: createdAt,
          };
          state.notes[noteIndex] = note;
        }
      }
      proposal.status = "accepted";
      if (note) {
        proposal.title = note.title;
        proposal.body = note.body;
        proposal.tags = note.tags;
      }
      pushAuditEvent(state, "note.proposal_accepted", "note_proposal", id);
      await json(route, { proposal, note });
      return;
    }

    const memoryProposalMatch =
      /^\/api\/conversations\/([^/]+)\/messages\/([^/]+)\/memory-proposal$/.exec(path);
    if (memoryProposalMatch && method === "POST") {
      const id = decodeURIComponent(memoryProposalMatch[1] ?? "");
      const messageId = decodeURIComponent(memoryProposalMatch[2] ?? "");
      const conversation = state.conversations.find((item) => item.id === id);
      const target = (state.messages[id] ?? []).find((message) => message.id === messageId);
      if (!conversation || !target) {
        await json(route, { error: "Message not found" }, 404);
        return;
      }
      if (conversation.incognito) {
        await json(
          route,
          { error: "Memory proposals are not available in incognito conversations" },
          403,
        );
        return;
      }
      if (target.role !== "assistant") {
        await json(route, { error: "Only assistant messages can be proposed" }, 400);
        return;
      }
      await json(route, { text: state.memoryProposal });
      return;
    }

    const retryMatch = /^\/api\/conversations\/([^/]+)\/messages\/([^/]+)\/retry$/.exec(path);
    if (retryMatch && method === "POST") {
      const id = decodeURIComponent(retryMatch[1] ?? "");
      const messageId = decodeURIComponent(retryMatch[2] ?? "");
      const conversation = state.conversations.find((item) => item.id === id);
      const target = (state.messages[id] ?? []).find((message) => message.id === messageId);
      if (!conversation || !target) {
        await json(route, { error: "Message not found" }, 404);
        return;
      }
      let search = false;
      try {
        const body = (request.postDataJSON() ?? {}) as { search?: boolean };
        search = body.search === true;
      } catch {
        search = false;
      }
      state.searchRequests.push({ path, search });
      if (state.requireCredential && state.credentials.length === 0) {
        await json(
          route,
          {
            error: "No credential is configured for provider opencode-go",
            code: "CREDENTIAL_REQUIRED",
          },
          400,
        );
        return;
      }
      if (search && state.searchFailure) {
        await json(
          route,
          { error: state.searchFailure.error, code: state.searchFailure.code },
          state.searchFailure.status,
        );
        return;
      }
      const reply = state.retryReplyText;
      const activeCitations = search
        ? state.citations
        : conversation.incognito
          ? []
          : state.memoryCitations;
      const includeToolEvents =
        search || (!conversation.incognito && state.memoryCitations.length > 0);
      const replyModel = conversationModel(state, conversation);
      target.content = reply;
      target.status = "complete";
      target.model = replyModel;
      target.citations = activeCitations;
      target.feedback = null;
      target.updatedAt = tick(state);
      conversation.updatedAt = tick(state);
      refreshMockContext(state, conversation);
      const preceding = [...(state.messages[id] ?? [])]
        .filter((message) => message.sequence < target.sequence && message.role === "user")
        .sort((left, right) => right.sequence - left.sequence)[0];
      await sse(
        route,
        [
          ...(includeToolEvents ? toolEvents(state) : []),
          ...citationEvents(activeCitations),
          ...deltaEvents(reply),
        ],
        {
          "x-user-message-id": preceding?.id ?? "",
          "x-assistant-message-id": target.id,
          "x-model": replyModel,
        },
      );
      return;
    }

    const editMatch = /^\/api\/conversations\/([^/]+)\/messages\/([^/]+)\/edit$/.exec(path);
    if (editMatch && method === "POST") {
      const id = decodeURIComponent(editMatch[1] ?? "");
      const messageId = decodeURIComponent(editMatch[2] ?? "");
      const conversation = state.conversations.find((item) => item.id === id);
      const existing = state.messages[id] ?? [];
      const target = existing.find((message) => message.id === messageId);
      if (!conversation || !target) {
        await json(route, { error: "Message not found" }, 404);
        return;
      }
      const body = (request.postDataJSON() ?? {}) as { content?: string; search?: boolean };
      const content = (body.content ?? "").trim();
      const search = body.search === true;
      state.searchRequests.push({ path, search });
      if (state.requireCredential && state.credentials.length === 0) {
        await json(
          route,
          {
            error: "No credential is configured for provider opencode-go",
            code: "CREDENTIAL_REQUIRED",
          },
          400,
        );
        return;
      }
      if (search && state.searchFailure) {
        await json(
          route,
          { error: state.searchFailure.error, code: state.searchFailure.code },
          state.searchFailure.status,
        );
        return;
      }
      const timestamp = tick(state);
      const activeCitations = search
        ? state.citations
        : conversation.incognito
          ? []
          : state.memoryCitations;
      const includeToolEvents =
        search || (!conversation.incognito && state.memoryCitations.length > 0);
      target.content = content;
      target.citations = [];
      target.status = "complete";
      target.updatedAt = timestamp;
      const kept = existing.filter((message) => message.sequence <= target.sequence);
      const assistantId = nextMessageId(state, "assistant");
      const replyModel = conversationModel(state, conversation);
      const assistantMessage: MockMessage = {
        id: assistantId,
        conversationId: id,
        role: "assistant",
        content: state.editReplyText,
        status: "complete",
        model: replyModel,
        sequence: target.sequence + 1,
        citations: activeCitations,
        feedback: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      state.messages[id] = [...kept, assistantMessage];
      if (target.sequence === 1) conversation.title = content.slice(0, 80);
      conversation.updatedAt = timestamp;
      refreshMockContext(state, conversation);
      await sse(
        route,
        [
          ...(includeToolEvents ? toolEvents(state) : []),
          ...citationEvents(activeCitations),
          ...deltaEvents(state.editReplyText),
        ],
        {
          "x-user-message-id": target.id,
          "x-assistant-message-id": assistantId,
          "x-model": replyModel,
        },
      );
      return;
    }

    const feedbackMatch = /^\/api\/conversations\/([^/]+)\/messages\/([^/]+)\/feedback$/.exec(path);
    if (feedbackMatch && method === "PUT") {
      const id = decodeURIComponent(feedbackMatch[1] ?? "");
      const messageId = decodeURIComponent(feedbackMatch[2] ?? "");
      const conversation = state.conversations.find((item) => item.id === id);
      const target = (state.messages[id] ?? []).find((message) => message.id === messageId);
      if (!conversation || !target) {
        await json(route, { error: "Message not found" }, 404);
        return;
      }
      if (target.role !== "assistant") {
        await json(route, { error: "Only assistant messages can receive feedback" }, 400);
        return;
      }
      const body = (request.postDataJSON() ?? {}) as { feedback?: unknown };
      if (
        body.feedback !== "helpful" &&
        body.feedback !== "not_helpful" &&
        body.feedback !== null
      ) {
        await json(route, { error: "Invalid request" }, 400);
        return;
      }
      target.feedback = body.feedback;
      target.updatedAt = tick(state);
      await json(route, { messageId: target.id, feedback: target.feedback });
      return;
    }

    const streamMatch = /^\/api\/conversations\/([^/]+)\/stream$/.exec(path);
    if (streamMatch && method === "GET") {
      const id = decodeURIComponent(streamMatch[1] ?? "");
      const list = state.messages[id] ?? [];
      const streaming = [...list]
        .reverse()
        .find((message) => message.role === "assistant" && message.status === "streaming");
      if (!streaming) {
        await route.fulfill({ status: 204, body: "" });
        return;
      }
      const deadline = Date.now() + 10_000;
      while (streaming.status === "streaming" && Date.now() < deadline) {
        const delay = Promise.withResolvers<void>();
        setTimeout(delay.resolve, 20);
        await delay.promise;
      }
      const final = list.find((message) => message.id === streaming.id);
      if (!final || final.status === "streaming") {
        await route.fulfill({ status: 204, body: "" });
        return;
      }
      const headers: Record<string, string> = {
        "x-assistant-message-id": final.id,
        ...(final.model ? { "x-model": final.model } : {}),
      };
      if (final.status === "error") {
        await sse(route, [{ type: "error", message: "The reply failed." }], headers);
        return;
      }
      await sse(
        route,
        [
          ...(final.content ? [{ type: "message.delta", delta: final.content }] : []),
          { type: "done" },
        ],
        headers,
      );
      return;
    }

    const stopMatch = /^\/api\/conversations\/([^/]+)\/stop$/.exec(path);
    if (stopMatch && method === "POST") {
      const id = decodeURIComponent(stopMatch[1] ?? "");
      if (state.failStopConversation) {
        await json(route, { error: "Stop failed" }, 500);
        return;
      }
      const pending = state.pendingStream;
      if (!pending || pending.conversationId !== id) {
        await json(route, { ok: true, stopped: false });
        return;
      }
      state.pendingStream = null;
      const target = (state.messages[id] ?? []).find(
        (message) => message.id === pending.assistantId,
      );
      if (target) {
        target.content = "Partial answer";
        target.status = "stopped";
        target.updatedAt = tick(state);
      }
      pending.release();
      await json(route, { ok: true, stopped: true });
      return;
    }

    await json(route, { error: "Not found" }, 404);
  });
}
