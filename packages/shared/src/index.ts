import { z } from "zod";
import {
  claimTimeComparable,
  effectiveMemoryClaim,
  type MemoryClaim,
  memoryClaimSchema,
  type PreparedMemoryClaim,
  parseMemoryClaimStrippingWeekday,
  windowsOverlap,
} from "./memory-claims.js";

export {
  effectiveMemoryClaim,
  findPlanTransitionTargets,
  type MemoryClaim,
  type MemoryClaimInput,
  type MemoryHabitClaim,
  type MemoryPlanClaim,
  type MemoryPreferenceClaim,
  memoryClaimSchema,
  memoryClaimsEqualExceptAsserted,
  type PreparedMemoryClaim,
  parseMemoryClaim,
  prepareMemoryClaim,
} from "./memory-claims.js";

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
  defaultProvider: providerNameSchema,
  defaultModel: modelNameSchema,
  thinkingLevel: thinkingLevelSchema.nullable().default(null),
  autoApproveProposals: z.boolean(),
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
    defaultProvider: providerNameSchema.optional(),
    defaultModel: modelNameSchema.optional(),
    thinkingLevel: thinkingLevelSchema.nullable().optional(),
    autoApproveProposals: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.timezone !== undefined ||
      value.notifications !== undefined ||
      value.defaultProvider !== undefined ||
      value.defaultModel !== undefined ||
      value.thinkingLevel !== undefined ||
      value.autoApproveProposals !== undefined,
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
  claim: memoryClaimSchema.optional(),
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

