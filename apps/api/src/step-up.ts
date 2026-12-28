import { randomBytes } from "node:crypto";

export const STEP_UP_COOKIE = "refrisson_step_up";
export const STEP_UP_HEADER = "x-refrisson-step-up";
export const STEP_UP_TTL_MS = 5 * 60 * 1000;

export interface StepUpStore {
  issue(userId: string): string;
  consume(userId: string, token: string | undefined): boolean;
}

export function createStepUpStore(options: { now?: () => Date; ttlMs?: number } = {}): StepUpStore {
  const now = options.now ?? (() => new Date());
  const ttlMs = options.ttlMs ?? STEP_UP_TTL_MS;
  const tokens = new Map<string, { userId: string; expiresAt: number }>();

  function purge(current: number): void {
    for (const [token, entry] of tokens) {
      if (entry.expiresAt <= current) tokens.delete(token);
    }
  }

  return {
    issue(userId: string): string {
      const current = now().getTime();
      purge(current);
      const token = randomBytes(32).toString("base64url");
      tokens.set(token, { userId, expiresAt: current + ttlMs });
      return token;
    },
    consume(userId: string, token: string | undefined): boolean {
      if (!token) return false;
      const current = now().getTime();
      purge(current);
      const entry = tokens.get(token);
      if (!entry || entry.userId !== userId) return false;
      tokens.delete(token);
      return true;
    },
  };
}
