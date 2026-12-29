const NETWORK_MESSAGES = [
  "failed to fetch",
  "networkerror when attempting to fetch resource",
  "network request failed",
  "load failed",
  "fetch failed",
  "the internet connection appears to be offline",
  "a server with the specified hostname could not be found",
  "could not connect to the server",
];

const GENERIC_MESSAGES: Record<string, true> = {
  "the request failed": true,
  "the request failed.": true,
  "an unexpected error occurred": true,
  "an unexpected error occurred.": true,
  "something went wrong": true,
  error: true,
};

function messageOf(cause: unknown): string | null {
  if (typeof cause === "string") return cause;
  if (typeof cause === "object" && cause !== null && "message" in cause) {
    return typeof cause.message === "string" ? cause.message : null;
  }
  return null;
}

function statusOf(cause: unknown): number | null {
  if (typeof cause === "object" && cause !== null && "status" in cause) {
    return typeof cause.status === "number" && Number.isFinite(cause.status) ? cause.status : null;
  }
  return null;
}

export function isNetworkFailure(cause: unknown): boolean {
  const message = messageOf(cause);
  if (!message) return false;
  const normalized = message.trim().toLowerCase();
  return NETWORK_MESSAGES.some((entry) => normalized === entry || normalized.includes(entry));
}

export function networkErrorMessage(): string {
  return typeof navigator !== "undefined" && navigator.onLine === false
    ? "You are offline. Reconnect and try again."
    : "Could not connect. Check your connection and try again.";
}

/**
 * Turns raw API, network, and browser errors into short product copy.
 * Server validation messages stay visible so people can correct their input.
 */
export function userErrorMessage(cause: unknown, fallback: string): string {
  if (isNetworkFailure(cause)) return networkErrorMessage();
  const offline =
    typeof navigator !== "undefined" && navigator.onLine === false && cause instanceof TypeError;
  if (offline) return networkErrorMessage();

  const status = statusOf(cause);
  if (status === 401) return "Sign in to continue.";

  const message = messageOf(cause)?.trim() ?? "";
  const normalized = message.toLowerCase();
  if (status !== null && status >= 500) {
    if (message && !(normalized in GENERIC_MESSAGES)) return message;
    return "Refrisson could not complete that request. Try again.";
  }
  if (message && !(normalized in GENERIC_MESSAGES)) return message;
  return fallback;
}
