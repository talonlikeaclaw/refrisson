import {
  type AccountSettings,
  accountSettingsResponseSchema,
  accountSettingsUpdateInputSchema,
  DEFAULT_NOTIFICATION_PREFERENCES,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { AppDatabase } from "./db/index.js";
import { userSettings, users } from "./db/schema.js";

export interface SettingsRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  trustedOrigins: string[];
  now?: () => Date;
}

type SettingsRow = typeof userSettings.$inferSelect;
type UserProfileRow = Pick<typeof users.$inferSelect, "name" | "email">;

function settingsFromRow(user: UserProfileRow, row: SettingsRow | undefined): AccountSettings {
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
      accountSettingsResponseSchema.parse({ settings: settingsFromRow(user, row) }),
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
    const settings = options.db.transaction((tx) => {
      const updatedAt = now();
      const existing = tx.select().from(userSettings).where(eq(userSettings.userId, userId)).get();
      const name = data.name ?? user.name;
      const timezone = data.timezone ?? existing?.timezone ?? "UTC";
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

      if (data.name !== undefined) {
        tx.update(users).set({ name, updatedAt }).where(eq(users.id, userId)).run();
      }

      if (data.timezone !== undefined || data.notifications !== undefined) {
        const values = {
          timezone,
          notificationsEnabled: notifications.enabled,
          notifyReplies: notifications.replies,
          notifyMemoryReview: notifications.memoryReview,
          notifyWeeklyDigest: notifications.weeklyDigest,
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

      return accountSettingsResponseSchema.shape.settings.parse({
        name,
        email: user.email,
        timezone,
        notifications,
      });
    });

    return c.json(accountSettingsResponseSchema.parse({ settings }), 200);
  });
}