export const memoryUpdateInputSchema = z
  .object({
    text: memoryTextSchema.optional(),
    reviewBy: z.iso.datetime().nullable().optional(),
  })
  .refine((value) => value.text !== undefined || value.reviewBy !== undefined, {
    message: "Provide text or reviewBy",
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

export const memoryForgetDeletedResponseSchema = memoryForgetResponseSchema.extend({
  forgottenIds: z.array(memoryRefSchema),
});
export type MemoryForgetDeletedResponse = z.infer<typeof memoryForgetDeletedResponseSchema>;

export const memoryProposalResponseSchema = z.object({
  text: z.string().max(500),
});
export type MemoryProposalResponse = z.infer<typeof memoryProposalResponseSchema>;

export const memoryReviewKindSchema = z.enum(["stale", "duplicate", "conflict"]);
export type MemoryReviewKind = z.infer<typeof memoryReviewKindSchema>;

const memoryReviewBaseFields = {
  id: z.string().trim().min(1).max(300),
  memories: z.array(memoryEntrySchema).min(1).max(2),
  summary: z.string().trim().min(1).max(300),
};

export const memoryReviewSchema = z.discriminatedUnion("kind", [
  z.object({
    ...memoryReviewBaseFields,
    kind: z.literal("conflict"),
    reason: z.string().trim().min(1).max(300),
  }),
  z.object({
    ...memoryReviewBaseFields,
    kind: z.literal("duplicate"),
    reason: z.string().trim().min(1).max(300).optional(),
  }),
  z.object({
    ...memoryReviewBaseFields,
    kind: z.literal("stale"),
    reason: z.string().trim().min(1).max(300).optional(),
  }),
]);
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
  claim: memoryClaimSchema.optional(),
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
  const matches = normalized.match(/-?\d+(?:\.\d+)?|[\p{L}]+/gu) ?? [];
  let start = 0;
  while (start < matches.length && MEMORY_REVIEW_LEADING_ARTICLES[matches[start] ?? ""]) {
    start += 1;
  }
  return matches.slice(start);
}

function isNumericToken(token: string): boolean {
  return /^-?\d+(?:\.\d+)?$/.test(token);
}

function singularizeToken(token: string): string {
  return token.length > 3 && token.endsWith("s") && !token.endsWith("ss")
    ? token.slice(0, -1)
    : token;
}

const MEMORY_REVIEW_POSSESSIVES: Record<string, true> = {
  his: true,
  her: true,
  their: true,
  its: true,
  my: true,
  our: true,
};
const MEMORY_REVIEW_INFERENCE_MODIFIERS: Record<string, true> = {
  main: true,
  primary: true,
  local: true,
  llm: true,
  engine: true,
  inference: true,
};
const MEMORY_REVIEW_LOCAL_SCOPE: Record<string, true> = {
  local: true,
  locally: true,
};
const MEMORY_REVIEW_REMOTE_SCOPE: Record<string, true> = {
  remote: true,
  remotely: true,
  cloud: true,
  online: true,
  hosted: true,
};
const MEMORY_REVIEW_CLAUSE_CONNECTORS: Record<string, true> = {
  and: true,
  but: true,
  or: true,
  also: true,
  plus: true,
  because: true,
  however: true,
  although: true,
  while: true,
};

interface MemoryStructuredField {
  key: string;
  value: string[];
}

interface PreparedMemoryStatement {
  tokens: string[];
  structuredFields: MemoryStructuredField[];
}

export interface MemoryConflictScore {
  score: number;
  flagged: boolean;
  reason: string;
}

const MEMORY_CONFLICT_REASON_MAX_CHARS = 300;

function truncateInterpolated(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  if (maxChars <= 1) return value.slice(0, Math.max(maxChars, 0));
  return `${value.slice(0, maxChars - 1)}…`;
}

function boundedPairReason(prefix: string, left: string, right: string, suffix = "."): string {
  let leftPart = left;
  let rightPart = right;
  const render = () => `${prefix}${leftPart} vs ${rightPart}${suffix}`;
  while (
    render().length > MEMORY_CONFLICT_REASON_MAX_CHARS &&
    (leftPart.length > 1 || rightPart.length > 1)
  ) {
    if (leftPart.length >= rightPart.length && leftPart.length > 1) {
      leftPart = truncateInterpolated(leftPart, leftPart.length - 1);
    } else if (rightPart.length > 1) {
      rightPart = truncateInterpolated(rightPart, rightPart.length - 1);
    } else {
      break;
    }
  }
  return render();
}

function boundedQuotedPairReason(prefix: string, left: string, right: string): string {
  let leftPart = left;
  let rightPart = right;
  const render = () => `${prefix}"${leftPart}" vs "${rightPart}".`;
  while (
    render().length > MEMORY_CONFLICT_REASON_MAX_CHARS &&
    (leftPart.length > 1 || rightPart.length > 1)
  ) {
    if (leftPart.length >= rightPart.length && leftPart.length > 1) {
      leftPart = truncateInterpolated(leftPart, leftPart.length - 1);
    } else if (rightPart.length > 1) {
      rightPart = truncateInterpolated(rightPart, rightPart.length - 1);
    } else {
      break;
    }
  }
  return render();
}

function boundedReason(prefix: string, interpolated: string, suffix = "."): string {
  const fixed = prefix.length + suffix.length;
  const available = Math.max(MEMORY_CONFLICT_REASON_MAX_CHARS - fixed, 1);
  return `${prefix}${truncateInterpolated(interpolated, available)}${suffix}`;
}

function parseStructuredFields(rawText: string): MemoryStructuredField[] {
  const fields: MemoryStructuredField[] = [];
  const normalized = rawText.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  if (normalized.length === 0) return fields;
  const stripped = normalized.replace(/[.!?]+$/, "");
  if (/[.!?;]/.test(stripped)) return fields;
  const tokens = memoryReviewTokens(rawText);
  if (tokens.some((token) => MEMORY_REVIEW_NEGATIONS[token])) return fields;
  const pushField = (keyText: string, valueText: string) => {
    if (/[.,;:!?/]/.test(valueText)) return;
    const keyTokens = memoryReviewTokens(keyText).map(singularizeToken);
    if (keyTokens.length === 0) return;
    const valueTokens = memoryReviewTokens(valueText);
    if (valueTokens.length === 0 || valueTokens.length > 4) return;
    if (valueTokens.some(isNumericToken)) return;
    if (valueTokens.some((token) => MEMORY_REVIEW_CLAUSE_CONNECTORS[token])) return;
    fields.push({
      key: keyTokens.join(" "),
      value: valueTokens.map(singularizeToken),
    });
  };
  const possessive = /^(.+?)[’']s\s+(.+?)\s+(?:is|are)\s+(.+)$/.exec(stripped);
  if (possessive) {
    const owner = (possessive[1] ?? "").trim();
    const field = (possessive[2] ?? "").trim();
    const value = (possessive[3] ?? "").trim();
    if (owner.length > 0 && field.length > 0 && value.length > 0) {
      pushField(`${owner} ${field}`, value);
    }
    if (fields.length > 0) return fields;
  }
  const colonIndex = stripped.indexOf(":");
  if (colonIndex > 0) {
    const key = stripped.slice(0, colonIndex).trim();
    const value = stripped.slice(colonIndex + 1).trim();
    if (key.length > 0 && value.length > 0 && !/[/]/.test(key) && !/[/:’']/.test(value)) {
      pushField(key, value);
    }
  }
  return fields;
}

function prepareMemoryStatement(text: string): PreparedMemoryStatement {
  return {
    tokens: memoryReviewTokens(text),
    structuredFields: parseStructuredFields(text),
  };
}

function removeNotOnly(tokens: readonly string[]): string[] {
  const result: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index] === "not" && tokens[index + 1] === "only") {
      index += 1;
      continue;
    }
    result.push(tokens[index] as string);
  }
  return result;
}

function stripNegationTokens(tokens: readonly string[]): string[] {
  return tokens
    .filter((token) => !MEMORY_REVIEW_NEGATIONS[token] && !MEMORY_REVIEW_AUXILIARIES[token])
    .map(singularizeToken);
}

function coreNegationConflictReason(
  left: readonly string[],
  right: readonly string[],
): string | null {
  const leftClean = removeNotOnly(left);
  const rightClean = removeNotOnly(right);
  const leftNegated = leftClean.some((token) => MEMORY_REVIEW_NEGATIONS[token]);
  const rightNegated = rightClean.some((token) => MEMORY_REVIEW_NEGATIONS[token]);
  if (leftNegated === rightNegated) return null;
  const leftBase = stripNegationTokens(leftClean);
  const rightBase = stripNegationTokens(rightClean);
  if (leftBase.length < 2) return null;
  if (leftBase.join(" ") !== rightBase.join(" ")) return null;
  return "Negation differs for the same statement.";
}

