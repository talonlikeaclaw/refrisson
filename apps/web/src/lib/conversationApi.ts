import {
  apiErrorResponseSchema,
  type ChatStreamEvent,
  type Conversation,
  type ConversationCompactResponse,
  type ConversationCreateInput,
  type ConversationListResponse,
  type ConversationMessageAnnotationsResponse,
  type ConversationMessageListResponse,
  type ConversationUpdateInput,
  chatStreamEventSchema,
  conversationCompactResponseSchema,
  conversationListResponseSchema,
  conversationMessageAnnotationsResponseSchema,
  conversationMessageListResponseSchema,
  conversationSchema,
  deleteArchivedConversationsResponseSchema,
  deleteConversationResponseSchema,
  type MessageFeedback,
  messageFeedbackResponseSchema,
  stopConversationResponseSchema,
} from "@refrisson/shared";
import { parseSseChunk, type SseFrame } from "./sse";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  let message = response.status === 401 ? "Sign in to continue." : "The request failed.";
  let code: string | undefined;
  try {
    const body: unknown = await response.json();
    const parsed = apiErrorResponseSchema.safeParse(body);
    if (parsed.success) {
      const bodyMessage = parsed.data.error ?? parsed.data.message;
      if (bodyMessage && bodyMessage.trim().length > 0) {
        message = bodyMessage;
      }
      code = parsed.data.code;
    }
  } catch {
    // Keep the status-based message when the response is not JSON.
  }
  return new ApiError(message, response.status, code);
}

async function ensureOk(response: Response): Promise<Response> {
  if (!response.ok) {
    throw await toApiError(response);
  }
  return response;
}

async function fetchJson(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await ensureOk(
    await fetch(path, {
      credentials: "same-origin",
      ...init,
    }),
  );
  return response.json();
}

function jsonHeaders(extra?: Record<string, string>): HeadersInit {
  return {
    "content-type": "application/json",
    ...extra,
  };
}

export function createIdempotencyKey(): string {
  return crypto.randomUUID();
}

export async function listConversations(
  query: { q?: string; archived?: boolean; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<ConversationListResponse> {
  const params = new URLSearchParams();
  const q = query.q?.trim();
  if (q) params.set("q", q);
  if (query.archived) params.set("archived", "true");
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.limit) params.set("limit", String(query.limit));
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const json = await fetchJson(`/api/conversations${suffix}`, { signal });
  return conversationListResponseSchema.parse(json);
}

export async function getConversation(id: string, signal?: AbortSignal): Promise<Conversation> {
  const json = await fetchJson(`/api/conversations/${encodeURIComponent(id)}`, { signal });
  return conversationSchema.parse(json);
}

export async function createConversation(input: ConversationCreateInput): Promise<Conversation> {
  const json = await fetchJson("/api/conversations", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(input),
  });
  return conversationSchema.parse(json);
}

export async function updateConversation(
  id: string,
  input: ConversationUpdateInput,
): Promise<Conversation> {
  const json = await fetchJson(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: jsonHeaders(),
    body: JSON.stringify(input),
  });
  return conversationSchema.parse(json);
}

export async function deleteConversation(id: string): Promise<void> {
  const json = await fetchJson(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  deleteConversationResponseSchema.parse(json);
}

export async function deleteArchivedConversations(): Promise<string[]> {
  const json = await fetchJson("/api/conversations/archived", { method: "DELETE" });
  return deleteArchivedConversationsResponseSchema.parse(json).deletedIds;
}

export async function compactConversation(id: string): Promise<ConversationCompactResponse> {
  const json = await fetchJson(`/api/conversations/${encodeURIComponent(id)}/compact`, {
    method: "POST",
  });
  return conversationCompactResponseSchema.parse(json);
}

export async function setMessageFeedback(
  conversationId: string,
  messageId: string,
  feedback: MessageFeedback | null,
): Promise<{ messageId: string; feedback: MessageFeedback | null }> {
  const json = await fetchJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/feedback`,
    {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({ feedback }),
    },
  );
  return messageFeedbackResponseSchema.parse(json);
}

export async function listMessages(
  conversationId: string,
  query: { cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<ConversationMessageListResponse> {
  const params = new URLSearchParams();
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.limit) params.set("limit", String(query.limit));
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const json = await fetchJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages${suffix}`,
    { signal },
  );
  return conversationMessageListResponseSchema.parse(json);
}

