type PasskeyFailure = {
  code?: string;
  message?: string;
};

const PASSKEY_MESSAGES: Record<string, string> = {
  AUTH_CANCELLED: "Passkey sign-in was cancelled.",
  REGISTRATION_CANCELLED: "Passkey setup was cancelled.",
  ERROR_CEREMONY_ABORTED: "Passkey setup was cancelled.",
};

export function passkeyErrorMessage(
  error: PasskeyFailure | null | undefined,
  fallback: string,
): string {
  if (error?.code && PASSKEY_MESSAGES[error.code]) return PASSKEY_MESSAGES[error.code];
  return error?.message?.trim() || fallback;
}