interface ParsedUseStatement {
  subjectKey: string;
  polarity: "affirmative" | "negative";
  objectKey: string;
  objectText: string;
  qualifierTokens: string[];
  hasQualifier: boolean;
}

function parseUseStatement(tokens: readonly string[]): ParsedUseStatement | null {
  const clean = removeNotOnly(tokens);
  const build = (
    start: number,
    verbLength: number,
    polarity: "affirmative" | "negative",
  ): ParsedUseStatement | null => {
    const subject = clean.slice(0, start);
    if (subject.length === 0) return null;
    const rest = clean.slice(start + verbLength);
    let marker = -1;
    for (let index = 0; index < rest.length; index += 1) {
      if (rest[index] === "as" || rest[index] === "for") {
        marker = index;
        break;
      }
    }
    const object = marker === -1 ? rest : rest.slice(0, marker);
    if (object.length === 0) return null;
    const qualifier = marker === -1 ? [] : rest.slice(marker + 1);
    return {
      subjectKey: subject.map(singularizeToken).join(" "),
      polarity,
      objectKey: object.map(singularizeToken).join(" "),
      objectText: object.join(" "),
      qualifierTokens: qualifier,
      hasQualifier: marker !== -1,
    };
  };
  for (let index = 0; index < clean.length; index += 1) {
    const token = clean[index];
    const previous = index > 0 ? clean[index - 1] : undefined;
    if (
      (token === "do" || token === "does") &&
      clean[index + 1] === "not" &&
      clean[index + 2] === "use"
    ) {
      return build(index, 3, "negative");
    }
    if (token === "never" && clean[index + 1] === "use") {
      return build(index, 2, "negative");
    }
    if (
      (token === "use" || token === "uses") &&
      previous !== "not" &&
      previous !== "never" &&
      previous !== "do" &&
      previous !== "does"
    ) {
      return build(index, 1, "affirmative");
    }
  }
  return null;
}

function qualifierCoreTokens(tokens: readonly string[]): string[] {
  return tokens
    .filter((token) => !MEMORY_REVIEW_LEADING_ARTICLES[token] && !MEMORY_REVIEW_POSSESSIVES[token])
    .map(singularizeToken);
}

function scopeKind(tokens: readonly string[]): "local" | "remote" | null {
  const hasLocal = tokens.some((token) => MEMORY_REVIEW_LOCAL_SCOPE[token]);
  const hasRemote = tokens.some((token) => MEMORY_REVIEW_REMOTE_SCOPE[token]);
  if (hasLocal && !hasRemote) return "local";
  if (hasRemote && !hasLocal) return "remote";
  return null;
}

function inferenceCompatible(left: readonly string[], right: readonly string[]): boolean {
  if (!left.includes("inference") || !right.includes("inference")) return false;
  const remainder = (tokens: readonly string[]) =>
    tokens
      .filter(
        (token) =>
          !MEMORY_REVIEW_LEADING_ARTICLES[token] &&
          !MEMORY_REVIEW_POSSESSIVES[token] &&
          !MEMORY_REVIEW_INFERENCE_MODIFIERS[token],
      )
      .map(singularizeToken);
  return remainder(left).length === 0 && remainder(right).length === 0;
}

function useNegationConflictReason(
  left: readonly string[],
  right: readonly string[],
): string | null {
  const leftUse = parseUseStatement(left);
  const rightUse = parseUseStatement(right);
  if (!leftUse || !rightUse || leftUse.polarity === rightUse.polarity) return null;
  if (leftUse.subjectKey !== rightUse.subjectKey) return null;
  if (leftUse.objectKey !== rightUse.objectKey) return null;
  if (!leftUse.hasQualifier && !rightUse.hasQualifier) return null;
  const leftScope = scopeKind(leftUse.qualifierTokens);
  const rightScope = scopeKind(rightUse.qualifierTokens);
  if (leftScope && rightScope && leftScope !== rightScope) return null;
  const leftCore = qualifierCoreTokens(leftUse.qualifierTokens);
  const rightCore = qualifierCoreTokens(rightUse.qualifierTokens);
  const affirmative = leftUse.polarity === "affirmative" ? leftUse : rightUse;
  const denial = leftUse.polarity === "negative" ? leftUse : rightUse;
  const affirmativeCore = affirmative === leftUse ? leftCore : rightCore;
  const denialCore = denial === leftUse ? leftCore : rightCore;
  const affirmativeNonEmpty = affirmativeCore.length > 0;
  const denialNonEmpty = denialCore.length > 0;
  let matched = false;
  if (affirmativeNonEmpty && denialNonEmpty) {
    if (affirmativeCore.join(" ") === denialCore.join(" ")) {
      matched = true;
    } else if (
      inferenceCompatible(
        affirmative === leftUse ? leftUse.qualifierTokens : rightUse.qualifierTokens,
        denial === leftUse ? leftUse.qualifierTokens : rightUse.qualifierTokens,
      )
    ) {
      matched = true;
    }
  } else if (affirmativeNonEmpty && !denialNonEmpty) {
    matched = true;
  } else if (!affirmativeNonEmpty && denialNonEmpty) {
    matched = false;
  } else {
    matched = true;
  }
  if (!matched) return null;
  const object = affirmative.objectText;
  return boundedReason("Negation differs for the same use of ", object);
}

