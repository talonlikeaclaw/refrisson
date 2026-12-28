import { randomUUID } from "node:crypto";
import { passkey } from "@better-auth/passkey";
import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getAuthoritativeSessionFromCtx } from "better-auth/api";
import { eq, isNull } from "drizzle-orm";
import type { AuthConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import * as schema from "./db/schema.js";
import { consumeInvite, resolveInvite, type ValidInvite } from "./invites.js";
import { createMutex } from "./lock.js";
import { recoveryCodesPlugin } from "./recovery-codes.js";
import {
  createStepUpStore,
  STEP_UP_COOKIE,
  STEP_UP_HEADER,
  STEP_UP_TTL_MS,
  type StepUpStore,
} from "./step-up.js";
import { ensureAccountVault } from "./vault.js";

export interface CreateAuthOptions {
  db: AppDatabase;
  config: AuthConfig;
  vaultRoot: string;
  now?: () => Date;
  stepUp?: StepUpStore;
}

function invalidInvite(): APIError {
  return APIError.from("BAD_REQUEST", {
    code: "INVALID_INVITE",
    message: "Invite is invalid or expired",
  });
}

function registrationPolicyPlugin(): BetterAuthPlugin {
  return {
    id: "refrisson-auth-policy",
    hooks: {
      before: [
        {
          matcher: (context) => context.path === "/passkey/verify-registration",
          handler: createAuthMiddleware(async (ctx) => {
            if (ctx.body && typeof ctx.body === "object") {
              (ctx.body as Record<string, unknown>).createSession = true;
            }
          }),
        },
      ],
    },
  };
}

export function createAuth(options: CreateAuthOptions) {
  const { db, config, vaultRoot } = options;
  const now = options.now ?? (() => new Date());
  const stepUp = options.stepUp ?? createStepUpStore({ now });
  const registrationLock = createMutex();

  async function requireInvite(token: string | null | undefined): Promise<ValidInvite> {
    const invite = await resolveInvite(db, config.secret, token, now());
    if (!invite) throw invalidInvite();
    if (invite.setup) {
      const existing = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
      if (existing.length > 0) throw invalidInvite();
    }
    return invite;
  }

  return betterAuth({
    appName: config.rpName,
    baseURL: config.baseURL,
    basePath: "/api/auth",
    secret: config.secret,
    trustedOrigins: config.trustedOrigins,
    emailAndPassword: { enabled: false },
    database: drizzleAdapter(db, {
      provider: "sqlite",
      transaction: false,
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.authAccounts,
        verification: schema.verifications,
        passkey: schema.passkeys,
        rateLimit: schema.rateLimit,
      },
    }),
    session: {
      expiresIn: 7 * 24 * 60 * 60,
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies: config.useSecureCookies,
      trustedProxyHeaders: config.trustedProxyHeaders,
      disableOriginCheck: false,
      ipAddress: {
        ipAddressHeaders: config.ipAddressHeaders,
        ...(config.trustedProxies.length > 0 ? { trustedProxies: config.trustedProxies } : {}),
      },
      defaultCookieAttributes: {
        httpOnly: true,
        secure: config.useSecureCookies,
        sameSite: "lax",
        path: "/",
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 10,
      max: 100,
      customRules: {
        "/recovery-codes/verify": { window: 60, max: 10 },
        "/recovery-codes/generate": { window: 60, max: 5 },
        "/passkey/verify-authentication": { window: 60, max: 10 },
        "/passkey/verify-registration": { window: 60, max: 10 },
      },
    },
    databaseHooks: {
      session: {
        create: {
          after: async (session) => {
            try {
              db.insert(schema.auditEvents)
                .values({
                  id: randomUUID(),
                  userId: session.userId,
                  action: "auth.signin",
                  targetType: "session",
                  targetId: session.id,
                  metadataJson: "{}",
                  createdAt: now(),
                })
                .run();
            } catch {
              // Authentication must not fail if the audit write fails.
            }
          },
        },
      },
    },
    telemetry: { enabled: false },
    plugins: [
      registrationPolicyPlugin(),
      passkey({
        rpID: config.rpID,
        rpName: config.rpName,
        origin: config.origin,
        authenticatorSelection: {
          userVerification: "required",
          residentKey: "required",
        },
        authentication: {
          afterVerification: async ({ ctx, clientData }) => {
            try {
              if (ctx.request?.headers.get(STEP_UP_HEADER) !== "1") return;
              const row = db
                .select({ userId: schema.passkeys.userId })
                .from(schema.passkeys)
                .where(eq(schema.passkeys.credentialID, clientData.id))
                .get();
              if (!row) return;
              ctx.setCookie(STEP_UP_COOKIE, stepUp.issue(row.userId), {
                httpOnly: true,
                secure: config.useSecureCookies,
                sameSite: "lax",
                path: "/",
                maxAge: Math.floor(STEP_UP_TTL_MS / 1000),
              });
            } catch {
              // Step-up issuance must never break a valid passkey authentication.
            }
          },
        },
        registration: {
          requireSession: false,
          resolveUser: async ({ context }) => {
            const invite = await requireInvite(context);
            const displayName = invite.name?.trim() || invite.email;
            return { id: invite.id, name: displayName, displayName };
          },
          afterVerification: async ({ ctx, context }) => {
            const session = await getAuthoritativeSessionFromCtx(ctx);
            if (session) {
              if (ctx.body && typeof ctx.body === "object") {
                (ctx.body as Record<string, unknown>).createSession = false;
              }
              return { userId: session.user.id };
            }

            return registrationLock(async () => {
              const invite = await requireInvite(context);
              const existing = await ctx.context.internalAdapter.findUserByEmail(invite.email);
              if (existing) {
                throw APIError.from("BAD_REQUEST", {
                  code: "ACCOUNT_EXISTS",
                  message: "An account already exists for this invite",
                });
              }

              const existingUsers = db
                .select({ id: schema.users.id })
                .from(schema.users)
                .limit(1)
                .all();
              const createdAt = now();
              const displayName = invite.name?.trim() || invite.email;
              const user = await ctx.context.internalAdapter.createUser(
                {
                  id: randomUUID(),
                  email: invite.email,
                  name: displayName,
                  emailVerified: true,
                  createdAt,
                  updatedAt: createdAt,
                },
                { method: "passkey" },
              );
              try {
                await ensureAccountVault(vaultRoot, user.id);
                const consumed = await consumeInvite(db, invite.id, user.id, createdAt);
                if (!consumed) throw invalidInvite();
                if (existingUsers.length === 0) {
                  db.delete(schema.invites).where(isNull(schema.invites.usedAt)).run();
                }
              } catch (error) {
                await ctx.context.internalAdapter.deleteUser(user.id).catch(() => {});
                throw error;
              }
              return { userId: user.id };
            });
          },
        },
      }),
      recoveryCodesPlugin({ db, secret: config.secret, now }),
    ],
  });
}

export type AppAuth = ReturnType<typeof createAuth>;