export async function getMessageAnnotations(
  conversationId: string,
  messageIds: readonly string[],
  signal?: AbortSignal,
): Promise<ConversationMessageAnnotationsResponse> {
  const json = await fetchJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/message-annotations`,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ messageIds: [...messageIds] }),
      signal,
    },
  );
  return conversationMessageAnnotationsResponseSchema.parse(json);
}

export interface StreamAccepted {
  userMessageId: string | null;
  assistantMessageId: string | null;
  model: string | null;
  replay: boolean;
}

export interface StreamRequestOptions {
  signal?: AbortSignal;
  idempotencyKey?: string;
  search?: boolean;
  onAccepted?: (accepted: StreamAccepted) => void;
  onEvent: (event: ChatStreamEvent) => void;
}

function handleFrames(frames: SseFrame[], onEvent: (event: ChatStreamEvent) => void): void {
  for (const frame of frames) {
    if (!frame.data) continue;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(frame.data);
    } catch {
      throw new ApiError("The reply stream contained malformed data.", 502);
    }
    const parsedEvent = chatStreamEventSchema.safeParse(parsedJson);
    if (!parsedEvent.success) {
      throw new ApiError("The reply stream used an unknown format.", 502);
    }
    onEvent(parsedEvent.data);
  }
}

async function consumeStream(response: Response, options: StreamRequestOptions): Promise<void> {
  await ensureOk(response);
  options.onAccepted?.({
    userMessageId: response.headers.get("x-user-message-id"),
    assistantMessageId: response.headers.get("x-assistant-message-id"),
    model: response.headers.get("x-model"),
    replay: response.headers.get("x-idempotent-replay") === "true",
  });

  if (!response.body) {
    throw new ApiError("This browser did not provide a reply stream.", 502);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let failed = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseChunk(buffer);
      buffer = parsed.rest;
      handleFrames(parsed.frames, options.onEvent);
    }
    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      handleFrames(parseSseChunk(`${buffer}\n\n`).frames, options.onEvent);
    }
  } catch (error) {
    failed = true;
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    if (!failed) reader.releaseLock();
  }
}

export async function sendMessage(
  conversationId: string,
  content: string,
  options: StreamRequestOptions,
): Promise<void> {
  const response = await fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: jsonHeaders({
        "idempotency-key": options.idempotencyKey ?? createIdempotencyKey(),
      }),
      body: JSON.stringify({ content, search: options.search ?? false }),
      signal: options.signal,
    },
  );
  await consumeStream(response, options);
}

export async function retryMessage(
  conversationId: string,
  messageId: string,
  options: StreamRequestOptions,
): Promise<void> {
  const response = await fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/retry`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: jsonHeaders({
        "idempotency-key": options.idempotencyKey ?? createIdempotencyKey(),
      }),
      body: JSON.stringify({ search: options.search ?? false }),
      signal: options.signal,
    },
  );
  await consumeStream(response, options);
}

export async function editMessage(
  conversationId: string,
  messageId: string,
  content: string,
  options: StreamRequestOptions,
): Promise<void> {
  const response = await fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/edit`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: jsonHeaders({
        "idempotency-key": options.idempotencyKey ?? createIdempotencyKey(),
      }),
      body: JSON.stringify({ content, search: options.search ?? false }),
      signal: options.signal,
    },
  );
  await consumeStream(response, options);
}

export async function attachConversationStream(
  conversationId: string,
  options: StreamRequestOptions,
): Promise<boolean> {
  const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/stream`, {
    method: "GET",
    credentials: "same-origin",
    headers: { Accept: "text/event-stream" },
    signal: options.signal,
  });
  if (response.status === 204) return false;
  await consumeStream(response, options);
  return true;
}

export async function stopConversation(
  conversationId: string,
): Promise<{ ok: true; stopped: boolean }> {
  const json = await fetchJson(`/api/conversations/${encodeURIComponent(conversationId)}/stop`, {
    method: "POST",
  });
  return stopConversationResponseSchema.parse(json);
}