function negationConflictReason(left: readonly string[], right: readonly string[]): string | null {
  return useNegationConflictReason(left, right) ?? coreNegationConflictReason(left, right);
}

function numericConflictReason(left: readonly string[], right: readonly string[]): string | null {
  if (left.length !== right.length) return null;
  let numericCount = 0;
  let differs = false;
  const leftNumbers: string[] = [];
  const rightNumbers: string[] = [];
  for (let index = 0; index < left.length; index += 1) {
    const leftToken = left[index] as string;
    const rightToken = right[index] as string;
    const leftNumeric = isNumericToken(leftToken);
    const rightNumeric = isNumericToken(rightToken);
    if (leftNumeric !== rightNumeric) return null;
    if (leftNumeric) {
      numericCount += 1;
      leftNumbers.push(leftToken);
      rightNumbers.push(rightToken);
      if (Number(leftToken) !== Number(rightToken)) differs = true;
    } else if (leftToken !== rightToken) {
      return null;
    }
  }
  if (numericCount === 0 || !differs) return null;
  return boundedPairReason(
    "Different numeric value for the same field: ",
    leftNumbers.join(", "),
    rightNumbers.join(", "),
  );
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
      return boundedPairReason("Mutually exclusive values: ", leftValue, rightValue);
    }
  }
  return null;
}

