import { randomUUID } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, getAuthoritativeSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { constantTimeEqual, generateRandomString, makeSignature } from "better-auth/crypto";
import { and, eq, isNull } from "drizzle-orm";
import * as z from "zod";
import type { AppDatabase } from "./db/index.js";
import { auditEvents, recoveryAttempts, recoveryCodes } from "./db/schema.js";

const RECOVERY_CODE_COUNT = 10;
const RECOVERY_CODE_LENGTH = 12;
const MAX_RECOVERY_FAILURES = 5;
const RECOVERY_LOCKOUT_MS = 15 * 60 * 1000;

interface RecoveryPluginOptions {
  db: AppDatabase;
  secret: string;
  now?: () => Date;
}

interface OriginContext {
  request?: Request;
  context: {
    isTrustedOrigin: (url: string) => boolean;
  };
}

function assertTrustedOrigin(ctx: OriginContext): void {
  const origin = ctx.request?.headers.get("origin");
  if (!origin || !ctx.context.isTrustedOrigin(origin)) {
    throw APIError.from("FORBIDDEN", {
      code: "INVALID_ORIGIN",
      message: "Invalid origin",
    });
  }
}

function formatRecoveryCode(raw: string): string {
  return raw.match(/.{1,4}/g)?.join("-") ?? raw;
}

function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

async function hashRecoveryCode(code: string, secret: string): Promise<string> {
  return makeSignature(normalizeRecoveryCode(code), secret);
}

export async function createRecoveryCode(secret: string): Promise<{ code: string; hash: string }> {
  const code = formatRecoveryCode(generateRandomString(RECOVERY_CODE_LENGTH, "A-Z", "0-9"));
  return { code, hash: await hashRecoveryCode(code, secret) };
}

export function recoveryCodesPlugin(options: RecoveryPluginOptions): BetterAuthPlugin {
  const { db, secret } = options;
  const now = options.now ?? (() => new Date());

  return {
    id: "recovery-codes",
    endpoints: {
      generateRecoveryCodes: createAuthEndpoint(
        "/recovery-codes/generate",
        {
          method: "POST",
          metadata: {
            openapi: {
              operationId: "generateRecoveryCodes",
              description: "Generate one-time recovery codes for the current account",
            },
          },
        },
        async (ctx) => {
          assertTrustedOrigin(ctx);
          const current = await getAuthoritativeSessionFromCtx(ctx);
          if (!current) {
            throw APIError.from("UNAUTHORIZED", {
              code: "UNAUTHORIZED",
              message: "Unauthorized",
            });
          }

          const generated = await Promise.all(
            Array.from({ length: RECOVERY_CODE_COUNT }, () => createRecoveryCode(secret)),
          );
          const codes = generated.map((item) => item.code);
          const hashes = generated.map((item) => item.hash);
          const createdAt = now();

          db.transaction((tx) => {
            tx.delete(recoveryCodes)
              .where(and(eq(recoveryCodes.userId, current.user.id), isNull(recoveryCodes.usedAt)))
              .run();
            tx.insert(recoveryCodes)
              .values(
                hashes.map((codeHash) => ({
                  id: randomUUID(),
                  userId: current.user.id,
                  codeHash,
                  createdAt,
                })),
              )
              .run();
            tx.insert(auditEvents)
              .values({
                id: randomUUID(),
                userId: current.user.id,
                action: "recovery.generated",
                targetType: "recovery_codes",
                targetId: null,
                metadataJson: "{}",
                createdAt,
              })
              .run();
          });

          return ctx.json({ codes, remainingCodes: codes.length });
        },
      ),

      verifyRecoveryCode: createAuthEndpoint(
        "/recovery-codes/verify",
        {
          method: "POST",
          body: z.object({
            email: z
              .email()
              .max(320)
              .transform((value) => value.trim().toLowerCase()),
            code: z.string().trim().min(1).max(64),
          }),
          metadata: {
            openapi: {
              operationId: "verifyRecoveryCode",
              description: "Sign in with a one-time recovery code",
            },
          },
        },
        async (ctx) => {
          assertTrustedOrigin(ctx);

          const currentTime = now();
          const candidateHash = await hashRecoveryCode(ctx.body.code, secret);
          const found = await ctx.context.internalAdapter.findUserByEmail(ctx.body.email);
          if (!found) {
            throw APIError.from("UNAUTHORIZED", {
              code: "INVALID_RECOVERY_CODE",
              message: "Invalid recovery code",
            });
          }
          const user = found.user;

          const matched = db.transaction((tx) => {
            const attempt = tx
              .select()
              .from(recoveryAttempts)
              .where(eq(recoveryAttempts.userId, user.id))
              .get();
            if (attempt?.lockedUntil && attempt.lockedUntil.getTime() > currentTime.getTime()) {
              return false;
            }

            const activeCodes = tx
              .select()
              .from(recoveryCodes)
              .where(and(eq(recoveryCodes.userId, user.id), isNull(recoveryCodes.usedAt)))
              .all();
            let matchedId: string | null = null;
            for (const row of activeCodes) {
              if (constantTimeEqual(row.codeHash, candidateHash)) {
                matchedId = row.id;
              }
            }

            if (!matchedId) {
              const lockExpired =
                attempt?.lockedUntil && attempt.lockedUntil.getTime() <= currentTime.getTime();
              const failures = (lockExpired ? 0 : (attempt?.failures ?? 0)) + 1;
              const lockedUntil =
                failures >= MAX_RECOVERY_FAILURES
                  ? new Date(currentTime.getTime() + RECOVERY_LOCKOUT_MS)
                  : null;
              if (attempt) {
                tx.update(recoveryAttempts)
                  .set({ failures, lockedUntil, updatedAt: currentTime })
                  .where(eq(recoveryAttempts.userId, user.id))
                  .run();
              } else {
                tx.insert(recoveryAttempts)
                  .values({
                    userId: user.id,
                    failures,
                    lockedUntil,
                    updatedAt: currentTime,
                  })
                  .run();
              }
              return false;
            }

            const consumed = tx
              .update(recoveryCodes)
              .set({ usedAt: currentTime })
              .where(and(eq(recoveryCodes.id, matchedId), isNull(recoveryCodes.usedAt)))
              .returning({ id: recoveryCodes.id })
              .all();
            if (consumed.length !== 1) return false;
            tx.delete(recoveryAttempts).where(eq(recoveryAttempts.userId, user.id)).run();
            return true;
          });
          if (!matched) {
            throw APIError.from("UNAUTHORIZED", {
              code: "INVALID_RECOVERY_CODE",
              message: "Invalid recovery code",
            });
          }

          const session = await ctx.context.internalAdapter.createSession(user.id);
          if (!session) {
            throw APIError.from("INTERNAL_SERVER_ERROR", {
              code: "FAILED_TO_CREATE_SESSION",
              message: "Unable to create session",
            });
          }
          await setSessionCookie(ctx, { session, user });

          const remaining = await db
            .select({ id: recoveryCodes.id })
            .from(recoveryCodes)
            .where(and(eq(recoveryCodes.userId, user.id), isNull(recoveryCodes.usedAt)));

          return ctx.json({ status: true, remainingCodes: remaining.length });
        },
      ),
    },
  };
}
