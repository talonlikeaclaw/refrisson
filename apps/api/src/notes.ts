import { randomUUID } from "node:crypto";
import { lstat, readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import {
  NOTE_BODY_MAX_CHARS,
  type Note,
  noteCreateInputSchema,
  noteDeleteResponseSchema,
  noteDraftRequestSchema,
  noteDraftResponseSchema,
  noteExcerpt,
  noteIdSchema,
  noteIngestInputSchema,
  noteListQuerySchema,
  noteListResponseSchema,
  noteProposalAcceptInputSchema,
  noteProposalAcceptResponseSchema,
  noteProposalDismissResponseSchema,
  noteProposalListResponseSchema,
  noteProposalStatusSchema,
  noteSchema,
  noteSourceUrlSchema,
  noteSummarySchema,
  noteUpdateInputSchema,
} from "@refrisson/shared";
import { and, desc, eq, notInArray } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { CredentialConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { auditEvents, noteProposals, notes as notesTable } from "./db/schema.js";
import { createKeyedMutex } from "./lock.js";
import { curateCapturedPage, draftChatNote, noteTitleFromText } from "./note-curation.js";
import { type ExtractedPageContent, extractPageContent } from "./page-extract.js";
import { SafeFetchError, type SafeFetchResult, safeFetch } from "./safe-fetch.js";
import { ensureAccountVault, writeVaultFile } from "./vault.js";
import type { PageFetcher } from "./web-tools.js";

export const NOTE_FORMAT = "refrisson-note-v1";
const NOTE_FILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.md$/;

function fetchErrorStatus(error: SafeFetchError): 400 | 502 | 504 {
  if (error.code === "TIMEOUT") return 504;
  if (
    error.code === "INVALID_URL" ||
    error.code === "BLOCKED_HOST" ||
    error.code === "BLOCKED_ADDRESS" ||
    error.code === "DNS_FAILED" ||
    error.code === "UNSUPPORTED_CONTENT_TYPE"
  ) {
    return 400;
  }
  return 502;
}

function hasUnbalancedFence(markdown: string): boolean {
  return (markdown.match(/```/g)?.length ?? 0) % 2 === 1;
}

function restoreArchivedLinks(markdown: string): string {
  return markdown
    .replace(/https:\/\/web\.archive\.org\/web\/\d+(?:[a-z]+_)?\//g, "")
    .replace(/\(\/web\/\d+(?:[a-z]+_)?\//g, "(");
}

async function extractViaArchive(
  fetchPage: PageFetcher,
  originalUrl: string,
  signal: AbortSignal,
): Promise<ExtractedPageContent | null> {
  const timestamps = [undefined, 2, 4, 6].map((yearsAgo) =>
    yearsAgo === undefined
      ? undefined
      : new Date(Date.now() - yearsAgo * 365 * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10)
          .replaceAll("-", ""),
  );
  let best: ExtractedPageContent | null = null;
  for (const timestamp of timestamps) {
    try {
      const availabilityUrl = `https://archive.org/wayback/available?url=${encodeURIComponent(originalUrl)}${timestamp ? `&timestamp=${timestamp}` : ""}`;
      const availability = await fetchPage(availabilityUrl, { signal });
      if (availability.status < 200 || availability.status >= 300) continue;
      const parsed: unknown = JSON.parse(availability.body);
      if (!parsed || typeof parsed !== "object" || !("archived_snapshots" in parsed)) continue;
      const snapshots = parsed.archived_snapshots;
      if (!snapshots || typeof snapshots !== "object" || !("closest" in snapshots)) continue;
      const closest = snapshots.closest;
      if (!closest || typeof closest !== "object" || !("url" in closest)) continue;
      if (typeof closest.url !== "string" || closest.url.length === 0) continue;
      const snapshotUrl = closest.url.replace(/^http:\/\//, "https://");
      const snapshot = await fetchPage(snapshotUrl, { signal });
      if (snapshot.status < 200 || snapshot.status >= 300) continue;
      const extracted = extractPageContent(
        snapshot.body,
        snapshot.contentType,
        NOTE_BODY_MAX_CHARS,
      );
      if (extracted.markdown.length === 0) continue;
      const restored: ExtractedPageContent = {
        title: extracted.title,
        markdown: restoreArchivedLinks(extracted.markdown),
        text: restoreArchivedLinks(extracted.text),
      };
      if (!best || restored.markdown.length > best.markdown.length) best = restored;
      if (restored.markdown.length >= 8000 && !hasUnbalancedFence(restored.markdown)) break;
    } catch {
      // Try the next snapshot.
    }
  }
  return best;
}

export class NoteFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoteFileError";
  }
}

function noteRelativePath(noteId: string): string {
  const parsedId = noteIdSchema.safeParse(noteId);
  if (!parsedId.success) throw new NoteFileError("Note ID is invalid");
  return path.join("notes", `${parsedId.data}.md`);
}

export function serializeNoteFile(note: Note): string {
  const parsed = noteSchema.parse(note);
  const header = [
    "---",
    `format: ${NOTE_FORMAT}`,
    `id: ${parsed.id}`,
    `title: ${parsed.title}`,
    `tags: ${parsed.tags.join(", ")}`,
    `source_url: ${parsed.sourceUrl ?? ""}`,
    `epistemic: ${parsed.epistemic ?? ""}`,
    `created_at: ${parsed.createdAt}`,
    `updated_at: ${parsed.updatedAt}`,
    "---",
  ].join("\n");
  return `${header}\n\n${parsed.body}`;
}

export function parseNoteFile(content: string, expectedId?: string): Note {
  if (content.trim().length === 0) throw new NoteFileError("Note file is empty");
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") throw new NoteFileError("Note frontmatter is missing");
  const closeIndex = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (closeIndex < 1) throw new NoteFileError("Note frontmatter is not closed");

  const fields = new Map<string, string>();
  for (const line of lines.slice(1, closeIndex)) {
    if (line.trim().length === 0) continue;
    const separator = line.indexOf(":");
    if (separator < 1) throw new NoteFileError("Note frontmatter row is invalid");
    const key = line.slice(0, separator).trim();
    if (fields.has(key)) throw new NoteFileError("Note frontmatter has a duplicate field");
    fields.set(key, line.slice(separator + 1).trim());
  }
  if (fields.get("format") !== NOTE_FORMAT) {
    throw new NoteFileError("Note file format is not supported");
  }

  const bodyLines = lines.slice(closeIndex + 1);
  if (bodyLines[0] === "") bodyLines.shift();
  const tagsText = fields.get("tags") ?? "";
  const tags = tagsText
    ? tagsText
        .split(",")
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0)
    : [];
  const parsed = noteSchema.safeParse({
    id: fields.get("id"),
    title: fields.get("title"),
    body: bodyLines.join("\n"),
    tags,
    sourceUrl: fields.get("source_url") || null,
    epistemic: fields.get("epistemic") || null,
    createdAt: fields.get("created_at"),
    updatedAt: fields.get("updated_at"),
  });
  if (!parsed.success) throw new NoteFileError("Note file is invalid");
  if (expectedId !== undefined && parsed.data.id !== expectedId) {
    throw new NoteFileError("Note file ID does not match file name");
  }
  return parsed.data;
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function readNotes(vaultRoot: string, userId: string): Promise<Note[]> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const directory = path.join(vault, "notes");
  const entries = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && NOTE_FILE_NAME_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const notes: Note[] = [];
  for (const name of entries) {
    const content = await readFile(path.join(directory, name), "utf8");
    notes.push(parseNoteFile(content, name.slice(0, -3)));
  }
  return notes;
}

