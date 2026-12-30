import {
  apiErrorResponseSchema,
  type MemoryCreateInput,
  type MemoryEntry,
  type MemoryHistoryResponse,
  type MemoryListResponse,
  type MemoryProposalAcceptResponse,
  type MemoryProposalDismissResponse,
  type MemoryProposalListResponse,
  type MemoryReviewResponse,
  type MemoryStatus,
  type MemoryUpdateInput,
  memoryCreateInputSchema,
  memoryEntrySchema,
  memoryForgetDeletedResponseSchema,
  memoryForgetResponseSchema,
  memoryHistoryResponseSchema,
  memoryListResponseSchema,
  memoryProposalAcceptInputSchema,
  memoryProposalAcceptResponseSchema,
  memoryProposalDismissResponseSchema,
  memoryProposalListResponseSchema,
  memoryProposalResponseSchema,
  memoryRestoreInputSchema,
  memoryReviewResponseSchema,
  memoryUpdateInputSchema,
} from "@refrisson/shared";
import { ApiError } from "./conversationApi";
import { parseRequest } from "./requestValidation";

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

async function fetchJson(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path, { credentials: "same-origin", ...init });
  if (!response.ok) throw await toApiError(response);
  return response.json();
}

function memoryPath(id: string): string {
  return `/api/memories/${encodeURIComponent(id)}`;
}

export async function listMemories(
  query = "",
  signal?: AbortSignal,
  status?: MemoryStatus,
): Promise<MemoryListResponse> {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set("q", trimmed);
  if (status) params.set("status", status);
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const json = await fetchJson(`/api/memories${suffix}`, { signal });
  return memoryListResponseSchema.parse(json);
}

export async function createMemory(input: MemoryCreateInput): Promise<MemoryEntry> {
  const body = parseRequest(memoryCreateInputSchema, input, "Enter a valid memory.");
  const json = await fetchJson("/api/memories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return memoryEntrySchema.parse(json);
}

export async function getMemoryReviews(signal?: AbortSignal): Promise<MemoryReviewResponse> {
  const json = await fetchJson("/api/memory-reviews", { signal });
  return memoryReviewResponseSchema.parse(json);
}

export async function updateMemory(id: string, input: MemoryUpdateInput): Promise<MemoryEntry> {
  const body = parseRequest(memoryUpdateInputSchema, input, "Enter a valid memory.");
  const json = await fetchJson(memoryPath(id), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return memoryEntrySchema.parse(json);
}

export async function reviewMemory(id: string): Promise<MemoryEntry> {
  const json = await fetchJson(`${memoryPath(id)}/review`, { method: "POST" });
  return memoryEntrySchema.parse(json);
}

export async function deleteMemory(id: string): Promise<MemoryEntry> {
  const json = await fetchJson(memoryPath(id), { method: "DELETE" });
  return memoryEntrySchema.parse(json);
}

export async function forgetMemory(id: string): Promise<void> {
  const json = await fetchJson(`${memoryPath(id)}/forget`, { method: "POST" });
  memoryForgetResponseSchema.parse(json);
}

export async function forgetDeletedMemories(): Promise<string[]> {
  const json = await fetchJson("/api/memories/forget-deleted", { method: "POST" });
  return memoryForgetDeletedResponseSchema.parse(json).forgottenIds;
}

export async function restoreMemory(id: string, eventId?: string): Promise<MemoryEntry> {
  const body = parseRequest(
    memoryRestoreInputSchema,
    eventId ? { eventId } : {},
    "Choose a valid memory version.",
  );
  const json = await fetchJson(`${memoryPath(id)}/restore`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return memoryEntrySchema.parse(json);
}

export async function proposeMemory(conversationId: string, messageId: string): Promise<string> {
  const json = await fetchJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/memory-proposal`,
    { method: "POST" },
  );
  return memoryProposalResponseSchema.parse(json).text;
}

export async function getMemoryHistory(
  id: string,
  signal?: AbortSignal,
): Promise<MemoryHistoryResponse> {
  const json = await fetchJson(`${memoryPath(id)}/history`, { signal });
  return memoryHistoryResponseSchema.parse(json);
}

export async function listPendingMemoryProposals(
  signal?: AbortSignal,
): Promise<MemoryProposalListResponse> {
  const json = await fetchJson("/api/memory-proposals", { signal });
  return memoryProposalListResponseSchema.parse(json);
}

export async function acceptMemoryProposal(
  id: string,
  text: string,
): Promise<MemoryProposalAcceptResponse> {
  const body = parseRequest(memoryProposalAcceptInputSchema, { text }, "Enter a valid memory.");
  const json = await fetchJson(`/api/memory-proposals/${encodeURIComponent(id)}/accept`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return memoryProposalAcceptResponseSchema.parse(json);
}

export async function dismissMemoryProposal(id: string): Promise<MemoryProposalDismissResponse> {
  const json = await fetchJson(`/api/memory-proposals/${encodeURIComponent(id)}/dismiss`, {
    method: "POST",
  });
  return memoryProposalDismissResponseSchema.parse(json);
}