function structuredFieldConflictReason(
  left: readonly MemoryStructuredField[],
  right: readonly MemoryStructuredField[],
): string | null {
  for (const leftField of left) {
    for (const rightField of right) {
      if (leftField.key !== rightField.key) continue;
      if (leftField.value.join(" ") === rightField.value.join(" ")) continue;
      return boundedQuotedPairReason(
        "Different value for the same field: ",
        leftField.value.join(" "),
        rightField.value.join(" "),
      );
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
  return boundedQuotedPairReason(
    "Different value for the same field: ",
    leftSpan.join(" "),
    rightSpan.join(" "),
  );
}

function similarityScore(left: readonly string[], right: readonly string[]): number {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  if (leftSet.size === 0 || rightSet.size === 0) return 0;
  const union = new Set([...leftSet, ...rightSet]);
  let intersection = 0;
  for (const token of leftSet) {
    if (rightSet.has(token)) intersection += 1;
  }
  const score = (intersection / union.size) * 0.5;
  return Math.min(0.49, Math.round(score * 100) / 100);
}

function scorePreparedConflict(
  left: PreparedMemoryStatement,
  right: PreparedMemoryStatement,
): MemoryConflictScore {
  const leftTokens = left.tokens;
  const rightTokens = right.tokens;
  if (leftTokens.length === 0 || rightTokens.length === 0) {
    return { score: 0, flagged: false, reason: "No comparable statement text." };
  }
  if (leftTokens.join(" ") === rightTokens.join(" ")) {
    return { score: 0, flagged: false, reason: "Normalized statements are identical." };
  }
  const negation = negationConflictReason(leftTokens, rightTokens);
  if (negation) return { score: 1, flagged: true, reason: negation };
  const numeric = numericConflictReason(leftTokens, rightTokens);
  if (numeric) return { score: 0.95, flagged: true, reason: numeric };
  const exclusive = exclusiveConflictReason(leftTokens, rightTokens);
  if (exclusive) return { score: 0.9, flagged: true, reason: exclusive };
  const sameField =
    structuredFieldConflictReason(left.structuredFields, right.structuredFields) ??
    sameFieldConflictReason(leftTokens, rightTokens);
  if (sameField) return { score: 0.85, flagged: true, reason: sameField };
  return {
    score: similarityScore(leftTokens, rightTokens),
    flagged: false,
    reason: "No contradiction signal for the same field or action.",
  };
}

export function memoryStatementKey(text: string): string {
  return memoryReviewTokens(text).join(" ");
}

export function scoreMemoryConflict(leftText: string, rightText: string): MemoryConflictScore {
  return scorePreparedConflict(prepareMemoryStatement(leftText), prepareMemoryStatement(rightText));
}

export function detectMemoryConflict(leftText: string, rightText: string): string | null {
  const result = scoreMemoryConflict(leftText, rightText);
  return result.flagged ? result.reason : null;
}

interface PreparedEntryComparison {
  prepared: PreparedMemoryStatement;
  effective: PreparedMemoryClaim;
  text: string;
  createdAt: string;
}

function windowsDiffer(left: PreparedMemoryClaim, right: PreparedMemoryClaim): boolean {
  const lw = left.claim?.window;
  const rw = right.claim?.window;
  return Boolean(lw && rw && JSON.stringify(lw) !== JSON.stringify(rw));
}

function mixedTypedConflictScore(
  typed: MemoryClaim,
  other: PreparedEntryComparison,
  similarity: MemoryConflictScore,
): MemoryConflictScore {
  if (other.effective.invalidTemporal) return similarity;
  const otherClaim = parseMemoryClaimStrippingWeekday(other.text, other.createdAt);
  if (!otherClaim) return similarity;
  if (
    typed.subject !== otherClaim.subject ||
    typed.predicate !== otherClaim.predicate ||
    typed.value !== otherClaim.value ||
    typed.context !== otherClaim.context ||
    !claimTimeComparable(typed, otherClaim)
  ) {
    return similarity;
  }
  const planned = (c: MemoryClaim) => c.kind === "plan" && c.state === "planned";
  const terminalPlan = (c: MemoryClaim) =>
    c.kind === "plan" && (c.state === "done" || c.state === "cancelled");
  const negativeHabit = (c: MemoryClaim) =>
    c.kind === "habit" && (c.frequency === "never" || c.frequency === "stopped");
  if (
    (planned(typed) && terminalPlan(otherClaim)) ||
    (terminalPlan(typed) && planned(otherClaim))
  ) {
    return { score: 0.9, flagged: true, reason: "Different plan states for the same activity." };
  }
  if (
    (negativeHabit(typed) && planned(otherClaim)) ||
    (planned(typed) && negativeHabit(otherClaim))
  ) {
    return { score: 1, flagged: true, reason: "Opposite frequencies for the same activity." };
  }
  return similarity;
}

function scorePreparedEntryConflict(
  left: PreparedEntryComparison,
  right: PreparedEntryComparison,
): MemoryConflictScore {
  const similarity: MemoryConflictScore = {
    score: similarityScore(left.prepared.tokens, right.prepared.tokens),
    flagged: false,
    reason: "No contradiction signal for the same field or action.",
  };
  const identical = left.prepared.tokens.join(" ") === right.prepared.tokens.join(" ");
  if (identical) {
    if (windowsDiffer(left.effective, right.effective)) return similarity;
    return { score: 0, flagged: false, reason: "Normalized statements are identical." };
  }
  const lc = left.effective.claim;
  const rc = right.effective.claim;
  if (lc && rc) {
    if (lc.kind !== rc.kind || lc.subject !== rc.subject || lc.context !== rc.context) {
      return similarity;
    }
    if (lc.kind === "preference" && rc.kind === "preference") {
      if (lc.value === rc.value) {
        if (lc.polarity !== rc.polarity && claimTimeComparable(lc, rc)) {
          return { score: 1, flagged: true, reason: "Opposite preferences for the same value." };
        }
        return similarity;
      }
      if (
        lc.slot &&
        lc.slot === rc.slot &&
        lc.polarity === "for" &&
        rc.polarity === "for" &&
        claimTimeComparable(lc, rc)
      ) {
        return {
          score: 0.85,
          flagged: true,
          reason: "Different preferred values in the same time window.",
        };
      }
      return similarity;
    }
    if (lc.kind === "habit" && rc.kind === "habit") {
      if (lc.predicate === rc.predicate && lc.value === rc.value) {
        const negative = (f: string) => f === "never" || f === "stopped";
        const positive = (f: string) => f === "usual" || f === "always" || f === "sometimes";
        if (
          ((negative(lc.frequency) && positive(rc.frequency)) ||
            (negative(rc.frequency) && positive(lc.frequency))) &&
          claimTimeComparable(lc, rc)
        ) {
          return { score: 1, flagged: true, reason: "Opposite frequencies for the same activity." };
        }
      }
      return similarity;
    }
    if (lc.kind === "plan" && rc.kind === "plan") {
      if (
        lc.predicate === rc.predicate &&
        lc.value === rc.value &&
        lc.state !== rc.state &&
        lc.state !== "superseded" &&
        rc.state !== "superseded" &&
        lc.window &&
        rc.window &&
        windowsOverlap(lc.window, rc.window)
      ) {
        return {
          score: 0.9,
          flagged: true,
          reason: "Different plan states in the same time window.",
        };
      }
      return similarity;
    }
    return similarity;
  }
  if (lc || rc) {
    return mixedTypedConflictScore(lc ?? (rc as MemoryClaim), lc ? right : left, similarity);
  }
  if (left.effective.invalidTemporal || right.effective.invalidTemporal) return similarity;
  return scorePreparedConflict(left.prepared, right.prepared);
}

export function scoreMemoryEntryConflict(
  left: { text: string; createdAt: string; claim?: MemoryClaim },
  right: { text: string; createdAt: string; claim?: MemoryClaim },
): MemoryConflictScore {
  return scorePreparedEntryConflict(
    {
      prepared: prepareMemoryStatement(left.text),
      effective: effectiveMemoryClaim(left),
      text: left.text,
      createdAt: left.createdAt,
    },
    {
      prepared: prepareMemoryStatement(right.text),
      effective: effectiveMemoryClaim(right),
      text: right.text,
      createdAt: right.createdAt,
    },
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
  const entryCache = new Map<string, PreparedEntryComparison>(
    active.map((entry) => [
      entry.id,
      {
        prepared: prepareMemoryStatement(entry.text),
        effective: effectiveMemoryClaim(entry),
        text: entry.text,
        createdAt: entry.createdAt,
      },
    ]),
  );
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
    const leftComparison = entryCache.get(left.id) ?? {
      prepared: prepareMemoryStatement(left.text),
      effective: effectiveMemoryClaim(left),
      text: left.text,
      createdAt: left.createdAt,
    };
    const leftTokens = leftComparison.prepared.tokens;
    if (leftTokens.length === 0) continue;
    for (let rightIndex = leftIndex + 1; rightIndex < active.length; rightIndex += 1) {
      const right = active[rightIndex];
      if (!right) continue;
      const rightComparison = entryCache.get(right.id) ?? {
        prepared: prepareMemoryStatement(right.text),
        effective: effectiveMemoryClaim(right),
        text: right.text,
        createdAt: right.createdAt,
      };
      const rightTokens = rightComparison.prepared.tokens;
      if (rightTokens.length === 0) continue;
      const pairId = memoryConflictPairId(left.id, right.id);
      if (
        leftTokens.join(" ") === rightTokens.join(" ") &&
        !windowsDiffer(leftComparison.effective, rightComparison.effective)
      ) {
        reviews.push({
          id: `duplicate:${pairId}`,
          kind: "duplicate",
          memories: [left, right],
          summary: "This statement is saved more than once. Edit or delete one of the memories.",
          reason: "Normalized statements are identical.",
        });
      } else {
        const result = scorePreparedEntryConflict(leftComparison, rightComparison);
        if (!result.flagged) continue;
        const fingerprint = memoryConflictFingerprint(left.text, right.text);
        if (dismissedConflicts.get(pairId) === fingerprint) continue;
        reviews.push({
          id: `conflict:${pairId}`,
          kind: "conflict",
          memories: [left, right],
          summary: "These memories contradict each other. Edit, dismiss, or delete one to resolve.",
          reason: result.reason,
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
  group: z.enum(["automatic-proposals"]).optional(),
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
export type NoteEpistemicFilter = NoteEpistemic | "none";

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

export const noteLinkTargetSchema = z.object({
  id: noteIdSchema,
  title: noteTitleSchema,
});
export type NoteLinkTarget = z.infer<typeof noteLinkTargetSchema>;

export const noteLinkOccurrenceSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(0),
    title: z.string().min(1).max(200),
    target: noteLinkTargetSchema.nullable(),
    issue: z.enum(["missing", "ambiguous"]).nullable(),
  })
  .refine((value) => (value.target !== null) === (value.issue === null), {
    message: "A link occurrence has either a target or an issue",
  });
export type NoteLinkOccurrence = z.infer<typeof noteLinkOccurrenceSchema>;

export const noteBacklinksResponseSchema = z.object({
  backlinks: z.array(noteLinkTargetSchema),
});
export type NoteBacklinksResponse = z.infer<typeof noteBacklinksResponseSchema>;

export const noteRelatedInputSchema = z.object({
  noteId: noteIdSchema.optional(),
  title: z.string().max(200).default(""),
  tags: z
    .array(z.string().trim().min(1).max(32))
    .max(20)
    .default([])
    .transform((tags) => [...new Set(tags.map((tag) => tag.toLowerCase()))]),
  body: z.string().max(NOTE_BODY_MAX_CHARS).default(""),
});
export type NoteRelatedInput = z.infer<typeof noteRelatedInputSchema>;

export const noteRelatedSuggestionSchema = z.object({
  id: noteIdSchema,
  title: noteTitleSchema,
  reason: z.enum(["shared-tags", "content-overlap"]),
  tags: z.array(z.string()),
  linkable: z.boolean(),
});
export type NoteRelatedSuggestion = z.infer<typeof noteRelatedSuggestionSchema>;

export const noteRelatedResponseSchema = z.object({
  links: z.array(noteLinkOccurrenceSchema),
  related: z.array(noteRelatedSuggestionSchema),
});
export type NoteRelatedResponse = z.infer<typeof noteRelatedResponseSchema>;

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
  epistemic: z.union([noteEpistemicSchema, z.literal("none")]).optional(),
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

export const noteReviewKindSchema = z.enum(["stale", "duplicate", "conflict", "broken-link"]);
export type NoteReviewKind = z.infer<typeof noteReviewKindSchema>;

export const noteReviewSchema = z.object({
  id: z.string().trim().min(1).max(300),
  kind: noteReviewKindSchema,
  notes: z.array(noteSummarySchema).min(1).max(2),
  summary: z.string().trim().min(1).max(300),
  reason: z.string().trim().min(1).max(300).optional(),
  linkIssues: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        issue: z.enum(["missing", "ambiguous"]),
      }),
    )
    .max(50)
    .optional(),
});
export type NoteReview = z.infer<typeof noteReviewSchema>;

export const noteReviewCountsSchema = z
  .object({
    stale: z.number().int().min(0),
    duplicate: z.number().int().min(0),
    conflict: z.number().int().min(0),
    brokenLink: z.number().int().min(0).default(0),
    total: z.number().int().min(0),
  })
  .refine(
    (counts) =>
      counts.total === counts.stale + counts.duplicate + counts.conflict + counts.brokenLink,
    {
      message: "Total must match review counts",
      path: ["total"],
    },
  );

export const noteReviewResponseSchema = z.object({
  generatedAt: z.iso.datetime(),
  weekOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Week must be a date"),
  counts: noteReviewCountsSchema,
  reviews: z.array(noteReviewSchema),
});
export type NoteReviewResponse = z.infer<typeof noteReviewResponseSchema>;

const NOTE_REVIEW_KIND_ORDER: Record<NoteReviewKind, number> = {
  conflict: 0,
  "broken-link": 1,
  duplicate: 2,
  stale: 3,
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
  const counts = { stale: 0, duplicate: 0, conflict: 0, brokenLink: 0, total: reviews.length };
  for (const review of reviews) {
    if (review.kind === "broken-link") counts.brokenLink += 1;
    else counts[review.kind] += 1;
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

export const ACCOUNT_EXPORT_FORMAT = "refrisson-account-export-v1";
export const ACCOUNT_IMPORT_MAX_CONVERSATIONS = 500;

export const accountExportMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(200_000),
  feedback: z.enum(["helpful", "not_helpful"]).nullable(),
  createdAt: z.iso.datetime(),
});
export type AccountExportMessage = z.infer<typeof accountExportMessageSchema>;

export const accountExportConversationSchema = z.object({
  title: z.string().trim().min(1).max(500),
  pinnedAt: z.iso.datetime().nullable(),
  archivedAt: z.iso.datetime().nullable(),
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
});
export type AccountImportInput = z.infer<typeof accountImportInputSchema>;

export const accountImportResponseSchema = z.object({
  memories: memoryImportResponseSchema,
  notes: memoryImportResponseSchema,
  noteInbox: memoryImportResponseSchema,
  conversationsImported: z.number().int().min(0),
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
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, " ")
    .replace(/\|/g, " ")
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
  contentHash: z
    .string()
    .regex(/^sha256:[0-9a-f]{64}$/)
    .optional(),
  excerptHash: z
    .string()
    .regex(/^sha256:[0-9a-f]{64}$/)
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

export const memoryProposalStatusSchema = z.enum([
  "pending",
  "accepted",
  "dismissed",
  "withdrawn",
  "superseded",
]);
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

export function proposalReviewPath(kind: "memory" | "note", id: string): string {
  return `/proposals?kind=${kind}&id=${encodeURIComponent(id)}`;
}

export const NOTE_PROPOSAL_BODY_MAX_CHARS = 20_000;
export const noteProposalChangedFieldSchema = z.enum(["title", "body", "tags"]);
export type NoteProposalChangedField = z.infer<typeof noteProposalChangedFieldSchema>;
const noteProposalReasonSchema = z
  .string()
  .trim()
  .max(200)
  .transform((value) => value.replace(/\s+/g, " "));
const noteProposalBodySchema = noteBodySchema.refine(
  (value) => value.length <= NOTE_PROPOSAL_BODY_MAX_CHARS,
  "Note proposal body is too long",
);
const noteProposalBodyReplacementSchema = noteBodySchema
  .refine((value) => value.trim().length > 0, "Note proposal body is required")
  .refine(
    (value) => value.length <= NOTE_PROPOSAL_BODY_MAX_CHARS,
    "Note proposal body is too long",
  );

const noteProposalBaseFields = {
  id: z.string().min(1),
  action: proposalActionSchema.default("create"),
  targetNoteId: z.string().min(1).optional(),
  targetTitle: z.string().min(1).optional(),
  title: noteTitleSchema,
  body: noteProposalBodySchema.default(""),
  tags: noteTagsSchema,
  changedFields: z.array(noteProposalChangedFieldSchema).optional(),
  noteStatus: noteStatusSchema.optional(),
  epistemic: noteEpistemicSchema.nullable().optional(),
  reviewBy: z.iso.datetime().nullable().optional(),
  reason: noteProposalReasonSchema.optional(),
  sourceMessageId: z.string().optional(),
};

export const noteProposalSnapshotSchema = z.object({
  title: noteTitleSchema,
  body: noteBodySchema,
  tags: noteTagsSchema,
  status: noteStatusSchema,
  epistemic: noteEpistemicSchema.nullable(),
  reviewBy: z.iso.datetime().nullable(),
});
export type NoteProposalSnapshot = z.infer<typeof noteProposalSnapshotSchema>;

export const noteProposalChangesSchema = z.object({
  changedFields: z.array(noteProposalChangedFieldSchema).optional(),
  noteStatus: noteStatusSchema.optional(),
  epistemic: noteEpistemicSchema.nullable().optional(),
  reviewBy: z.iso.datetime().nullable().optional(),
  snapshot: noteProposalSnapshotSchema.optional(),
});
export type NoteProposalChanges = z.infer<typeof noteProposalChangesSchema>;

export const noteProposalSchema = z.object(noteProposalBaseFields).superRefine((value, ctx) => {
  const isCreate = value.action === "create";
  const hasBodyText = value.body.length > 0;
  if ((isCreate || hasBodyText) && value.body.trim().length === 0) {
    ctx.addIssue({
      code: "custom",
      message: "Note proposal body is required",
      path: ["body"],
    });
  }
});
export type NoteProposal = z.infer<typeof noteProposalSchema>;

export const noteProposalStatusSchema = z.enum([
  "pending",
  "accepted",
  "dismissed",
  "withdrawn",
  "superseded",
]);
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
  body: noteProposalBodyReplacementSchema.optional(),
  tags: noteTagsSchema.optional(),
  status: noteStatusSchema.optional(),
  epistemic: noteEpistemicSchema.nullable().optional(),
  reviewBy: z.iso.datetime().nullable().optional(),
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

export const pendingProposalKindSchema = z.enum(["memory", "note"]);
export type PendingProposalKind = z.infer<typeof pendingProposalKindSchema>;

export const pendingProposalItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("memory"),
    conversationId: z.string().min(1),
    proposal: storedMemoryProposalSchema,
  }),
  z.object({
    kind: z.literal("note"),
    conversationId: z.string().min(1),
    proposal: storedNoteProposalSchema,
  }),
]);
export type PendingProposalItem = z.infer<typeof pendingProposalItemSchema>;

