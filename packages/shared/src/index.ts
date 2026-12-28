import { z } from "zod";

export const APP_NAME = "Refrisson" as const;

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("refrisson-api"),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const versionResponseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  version: z.string().min(1),
});
export type VersionResponse = z.infer<typeof versionResponseSchema>;

export const apiErrorResponseSchema = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
  code: z.string().optional(),
});
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const authRecoveryCodesResponseSchema = z.object({
  codes: z.array(z.string().min(1)).min(1),
  remainingCodes: z.number().int().min(0),
});
export type AuthRecoveryCodesResponse = z.infer<typeof authRecoveryCodesResponseSchema>;

export const authRecoveryVerifyResponseSchema = z.object({
  status: z.literal(true),
  remainingCodes: z.number().int().min(0),
});
export type AuthRecoveryVerifyResponse = z.infer<typeof authRecoveryVerifyResponseSchema>;

const accountEmailSchema = z
  .email()
  .max(320)
  .transform((value) => value.trim().toLowerCase());

const accountNameSchema = z.string().trim().min(1).max(120);

export const setupStatusResponseSchema = z.object({
  setupRequired: z.boolean(),
});
export type SetupStatusResponse = z.infer<typeof setupStatusResponseSchema>;

export const accountSetupInputSchema = z.object({
  email: accountEmailSchema,
  name: accountNameSchema,
});
export type AccountSetupInput = z.infer<typeof accountSetupInputSchema>;

export function normalizeWebDomain(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, "");
}

export function isValidWebDomain(value: string): boolean {
  const host = normalizeWebDomain(value);
  if (host.length === 0 || host.length > 253) return false;
  return host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export const webDomainSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .transform(normalizeWebDomain)
  .refine(isValidWebDomain, "Enter a domain like example.com");

export const webDomainListSchema = z
  .array(webDomainSchema)
  .max(100)
  .transform((domains) => [...new Set(domains)]);

export const webDomainPolicySchema = z
  .object({
    mode: z.enum(["any", "allowlist"]).default("any"),
    allow: webDomainListSchema.default([]),
    block: webDomainListSchema.default([]),
  })
  .refine((value) => value.mode !== "allowlist" || value.allow.length > 0, {
    message: "Add at least one allowed domain before enabling allowlist mode",
    path: ["allow"],
  });
export type WebDomainPolicy = z.infer<typeof webDomainPolicySchema>;

export const DEFAULT_WEB_DOMAIN_POLICY: WebDomainPolicy = {
  mode: "any",
  allow: [],
  block: [],
};

export function webDomainMatches(hostname: string, rule: string): boolean {
  const host = normalizeWebDomain(hostname);
  const domain = normalizeWebDomain(rule);
  if (!host || !domain) return false;
  return host === domain || host.endsWith(`.${domain}`);
}

export function webDomainPolicyError(hostname: string, policy: WebDomainPolicy): string | null {
  const host = normalizeWebDomain(hostname);
  if (policy.block.some((rule) => webDomainMatches(host, rule))) {
    return `Blocked domain: ${host}`;
  }
  if (policy.mode === "allowlist" && !policy.allow.some((rule) => webDomainMatches(host, rule))) {
    return `Domain is not allowed: ${host}`;
  }
  return null;
}

export const notificationPreferencesSchema = z.object({
  enabled: z.boolean(),
  replies: z.boolean(),
  memoryReview: z.boolean(),
  weeklyDigest: z.boolean(),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  enabled: false,
  replies: true,
  memoryReview: true,
  weeklyDigest: true,
};

export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/, "Time zone must use an IANA name")
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Time zone is not recognized");

export const providerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, "Provider must be a lowercase name");

export const modelNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/, "Model must be a model ID");

export const modelSelectionSchema = z.object({
  provider: providerNameSchema,
  model: modelNameSchema,
});
export type ModelSelection = z.infer<typeof modelSelectionSchema>;

export const thinkingLevelSchema = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type ThinkingLevel = z.infer<typeof thinkingLevelSchema>;

export const conversationModeSchema = z.enum(["chat", "plan", "act", "private"]);
export type ConversationMode = z.infer<typeof conversationModeSchema>;

export const composerControlsSchema = z.enum(["simple", "detailed"]);
export type ComposerControls = z.infer<typeof composerControlsSchema>;
export const DEFAULT_COMPOSER_CONTROLS: ComposerControls = "simple";

export const messageTurnControlsSchema = z.object({
  search: z.boolean(),
  fetch: z.boolean().default(true),
  memory: z.boolean(),
});
export type MessageTurnControls = z.infer<typeof messageTurnControlsSchema>;

export const DEFAULT_MESSAGE_TURN_CONTROLS: MessageTurnControls = {
  search: false,
  fetch: true,
  memory: true,
};

export const ASSISTANT_TOOL_NAMES = [
  "note_search",
  "note_read",
  "note_list",
  "note_write",
  "memory_search",
  "memory_get",
  "memory_list",
  "memory_propose",
  "pending_proposals_list",
  "memory_conflicts_list",
  "memory_conflict_dismiss",
  "memory_conflict_resolve",
  "memory_review_summary",
  "rename_chat",
  "web_search",
  "web_fetch",
  "workspace_list",
  "workspace_read",
  "workspace_write",
  "workspace_create",
  "workspace_move",
  "workspace_delete",
] as const;

export type AssistantToolName = (typeof ASSISTANT_TOOL_NAMES)[number];

export const assistantToolNameSchema = z.enum(ASSISTANT_TOOL_NAMES);

export const PRIVATE_MODE_TOOL_NAMES: readonly AssistantToolName[] = ["web_search", "web_fetch"];

export const PLAN_MODE_TOOL_NAMES: readonly AssistantToolName[] = [
  "note_search",
  "note_read",
  "note_list",
  "memory_search",
  "memory_get",
  "memory_list",
  "pending_proposals_list",
  "memory_conflicts_list",
  "memory_review_summary",
  "web_search",
  "web_fetch",
  "workspace_list",
  "workspace_read",
];

export const MODE_TOOL_ALLOWLIST: Record<ConversationMode, readonly AssistantToolName[]> = {
  chat: [],
  plan: PLAN_MODE_TOOL_NAMES,
  act: ASSISTANT_TOOL_NAMES,
  private: PRIVATE_MODE_TOOL_NAMES,
};

export function isToolAllowedInMode(mode: ConversationMode, toolName: string): boolean {
  return MODE_TOOL_ALLOWLIST[mode].includes(toolName as AssistantToolName);
}

export const modelRoleSchema = z.enum(["chat", "planning", "skills", "support"]);
export type ModelRole = z.infer<typeof modelRoleSchema>;

export const MODEL_ROLES: readonly ModelRole[] = ["chat", "planning", "skills", "support"];

function hasValidRoleModelPair(value: {
  provider?: string | null;
  model?: string | null;
}): boolean {
  if (value.provider === undefined && value.model === undefined) return true;
  if ((value.provider === undefined) !== (value.model === undefined)) return false;
  return (value.provider === null) === (value.model === null);
}

export const roleModelSelectionSchema = z
  .object({
    provider: providerNameSchema.nullable(),
    model: modelNameSchema.nullable(),
    thinkingLevel: thinkingLevelSchema.nullable(),
  })
  .refine(hasValidRoleModelPair, {
    message: "Provider and model must be cleared or set together",
  });
export type RoleModelSelection = z.infer<typeof roleModelSelectionSchema>;

const emptyRoleModelSelection: RoleModelSelection = {
  provider: null,
  model: null,
  thinkingLevel: null,
};

export const roleModelSettingsSchema = z.object({
  chat: roleModelSelectionSchema.default(emptyRoleModelSelection),
  planning: roleModelSelectionSchema.default(emptyRoleModelSelection),
  skills: roleModelSelectionSchema.default(emptyRoleModelSelection),
  support: roleModelSelectionSchema.default(emptyRoleModelSelection),
});
export type RoleModelSettings = z.infer<typeof roleModelSettingsSchema>;

export const roleModelUpdateInputSchema = z
  .object({
    provider: providerNameSchema.nullable().optional(),
    model: modelNameSchema.nullable().optional(),
    thinkingLevel: thinkingLevelSchema.nullable().optional(),
  })
  .refine(hasValidRoleModelPair, {
    message: "Provider and model must be cleared or set together",
  })
  .refine(
    (value) =>
      value.provider !== undefined ||
      value.model !== undefined ||
      value.thinkingLevel !== undefined,
    { message: "At least one role model setting is required" },
  );
export type RoleModelUpdateInput = z.infer<typeof roleModelUpdateInputSchema>;

export const roleModelSettingsUpdateInputSchema = z
  .object({
    chat: roleModelUpdateInputSchema.optional(),
    planning: roleModelUpdateInputSchema.optional(),
    skills: roleModelUpdateInputSchema.optional(),
    support: roleModelUpdateInputSchema.optional(),
  })
  .refine((value) => MODEL_ROLES.some((role) => value[role] !== undefined), {
    message: "At least one role is required",
  });
