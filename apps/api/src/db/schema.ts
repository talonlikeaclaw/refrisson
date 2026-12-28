import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
};

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const userSettings = sqliteTable("user_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  timezone: text("timezone").notNull().default("UTC"),
  defaultProvider: text("default_provider"),
  defaultModel: text("default_model"),
  thinkingLevel: text("thinking_level"),
  roleModelsJson: text("role_models_json"),
  composerControls: text("composer_controls").notNull().default("simple"),
  webDomainsJson: text("web_domains_json"),
  notificationsEnabled: integer("notifications_enabled", { mode: "boolean" })
    .notNull()
    .default(false),
  notifyReplies: integer("notify_replies", { mode: "boolean" }).notNull().default(true),
  notifyMemoryReview: integer("notify_memory_review", { mode: "boolean" }).notNull().default(true),
  notifyWeeklyDigest: integer("notify_weekly_digest", { mode: "boolean" }).notNull().default(true),
  ...timestamps,
});

export const invites = sqliteTable(
  "invites",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    email: text("email"),
    name: text("name"),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    usedAt: integer("used_at", { mode: "timestamp" }),
    usedByUserId: text("used_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("invites_expires_at_idx").on(table.expiresAt)],
);

export const conversations = sqliteTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    spaceId: text("space_id"),
    title: text("title"),
    incognito: integer("incognito", { mode: "boolean" }).notNull().default(false),
    mode: text("mode").notNull().default("act"),
    provider: text("provider"),
    model: text("model"),
    thinkingLevel: text("thinking_level"),
    contextTokens: integer("context_tokens"),
    contextWindow: integer("context_window"),
    summary: text("summary"),
    summaryThroughSequence: integer("summary_through_sequence"),
    pinnedAt: integer("pinned_at", { mode: "timestamp" }),
    archivedAt: integer("archived_at", { mode: "timestamp" }),
    ...timestamps,
  },
  (table) => [
    index("conversations_user_updated_idx").on(table.userId, table.updatedAt),
    index("conversations_space_updated_idx").on(table.spaceId, table.updatedAt),
  ],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    spaceId: text("space_id"),
    role: text("role").notNull(),
    content: text("content").notNull().default(""),
    status: text("status").notNull().default("complete"),
    model: text("model"),
    mode: text("mode"),
    thinkingLevel: text("thinking_level"),
    searchEnabled: integer("search_enabled", { mode: "boolean" }).notNull().default(false),
    fetchEnabled: integer("fetch_enabled", { mode: "boolean" }).notNull().default(true),
    memoryEnabled: integer("memory_enabled", { mode: "boolean" }).notNull().default(true),
    feedback: text("feedback"),
    sequence: integer("sequence").notNull().default(0),
    ...timestamps,
  },
  (table) => [
    index("messages_conversation_created_idx").on(table.conversationId, table.createdAt),
    index("messages_conversation_sequence_idx").on(table.conversationId, table.sequence),
    index("messages_user_created_idx").on(table.userId, table.createdAt),
  ],
);

export const messageRequests = sqliteTable(
  "message_requests",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    scope: text("scope").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    userMessageId: text("user_message_id").references(() => messages.id, { onDelete: "set null" }),
    assistantMessageId: text("assistant_message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("streaming"),
    errorMessage: text("error_message"),
    responseContent: text("response_content").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("message_requests_user_scope_key_idx").on(
      table.userId,
      table.scope,
      table.idempotencyKey,
    ),
    index("message_requests_conversation_idx").on(table.conversationId, table.createdAt),
  ],
);

export const messageSources = sqliteTable(
  "message_sources",
  {
    id: text("id").primaryKey(),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    spaceId: text("space_id"),
    position: integer("position").notNull().default(1),
    kind: text("kind").notNull(),
    refId: text("ref_id"),
    title: text("title").notNull(),
    meta: text("meta"),
    snippet: text("snippet"),
    quote: text("quote"),
    url: text("url"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("message_sources_message_idx").on(table.messageId, table.position)],
);

export const notes = sqliteTable(
  "notes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    spaceId: text("space_id"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    tagsJson: text("tags_json").notNull().default("[]"),
    sourceUrl: text("source_url"),
    epistemic: text("epistemic"),
    status: text("status").notNull().default("active"),
    reviewBy: integer("review_by", { mode: "timestamp" }),
    ...timestamps,
  },
  (table) => [
    index("notes_user_updated_idx").on(table.userId, table.updatedAt),
    index("notes_space_updated_idx").on(table.spaceId, table.updatedAt),
    index("notes_user_status_idx").on(table.userId, table.status),
  ],
);

