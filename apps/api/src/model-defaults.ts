import {
  type ConversationMode,
  type ModelRole,
  type ModelSelection,
  type RoleModelSelection,
  type RoleModelSettings,
  roleModelSettingsSchema,
  type ThinkingLevel,
  thinkingLevelSchema,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import type { CredentialConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { userSettings } from "./db/schema.js";

export function emptyRoleModelSettings(): RoleModelSettings {
  return {
    chat: { provider: null, model: null, thinkingLevel: null },
    planning: { provider: null, model: null, thinkingLevel: null },
    skills: { provider: null, model: null, thinkingLevel: null },
    support: { provider: null, model: null, thinkingLevel: null },
  };
}

export function storedRoleModelSettings(value: string | null | undefined): RoleModelSettings {
  if (!value) return emptyRoleModelSettings();
  try {
    const parsed = roleModelSettingsSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : emptyRoleModelSettings();
  } catch {
    return emptyRoleModelSettings();
  }
}

export function roleForConversationMode(mode: ConversationMode): ModelRole {
  return mode === "plan" ? "planning" : "chat";
}

export interface ResolvedRoleModel {
  selection: ModelSelection;
  thinkingLevel: ThinkingLevel | null;
}

export function resolveRoleModelSelection(
  db: AppDatabase,
  config: CredentialConfig,
  userId: string,
  role: ModelRole,
): ResolvedRoleModel {
  const row = db
    .select({
      defaultProvider: userSettings.defaultProvider,
      defaultModel: userSettings.defaultModel,
      thinkingLevel: userSettings.thinkingLevel,
      roleModelsJson: userSettings.roleModelsJson,
    })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .get();
  const roleModels = storedRoleModelSettings(row?.roleModelsJson);
  const roleModel: RoleModelSelection = roleModels[role];
  const selection: ModelSelection =
    roleModel.provider && roleModel.model
      ? { provider: roleModel.provider, model: roleModel.model }
      : row?.defaultProvider && row.defaultModel
        ? { provider: row.defaultProvider, model: row.defaultModel }
        : { provider: config.defaultProvider, model: config.defaultModel };
  const accountThinking = row?.thinkingLevel
    ? thinkingLevelSchema.safeParse(row.thinkingLevel)
    : null;
  return {
    selection,
    thinkingLevel:
      roleModel.thinkingLevel ?? (accountThinking?.success ? accountThinking.data : null),
  };
}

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
