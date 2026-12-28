import {
  type ActivityListResponse,
  activityListResponseSchema,
  apiErrorResponseSchema,
  type WorkspaceApprovalResponse,
  type WorkspaceFileResponse,
  type WorkspaceSnapshotCreateResponse,
  type WorkspaceSummaryResponse,
  workspaceApprovalResponseSchema,
  workspaceFileResponseSchema,
  workspaceSnapshotCreateResponseSchema,
  workspaceSnapshotDeleteResponseSchema,
  workspaceSummaryResponseSchema,
} from "@refrisson/shared";
import { authClient } from "./authClient";
import { ApiError } from "./conversationApi";
import { passkeyErrorMessage } from "./passkeyErrors";

async function toApiError(response: Response): Promise<ApiError> {
  let message = response.status === 401 ? "Sign in to continue." : "The request failed.";
  let code: string | undefined;
  try {
    const parsed = apiErrorResponseSchema.safeParse(await response.json());
    if (parsed.success) {
      const bodyMessage = parsed.data.error ?? parsed.data.message;
      if (bodyMessage && bodyMessage.trim().length > 0) message = bodyMessage;
      code = parsed.data.code;
    }
  } catch {
    // Keep the status-based message when the response is not JSON.
  }
  return new ApiError(message, response.status, code);
}

async function fetchJson(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
  });
  if (!response.ok) throw await toApiError(response);
  return response.json();
}

function jsonHeaders(): HeadersInit {
  return { "content-type": "application/json" };
}

export async function getWorkspaceSummary(signal?: AbortSignal): Promise<WorkspaceSummaryResponse> {
  const json = await fetchJson("/api/workspace", { signal });
  return workspaceSummaryResponseSchema.parse(json);
}

export async function getWorkspaceFile(
  path: string,
  signal?: AbortSignal,
): Promise<WorkspaceFileResponse> {
  const params = new URLSearchParams({ path });
  const json = await fetchJson(`/api/workspace/file?${params.toString()}`, { signal });
  return workspaceFileResponseSchema.parse(json);
}

export async function createWorkspaceSnapshot(
  reason?: string,
): Promise<WorkspaceSnapshotCreateResponse> {
  const json = await fetchJson("/api/workspace/snapshots", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(reason ? { reason } : {}),
  });
  return workspaceSnapshotCreateResponseSchema.parse(json);
}

export async function restoreWorkspaceSnapshot(
  id: string,
): Promise<WorkspaceSnapshotCreateResponse> {
  const json = await fetchJson(`/api/workspace/snapshots/${encodeURIComponent(id)}/restore`, {
    method: "POST",
    headers: jsonHeaders(),
    body: "{}",
  });
  return workspaceSnapshotCreateResponseSchema.parse(json);
}

export async function deleteWorkspaceSnapshot(id: string): Promise<void> {
  const json = await fetchJson(`/api/workspace/snapshots/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  workspaceSnapshotDeleteResponseSchema.parse(json);
}

export async function listActivity(
  limit = 50,
  signal?: AbortSignal,
): Promise<ActivityListResponse> {
  const json = await fetchJson(`/api/activity?limit=${limit}`, { signal });
  return activityListResponseSchema.parse(json);
}

export async function approveWorkspaceApproval(id: string): Promise<WorkspaceApprovalResponse> {
  const json = await fetchJson(`/api/workspace/approvals/${encodeURIComponent(id)}/approve`, {
    method: "POST",
    headers: jsonHeaders(),
    body: "{}",
  });
  return workspaceApprovalResponseSchema.parse(json);
}

export async function denyWorkspaceApproval(id: string): Promise<WorkspaceApprovalResponse> {
  const json = await fetchJson(`/api/workspace/approvals/${encodeURIComponent(id)}/deny`, {
    method: "POST",
    headers: jsonHeaders(),
    body: "{}",
  });
  return workspaceApprovalResponseSchema.parse(json);
}

export async function requestPasskeyStepUp(): Promise<void> {
  const result = await authClient.signIn.passkey({
    fetchOptions: {
      headers: { "x-refrisson-step-up": "1" },
    },
  });
  if (result.error) {
    throw new Error(passkeyErrorMessage(result.error, "Passkey verification failed."));
  }
}