export const noteInbox = sqliteTable(
  "note_inbox",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    spaceId: text("space_id"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    tagsJson: text("tags_json").notNull().default("[]"),
    sourceUrl: text("source_url"),
    epistemic: text("epistemic"),
    ...timestamps,
  },
  (table) => [
    index("note_inbox_user_created_idx").on(table.userId, table.createdAt),
    index("note_inbox_space_created_idx").on(table.spaceId, table.createdAt),
  ],
);

export const noteContradictions = sqliteTable(
  "note_contradictions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    spaceId: text("space_id"),
    leftNoteId: text("left_note_id").notNull(),
    rightNoteId: text("right_note_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
    summary: text("summary").notNull(),
    status: text("status").notNull().default("open"),
    resolvedAt: integer("resolved_at", { mode: "timestamp" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("note_contradictions_user_pair_idx").on(
      table.userId,
      table.leftNoteId,
      table.rightNoteId,
    ),
    index("note_contradictions_user_status_idx").on(table.userId, table.status),
  ],
);

export const memoryIndex = sqliteTable(
  "memory_index",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    spaceId: text("space_id"),
    scope: text("scope").notNull().default("private"),
    text: text("text").notNull(),
    sourceConversationId: text("source_conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    sourceMessageId: text("source_message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("active"),
    confidence: real("confidence").notNull().default(0.5),
    reviewBy: integer("review_by", { mode: "timestamp" }),
    privacy: text("privacy").notNull().default("private"),
    epistemic: text("epistemic"),
    filePath: text("file_path").notNull(),
    ...timestamps,
  },
  (table) => [
    index("memory_index_user_status_idx").on(table.userId, table.status),
    index("memory_index_space_status_idx").on(table.spaceId, table.status),
    index("memory_index_review_idx").on(table.reviewBy),
  ],
);

export const memoryReviews = sqliteTable(
  "memory_reviews",
  {
    id: text("id").primaryKey(),
    memoryId: text("memory_id")
      .notNull()
      .references(() => memoryIndex.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    spaceId: text("space_id"),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("open"),
    note: text("note"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    resolvedAt: integer("resolved_at", { mode: "timestamp" }),
  },
  (table) => [
    index("memory_reviews_user_status_idx").on(table.userId, table.status),
    index("memory_reviews_memory_idx").on(table.memoryId),
  ],
);

export const memoryProposals = sqliteTable(
  "memory_proposals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    sourceMessageId: text("source_message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull().default("create"),
    targetMemoryId: text("target_memory_id"),
    secondaryMemoryId: text("secondary_memory_id"),
    previousText: text("previous_text"),
    text: text("text").notNull(),
    reason: text("reason"),
    status: text("status").notNull().default("pending"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("memory_proposals_user_status_idx").on(table.userId, table.status, table.createdAt),
    index("memory_proposals_conversation_idx").on(table.conversationId),
  ],
);

export const memoryConflictDismissals = sqliteTable(
  "memory_conflict_dismissals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    leftMemoryId: text("left_memory_id").notNull(),
    rightMemoryId: text("right_memory_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
    reason: text("reason").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("memory_conflict_dismissals_user_pair_idx").on(
      table.userId,
      table.leftMemoryId,
      table.rightMemoryId,
    ),
  ],
);

export const noteProposals = sqliteTable(
  "note_proposals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    sourceMessageId: text("source_message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull().default("create"),
    targetNoteId: text("target_note_id"),
    targetTitle: text("target_title"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    tagsJson: text("tags_json").notNull().default("[]"),
    reason: text("reason"),
    status: text("status").notNull().default("pending"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("note_proposals_user_status_idx").on(table.userId, table.status, table.createdAt),
    index("note_proposals_conversation_idx").on(table.conversationId),
  ],
);

export const providerKeys = sqliteTable(
  "provider_keys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    algorithm: text("algorithm").notNull(),
    keyVersion: integer("key_version").notNull().default(1),
    lastFour: text("last_four").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    lastUsedAt: integer("last_used_at", { mode: "timestamp" }),
  },
  (table) => [uniqueIndex("provider_keys_user_provider_idx").on(table.userId, table.provider)],
);

export const usageEvents = sqliteTable(
  "usage_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    totalTokens: integer("total_tokens").notNull().default(0),
    costUsd: real("cost_usd").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("usage_events_user_created_idx").on(table.userId, table.createdAt)],
);

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    deviceLabel: text("device_label"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    lastUsedAt: integer("last_used_at", { mode: "timestamp" }),
  },
  (table) => [index("push_subscriptions_user_idx").on(table.userId)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    spaceId: text("space_id"),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("pending"),
    payloadJson: text("payload_json").notNull().default("{}"),
    runAt: integer("run_at", { mode: "timestamp" }).notNull(),
    startedAt: integer("started_at", { mode: "timestamp" }),
    finishedAt: integer("finished_at", { mode: "timestamp" }),
    error: text("error"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("jobs_status_run_at_idx").on(table.status, table.runAt)],
);

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    spaceId: text("space_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    metadataJson: text("metadata_json").notNull().default("{}"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("audit_events_user_created_idx").on(table.userId, table.createdAt)],
);

export const evals = sqliteTable("evals", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").notNull(),
  summaryJson: text("summary_json"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const authAccounts = sqliteTable(
  "auth_accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("auth_accounts_user_id_idx").on(table.userId)],
);

export const verifications = sqliteTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)],
);

export const passkeys = sqliteTable(
  "passkeys",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull().unique(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: integer("backed_up", { mode: "boolean" }).notNull(),
    transports: text("transports"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    aaguid: text("aaguid"),
  },
  (table) => [
    index("passkeys_user_id_idx").on(table.userId),
    index("passkeys_credential_id_idx").on(table.credentialID),
  ],
);

export const recoveryCodes = sqliteTable(
  "recovery_codes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull().unique(),
    usedAt: integer("used_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("recovery_codes_user_id_idx").on(table.userId)],
);

export const recoveryAttempts = sqliteTable("recovery_attempts", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  failures: integer("failures").notNull().default(0),
  lockedUntil: integer("locked_until", { mode: "timestamp" }),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const rateLimit = sqliteTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: integer("last_request").notNull(),
});

export const workspaceAccounts = sqliteTable(
  "workspace_accounts",
  {
    accountId: text("account_id").primaryKey(),
    uid: integer("uid").notNull(),
    gid: integer("gid").notNull(),
    projectId: integer("project_id").notNull(),
    state: text("state").notNull().default("active"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
    retiredAt: integer("retired_at", { mode: "timestamp" }),
  },
  (table) => [
    uniqueIndex("workspace_accounts_uid_idx").on(table.uid),
    uniqueIndex("workspace_accounts_gid_idx").on(table.gid),
    uniqueIndex("workspace_accounts_project_idx").on(table.projectId),
  ],
);

export const workspaceGrants = sqliteTable(
  "workspace_grants",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").notNull(),
    assistantMessageId: text("assistant_message_id").notNull(),
    mode: text("mode").notNull(),
    status: text("status").notNull().default("pending"),
    maxOperations: integer("max_operations").notNull(),
    maxBytes: integer("max_bytes").notNull(),
    operationsUsed: integer("operations_used").notNull().default(0),
    bytesUsed: integer("bytes_used").notNull().default(0),
    createdPathsJson: text("created_paths_json").notNull().default("[]"),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("workspace_grants_turn_idx").on(
      table.userId,
      table.conversationId,
      table.assistantMessageId,
    ),
    index("workspace_grants_expires_idx").on(table.expiresAt),
  ],
);

export const workspaceApprovals = sqliteTable(
  "workspace_approvals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id"),
    assistantMessageId: text("assistant_message_id"),
    kind: text("kind").notNull(),
    action: text("action").notNull(),
    targetsJson: text("targets_json").notNull().default("[]"),
    digest: text("digest").notNull(),
    summary: text("summary").notNull(),
    status: text("status").notNull().default("pending"),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("workspace_approvals_user_status_idx").on(table.userId, table.status, table.expiresAt),
    index("workspace_approvals_conversation_idx").on(table.conversationId, table.createdAt),
  ],
);

export const workspaceSnapshots = sqliteTable(
  "workspace_snapshots",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    fileCount: integer("file_count").notNull().default(0),
    bytes: integer("bytes").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("workspace_snapshots_user_created_idx").on(table.userId, table.createdAt)],
);

export const activityEvents = sqliteTable(
  "activity_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id"),
    kind: text("kind").notNull(),
    action: text("action").notNull(),
    status: text("status").notNull(),
    summary: text("summary").notNull(),
    metadataJson: text("metadata_json").notNull().default("{}"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("activity_events_user_created_idx").on(table.userId, table.createdAt),
    index("activity_events_conversation_created_idx").on(table.conversationId, table.createdAt),
  ],
);
