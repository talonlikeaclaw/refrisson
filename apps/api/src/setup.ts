import {
  accountSetupInputSchema,
  inviteCreatedResponseSchema,
  inviteCreateInputSchema,
  inviteListResponseSchema,
  setupStatusResponseSchema,
} from "@refrisson/shared";
import { desc, eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { AuthConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { invites, users } from "./db/schema.js";
import { type CreatedInvite, createInvite } from "./invites.js";

const SETUP_INVITE_TTL_SECONDS = 15 * 60;
const INVITE_LIST_LIMIT = 50;
const SETUP_INVITE_WINDOW_MS = 60_000;
const SETUP_INVITE_MAX = 10;

export interface SetupRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  config: Pick<AuthConfig, "secret" | "baseURL">;
  trustedOrigins: string[];
  now?: () => Date;
}

function rejectUntrustedOrigin(c: Context, trustedOrigins: string[]): Response | null {
  const origin = c.req.header("origin");
  if (!origin || !trustedOrigins.includes(origin)) {
    return c.json({ error: "Invalid origin" }, 403);
  }
  return null;
}

function createdInviteResponse(
  baseURL: string,
  email: string,
  name: string | null,
  invite: CreatedInvite,
  createdAt: Date,
) {
  return inviteCreatedResponseSchema.parse({
    invite: {
      id: invite.id,
      email,
      name,
      expiresAt: invite.expiresAt.toISOString(),
      usedAt: null,
      createdAt: createdAt.toISOString(),
    },
    token: invite.token,
    url: `${baseURL}/onboarding?invite=${encodeURIComponent(invite.token)}`,
  });
}

export function registerSetupRoutes(app: Hono, options: SetupRoutesOptions): void {
  const now = options.now ?? (() => new Date());
  let setupInviteAttempts: number[] = [];

  async function setupRequired(): Promise<boolean> {
    const existing = await options.db.select({ id: users.id }).from(users).limit(1);
    return existing.length === 0;
  }

  async function requireUserId(c: Context): Promise<string | null> {
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    return session?.user.id ?? null;
  }

  async function readJson(c: Context): Promise<{ value: unknown } | { error: Response }> {
    try {
      return { value: await c.req.json() };
    } catch {
      return { error: c.json({ error: "Invalid JSON body" }, 400) };
    }
  }

  app.get("/api/setup/status", async (c) => {
    return c.json(setupStatusResponseSchema.parse({ setupRequired: await setupRequired() }), 200);
  });

  app.post("/api/setup/invite", async (c) => {
    const originError = rejectUntrustedOrigin(c, options.trustedOrigins);
    if (originError) return originError;
    if (!(await setupRequired())) {
      return c.json({ error: "Setup is already complete", code: "SETUP_COMPLETE" }, 409);
    }

    const body = await readJson(c);
    if ("error" in body) return body.error;
    const parsed = accountSetupInputSchema.safeParse(body.value);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const createdAt = now();
    setupInviteAttempts = setupInviteAttempts.filter(
      (timestamp) => createdAt.getTime() - timestamp < SETUP_INVITE_WINDOW_MS,
    );
    if (setupInviteAttempts.length >= SETUP_INVITE_MAX) {
      return c.json(
        { error: "Too many setup attempts. Try again later.", code: "SETUP_RATE_LIMITED" },
        429,
      );
    }
    setupInviteAttempts.push(createdAt.getTime());
    const { email, name } = parsed.data;
    const invite = await createInvite(options.db, options.config.secret, {
      email,
      name,
      setup: true,
      expiresInSeconds: SETUP_INVITE_TTL_SECONDS,
      now: createdAt,
    });
    return c.json(
      createdInviteResponse(options.config.baseURL, email, name, invite, createdAt),
      201,
    );
  });

  app.get("/api/invites", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const rows = await options.db
      .select({
        id: invites.id,
        email: invites.email,
        name: invites.name,
        expiresAt: invites.expiresAt,
        usedAt: invites.usedAt,
        createdAt: invites.createdAt,
      })
      .from(invites)
      .where(eq(invites.createdByUserId, userId))
      .orderBy(desc(invites.createdAt))
      .limit(INVITE_LIST_LIMIT);

    return c.json(
      inviteListResponseSchema.parse({
        invites: rows
          .filter((row): row is typeof row & { email: string } => row.email !== null)
          .map((row) => ({
            id: row.id,
            email: row.email,
            name: row.name,
            expiresAt: row.expiresAt.toISOString(),
            usedAt: row.usedAt?.toISOString() ?? null,
            createdAt: row.createdAt.toISOString(),
          })),
      }),
      200,
    );
  });

  app.post("/api/invites", async (c) => {
    const originError = rejectUntrustedOrigin(c, options.trustedOrigins);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const body = await readJson(c);
    if ("error" in body) return body.error;
    const parsed = inviteCreateInputSchema.safeParse(body.value);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const createdAt = now();
    const { email, name, expiresInDays } = parsed.data;
    const invite = await createInvite(options.db, options.config.secret, {
      email,
      name,
      createdByUserId: userId,
      expiresInSeconds: expiresInDays * 24 * 60 * 60,
      now: createdAt,
    });
    return c.json(
      createdInviteResponse(options.config.baseURL, email, name ?? null, invite, createdAt),
      201,
    );
  });
}
