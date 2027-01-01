import {
  type AccountSettings,
  accountSettingsResponseSchema,
  accountSettingsUpdateInputSchema,
  DEFAULT_NOTIFICATION_PREFERENCES,
  thinkingLevelSchema,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { CredentialConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { userSettings, users } from "./db/schema.js";
import { validateModelSelection } from "./models.js";
import { ProviderCallError } from "./provider-call.js";
import type { ProviderCatalog } from "./provider-catalog.js";

export interface SettingsRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  credentialConfig: CredentialConfig;
  catalog?: ProviderCatalog;
  trustedOrigins: string[];
  now?: () => Date;
}

type SettingsRow = typeof userSettings.$inferSelect;
type UserProfileRow = Pick<typeof users.$inferSelect, "name" | "email">;

function storedThinkingLevel(value: string | null | undefined) {
  if (!value) return null;
  const parsed = thinkingLevelSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function settingsFromRow(
  user: UserProfileRow,
  row: SettingsRow | undefined,
  config: CredentialConfig,
): AccountSettings {
  const hasSavedModel = Boolean(row?.defaultProvider && row.defaultModel);
  return accountSettingsResponseSchema.shape.settings.parse({
    name: user.name,
    email: user.email,
    timezone: row?.timezone ?? "UTC",
    notifications: row
      ? {
          enabled: row.notificationsEnabled,
          replies: row.notifyReplies,
          memoryReview: row.notifyMemoryReview,
          weeklyDigest: row.notifyWeeklyDigest,
        }
      : DEFAULT_NOTIFICATION_PREFERENCES,
    defaultProvider: hasSavedModel ? row?.defaultProvider : config.defaultProvider,
    defaultModel: hasSavedModel ? row?.defaultModel : config.defaultModel,
    thinkingLevel: storedThinkingLevel(row?.thinkingLevel),
    autoApproveProposals: row?.autoApproveProposals ?? false,
  });
}

function hasTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

export function registerSettingsRoutes(app: Hono, options: SettingsRoutesOptions): void {
  const now = options.now ?? (() => new Date());

  async function requireUserId(c: Context): Promise<string | null> {
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    return session?.user.id ?? null;
  }

  function rejectUntrustedOrigin(c: Context): Response | null {
    if (!hasTrustedOrigin(c.req.header("origin"), options.trustedOrigins)) {
      return c.json({ error: "Invalid origin" }, 403);
    }
    return null;
  }

  app.get("/api/settings", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const user = options.db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .get();
    if (!user) return c.json({ error: "Account not found" }, 404);

    const row = options.db.select().from(userSettings).where(eq(userSettings.userId, userId)).get();
    return c.json(
      accountSettingsResponseSchema.parse({
        settings: settingsFromRow(user, row, options.credentialConfig),
      }),
      200,
    );
  });

  app.patch("/api/settings", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = accountSettingsUpdateInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const user = options.db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .get();
    if (!user) return c.json({ error: "Account not found" }, 404);

    const data = parsed.data;
    if (data.defaultProvider !== undefined && data.defaultModel !== undefined) {
      try {
        await validateModelSelection(
          options.credentialConfig,
          { provider: data.defaultProvider, model: data.defaultModel },
          options.catalog,
        );
      } catch (error) {
        if (error instanceof ProviderCallError) {
          return c.json({ error: error.message, code: error.code }, 400);
        }
        return c.json({ error: "Could not validate model selection" }, 500);
      }
    }

    const settings = options.db.transaction((tx) => {
      const updatedAt = now();
      const existing = tx.select().from(userSettings).where(eq(userSettings.userId, userId)).get();
      const name = data.name ?? user.name;
      const timezone = data.timezone ?? existing?.timezone ?? "UTC";
      const defaultProvider = data.defaultProvider ?? existing?.defaultProvider ?? null;
      const defaultModel = data.defaultModel ?? existing?.defaultModel ?? null;
      const thinkingLevel =
        data.thinkingLevel !== undefined
          ? data.thinkingLevel
          : storedThinkingLevel(existing?.thinkingLevel);
      const currentNotifications = existing
        ? {
            enabled: existing.notificationsEnabled,
            replies: existing.notifyReplies,
            memoryReview: existing.notifyMemoryReview,
            weeklyDigest: existing.notifyWeeklyDigest,
          }
        : DEFAULT_NOTIFICATION_PREFERENCES;
      const notifications = {
        enabled: data.notifications?.enabled ?? currentNotifications.enabled,
        replies: data.notifications?.replies ?? currentNotifications.replies,
        memoryReview: data.notifications?.memoryReview ?? currentNotifications.memoryReview,
        weeklyDigest: data.notifications?.weeklyDigest ?? currentNotifications.weeklyDigest,
      };
      const autoApproveProposals =
        data.autoApproveProposals ?? existing?.autoApproveProposals ?? false;

      if (data.name !== undefined) {
        tx.update(users).set({ name, updatedAt }).where(eq(users.id, userId)).run();
      }

      if (
        data.timezone !== undefined ||
        data.notifications !== undefined ||
        data.defaultProvider !== undefined ||
        data.defaultModel !== undefined ||
        data.thinkingLevel !== undefined ||
        data.autoApproveProposals !== undefined
      ) {
        const values = {
          timezone,
          defaultProvider,
          defaultModel,
          thinkingLevel,
          notificationsEnabled: notifications.enabled,
          notifyReplies: notifications.replies,
          notifyMemoryReview: notifications.memoryReview,
          notifyWeeklyDigest: notifications.weeklyDigest,
          autoApproveProposals,
          updatedAt,
        };
        if (existing) {
          tx.update(userSettings).set(values).where(eq(userSettings.userId, userId)).run();
        } else {
          tx.insert(userSettings)
            .values({ userId, ...values, createdAt: updatedAt })
            .run();
        }
      }

      const hasSavedModel = Boolean(defaultProvider && defaultModel);
      return accountSettingsResponseSchema.shape.settings.parse({
        name,
        email: user.email,
        timezone,
        notifications,
        defaultProvider: hasSavedModel ? defaultProvider : options.credentialConfig.defaultProvider,
        defaultModel: hasSavedModel ? defaultModel : options.credentialConfig.defaultModel,
        thinkingLevel,
        autoApproveProposals,
      });
    });

    return c.json(accountSettingsResponseSchema.parse({ settings }), 200);
  });
}