export const pendingProposalCountsSchema = z.object({
  memoryCount: z.number().int().min(0),
  noteCount: z.number().int().min(0),
});
export type PendingProposalCounts = z.infer<typeof pendingProposalCountsSchema>;

export const pendingProposalsResponseSchema = z.object({
  count: z.number().int().min(0),
  memoryCount: z.number().int().min(0),
  noteCount: z.number().int().min(0),
  items: z.array(pendingProposalItemSchema),
  nextCursor: z.string().nullable(),
  requestedItem: pendingProposalItemSchema.nullable().optional(),
});
export type PendingProposalsResponse = z.infer<typeof pendingProposalsResponseSchema>;

export const conversationMessageAnnotationsInputSchema = z.object({
  messageIds: z.array(memoryRefSchema).min(1).max(100),
});
export type ConversationMessageAnnotationsInput = z.infer<
  typeof conversationMessageAnnotationsInputSchema
>;

export const conversationMessageAnnotationsResponseSchema = z.object({
  proposals: z.array(pendingProposalItemSchema),
  savedNotes: z.array(noteSummarySchema).nullable(),
});
export type ConversationMessageAnnotationsResponse = z.infer<
  typeof conversationMessageAnnotationsResponseSchema
>;

export const pendingProposalsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().trim().max(512).optional(),
    kind: pendingProposalKindSchema.optional(),
    id: z.string().trim().min(1).max(300).optional(),
    conversationId: z.string().trim().min(1).max(300).optional(),
  })
  .refine((value) => value.kind !== undefined || value.id === undefined, {
    message: "id requires kind",
  });
