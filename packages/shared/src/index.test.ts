import { describe, expect, it } from "vitest";
import {
  ACCOUNT_DELETE_CONFIRMATION,
  ACCOUNT_EXPORT_FORMAT,
  accountDeleteInputSchema,
  accountDeleteResponseSchema,
  accountExportSchema,
  accountImportInputSchema,
  accountSettingsResponseSchema,
  accountSettingsUpdateInputSchema,
  accountSetupInputSchema,
  apiErrorResponseSchema,
  auditEventSchema,
  auditListQuerySchema,
  auditListResponseSchema,
  authRecoveryCodesResponseSchema,
  authRecoveryVerifyResponseSchema,
  buildDemoChatEvents,
  buildMemoryReviewResponse,
  buildNoteReviewResponse,
  chatStreamEventSchema,
  citationSchema,
  conversationCompactResponseSchema,
  conversationListQuerySchema,
  conversationMessageSchema,
  conversationSchema,
  conversationUpdateInputSchema,
  DEFAULT_NOTIFICATION_PREFERENCES,
  demoChatRequestSchema,
  demoConversation,
  demoConversationSchema,
  detectMemoryConflict,
  idempotencyKeySchema,
  inviteCreatedResponseSchema,
  inviteCreateInputSchema,
  MEMORY_EXPORT_FORMAT,
  MEMORY_IMPORT_MAX_ENTRIES,
  memoryConflictFingerprint,
  memoryConflictPairId,
  memoryCreateInputSchema,
  memoryEntrySchema,
  memoryExportSchema,
  memoryForgetResponseSchema,
  memoryHistoryEntrySchema,
  memoryImportInputSchema,
  memoryListQuerySchema,
  memoryListResponseSchema,
  memoryProposalAcceptInputSchema,
  memoryProposalDismissResponseSchema,
  memoryProposalListResponseSchema,
  memoryProposalResponseSchema,
  memoryProposalStatusSchema,
  memoryRestoreInputSchema,
  memoryReviewResponseSchema,
  memoryReviewSchema,
  memoryUpdateInputSchema,
  messageEditInputSchema,
  messageFeedbackInputSchema,
  messageFeedbackResponseSchema,
  messageFeedbackSchema,
  messageRetryInputSchema,
  messageSendInputSchema,
  messageStatusSchema,
  modelCatalogResponseSchema,
  modelCheckInputSchema,
  modelCheckResponseSchema,
  modelNameSchema,
  modelSelectionSchema,
  NOTE_BODY_MAX_CHARS,
  NOTE_REVIEW_DAYS,
  noteContradictionListResponseSchema,
  noteContradictionResolveInputSchema,
  noteContradictionSchema,
  noteCreateInputSchema,
  noteDeleteResponseSchema,
  noteDraftRequestSchema,
  noteDraftResponseSchema,
  noteEpistemicSchema,
  noteExcerpt,
  noteInboxItemSchema,
  noteInboxListResponseSchema,
  noteInboxPromoteInputSchema,
  noteIngestInputSchema,
  noteListQuerySchema,
  noteListResponseSchema,
  noteProposalChangesSchema,
  noteProposalSnapshotSchema,
  noteReviewResponseSchema,
  noteSchema,
  noteSourceUrlSchema,
  noteStatusSchema,
  noteSummarySchema,
  noteUpdateInputSchema,
  providerCredentialInputSchema,
  providerCredentialMetadataSchema,
  scoreMemoryConflict,
  storedMemoryProposalSchema,
  timeZoneSchema,
  webSearchResultSchema,
} from "./index.js";

