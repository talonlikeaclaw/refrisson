import type { z } from "zod";
import { currentReturnTo, signInPath } from "./authNavigation";
import { ApiError } from "./apiClient";

export function parseRequest<S extends z.ZodType>(
  schema: S,
  input: unknown,
  fallback = "Check the entered values.",
): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new ApiError(parsed.error.issues[0]?.message ?? fallback, 400);
  }
  return parsed.data;
}

let unauthorizedRedirectStarted = false;

/** Reset only for tests that simulate a second unauthorized response in a fresh document. */
export function resetUnauthorizedRedirectForTests(): void {
  unauthorizedRedirectStarted = false;
}

export function redirectIfUnauthorized(cause: unknown, returnTo?: string): boolean {
  if (typeof cause !== "object" || cause === null || !("status" in cause)) return false;
  if (cause.status !== 401) return false;
  if (!unauthorizedRedirectStarted) {
    unauthorizedRedirectStarted = true;
    window.location.replace(signInPath(returnTo ?? currentReturnTo()));
  }
  return true;
}