export type PendingProposalsQuery = z.infer<typeof pendingProposalsQuerySchema>;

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
    details: z.unknown().optional(),
  }),
  z.object({ type: z.literal("citation"), citation: citationSchema }),
  z.object({ type: z.literal("memory.proposed"), proposal: memoryProposalSchema }),
  z.object({ type: z.literal("note.proposed"), proposal: noteProposalSchema }),
  z.object({
    type: z.literal("proposal.closed"),
    kind: pendingProposalKindSchema,
    proposalId: z.string().min(1),
    status: z.enum(["withdrawn", "superseded", "accepted"]),
    replacementId: z.string().min(1).optional(),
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
  autoApproveProposals: z.boolean().nullable(),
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
    provider: providerNameSchema.nullable().optional(),
    model: modelNameSchema.nullable().optional(),
    thinkingLevel: thinkingLevelSchema.nullable().optional(),
    autoApproveProposals: z.boolean().nullable().optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.pinned !== undefined ||
      value.archived !== undefined ||
      value.provider !== undefined ||
      value.model !== undefined ||
      value.thinkingLevel !== undefined ||
      value.autoApproveProposals !== undefined,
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
});
export type MessageSendInput = z.infer<typeof messageSendInputSchema>;

export const messageEditInputSchema = z.object({
  content: messageContentSchema,
  search: z.boolean().default(false),
});
export type MessageEditInput = z.infer<typeof messageEditInputSchema>;

export const messageRetryInputSchema = z.object({
  search: z.boolean().default(false),
});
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

export const deleteArchivedConversationsResponseSchema = deleteConversationResponseSchema.extend({
  deletedIds: z.array(z.string().min(1)),
});
export type DeleteArchivedConversationsResponse = z.infer<
  typeof deleteArchivedConversationsResponseSchema
>;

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
