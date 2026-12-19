import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { noteDeleteResponseSchema, noteListResponseSchema, noteSchema } from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { notes as notesTable } from "./db/schema.js";
import { NoteFileError, parseNoteFile, rebuildNoteIndex, serializeNoteFile } from "./notes.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

function noteFixture(overrides: Record<string, unknown> = {}) {
  return noteSchema.parse({
    id: "note-1",
    title: "Garden plan",
    body: "## Tasks\n\n- Paint the fence",
    tags: ["garden"],
    createdAt: "2026-12-18T12:00:00.000Z",
    updatedAt: "2026-12-18T12:00:00.000Z",
    ...overrides,
  });
}

function notePath(fixture: TwoAccountFixture, account: TestAccount, id: string): string {
  return path.join(fixture.harness.vaultRoot, account.id, "notes", `${id}.md`);
}

function createNote(
  fixture: TwoAccountFixture,
  account: TestAccount,
  body: unknown,
  extra: { origin?: string | null; rawBody?: string } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, "/api/notes", {
    method: "POST",
    body,
    ...extra,
  });
}

function listNotes(
  fixture: TwoAccountFixture,
  account: TestAccount,
  query = "",
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/notes${query}`);
}

function readNoteRequest(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/notes/${id}`);
}

function updateNote(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  body: unknown,
  extra: { origin?: string | null; rawBody?: string } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/notes/${id}`, {
    method: "PATCH",
    body,
    ...extra,
  });
}

function deleteNote(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/notes/${id}`, {
    method: "DELETE",
    ...extra,
  });
}

afterEach(async () => {
  await cleanupHarnesses();
});

describe("note format", () => {
  it("round-trips titles, tags, and bodies with delimiter-like content", () => {
    const note = noteFixture({
      title: "Garden: plan | spring",
      tags: ["garden", "home projects"],
      body: "\n---\n\n- Paint the fence\n- Buy sage green paint\n",
    });
    const file = serializeNoteFile(note);
    expect(file).toContain("format: refrisson-note-v1");
    expect(file).toContain("title: Garden: plan | spring");
    expect(file).toContain("tags: garden, home projects");
    expect(parseNoteFile(file)).toEqual(note);
    expect(parseNoteFile(file, note.id)).toEqual(note);
  });

  it("rejects empty, malformed, unsupported, and mismatched files", () => {
    expect(() => parseNoteFile("")).toThrow(NoteFileError);
    expect(() => parseNoteFile("plain text")).toThrow(NoteFileError);
    expect(() => parseNoteFile("---\nformat: other\n---\n\nBody")).toThrow(
      "format is not supported",
    );
    expect(() =>
      parseNoteFile("---\nformat: refrisson-note-v1\nid: note-1\nid: note-2\n---\n\nBody"),
    ).toThrow("duplicate field");
    const valid = serializeNoteFile(noteFixture());
    expect(() => parseNoteFile(valid, "note-2")).toThrow("does not match file name");
    expect(() =>
      parseNoteFile(
        "---\nformat: refrisson-note-v1\nid: note-1\ntitle: Plan\ntags:\ncreated_at: bad\nupdated_at: 2026-12-18T12:00:00.000Z\n---\n\nBody",
      ),
    ).toThrow("file is invalid");
  });
});

