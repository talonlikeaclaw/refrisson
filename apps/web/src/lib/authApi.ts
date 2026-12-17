import {
  apiErrorResponseSchema,
  authRecoveryCodesResponseSchema,
  authRecoveryVerifyResponseSchema,
} from "@refrisson/shared";

export class AuthApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AuthApiError";
    this.status = status;
  }
}

function errorMessage(value: unknown, fallback: string): string {
  const parsed = apiErrorResponseSchema.safeParse(value);
  if (!parsed.success) return fallback;
  const message = parsed.data.message ?? parsed.data.error;
  return message && message.trim().length > 0 ? message : fallback;
}

async function postAuthJson(path: string, body: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new AuthApiError(errorMessage(json, "The request failed."), response.status);
  }
  return json;
}

export async function generateRecoveryCodes(): Promise<string[]> {
  const json = await postAuthJson("/api/auth/recovery-codes/generate", {});
  const parsed = authRecoveryCodesResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new AuthApiError("Recovery codes could not be created.", 500);
  }
  return parsed.data.codes;
}

export async function verifyRecoveryCode(email: string, code: string): Promise<void> {
  const json = await postAuthJson("/api/auth/recovery-codes/verify", { email, code });
  const parsed = authRecoveryVerifyResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new AuthApiError("Sign-in response was not valid.", 500);
  }
}