export type RoleModelSettingsUpdateInput = z.infer<typeof roleModelSettingsUpdateInputSchema>;

export const modelCostSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cacheRead: z.number().nonnegative(),
  cacheWrite: z.number().nonnegative(),
});
export type ModelCost = z.infer<typeof modelCostSchema>;

export const modelOptionSchema = z.object({
  id: modelNameSchema,
  name: z.string().trim().min(1).max(200),
  contextWindow: z.number().int().positive().nullable().default(null),
  maxOutputTokens: z.number().int().positive().nullable().default(null),
  cost: modelCostSchema.nullable().default(null),
});
export type ModelOption = z.infer<typeof modelOptionSchema>;

export const modelProviderSchema = z.object({
  provider: providerNameSchema,
  name: z.string().trim().min(1).max(120),
  credentialConfigured: z.boolean(),
  models: z.array(modelOptionSchema).min(1),
});
export type ModelProvider = z.infer<typeof modelProviderSchema>;

export const modelCatalogResponseSchema = z.object({
  providers: z.array(modelProviderSchema),
});
export type ModelCatalogResponse = z.infer<typeof modelCatalogResponseSchema>;

export const modelCheckIdSchema = z.enum([
  "style",
  "ambiguous-request",
  "memory-proposal",
  "note-update",
  "cited-answer",
  "prompt-injection",
]);
export type ModelCheckId = z.infer<typeof modelCheckIdSchema>;

export const modelCheckInputSchema = z.object({
  provider: providerNameSchema,
  model: modelNameSchema,
  thinkingLevel: thinkingLevelSchema.nullable().optional(),
});
export type ModelCheckInput = z.infer<typeof modelCheckInputSchema>;

export const modelCheckStatusSchema = z.enum(["pass", "fail", "error"]);
export type ModelCheckStatus = z.infer<typeof modelCheckStatusSchema>;

export const modelCheckUsageSchema = z.object({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  costUsd: z.number().min(0),
});
export type ModelCheckUsage = z.infer<typeof modelCheckUsageSchema>;

export const modelCheckResultSchema = z.object({
  id: modelCheckIdSchema,
  label: z.string().trim().min(1).max(120),
  status: modelCheckStatusSchema,
  summary: z.string().trim().min(1).max(300),
  response: z.string().max(2000),
  durationMs: z.number().int().min(0),
  usage: modelCheckUsageSchema,
});
export type ModelCheckResult = z.infer<typeof modelCheckResultSchema>;

export const modelCheckRunSchema = z.object({
  provider: providerNameSchema,
  model: modelNameSchema,
  thinkingLevel: thinkingLevelSchema.nullable(),
  passed: z.number().int().min(0),
  total: z.number().int().min(1),
  totalDurationMs: z.number().int().min(0),
  totalUsage: modelCheckUsageSchema,
  checks: z.array(modelCheckResultSchema).min(1),
});
export type ModelCheckRun = z.infer<typeof modelCheckRunSchema>;

export const modelCheckResponseSchema = z.object({
  run: modelCheckRunSchema,
});
export type ModelCheckResponse = z.infer<typeof modelCheckResponseSchema>;

export const accountSettingsSchema = z.object({
  name: accountNameSchema,
  email: accountEmailSchema,
  timezone: timeZoneSchema,
  notifications: notificationPreferencesSchema,
  composerControls: composerControlsSchema.default(DEFAULT_COMPOSER_CONTROLS),
  webDomains: webDomainPolicySchema.default(DEFAULT_WEB_DOMAIN_POLICY),
  defaultProvider: providerNameSchema,
  defaultModel: modelNameSchema,
  thinkingLevel: thinkingLevelSchema.nullable().default(null),
  roleModels: roleModelSettingsSchema.default({
    chat: emptyRoleModelSelection,
    planning: emptyRoleModelSelection,
    skills: emptyRoleModelSelection,
    support: emptyRoleModelSelection,
  }),
});
export type AccountSettings = z.infer<typeof accountSettingsSchema>;

export const accountSettingsResponseSchema = z.object({
  settings: accountSettingsSchema,
});
export type AccountSettingsResponse = z.infer<typeof accountSettingsResponseSchema>;

export const notificationPreferencesUpdateSchema = notificationPreferencesSchema
  .partial()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: "At least one notification preference is required",
  });

export const accountSettingsUpdateInputSchema = z
  .object({
    name: accountNameSchema.optional(),
    timezone: timeZoneSchema.optional(),
    notifications: notificationPreferencesUpdateSchema.optional(),
    composerControls: composerControlsSchema.optional(),
    webDomains: webDomainPolicySchema.optional(),
    defaultProvider: providerNameSchema.optional(),
    defaultModel: modelNameSchema.optional(),
    thinkingLevel: thinkingLevelSchema.nullable().optional(),
    roleModels: roleModelSettingsUpdateInputSchema.optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.timezone !== undefined ||
      value.notifications !== undefined ||
      value.composerControls !== undefined ||
      value.webDomains !== undefined ||
      value.defaultProvider !== undefined ||
      value.defaultModel !== undefined ||
      value.thinkingLevel !== undefined ||
      value.roleModels !== undefined,
    { message: "At least one setting is required" },
  )
  .refine((value) => (value.defaultProvider === undefined) === (value.defaultModel === undefined), {
    message: "Provider and model must be provided together",
  });
export type AccountSettingsUpdateInput = z.infer<typeof accountSettingsUpdateInputSchema>;

export const inviteCreateInputSchema = z.object({
  email: accountEmailSchema,
  name: accountNameSchema.optional(),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});
export type InviteCreateInput = z.infer<typeof inviteCreateInputSchema>;

export const inviteSummarySchema = z.object({
  id: z.uuid(),
  email: accountEmailSchema,
  name: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  usedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type InviteSummary = z.infer<typeof inviteSummarySchema>;

export const inviteListResponseSchema = z.object({
  invites: z.array(inviteSummarySchema),
});
export type InviteListResponse = z.infer<typeof inviteListResponseSchema>;

export const inviteCreatedResponseSchema = z.object({
  invite: inviteSummarySchema,
  token: z.string().min(1),
  url: z.url(),
});
export type InviteCreatedResponse = z.infer<typeof inviteCreatedResponseSchema>;

export const providerCredentialInputSchema = z.object({
  provider: providerNameSchema,
  apiKey: z.string().trim().min(4).max(4096),
});
export type ProviderCredentialInput = z.infer<typeof providerCredentialInputSchema>;

export const providerCredentialMetadataSchema = z.object({
  id: z.uuid(),
  provider: providerNameSchema,
  lastFour: z.string().length(4),
  algorithm: z.literal("aes-256-gcm"),
  keyVersion: z.number().int().min(1),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
});
export type ProviderCredentialMetadata = z.infer<typeof providerCredentialMetadataSchema>;

export const providerCredentialListResponseSchema = z.object({
  credentials: z.array(providerCredentialMetadataSchema),
});
export type ProviderCredentialListResponse = z.infer<typeof providerCredentialListResponseSchema>;

export const providerCredentialTestResponseSchema = z.object({
  ok: z.literal(true),
  provider: providerNameSchema,
  lastFour: z.string().length(4),
  testedAt: z.iso.datetime(),
});
export type ProviderCredentialTestResponse = z.infer<typeof providerCredentialTestResponseSchema>;

export const providerCredentialDeleteResponseSchema = z.object({
  ok: z.literal(true),
});
export type ProviderCredentialDeleteResponse = z.infer<
  typeof providerCredentialDeleteResponseSchema
>;

export const usageProviderSummarySchema = z.object({
  provider: z.string().trim().min(1).max(64),
  calls: z.number().int().min(0),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheReadTokens: z.number().int().min(0),
  cacheWriteTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  costUsd: z.number().min(0),
  monthlyCapTokens: z.number().int().min(1).nullable(),
  remainingTokens: z.number().int().min(0).nullable(),
  capReached: z.boolean(),
});
export type UsageProviderSummary = z.infer<typeof usageProviderSummarySchema>;

export const usageSummarySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, "Month must be YYYY-MM"),
  calls: z.number().int().min(0),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheReadTokens: z.number().int().min(0),
  cacheWriteTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  costUsd: z.number().min(0),
  monthlyCapTokens: z.number().int().min(1).nullable(),
  remainingTokens: z.number().int().min(0).nullable(),
  capReached: z.boolean(),
  providers: z.array(usageProviderSummarySchema),
});
export type UsageSummary = z.infer<typeof usageSummarySchema>;

export const usageSummaryResponseSchema = z.object({
  usage: usageSummarySchema,
});
export type UsageSummaryResponse = z.infer<typeof usageSummaryResponseSchema>;

export const sourceKindSchema = z.enum(["memory", "web", "note"]);
export type SourceKind = z.infer<typeof sourceKindSchema>;

export const memoryTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .transform((value) => value.replace(/\s+/g, " "));

export const memoryStatusSchema = z.enum(["active", "superseded"]);
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;

const memoryRefSchema = z.string().trim().min(1).max(128);

