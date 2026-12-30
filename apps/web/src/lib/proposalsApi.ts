import {
  apiErrorResponseSchema,
  type PendingProposalCounts,
  type PendingProposalKind,
  type PendingProposalsResponse,
  pendingProposalCountsSchema,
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
  if (options.kind) params.set("kind", options.kind);
  if (options.id) params.set("id", options.id);
  if (options.conversationId) params.set("conversationId", options.conversationId);
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const json = await fetchJson(`/api/proposals/pending${suffix}`, { signal: options.signal });
  return pendingProposalsResponseSchema.parse(json);
}

export async function getPendingProposalCounts(
  signal?: AbortSignal,
): Promise<PendingProposalCounts> {
  const json = await fetchJson("/api/proposals/pending/counts", { signal });
  return pendingProposalCountsSchema.parse(json);
}
