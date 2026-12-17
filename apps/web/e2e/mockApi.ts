import type { Page, Route } from "@playwright/test";
import type { Citation, Conversation, ConversationMessage, MemoryEntry } from "@refrisson/shared";

export type MockConversation = Conversation;
export type MockMessage = ConversationMessage;
export type MockCitation = Citation;
export type MockMemory = MemoryEntry;

export interface PendingStream {
  conversationId: string;
  assistantId: string;
  release: () => void;
}

export interface MockApiState {
  signedIn: boolean;
  conversations: MockConversation[];
  messages: Record<string, MockMessage[]>;
  memories: MockMemory[];
  replyText: string;
  editReplyText: string;
  retryReplyText: string;
  citations: MockCitation[];
  searchFailure: { status: number; error: string; code: string } | null;
  searchRequests: Array<{ path: string; search: boolean }>;
  gateNextSend: boolean;
  pendingStream: PendingStream | null;
  clock: number;
}

export function createMockApiState(overrides: Partial<MockApiState> = {}): MockApiState {
  return {
    signedIn: true,
    conversations: [],
    messages: {},
    memories: [],
    replyText: "Here is a plan.\n\n- First step\n- Second step",
    editReplyText: "Edited reply",
    retryReplyText: "Regenerated reply",
    citations: [],
    searchFailure: null,
    searchRequests: [],
    gateNextSend: false,
    pendingStream: null,
    clock: 0,
    ...overrides,
  };
}

function tick(state: MockApiState): string {
  state.clock += 1;
  return new Date(Date.parse("2026-12-16T10:00:00.000Z") + state.clock * 1000).toISOString();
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
    pinnedAt: null,
    archivedAt: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  state.conversations.push(conversation);
  state.messages[conversation.id] = messages;
  return conversation;
}

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

function sse(
  route: Route,
  events: Array<Record<string, unknown>>,
  headers: Record<string, string>,
): Promise<void> {
  const body = events
    .map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
    .join("");
  return route.fulfill({
    status: 200,
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      ...headers,
    },
    body,
  });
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

function citationEvents(state: MockApiState): Array<Record<string, unknown>> {
  return state.citations.map((citation) => ({ type: "citation", citation }));
}

function nextMessageId(state: MockApiState, prefix: string): string {
  return `${prefix}-${tick(state)}`;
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
        },
        user: {
          id: "user-1",
          name: "Person",
          email: "person@example.test",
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

    if (path === "/api/version") {
      await json(route, { name: "Refrisson", version: "0.1.0" });
      return;
    }

    if (path === "/api/memories") {
      if (method === "GET") {
        const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
        const memories = [...state.memories]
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

    if (path === "/api/conversations") {
      if (method === "GET") {
        const archived = url.searchParams.get("archived") === "true";
        const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
        const conversations = [...state.conversations]
          .filter((conversation) => (conversation.archivedAt !== null) === archived)
          .filter(
            (conversation) => !query || (conversation.title ?? "").toLowerCase().includes(query),
          )
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
        await json(route, { conversations, nextCursor: null });
        return;
      }
      if (method === "POST") {
        const body = (request.postDataJSON() ?? {}) as {
          title?: string | null;
          incognito?: boolean;
        };
        const timestamp = tick(state);
        const conversation: MockConversation = {
          id: `conversation-${state.conversations.length + 1}`,
          title: body.title ?? null,
          incognito: body.incognito ?? false,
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
        };
        const timestamp = tick(state);
        if (body.title !== undefined) conversation.title = body.title;
        if (body.pinned !== undefined) conversation.pinnedAt = body.pinned ? timestamp : null;
        if (body.archived !== undefined) conversation.archivedAt = body.archived ? timestamp : null;
        conversation.updatedAt = timestamp;
        await json(route, conversation);
        return;
      }
      if (method === "DELETE") {
        state.conversations = state.conversations.filter((item) => item.id !== id);
        delete state.messages[id];
        await json(route, { ok: true });
        return;
      }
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
        if (search && state.searchFailure) {
          await json(
            route,
            { error: state.searchFailure.error, code: state.searchFailure.code },
            state.searchFailure.status,
          );
          return;
        }
        const timestamp = tick(state);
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
          createdAt: tick(state),
          updatedAt: tick(state),
        };
        const assistantMessage: MockMessage = {
          id: assistantId,
          conversationId: id,
          role: "assistant",
          content: "",
          status: "streaming",
          model: "opencode-go/deepseek-v4.1-flash",
          sequence: sequence + 1,
          citations: search ? state.citations : [],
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
        await sse(route, [...(search ? citationEvents(state) : []), ...deltaEvents(reply)], {
          "x-user-message-id": userId,
          "x-assistant-message-id": assistantId,
          "x-model": "opencode-go/deepseek-v4.1-flash",
        });
        return;
      }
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
      if (search && state.searchFailure) {
        await json(
          route,
          { error: state.searchFailure.error, code: state.searchFailure.code },
          state.searchFailure.status,
        );
        return;
      }
      const reply = state.retryReplyText;
      target.content = reply;
      target.status = "complete";
      target.citations = search ? state.citations : [];
      target.updatedAt = tick(state);
      conversation.updatedAt = tick(state);
      const preceding = [...(state.messages[id] ?? [])]
        .filter((message) => message.sequence < target.sequence && message.role === "user")
        .sort((left, right) => right.sequence - left.sequence)[0];
      await sse(route, [...(search ? citationEvents(state) : []), ...deltaEvents(reply)], {
        "x-user-message-id": preceding?.id ?? "",
        "x-assistant-message-id": target.id,
        "x-model": "opencode-go/deepseek-v4.1-flash",
      });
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
      if (search && state.searchFailure) {
        await json(
          route,
          { error: state.searchFailure.error, code: state.searchFailure.code },
          state.searchFailure.status,
        );
        return;
      }
      const timestamp = tick(state);
      target.content = content;
      target.citations = [];
      target.status = "complete";
      target.updatedAt = timestamp;
      const kept = existing.filter((message) => message.sequence <= target.sequence);
      const assistantId = nextMessageId(state, "assistant");
      const assistantMessage: MockMessage = {
        id: assistantId,
        conversationId: id,
        role: "assistant",
        content: state.editReplyText,
        status: "complete",
        model: "opencode-go/deepseek-v4.1-flash",
        sequence: target.sequence + 1,
        citations: search ? state.citations : [],
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      state.messages[id] = [...kept, assistantMessage];
      if (target.sequence === 1) conversation.title = content.slice(0, 80);
      conversation.updatedAt = timestamp;
      await sse(
        route,
        [...(search ? citationEvents(state) : []), ...deltaEvents(state.editReplyText)],
        {
          "x-user-message-id": target.id,
          "x-assistant-message-id": assistantId,
          "x-model": "opencode-go/deepseek-v4.1-flash",
        },
      );
      return;
    }

    const stopMatch = /^\/api\/conversations\/([^/]+)\/stop$/.exec(path);
    if (stopMatch && method === "POST") {
      const id = decodeURIComponent(stopMatch[1] ?? "");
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