describe("notes API", () => {
  it("creates canonical note files and syncs the derived index", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-18T12:00:00.000Z");

    const response = await createNote(fixture, owner, {
      title: "  Garden\tplan  ",
      body: "## Tasks\r\n\r\n- Paint the fence",
      tags: [" Garden ", "Home", "garden"],
    });
    expect(response.status).toBe(201);
    const note = noteSchema.parse(await response.json());
    expect(note).toMatchObject({
      title: "Garden plan",
      body: "## Tasks\n\n- Paint the fence",
      tags: ["garden", "home"],
      createdAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T12:00:00.000Z",
    });

    const content = await readFile(notePath(fixture, owner, note.id), "utf8");
    expect(content).toContain("format: refrisson-note-v1");
    expect(content).toContain(`id: ${note.id}`);
    expect(content).toContain("title: Garden plan");
    expect(content).toContain("tags: garden, home");
    expect(content).toContain("## Tasks\n\n- Paint the fence");

    const rows = fixture.harness.db.db
      .select()
      .from(notesTable)
      .where(eq(notesTable.userId, owner.id))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: note.id,
      userId: owner.id,
      spaceId: null,
      title: "Garden plan",
      body: "## Tasks\n\n- Paint the fence",
      tagsJson: '["garden","home"]',
      sourceUrl: null,
    });

    const listed = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(listed.notes).toEqual([
      {
        id: note.id,
        title: "Garden plan",
        tags: ["garden", "home"],
        excerpt: "Tasks Paint the fence",
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      },
    ]);
    expect(listed.notes[0]).not.toHaveProperty("body");
  });

  it("lists summaries, searches title body and tags, filters by tag, and sorts by update time", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const base = new Date("2026-12-18T12:00:00.000Z");
    const created: string[] = [];
    for (const [index, input] of [
      {
        title: "Garden plan",
        body: "Paint the fence.",
        tags: ["garden", "spring"],
      },
      {
        title: "Bins schedule",
        body: "Bins go out on Tuesday.",
        tags: ["home"],
      },
      {
        title: "Reading list",
        body: "Notes about **tomatoes**.",
        tags: ["garden"],
      },
    ].entries()) {
      fixture.harness.clock.now = new Date(base.getTime() + index * 60_000);
      const response = await createNote(fixture, owner, input);
      expect(response.status).toBe(201);
      created.push(noteSchema.parse(await response.json()).id);
    }
    const [gardenId, binsId, readingId] = created;
    expect(created).toHaveLength(3);
    if (!gardenId || !binsId || !readingId) throw new Error("Missing note fixture IDs");

    const all = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(all.notes.map((note) => note.id)).toEqual([readingId, binsId, gardenId]);

    fixture.harness.clock.now = new Date(base.getTime() + 10 * 60_000);
    const update = await updateNote(fixture, owner, gardenId, { body: "Paint the fence today." });
    expect(update.status).toBe(200);

    const reordered = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(reordered.notes.map((note) => note.id)).toEqual([gardenId, readingId, binsId]);

    const byTitle = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner, "?q=garden")).json(),
    );
    expect(byTitle.notes.map((note) => note.id).sort()).toEqual([gardenId, readingId].sort());

    const byBody = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner, "?q=TOMATOES")).json(),
    );
    expect(byBody.notes.map((note) => note.id)).toEqual([readingId]);

    const byTag = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner, "?tag=home")).json(),
    );
    expect(byTag.notes.map((note) => note.id)).toEqual([binsId]);

    const combined = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner, "?tag=garden&q=fence")).json(),
    );
    expect(combined.notes.map((note) => note.id)).toEqual([gardenId]);

    expect((await listNotes(fixture, owner, "?q=")).status).toBe(400);
    expect((await listNotes(fixture, owner, "?tag=a,b")).status).toBe(400);
  });

  it("reads one note, updates supplied fields, and preserves omitted fields", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-18T12:00:00.000Z");
    const created = noteSchema.parse(
      await (
        await createNote(fixture, owner, {
          title: "Garden plan",
          body: "Original body",
          tags: ["garden"],
        })
      ).json(),
    );

    const readResponse = await readNoteRequest(fixture, owner, created.id);
    expect(readResponse.status).toBe(200);
    expect(noteSchema.parse(await readResponse.json())).toEqual(created);

    fixture.harness.clock.now = new Date("2026-12-18T13:00:00.000Z");
    const titleUpdate = await updateNote(fixture, owner, created.id, { title: "Garden tasks" });
    expect(titleUpdate.status).toBe(200);
    const renamed = noteSchema.parse(await titleUpdate.json());
    expect(renamed).toMatchObject({
      id: created.id,
      title: "Garden tasks",
      body: "Original body",
      tags: ["garden"],
      createdAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T13:00:00.000Z",
    });

    fixture.harness.clock.now = new Date("2026-12-18T14:00:00.000Z");
    const bodyUpdate = await updateNote(fixture, owner, created.id, {
      body: "Updated **Markdown** body",
      tags: ["garden", "Spring"],
    });
    expect(bodyUpdate.status).toBe(200);
    const updated = noteSchema.parse(await bodyUpdate.json());
    expect(updated).toMatchObject({
      title: "Garden tasks",
      body: "Updated **Markdown** body",
      tags: ["garden", "spring"],
      updatedAt: "2026-12-18T14:00:00.000Z",
    });

    const file = await readFile(notePath(fixture, owner, created.id), "utf8");
    expect(file).toContain("title: Garden tasks");
    expect(file).toContain("tags: garden, spring");
    expect(file).toContain("Updated **Markdown** body");
    const row = fixture.harness.db.db
      .select()
      .from(notesTable)
      .where(eq(notesTable.id, created.id))
      .get();
    expect(row).toMatchObject({
      title: "Garden tasks",
      body: "Updated **Markdown** body",
      tagsJson: '["garden","spring"]',
    });

    const noOp = await updateNote(fixture, owner, created.id, {
      title: "Garden tasks",
      body: "Updated **Markdown** body",
      tags: ["garden", "spring"],
    });
    expect(noOp.status).toBe(200);
    expect(noteSchema.parse(await noOp.json()).updatedAt).toBe("2026-12-18T14:00:00.000Z");

    expect((await updateNote(fixture, owner, created.id, {})).status).toBe(400);
    expect((await updateNote(fixture, owner, created.id, { title: " " })).status).toBe(400);
    expect((await readNoteRequest(fixture, owner, "missing-note")).status).toBe(404);
    expect((await updateNote(fixture, owner, "missing-note", { title: "Missing" })).status).toBe(
      404,
    );
  });

  it("deletes the canonical file and derived index row", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-18T12:00:00.000Z");
    const first = noteSchema.parse(
      await (await createNote(fixture, owner, { title: "First note", body: "One" })).json(),
    );
    fixture.harness.clock.now = new Date("2026-12-18T12:01:00.000Z");
    const second = noteSchema.parse(
      await (await createNote(fixture, owner, { title: "Second note", body: "Two" })).json(),
    );

    const response = await deleteNote(fixture, owner, first.id);
    expect(response.status).toBe(200);
    expect(noteDeleteResponseSchema.parse(await response.json()).ok).toBe(true);
    await expect(readFile(notePath(fixture, owner, first.id), "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(
      fixture.harness.db.db
        .select()
        .from(notesTable)
        .where(eq(notesTable.userId, owner.id))
        .all()
        .map((row) => row.id),
    ).toEqual([second.id]);

    expect((await readNoteRequest(fixture, owner, first.id)).status).toBe(404);
    expect((await deleteNote(fixture, owner, first.id)).status).toBe(404);
    const listed = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(listed.notes.map((note) => note.id)).toEqual([second.id]);
  });

  it("enforces sessions, origins, validation, and cross-account isolation", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;

    expect((await apiRequest(fixture.harness.app, "/api/notes")).status).toBe(401);
    expect(
      (
        await apiRequest(fixture.harness.app, "/api/notes", {
          method: "POST",
          body: { title: "No session" },
        })
      ).status,
    ).toBe(401);

    expect(
      (await createNote(fixture, owner, { title: "No origin" }, { origin: null })).status,
    ).toBe(403);
    expect(
      (await createNote(fixture, owner, { title: "Bad origin" }, { origin: "https://evil.test" }))
        .status,
    ).toBe(403);
    expect((await createNote(fixture, owner, { title: " " })).status).toBe(400);
    expect((await createNote(fixture, owner, {}, { rawBody: "{" })).status).toBe(400);

    const ownerNote = noteSchema.parse(
      await (await createNote(fixture, owner, { title: "Owner note" })).json(),
    );
    const otherNote = noteSchema.parse(
      await (await createNote(fixture, other, { title: "Other note" })).json(),
    );

    const ownerList = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(ownerList.notes.map((note) => note.id)).toEqual([ownerNote.id]);
    const otherList = noteListResponseSchema.parse(await (await listNotes(fixture, other)).json());
    expect(otherList.notes.map((note) => note.id)).toEqual([otherNote.id]);

    expect((await readNoteRequest(fixture, other, ownerNote.id)).status).toBe(403);
    expect((await updateNote(fixture, other, ownerNote.id, { title: "Steal" })).status).toBe(403);
    expect((await deleteNote(fixture, other, ownerNote.id)).status).toBe(403);
    expect((await readNoteRequest(fixture, owner, otherNote.id)).status).toBe(403);
    expect((await updateNote(fixture, owner, otherNote.id, { title: "Steal" })).status).toBe(403);
    expect((await deleteNote(fixture, owner, otherNote.id)).status).toBe(403);

    expect(
      (
        await apiRequest(fixture.harness.app, `/api/notes/${ownerNote.id}`, {
          method: "PATCH",
          body: { title: "No session" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await requestAs(fixture.harness.app, owner, `/api/notes/${ownerNote.id}`, {
          method: "PATCH",
          body: { title: "No origin" },
          origin: null,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await requestAs(fixture.harness.app, owner, `/api/notes/${ownerNote.id}`, {
          method: "DELETE",
          origin: null,
        })
      ).status,
    ).toBe(403);
    expect((await readNoteRequest(fixture, owner, "bad%20id")).status).toBe(404);
    expect((await updateNote(fixture, owner, ownerNote.id, {}, { rawBody: "{" })).status).toBe(400);
  });

  it("rebuilds the derived index from canonical files and rejects malformed files", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;
    fixture.harness.clock.now = new Date("2026-12-18T12:00:00.000Z");
    const keep = noteSchema.parse(
      await (await createNote(fixture, owner, { title: "Keep me", body: "Keep" })).json(),
    );
    fixture.harness.clock.now = new Date("2026-12-18T12:01:00.000Z");
    const remove = noteSchema.parse(
      await (await createNote(fixture, owner, { title: "Remove me", body: "Remove" })).json(),
    );
    const otherNote = noteSchema.parse(
      await (await createNote(fixture, other, { title: "Other note" })).json(),
    );

    await rm(notePath(fixture, owner, remove.id));
    const rebuilt = await rebuildNoteIndex(
      fixture.harness.db.db,
      fixture.harness.vaultRoot,
      owner.id,
    );
    expect(rebuilt.map((note) => note.id)).toEqual([keep.id]);
    const ownerRows = fixture.harness.db.db
      .select()
      .from(notesTable)
      .where(eq(notesTable.userId, owner.id))
      .all();
    expect(ownerRows.map((row) => row.id)).toEqual([keep.id]);
    const otherRows = fixture.harness.db.db
      .select()
      .from(notesTable)
      .where(eq(notesTable.userId, other.id))
      .all();
    expect(otherRows.map((row) => row.id)).toEqual([otherNote.id]);

    const vaultNotes = path.join(fixture.harness.vaultRoot, owner.id, "notes");
    await writeFile(path.join(vaultNotes, "broken.md"), "not a note file");
    const broken = await listNotes(fixture, owner);
    expect(broken.status).toBe(500);
    const errorBody = (await broken.json()) as { code?: string; error?: string };
    expect(errorBody.code).toBe("NOTE_FILE_INVALID");
    expect(JSON.stringify(errorBody)).not.toContain("not a note file");
  });
});