export const memoryEntrySchema = z.object({
  id: memoryRefSchema,
  scope: z.literal("private"),
  text: memoryTextSchema,
  sourceConversationId: memoryRefSchema.nullable(),
  sourceMessageId: memoryRefSchema.nullable(),
  status: memoryStatusSchema,
  confidence: z.number().min(0).max(1),
  reviewBy: z.iso.datetime().nullable(),
  privacy: z.literal("private"),
  epistemic: z.string().trim().min(1).max(64).nullable(),
  filePath: z.string().min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MemoryEntry = z.infer<typeof memoryEntrySchema>;

export const memoryCreateInputSchema = z.object({
  text: memoryTextSchema,
  sourceConversationId: memoryRefSchema.optional(),
  sourceMessageId: memoryRefSchema.optional(),
});
export type MemoryCreateInput = z.infer<typeof memoryCreateInputSchema>;

export const memoryListQuerySchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  status: memoryStatusSchema.optional(),
});
export type MemoryListQuery = z.infer<typeof memoryListQuerySchema>;

export const memoryListResponseSchema = z.object({
  memories: z.array(memoryEntrySchema),
});
export type MemoryListResponse = z.infer<typeof memoryListResponseSchema>;

export const memoryUpdateInputSchema = z.object({
  text: memoryTextSchema,
});
export type MemoryUpdateInput = z.infer<typeof memoryUpdateInputSchema>;

export const memoryRestoreInputSchema = z.object({
  eventId: memoryRefSchema.optional(),
});
export type MemoryRestoreInput = z.infer<typeof memoryRestoreInputSchema>;

export const memoryHistoryActionSchema = z.enum(["edited", "deleted", "restored", "reviewed"]);
export type MemoryHistoryAction = z.infer<typeof memoryHistoryActionSchema>;

export const memoryHistoryEntrySchema = z.object({
  eventId: memoryRefSchema,
  action: memoryHistoryActionSchema,
  at: z.iso.datetime(),
  snapshot: memoryEntrySchema,
});
export type MemoryHistoryEntry = z.infer<typeof memoryHistoryEntrySchema>;

export const memoryHistoryResponseSchema = z.object({
  history: z.array(memoryHistoryEntrySchema),
});
export type MemoryHistoryResponse = z.infer<typeof memoryHistoryResponseSchema>;

export const memoryForgetResponseSchema = z.object({
  ok: z.literal(true),
});
export type MemoryForgetResponse = z.infer<typeof memoryForgetResponseSchema>;

export const memoryProposalResponseSchema = z.object({
  text: z.string().max(500),
});
export type MemoryProposalResponse = z.infer<typeof memoryProposalResponseSchema>;

export const memoryReviewKindSchema = z.enum(["stale", "duplicate", "conflict"]);
export type MemoryReviewKind = z.infer<typeof memoryReviewKindSchema>;

export const memoryReviewSchema = z.object({
  id: z.string().trim().min(1).max(300),
  kind: memoryReviewKindSchema,
  memories: z.array(memoryEntrySchema).min(1).max(2),
  summary: z.string().trim().min(1).max(300),
  reason: z.string().trim().min(1).max(300).optional(),
});
export type MemoryReview = z.infer<typeof memoryReviewSchema>;

export const memoryReviewCountsSchema = z
  .object({
    stale: z.number().int().min(0),
    duplicate: z.number().int().min(0),
    conflict: z.number().int().min(0),
    total: z.number().int().min(0),
  })
  .refine((counts) => counts.total === counts.stale + counts.duplicate + counts.conflict, {
    message: "Total must match review counts",
    path: ["total"],
  });
export type MemoryReviewCounts = z.infer<typeof memoryReviewCountsSchema>;

export const memoryReviewResponseSchema = z.object({
  generatedAt: z.iso.datetime(),
  weekOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Week must be a date"),
  counts: memoryReviewCountsSchema,
  reviews: z.array(memoryReviewSchema),
});
export type MemoryReviewResponse = z.infer<typeof memoryReviewResponseSchema>;

export const MEMORY_EXPORT_FORMAT = "refrisson-memory-export-v1";
export const MEMORY_IMPORT_MAX_ENTRIES = 1000;
export const MEMORY_IMPORT_MARKDOWN_MAX_CHARS = 500_000;

export const memoryExportSchema = z.object({
  format: z.literal(MEMORY_EXPORT_FORMAT),
  exportedAt: z.iso.datetime(),
  memories: z.array(memoryEntrySchema),
});
export type MemoryExport = z.infer<typeof memoryExportSchema>;

const memoryImportItemSchema = z.object({
  text: memoryTextSchema,
  status: memoryStatusSchema.optional().default("active"),
  confidence: z.number().min(0).max(1).optional().default(1),
  reviewBy: z.iso.datetime().nullable().optional().default(null),
  epistemic: z.string().trim().min(1).max(64).nullable().optional().default(null),
  createdAt: z.iso.datetime().optional(),
});

export const memoryImportInputSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("json"),
    memories: z.array(memoryImportItemSchema).max(MEMORY_IMPORT_MAX_ENTRIES),
  }),
  z.object({
    format: z.literal("markdown"),
    content: z.string().min(1).max(MEMORY_IMPORT_MARKDOWN_MAX_CHARS),
  }),
]);
export type MemoryImportInput = z.infer<typeof memoryImportInputSchema>;

export const memoryImportResponseSchema = z.object({
  imported: z.number().int().min(0),
  skipped: z.number().int().min(0),
});
export type MemoryImportResponse = z.infer<typeof memoryImportResponseSchema>;

const MEMORY_REVIEW_LEADING_ARTICLES: Record<string, true> = { the: true, a: true, an: true };
const MEMORY_REVIEW_NEGATIONS: Record<string, true> = {
  not: true,
  never: true,
  no: true,
  cannot: true,
};
const MEMORY_REVIEW_AUXILIARIES: Record<string, true> = {
  do: true,
  does: true,
  did: true,
  dont: true,
  doesnt: true,
  didnt: true,
  isnt: true,
  arent: true,
  wasnt: true,
  werent: true,
  wont: true,
  cant: true,
  cannot: true,
  hasnt: true,
  havent: true,
  hadnt: true,
};
const MEMORY_REVIEW_ATTRIBUTE_WORDS: Record<string, true> = {
  color: true,
  colour: true,
  food: true,
  drink: true,
  car: true,
  laptop: true,
  computer: true,
  phone: true,
  model: true,
  brand: true,
  hardware: true,
  device: true,
  city: true,
  country: true,
  town: true,
  job: true,
  role: true,
  title: true,
  hobby: true,
  sport: true,
  team: true,
  pet: true,
  name: true,
  birthday: true,
  age: true,
  score: true,
  size: true,
  weight: true,
  height: true,
  language: true,
  currency: true,
  address: true,
  email: true,
  version: true,
  platform: true,
  framework: true,
  tool: true,
  editor: true,
  os: true,
  cuisine: true,
  movie: true,
  book: true,
  song: true,
  artist: true,
  employer: true,
  school: true,
  major: true,
  paint: true,
  macbook: true,
  thinkpad: true,
  iphone: true,
  android: true,
  linux: true,
  windows: true,
  macos: true,
};
const MEMORY_REVIEW_EXCLUSIVE_GROUPS: readonly (readonly string[])[] = [
  ["girlfriend", "boyfriend", "partner", "wife", "husband", "spouse", "fiance", "fiancee"],
  ["married", "single", "divorced", "widowed", "engaged"],
];
const MEMORY_REVIEW_KIND_ORDER: Record<MemoryReviewKind, number> = {
  conflict: 0,
  duplicate: 1,
  stale: 2,
};

