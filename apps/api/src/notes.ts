import { randomUUID } from "node:crypto";
import { lstat, readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import {
  type Note,
  noteCreateInputSchema,
  noteDeleteResponseSchema,
  noteExcerpt,
  noteIdSchema,
  noteListQuerySchema,
  noteListResponseSchema,
  noteSchema,
  noteSummarySchema,
  noteUpdateInputSchema,
} from "@refrisson/shared";
import { and, eq, notInArray } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { AppDatabase } from "./db/index.js";
import { notes as notesTable } from "./db/schema.js";
import { createKeyedMutex } from "./lock.js";
import { ensureAccountVault, writeVaultFile } from "./vault.js";

export const NOTE_FORMAT = "refrisson-note-v1";
const NOTE_FILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.md$/;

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
        sourceUrl: null,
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
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  });
}

export interface NoteRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  vaultRoot: string;
  trustedOrigins: string[];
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

export function registerNoteRoutes(app: Hono, options: NoteRoutesOptions): void {
  const now = options.now ?? (() => new Date());
  const withUserLock = createKeyedMutex<string>();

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
        if (title === current.title && noteBody === current.body && tags === current.tags) {
          return c.json(current, 200);
        }

        const updated = noteSchema.parse({
          ...current,
          title,
          body: noteBody,
          tags,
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