describe("shared contracts", () => {
  it("parses the demo conversation fixture", () => {
    expect(() => demoConversationSchema.parse(demoConversation)).not.toThrow();
  });

  it("defaults search to true", () => {
    const request = demoChatRequestSchema.parse({ message: "Will it rain?" });
    expect(request.search).toBe(true);
  });

  it("builds a valid event stream with web and memory sources", () => {
    const events = buildDemoChatEvents({ message: "Will it rain?", search: true });
    for (const event of events) {
      expect(() => chatStreamEventSchema.parse(event)).not.toThrow();
    }
    expect(events.some((event) => event.type === "citation" && event.citation.kind === "web")).toBe(
      true,
    );
    expect(
      events.some((event) => event.type === "citation" && event.citation.kind === "memory"),
    ).toBe(true);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("omits the web source when search is off", () => {
    const events = buildDemoChatEvents({ message: "Paint?", search: false });
    const citations = events.filter((event) => event.type === "citation");
    expect(citations).toHaveLength(1);
    expect(citations[0]?.type === "citation" && citations[0].citation.kind).toBe("memory");
  });

  it("validates conversation, message, and idempotency contracts", () => {
    const conversation = conversationSchema.parse({
      id: "conversation-1",
      title: "Kitchen",
      incognito: false,
      autoApproveProposals: null,
      pinnedAt: null,
      archivedAt: null,
      provider: "opencode-go",
      model: "deepseek-v4-pro",
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    });
    expect(conversation.title).toBe("Kitchen");
    expect(conversation.provider).toBe("opencode-go");
    expect(conversation.contextTokens).toBeNull();
    expect(conversation.contextWindow).toBeNull();
    expect(conversation.compacted).toBe(false);
    expect(
      conversationCompactResponseSchema.parse({
        conversation: {
          ...conversation,
          compacted: true,
          contextTokens: null,
          contextWindow: 1_000_000,
        },
        compacted: true,
        message: "Context compacted.",
      }).conversation.compacted,
    ).toBe(true);
    expect(() => conversationUpdateInputSchema.parse({})).toThrow();
    expect(conversationUpdateInputSchema.parse({ pinned: true })).toEqual({ pinned: true });
    expect(conversationUpdateInputSchema.parse({ autoApproveProposals: true })).toEqual({
      autoApproveProposals: true,
    });
    expect(conversationUpdateInputSchema.parse({ autoApproveProposals: false })).toEqual({
      autoApproveProposals: false,
    });
    expect(conversationUpdateInputSchema.parse({ autoApproveProposals: null })).toEqual({
      autoApproveProposals: null,
    });
    expect(
      conversationUpdateInputSchema.parse({
        provider: "opencode-go",
        model: "deepseek-v4-pro",
      }),
    ).toMatchObject({ provider: "opencode-go", model: "deepseek-v4-pro" });
    expect(conversationUpdateInputSchema.parse({ provider: null, model: null })).toMatchObject({
      provider: null,
      model: null,
    });
    expect(() => conversationUpdateInputSchema.parse({ provider: "opencode-go" })).toThrow();
    expect(() =>
      conversationUpdateInputSchema.parse({ provider: "opencode-go", model: null }),
    ).toThrow();
    expect(conversationListQuerySchema.parse({ archived: "true" }).archived).toBe(true);
    expect(conversationListQuerySchema.parse({}).archived).toBe(false);
    expect(messageSendInputSchema.parse({ content: "  Hello  " })).toMatchObject({
      content: "Hello",
      search: false,
    });
    expect(messageSendInputSchema.parse({ content: "Hello", search: true }).search).toBe(true);
    expect(messageEditInputSchema.parse({ content: "  Revised  " })).toMatchObject({
      content: "Revised",
      search: false,
    });
    expect(messageEditInputSchema.parse({ content: "Revised", search: true }).search).toBe(true);
    expect(messageRetryInputSchema.parse({}).search).toBe(false);
    expect(messageRetryInputSchema.parse({ search: true }).search).toBe(true);
    expect(() => messageEditInputSchema.parse({ content: "   " })).toThrow();
    const message = conversationMessageSchema.parse({
      id: "message-1",
      conversationId: "conversation-1",
      role: "assistant",
      content: "Hello [1]",
      status: "complete",
      model: "opencode-go/model",
      sequence: 2,
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    });
    expect(message.citations).toEqual([]);
    expect(message.feedback).toBeNull();
    expect(
      conversationMessageSchema.parse({
        ...message,
        citations: [
          {
            id: "web-1",
            index: 1,
            kind: "web",
            title: "Example",
            url: "https://example.com/",
          },
        ],
        feedback: "helpful",
      }),
    ).toMatchObject({ feedback: "helpful", citations: [{ id: "web-1" }] });
    expect(messageFeedbackSchema.options).toEqual(["helpful", "not_helpful"]);
    expect(messageFeedbackInputSchema.parse({ feedback: null })).toEqual({ feedback: null });
    expect(messageFeedbackInputSchema.parse({ feedback: "not_helpful" })).toEqual({
      feedback: "not_helpful",
    });
    expect(() => messageFeedbackInputSchema.parse({ feedback: "meh" })).toThrow();
    expect(
      messageFeedbackResponseSchema.parse({ messageId: "message-1", feedback: "helpful" }),
    ).toEqual({ messageId: "message-1", feedback: "helpful" });
    expect(() => idempotencyKeySchema.parse("short")).toThrow();
    expect(idempotencyKeySchema.parse("send-key-0001")).toBe("send-key-0001");
    expect(messageStatusSchema.options).toContain("streaming");
  });

  it("validates web search results", () => {
    const result = webSearchResultSchema.parse({
      title: "  Example   page  ",
      url: "https://example.com/page",
      snippet: "  Short snippet  ",
    });
    expect(result).toEqual({
      title: "Example page",
      url: "https://example.com/page",
      snippet: "Short snippet",
    });
    expect(webSearchResultSchema.parse({ title: "No snippet", url: "http://example.org" })).toEqual(
      {
        title: "No snippet",
        url: "http://example.org",
        snippet: "",
      },
    );
    expect(() =>
      webSearchResultSchema.parse({ title: "  ", url: "https://example.com" }),
    ).toThrow();
    expect(() => webSearchResultSchema.parse({ title: "Bad", url: "not a url" })).toThrow();
    expect(() =>
      webSearchResultSchema.parse({ title: "Bad", url: "ftp://example.com/file" }),
    ).toThrow();
  });

  it("validates tool stream events", () => {
    const start = chatStreamEventSchema.parse({
      type: "tool.start",
      toolCallId: "call-1",
      toolName: "memory_search",
      args: { query: "paint" },
    });
    expect(start.type).toBe("tool.start");
    const result = chatStreamEventSchema.parse({
      type: "tool.result",
      toolCallId: "call-1",
      toolName: "memory_search",
      isError: false,
      output: "found paint",
    });
    expect(result.type).toBe("tool.result");
  });

  it("validates provider credential contracts and rejects short keys", () => {
    const input = providerCredentialInputSchema.parse({
      provider: "opencode-go",
      apiKey: "  test-provider-secret-key  ",
    });
    expect(input.apiKey).toBe("test-provider-secret-key");
    expect(() =>
      providerCredentialInputSchema.parse({ provider: "opencode-go", apiKey: "abc" }),
    ).toThrow();

    const metadata = providerCredentialMetadataSchema.parse({
      id: "2d8b4c68-2a7b-4a3a-8d1e-0f9a5b6c7d8e",
      provider: "opencode-go",
      lastFour: "key1",
      algorithm: "aes-256-gcm",
      keyVersion: 1,
      createdAt: "2026-12-16T12:00:00.000Z",
      lastUsedAt: null,
    });
    expect(metadata.provider).toBe("opencode-go");
  });

  it("validates auth recovery responses and API errors", () => {
    expect(
      authRecoveryCodesResponseSchema.parse({
        codes: ["ABCD-EFGH", "IJKL-MNOP"],
        remainingCodes: 2,
      }).codes,
    ).toHaveLength(2);
    expect(() => authRecoveryCodesResponseSchema.parse({ codes: [], remainingCodes: 0 })).toThrow();
    expect(
      authRecoveryVerifyResponseSchema.parse({ status: true, remainingCodes: 9 }).remainingCodes,
    ).toBe(9);
    expect(apiErrorResponseSchema.parse({ error: "Forbidden", code: "FORBIDDEN" })).toEqual({
      error: "Forbidden",
      code: "FORBIDDEN",
    });
  });

  it("validates setup input and invite contracts", () => {
    expect(accountSetupInputSchema.parse({ email: "Admin@Example.test", name: " Admin " })).toEqual(
      {
        email: "admin@example.test",
        name: "Admin",
      },
    );
    expect(inviteCreateInputSchema.parse({ email: "friend@example.test" }).expiresInDays).toBe(7);
    expect(() =>
      inviteCreateInputSchema.parse({ email: "friend@example.test", expiresInDays: 31 }),
    ).toThrow();
    expect(
      inviteCreatedResponseSchema.parse({
        invite: {
          id: "2d8b4c68-2a7b-4a3a-8d1e-0f9a5b6c7d8e",
          email: "friend@example.test",
          name: null,
          expiresAt: "2026-12-24T12:00:00.000Z",
          usedAt: null,
          createdAt: "2026-12-17T12:00:00.000Z",
        },
        token: "invite-token",
        url: "https://assistant.example.test/onboarding?invite=invite-token",
      }).token,
    ).toBe("invite-token");
  });

  it("validates account settings and model contracts", () => {
    expect(
      accountSettingsResponseSchema.parse({
        settings: {
          name: " Sam ",
          email: "Person@Example.test",
          timezone: " Europe/Amsterdam ",
          notifications: DEFAULT_NOTIFICATION_PREFERENCES,
          defaultProvider: "opencode-go",
          defaultModel: "deepseek-v4-pro",
          thinkingLevel: "medium",
          autoApproveProposals: false,
        },
      }).settings,
    ).toEqual({
      name: "Sam",
      email: "person@example.test",
      timezone: "Europe/Amsterdam",
      notifications: DEFAULT_NOTIFICATION_PREFERENCES,
      defaultProvider: "opencode-go",
      defaultModel: "deepseek-v4-pro",
      thinkingLevel: "medium",
      autoApproveProposals: false,
    });
    expect(accountSettingsUpdateInputSchema.parse({ name: "Sam" })).toEqual({ name: "Sam" });
    expect(accountSettingsUpdateInputSchema.parse({ autoApproveProposals: true })).toEqual({
      autoApproveProposals: true,
    });
    expect(
      accountSettingsUpdateInputSchema.parse({ notifications: { weeklyDigest: false } }),
    ).toEqual({ notifications: { weeklyDigest: false } });
    expect(
      accountSettingsUpdateInputSchema.parse({
        defaultProvider: "opencode-go",
        defaultModel: "deepseek-v4-pro",
      }),
    ).toEqual({ defaultProvider: "opencode-go", defaultModel: "deepseek-v4-pro" });
    expect(accountSettingsUpdateInputSchema.parse({ thinkingLevel: null })).toEqual({
      thinkingLevel: null,
    });
    expect(accountSettingsUpdateInputSchema.parse({ thinkingLevel: "medium" })).toEqual({
      thinkingLevel: "medium",
    });
    expect(() => accountSettingsUpdateInputSchema.parse({ thinkingLevel: "extreme" })).toThrow();
    expect(
      accountSettingsResponseSchema.parse({
        settings: {
          name: "Sam",
          email: "person@example.test",
          timezone: "UTC",
          notifications: DEFAULT_NOTIFICATION_PREFERENCES,
          defaultProvider: "opencode-go",
          defaultModel: "deepseek-v4-pro",
          autoApproveProposals: false,
        },
      }).settings.thinkingLevel,
    ).toBeNull();
    expect(() => accountSettingsUpdateInputSchema.parse({})).toThrow();
    expect(() => accountSettingsUpdateInputSchema.parse({ notifications: {} })).toThrow();
    expect(() =>
      accountSettingsUpdateInputSchema.parse({ defaultProvider: "opencode-go" }),
    ).toThrow();
    expect(
      modelSelectionSchema.parse({ provider: "opencode-go", model: "deepseek-v4-pro" }),
    ).toEqual({
      provider: "opencode-go",
      model: "deepseek-v4-pro",
    });
    expect(() => modelNameSchema.parse("-bad")).toThrow();
    expect(
      modelCatalogResponseSchema.parse({
        providers: [
          {
            provider: "opencode-go",
            name: "OpenCode Go",
            credentialConfigured: true,
            models: [
              {
                id: "deepseek-v4-pro",
                name: "DeepSeek V4 Pro",
                contextWindow: 1_000_000,
                maxOutputTokens: 384_000,
                cost: { input: 0.66, output: 1.98, cacheRead: 0.022, cacheWrite: 0 },
              },
            ],
          },
        ],
      }).providers[0]?.models[0],
    ).toMatchObject({
      id: "deepseek-v4-pro",
      contextWindow: 1_000_000,
      maxOutputTokens: 384_000,
      cost: { input: 0.66, output: 1.98, cacheRead: 0.022, cacheWrite: 0 },
    });
    expect(
      modelCheckInputSchema.parse({
        provider: "opencode-go",
        model: "deepseek-v4-pro",
        thinkingLevel: "high",
      }),
    ).toEqual({
      provider: "opencode-go",
      model: "deepseek-v4-pro",
      thinkingLevel: "high",
    });
    expect(() =>
      modelCheckInputSchema.parse({ provider: "opencode-go", model: "not a model" }),
    ).toThrow();
    const modelCheck = modelCheckResponseSchema.parse({
      run: {
        provider: "opencode-go",
        model: "deepseek-v4-pro",
        thinkingLevel: null,
        passed: 1,
        total: 1,
        totalDurationMs: 100,
        totalUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: 0.001 },
        checks: [
          {
            id: "style",
            label: "Product and style",
            status: "pass",
            summary: "Answered about Refrisson.",
            response: "Refrisson is a private assistant.",
            durationMs: 100,
            usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: 0.001 },
          },
        ],
      },
    });
    expect(modelCheck.run.checks[0]?.status).toBe("pass");
    expect(() =>
      modelCheckResponseSchema.parse({
        run: {
          ...modelCheck.run,
          checks: [{ ...modelCheck.run.checks[0], status: "unknown" }],
        },
      }),
    ).toThrow();
    expect(() => timeZoneSchema.parse("Mars/Olympus")).toThrow();
    expect(() => timeZoneSchema.parse("+02:00")).toThrow();
    expect(timeZoneSchema.parse("America/New_York")).toBe("America/New_York");
  });

  it("validates memory create and list contracts", () => {
    expect(() => memoryCreateInputSchema.parse({ text: "  " })).toThrow();
    expect(memoryCreateInputSchema.parse({ text: "  Fence\tpaint  " }).text).toBe("Fence paint");
    const entry = memoryEntrySchema.parse({
      id: "memory-1",
      scope: "private",
      text: "Fence paint is sage green.",
      sourceConversationId: "conversation-1",
      sourceMessageId: "message-1",
      status: "active",
      confidence: 1,
      reviewBy: "2027-06-15T00:00:00.000Z",
      privacy: "private",
      epistemic: null,
      filePath: "MEMORY.md",
      createdAt: "2026-12-17T00:00:00.000Z",
      updatedAt: "2026-12-17T00:00:00.000Z",
    });
    expect(memoryListResponseSchema.parse({ memories: [entry] }).memories[0]?.text).toBe(
      "Fence paint is sage green.",
    );
    expect(() => memoryEntrySchema.parse({ ...entry, status: "unknown" })).toThrow();
    expect(memoryListQuerySchema.parse({ status: "active" }).status).toBe("active");
    expect(memoryListQuerySchema.parse({ status: "superseded" }).status).toBe("superseded");
    expect(() => memoryListQuerySchema.parse({ status: "deleted" })).toThrow();
    expect(memoryUpdateInputSchema.parse({ text: "  Fence\tpaint  " }).text).toBe("Fence paint");
    expect(() => memoryUpdateInputSchema.parse({ text: "  " })).toThrow();
    expect(memoryRestoreInputSchema.parse({})).toEqual({});
    expect(memoryRestoreInputSchema.parse({ eventId: "event-1" }).eventId).toBe("event-1");
    const history = memoryHistoryEntrySchema.parse({
      eventId: "event-1",
      action: "edited",
      at: "2026-12-17T13:00:00.000Z",
      snapshot: entry,
    });
    expect(history.snapshot.text).toBe("Fence paint is sage green.");
    expect(() => memoryHistoryEntrySchema.parse({ ...history, action: "forgotten" })).toThrow();
    expect(memoryHistoryEntrySchema.parse({ ...history, action: "reviewed" }).action).toBe(
      "reviewed",
    );
    expect(memoryProposalResponseSchema.parse({ text: "The fence is sage green." }).text).toBe(
      "The fence is sage green.",
    );
    expect(memoryProposalResponseSchema.parse({ text: "" }).text).toBe("");
    expect(() => memoryProposalResponseSchema.parse({ text: "x".repeat(501) })).toThrow();
    const storedProposal = storedMemoryProposalSchema.parse({
      id: "proposal-1",
      text: "The fence is sage green.",
      reason: "User chose the colour",
      sourceMessageId: "message-1",
      status: "pending",
      createdAt: "2026-12-19T12:00:00.000Z",
    });
    expect(
      memoryProposalListResponseSchema.parse({ proposals: [storedProposal] }).proposals,
    ).toHaveLength(1);
    expect(memoryProposalStatusSchema.parse("accepted")).toBe("accepted");
    expect(memoryProposalAcceptInputSchema.parse({}).text).toBeUndefined();
    expect(memoryProposalAcceptInputSchema.parse({ text: " Edited  fact. " }).text).toBe(
      "Edited fact.",
    );
    expect(() => memoryProposalAcceptInputSchema.parse({ text: "x".repeat(501) })).toThrow();
    expect(
      memoryProposalDismissResponseSchema.parse({ proposal: storedProposal }).proposal.status,
    ).toBe("pending");
    expect(() => storedMemoryProposalSchema.parse({ ...storedProposal, status: "open" })).toThrow();
    expect(() =>
      storedMemoryProposalSchema.parse({ ...storedProposal, createdAt: "soon" }),
    ).toThrow();
    expect(memoryForgetResponseSchema.parse({ ok: true }).ok).toBe(true);
    expect(() => memoryForgetResponseSchema.parse({ ok: false })).toThrow();
    const auditEvent = auditEventSchema.parse({
      id: "audit-1",
      action: "memory.forgotten",
      targetType: "memory",
      targetId: "memory-1",
      metadata: {},
      createdAt: "2026-12-17T13:00:00.000Z",
    });
    expect(auditListResponseSchema.parse({ events: [auditEvent] }).events[0]?.action).toBe(
      "memory.forgotten",
    );
    expect(auditListQuerySchema.parse({}).limit).toBe(50);
    expect(auditListQuerySchema.parse({ limit: "25" }).limit).toBe(25);
    expect(() => auditListQuerySchema.parse({ limit: "0" })).toThrow();
    expect(() => auditListQuerySchema.parse({ limit: "101" })).toThrow();
    expect(() => auditEventSchema.parse({ ...auditEvent, metadata: ["bad"] })).toThrow();
    const exported = memoryExportSchema.parse({
      format: MEMORY_EXPORT_FORMAT,
      exportedAt: "2026-12-17T13:00:00.000Z",
      memories: [entry],
    });
    expect(exported.memories[0]?.text).toBe(entry.text);
    expect(() =>
      memoryExportSchema.parse({
        format: "other",
        exportedAt: "2026-12-17T13:00:00.000Z",
        memories: [],
      }),
    ).toThrow();
    const jsonImport = memoryImportInputSchema.parse({
      format: "json",
      memories: [{ text: "  Fence   paint is sage green. " }],
    });
    expect(jsonImport.format).toBe("json");
    if (jsonImport.format === "json") {
      expect(jsonImport.memories[0]).toMatchObject({
        text: "Fence paint is sage green.",
        status: "active",
      });
    }
    expect(memoryImportInputSchema.parse({ format: "markdown", content: "# Memory" }).format).toBe(
      "markdown",
    );
    expect(() => memoryImportInputSchema.parse({ format: "yaml", content: "x" })).toThrow();
    expect(() =>
      memoryImportInputSchema.parse({
        format: "json",
        memories: Array.from({ length: MEMORY_IMPORT_MAX_ENTRIES + 1 }, () => ({ text: "x" })),
      }),
    ).toThrow();
    const account = accountExportSchema.parse({
      format: ACCOUNT_EXPORT_FORMAT,
      exportedAt: "2026-12-17T13:00:00.000Z",
      memories: [entry],
      notes: [],
      conversations: [
        {
          title: "Fence paint",
          pinnedAt: null,
          archivedAt: null,
          createdAt: "2026-12-17T13:00:00.000Z",
          updatedAt: "2026-12-17T13:00:00.000Z",
          messages: [
            {
              role: "user",
              content: "What color?",
              feedback: null,
              createdAt: "2026-12-17T13:00:00.000Z",
            },
          ],
        },
      ],
      auditEvents: [auditEvent],
    });
    expect(account.conversations[0]?.messages[0]?.role).toBe("user");
    expect(() =>
      accountExportSchema.parse({
        ...account,
        conversations: [
          {
            ...account.conversations[0],
            messages: [
              {
                role: "system",
                content: "x",
                feedback: null,
                createdAt: "2026-12-17T13:00:00.000Z",
              },
            ],
          },
        ],
      }),
    ).toThrow();
    expect(accountImportInputSchema.parse({ format: ACCOUNT_EXPORT_FORMAT }).conversations).toEqual(
      [],
    );
    expect(accountDeleteInputSchema.parse({ confirm: ACCOUNT_DELETE_CONFIRMATION })).toEqual({
      confirm: "DELETE",
    });
    expect(() => accountDeleteInputSchema.parse({ confirm: "delete" })).toThrow();
    expect(accountDeleteResponseSchema.parse({ ok: true })).toEqual({ ok: true });
    expect(() => accountDeleteResponseSchema.parse({ ok: false })).toThrow();
  });

  it("validates note create, update, list, and summary contracts", () => {
    const created = noteCreateInputSchema.parse({
      title: "  Garden\tplan  ",
      tags: [" Garden ", "home", "garden", "HOME"],
    });
    expect(created).toEqual({
      title: "Garden plan",
      body: "",
      tags: ["garden", "home"],
      sourceMessageId: null,
      epistemic: null,
      status: "active",
      reviewBy: null,
    });
    expect(() => noteCreateInputSchema.parse({ title: "  " })).toThrow();
    expect(() => noteCreateInputSchema.parse({ title: "x".repeat(201) })).toThrow();
    expect(() =>
      noteCreateInputSchema.parse({ title: "Plan", body: "x".repeat(NOTE_BODY_MAX_CHARS + 1) }),
    ).toThrow();
    expect(noteCreateInputSchema.parse({ title: "Plan", body: "a\r\nb\rc" }).body).toBe("a\nb\nc");
    expect(() => noteCreateInputSchema.parse({ title: "Plan", tags: ["a,b"] })).toThrow();
    expect(() =>
      noteCreateInputSchema.parse({ title: "Plan", tags: Array(21).fill("tag") }),
    ).toThrow();

    const note = noteSchema.parse({
      id: "note-1",
      title: "Garden plan",
      body: "## Tasks\n\n- Paint the fence",
      tags: ["garden"],
      createdAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T12:00:00.000Z",
    });
    expect(note.body).toContain("## Tasks");
    expect(note.sourceUrl).toBeNull();
    expect(note.sourceMessageId).toBeNull();
    expect(note.epistemic).toBeNull();
    expect(noteEpistemicSchema.parse("verified")).toBe("verified");
    expect(noteEpistemicSchema.parse("assumption")).toBe("assumption");
    expect(noteEpistemicSchema.parse("opinion")).toBe("opinion");
    expect(() => noteEpistemicSchema.parse("rumor")).toThrow();
    expect(noteCreateInputSchema.parse({ title: "Plan", epistemic: "opinion" }).epistemic).toBe(
      "opinion",
    );
    expect(noteUpdateInputSchema.parse({ epistemic: null }).epistemic).toBeNull();
    expect(noteSchema.parse({ ...note, epistemic: "verified" }).epistemic).toBe("verified");
    expect(noteSourceUrlSchema.parse("https://example.test/page")).toBe(
      "https://example.test/page",
    );
    expect(() => noteSourceUrlSchema.parse("http://example.test/page")).toThrow();
    expect(() => noteSourceUrlSchema.parse("https://user:pass@example.test/page")).toThrow();
    expect(
      noteSchema.parse({ ...note, sourceUrl: "https://example.test/captured" }).sourceUrl,
    ).toBe("https://example.test/captured");
    expect(() => noteSchema.parse({ ...note, sourceUrl: "http://example.test/page" })).toThrow();
    const urlCapture = noteIngestInputSchema.parse({
      kind: "url",
      url: "https://example.test/article",
      tags: [" Reference "],
    });
    expect(urlCapture).toMatchObject({
      kind: "url",
      url: "https://example.test/article",
      tags: ["reference"],
    });
    expect(() =>
      noteIngestInputSchema.parse({ kind: "url", url: "http://example.test/article" }),
    ).toThrow();
    const textCapture = noteIngestInputSchema.parse({
      kind: "text",
      text: "Line one\r\nLine two",
      title: "  Captured\ttext  ",
      tags: [" Home ", "home"],
    });
    expect(textCapture).toMatchObject({
      kind: "text",
      text: "Line one\nLine two",
      title: "Captured text",
      tags: ["home"],
    });
    expect(() => noteIngestInputSchema.parse({ kind: "text", text: "   " })).toThrow();
    expect(noteDraftRequestSchema.parse({ text: "Reply\r\nline" }).text).toBe("Reply\nline");
    expect(() => noteDraftRequestSchema.parse({ text: "   " })).toThrow();
    expect(
      noteDraftResponseSchema.parse({
        title: "  Garden\tpaint  ",
        body: "## Summary\r\nUse sage.",
        curated: true,
      }),
    ).toEqual({
      title: "Garden paint",
      body: "## Summary\nUse sage.",
      curated: true,
    });
    expect(() =>
      noteDraftResponseSchema.parse({ title: "Garden", body: "  ", curated: false }),
    ).toThrow();
    expect(() => noteSchema.parse({ ...note, id: "../outside" })).toThrow();
    expect(() => noteUpdateInputSchema.parse({})).toThrow();
    expect(noteUpdateInputSchema.parse({ tags: [" Home "] }).tags).toEqual(["home"]);
    expect(noteListQuerySchema.parse({ tag: " Home " }).tag).toBe("home");
    expect(() => noteListQuerySchema.parse({ q: " " })).toThrow();
    expect(
      noteListResponseSchema.parse({
        notes: [
          {
            id: "note-1",
            title: "Garden plan",
            tags: ["garden"],
            excerpt: "## Tasks - Paint the fence",
            createdAt: "2026-12-18T12:00:00.000Z",
            updatedAt: "2026-12-18T12:00:00.000Z",
          },
        ],
      }).notes[0]?.excerpt,
    ).toBe("## Tasks - Paint the fence");
    expect(noteSummarySchema.parse({ ...note, excerpt: "", body: undefined })).not.toHaveProperty(
      "body",
    );
    expect(noteDeleteResponseSchema.parse({ ok: true }).ok).toBe(true);
    expect(() => noteDeleteResponseSchema.parse({ ok: false })).toThrow();
    expect(noteExcerpt("## Tasks\n\n- Buy **sage green** paint")).toBe(
      "Tasks Buy sage green paint",
    );
    expect(noteExcerpt("|\n\n| Beginner guides |\n\n| A | B |\n| --- | --- |\n| 1 | 2 |")).toBe(
      "Beginner guides A B 1 2",
    );
    expect(noteExcerpt("x".repeat(200))).toHaveLength(160);
  });

  it("validates note lifecycle, review queue, contradictions, and inbox contracts", () => {
    expect(noteStatusSchema.parse("active")).toBe("active");
    expect(noteStatusSchema.parse("stale")).toBe("stale");
    expect(noteStatusSchema.parse("archived")).toBe("archived");
    expect(() => noteStatusSchema.parse("deleted")).toThrow();
    expect(NOTE_REVIEW_DAYS).toBe(30);
    expect(noteCreateInputSchema.parse({ title: "Plan" })).toMatchObject({
      status: "active",
      reviewBy: null,
    });
    expect(
      noteUpdateInputSchema.parse({ status: "archived", reviewBy: "2027-01-01T00:00:00.000Z" }),
    ).toEqual({ status: "archived", reviewBy: "2027-01-01T00:00:00.000Z" });
    expect(noteListQuerySchema.parse({ status: "stale" }).status).toBe("stale");
    expect(() => noteListQuerySchema.parse({ status: "bogus" })).toThrow();

    const base = {
      title: "Garden fence color sage green",
      body: "Sage green paint.",
      tags: [],
      createdAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T12:00:00.000Z",
    };
    const green = noteSchema.parse({ ...base, id: "note-green" });
    const blue = noteSchema.parse({
      ...base,
      id: "note-blue",
      title: "Garden fence color blue",
      body: "Blue paint.",
    });
    const duplicate = noteSchema.parse({
      ...base,
      id: "note-duplicate",
      title: "Fence painting",
    });
    const stale = noteSchema.parse({
      ...base,
      id: "note-stale",
      title: "Review bins",
      body: "Bins go out Tuesday.",
      status: "stale",
    });
    const overdue = noteSchema.parse({
      ...base,
      id: "note-overdue",
      title: "Check roof",
      body: "Inspect the roof.",
      reviewBy: "2026-12-17T00:00:00.000Z",
    });
    const archived = noteSchema.parse({
      ...base,
      id: "note-archived",
      title: "Garden fence color red",
      body: "Red paint.",
      status: "archived",
    });

    const reviews = buildNoteReviewResponse(
      [green, blue, duplicate, stale, overdue, archived],
      new Date("2026-12-18T12:00:00.000Z"),
    );
    expect(noteReviewResponseSchema.parse(reviews).counts).toEqual({
      stale: 2,
      duplicate: 1,
      conflict: 1,
      brokenLink: 0,
      total: 4,
    });
    const resolved = buildNoteReviewResponse(
      [green, blue, duplicate],
      new Date("2026-12-18T12:00:00.000Z"),
      new Set(["note-blue:note-green"]),
    );
    expect(resolved.counts).toMatchObject({ conflict: 0, duplicate: 1 });

    const contradiction = noteContradictionSchema.parse({
      id: "contradiction-1",
      status: "open",
      left: noteSummarySchema.parse({ ...green, excerpt: "Sage green paint." }),
      right: noteSummarySchema.parse({ ...blue, excerpt: "Blue paint." }),
      summary: "These notes share a subject but differ.",
      createdAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T12:00:00.000Z",
      resolvedAt: null,
    });
    expect(
      noteContradictionListResponseSchema.parse({ contradictions: [contradiction] }).contradictions,
    ).toHaveLength(1);
    expect(noteContradictionResolveInputSchema.parse({})).toEqual({});
    expect(noteContradictionResolveInputSchema.parse({ archiveNoteId: "note-blue" })).toEqual({
      archiveNoteId: "note-blue",
    });
    expect(noteContradictionResolveInputSchema.parse({ archiveNoteId: null })).toEqual({
      archiveNoteId: null,
    });
    expect(() => noteContradictionResolveInputSchema.parse({ archiveNoteId: "../blue" })).toThrow();

    const inbox = noteInboxItemSchema.parse({
      id: "inbox-1",
      title: "Raw capture",
      body: "Unreviewed.",
      tags: ["home"],
      sourceUrl: null,
      epistemic: null,
      createdAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T12:00:00.000Z",
    });
    expect(inbox.title).toBe("Raw capture");
    expect(
      noteInboxListResponseSchema.parse({
        items: [{ ...inbox, body: undefined, excerpt: "Unreviewed." }],
      }).items[0]?.id,
    ).toBe("inbox-1");
    expect(noteInboxPromoteInputSchema.parse({ tags: [" Reviewed "] }).tags).toEqual(["reviewed"]);
    expect(() => noteInboxItemSchema.parse({ ...inbox, id: "../outside" })).toThrow();
    expect(
      accountExportSchema.parse({
        format: ACCOUNT_EXPORT_FORMAT,
        exportedAt: "2026-12-18T12:00:00.000Z",
        memories: [],
        notes: [green],
        conversations: [],
        auditEvents: [],
      }).noteInbox,
    ).toEqual([]);
  });

  it("builds memory review counts for stale, duplicate, and conflicting entries", () => {
    const base = memoryEntrySchema.parse({
      id: "memory-base",
      scope: "private",
      text: "Bins go out on Tuesday.",
      sourceConversationId: null,
      sourceMessageId: null,
      status: "active",
      confidence: 1,
      reviewBy: "2027-01-01T00:00:00.000Z",
      privacy: "private",
      epistemic: null,
      filePath: "MEMORY.md",
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    });
    const response = buildMemoryReviewResponse(
      [
        base,
        { ...base, id: "memory-duplicate", text: "bins go out on tuesday!" },
        {
          ...base,
          id: "memory-shed-sage",
          text: "The shed door paint is sage green.",
          createdAt: "2026-12-16T10:01:00.000Z",
        },
        {
          ...base,
          id: "memory-shed-navy",
          text: "The shed door paint is navy blue.",
          createdAt: "2026-12-16T10:02:00.000Z",
        },
        {
          ...base,
          id: "memory-stale",
          text: "The boiler service is due in March.",
          reviewBy: "2026-12-01T00:00:00.000Z",
          createdAt: "2026-12-16T10:03:00.000Z",
        },
      ],
      new Date("2026-12-16T12:00:00.000Z"),
    );
    expect(response.weekOf).toBe("2026-12-14");
    expect(response.counts).toEqual({ stale: 1, duplicate: 1, conflict: 1, total: 3 });
    expect(response.reviews.map((review) => review.kind)).toEqual([
      "conflict",
      "duplicate",
      "stale",
    ]);
    expect(memoryReviewResponseSchema.parse(response).reviews).toHaveLength(3);
    expect(() =>
      memoryReviewResponseSchema.parse({
        ...response,
        counts: { ...response.counts, total: 4 },
      }),
    ).toThrow();
    expect(buildMemoryReviewResponse([], new Date("2026-12-16T12:00:00.000Z")).counts).toEqual({
      stale: 0,
      duplicate: 0,
      conflict: 0,
      total: 0,
    });
  });

  it("requires a real contradiction and ignores a shared subject alone", () => {
    const base = memoryEntrySchema.parse({
      id: "memory-base",
      scope: "private",
      text: "Talon mentions a topic.",
      sourceConversationId: null,
      sourceMessageId: null,
      status: "active",
      confidence: 1,
      reviewBy: "2027-01-01T00:00:00.000Z",
      privacy: "private",
      epistemic: null,
      filePath: "MEMORY.md",
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    });
    const sharedSubject = Array.from({ length: 60 }, (_, index) => {
      const suffix = `${String.fromCharCode(97 + Math.floor(index / 26))}${String.fromCharCode(97 + (index % 26))}`;
      return {
        ...base,
        id: `memory-talon-${index}`,
        text: `Talon mentions topic${suffix} often.`,
        createdAt: new Date(Date.UTC(2026, 11, 16, 10, index)).toISOString(),
        updatedAt: new Date(Date.UTC(2026, 11, 16, 10, index)).toISOString(),
      };
    });
    const sharedReview = buildMemoryReviewResponse(
      sharedSubject,
      new Date("2026-12-16T12:00:00.000Z"),
    );
    expect(sharedReview.counts.conflict).toBe(0);
    expect(sharedReview.counts.duplicate).toBe(0);

    expect(detectMemoryConflict("R Score 34.8", "R Score 34.35")).toContain(
      "Different numeric value",
    );
    expect(detectMemoryConflict("Talon is my girlfriend.", "Talon is my wife.")).toContain(
      "Mutually exclusive",
    );
    expect(
      detectMemoryConflict("The garden shed is locked.", "The garden shed is not locked."),
    ).toContain("Negation");
    expect(
      detectMemoryConflict("Talon's favorite color is blue.", "Talon's MacBook is silver."),
    ).toBeNull();
    expect(
      detectMemoryConflict("Talon's favorite color is blue.", "Talon's favorite food is pizza."),
    ).toBeNull();
    expect(detectMemoryConflict("Talon owns a MacBook.", "Talon owns a Pixel.")).toBeNull();

    const numericLeft = { ...base, id: "memory-score-left", text: "R Score 34.8" };
    const numericRight = {
      ...base,
      id: "memory-score-right",
      text: "R Score 34.35",
      createdAt: "2026-12-16T10:01:00.000Z",
    };
    const flagged = buildMemoryReviewResponse(
      [numericLeft, numericRight],
      new Date("2026-12-16T12:00:00.000Z"),
    );
    expect(flagged.counts.conflict).toBe(1);
    expect(flagged.reviews[0]?.reason).toContain("Different numeric value");
    const pairId = memoryConflictPairId(numericLeft.id, numericRight.id);
    const dismissed = buildMemoryReviewResponse(
      [numericLeft, numericRight],
      new Date("2026-12-16T12:00:00.000Z"),
      new Map([[pairId, memoryConflictFingerprint(numericLeft.text, numericRight.text)]]),
    );
    expect(dismissed.counts.conflict).toBe(0);
  });

  it("scores RC3 conflicts, negations, structured fields, and unflagged similarity", () => {
    const seven = scoreMemoryConflict(
      "Talon's test favorite number is 7.",
      "Talon's test favorite number is 9.",
    );
    expect(seven).toEqual({
      score: 0.95,
      flagged: true,
      reason: "Different numeric value for the same field: 7 vs 9.",
    });
    expect(
      scoreMemoryConflict(
        "Talon's test favorite number is 9.",
        "Talon's test favorite number is 7.",
      ),
    ).toMatchObject({ flagged: true, score: 0.95 });
    expect(
      scoreMemoryConflict(
        "Talon's test favorite number is 7.",
        "Talon's test favorite number is 7.0",
      ),
    ).toMatchObject({ flagged: false, score: expect.any(Number) });
    expect(
      scoreMemoryConflict("Talon's favorite number is -7.", "Talon's favorite number is 7."),
    ).toMatchObject({
      flagged: true,
      reason: "Different numeric value for the same field: -7 vs 7.",
    });

    const inference = scoreMemoryConflict(
      "Talon uses Flyx as his main LLM inference engine.",
      "Talon does not use Flyx for local LLM inference.",
    );
    expect(inference).toEqual({
      score: 1,
      flagged: true,
      reason: "Negation differs for the same use of flyx.",
    });
    expect(
      scoreMemoryConflict(
        "Talon does not use Flyx for local LLM inference.",
        "Talon uses Flyx as his main LLM inference engine.",
      ),
    ).toMatchObject({ flagged: true, score: 1 });
    expect(
      scoreMemoryConflict(
        "Talon uses Flyx as his main LLM inference engine.",
        "Talon does not use Other for local LLM inference.",
      ).flagged,
    ).toBe(false);
    expect(
      scoreMemoryConflict(
        "Talon uses Flyx.",
        "Talon does not use Flyx as his main LLM inference engine.",
      ).flagged,
    ).toBe(false);
    expect(
      scoreMemoryConflict(
        "Talon uses Flyx for local inference.",
        "Talon does not use Flyx for cloud inference.",
      ).flagged,
    ).toBe(false);
    expect(
      scoreMemoryConflict(
        "Talon uses Flyx as a local tool.",
        "Talon does not use Flyx for a local tool.",
      ).flagged,
    ).toBe(true);
    expect(
      scoreMemoryConflict("Talon uses Flyx as his tool.", "Talon does not use Flyx.").flagged,
    ).toBe(true);

    expect(scoreMemoryConflict("I can't drive.", "I drive.")).toMatchObject({
      flagged: true,
      score: 1,
      reason: "Negation differs for the same statement.",
    });
    expect(scoreMemoryConflict("I won't drive.", "I do drive.").flagged).toBe(false);
    expect(scoreMemoryConflict("not only likes tea", "likes tea").flagged).toBe(false);

    const field = scoreMemoryConflict("Favorite color: blue.", "Favorite color: red.");
    expect(field).toEqual({
      score: 0.85,
      flagged: true,
      reason: 'Different value for the same field: "blue" vs "red".',
    });
    expect(
      scoreMemoryConflict("Talon's favorite color is blue.", "Talon's favorite color is red.")
        .reason,
    ).toBe('Different value for the same field: "blue" vs "red".');
    expect(
      scoreMemoryConflict("Talon's favorite color is blue.", "Alex's favorite color is red.")
        .flagged,
    ).toBe(false);
    expect(scoreMemoryConflict("Favorite color: not blue.", "Favorite color: red.").flagged).toBe(
      false,
    );
    expect(
      scoreMemoryConflict("Favorite color: blue.", "Favorite color: red and also green.").flagged,
    ).toBe(false);

    const similar = scoreMemoryConflict("Talon likes blue tea.", "Talon likes blue coffee.");
    expect(similar.flagged).toBe(false);
    expect(similar.score).toBeGreaterThan(0);
    expect(similar.score).toBeLessThanOrEqual(0.49);
    expect(similar.reason).toBe("No contradiction signal for the same field or action.");
    expect(scoreMemoryConflict("", "")).toEqual({
      score: 0,
      flagged: false,
      reason: "No comparable statement text.",
    });
    expect(scoreMemoryConflict("Likes tea.", "likes tea!")).toEqual({
      score: 0,
      flagged: false,
      reason: "Normalized statements are identical.",
    });
    const longLeft = `Favorite: ${"averyveryverylongtoken ".repeat(30)}blue`;
    const longRight = `Favorite: ${"averyveryverylongtoken ".repeat(30)}red`;
    expect(scoreMemoryConflict(longLeft, longRight).reason.length).toBeLessThanOrEqual(300);
  });

  it("requires a reason on conflict review records", () => {
    const entry = memoryEntrySchema.parse({
      id: "memory-1",
      scope: "private",
      text: "Likes tea.",
      sourceConversationId: null,
      sourceMessageId: null,
      status: "active",
      confidence: 1,
      reviewBy: null,
      privacy: "private",
      epistemic: null,
      filePath: "MEMORY.md",
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    });
    expect(() =>
      memoryReviewSchema.parse({
        id: "conflict:memory-1:memory-2",
        kind: "conflict",
        memories: [entry, { ...entry, id: "memory-2" }],
        summary: "These memories contradict each other.",
      }),
    ).toThrow();
    expect(
      memoryReviewSchema.parse({
        id: "duplicate:memory-1:memory-2",
        kind: "duplicate",
        memories: [entry],
        summary: "Duplicate.",
      }).kind,
    ).toBe("duplicate");
  });

  it("validates citation URLs", () => {
    const base = { id: "source-1", index: 1, kind: "web", title: "Example" } as const;
    expect(citationSchema.parse({ ...base, url: "https://example.com" }).url).toBe(
      "https://example.com",
    );
    expect(() => citationSchema.parse({ ...base, url: "javascript:alert(1)" })).toThrow();
    expect(() => citationSchema.parse({ ...base, url: "data:text/html,hi" })).toThrow();
  });

  it("parses note proposal snapshots stored in changes", () => {
    const snapshot = noteProposalSnapshotSchema.parse({
      title: "Garden plan",
      body: "Paint the fence.",
      tags: ["garden"],
      status: "active",
      epistemic: null,
      reviewBy: null,
    });
    const changes = noteProposalChangesSchema.parse({
      changedFields: ["body"],
      snapshot,
    });
    expect(changes.snapshot).toEqual(snapshot);
    expect(
      noteProposalChangesSchema.parse({ changedFields: [], noteStatus: "archived" }).snapshot,
    ).toBeUndefined();
    expect(() => noteProposalSnapshotSchema.parse({ ...snapshot, status: "deleted" })).toThrow();
  });
});
