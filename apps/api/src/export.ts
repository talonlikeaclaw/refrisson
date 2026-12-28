import { randomUUID } from "node:crypto";
import {
  ACCOUNT_EXPORT_FORMAT,
  type AccountExport,
  accountDeleteInputSchema,
  accountDeleteResponseSchema,
  accountExportSchema,
  accountImportInputSchema,
  accountImportResponseSchema,
  conversationModeSchema,
  MEMORY_EXPORT_FORMAT,
  MEMORY_IMPORT_MAX_ENTRIES,
  type MemoryEntry,
  type MemoryImportInput,
  memoryEntrySchema,
  memoryExportSchema,
  memoryImportInputSchema,
  memoryImportResponseSchema,
  type Note,
  type NoteInboxItem,
  noteSchema,
  thinkingLevelSchema,
} from "@refrisson/shared";
import { and, asc, eq, or } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { AppDatabase } from "./db/index.js";
import {
  auditEvents,
  conversations,
  invites,
  messages,
  noteInbox as noteInboxTable,
  users,
} from "./db/schema.js";
import {
  MEMORY_FILE_PATH,
  MemoryFileError,
  memoryUserLock,
  parseMemoryFile,
  readMemories,
  serializeMemoryFile,
  syncMemoryIndex,
} from "./memory.js";
import {
  NoteFileError,
  noteUserLock,
  parseTagsJson,
  readNotes,
  syncNoteContradictions,
  syncNoteIndex,
  writeNoteFile,
} from "./notes.js";
import { removeAccountVault, writeVaultFile } from "./vault.js";
import { WorkspaceError, type WorkspaceService } from "./workspace.js";

export interface ExportRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  vaultRoot: string;
  workspace?: WorkspaceService;
  trustedOrigins: string[];
  cleanupAccountRuntime?: (userId: string) => Promise<void>;
  now?: () => Date;
}

type MemoryImportItem = Extract<MemoryImportInput, { format: "json" }>["memories"][number];

function hasTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

function toIso(value: Date): string {
  return value.toISOString();
}

