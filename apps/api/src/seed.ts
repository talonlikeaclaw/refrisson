import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  type Citation,
  demoConversation,
  type MemoryEntry,
  memorySource,
  type Note,
  noteInboxItemSchema,
  webSource,
} from "@refrisson/shared";
import { eq, or } from "drizzle-orm";
import type { AppDatabase } from "./db/index.js";
import {
  auditEvents,
  conversations,
  invites,
  messageSources,
  messages,
  noteInbox,
  recoveryCodes,
  userSettings,
  users,
} from "./db/schema.js";
import { MEMORY_FILE_PATH, serializeMemoryFile, syncMemoryIndex } from "./memory.js";
import { serializeNoteFile, syncNoteIndex } from "./notes.js";
import { createRecoveryCode } from "./recovery-codes.js";
import {
  ensureAccountVault,
  ensureVaultRoot,
  removeAccountVault,
  writeVaultFile,
} from "./vault.js";

export const DEMO_EMAIL = "demo@refrisson.local";
export const DEMO_NAME = "Demo Account";

export interface SeedDemoOptions {
  db: AppDatabase;
  vaultRoot: string;
  secret: string;
  now?: Date;
}

export interface SeedDemoResult {
  userId: string;
  email: string;
  name: string;
  recoveryCode: string;
  conversations: number;
  memories: number;
  notes: number;
  inboxItems: number;
}

export function assertDemoSeedAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if ((env.NODE_ENV ?? "development") === "production" && env.ENABLE_DEMO !== "true") {
    throw new Error(
      "Demo seeding is disabled in production. Set ENABLE_DEMO=true to seed a demo account.",
    );
  }
}

