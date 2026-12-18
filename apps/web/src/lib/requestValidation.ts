import type { z } from "zod";
import { ApiError } from "./conversationApi";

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

export function redirectIfUnauthorized(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null || !("status" in cause)) return false;
  if (cause.status === 401) {
    window.location.assign("/sign-in");
    return true;
  }
  return false;
}