export async function readNote(
  vaultRoot: string,
  userId: string,
  noteId: string,
): Promise<Note | null> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const relativePath = noteRelativePath(noteId);
  const target = path.join(vault, relativePath);
  try {
    const stat = await lstat(target);
    if (stat.isSymbolicLink()) throw new NoteFileError("Note file is a symlink");
    if (!stat.isFile()) throw new NoteFileError("Note path is not a file");
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  const content = await readFile(target, "utf8");
  return parseNoteFile(content, noteId);
}

export async function writeNoteFile(vaultRoot: string, userId: string, note: Note): Promise<void> {
  await writeVaultFile(vaultRoot, userId, noteRelativePath(note.id), serializeNoteFile(note));
}

export async function removeNoteFile(
  vaultRoot: string,
  userId: string,
  noteId: string,
): Promise<void> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  const target = path.join(vault, noteRelativePath(noteId));
  try {
    const stat = await lstat(target);
    if (stat.isSymbolicLink()) throw new NoteFileError("Note file is a symlink");
    if (!stat.isFile()) throw new NoteFileError("Note path is not a file");
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  await unlink(target);
}

export function syncNoteIndex(db: AppDatabase, userId: string, notes: readonly Note[]): void {
  db.transaction((tx) => {
    const ids = notes.map((note) => note.id);
    if (ids.length === 0) {
      tx.delete(notesTable).where(eq(notesTable.userId, userId)).run();
      return;
    }
    tx.delete(notesTable)
      .where(and(eq(notesTable.userId, userId), notInArray(notesTable.id, ids)))
      .run();
    for (const note of notes) {
      const values = {
        id: note.id,
        userId,
        spaceId: null,
        title: note.title,
        body: note.body,
        tagsJson: JSON.stringify(note.tags),
        sourceUrl: note.sourceUrl,
        epistemic: note.epistemic,
        createdAt: new Date(note.createdAt),
        updatedAt: new Date(note.updatedAt),
      };
      tx.insert(notesTable)
        .values(values)
        .onConflictDoUpdate({ target: notesTable.id, set: values })
        .run();
    }
  });
}