export async function seedDemoData(options: SeedDemoOptions): Promise<SeedDemoResult> {
  const { db, vaultRoot, secret } = options;
  const at = options.now ?? new Date();
  const timestamp = at.getTime();
  const iso = (offsetMs: number) => new Date(timestamp + offsetMs).toISOString();
  const date = (offsetMs: number) => new Date(timestamp + offsetMs);
  const DAY_MS = 24 * 60 * 60 * 1000;

  await ensureVaultRoot(vaultRoot);

  const existing = db.select({ id: users.id }).from(users).where(eq(users.email, DEMO_EMAIL)).get();
  if (existing) {
    await removeAccountVault(vaultRoot, existing.id);
    db.transaction((tx) => {
      tx.delete(auditEvents).where(eq(auditEvents.userId, existing.id)).run();
      tx.delete(invites)
        .where(or(eq(invites.createdByUserId, existing.id), eq(invites.usedByUserId, existing.id)))
        .run();
      tx.delete(users).where(eq(users.id, existing.id)).run();
    });
  }

  const userId = randomUUID();
  const recovery = await createRecoveryCode(secret);

  const gardenConversationId = randomUUID();
  const pinnedConversationId = randomUUID();
  const demoUserMessageId = "demo-message-user";
  const demoAssistantMessageId = "demo-message-assistant";
  const secondUserMessageId = randomUUID();
  const secondAssistantMessageId = randomUUID();

  const firstConversationTime = date(-2 * 60 * 60 * 1000);
  const secondConversationTime = date(-DAY_MS);
  const demoMessages = demoConversation.messages;
  const demoUserMessage = demoMessages[0];
  const demoAssistantMessage = demoMessages[1];
  const demoCitations = demoAssistantMessage?.citations ?? [webSource, memorySource];

  const memoryEntries: MemoryEntry[] = [
    {
      id: "demo-memory-fence-paint",
      scope: "private",
      text: "The garden fence paint is sage green.",
      sourceConversationId: gardenConversationId,
      sourceMessageId: demoAssistantMessageId,
      status: "active",
      confidence: 1,
      reviewBy: iso(180 * DAY_MS),
      privacy: "private",
      epistemic: "verified",
      filePath: MEMORY_FILE_PATH,
      createdAt: iso(-5 * DAY_MS),
      updatedAt: iso(-5 * DAY_MS),
    },
    {
      id: "demo-memory-oat-milk",
      scope: "private",
      text: "Prefers oat milk in coffee.",
      sourceConversationId: null,
      sourceMessageId: null,
      status: "active",
      confidence: 0.9,
      reviewBy: iso(90 * DAY_MS),
      privacy: "private",
      epistemic: "verified",
      filePath: MEMORY_FILE_PATH,
      createdAt: iso(-3 * DAY_MS),
      updatedAt: iso(-3 * DAY_MS),
    },
    {
      id: "demo-memory-fence-saturday",
      scope: "private",
      text: "Plans to paint the garden fence on Saturday morning.",
      sourceConversationId: gardenConversationId,
      sourceMessageId: demoUserMessageId,
      status: "active",
      confidence: 0.8,
      reviewBy: iso(-2 * DAY_MS),
      privacy: "private",
      epistemic: "assumption",
      filePath: MEMORY_FILE_PATH,
      createdAt: iso(-6 * DAY_MS),
      updatedAt: iso(-6 * DAY_MS),
    },
  ];

  const notes: Note[] = [
    {
      id: "demo-note-garden-plan",
      title: "Garden plan",
      body: [
        "# Garden plan",
        "",
        "- Fence: sage green paint, two coats.",
        "- Beds: add compost before spring.",
        "- Herbs: basil, mint, and parsley near the kitchen door.",
        "",
        "## Weekend tasks",
        "",
        "1. Sand the fence.",
        "2. Paint one coat.",
        "3. Cut back the lavender.",
      ].join("\n"),
      tags: ["garden", "home"],
      sourceUrl: null,
      sourceMessageId: secondAssistantMessageId,
      epistemic: "verified",
      status: "active",
      reviewBy: iso(30 * DAY_MS),
      createdAt: iso(-4 * DAY_MS),
      updatedAt: iso(-DAY_MS),
    },
    {
      id: "demo-note-reading-list",
      title: "Reading list",
      body: [
        "Books for the next quiet weekend:",
        "",
        "- The Overstory",
        "- Braiding Sweetgrass",
        "- A Psalm for the Wild-Built",
      ].join("\n"),
      tags: ["reading"],
      sourceUrl: null,
      sourceMessageId: secondAssistantMessageId,
      epistemic: "opinion",
      status: "active",
      reviewBy: iso(60 * DAY_MS),
      createdAt: iso(-8 * DAY_MS),
      updatedAt: iso(-8 * DAY_MS),
    },
  ];

  const inboxItem = noteInboxItemSchema.parse({
    id: "demo-inbox-compost-guide",
    title: "Compost guide capture",
    body: [
      "A captured reference for the garden beds.",
      "",
      "- Mix one part green material with two parts brown material.",
      "- Turn the pile every two weeks.",
      "- Keep the compost as damp as a wrung-out sponge.",
    ].join("\n"),
    tags: ["garden", "capture"],
    sourceUrl: "https://example.com/compost-guide",
    epistemic: null,
    createdAt: iso(-DAY_MS),
    updatedAt: iso(-DAY_MS),
  });

  db.transaction((tx) => {
    tx.insert(users)
      .values({
        id: userId,
        name: DEMO_NAME,
        email: DEMO_EMAIL,
        emailVerified: true,
        image: null,
        createdAt: at,
        updatedAt: at,
      })
      .run();
    tx.insert(userSettings)
      .values({
        userId,
        timezone: "UTC",
        defaultProvider: null,
        defaultModel: null,
        thinkingLevel: null,
        notificationsEnabled: false,
        notifyReplies: true,
        notifyMemoryReview: true,
        notifyWeeklyDigest: true,
        createdAt: at,
        updatedAt: at,
      })
      .run();
    tx.insert(recoveryCodes)
      .values({
        id: randomUUID(),
        userId,
        codeHash: recovery.hash,
        usedAt: null,
        createdAt: at,
      })
      .run();
    tx.insert(conversations)
      .values([
        {
          id: gardenConversationId,
          userId,
          spaceId: null,
          title: demoConversation.title,
          incognito: false,
          provider: "demo",
          model: "demo-model",
          thinkingLevel: null,
          contextTokens: 1200,
          contextWindow: 32000,
          summary: null,
          summaryThroughSequence: null,
          pinnedAt: null,
          archivedAt: null,
          createdAt: firstConversationTime,
          updatedAt: firstConversationTime,
        },
        {
          id: pinnedConversationId,
          userId,
          spaceId: null,
          title: "Garden plan notes",
          incognito: false,
          provider: "demo",
          model: "demo-model",
          thinkingLevel: null,
          contextTokens: 800,
          contextWindow: 32000,
          summary: null,
          summaryThroughSequence: null,
          pinnedAt: date(-60 * 60 * 1000),
          archivedAt: null,
          createdAt: secondConversationTime,
          updatedAt: secondConversationTime,
        },
      ])
      .run();
    tx.insert(messages)
      .values([
        {
          id: demoUserMessageId,
          conversationId: gardenConversationId,
          userId,
          spaceId: null,
          role: "user",
          content:
            demoUserMessage?.text ?? "Will it rain on Saturday? I want to paint the garden fence.",
          status: "complete",
          model: null,
          feedback: null,
          sequence: 1,
          createdAt: firstConversationTime,
          updatedAt: firstConversationTime,
        },
        {
          id: demoAssistantMessageId,
          conversationId: gardenConversationId,
          userId,
          spaceId: null,
          role: "assistant",
          content:
            demoAssistantMessage?.text ??
            "Saturday looks dry until early afternoon, then light rain arrives around 2 pm [1]. You saved sage green paint for the garden fence [2].",
          status: "complete",
          model: "demo-model",
          feedback: null,
          sequence: 2,
          createdAt: date(-2 * 60 * 60 * 1000 + 4000),
          updatedAt: date(-2 * 60 * 60 * 1000 + 4000),
        },
        {
          id: secondUserMessageId,
          conversationId: pinnedConversationId,
          userId,
          spaceId: null,
          role: "user",
          content: "What is on my garden plan for the fence?",
          status: "complete",
          model: null,
          feedback: null,
          sequence: 1,
          createdAt: secondConversationTime,
          updatedAt: secondConversationTime,
        },
        {
          id: secondAssistantMessageId,
          conversationId: pinnedConversationId,
          userId,
          spaceId: null,
          role: "assistant",
          content:
            "Your garden plan lists the fence section and the sage green paint [1]. You can review the weekend tasks in the note.",
          status: "complete",
          model: "demo-model",
          feedback: "helpful",
          sequence: 2,
          createdAt: date(-DAY_MS + 4000),
          updatedAt: date(-DAY_MS + 4000),
        },
      ])
      .run();
    tx.insert(messageSources)
      .values([
        ...demoCitations.map((citation: Citation) => ({
          id: randomUUID(),
          messageId: demoAssistantMessageId,
          userId,
          spaceId: null,
          position: citation.index,
          kind: citation.kind,
          refId: citation.id,
          title: citation.title,
          meta: citation.meta ?? null,
          snippet: citation.snippet ?? null,
          quote: citation.quote ?? null,
          url: citation.url ?? null,
          createdAt: date(-2 * 60 * 60 * 1000 + 4000),
        })),
        {
          id: randomUUID(),
          messageId: secondAssistantMessageId,
          userId,
          spaceId: null,
          position: 1,
          kind: "note",
          refId: "demo-note-garden-plan",
          title: "Garden plan",
          meta: null,
          snippet: "Fence: sage green paint, two coats.",
          quote: null,
          url: null,
          createdAt: date(-DAY_MS + 4000),
        },
      ])
      .run();
    tx.insert(noteInbox)
      .values({
        id: inboxItem.id,
        userId,
        spaceId: null,
        title: inboxItem.title,
        body: inboxItem.body,
        tagsJson: JSON.stringify(inboxItem.tags),
        sourceUrl: inboxItem.sourceUrl,
        epistemic: inboxItem.epistemic,
        createdAt: new Date(inboxItem.createdAt),
        updatedAt: new Date(inboxItem.updatedAt),
      })
      .run();
  });

  await ensureAccountVault(vaultRoot, userId);
  await writeVaultFile(vaultRoot, userId, MEMORY_FILE_PATH, serializeMemoryFile(memoryEntries));
  for (const note of notes) {
    await writeVaultFile(
      vaultRoot,
      userId,
      path.join("notes", `${note.id}.md`),
      serializeNoteFile(note),
    );
  }
  syncMemoryIndex(db, userId, memoryEntries);
  syncNoteIndex(db, userId, notes);

  return {
    userId,
    email: DEMO_EMAIL,
    name: DEMO_NAME,
    recoveryCode: recovery.code,
    conversations: 2,
    memories: memoryEntries.length,
    notes: notes.length,
    inboxItems: 1,
  };
}