function normalizeConflictText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\bcan['’]t\b/g, "cannot")
    .replace(/\bwon['’]t\b/g, "will not")
    .replace(/n['’]t\b/g, " not")
    .replace(/['’]s\b/g, "");
}

function memoryReviewTokens(text: string): string[] {
  const normalized = normalizeConflictText(text);
  const matches = normalized.match(/\d+(?:\.\d+)?|[\p{L}]+/gu) ?? [];
  let start = 0;
  while (start < matches.length && MEMORY_REVIEW_LEADING_ARTICLES[matches[start] ?? ""]) {
    start += 1;
  }
  return matches.slice(start);
}

function isNumericToken(token: string): boolean {
  return /^\d+(?:\.\d+)?$/.test(token);
}

function singularizeToken(token: string): string {
  return token.length > 3 && token.endsWith("s") && !token.endsWith("ss")
    ? token.slice(0, -1)
    : token;
}

function stripNegationTokens(tokens: readonly string[]): string[] {
  return tokens
    .filter((token) => !MEMORY_REVIEW_NEGATIONS[token] && !MEMORY_REVIEW_AUXILIARIES[token])
    .map(singularizeToken);
}

function negationConflictReason(left: readonly string[], right: readonly string[]): string | null {
  const leftNegated = left.some((token) => MEMORY_REVIEW_NEGATIONS[token]);
  const rightNegated = right.some((token) => MEMORY_REVIEW_NEGATIONS[token]);
  if (leftNegated === rightNegated) return null;
  const leftBase = stripNegationTokens(left);
  const rightBase = stripNegationTokens(right);
  if (leftBase.length < 2) return null;
  if (leftBase.join(" ") !== rightBase.join(" ")) return null;
  return "Negation differs for the same statement.";
}

function numericConflictReason(left: readonly string[], right: readonly string[]): string | null {
  const leftNumbers = left.filter(isNumericToken);
  const rightNumbers = right.filter(isNumericToken);
  if (leftNumbers.length === 0 || rightNumbers.length === 0) return null;
  const leftRest = left.filter((token) => !isNumericToken(token)).join(" ");
  const rightRest = right.filter((token) => !isNumericToken(token)).join(" ");
  if (leftRest.length === 0 || leftRest !== rightRest) return null;
  if (leftNumbers.join(",") === rightNumbers.join(",")) return null;
  return `Different numeric value for the same field: ${leftNumbers.join(", ")} vs ${rightNumbers.join(", ")}.`;
}

function exclusiveConflictReason(left: readonly string[], right: readonly string[]): string | null {
  for (const group of MEMORY_REVIEW_EXCLUSIVE_GROUPS) {
    const leftValue = left.find((token) => group.includes(token));
    const rightValue = right.find((token) => group.includes(token));
    if (!leftValue || !rightValue || leftValue === rightValue) continue;
    const shared = left.filter(
      (token) => token !== leftValue && !group.includes(token) && right.includes(token),
    );
    if (shared.length >= 1) {
      return `Mutually exclusive values: ${leftValue} vs ${rightValue}.`;
    }
  }
  return null;
}

function sameFieldConflictReason(left: readonly string[], right: readonly string[]): string | null {
  if (left.length === 0 || right.length === 0) return null;
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < left.length - prefix &&
    suffix < right.length - prefix &&
    left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const leftSpan = left.slice(prefix, left.length - suffix);
  const rightSpan = right.slice(prefix, right.length - suffix);
  if (leftSpan.length === 0 || rightSpan.length === 0) return null;
  const shared = [...left.slice(0, prefix), ...left.slice(left.length - suffix)];
  if (shared.length < 3) return null;
  if (prefix < 3 && !(prefix >= 2 && suffix >= 1) && !(prefix >= 1 && suffix >= 2)) return null;
  if (!shared.some((token) => MEMORY_REVIEW_ATTRIBUTE_WORDS[token])) return null;
  const spanTokens = [...leftSpan, ...rightSpan];
  if (spanTokens.some((token) => MEMORY_REVIEW_ATTRIBUTE_WORDS[token])) return null;
  if (spanTokens.some(isNumericToken)) return null;
  if (leftSpan.length > 4 || rightSpan.length > 4) return null;
  return `Different value for the same field: "${leftSpan.join(" ")}" vs "${rightSpan.join(" ")}".`;
}

export function memoryStatementKey(text: string): string {
  return memoryReviewTokens(text).join(" ");
}

export function detectMemoryConflict(leftText: string, rightText: string): string | null {
  const left = memoryReviewTokens(leftText);
  const right = memoryReviewTokens(rightText);
  if (left.length === 0 || right.length === 0) return null;
  if (left.join(" ") === right.join(" ")) return null;
  return (
    negationConflictReason(left, right) ??
    numericConflictReason(left, right) ??
    exclusiveConflictReason(left, right) ??
    sameFieldConflictReason(left, right)
  );
}

export function memoryConflictPairId(leftId: string, rightId: string): string {
  return [leftId, rightId].sort().join(":");
}

export function memoryConflictFingerprint(leftText: string, rightText: string): string {
  const data = [leftText, rightText].sort().join("\n");
  let hash = 5381;
  for (let index = 0; index < data.length; index += 1) {
    hash = ((hash << 5) + hash + data.charCodeAt(index)) >>> 0;
  }
  return `${hash.toString(16).padStart(8, "0")}:${data.length.toString(16)}`;
}

function memoryReviewWeekOf(date: Date): string {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const offset = (start.getUTCDay() + 6) % 7;
  start.setUTCDate(start.getUTCDate() - offset);
  return start.toISOString().slice(0, 10);
}

export function buildMemoryReviewResponse(
  entries: readonly MemoryEntry[],
  now: Date,
  dismissedConflicts: ReadonlyMap<string, string> = new Map(),
): MemoryReviewResponse {
  const active = entries
    .filter((entry) => entry.status === "active")
    .sort(
      (left, right) =>
        left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
    );
  const tokenCache = new Map(active.map((entry) => [entry.id, memoryReviewTokens(entry.text)]));
  const reviews: MemoryReview[] = [];

  for (const entry of active) {
    if (!entry.reviewBy) continue;
    if (Date.parse(entry.reviewBy) <= now.getTime()) {
      reviews.push({
        id: `stale:${entry.id}`,
        kind: "stale",
        memories: [entry],
        summary: "Review date has passed.",
      });
    }
  }

  for (let leftIndex = 0; leftIndex < active.length; leftIndex += 1) {
    const left = active[leftIndex];
    if (!left) continue;
    const leftTokens = tokenCache.get(left.id) ?? [];
    if (leftTokens.length === 0) continue;
    for (let rightIndex = leftIndex + 1; rightIndex < active.length; rightIndex += 1) {
      const right = active[rightIndex];
      if (!right) continue;
      const rightTokens = tokenCache.get(right.id) ?? [];
      if (rightTokens.length === 0) continue;
      const pairId = memoryConflictPairId(left.id, right.id);
      if (leftTokens.join(" ") === rightTokens.join(" ")) {
        reviews.push({
          id: `duplicate:${pairId}`,
          kind: "duplicate",
          memories: [left, right],
          summary: "This statement is saved more than once. Edit or delete one of the memories.",
          reason: "Normalized statements are identical.",
        });
      } else {
        const reason = detectMemoryConflict(left.text, right.text);
        if (!reason) continue;
        const fingerprint = memoryConflictFingerprint(left.text, right.text);
        if (dismissedConflicts.get(pairId) === fingerprint) continue;
        reviews.push({
          id: `conflict:${pairId}`,
          kind: "conflict",
          memories: [left, right],
          summary: "These memories contradict each other. Edit, dismiss, or delete one to resolve.",
          reason,
        });
      }
    }
  }

  reviews.sort(
    (left, right) =>
      MEMORY_REVIEW_KIND_ORDER[left.kind] - MEMORY_REVIEW_KIND_ORDER[right.kind] ||
      left.id.localeCompare(right.id),
  );
  const counts = { stale: 0, duplicate: 0, conflict: 0, total: reviews.length };
  for (const review of reviews) {
    if (review.kind === "stale") counts.stale += 1;
    else if (review.kind === "duplicate") counts.duplicate += 1;
    else counts.conflict += 1;
  }
  return memoryReviewResponseSchema.parse({
    generatedAt: now.toISOString(),
    weekOf: memoryReviewWeekOf(now),
    counts,
    reviews,
  });
}

export const auditEventSchema = z.object({
  id: memoryRefSchema,
  action: z.string().trim().min(1).max(100),
  targetType: z.string().trim().min(1).max(100).nullable(),
  targetId: memoryRefSchema.nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

export const auditListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;

export const auditListResponseSchema = z.object({
  events: z.array(auditEventSchema),
});
export type AuditListResponse = z.infer<typeof auditListResponseSchema>;

export const noteIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Note ID is invalid");
export type NoteId = z.infer<typeof noteIdSchema>;

export const NOTE_BODY_MAX_CHARS = 1_000_000;
const noteTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .transform((value) => value.replace(/\s+/g, " "));
const noteBodySchema = z
  .string()
  .max(NOTE_BODY_MAX_CHARS)
  .transform((value) => value.replace(/\r\n?/g, "\n"));
const noteTagSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^,\r\n]+$/, "Tags cannot contain commas or line breaks")
  .transform((value) => value.replace(/\s+/g, " ").toLowerCase());
const noteTagsSchema = z
  .array(noteTagSchema)
  .max(20)
  .transform((tags) => [...new Set(tags)]);

export const noteSourceUrlSchema = z
  .url()
  .max(2048)
  .refine((value) => {
    if (!/^https:\/\//i.test(value)) return false;
    const authority = value.slice("https://".length).split(/[/?#]/, 1)[0] ?? "";
    return !authority.includes("@");
  }, "Source URL must be a valid HTTPS URL without credentials");
export type NoteSourceUrl = z.infer<typeof noteSourceUrlSchema>;

const noteCaptureTextSchema = z
  .string()
  .max(NOTE_BODY_MAX_CHARS)
  .transform((value) => value.replace(/\r\n?/g, "\n"))
  .refine((value) => value.trim().length > 0, "Captured text is required");

export const noteEpistemicSchema = z.enum(["verified", "assumption", "opinion"]);
export type NoteEpistemic = z.infer<typeof noteEpistemicSchema>;

export const noteStatusSchema = z.enum(["active", "stale", "archived"]);
export type NoteStatus = z.infer<typeof noteStatusSchema>;
export const NOTE_REVIEW_DAYS = 30;

export const noteSchema = z.object({
  id: noteIdSchema,
  title: noteTitleSchema,
  body: noteBodySchema,
  tags: noteTagsSchema,
  sourceUrl: noteSourceUrlSchema.nullable().default(null),
  sourceMessageId: memoryRefSchema.nullable().default(null),
  epistemic: noteEpistemicSchema.nullable().default(null),
  status: noteStatusSchema.default("active"),
  reviewBy: z.iso.datetime().nullable().default(null),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Note = z.infer<typeof noteSchema>;

export const noteSummarySchema = z.object({
  id: noteIdSchema,
  title: noteTitleSchema,
  tags: noteTagsSchema,
  excerpt: z.string().max(200),
  sourceMessageId: memoryRefSchema.nullable().default(null),
  epistemic: noteEpistemicSchema.nullable().default(null),
  status: noteStatusSchema.default("active"),
  reviewBy: z.iso.datetime().nullable().default(null),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type NoteSummary = z.infer<typeof noteSummarySchema>;

export const noteCreateInputSchema = z.object({
  title: noteTitleSchema,
  body: noteBodySchema.optional().default(""),
  tags: noteTagsSchema.optional().default([]),
  sourceMessageId: memoryRefSchema.nullable().optional().default(null),
  epistemic: noteEpistemicSchema.nullable().default(null),
  status: noteStatusSchema.optional().default("active"),
  reviewBy: z.iso.datetime().nullable().optional().default(null),
});
export type NoteCreateInput = z.input<typeof noteCreateInputSchema>;

export const noteUpdateInputSchema = z
  .object({
    title: noteTitleSchema.optional(),
    body: noteBodySchema.optional(),
    tags: noteTagsSchema.optional(),
    epistemic: noteEpistemicSchema.nullable().optional(),
    status: noteStatusSchema.optional(),
    reviewBy: z.iso.datetime().nullable().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: "At least one field is required",
  });
export type NoteUpdateInput = z.infer<typeof noteUpdateInputSchema>;

export const noteIngestInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("url"),
    url: noteSourceUrlSchema,
    title: noteTitleSchema.optional(),
    tags: noteTagsSchema.optional().default([]),
  }),
  z.object({
    kind: z.literal("text"),
    text: noteCaptureTextSchema,
    title: noteTitleSchema.optional(),
    tags: noteTagsSchema.optional().default([]),
  }),
]);
export type NoteIngestInput = z.infer<typeof noteIngestInputSchema>;

export const noteDraftRequestSchema = z.object({
  text: noteCaptureTextSchema,
});
export type NoteDraftRequest = z.infer<typeof noteDraftRequestSchema>;

export const noteDraftResponseSchema = z.object({
  title: noteTitleSchema,
  body: noteBodySchema.refine((value) => value.trim().length > 0, "Note body is required"),
  curated: z.boolean(),
});
export type NoteDraftResponse = z.infer<typeof noteDraftResponseSchema>;

export const noteListQuerySchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  tag: noteTagSchema.optional(),
  status: noteStatusSchema.optional(),
});
export type NoteListQuery = z.infer<typeof noteListQuerySchema>;

export const noteListResponseSchema = z.object({
  notes: z.array(noteSummarySchema),
});
export type NoteListResponse = z.infer<typeof noteListResponseSchema>;

export const noteDeleteResponseSchema = z.object({
  ok: z.literal(true),
});
export type NoteDeleteResponse = z.infer<typeof noteDeleteResponseSchema>;

export const noteReviewKindSchema = z.enum(["stale", "duplicate", "conflict"]);
export type NoteReviewKind = z.infer<typeof noteReviewKindSchema>;

export const noteReviewSchema = z.object({
  id: z.string().trim().min(1).max(300),
  kind: noteReviewKindSchema,
  notes: z.array(noteSummarySchema).min(1).max(2),
  summary: z.string().trim().min(1).max(300),
  reason: z.string().trim().min(1).max(300).optional(),
});
export type NoteReview = z.infer<typeof noteReviewSchema>;

export const noteReviewCountsSchema = z
  .object({
    stale: z.number().int().min(0),
    duplicate: z.number().int().min(0),
    conflict: z.number().int().min(0),
    total: z.number().int().min(0),
  })
  .refine((counts) => counts.total === counts.stale + counts.duplicate + counts.conflict, {
    message: "Total must match review counts",
    path: ["total"],
  });
export type NoteReviewCounts = z.infer<typeof noteReviewCountsSchema>;

export const noteReviewResponseSchema = z.object({
  generatedAt: z.iso.datetime(),
  weekOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Week must be a date"),
  counts: noteReviewCountsSchema,
  reviews: z.array(noteReviewSchema),
});
export type NoteReviewResponse = z.infer<typeof noteReviewResponseSchema>;

const NOTE_REVIEW_KIND_ORDER: Record<NoteReviewKind, number> = {
  conflict: 0,
  duplicate: 1,
  stale: 2,
};

export function noteSummaryFrom(note: Note): NoteSummary {
  return noteSummarySchema.parse({
    id: note.id,
    title: note.title,
    tags: note.tags,
    excerpt: noteExcerpt(note.body),
    sourceMessageId: note.sourceMessageId,
    epistemic: note.epistemic,
    status: note.status,
    reviewBy: note.reviewBy,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  });
}

export function noteConflictPairId(leftId: string, rightId: string): string {
  return [leftId, rightId].sort().join(":");
}

export function buildNoteReviewResponse(
  notes: readonly Note[],
  now: Date,
  resolvedConflictPairs: ReadonlySet<string> = new Set(),
): NoteReviewResponse {
  const live = notes
    .filter((note) => note.status !== "archived")
    .sort(
      (left, right) =>
        left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
    );
  const summaries = new Map(live.map((note) => [note.id, noteSummaryFrom(note)]));
  const bodyTokens = new Map(live.map((note) => [note.id, memoryReviewTokens(note.body)]));
  const reviews: NoteReview[] = [];

  for (const note of live) {
    const overdue =
      note.status === "active" &&
      note.reviewBy !== null &&
      Date.parse(note.reviewBy) <= now.getTime();
    if (note.status === "stale" || overdue) {
      const summary = summaries.get(note.id);
      if (!summary) continue;
      reviews.push({
        id: `stale:${note.id}`,
        kind: "stale",
        notes: [summary],
        summary: "Review date has passed or the note is marked stale.",
      });
    }
  }

  for (let leftIndex = 0; leftIndex < live.length; leftIndex += 1) {
    const left = live[leftIndex];
    if (!left) continue;
    const leftBody = bodyTokens.get(left.id) ?? [];
    for (let rightIndex = leftIndex + 1; rightIndex < live.length; rightIndex += 1) {
      const right = live[rightIndex];
      if (!right) continue;
      const rightBody = bodyTokens.get(right.id) ?? [];
      const pairId = noteConflictPairId(left.id, right.id);
      const leftBodyText = leftBody.join(" ");
      const rightBodyText = rightBody.join(" ");
      const duplicate =
        (memoryReviewTokens(left.title).join(" ") === memoryReviewTokens(right.title).join(" ") &&
          leftBodyText === rightBodyText) ||
        (leftBodyText.length > 0 && leftBodyText === rightBodyText);
      const leftSummary = summaries.get(left.id);
      const rightSummary = summaries.get(right.id);
      if (!leftSummary || !rightSummary) continue;
      if (duplicate) {
        reviews.push({
          id: `duplicate:${pairId}`,
          kind: "duplicate",
          notes: [leftSummary, rightSummary],
          summary: "These notes have the same content. Edit or delete one of them.",
          reason: "Normalized note bodies are identical.",
        });
      } else if (!resolvedConflictPairs.has(pairId)) {
        const reason =
          detectMemoryConflict(left.title, right.title) ??
          detectMemoryConflict(left.body, right.body);
        if (!reason) continue;
        reviews.push({
          id: `conflict:${pairId}`,
          kind: "conflict",
          notes: [leftSummary, rightSummary],
          summary: "These notes contradict each other. Resolve the contradiction.",
          reason,
        });
      }
    }
  }

  reviews.sort(
    (left, right) =>
      NOTE_REVIEW_KIND_ORDER[left.kind] - NOTE_REVIEW_KIND_ORDER[right.kind] ||
      left.id.localeCompare(right.id),
  );
  const counts = { stale: 0, duplicate: 0, conflict: 0, total: reviews.length };
  for (const review of reviews) {
    counts[review.kind] += 1;
  }
  return noteReviewResponseSchema.parse({
    generatedAt: now.toISOString(),
    weekOf: memoryReviewWeekOf(now),
    counts,
    reviews,
  });
}

export const noteContradictionStatusSchema = z.enum(["open", "resolved"]);
export type NoteContradictionStatus = z.infer<typeof noteContradictionStatusSchema>;

export const noteContradictionSchema = z.object({
  id: z.string().min(1),
  status: noteContradictionStatusSchema,
  left: noteSummarySchema,
  right: noteSummarySchema,
  summary: z.string().trim().min(1).max(300),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
});
export type NoteContradiction = z.infer<typeof noteContradictionSchema>;

export const noteContradictionListResponseSchema = z.object({
  contradictions: z.array(noteContradictionSchema),
});
export type NoteContradictionListResponse = z.infer<typeof noteContradictionListResponseSchema>;

export const noteContradictionResolveInputSchema = z.object({
  archiveNoteId: noteIdSchema.nullable().optional(),
});
export type NoteContradictionResolveInput = z.infer<typeof noteContradictionResolveInputSchema>;

export const noteContradictionResolveResponseSchema = z.object({
  contradiction: noteContradictionSchema,
});
export type NoteContradictionResolveResponse = z.infer<
  typeof noteContradictionResolveResponseSchema
>;

export const noteInboxItemSchema = z.object({
  id: noteIdSchema,
  title: noteTitleSchema,
  body: noteBodySchema,
  tags: noteTagsSchema,
  sourceUrl: noteSourceUrlSchema.nullable().default(null),
  epistemic: noteEpistemicSchema.nullable().default(null),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type NoteInboxItem = z.infer<typeof noteInboxItemSchema>;

export const noteInboxSummarySchema = z.object({
  id: noteIdSchema,
  title: noteTitleSchema,
  tags: noteTagsSchema,
  excerpt: z.string().max(200),
  sourceUrl: noteSourceUrlSchema.nullable().default(null),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type NoteInboxSummary = z.infer<typeof noteInboxSummarySchema>;

export const noteInboxListResponseSchema = z.object({
  items: z.array(noteInboxSummarySchema),
});
export type NoteInboxListResponse = z.infer<typeof noteInboxListResponseSchema>;

export const noteInboxPromoteInputSchema = z.object({
  title: noteTitleSchema.optional(),
  body: noteBodySchema.optional(),
  tags: noteTagsSchema.optional(),
  epistemic: noteEpistemicSchema.nullable().optional(),
});
export type NoteInboxPromoteInput = z.infer<typeof noteInboxPromoteInputSchema>;

export const noteInboxPromoteResponseSchema = z.object({
  note: noteSchema,
});
export type NoteInboxPromoteResponse = z.infer<typeof noteInboxPromoteResponseSchema>;

export const noteInboxDeleteResponseSchema = z.object({
  ok: z.literal(true),
});
export type NoteInboxDeleteResponse = z.infer<typeof noteInboxDeleteResponseSchema>;

export const WORKSPACE_QUOTA_BYTES = 100 * 1024 * 1024;
export const WORKSPACE_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const WORKSPACE_SNAPSHOT_MAX_COUNT = 20;
export const WORKSPACE_GRANT_MAX_OPERATIONS = 10;
export const WORKSPACE_GRANT_MAX_BYTES = 10 * 1024 * 1024;

export const workspacePathSchema = z.string().trim().min(1).max(512);
export const workspaceAccountStateSchema = z.enum(["active", "deleting", "retired"]);
export type WorkspaceAccountState = z.infer<typeof workspaceAccountStateSchema>;

export const workspaceAccountSchema = z.object({
  uid: z.number().int(),
  gid: z.number().int(),
  projectId: z.number().int(),
  state: workspaceAccountStateSchema,
});
export type WorkspaceAccount = z.infer<typeof workspaceAccountSchema>;

export const workspaceEntrySchema = z.object({
  path: workspacePathSchema,
  kind: z.enum(["file", "directory"]),
  size: z.number().int().min(0),
  updatedAt: z.iso.datetime(),
  digest: z.string().nullable().default(null),
});
export type WorkspaceEntry = z.infer<typeof workspaceEntrySchema>;

export const workspaceEntryListResponseSchema = z.object({
  entries: z.array(workspaceEntrySchema),
});
export type WorkspaceEntryListResponse = z.infer<typeof workspaceEntryListResponseSchema>;

export const workspaceUsageSchema = z.object({
  bytes: z.number().int().min(0),
  files: z.number().int().min(0),
  quotaBytes: z.number().int().positive(),
  fileMaxBytes: z.number().int().positive(),
});
export type WorkspaceUsage = z.infer<typeof workspaceUsageSchema>;

export const workspaceSnapshotSchema = z.object({
  id: z.string().min(1),
  reason: z.string().trim().min(1).max(200),
  createdAt: z.iso.datetime(),
  files: z.number().int().min(0),
  bytes: z.number().int().min(0),
});
export type WorkspaceSnapshot = z.infer<typeof workspaceSnapshotSchema>;

export const workspaceSummaryResponseSchema = z.object({
  account: workspaceAccountSchema,
  usage: workspaceUsageSchema,
  entries: z.array(workspaceEntrySchema),
  snapshots: z.array(workspaceSnapshotSchema),
});
export type WorkspaceSummaryResponse = z.infer<typeof workspaceSummaryResponseSchema>;

export const workspaceFileSchema = z.object({
  path: workspacePathSchema,
  content: z.string(),
  size: z.number().int().min(0),
  updatedAt: z.iso.datetime(),
  digest: z.string(),
});
export type WorkspaceFile = z.infer<typeof workspaceFileSchema>;

export const workspaceFileResponseSchema = z.object({
  file: workspaceFileSchema,
});
export type WorkspaceFileResponse = z.infer<typeof workspaceFileResponseSchema>;

export const workspaceSnapshotListResponseSchema = z.object({
  snapshots: z.array(workspaceSnapshotSchema),
});
export type WorkspaceSnapshotListResponse = z.infer<typeof workspaceSnapshotListResponseSchema>;

export const workspaceSnapshotCreateInputSchema = z.object({
  reason: z.string().trim().min(1).max(200).optional(),
});
export type WorkspaceSnapshotCreateInput = z.infer<typeof workspaceSnapshotCreateInputSchema>;

export const workspaceSnapshotCreateResponseSchema = z.object({
  snapshot: workspaceSnapshotSchema,
});
export type WorkspaceSnapshotCreateResponse = z.infer<typeof workspaceSnapshotCreateResponseSchema>;

export const workspaceSnapshotDeleteResponseSchema = z.object({
  ok: z.literal(true),
});
export type WorkspaceSnapshotDeleteResponse = z.infer<typeof workspaceSnapshotDeleteResponseSchema>;

export const workspaceApprovalStatusSchema = z.enum([
  "pending",
  "approved",
  "denied",
  "expired",
  "used",
  "cancelled",
]);
export type WorkspaceApprovalStatus = z.infer<typeof workspaceApprovalStatusSchema>;

export const workspaceApprovalSchema = z.object({
  id: z.string().min(1),
  conversationId: z.string().min(1).nullable(),
  assistantMessageId: z.string().min(1).nullable(),
  kind: z.enum(["grant", "action"]),
  action: z.string().min(1),
  targets: z.array(workspacePathSchema),
  summary: z.string().min(1).max(300),
  status: workspaceApprovalStatusSchema,
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type WorkspaceApproval = z.infer<typeof workspaceApprovalSchema>;

export const workspaceApprovalResponseSchema = z.object({
  approval: workspaceApprovalSchema,
});
export type WorkspaceApprovalResponse = z.infer<typeof workspaceApprovalResponseSchema>;

export const activityKindSchema = z.enum([
  "tool_call",
  "approval",
  "denial",
  "workspace_change",
  "snapshot",
]);
export type ActivityKind = z.infer<typeof activityKindSchema>;

export const activitySchema = z.object({
  id: z.string().min(1),
  conversationId: z.string().min(1).nullable(),
  kind: activityKindSchema,
  action: z.string().min(1).max(120),
  status: z.string().min(1).max(40),
  summary: z.string().min(1).max(300),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Activity = z.infer<typeof activitySchema>;

export const activityListResponseSchema = z.object({
  activities: z.array(activitySchema),
});
export type ActivityListResponse = z.infer<typeof activityListResponseSchema>;

const exportedWorkspaceFileSchema = z.object({
  path: workspacePathSchema,
  contentBase64: z.string().max(14_000_000),
});

export const exportedWorkspaceSnapshotSchema = z.object({
  id: z.string().min(1),
  reason: z.string().trim().min(1).max(200),
  createdAt: z.iso.datetime(),
  files: z.array(exportedWorkspaceFileSchema).max(200),
});

export const accountWorkspaceExportSchema = z.object({
  files: z.array(exportedWorkspaceFileSchema).max(1000).default([]),
  snapshots: z.array(exportedWorkspaceSnapshotSchema).max(20).default([]),
});
export type AccountWorkspaceExport = z.infer<typeof accountWorkspaceExportSchema>;

export const ACCOUNT_EXPORT_FORMAT = "refrisson-account-export-v1";
export const ACCOUNT_IMPORT_MAX_CONVERSATIONS = 500;

export const accountExportMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(200_000),
  feedback: z.enum(["helpful", "not_helpful"]).nullable(),
  mode: conversationModeSchema.nullable().optional(),
  thinkingLevel: thinkingLevelSchema.nullable().optional(),
  controls: messageTurnControlsSchema.nullable().optional(),
  createdAt: z.iso.datetime(),
});
export type AccountExportMessage = z.infer<typeof accountExportMessageSchema>;

export const accountExportConversationSchema = z.object({
  title: z.string().trim().min(1).max(500),
  pinnedAt: z.iso.datetime().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  mode: conversationModeSchema.optional(),
  provider: providerNameSchema.nullable().optional(),
  model: modelNameSchema.nullable().optional(),
  thinkingLevel: thinkingLevelSchema.nullable().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  messages: z.array(accountExportMessageSchema),
});
export type AccountExportConversation = z.infer<typeof accountExportConversationSchema>;

export const accountExportSchema = z.object({
  format: z.literal(ACCOUNT_EXPORT_FORMAT),
  exportedAt: z.iso.datetime(),
  memories: z.array(memoryEntrySchema),
  notes: z.array(noteSchema),
  noteInbox: z.array(noteInboxItemSchema).optional().default([]),
  conversations: z.array(accountExportConversationSchema),
  workspace: accountWorkspaceExportSchema.optional().default({ files: [], snapshots: [] }),
  auditEvents: z.array(auditEventSchema),
});
export type AccountExport = z.infer<typeof accountExportSchema>;

export const accountImportInputSchema = z.object({
  format: z.literal(ACCOUNT_EXPORT_FORMAT),
  memories: z.array(memoryEntrySchema).max(MEMORY_IMPORT_MAX_ENTRIES).optional().default([]),
  notes: z.array(noteSchema).max(MEMORY_IMPORT_MAX_ENTRIES).optional().default([]),
  noteInbox: z.array(noteInboxItemSchema).max(MEMORY_IMPORT_MAX_ENTRIES).optional().default([]),
  conversations: z
    .array(accountExportConversationSchema)
    .max(ACCOUNT_IMPORT_MAX_CONVERSATIONS)
    .optional()
    .default([]),
  workspace: accountWorkspaceExportSchema.optional().default({ files: [], snapshots: [] }),
});
export type AccountImportInput = z.infer<typeof accountImportInputSchema>;

export const accountImportResponseSchema = z.object({
  memories: memoryImportResponseSchema,
  notes: memoryImportResponseSchema,
  noteInbox: memoryImportResponseSchema,
  conversationsImported: z.number().int().min(0),
  workspace: z.object({
    filesImported: z.number().int().min(0),
    snapshotsImported: z.number().int().min(0),
  }),
});
export type AccountImportResponse = z.infer<typeof accountImportResponseSchema>;

export const ACCOUNT_DELETE_CONFIRMATION = "DELETE";
export const accountDeleteInputSchema = z.object({
  confirm: z.literal(ACCOUNT_DELETE_CONFIRMATION),
});
export type AccountDeleteInput = z.infer<typeof accountDeleteInputSchema>;

export const accountDeleteResponseSchema = z.object({
  ok: z.literal(true),
});
export type AccountDeleteResponse = z.infer<typeof accountDeleteResponseSchema>;

export const NOTE_EXCERPT_MAX = 160;

export function noteExcerpt(body: string): string {
  const normalized = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[>\-*+]\s+/gm, "")
    .replace(/^\d+[.)]\s+/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length <= NOTE_EXCERPT_MAX) return normalized;
  return `${normalized.slice(0, NOTE_EXCERPT_MAX - 1).trimEnd()}…`;
}

export const webSearchResultSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .transform((value) => value.replace(/\s+/g, " ")),
  url: z.url().refine((value) => /^https?:\/\//i.test(value), "URL must use http or https"),
  snippet: z
    .string()
    .trim()
    .max(1000)
    .transform((value) => value.replace(/\s+/g, " "))
    .default(""),
});
export type WebSearchResult = z.infer<typeof webSearchResultSchema>;

export const citationSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().min(1),
  kind: sourceKindSchema,
  title: z.string().min(1),
  meta: z.string().optional(),
  snippet: z.string().optional(),
  quote: z.string().optional(),
  url: z
    .url()
    .refine((value) => /^https?:\/\//i.test(value), "URL must use http or https")
    .optional(),
});
export type Citation = z.infer<typeof citationSchema>;

export const proposalActionSchema = z.enum(["create", "update", "delete", "merge"]);
export type ProposalAction = z.infer<typeof proposalActionSchema>;

export const memoryProposalSchema = z.object({
  id: z.string().min(1),
  action: proposalActionSchema.default("create"),
  text: z.string().min(1),
  previousText: z.string().optional(),
  targetMemoryId: z.string().min(1).optional(),
  secondaryMemoryId: z.string().min(1).optional(),
  reason: z.string().optional(),
  sourceMessageId: z.string().optional(),
});
export type MemoryProposal = z.infer<typeof memoryProposalSchema>;

export const memoryProposalStatusSchema = z.enum(["pending", "accepted", "dismissed"]);
export type MemoryProposalStatus = z.infer<typeof memoryProposalStatusSchema>;

export const storedMemoryProposalSchema = memoryProposalSchema.extend({
  status: memoryProposalStatusSchema,
  createdAt: z.iso.datetime(),
});
export type StoredMemoryProposal = z.infer<typeof storedMemoryProposalSchema>;

export const memoryProposalListResponseSchema = z.object({
  proposals: z.array(storedMemoryProposalSchema),
});
export type MemoryProposalListResponse = z.infer<typeof memoryProposalListResponseSchema>;

export const memoryProposalAcceptInputSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .transform((value) => value.replace(/\s+/g, " "))
    .optional(),
});

export const memoryProposalDismissResponseSchema = z.object({
  proposal: storedMemoryProposalSchema,
});
export type MemoryProposalDismissResponse = z.infer<typeof memoryProposalDismissResponseSchema>;

export const memoryProposalAcceptResponseSchema = z.object({
  proposal: storedMemoryProposalSchema,
  memory: memoryEntrySchema,
});
export type MemoryProposalAcceptResponse = z.infer<typeof memoryProposalAcceptResponseSchema>;

export const NOTE_PROPOSAL_BODY_MAX_CHARS = 20_000;
const noteProposalReasonSchema = z
  .string()
  .trim()
  .max(200)
  .transform((value) => value.replace(/\s+/g, " "));
const noteProposalBodySchema = noteBodySchema
  .refine((value) => value.trim().length > 0, "Note proposal body is required")
  .refine(
    (value) => value.length <= NOTE_PROPOSAL_BODY_MAX_CHARS,
    "Note proposal body is too long",
  );

export const noteProposalSchema = z.object({
  id: z.string().min(1),
  action: proposalActionSchema.default("create"),
  targetNoteId: z.string().min(1).optional(),
  targetTitle: z.string().min(1).optional(),
  title: noteTitleSchema,
  body: noteProposalBodySchema,
  tags: noteTagsSchema,
  reason: noteProposalReasonSchema.optional(),
  sourceMessageId: z.string().optional(),
});
export type NoteProposal = z.infer<typeof noteProposalSchema>;

export const noteProposalStatusSchema = z.enum(["pending", "accepted", "dismissed"]);
export type NoteProposalStatus = z.infer<typeof noteProposalStatusSchema>;

export const storedNoteProposalSchema = noteProposalSchema.extend({
  status: noteProposalStatusSchema,
  createdAt: z.iso.datetime(),
});
export type StoredNoteProposal = z.infer<typeof storedNoteProposalSchema>;

export const noteProposalListResponseSchema = z.object({
  proposals: z.array(storedNoteProposalSchema),
});
export type NoteProposalListResponse = z.infer<typeof noteProposalListResponseSchema>;

export const noteProposalAcceptInputSchema = z.object({
  title: noteTitleSchema.optional(),
  body: noteProposalBodySchema.optional(),
  tags: noteTagsSchema.optional(),
});
export type NoteProposalAcceptInput = z.infer<typeof noteProposalAcceptInputSchema>;

export const noteProposalDismissResponseSchema = z.object({
  proposal: storedNoteProposalSchema,
});
export type NoteProposalDismissResponse = z.infer<typeof noteProposalDismissResponseSchema>;

export const noteProposalAcceptResponseSchema = z.object({
  proposal: storedNoteProposalSchema,
  note: noteSchema.nullable(),
});
export type NoteProposalAcceptResponse = z.infer<typeof noteProposalAcceptResponseSchema>;

export const chatStreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message.delta"), delta: z.string().min(1) }),
  z.object({
    type: z.literal("tool.start"),
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
    args: z.unknown(),
  }),
  z.object({
    type: z.literal("tool.result"),
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
    isError: z.boolean(),
    output: z.string(),
  }),
  z.object({ type: z.literal("citation"), citation: citationSchema }),
  z.object({ type: z.literal("memory.proposed"), proposal: memoryProposalSchema }),
  z.object({ type: z.literal("note.proposed"), proposal: noteProposalSchema }),
  z.object({ type: z.literal("workspace.approval"), approval: workspaceApprovalSchema }),
  z.object({
    type: z.literal("workspace.approval.resolved"),
    approvalId: z.string().min(1),
    status: workspaceApprovalStatusSchema,
  }),
  z.object({
    type: z.literal("conversation.renamed"),
    title: z.string().trim().min(1).max(200),
  }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), message: z.string().min(1) }),
]);
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;

export const demoChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  search: z.boolean().default(true),
});
export type DemoChatRequest = z.infer<typeof demoChatRequestSchema>;

export const chatRoleSchema = z.enum(["user", "assistant"]);
export type ChatRole = z.infer<typeof chatRoleSchema>;

export const conversationTitleSchema = z.string().trim().min(1).max(200);

export const conversationSchema = z.object({
  id: z.string().min(1),
  title: z.string().nullable(),
  incognito: z.boolean(),
  mode: conversationModeSchema.default("act"),
  pinnedAt: z.iso.datetime().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  provider: providerNameSchema.nullable(),
  model: modelNameSchema.nullable(),
  thinkingLevel: thinkingLevelSchema.nullable().default(null),
  contextTokens: z.number().int().min(0).nullable().default(null),
  contextWindow: z.number().int().positive().nullable().default(null),
  compacted: z.boolean().default(false),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Conversation = z.infer<typeof conversationSchema>;

export const conversationListResponseSchema = z.object({
  conversations: z.array(conversationSchema),
  nextCursor: z.string().nullable(),
});
export type ConversationListResponse = z.infer<typeof conversationListResponseSchema>;

function hasValidModelPair(value: { provider?: string | null; model?: string | null }): boolean {
  const hasProvider = value.provider !== undefined;
  const hasModel = value.model !== undefined;
  if (hasProvider !== hasModel) return false;
  return !hasProvider || (value.provider === null) === (value.model === null);
}

export const conversationCreateInputSchema = z
  .object({
    title: conversationTitleSchema.nullable().optional(),
    incognito: z.boolean().default(false),
    mode: conversationModeSchema.optional(),
    provider: providerNameSchema.nullable().optional(),
    model: modelNameSchema.nullable().optional(),
    thinkingLevel: thinkingLevelSchema.nullable().optional(),
  })
  .refine(hasValidModelPair, { message: "Provider and model must be provided together" });
export type ConversationCreateInput = z.infer<typeof conversationCreateInputSchema>;

export const conversationUpdateInputSchema = z
  .object({
    title: conversationTitleSchema.nullable().optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    mode: conversationModeSchema.optional(),
    provider: providerNameSchema.nullable().optional(),
    model: modelNameSchema.nullable().optional(),
    thinkingLevel: thinkingLevelSchema.nullable().optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.pinned !== undefined ||
      value.archived !== undefined ||
      value.mode !== undefined ||
      value.provider !== undefined ||
      value.model !== undefined ||
      value.thinkingLevel !== undefined,
    { message: "At least one field is required" },
  )
  .refine(hasValidModelPair, { message: "Provider and model must be provided together" });
export type ConversationUpdateInput = z.infer<typeof conversationUpdateInputSchema>;

export const conversationCompactResponseSchema = z.object({
  conversation: conversationSchema,
  compacted: z.boolean(),
  message: z.string().min(1),
});
export type ConversationCompactResponse = z.infer<typeof conversationCompactResponseSchema>;

export const conversationListQuerySchema = z.object({
  cursor: z.string().trim().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  q: z.string().trim().min(1).max(100).optional(),
  archived: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>;

export const messageStatusSchema = z.enum(["streaming", "complete", "stopped", "error"]);
export type MessageStatus = z.infer<typeof messageStatusSchema>;

export const messageFeedbackSchema = z.enum(["helpful", "not_helpful"]);
export type MessageFeedback = z.infer<typeof messageFeedbackSchema>;

export const messageFeedbackInputSchema = z.object({
  feedback: messageFeedbackSchema.nullable(),
});
export type MessageFeedbackInput = z.infer<typeof messageFeedbackInputSchema>;

export const messageFeedbackResponseSchema = z.object({
  messageId: z.string().min(1),
  feedback: messageFeedbackSchema.nullable(),
});
export type MessageFeedbackResponse = z.infer<typeof messageFeedbackResponseSchema>;

export const conversationMessageSchema = z.object({
  id: z.string().min(1),
  conversationId: z.string().min(1),
  role: chatRoleSchema,
  content: z.string(),
  status: messageStatusSchema,
  model: z.string().nullable(),
  mode: conversationModeSchema.nullable().optional(),
  thinkingLevel: thinkingLevelSchema.nullable().default(null),
  controls: messageTurnControlsSchema.nullable().optional(),
  sequence: z.number().int().min(0),
  citations: z.array(citationSchema).default([]),
  feedback: messageFeedbackSchema.nullable().default(null),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ConversationMessage = z.infer<typeof conversationMessageSchema>;

export const conversationMessageListResponseSchema = z.object({
  messages: z.array(conversationMessageSchema),
  nextCursor: z.string().nullable(),
});
export type ConversationMessageListResponse = z.infer<typeof conversationMessageListResponseSchema>;

export const conversationMessageListQuerySchema = z.object({
  cursor: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ConversationMessageListQuery = z.infer<typeof conversationMessageListQuerySchema>;

const messageContentSchema = z.string().trim().min(1).max(20000);

export const messageSendInputSchema = z.object({
  content: messageContentSchema,
  search: z.boolean().default(false),
  fetch: z.boolean().default(true),
  memory: z.boolean().default(true),
});
export type MessageSendInput = z.infer<typeof messageSendInputSchema>;

export const messageEditInputSchema = z.object({
  content: messageContentSchema,
});
export type MessageEditInput = z.infer<typeof messageEditInputSchema>;

export const messageRetryInputSchema = z.object({});
export type MessageRetryInput = z.infer<typeof messageRetryInputSchema>;

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(
    /^[A-Za-z0-9._:-]+$/,
    "Idempotency-Key must use letters, digits, dot, colon, underscore, or hyphen",
  );
export type IdempotencyKey = z.infer<typeof idempotencyKeySchema>;

export const stopConversationResponseSchema = z.object({
  ok: z.literal(true),
  stopped: z.boolean(),
});
export type StopConversationResponse = z.infer<typeof stopConversationResponseSchema>;

export const deleteConversationResponseSchema = z.object({
  ok: z.literal(true),
});
export type DeleteConversationResponse = z.infer<typeof deleteConversationResponseSchema>;

export const chatMessageSchema = z.object({
  id: z.string().min(1),
  role: chatRoleSchema,
  text: z.string(),
  citations: z.array(citationSchema).default([]),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const demoConversationSchema = z.object({
  title: z.string().min(1),
  messages: z.array(chatMessageSchema),
  proposal: memoryProposalSchema.nullable(),
});
export type DemoConversation = z.infer<typeof demoConversationSchema>;

export const memorySource: Citation = {
  id: "demo-memory-fence-paint",
  index: 2,
  kind: "memory",
  title: "Fence paint — sage green",
  meta: "Reviewed 12 Nov · Demo data",
  snippet: "Garden fence paint colour.",
};

export const webSource: Citation = {
  id: "demo-web-weekend-forecast",
  index: 1,
  kind: "web",
  title: "Example Weather — Saturday forecast",
  meta: "example.com · Demo source",
  snippet: "Dry morning, light rain from early afternoon.",
  quote: "Light rain is likely from early afternoon. The morning stays dry.",
  url: "https://example.com/weather/saturday",
};

const defaultProposal: MemoryProposal = {
  id: "demo-proposal-fence-saturday",
  action: "create",
  text: "Plan to paint the garden fence on Saturday morning.",
  reason: "From today's plan",
  sourceMessageId: "demo-message-assistant",
};

export const demoConversation: DemoConversation = {
  title: "Kitchen & garden",
  messages: [
    {
      id: "demo-message-user",
      role: "user",
      text: "Will it rain on Saturday? I want to paint the garden fence.",
      citations: [],
    },
    {
      id: "demo-message-assistant",
      role: "assistant",
      text: "Saturday looks dry until early afternoon, then light rain arrives around 2 pm [1]. You saved sage green paint for the garden fence [2].",
      citations: [webSource, memorySource],
    },
  ],
  proposal: defaultProposal,
};

function chunkText(text: string): string[] {
  const words = text.match(/\S+\s*/g) ?? [];
  const chunks: string[] = [];
  for (let index = 0; index < words.length; index += 3) {
    chunks.push(words.slice(index, index + 3).join(""));
  }
  return chunks;
}

export function buildDemoChatEvents(request: DemoChatRequest): ChatStreamEvent[] {
  const quoted =
    request.message.length > 80 ? `${request.message.slice(0, 77)}...` : request.message;
  const events: ChatStreamEvent[] = [];
  const citations = request.search ? [webSource, memorySource] : [memorySource];
  const reply = request.search
    ? `Demo reply for "${quoted}". Saturday looks dry until early afternoon, then light rain arrives around 2 pm [1]. You saved sage green paint for the garden fence [2].`
    : `Demo reply for "${quoted}". You saved sage green paint for the garden fence [1].`;

  for (const citation of citations) {
    events.push({ type: "citation", citation });
  }
  for (const delta of chunkText(reply)) {
    events.push({ type: "message.delta", delta });
  }
  events.push({ type: "memory.proposed", proposal: defaultProposal });
  events.push({ type: "done" });
  return events;
}
