import { ApiError } from "./conversationApi";

export interface ChatError {
  message: string;
  code?: string;
}

const OFFLINE_MESSAGE = "You are offline. Check your connection and try again.";
const NETWORK_MESSAGE = "Could not reach the server. Try again.";
const ABORT_MESSAGE = "The request was canceled. Try again.";
const NETWORK_ERROR_TEXT = /failed to fetch|networkerror|load failed|network request failed/i;

export function isAbortError(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === "AbortError";
}

export function messageFromCause(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) {
    const message = cause.message.trim();
    return message.length > 0 ? message : fallback;
  }
  if (isAbortError(cause)) return ABORT_MESSAGE;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return OFFLINE_MESSAGE;
  if (cause instanceof TypeError || cause instanceof DOMException) return NETWORK_MESSAGE;
  if (cause instanceof Error && NETWORK_ERROR_TEXT.test(cause.message)) return NETWORK_MESSAGE;
  return fallback;
}

export function chatErrorFromCause(cause: unknown, fallback: string): ChatError {
  return {
    message: messageFromCause(cause, fallback),
    code: cause instanceof ApiError ? cause.code : undefined,
  };
}
