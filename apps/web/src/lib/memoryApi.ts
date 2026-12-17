import {
  apiErrorResponseSchema,
  type MemoryCreateInput,
  type MemoryEntry,
  type MemoryListResponse,
  memoryCreateInputSchema,
  memoryEntrySchema,
  memoryListResponseSchema,
} from "@refrisson/shared";
import { ApiError } from "./conversationApi";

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

export async function listMemories(query = "", signal?: AbortSignal): Promise<MemoryListResponse> {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set("q", trimmed);
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const json = await fetchJson(`/api/memories${suffix}`, { signal });
  return memoryListResponseSchema.parse(json);
}

export async function createMemory(input: MemoryCreateInput): Promise<MemoryEntry> {
  const body = memoryCreateInputSchema.parse(input);
  const json = await fetchJson("/api/memories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return memoryEntrySchema.parse(json);
}