export async function rebuildNoteIndex(
  db: AppDatabase,
  vaultRoot: string,
  userId: string,
): Promise<Note[]> {
  const notes = await readNotes(vaultRoot, userId);
  syncNoteIndex(db, userId, notes);
  return notes;
}

function noteSummary(note: Note) {
  return noteSummarySchema.parse({
    id: note.id,
    title: note.title,
    tags: note.tags,
    excerpt: noteExcerpt(note.body),
    epistemic: note.epistemic,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  });
}

export interface NoteRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  credentialConfig: CredentialConfig;
  vaultRoot: string;
  trustedOrigins: string[];
  fetchPage?: PageFetcher;
  now?: () => Date;
}

function hasTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

function errorResponse(c: Context, error: unknown): Response {
  if (error instanceof NoteFileError) {
    return c.json({ error: error.message, code: "NOTE_FILE_INVALID" }, 500);
  }
  return c.json({ error: "Note request failed" }, 500);
}

export const noteUserLock = createKeyedMutex<string>();

export function registerNoteRoutes(app: Hono, options: NoteRoutesOptions): void {
  const now = options.now ?? (() => new Date());
  const withUserLock = noteUserLock;
  const fetchPage: PageFetcher =
    options.fetchPage ?? ((url, fetchOptions) => safeFetch(url, { signal: fetchOptions?.signal }));

  function fetchFailureResponse(c: Context, error: unknown): Response {
    if (error instanceof SafeFetchError) {
      return c.json({ error: error.message, code: error.code }, fetchErrorStatus(error));
    }
    return c.json({ error: "URL capture failed", code: "NOTE_INGEST_FAILED" }, 502);
  }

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

  function noteIdFrom(c: Context): string | null {
    const parsed = noteIdSchema.safeParse(c.req.param("id"));
    return parsed.success ? parsed.data : null;
  }

  function ownershipError(c: Context, userId: string, noteId: string): Response | null {
    const indexed = options.db
      .select({ userId: notesTable.userId })
      .from(notesTable)
      .where(eq(notesTable.id, noteId))
      .get();
    if (indexed && indexed.userId !== userId) {
      return c.json({ error: "Forbidden" }, 403);
    }
    return null;
  }

  type NoteProposalRow = typeof noteProposals.$inferSelect;

  function rowTags(row: NoteProposalRow): string[] {
    try {
      const parsed: unknown = JSON.parse(row.tagsJson);
      return Array.isArray(parsed)
        ? parsed.filter((tag): tag is string => typeof tag === "string")
        : [];
    } catch {
      return [];
    }
  }

  function toStoredNoteProposal(row: NoteProposalRow) {
    return {
      id: row.id,
      title: row.title,
      body: row.body,
      tags: rowTags(row),
      ...(row.reason ? { reason: row.reason } : {}),
      ...(row.sourceMessageId ? { sourceMessageId: row.sourceMessageId } : {}),
      status: noteProposalStatusSchema.parse(row.status),
      createdAt: row.createdAt.toISOString(),
    };
  }

  function findNoteProposal(id: string): NoteProposalRow | undefined {
    return options.db.select().from(noteProposals).where(eq(noteProposals.id, id)).get();
  }

  function proposalOwnershipError(
    c: Context,
    userId: string,
    row: NoteProposalRow | undefined,
  ): Response | null {
    if (!row) return c.json({ error: "Note proposal not found" }, 404);
    if (row.userId !== userId) return c.json({ error: "Forbidden" }, 403);
    return null;
  }

  function writeProposalAudit(userId: string, action: string, proposalId: string): void {
    options.db
      .insert(auditEvents)
      .values({
        id: randomUUID(),
        userId,
        action,
        targetType: "note_proposal",
        targetId: proposalId,
        metadataJson: "{}",
        createdAt: now(),
      })
      .run();
  }

  app.get("/api/notes", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const parsedQuery = noteListQuerySchema.safeParse(c.req.query());
    if (!parsedQuery.success) {
      return c.json(
        {
          error: "Invalid query",
          issues: parsedQuery.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    try {
      const query = parsedQuery.data.q?.toLowerCase();
      const tag = parsedQuery.data.tag;
      const notes = (await readNotes(options.vaultRoot, userId))
        .filter(
          (note) =>
            (!tag || note.tags.includes(tag)) &&
            (!query ||
              note.title.toLowerCase().includes(query) ||
              note.body.toLowerCase().includes(query) ||
              note.tags.some((noteTag) => noteTag.includes(query))),
        )
        .sort(
          (left, right) =>
            right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id),
        );
      return c.json(
        noteListResponseSchema.parse({ notes: notes.map((note) => noteSummary(note)) }),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.get("/api/notes/:id", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const noteId = noteIdFrom(c);
    if (!noteId) return c.json({ error: "Note not found" }, 404);
    const ownership = ownershipError(c, userId, noteId);
    if (ownership) return ownership;

    try {
      const note = await readNote(options.vaultRoot, userId, noteId);
      if (!note) return c.json({ error: "Note not found" }, 404);
      return c.json(noteSchema.parse(note), 200);
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/notes", async (c) => {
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
    const parsed = noteCreateInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    return withUserLock(userId, async () => {
      try {
        const existing = await readNotes(options.vaultRoot, userId);
        const timestamp = now().toISOString();
        const note = noteSchema.parse({
          id: randomUUID(),
          title: parsed.data.title,
          body: parsed.data.body,
          tags: parsed.data.tags,
          epistemic: parsed.data.epistemic,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        await writeNoteFile(options.vaultRoot, userId, note);
        syncNoteIndex(options.db, userId, [...existing, note]);
        return c.json(note, 201);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.get("/api/note-proposals", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const statusParam = c.req.query("status");
    const status = noteProposalStatusSchema.safeParse(statusParam ?? "pending");
    if (!status.success) {
      return c.json({ error: "Invalid query" }, 400);
    }

    try {
      const rows = options.db
        .select()
        .from(noteProposals)
        .where(and(eq(noteProposals.userId, userId), eq(noteProposals.status, status.data)))
        .orderBy(desc(noteProposals.createdAt), desc(noteProposals.id))
        .limit(100)
        .all();
      return c.json(
        noteProposalListResponseSchema.parse({
          proposals: rows.map(toStoredNoteProposal),
        }),
        200,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  });

  app.post("/api/note-proposals/:id/accept", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const proposalId = c.req.param("id");
    if (!proposalId) return c.json({ error: "Note proposal not found" }, 404);

    let body: unknown = {};
    try {
      const text = await c.req.text();
      body = text.trim().length === 0 ? {} : JSON.parse(text);
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteProposalAcceptInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    return withUserLock(userId, async () => {
      const row = findNoteProposal(proposalId);
      const ownership = proposalOwnershipError(c, userId, row);
      if (ownership) return ownership;
      if (!row) return c.json({ error: "Note proposal not found" }, 404);
      if (row.status !== "pending") {
        return c.json(
          { error: "Note proposal already resolved", code: "NOTE_PROPOSAL_RESOLVED" },
          409,
        );
      }

      try {
        const existing = await readNotes(options.vaultRoot, userId);
        const timestamp = now().toISOString();
        const note = noteSchema.parse({
          id: randomUUID(),
          title: parsed.data.title ?? row.title,
          body: parsed.data.body ?? row.body,
          tags: parsed.data.tags ?? rowTags(row),
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        await writeNoteFile(options.vaultRoot, userId, note);
        syncNoteIndex(options.db, userId, [...existing, note]);
        options.db
          .update(noteProposals)
          .set({
            status: "accepted",
            title: note.title,
            body: note.body,
            tagsJson: JSON.stringify(note.tags),
            updatedAt: now(),
          })
          .where(eq(noteProposals.id, row.id))
          .run();
        writeProposalAudit(userId, "note.proposal_accepted", row.id);
        const updated = findNoteProposal(row.id);
        if (!updated) return c.json({ error: "Note proposal not found" }, 404);
        return c.json(
          noteProposalAcceptResponseSchema.parse({
            proposal: toStoredNoteProposal(updated),
            note,
          }),
          200,
        );
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.post("/api/note-proposals/:id/dismiss", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const proposalId = c.req.param("id");
    if (!proposalId) return c.json({ error: "Note proposal not found" }, 404);

    return withUserLock(userId, async () => {
      const row = findNoteProposal(proposalId);
      const ownership = proposalOwnershipError(c, userId, row);
      if (ownership) return ownership;
      if (!row) return c.json({ error: "Note proposal not found" }, 404);
      if (row.status !== "pending") {
        return c.json(
          { error: "Note proposal already resolved", code: "NOTE_PROPOSAL_RESOLVED" },
          409,
        );
      }
      options.db
        .update(noteProposals)
        .set({ status: "dismissed", updatedAt: now() })
        .where(eq(noteProposals.id, row.id))
        .run();
      writeProposalAudit(userId, "note.proposal_dismissed", row.id);
      const updated = findNoteProposal(row.id);
      if (!updated) return c.json({ error: "Note proposal not found" }, 404);
      return c.json(
        noteProposalDismissResponseSchema.parse({ proposal: toStoredNoteProposal(updated) }),
        200,
      );
    });
  });

  app.post("/api/notes/ingest", async (c) => {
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
    const parsed = noteIngestInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    let noteTitle: string;
    let noteBody: string;
    let sourceUrl: string | null = null;
    if (parsed.data.kind === "url") {
      let page: SafeFetchResult;
      try {
        page = await fetchPage(parsed.data.url, { signal: c.req.raw.signal });
      } catch (error) {
        return fetchFailureResponse(c, error);
      }
      if (page.status < 200 || page.status >= 300) {
        return c.json({ error: `Fetch failed with HTTP ${page.status}`, code: "HTTP_ERROR" }, 502);
      }
      const parsedSourceUrl = noteSourceUrlSchema.safeParse(page.url);
      if (!parsedSourceUrl.success) {
        return c.json({ error: "Page URL is invalid", code: "NOTE_INGEST_SOURCE_INVALID" }, 502);
      }
      let extracted = extractPageContent(page.body, page.contentType, NOTE_BODY_MAX_CHARS);
      if (extracted.markdown.length === 0) {
        return c.json(
          {
            error: "No readable text could be extracted from this page",
            code: "NOTE_INGEST_EMPTY",
          },
          422,
        );
      }
      if (extracted.markdown.length < 2000 || hasUnbalancedFence(extracted.markdown)) {
        const archived = await extractViaArchive(fetchPage, parsedSourceUrl.data, c.req.raw.signal);
        if (archived && archived.markdown.length > extracted.markdown.length) {
          extracted = archived;
        }
      }
      const hostname = new URL(parsedSourceUrl.data).hostname;
      const curated = await curateCapturedPage(
        {
          db: options.db,
          credentialConfig: options.credentialConfig,
          vaultRoot: options.vaultRoot,
          userId,
          signal: c.req.raw.signal,
        },
        {
          markdown: extracted.markdown,
          pageTitle: extracted.title,
          sourceUrl: parsedSourceUrl.data,
          hostname,
          requestedTitle: parsed.data.title,
        },
      );
      noteTitle = curated.title;
      noteBody = curated.body;
      sourceUrl = parsedSourceUrl.data;
    } else {
      noteTitle = parsed.data.title ?? noteTitleFromText(parsed.data.text, "Captured note");
      noteBody = parsed.data.text;
    }

    return withUserLock(userId, async () => {
      try {
        const existing = await readNotes(options.vaultRoot, userId);
        const timestamp = now().toISOString();
        const note = noteSchema.parse({
          id: randomUUID(),
          title: noteTitle,
          body: noteBody,
          tags: parsed.data.tags,
          sourceUrl,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        await writeNoteFile(options.vaultRoot, userId, note);
        syncNoteIndex(options.db, userId, [...existing, note]);
        return c.json(note, 201);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.post("/api/notes/draft", async (c) => {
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
    const parsed = noteDraftRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const draft = await draftChatNote(
      {
        db: options.db,
        credentialConfig: options.credentialConfig,
        vaultRoot: options.vaultRoot,
        userId,
        signal: c.req.raw.signal,
      },
      parsed.data.text,
    );
    return c.json(noteDraftResponseSchema.parse(draft), 200);
  });

  app.patch("/api/notes/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const noteId = noteIdFrom(c);
    if (!noteId) return c.json({ error: "Note not found" }, 404);
    const ownership = ownershipError(c, userId, noteId);
    if (ownership) return ownership;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = noteUpdateInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    return withUserLock(userId, async () => {
      try {
        const notes = await readNotes(options.vaultRoot, userId);
        const current = notes.find((note) => note.id === noteId);
        if (!current) return c.json({ error: "Note not found" }, 404);

        const title = parsed.data.title ?? current.title;
        const noteBody = parsed.data.body ?? current.body;
        const tags = parsed.data.tags ?? current.tags;
        const epistemic =
          parsed.data.epistemic === undefined ? current.epistemic : parsed.data.epistemic;
        if (
          title === current.title &&
          noteBody === current.body &&
          tags === current.tags &&
          epistemic === current.epistemic
        ) {
          return c.json(current, 200);
        }

        const updated = noteSchema.parse({
          ...current,
          title,
          body: noteBody,
          tags,
          epistemic,
          updatedAt: now().toISOString(),
        });
        await writeNoteFile(options.vaultRoot, userId, updated);
        syncNoteIndex(
          options.db,
          userId,
          notes.map((note) => (note.id === noteId ? updated : note)),
        );
        return c.json(updated, 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });

  app.delete("/api/notes/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const noteId = noteIdFrom(c);
    if (!noteId) return c.json({ error: "Note not found" }, 404);
    const ownership = ownershipError(c, userId, noteId);
    if (ownership) return ownership;

    return withUserLock(userId, async () => {
      try {
        const notes = await readNotes(options.vaultRoot, userId);
        const current = notes.find((note) => note.id === noteId);
        if (!current) return c.json({ error: "Note not found" }, 404);
        await removeNoteFile(options.vaultRoot, userId, noteId);
        syncNoteIndex(
          options.db,
          userId,
          notes.filter((note) => note.id !== noteId),
        );
        return c.json(noteDeleteResponseSchema.parse({ ok: true }), 200);
      } catch (error) {
        return errorResponse(c, error);
      }
    });
  });
}