export function registerExportRoutes(app: Hono, options: ExportRoutesOptions): void {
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

  function errorResponse(c: Context, error: unknown): Response {
    if (error instanceof MemoryFileError || error instanceof NoteFileError) {
      return c.json({ error: "Import file is invalid" }, 400);
    }
    if (error instanceof WorkspaceError) {
      return c.json({ error: error.message, code: error.code }, 400);
    }
    return c.json({ error: "Export request failed" }, 500);
  }

  function writeAudit(
    userId: string | null,
    action: string,
    targetType: string,
    targetId: string | null,
    metadata: Record<string, unknown>,
  ): void {
    options.db
      .insert(auditEvents)
      .values({
        id: randomUUID(),
        userId,
        action,
        targetType,
        targetId,
        metadataJson: JSON.stringify(metadata),
        createdAt: now(),
      })
      .run();
  }

  async function importMemories(
    userId: string,
    items: readonly MemoryImportItem[],
  ): Promise<{ imported: number; skipped: number }> {
    const existing = await readMemories(options.vaultRoot, userId);
    const seen = new Set(existing.map((entry) => entry.text));
    const added: MemoryEntry[] = [];
    let skipped = 0;
    for (const item of items) {
      if (seen.has(item.text)) {
        skipped++;
        continue;
      }
      seen.add(item.text);
      const createdAt = item.createdAt ?? now().toISOString();
      added.push(
        memoryEntrySchema.parse({
          id: randomUUID(),
          scope: "private",
          text: item.text,
          sourceConversationId: null,
          sourceMessageId: null,
          status: item.status,
          confidence: item.confidence,
          reviewBy: item.reviewBy,
          privacy: "private",
          epistemic: item.epistemic,
          filePath: MEMORY_FILE_PATH,
          createdAt,
          updatedAt: createdAt,
        }),
      );
    }
    if (added.length > 0) {
      const next = [...existing, ...added];
      await writeVaultFile(options.vaultRoot, userId, MEMORY_FILE_PATH, serializeMemoryFile(next));
      syncMemoryIndex(options.db, userId, next);
    }
    return { imported: added.length, skipped };
  }

  async function importNotes(
    userId: string,
    incoming: readonly Note[],
  ): Promise<{ imported: number; skipped: number }> {
    const existing = await readNotes(options.vaultRoot, userId);
    const seen = new Set(existing.map((note) => `${note.title}\n${note.body}`));
    const added: Note[] = [];
    let skipped = 0;
    for (const note of incoming) {
      const key = `${note.title}\n${note.body}`;
      if (seen.has(key)) {
        skipped++;
        continue;
      }
      seen.add(key);
      added.push(noteSchema.parse({ ...note, id: randomUUID(), sourceMessageId: null }));
    }
    for (const note of added) {
      await writeNoteFile(options.vaultRoot, userId, note);
    }
    if (added.length > 0) {
      const nextNotes = [...existing, ...added];
      syncNoteIndex(options.db, userId, nextNotes);
      syncNoteContradictions(options.db, userId, nextNotes, now());
    }
    return { imported: added.length, skipped };
  }

  function importNoteInbox(
    userId: string,
    items: readonly NoteInboxItem[],
  ): { imported: number; skipped: number } {
    const existing = options.db
      .select()
      .from(noteInboxTable)
      .where(eq(noteInboxTable.userId, userId))
      .all();
    const seen = new Set(existing.map((row) => `${row.title}\n${row.body}`));
    let imported = 0;
    let skipped = 0;
    for (const item of items) {
      const key = `${item.title}\n${item.body}`;
      if (seen.has(key)) {
        skipped++;
        continue;
      }
      seen.add(key);
      const createdAt = new Date(item.createdAt);
      const updatedAt = new Date(item.updatedAt);
      options.db
        .insert(noteInboxTable)
        .values({
          id: randomUUID(),
          userId,
          spaceId: null,
          title: item.title,
          body: item.body,
          tagsJson: JSON.stringify(item.tags),
          sourceUrl: item.sourceUrl,
          epistemic: item.epistemic,
          createdAt,
          updatedAt,
        })
        .run();
      imported++;
    }
    return { imported, skipped };
  }

  function importConversations(userId: string, archive: AccountExport): number {
    let imported = 0;
    for (const conversation of archive.conversations) {
      const conversationId = randomUUID();
      const createdAt = new Date(conversation.createdAt);
      const conversationMode =
        conversation.mode === "private" ? "chat" : (conversation.mode ?? "act");
      options.db
        .insert(conversations)
        .values({
          id: conversationId,
          userId,
          spaceId: null,
          title: conversation.title,
          incognito: false,
          mode: conversationMode,
          provider: conversation.provider ?? null,
          model: conversation.model ?? null,
          thinkingLevel: conversation.thinkingLevel ?? null,
          pinnedAt: conversation.pinnedAt ? new Date(conversation.pinnedAt) : null,
          archivedAt: conversation.archivedAt ? new Date(conversation.archivedAt) : null,
          createdAt,
          updatedAt: new Date(conversation.updatedAt),
        })
        .run();
      conversation.messages.forEach((message, index) => {
        const messageMode = message.mode === "private" ? null : (message.mode ?? null);
        options.db
          .insert(messages)
          .values({
            id: randomUUID(),
            conversationId,
            userId,
            spaceId: null,
            role: message.role,
            content: message.content,
            status: "complete",
            model: null,
            mode: messageMode,
            thinkingLevel: message.thinkingLevel ?? null,
            searchEnabled: message.controls?.search ?? false,
            fetchEnabled: message.controls?.fetch ?? true,
            memoryEnabled: message.controls?.memory ?? true,
            feedback: message.feedback,
            sequence: index + 1,
            createdAt: new Date(message.createdAt),
            updatedAt: new Date(message.createdAt),
          })
          .run();
      });
      imported++;
    }
    return imported;
  }

  async function buildArchive(
    userId: string,
    memories: MemoryEntry[],
    notes: Note[],
  ): Promise<AccountExport> {
    const conversationRows = options.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.userId, userId), eq(conversations.incognito, false)))
      .orderBy(asc(conversations.createdAt))
      .all();
    const exportedConversations = conversationRows.map((row) => {
      const messageRows = options.db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, row.id))
        .orderBy(asc(messages.sequence), asc(messages.createdAt))
        .all()
        .filter((message) => message.role === "user" || message.role === "assistant");
      const title =
        row.title?.trim() ||
        messageRows
          .find((message) => message.role === "user")
          ?.content.trim()
          .slice(0, 60) ||
        "Conversation";
      const storedMode = conversationModeSchema.safeParse(row.mode).data;
      return {
        title,
        pinnedAt: row.pinnedAt ? toIso(row.pinnedAt) : null,
        archivedAt: row.archivedAt ? toIso(row.archivedAt) : null,
        mode: storedMode && storedMode !== "private" ? storedMode : "chat",
        provider: row.provider,
        model: row.model,
        thinkingLevel: row.thinkingLevel,
        createdAt: toIso(row.createdAt),
        updatedAt: toIso(row.updatedAt),
        messages: messageRows.map((message) => {
          const messageMode = conversationModeSchema.safeParse(message.mode).data;
          return {
            role: message.role as "user" | "assistant",
            content: message.content,
            feedback:
              message.feedback === "helpful" || message.feedback === "not_helpful"
                ? message.feedback
                : null,
            mode: messageMode && messageMode !== "private" ? messageMode : null,
            thinkingLevel: thinkingLevelSchema.safeParse(message.thinkingLevel).data ?? null,
            controls:
              message.role === "user"
                ? {
                    search: message.searchEnabled,
                    fetch: message.fetchEnabled,
                    memory: message.memoryEnabled,
                  }
                : null,
            createdAt: toIso(message.createdAt),
          };
        }),
      };
    });
    const auditRows = options.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.userId, userId))
      .orderBy(asc(auditEvents.createdAt))
      .all();
    const inboxRows = options.db
      .select()
      .from(noteInboxTable)
      .where(eq(noteInboxTable.userId, userId))
      .orderBy(asc(noteInboxTable.createdAt), asc(noteInboxTable.id))
      .all();
    const workspace = options.workspace
      ? await options.workspace.exportWorkspace(userId)
      : { files: [], snapshots: [] };
    return accountExportSchema.parse({
      format: ACCOUNT_EXPORT_FORMAT,
      exportedAt: now().toISOString(),
      memories,
      notes: [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      noteInbox: inboxRows.map((row) => ({
        id: row.id,
        title: row.title,
        body: row.body,
        tags: parseTagsJson(row.tagsJson),
        sourceUrl: row.sourceUrl,
        epistemic: row.epistemic,
        createdAt: toIso(row.createdAt),
        updatedAt: toIso(row.updatedAt),
      })),
      conversations: exportedConversations,
      workspace,
      auditEvents: auditRows.map((row) => ({
        id: row.id,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        metadata: parseAuditMetadata(row.metadataJson),
        createdAt: toIso(row.createdAt),
      })),
    });
  }

  app.get("/api/memories/export", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const format = c.req.query("format") ?? "json";
    if (format !== "json" && format !== "markdown") {
      return c.json({ error: "Invalid format" }, 400);
    }
    try {
      const entries = await readMemories(options.vaultRoot, userId);
      if (format === "markdown") {
        const content = serializeMemoryFile(entries);
        writeAudit(userId, "memory.exported", "memory", null, { format });
        return c.body(content, 200, {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": 'attachment; filename="MEMORY.md"',
        });
      }
      const body = memoryExportSchema.parse({
        format: MEMORY_EXPORT_FORMAT,
        exportedAt: now().toISOString(),
        memories: entries,
      });
      writeAudit(userId, "memory.exported", "memory", null, { format });
      return c.body(`${JSON.stringify(body, null, 2)}\n`, 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="refrisson-memories.json"',
      });
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/memories/import", async (c) => {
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
    const parsed = memoryImportInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }
    return memoryUserLock(userId, async () => {
      try {
        let items: MemoryImportItem[];
        if (parsed.data.format === "markdown") {
          let entries: MemoryEntry[];
          try {
            entries = parseMemoryFile(parsed.data.content);
          } catch {
            return c.json({ error: "Invalid memory file" }, 400);
          }
          if (entries.length > MEMORY_IMPORT_MAX_ENTRIES) {
            return c.json({ error: "Too many memories to import" }, 400);
          }
          items = entries.map((entry) => ({
            text: entry.text,
            status: entry.status,
            confidence: entry.confidence,
            reviewBy: entry.reviewBy,
            epistemic: entry.epistemic,
            createdAt: entry.createdAt,
          }));
        } else {
          items = parsed.data.memories;
        }
        const result = await importMemories(userId, items);
        writeAudit(userId, "memory.imported", "memory", null, result);
        return c.json(memoryImportResponseSchema.parse(result), 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.get("/api/account/export", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    try {
      const [memories, notes] = await Promise.all([
        readMemories(options.vaultRoot, userId),
        readNotes(options.vaultRoot, userId),
      ]);
      const archive = await buildArchive(userId, memories, notes);
      writeAudit(userId, "account.exported", "account", userId, {
        memories: archive.memories.length,
        notes: archive.notes.length,
        conversations: archive.conversations.length,
        workspaceFiles: archive.workspace.files.length,
        workspaceSnapshots: archive.workspace.snapshots.length,
      });
      return c.body(`${JSON.stringify(archive, null, 2)}\n`, 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="refrisson-account-export.json"',
      });
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/account/import", async (c) => {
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
    const parsed = accountImportInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }
    const input = parsed.data;
    return memoryUserLock(userId, async () =>
      noteUserLock(userId, async () => {
        try {
          const memoryItems: MemoryImportItem[] = input.memories.map((entry) => ({
            text: entry.text,
            status: entry.status,
            confidence: entry.confidence,
            reviewBy: entry.reviewBy,
            epistemic: entry.epistemic,
            createdAt: entry.createdAt,
          }));
          const memoryResult = await importMemories(userId, memoryItems);
          const noteResult = await importNotes(userId, input.notes);
          const noteInboxResult = importNoteInbox(userId, input.noteInbox);
          const conversationsImported = importConversations(userId, {
            ...input,
            exportedAt: now().toISOString(),
            auditEvents: [],
          });
          const workspaceResult = options.workspace
            ? await options.workspace.importWorkspace(userId, input.workspace)
            : { filesImported: 0, snapshotsImported: 0 };
          writeAudit(userId, "account.imported", "account", userId, {
            memories: memoryResult,
            notes: noteResult,
            noteInbox: noteInboxResult,
            conversationsImported,
            workspace: workspaceResult,
          });
          return c.json(
            accountImportResponseSchema.parse({
              memories: memoryResult,
              notes: noteResult,
              noteInbox: noteInboxResult,
              conversationsImported,
              workspace: workspaceResult,
            }),
            200,
          );
        } catch (error) {
          return errorResponse(c, error);
        }
      }),
    );
  });

  app.delete("/api/account", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "Unauthorized" }, 401);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = accountDeleteInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const userId = session.user.id;
    const signOut = await options.auth.api.signOut({
      headers: c.req.raw.headers,
      returnHeaders: true,
    });
    try {
      await options.cleanupAccountRuntime?.(userId);
      await memoryUserLock(userId, () =>
        noteUserLock(userId, async () => {
          await options.workspace?.retireAccount(userId);
          const deletedAt = now();
          options.db.transaction((tx) => {
            tx.delete(auditEvents).where(eq(auditEvents.userId, userId)).run();
            tx.delete(invites)
              .where(or(eq(invites.createdByUserId, userId), eq(invites.usedByUserId, userId)))
              .run();
            tx.delete(users).where(eq(users.id, userId)).run();
            tx.insert(auditEvents)
              .values({
                id: randomUUID(),
                userId: null,
                action: "account.deleted",
                targetType: "account",
                targetId: userId,
                metadataJson: "{}",
                createdAt: deletedAt,
              })
              .run();
          });
          await removeAccountVault(options.vaultRoot, userId);
        }),
      );
    } catch {
      return c.json({ error: "Account deletion failed" }, 500);
    }

    for (const cookie of signOut.headers?.getSetCookie() ?? []) {
      c.header("set-cookie", cookie, { append: true });
    }
    return c.json(accountDeleteResponseSchema.parse({ ok: true }), 200);
  });
}

function parseAuditMetadata(metadataJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(metadataJson);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to empty metadata.
  }
  return {};
}
