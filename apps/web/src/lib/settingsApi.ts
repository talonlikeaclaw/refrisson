import {
  type AccountSettingsResponse,
  type AccountSettingsUpdateInput,
  type AccountSetupInput,
  type AuditListResponse,
  accountSettingsResponseSchema,
  accountSettingsUpdateInputSchema,
  accountSetupInputSchema,
  apiErrorResponseSchema,
  auditListResponseSchema,
  type InviteCreatedResponse,
  type InviteCreateInput,
  type InviteListResponse,
  inviteCreatedResponseSchema,
  inviteCreateInputSchema,
  inviteListResponseSchema,
  type ModelCatalogResponse,
  type ModelCheckInput,
  type ModelCheckResponse,
  modelCatalogResponseSchema,
  modelCheckInputSchema,
  modelCheckResponseSchema,
  type ProviderCredentialInput,
  type ProviderCredentialListResponse,
  type ProviderCredentialMetadata,
  type ProviderCredentialTestResponse,
  providerCredentialDeleteResponseSchema,
  providerCredentialInputSchema,
  providerCredentialListResponseSchema,
  providerCredentialMetadataSchema,
  providerCredentialTestResponseSchema,
  type SetupStatusResponse,
  setupStatusResponseSchema,
  type UsageSummaryResponse,
  usageSummaryResponseSchema,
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

async function requestJson(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path, { credentials: "same-origin", ...init });
  if (!response.ok) throw await toApiError(response);
  return response.json();
}

function jsonHeaders(extra?: Record<string, string>): HeadersInit {
  return {
    "content-type": "application/json",
    ...extra,
  };
}

export async function getSetupStatus(signal?: AbortSignal): Promise<SetupStatusResponse> {
  const json = await requestJson("/api/setup/status", { signal });
  return setupStatusResponseSchema.parse(json);
}

export async function createSetupInvite(input: AccountSetupInput): Promise<InviteCreatedResponse> {
  const body = parseRequest(accountSetupInputSchema, input, "Enter a valid name and email.");
  const json = await requestJson("/api/setup/invite", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
  return inviteCreatedResponseSchema.parse(json);
}

export async function listProviderCredentials(
  signal?: AbortSignal,
): Promise<ProviderCredentialListResponse> {
  const json = await requestJson("/api/providers/credentials", { signal });
  return providerCredentialListResponseSchema.parse(json);
}

export async function listAuditEvents(
  limit = 25,
  signal?: AbortSignal,
): Promise<AuditListResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  const json = await requestJson(`/api/audit-events?${params.toString()}`, { signal });
  return auditListResponseSchema.parse(json);
}

export async function getSettings(signal?: AbortSignal): Promise<AccountSettingsResponse> {
  const json = await requestJson("/api/settings", { signal });
  return accountSettingsResponseSchema.parse(json);
}

export async function saveSettings(
  input: AccountSettingsUpdateInput,
): Promise<AccountSettingsResponse> {
  const body = parseRequest(accountSettingsUpdateInputSchema, input, "Enter valid settings.");
  const json = await requestJson("/api/settings", {
    method: "PATCH",
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
  return accountSettingsResponseSchema.parse(json);
}

export async function getUsageSummary(signal?: AbortSignal): Promise<UsageSummaryResponse> {
  const json = await requestJson("/api/usage", { signal });
  return usageSummaryResponseSchema.parse(json);
}

export async function getModelCatalog(signal?: AbortSignal): Promise<ModelCatalogResponse> {
  const json = await requestJson("/api/models", { signal });
  return modelCatalogResponseSchema.parse(json);
}

export async function runModelChecks(input: ModelCheckInput): Promise<ModelCheckResponse> {
  const body = parseRequest(modelCheckInputSchema, input, "Choose a valid provider and model.");
  const json = await requestJson("/api/model-checks", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
  return modelCheckResponseSchema.parse(json);
}

export async function saveProviderCredential(
  input: ProviderCredentialInput,
): Promise<ProviderCredentialMetadata> {
  const body = parseRequest(
    providerCredentialInputSchema,
    input,
    "Enter a lowercase provider name and API key.",
  );
  const json = await requestJson("/api/providers/credentials", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
  return providerCredentialMetadataSchema.parse(json);
}

export async function testProviderCredential(id: string): Promise<ProviderCredentialTestResponse> {
  const json = await requestJson(`/api/providers/credentials/${encodeURIComponent(id)}/test`, {
    method: "POST",
    headers: jsonHeaders(),
  });
  return providerCredentialTestResponseSchema.parse(json);
}

export async function deleteProviderCredential(id: string): Promise<void> {
  const json = await requestJson(`/api/providers/credentials/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  providerCredentialDeleteResponseSchema.parse(json);
}

export async function listInvites(signal?: AbortSignal): Promise<InviteListResponse> {
  const json = await requestJson("/api/invites", { signal });
  return inviteListResponseSchema.parse(json);
}

export async function createInvite(input: InviteCreateInput): Promise<InviteCreatedResponse> {
  const body = parseRequest(inviteCreateInputSchema, input, "Enter a valid email address.");
  const json = await requestJson("/api/invites", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
  return inviteCreatedResponseSchema.parse(json);
}
