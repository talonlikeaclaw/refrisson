import {
  apiErrorResponseSchema,
  type PendingProposalItem,
  type PendingProposalKind,
  type PendingProposalsResponse,
  pendingProposalsResponseSchema,
} from "@refrisson/shared";
import { ApiError } from "./conversationApi";

async function fetchJson(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path, { credentials: "same-origin", ...init });
  if (!response.ok) {
    let message = response.status === 401 ? "Sign in to continue." : "The request failed.";
    let code: string | undefined;
    try {
      const body: unknown = await response.json();
      const parsed = apiErrorResponseSchema.safeParse(body);
      if (parsed.success) {
        const bodyMessage = parsed.data.error ?? parsed.data.message;
        if (bodyMessage && bodyMessage.trim().length > 0) message = bodyMessage;
        code = parsed.data.code;
      }
    } catch {
      // Keep the status-based message when the response is not JSON.
    }
    throw new ApiError(message, response.status, code);
  }
  return response.json();
}

export interface PendingProposalsQuery {
  limit?: number;
  cursor?: string | null;
  kind?: PendingProposalKind;
  id?: string;
  conversationId?: string;
  signal?: AbortSignal;
}

export async function listPendingProposals(
  options: PendingProposalsQuery = {},
): Promise<PendingProposalsResponse> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.kind && options.id) {
    params.set("kind", options.kind);
    params.set("id", options.id);
  }
  if (options.conversationId) params.set("conversationId", options.conversationId);
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const json = await fetchJson(`/api/proposals/pending${suffix}`, { signal: options.signal });
  return pendingProposalsResponseSchema.parse(json);
}

export async function listAllConversationPendingProposals(
  conversationId: string,
  signal?: AbortSignal,
): Promise<PendingProposalItem[]> {
  const items: PendingProposalItem[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 100; page += 1) {
    const response = await listPendingProposals({
      conversationId,
      limit: 100,
      ...(cursor ? { cursor } : {}),
      signal,
    });
    for (const item of response.items) {
      const key = `${item.kind}:${item.proposal.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
    if (!response.nextCursor || response.nextCursor === cursor) break;
    cursor = response.nextCursor;
  }
  return items;
}
