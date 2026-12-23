import { type ModelSelection, type ThinkingLevel, thinkingLevelSchema } from "@refrisson/shared";
import { eq } from "drizzle-orm";
import type { CredentialConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { userSettings } from "./db/schema.js";

export function resolveAccountModelSelection(
  db: AppDatabase,
  config: CredentialConfig,
  userId: string,
): ModelSelection {
  const row = db
    .select({
      defaultProvider: userSettings.defaultProvider,
      defaultModel: userSettings.defaultModel,
    })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .get();
  if (row?.defaultProvider && row.defaultModel) {
    return { provider: row.defaultProvider, model: row.defaultModel };
  }
  return { provider: config.defaultProvider, model: config.defaultModel };
}

export function resolveConversationModelSelection(
  row: { provider: string | null; model: string | null } | null | undefined,
  fallback: ModelSelection,
): ModelSelection {
  if (row?.provider && row.model) {
    return { provider: row.provider, model: row.model };
  }
  return fallback;
}

export function resolveConversationThinkingLevel(
  row: { thinkingLevel?: string | null } | null | undefined,
  fallback: ThinkingLevel | null,
): ThinkingLevel | null {
  if (row?.thinkingLevel) {
    const parsed = thinkingLevelSchema.safeParse(row.thinkingLevel);
    if (parsed.success) return parsed.data;
  }
  return fallback;
}

export function resolveAccountThinkingLevel(db: AppDatabase, userId: string): ThinkingLevel | null {
  const row = db
    .select({ thinkingLevel: userSettings.thinkingLevel })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .get();
  if (!row?.thinkingLevel) return null;
  const parsed = thinkingLevelSchema.safeParse(row.thinkingLevel);
  return parsed.success ? parsed.data : null;
}
