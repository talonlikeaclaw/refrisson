import { randomBytes, randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  conversationSchema,
  NOTE_BODY_MAX_CHARS,
  NOTE_REVIEW_DAYS,
  noteContradictionListResponseSchema,
  noteContradictionResolveResponseSchema,
  noteDeleteResponseSchema,
  noteDraftResponseSchema,
  noteInboxDeleteResponseSchema,
  noteInboxItemSchema,
  noteInboxListResponseSchema,
  noteInboxPromoteResponseSchema,
  noteListResponseSchema,
  noteProposalAcceptResponseSchema,
  noteProposalDismissResponseSchema,
  noteProposalListResponseSchema,
  noteReviewResponseSchema,
  noteSchema,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  auditEvents,
  conversations,
  messageSources,
  messages,
  noteProposals,
  notes as notesTable,
} from "./db/schema.js";
import {
  acceptStoredNoteProposal,
  NoteFileError,
  parseNoteFile,
  rebuildNoteIndex,
  serializeNoteFile,
  writeNoteFile,
} from "./notes.js";
import { SafeFetchError } from "./safe-fetch.js";
import { closeMockProviders, startMockProvider, streamText } from "./test/fake-provider.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

const provider = "opencode-go";
const ownerSecret = `test-owner-${randomBytes(12).toString("hex")}`;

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

function ingestNote(
  fixture: TwoAccountFixture,
  account: TestAccount,
  body: unknown,
  extra: { origin?: string | null; rawBody?: string } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, "/api/notes/ingest", {
    method: "POST",
    body,
    ...extra,
  });
}

function draftNote(
  fixture: TwoAccountFixture,
  account: TestAccount,
  body: unknown,
  extra: { origin?: string | null; rawBody?: string } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, "/api/notes/draft", {
    method: "POST",
    body,
    ...extra,
  });
}

function listInbox(fixture: TwoAccountFixture, account: TestAccount): Promise<Response> {
  return requestAs(fixture.harness.app, account, "/api/note-inbox");
}

function readInboxItem(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/note-inbox/${id}`);
}

function promoteInboxItem(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  body: unknown = {},
  extra: { origin?: string | null; rawBody?: string } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/note-inbox/${id}/promote`, {
    method: "POST",
    body,
    ...extra,
  });
}

function discardInboxItem(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/note-inbox/${id}`, {
    method: "DELETE",
    ...extra,
  });
}

function reviewNote(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  extra: { origin?: string | null } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/notes/${id}/review`, {
    method: "POST",
    ...extra,
  });
}

function listNoteReviews(fixture: TwoAccountFixture, account: TestAccount): Promise<Response> {
  return requestAs(fixture.harness.app, account, "/api/note-reviews");
}

function listContradictions(fixture: TwoAccountFixture, account: TestAccount): Promise<Response> {
  return requestAs(fixture.harness.app, account, "/api/note-contradictions");
}

function resolveContradiction(
  fixture: TwoAccountFixture,
  account: TestAccount,
  id: string,
  extra: { origin?: string | null; body?: unknown; rawBody?: string } = {},
): Promise<Response> {
  return requestAs(fixture.harness.app, account, `/api/note-contradictions/${id}/resolve`, {
    method: "POST",
    ...extra,
  });
}

afterEach(async () => {
  await closeMockProviders();
  await cleanupHarnesses();
});

describe("note format", () => {
  it("round-trips titles, tags, source URLs, and bodies with delimiter-like content", () => {
    const note = noteFixture({
      title: "Garden: plan | spring",
      tags: ["garden", "home projects"],
      sourceUrl: "https://example.test/garden?ref=1",
      epistemic: "opinion",
      status: "stale",
      reviewBy: "2027-01-15T00:00:00.000Z",
      body: "\n---\n\n- Paint the fence\n- Buy sage green paint\n",
    });
    const file = serializeNoteFile(note);
    expect(file).toContain("format: refrisson-note-v1");
    expect(file).toContain("title: Garden: plan | spring");
    expect(file).toContain("tags: garden, home projects");
    expect(file).toContain("source_url: https://example.test/garden?ref=1");
    expect(file).toContain("epistemic: opinion");
    expect(file).toContain("status: stale");
    expect(file).toContain("review_by: 2027-01-15T00:00:00.000Z");
    expect(parseNoteFile(file)).toEqual(note);
    expect(parseNoteFile(file, note.id)).toEqual(note);
    const legacy = parseNoteFile(
      file
        .replace("source_url: https://example.test/garden?ref=1\n", "")
        .replace("epistemic: opinion\n", "")
        .replace("status: stale\n", "")
        .replace("review_by: 2027-01-15T00:00:00.000Z\n", ""),
    );
    expect(legacy.sourceUrl).toBeNull();
    expect(legacy.epistemic).toBeNull();
    expect(legacy.status).toBe("active");
    expect(legacy.reviewBy).toBeNull();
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
      epistemic: "verified",
    });
    expect(response.status).toBe(201);
    const note = noteSchema.parse(await response.json());
    expect(note).toMatchObject({
      title: "Garden plan",
      body: "## Tasks\n\n- Paint the fence",
      tags: ["garden", "home"],
      epistemic: "verified",
      status: "active",
      reviewBy: null,
      createdAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T12:00:00.000Z",
    });
    const content = await readFile(notePath(fixture, owner, note.id), "utf8");
    expect(content).toContain("format: refrisson-note-v1");
    expect(content).toContain(`id: ${note.id}`);
    expect(content).toContain("title: Garden plan");
    expect(content).toContain("tags: garden, home");
    expect(content).toContain("epistemic: verified");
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
      epistemic: "verified",
    });

    const listed = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(listed.notes).toEqual([
      {
        id: note.id,
        title: "Garden plan",
        tags: ["garden", "home"],
        excerpt: "Tasks Paint the fence",
        sourceMessageId: null,
        epistemic: "verified",
        status: "active",
        reviewBy: null,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      },
    ]);
    expect(listed.notes[0]).not.toHaveProperty("body");
  });

  it("links a note to an owned conversation message and rejects foreign or incognito sources", async () => {
    const fixture = await createTwoAccountFixture();
    const { owner, other } = fixture;
    const now = new Date("2026-12-18T12:00:00.000Z");
    const conversationId = randomUUID();
    const messageId = randomUUID();
    const incognitoId = randomUUID();
    const incognitoMessageId = randomUUID();
    fixture.harness.db.db
      .insert(conversations)
      .values([
        {
          id: conversationId,
          userId: owner.id,
          incognito: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: incognitoId,
          userId: owner.id,
          incognito: true,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    fixture.harness.db.db
      .insert(messages)
      .values([
        {
          id: messageId,
          conversationId,
          userId: owner.id,
          role: "assistant",
          content: "Use sage green paint.",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: incognitoMessageId,
          conversationId: incognitoId,
          userId: owner.id,
          role: "assistant",
          content: "Private reply.",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const response = await createNote(fixture, owner, {
      title: "Paint choice",
      body: "Use sage green paint.",
      sourceMessageId: messageId,
    });
    expect(response.status).toBe(201);
    const note = noteSchema.parse(await response.json());
    expect(note.sourceMessageId).toBe(messageId);
    expect(await readFile(notePath(fixture, owner, note.id), "utf8")).toContain(
      `source_message_id: ${messageId}`,
    );
    const listed = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(listed.notes[0]?.sourceMessageId).toBe(messageId);

    const foreign = await createNote(fixture, other, {
      title: "Foreign source",
      body: "Should not link.",
      sourceMessageId: messageId,
    });
    expect(foreign.status).toBe(400);
    const incognito = await createNote(fixture, owner, {
      title: "Incognito source",
      body: "Should not link.",
      sourceMessageId: incognitoMessageId,
    });
    expect(incognito.status).toBe(400);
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
        epistemic: "verified",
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
        epistemic: "opinion",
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

    const byEvidence = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner, "?epistemic=verified")).json(),
    );
    expect(byEvidence.notes.map((note) => note.id)).toEqual([gardenId]);

    const noEvidence = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner, "?epistemic=none")).json(),
    );
    expect(noEvidence.notes.map((note) => note.id)).toEqual([binsId]);

    const combined = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner, "?tag=garden&q=fence")).json(),
    );
    expect(combined.notes.map((note) => note.id)).toEqual([gardenId]);

    expect((await listNotes(fixture, owner, "?q=")).status).toBe(400);
    expect((await listNotes(fixture, owner, "?tag=a,b")).status).toBe(400);
    expect((await listNotes(fixture, owner, "?epistemic=bogus")).status).toBe(400);
  });

  it("captures URL pages and text with derived titles and source URLs", async () => {
    const fetchedUrls: string[] = [];
    const fixture = await createTwoAccountFixture({
      fetchPage: async (url) => {
        fetchedUrls.push(url);
        return {
          url: "https://public.test/final",
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: `<html>
            <head><title>Garden &amp; fence</title><style>.hidden{}</style></head>
            <body><script>alert("ignore")</script><h1>Ignored heading</h1><p>Use sage green paint.</p></body>
          </html>`,
        };
      },
    });
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");

    const urlResponse = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/start",
      tags: [" Garden ", "home", "garden"],
    });
    expect(urlResponse.status).toBe(201);
    const urlItem = noteInboxItemSchema.parse(await urlResponse.json());
    expect(urlItem).toMatchObject({
      title: "Garden & fence",
      body: "## Ignored heading\n\nUse sage green paint.",
      tags: ["garden", "home"],
      sourceUrl: "https://public.test/final",
      createdAt: "2026-12-19T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:00.000Z",
    });
    expect(fetchedUrls.slice(0, 2)).toEqual([
      "https://public.test/start",
      "https://archive.org/wayback/available?url=https%3A%2F%2Fpublic.test%2Ffinal",
    ]);
    expect(fetchedUrls).toHaveLength(5);
    for (const probedUrl of fetchedUrls.slice(2)) {
      expect(probedUrl).toMatch(
        /^https:\/\/archive\.org\/wayback\/available\?url=https%3A%2F%2Fpublic\.test%2Ffinal&timestamp=\d{8}$/,
      );
    }
    const inbox = noteInboxListResponseSchema.parse(await (await listInbox(fixture, owner)).json());
    expect(inbox.items.map((item) => item.id)).toEqual([urlItem.id]);
    expect(
      noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json()).notes,
    ).toHaveLength(0);
    await expect(readFile(notePath(fixture, owner, urlItem.id), "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });

    const promotedResponse = await promoteInboxItem(fixture, owner, urlItem.id, {
      tags: ["garden", "home", "captured"],
    });
    expect(promotedResponse.status).toBe(201);
    const urlNote = noteInboxPromoteResponseSchema.parse(await promotedResponse.json()).note;
    expect(urlNote).toMatchObject({
      title: "Garden & fence",
      body: "## Ignored heading\n\nUse sage green paint.",
      tags: ["garden", "home", "captured"],
      sourceUrl: "https://public.test/final",
      status: "active",
      reviewBy: null,
      createdAt: "2026-12-19T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:00.000Z",
    });
    const file = await readFile(notePath(fixture, owner, urlNote.id), "utf8");
    expect(file).toContain("source_url: https://public.test/final");
    expect(file).toContain("title: Garden & fence");
    expect(file).not.toContain("alert(");
    const row = fixture.harness.db.db
      .select()
      .from(notesTable)
      .where(eq(notesTable.id, urlNote.id))
      .get();
    expect(row?.sourceUrl).toBe("https://public.test/final");
    expect(
      noteSchema.parse(await (await readNoteRequest(fixture, owner, urlNote.id)).json()),
    ).toEqual(urlNote);
    expect(
      noteInboxListResponseSchema.parse(await (await listInbox(fixture, owner)).json()).items,
    ).toHaveLength(0);

    fixture.harness.clock.now = new Date("2026-12-19T12:01:00.000Z");
    const textResponse = await ingestNote(fixture, owner, {
      kind: "text",
      text: "## Bins schedule\r\n\r\nBins go out on Tuesday.",
      tags: ["home"],
    });
    expect(textResponse.status).toBe(201);
    const textItem = noteInboxItemSchema.parse(await textResponse.json());
    expect(textItem).toMatchObject({
      title: "Bins schedule",
      body: "## Bins schedule\n\nBins go out on Tuesday.",
      tags: ["home"],
      sourceUrl: null,
    });
    const promotedText = await promoteInboxItem(fixture, owner, textItem.id);
    expect(promotedText.status).toBe(201);
    const textNote = noteInboxPromoteResponseSchema.parse(await promotedText.json()).note;
    expect((await readFile(notePath(fixture, owner, textNote.id), "utf8")).startsWith("---")).toBe(
      true,
    );

    const titledResponse = await ingestNote(fixture, owner, {
      kind: "text",
      text: "Body text",
      title: "  Custom\tcapture  ",
    });
    expect(titledResponse.status).toBe(201);
    expect(noteInboxItemSchema.parse(await titledResponse.json())).toMatchObject({
      title: "Custom capture",
      tags: [],
    });
  });

  it("curates URL captures with the configured model and falls back on invalid output", async () => {
    const modelBody = [
      "Use **sage green** exterior paint for a calm fence finish.",
      "",
      "## Key points",
      "",
      "- Pick an exterior-rated paint.",
      "- Apply two coats.",
    ].join("\n");
    let modelReply = JSON.stringify({
      title: "Sage green fence paint",
      body: modelBody,
    });
    const mock = await startMockProvider((_request, response) => {
      streamText(response, [modelReply]);
    });
    const fixture = await createTwoAccountFixture({
      credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
      fetchPage: async (url) => ({
        url,
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<html><head><title>Garden fence guide</title></head><body><article>
          <h1>Garden fence guide</h1>
          <p>Use sage green exterior paint on wooden fences for a calm garden look.</p>
          <h2>Steps</h2>
          <ul><li>Clean the fence.</li><li>Apply two coats.</li></ul>
        </article></body></html>`,
      }),
    });
    const owner = fixture.owner;
    const credentialResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/providers/credentials",
      { method: "POST", body: { provider, apiKey: ownerSecret } },
    );
    expect(credentialResponse.status).toBe(201);

    const curatedResponse = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/garden",
      tags: ["garden"],
    });
    expect(curatedResponse.status).toBe(201);
    const curated = noteInboxItemSchema.parse(await curatedResponse.json());
    expect(curated).toMatchObject({
      title: "Sage green fence paint",
      body: modelBody,
      tags: ["garden"],
      sourceUrl: "https://public.test/garden",
    });
    expect(mock.requests).toHaveLength(1);
    const modelRequest = JSON.stringify(mock.requests[0]?.body);
    expect(modelRequest).toContain("Create the note JSON for this clipped web page.");
    expect(modelRequest).toContain("Garden fence guide");
    expect(modelRequest).toContain("Apply two coats.");
    expect(modelRequest).toContain("https://public.test/garden");
    expect(modelRequest).not.toContain("<account_context>");

    modelReply = "not json";
    const fallbackResponse = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/fallback",
      title: "My fence notes",
    });
    expect(fallbackResponse.status).toBe(201);
    const fallback = noteInboxItemSchema.parse(await fallbackResponse.json());
    expect(fallback).toMatchObject({
      title: "My fence notes",
      body: [
        "Use sage green exterior paint on wooden fences for a calm garden look.",
        "",
        "## Steps",
        "",
        "- Clean the fence.",
        "- Apply two coats.",
      ].join("\n"),
      sourceUrl: "https://public.test/fallback",
    });
  });

  it("restores protected tables and code blocks after model curation", async () => {
    let modelReply = JSON.stringify({
      title: "Vision benchmark quantizations",
      body: [
        "The page compares quantized variants on vision benchmarks.",
        "",
        "## Benchmarks",
        "",
        "[[REFRISSON_PROTECTED_BLOCK_1]]",
        "",
        "## Command",
        "",
        "[[REFRISSON_PROTECTED_BLOCK_2]]",
      ].join("\n"),
    });
    const mock = await startMockProvider((_request, response) => {
      streamText(response, [modelReply]);
    });
    const fixture = await createTwoAccountFixture({
      credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
      fetchPage: async (url) => ({
        url,
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<html><head><title>Vision benchmarks</title></head><body><article>
          <h1>Vision benchmarks</h1>
          <p>We tested quantized variants on an A100 80GB.</p>
          <table>
            <thead><tr><th>Quant</th><th>ChartQA</th><th>Overall</th></tr></thead>
            <tbody><tr><td>UD-Q4_K_M</td><td>0.880</td><td>0.953</td></tr></tbody>
          </table>
          <pre><code>./llama.cpp/llama-server \\
  --model unsloth/Qwen4-35B-A3B-GGUF/UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf \\
  --temp 1.0</code></pre>
        </article></body></html>`,
      }),
    });
    const owner = fixture.owner;
    const credentialResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/providers/credentials",
      { method: "POST", body: { provider, apiKey: ownerSecret } },
    );
    expect(credentialResponse.status).toBe(201);

    const curatedResponse = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/benchmarks",
    });
    expect(curatedResponse.status).toBe(201);
    const curated = noteInboxItemSchema.parse(await curatedResponse.json());
    expect(curated.title).toBe("Vision benchmark quantizations");
    expect(curated.body).toContain("UD-Q4\\_K\\_M | 0.880 | 0.953");
    expect(curated.body).toContain("--model unsloth/Qwen4-35B-A3B-GGUF/UD-Q4_K_XL/");
    expect(curated.body).not.toContain("REFRISSON_PROTECTED_BLOCK");
    const modelRequest = JSON.stringify(mock.requests[0]?.body);
    expect(modelRequest).toContain("[[REFRISSON_PROTECTED_BLOCK_1]]");
    expect(modelRequest).toContain("[[REFRISSON_PROTECTED_BLOCK_2]]");
    expect(modelRequest).not.toContain("UD-Q4_K_M");
    expect(modelRequest).not.toContain("--model unsloth/Qwen4-35B-A3B-GGUF");

    modelReply = JSON.stringify({
      title: "Incomplete curation",
      body: "Summary only.\n\n[[REFRISSON_PROTECTED_BLOCK_1]]",
    });
    const fallbackResponse = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/benchmarks-fallback",
    });
    expect(fallbackResponse.status).toBe(201);
    const fallback = noteInboxItemSchema.parse(await fallbackResponse.json());
    expect(fallback.title).toBe("Vision benchmarks");
    expect(fallback.body).toContain("UD-Q4\\_K\\_M | 0.880 | 0.953");
    expect(fallback.body).toContain("--model unsloth/Qwen4-35B-A3B-GGUF/UD-Q4_K_XL/");
    expect(fallback.body).not.toContain("Summary only.");
    expect(fallback.body).not.toContain("REFRISSON_PROTECTED_BLOCK");
  });

  it("skips model curation for over-long pages and keeps the full extraction", async () => {
    const mock = await startMockProvider((_request, response) => {
      streamText(response, [
        JSON.stringify({ title: "Short summary title", body: "Abridged summary." }),
      ]);
    });
    const longParagraph = "This section explains the release in detail for completeness. ".repeat(
      500,
    );
    const fixture = await createTwoAccountFixture({
      credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
      fetchPage: async (url) => ({
        url,
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<html><head><title>Long guide</title></head><body><article>
          <h1>Long guide</h1>
          <p>${longParagraph}</p>
          <p>FinalSectionMarker appears at the very end of the guide.</p>
        </article></body></html>`,
      }),
    });
    const owner = fixture.owner;
    const credentialResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/providers/credentials",
      { method: "POST", body: { provider, apiKey: ownerSecret } },
    );
    expect(credentialResponse.status).toBe(201);
    const response = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/long-guide",
    });
    expect(response.status).toBe(201);
    const note = noteInboxItemSchema.parse(await response.json());
    expect(note.title).toBe("Long guide");
    expect(note.body).toContain("FinalSectionMarker");
    expect(note.body.length).toBeGreaterThan(24_000);
    expect(note.body).not.toContain("Abridged summary.");
    expect(mock.requests).toHaveLength(0);
  });

  it("falls back to an archived snapshot when extraction ends mid-fence", async () => {
    const tutorial = [
      "## Introduction",
      "",
      "Docker simplifies managing containers. ".repeat(80),
      "",
      "```bash",
      "sudo apt update",
    ].join("\n");
    const flight = `5c:T${tutorial.length},${tutorial}`;
    const primaryHtml = `<!doctype html>
      <html><head><title>Install Docker</title></head><body>
        <header><nav><ul><li><a href="/login">Log in</a></li></ul></nav></header>
        <main><p>Welcome to the community home page.</p></main>
        <script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>
      </body></html>`;
    const archivedHtml = `<!doctype html>
      <html><head><title>Install Docker</title></head><body><main><article>
        <h1>Install Docker</h1>
        <p>${"Docker simplifies managing containers for development teams. ".repeat(60)}</p>
        <p>${"Push finished images to a repository so others can run them anywhere. ".repeat(60)}</p>
        <h2>Step 8 — Pushing Docker Images</h2>
        <p>ArchivedStep8Marker documents the push command for this tutorial.</p>
        <pre>docker push example/image</pre>
      </article></main></body></html>`;
    const fixture = await createTwoAccountFixture({
      fetchPage: async (url) => {
        if (url.startsWith("https://archive.org/wayback/available")) {
          return {
            url,
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              archived_snapshots: {
                closest: {
                  available: true,
                  url: "http://web.archive.org/web/20260101000000/https://public.test/tutorial",
                  timestamp: "20260101000000",
                },
              },
            }),
          };
        }
        if (url.startsWith("https://web.archive.org/web/20260101000000/")) {
          return { url, status: 200, contentType: "text/html; charset=utf-8", body: archivedHtml };
        }
        return { url, status: 200, contentType: "text/html; charset=utf-8", body: primaryHtml };
      },
    });
    const response = await ingestNote(fixture, fixture.owner, {
      kind: "url",
      url: "https://public.test/tutorial",
    });
    expect(response.status).toBe(201);
    const note = noteInboxItemSchema.parse(await response.json());
    expect(note.sourceUrl).toBe("https://public.test/tutorial");
    expect(note.body).toContain("ArchivedStep8Marker");
    expect(note.body).toContain("Step 8 — Pushing Docker Images");
    expect(note.body).not.toContain("Log in");
  });

  it("drafts curated chat notes without writing and falls back when curation is unavailable", async () => {
    const mock = await startMockProvider((_request, response) => {
      streamText(response, [
        JSON.stringify({
          title: "Fence paint advice",
          body: "Use **sage green** exterior paint.\n\n## Why\n\n- It hides dust well.",
        }),
      ]);
    });
    const withModel = await createTwoAccountFixture({
      credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
    });
    const owner = withModel.owner;
    const credentialResponse = await requestAs(
      withModel.harness.app,
      owner,
      "/api/providers/credentials",
      { method: "POST", body: { provider, apiKey: ownerSecret } },
    );
    expect(credentialResponse.status).toBe(201);

    const reply =
      "Sage green is a good pick for a fence — soft, garden-friendly, and it hides dust well.\n\nA few practical notes:\n\n- Hides dust.";
    const draftedResponse = await draftNote(withModel, owner, { text: reply });
    expect(draftedResponse.status).toBe(200);
    expect(noteDraftResponseSchema.parse(await draftedResponse.json())).toEqual({
      title: "Fence paint advice",
      body: "Use **sage green** exterior paint.\n\n## Why\n\n- It hides dust well.",
      curated: true,
    });
    expect(mock.requests).toHaveLength(1);
    expect(JSON.stringify(mock.requests[0]?.body)).toContain(
      "Create the note JSON from this chat reply.",
    );
    expect(JSON.stringify(mock.requests[0]?.body)).toContain("Hides dust.");
    const listed = noteListResponseSchema.parse(await (await listNotes(withModel, owner)).json());
    expect(listed.notes).toHaveLength(0);

    expect(
      (
        await apiRequest(withModel.harness.app, "/api/notes/draft", {
          method: "POST",
          body: { text: reply },
        })
      ).status,
    ).toBe(401);
    expect((await draftNote(withModel, owner, { text: reply }, { origin: null })).status).toBe(403);
    expect(
      (await draftNote(withModel, owner, { text: reply }, { origin: "https://evil.test" })).status,
    ).toBe(403);
    expect((await draftNote(withModel, owner, { text: "   " })).status).toBe(400);
    expect((await draftNote(withModel, owner, {}, { rawBody: "{" })).status).toBe(400);

    const fallbackFixture = await createTwoAccountFixture();
    const fallbackResponse = await draftNote(fallbackFixture, fallbackFixture.owner, {
      text: reply,
    });
    expect(fallbackResponse.status).toBe(200);
    expect(noteDraftResponseSchema.parse(await fallbackResponse.json())).toEqual({
      title: "Sage green is a good pick for a fence",
      body: reply,
      curated: false,
    });
  });

  it("maps capture failures to safe errors and writes no note", async () => {
    let mode: "blocked" | "timeout" | "empty" | "http" = "blocked";
    const fixture = await createTwoAccountFixture({
      fetchPage: async (url) => {
        if (mode === "blocked") {
          throw new SafeFetchError("BLOCKED_ADDRESS", "Host resolves to a blocked address");
        }
        if (mode === "timeout") throw new SafeFetchError("TIMEOUT", "Fetch timed out");
        if (mode === "http") {
          throw new SafeFetchError("HTTP_ERROR", "Fetch failed with HTTP 404", 404);
        }
        return {
          url,
          status: 200,
          contentType: "text/html",
          body: "<script>only script</script>",
        };
      },
    });
    const owner = fixture.owner;

    const blocked = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://private.test/",
    });
    expect(blocked.status).toBe(400);
    expect(await blocked.json()).toMatchObject({ code: "BLOCKED_ADDRESS" });

    mode = "timeout";
    const timeout = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/slow",
    });
    expect(timeout.status).toBe(504);
    expect(await timeout.json()).toMatchObject({ code: "TIMEOUT" });

    mode = "http";
    const httpError = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/missing",
    });
    expect(httpError.status).toBe(502);
    expect(await httpError.json()).toMatchObject({ code: "HTTP_ERROR" });

    mode = "empty";
    const empty = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/empty",
    });
    expect(empty.status).toBe(422);
    expect(await empty.json()).toMatchObject({ code: "NOTE_INGEST_EMPTY" });

    expect(
      (
        await ingestNote(fixture, owner, {
          kind: "url",
          url: "http://public.test/insecure",
        })
      ).status,
    ).toBe(400);
    expect((await ingestNote(fixture, owner, { kind: "other" })).status).toBe(400);
    expect((await ingestNote(fixture, owner, { kind: "text", text: "   " })).status).toBe(400);
    const listed = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(listed.notes).toHaveLength(0);
  });

  it("enforces capture sessions, origins, and account isolation", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;

    expect(
      (
        await apiRequest(fixture.harness.app, "/api/notes/ingest", {
          method: "POST",
          body: { kind: "text", text: "No session" },
        })
      ).status,
    ).toBe(401);
    expect(
      (await ingestNote(fixture, owner, { kind: "text", text: "No origin" }, { origin: null }))
        .status,
    ).toBe(403);
    expect(
      (
        await ingestNote(
          fixture,
          owner,
          { kind: "text", text: "Bad origin" },
          { origin: "https://evil.test" },
        )
      ).status,
    ).toBe(403);
    expect((await ingestNote(fixture, owner, {}, { rawBody: "{" })).status).toBe(400);

    const ownerItem = noteInboxItemSchema.parse(
      await (await ingestNote(fixture, owner, { kind: "text", text: "Owner capture" })).json(),
    );
    const otherItem = noteInboxItemSchema.parse(
      await (await ingestNote(fixture, other, { kind: "text", text: "Other capture" })).json(),
    );
    const ownerList = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(ownerList.notes).toHaveLength(0);
    const otherList = noteListResponseSchema.parse(await (await listNotes(fixture, other)).json());
    expect(otherList.notes).toHaveLength(0);
    const ownerInbox = noteInboxListResponseSchema.parse(
      await (await listInbox(fixture, owner)).json(),
    );
    expect(ownerInbox.items.map((item) => item.id)).toEqual([ownerItem.id]);
    const otherInbox = noteInboxListResponseSchema.parse(
      await (await listInbox(fixture, other)).json(),
    );
    expect(otherInbox.items.map((item) => item.id)).toEqual([otherItem.id]);
    expect((await readInboxItem(fixture, other, ownerItem.id)).status).toBe(403);
    expect((await promoteInboxItem(fixture, other, ownerItem.id)).status).toBe(403);
    expect((await discardInboxItem(fixture, other, ownerItem.id)).status).toBe(403);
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
      epistemic: null,
      createdAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T13:00:00.000Z",
    });

    fixture.harness.clock.now = new Date("2026-12-18T14:00:00.000Z");
    const bodyUpdate = await updateNote(fixture, owner, created.id, {
      body: "Updated **Markdown** body",
      tags: ["garden", "Spring"],
      epistemic: "opinion",
    });
    expect(bodyUpdate.status).toBe(200);
    const updated = noteSchema.parse(await bodyUpdate.json());
    expect(updated).toMatchObject({
      title: "Garden tasks",
      body: "Updated **Markdown** body",
      tags: ["garden", "spring"],
      epistemic: "opinion",
      updatedAt: "2026-12-18T14:00:00.000Z",
    });

    const file = await readFile(notePath(fixture, owner, created.id), "utf8");
    expect(file).toContain("title: Garden tasks");
    expect(file).toContain("tags: garden, spring");
    expect(file).toContain("epistemic: opinion");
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
      epistemic: "opinion",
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

  it("manages note lifecycle, review dates, and the note review queue", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;
    fixture.harness.clock.now = new Date("2026-12-18T12:00:00.000Z");

    const stale = noteSchema.parse(
      await (
        await createNote(fixture, owner, {
          title: "Old garden plan",
          body: "Review the fence.",
          status: "stale",
        })
      ).json(),
    );
    const archived = noteSchema.parse(
      await (
        await createNote(fixture, owner, {
          title: "Archived garden plan",
          body: "Keep for later.",
          status: "archived",
        })
      ).json(),
    );
    const overdue = noteSchema.parse(
      await (
        await createNote(fixture, owner, {
          title: "Overdue note",
          body: "Check the bins.",
          reviewBy: "2026-12-17T00:00:00.000Z",
        })
      ).json(),
    );

    const statuses = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner, "?status=stale")).json(),
    );
    expect(statuses.notes.map((note) => note.id)).toEqual([stale.id]);
    const archivedList = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner, "?status=archived")).json(),
    );
    expect(archivedList.notes.map((note) => note.id)).toEqual([archived.id]);

    const beforeReview = noteReviewResponseSchema.parse(
      await (await listNoteReviews(fixture, owner)).json(),
    );
    expect(beforeReview.counts).toMatchObject({ stale: 2, duplicate: 0, conflict: 0, total: 2 });
    expect(beforeReview.reviews.map((review) => review.id)).toEqual(
      expect.arrayContaining([`stale:${stale.id}`, `stale:${overdue.id}`]),
    );
    expect(
      beforeReview.reviews.some((review) => review.notes.some((note) => note.id === archived.id)),
    ).toBe(false);

    fixture.harness.clock.now = new Date("2026-12-18T12:30:00.000Z");
    const reviewedResponse = await reviewNote(fixture, owner, stale.id);
    expect(reviewedResponse.status).toBe(200);
    const reviewed = noteSchema.parse(await reviewedResponse.json());
    expect(reviewed).toMatchObject({
      status: "active",
      reviewBy: new Date(
        fixture.harness.clock.now.getTime() + NOTE_REVIEW_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString(),
    });
    const afterReview = noteReviewResponseSchema.parse(
      await (await listNoteReviews(fixture, owner)).json(),
    );
    expect(afterReview.reviews.map((review) => review.id)).toEqual([`stale:${overdue.id}`]);

    const archivedUpdate = await updateNote(fixture, owner, overdue.id, { status: "archived" });
    expect(archivedUpdate.status).toBe(200);
    expect(
      noteReviewResponseSchema.parse(await (await listNoteReviews(fixture, owner)).json()).counts
        .total,
    ).toBe(0);

    expect((await apiRequest(fixture.harness.app, "/api/note-reviews")).status).toBe(401);
    expect((await reviewNote(fixture, owner, stale.id, { origin: null })).status).toBe(403);
    expect((await reviewNote(fixture, other, stale.id)).status).toBe(403);
    expect((await reviewNote(fixture, owner, "missing-note")).status).toBe(404);
    expect(
      (
        await apiRequest(fixture.harness.app, `/api/notes/${stale.id}/review`, {
          method: "POST",
        })
      ).status,
    ).toBe(401);
  });

  it("detects duplicate and conflicting notes and keeps an open contradiction register", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;
    fixture.harness.clock.now = new Date("2026-12-18T12:00:00.000Z");

    const green = noteSchema.parse(
      await (
        await createNote(fixture, owner, {
          title: "Garden fence color sage green",
          body: "Use sage green paint.",
        })
      ).json(),
    );
    const blue = noteSchema.parse(
      await (
        await createNote(fixture, owner, {
          title: "Garden fence color blue",
          body: "Use blue paint.",
        })
      ).json(),
    );
    const duplicate = noteSchema.parse(
      await (
        await createNote(fixture, owner, {
          title: "Fence painting",
          body: "Use sage green paint.",
        })
      ).json(),
    );

    const reviews = noteReviewResponseSchema.parse(
      await (await listNoteReviews(fixture, owner)).json(),
    );
    expect(reviews.counts).toMatchObject({ conflict: 1, duplicate: 1 });
    expect(
      reviews.reviews.some(
        (review) =>
          review.kind === "conflict" &&
          review.notes.some((note) => note.id === green.id) &&
          review.notes.some((note) => note.id === blue.id),
      ),
    ).toBe(true);
    expect(
      reviews.reviews.some(
        (review) =>
          review.kind === "duplicate" &&
          review.notes.some((note) => note.id === green.id) &&
          review.notes.some((note) => note.id === duplicate.id),
      ),
    ).toBe(true);

    const listed = noteContradictionListResponseSchema.parse(
      await (await listContradictions(fixture, owner)).json(),
    );
    expect(listed.contradictions).toHaveLength(1);
    const open = listed.contradictions[0];
    if (!open) throw new Error("Missing contradiction fixture");
    expect(open).toMatchObject({ status: "open", resolvedAt: null });
    expect([open.left.id, open.right.id].sort()).toEqual([green.id, blue.id].sort());

    expect((await resolveContradiction(fixture, owner, open.id, { origin: null })).status).toBe(
      403,
    );
    expect((await resolveContradiction(fixture, other, open.id)).status).toBe(403);
    expect((await resolveContradiction(fixture, owner, "missing")).status).toBe(404);
    const resolvedResponse = await resolveContradiction(fixture, owner, open.id);
    expect(resolvedResponse.status).toBe(200);
    const resolved = noteContradictionResolveResponseSchema.parse(await resolvedResponse.json());
    expect(resolved.contradiction).toMatchObject({ id: open.id, status: "resolved" });
    expect((await resolveContradiction(fixture, owner, open.id)).status).toBe(409);

    expect(
      noteContradictionListResponseSchema.parse(
        await (await listContradictions(fixture, owner)).json(),
      ).contradictions,
    ).toHaveLength(0);
    const afterResolve = noteReviewResponseSchema.parse(
      await (await listNoteReviews(fixture, owner)).json(),
    );
    expect(afterResolve.counts).toMatchObject({ conflict: 0, duplicate: 1 });
    expect(
      noteContradictionListResponseSchema.parse(
        await (await listContradictions(fixture, other)).json(),
      ).contradictions,
    ).toHaveLength(0);

    await updateNote(fixture, owner, blue.id, { body: "Use navy blue paint." });
    const reopened = noteContradictionListResponseSchema.parse(
      await (await listContradictions(fixture, owner)).json(),
    );
    expect(reopened.contradictions).toHaveLength(1);
    const openAgain = reopened.contradictions[0];
    if (!openAgain) throw new Error("Missing reopened contradiction");
    expect(openAgain).toMatchObject({ status: "open", resolvedAt: null });

    expect(
      (await resolveContradiction(fixture, owner, openAgain.id, { rawBody: "{" })).status,
    ).toBe(400);
    expect(
      (
        await resolveContradiction(fixture, owner, openAgain.id, {
          body: { archiveNoteId: "not-in-pair" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await resolveContradiction(fixture, owner, openAgain.id, {
          body: { archiveNoteId: duplicate.id },
        })
      ).status,
    ).toBe(400);

    const archivedResolution = await resolveContradiction(fixture, owner, openAgain.id, {
      body: { archiveNoteId: blue.id },
    });
    expect(archivedResolution.status).toBe(200);
    expect(
      noteContradictionResolveResponseSchema.parse(await archivedResolution.json()).contradiction,
    ).toMatchObject({ id: openAgain.id, status: "resolved" });
    const archivedBlue = noteSchema.parse(
      await (await readNoteRequest(fixture, owner, blue.id)).json(),
    );
    expect(archivedBlue).toMatchObject({ status: "archived" });
    const activeGreen = noteSchema.parse(
      await (await readNoteRequest(fixture, owner, green.id)).json(),
    );
    expect(activeGreen).toMatchObject({ status: "active" });
    expect(
      (await readFile(notePath(fixture, owner, blue.id), "utf8")).includes("status: archived"),
    ).toBe(true);
    expect(
      noteListResponseSchema
        .parse(await (await listNotes(fixture, owner, "?status=archived")).json())
        .notes.map((note) => note.id),
    ).toEqual([blue.id]);
    expect(
      noteContradictionListResponseSchema.parse(
        await (await listContradictions(fixture, owner)).json(),
      ).contradictions,
    ).toHaveLength(0);
    expect(
      noteReviewResponseSchema.parse(await (await listNoteReviews(fixture, owner)).json()).counts,
    ).toMatchObject({ conflict: 0, duplicate: 1 });
  });

  it("quarantines raw captures in the inbox until promotion or discard", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");

    const captured = noteInboxItemSchema.parse(
      await (
        await ingestNote(fixture, owner, {
          kind: "text",
          text: "Raw unreviewed capture.",
          title: "Raw capture",
          tags: ["home"],
        })
      ).json(),
    );
    expect(
      noteInboxListResponseSchema.parse(await (await listInbox(fixture, owner)).json()).items,
    ).toEqual([
      expect.objectContaining({
        id: captured.id,
        title: "Raw capture",
        excerpt: "Raw unreviewed capture.",
        tags: ["home"],
      }),
    ]);
    expect(
      noteInboxItemSchema.parse(await (await readInboxItem(fixture, owner, captured.id)).json()),
    ).toEqual(captured);

    const promotedResponse = await promoteInboxItem(
      fixture,
      owner,
      captured.id,
      {
        title: "Reviewed capture",
        body: "Edited before promotion.",
        tags: ["reviewed"],
        epistemic: "verified",
      },
      { origin: null },
    );
    expect(promotedResponse.status).toBe(403);
    expect((await promoteInboxItem(fixture, owner, captured.id, {}, { rawBody: "{" })).status).toBe(
      400,
    );
    expect((await promoteInboxItem(fixture, owner, captured.id, { tags: ["a,b"] })).status).toBe(
      400,
    );
    const promoted = await promoteInboxItem(fixture, owner, captured.id, {
      title: "Reviewed capture",
      body: "Edited before promotion.",
      tags: ["reviewed"],
      epistemic: "verified",
    });
    expect(promoted.status).toBe(201);
    const note = noteInboxPromoteResponseSchema.parse(await promoted.json()).note;
    expect(note).toMatchObject({
      title: "Reviewed capture",
      body: "Edited before promotion.",
      tags: ["reviewed"],
      epistemic: "verified",
      status: "active",
      reviewBy: null,
    });
    expect(
      noteInboxListResponseSchema.parse(await (await listInbox(fixture, owner)).json()).items,
    ).toHaveLength(0);

    const second = noteInboxItemSchema.parse(
      await (await ingestNote(fixture, owner, { kind: "text", text: "Discard me." })).json(),
    );
    expect((await discardInboxItem(fixture, owner, second.id, { origin: null })).status).toBe(403);
    const discarded = await discardInboxItem(fixture, owner, second.id);
    expect(discarded.status).toBe(200);
    expect(noteInboxDeleteResponseSchema.parse(await discarded.json()).ok).toBe(true);
    expect(
      noteInboxListResponseSchema.parse(await (await listInbox(fixture, owner)).json()).items,
    ).toHaveLength(0);
    expect(
      noteListResponseSchema
        .parse(await (await listNotes(fixture, owner)).json())
        .notes.map((item) => item.id),
    ).toEqual([note.id]);

    expect((await readInboxItem(fixture, owner, "missing-inbox")).status).toBe(404);
    expect((await promoteInboxItem(fixture, owner, "missing-inbox")).status).toBe(404);
    expect((await discardInboxItem(fixture, owner, "missing-inbox")).status).toBe(404);
    expect((await apiRequest(fixture.harness.app, "/api/note-inbox")).status).toBe(401);
    expect(
      (
        await apiRequest(fixture.harness.app, `/api/note-inbox/${captured.id}/promote`, {
          method: "POST",
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await apiRequest(fixture.harness.app, `/api/note-inbox/${captured.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(401);
  });

  it("lists only the caller's pending note proposals and resolves accept and dismiss", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const other = fixture.other;
    const timestamp = new Date("2026-12-19T12:00:00.000Z");
    async function makeConversation(account: TestAccount): Promise<string> {
      const response = await requestAs(fixture.harness.app, account, "/api/conversations", {
        method: "POST",
        body: {},
      });
      expect(response.status).toBe(201);
      return conversationSchema.parse(await response.json()).id;
    }
    const ownerConversationId = await makeConversation(owner);
    const otherConversationId = await makeConversation(other);
    const ownerProposalId = randomUUID();
    const dismissProposalId = randomUUID();
    fixture.harness.db.db
      .insert(noteProposals)
      .values([
        {
          id: ownerProposalId,
          userId: owner.id,
          conversationId: ownerConversationId,
          sourceMessageId: null,
          title: "Staging deploy",
          body: "Clear the cache before deploying.",
          tagsJson: JSON.stringify(["deploy"]),
          reason: "User asked to record the deploy step",
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: dismissProposalId,
          userId: owner.id,
          conversationId: ownerConversationId,
          sourceMessageId: null,
          title: "Dismiss me",
          body: "This draft should never become a note.",
          tagsJson: "[]",
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: randomUUID(),
          userId: other.id,
          conversationId: otherConversationId,
          sourceMessageId: null,
          title: "Other account proposal",
          body: "Secret draft.",
          tagsJson: "[]",
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      ])
      .run();

    const listed = noteProposalListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/note-proposals")).json(),
    );
    expect(listed.proposals).toHaveLength(2);
    expect(listed.proposals.find((proposal) => proposal.id === ownerProposalId)).toMatchObject({
      title: "Staging deploy",
      tags: ["deploy"],
      status: "pending",
    });
    expect(
      (await requestAs(fixture.harness.app, owner, "/api/note-proposals?status=bogus")).status,
    ).toBe(400);
    expect((await apiRequest(fixture.harness.app, "/api/note-proposals")).status).toBe(401);

    const badOrigin = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${ownerProposalId}/accept`,
      {
        method: "POST",
        body: {},
        origin: "https://evil.test",
      },
    );
    expect(badOrigin.status).toBe(403);

    const otherRow = fixture.harness.db.db
      .select()
      .from(noteProposals)
      .where(eq(noteProposals.userId, other.id))
      .get();
    const crossAccept = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${otherRow?.id}/accept`,
      { method: "POST", body: {} },
    );
    expect(crossAccept.status).toBe(403);

    // Accept creates the note from the edited text and resolves the proposal.
    const acceptResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${ownerProposalId}/accept`,
      { method: "POST", body: { body: "Edited: clear the cache, then deploy." } },
    );
    expect(acceptResponse.status).toBe(200);
    const accepted = noteProposalAcceptResponseSchema.parse(await acceptResponse.json());
    expect(accepted.proposal).toMatchObject({ id: ownerProposalId, status: "accepted" });
    expect(accepted.note).toMatchObject({
      title: "Staging deploy",
      body: "Edited: clear the cache, then deploy.",
      tags: ["deploy"],
    });
    if (!accepted.note) throw new Error("Expected an accepted note");
    const notesAfterAccept = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner)).json(),
    );
    expect(notesAfterAccept.notes).toHaveLength(1);
    expect(notesAfterAccept.notes[0]?.id).toBe(accepted.note.id);

    const reaccept = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${ownerProposalId}/accept`,
      { method: "POST", body: {} },
    );
    expect(reaccept.status).toBe(409);

    // Dismiss resolves without creating a note.
    const dismissResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${dismissProposalId}/dismiss`,
      { method: "POST" },
    );
    expect(dismissResponse.status).toBe(200);
    expect(
      noteProposalDismissResponseSchema.parse(await dismissResponse.json()).proposal,
    ).toMatchObject({ id: dismissProposalId, status: "dismissed" });
    const notesAfterDismiss = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner)).json(),
    );
    expect(notesAfterDismiss.notes).toHaveLength(1);
    const redismiss = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${dismissProposalId}/dismiss`,
      { method: "POST" },
    );
    expect(redismiss.status).toBe(409);
    const missing = await requestAs(
      fixture.harness.app,
      owner,
      "/api/note-proposals/nope/dismiss",
      {
        method: "POST",
      },
    );
    expect(missing.status).toBe(404);
  });

  it("applies note update and delete proposals only after acceptance", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const createdResponse = await createNote(fixture, owner, {
      title: "Garden plan",
      body: "Paint the fence.",
      tags: ["garden"],
    });
    expect(createdResponse.status).toBe(201);
    const note = noteSchema.parse(await createdResponse.json());
    const conversationResponse = await requestAs(fixture.harness.app, owner, "/api/conversations", {
      method: "POST",
      body: {},
    });
    const conversation = conversationSchema.parse(await conversationResponse.json());
    const timestamp = new Date("2026-12-19T12:00:00.000Z");
    const updateProposalId = randomUUID();
    const deleteProposalId = randomUUID();
    fixture.harness.db.db
      .insert(noteProposals)
      .values([
        {
          id: updateProposalId,
          userId: owner.id,
          conversationId: conversation.id,
          sourceMessageId: null,
          action: "update",
          targetNoteId: note.id,
          targetTitle: note.title,
          title: note.title,
          body: "Paint the fence sage green.",
          tagsJson: JSON.stringify(["garden"]),
          reason: "User added the colour",
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: deleteProposalId,
          userId: owner.id,
          conversationId: conversation.id,
          sourceMessageId: null,
          action: "delete",
          targetNoteId: note.id,
          targetTitle: note.title,
          title: note.title,
          body: "Paint the fence sage green.",
          tagsJson: JSON.stringify(["garden"]),
          reason: null,
          status: "pending",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      ])
      .run();

    const updateResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${updateProposalId}/accept`,
      { method: "POST", body: { body: "Paint the fence forest green." } },
    );
    expect(updateResponse.status).toBe(200);
    const updated = noteProposalAcceptResponseSchema.parse(await updateResponse.json());
    expect(updated.note).toMatchObject({
      id: note.id,
      title: "Garden plan",
      body: "Paint the fence forest green.",
      tags: ["garden"],
    });
    const readUpdated = await readNoteRequest(fixture, owner, note.id);
    expect(readUpdated.status).toBe(200);
    expect(noteSchema.parse(await readUpdated.json()).body).toBe("Paint the fence forest green.");

    const deleteResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${deleteProposalId}/accept`,
      { method: "POST", body: {} },
    );
    expect(deleteResponse.status).toBe(200);
    const deleted = noteProposalAcceptResponseSchema.parse(await deleteResponse.json());
    expect(deleted.note).toBeNull();
    const afterDelete = noteListResponseSchema.parse(
      await (await listNotes(fixture, owner)).json(),
    );
    expect(afterDelete.notes).toHaveLength(0);
  });

  it("persists resolvable citations on direct save and proposal accept, guards streaming and length", async () => {
    const fixture = await createTwoAccountFixture();
    const { owner, other } = fixture;
    const now = new Date("2026-12-19T12:00:00.000Z");
    const guideDest = "https://public.test/guide?q=a&amp;b=c";
    const conversationId = randomUUID();
    const incognitoId = randomUUID();
    const foreignConversationId = randomUUID();
    const assistantId = randomUUID();
    const userMessageId = randomUUID();
    const streamingId = randomUUID();
    const incognitoMessageId = randomUUID();
    const foreignMessageId = randomUUID();
    fixture.harness.db.db
      .insert(conversations)
      .values([
        { id: conversationId, userId: owner.id, incognito: false, createdAt: now, updatedAt: now },
        { id: incognitoId, userId: owner.id, incognito: true, createdAt: now, updatedAt: now },
        {
          id: foreignConversationId,
          userId: other.id,
          incognito: false,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    fixture.harness.db.db
      .insert(messages)
      .values([
        {
          id: assistantId,
          conversationId,
          userId: owner.id,
          role: "assistant",
          content: "Original cites [1] and [3] and [4].",
          status: "complete",
          sequence: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: userMessageId,
          conversationId,
          userId: owner.id,
          role: "user",
          content: "Question [1]",
          status: "complete",
          sequence: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: streamingId,
          conversationId,
          userId: owner.id,
          role: "assistant",
          content: "Draft [1].",
          status: "streaming",
          sequence: 4,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: incognitoMessageId,
          conversationId: incognitoId,
          userId: owner.id,
          role: "assistant",
          content: "Secret [1].",
          status: "complete",
          sequence: 2,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: foreignMessageId,
          conversationId: foreignConversationId,
          userId: other.id,
          role: "assistant",
          content: "Foreign [1].",
          status: "complete",
          sequence: 2,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    const sourceRows = (
      messageId: string,
      rows: Array<{
        position: number;
        refId: string;
        title: string;
        url?: string;
        kind?: string;
      }>,
    ) =>
      fixture.harness.db.db
        .insert(messageSources)
        .values(
          rows.map((row) => ({
            id: randomUUID(),
            messageId,
            userId: owner.id,
            spaceId: null,
            position: row.position,
            kind: row.kind ?? "web",
            refId: row.refId,
            title: row.title,
            url: row.url ?? null,
            createdAt: now,
          })),
        )
        .run();
    sourceRows(assistantId, [
      { position: 1, refId: "web-1", title: "Guide", url: "https://public.test/guide?q=a&b=c" },
      { position: 2, refId: "web-2", title: "Unused", url: "https://public.test/unused" },
      { position: 3, refId: "note-3", title: "Local note", kind: "note" },
      { position: 4, refId: "web-4", title: "Four", url: "https://public.test/guide?q=a&b=c" },
    ]);
    sourceRows(streamingId, [
      { position: 1, refId: "web-1", title: "Guide", url: "https://public.test/guide?q=a&b=c" },
    ]);
    sourceRows(incognitoMessageId, [
      { position: 1, refId: "web-1", title: "Secret guide", url: "https://private.test/secret" },
    ]);

    async function noteCount(): Promise<number> {
      return noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json()).notes
        .length;
    }

    // Direct save: inline links at 1 and 4, legend retains original-only [3], omits unused [2].
    const direct = await createNote(fixture, owner, {
      title: "Cited direct",
      body: "See [1] and [4].",
      sourceMessageId: assistantId,
    });
    expect(direct.status).toBe(201);
    const directNote = noteSchema.parse(await direct.json());
    expect(directNote.body).toBe(
      `See [\\[1\\]](<${guideDest}>) and [\\[4\\]](<${guideDest}>).\n\n## Sources\n\n- **[1]** [Guide](<${guideDest}>)\n- **[3]** Local note (no link available)\n- **[4]** [Four](<${guideDest}>)\n`,
    );
    expect(directNote.body).not.toContain("Unused");

    // Curated direct body without markers retains original-reply citations in the legend.
    const curated = await createNote(fixture, owner, {
      title: "Curated cited",
      body: "Summary without markers.",
      sourceMessageId: assistantId,
    });
    expect(curated.status).toBe(201);
    const curatedNote = noteSchema.parse(await curated.json());
    expect(curatedNote.body).toContain("- **[1]** [Guide]");
    expect(curatedNote.body).toContain("- **[3]** Local note (no link available)");
    expect(curatedNote.body).toContain("- **[4]** [Four]");
    expect(curatedNote.body).not.toContain("Unused");

    // User-message sources link but never enrich.
    const fromUser = await createNote(fixture, owner, {
      title: "From user",
      body: "See [1].",
      sourceMessageId: userMessageId,
    });
    expect(fromUser.status).toBe(201);
    expect(noteSchema.parse(await fromUser.json()).body).toBe("See [1].");

    // Incognito and foreign sources are rejected without leaking citations.
    const incognitoAttempt = await createNote(fixture, owner, {
      title: "Incognito leak",
      body: "See [1].",
      sourceMessageId: incognitoMessageId,
    });
    expect(incognitoAttempt.status).toBe(400);
    expect(await incognitoAttempt.text()).not.toContain("Secret guide");
    const foreignAttempt = await createNote(fixture, other, {
      title: "Foreign leak",
      body: "See [1].",
      sourceMessageId: assistantId,
    });
    expect(foreignAttempt.status).toBe(400);
    expect(await foreignAttempt.text()).not.toContain("Guide");

    const proposalId = randomUUID();
    const streamingProposalId = randomUUID();
    fixture.harness.db.db
      .insert(noteProposals)
      .values([
        {
          id: proposalId,
          userId: owner.id,
          conversationId,
          sourceMessageId: assistantId,
          title: "Cited proposal",
          body: "Proposal sees [1] and [4].",
          tagsJson: "[]",
          reason: null,
          status: "pending",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: streamingProposalId,
          userId: owner.id,
          conversationId,
          sourceMessageId: streamingId,
          title: "Streaming proposal",
          body: "Draft sees [1].",
          tagsJson: "[]",
          reason: null,
          status: "pending",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // Proposal accept with an edited body enriches only markers kept in the accepted draft.
    const accepted = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${proposalId}/accept`,
      {
        method: "POST",
        body: { body: "Edited [1] and [3]." },
      },
    );
    expect(accepted.status).toBe(200);
    const acceptedParsed = noteProposalAcceptResponseSchema.parse(await accepted.json());
    expect(acceptedParsed.note?.body).toBe(
      `Edited [\\[1\\]](<${guideDest}>) and [3].\n\n## Sources\n\n- **[1]** [Guide](<${guideDest}>)\n- **[3]** Local note (no link available)\n`,
    );
    if (!acceptedParsed.note) throw new Error("Missing proposal note");
    expect(await readFile(notePath(fixture, owner, acceptedParsed.note.id), "utf8")).toContain(
      guideDest,
    );

    // A proposal from a later uncited turn falls back to the cited reply being saved,
    // and its trailing model-written source list is replaced by the canonical section.
    const laterAssistantId = randomUUID();
    fixture.harness.db.db
      .insert(messages)
      .values({
        id: laterAssistantId,
        conversationId,
        userId: owner.id,
        role: "assistant",
        content: "Saved in a later turn.",
        status: "complete",
        sequence: 5,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const fallbackProposalId = randomUUID();
    fixture.harness.db.db
      .insert(noteProposals)
      .values({
        id: fallbackProposalId,
        userId: owner.id,
        conversationId,
        sourceMessageId: laterAssistantId,
        title: "Fallback cited proposal",
        body: "Later sees [1] and [4].\n\nSources:\n[1] https://public.test/guide?q=a&b=c\n[4] https://public.test/guide?q=a&b=c",
        tagsJson: "[]",
        reason: null,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    // A newer cited reply at the same instant must not win the fallback scan.
    const newerAssistantId = randomUUID();
    fixture.harness.db.db
      .insert(messages)
      .values({
        id: newerAssistantId,
        conversationId,
        userId: owner.id,
        role: "assistant",
        content: "Newer reply [1].",
        status: "complete",
        sequence: 6,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    sourceRows(newerAssistantId, [
      {
        position: 1,
        refId: "web-later",
        title: "Later wrong guide",
        url: "https://public.test/later",
      },
    ]);
    const fallbackAccepted = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${fallbackProposalId}/accept`,
      { method: "POST", body: {} },
    );
    expect(fallbackAccepted.status).toBe(200);
    const fallbackParsed = noteProposalAcceptResponseSchema.parse(await fallbackAccepted.json());
    expect(fallbackParsed.note?.body).toBe(
      `Later sees [\\[1\\]](<${guideDest}>) and [\\[4\\]](<${guideDest}>).\n\n## Sources\n\n- **[1]** [Guide](<${guideDest}>)\n- **[3]** Local note (no link available)\n- **[4]** [Four](<${guideDest}>)\n`,
    );
    expect(fallbackParsed.note?.sourceMessageId).toBe(assistantId);
    expect(fallbackParsed.note?.body).not.toContain("Later wrong guide");

    // Streaming sources stay retryable on both boundaries until status and citations commit.
    const countBeforeStreaming = await noteCount();
    const streamingDirect = await createNote(fixture, owner, {
      title: "Too soon",
      body: "See [1].",
      sourceMessageId: streamingId,
    });
    expect(streamingDirect.status).toBe(409);
    expect(await streamingDirect.json()).toMatchObject({ code: "NOTE_SOURCE_STREAMING" });
    const streamingAccept = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${streamingProposalId}/accept`,
      { method: "POST", body: {} },
    );
    expect(streamingAccept.status).toBe(409);
    expect(await streamingAccept.json()).toMatchObject({ code: "NOTE_SOURCE_STREAMING" });
    expect(await noteCount()).toBe(countBeforeStreaming);
    const pending = noteProposalListResponseSchema.parse(
      await (await requestAs(fixture.harness.app, owner, "/api/note-proposals")).json(),
    );
    expect(pending.proposals.find((item) => item.id === streamingProposalId)?.status).toBe(
      "pending",
    );

    fixture.harness.db.db
      .update(messages)
      .set({ status: "complete" })
      .where(eq(messages.id, streamingId))
      .run();
    const secondAccept = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${streamingProposalId}/accept`,
      { method: "POST", body: {} },
    );
    expect(secondAccept.status).toBe(200);
    const secondParsed = noteProposalAcceptResponseSchema.parse(await secondAccept.json());
    expect(secondParsed.note?.body).toContain(`[\\[1\\]](<${guideDest}>)`);

    // Enrichment that would overflow the body limit is rejected without mutation.
    // (Seeded directly in the DB: a 1M-char HTTP body exceeds the transport limit.)
    const maxBody = `[1]${"x".repeat(NOTE_BODY_MAX_CHARS - 3)}`;
    const tooLongProposalId = randomUUID();
    fixture.harness.db.db
      .insert(noteProposals)
      .values({
        id: tooLongProposalId,
        userId: owner.id,
        conversationId,
        sourceMessageId: assistantId,
        title: "Too long proposal",
        body: maxBody,
        tagsJson: "[]",
        reason: null,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const countBeforeLong = await noteCount();
    const tooLongAccept = await requestAs(
      fixture.harness.app,
      owner,
      `/api/note-proposals/${tooLongProposalId}/accept`,
      { method: "POST", body: {} },
    );
    expect(tooLongAccept.status).toBe(400);
    expect(await tooLongAccept.json()).toMatchObject({ code: "NOTE_BODY_TOO_LONG" });
    expect(await noteCount()).toBe(countBeforeLong);
    const tooLongRow = fixture.harness.db.db
      .select({ status: noteProposals.status })
      .from(noteProposals)
      .where(eq(noteProposals.id, tooLongProposalId))
      .get();
    expect(tooLongRow?.status).toBe("pending");

    // Real saved Markdown keeps source URLs after the conversation is deleted.
    const deletedConversation = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${conversationId}`,
      { method: "DELETE" },
    );
    expect(deletedConversation.status).toBe(200);
    const savedFile = await readFile(notePath(fixture, owner, directNote.id), "utf8");
    expect(savedFile).toContain(`[\\[1\\]](<${guideDest}>)`);
    expect(savedFile).toContain("- **[4]** [Four]");
    const reread = await readNoteRequest(fixture, owner, directNote.id);
    expect(noteSchema.parse(await reread.json()).body).toBe(directNote.body);
  });

  it("resolves note links, backlinks, related suggestions, and broken-link reviews", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const targetResponse = await createNote(fixture, owner, {
      title: "RC4 release",
      body: "Release body.",
      tags: ["release"],
    });
    expect(targetResponse.status).toBe(201);
    const target = noteSchema.parse(await targetResponse.json());
    const sourceResponse = await createNote(fixture, owner, {
      title: "RC4 roadmap",
      body: "Ship per [[RC4 release]] and [[Missing target]].",
      tags: ["release"],
    });
    expect(sourceResponse.status).toBe(201);
    const source = noteSchema.parse(await sourceResponse.json());

    const backlinksResponse = await requestAs(
      fixture.harness.app,
      owner,
      `/api/notes/${target.id}/backlinks`,
    );
    expect(backlinksResponse.status).toBe(200);
    expect(await backlinksResponse.json()).toEqual({
      backlinks: [{ id: source.id, title: "RC4 roadmap" }],
    });
    const foreignBacklinks = await requestAs(
      fixture.harness.app,
      fixture.other,
      `/api/notes/${target.id}/backlinks`,
    );
    expect(foreignBacklinks.status).toBe(403);

    const relatedResponse = await requestAs(fixture.harness.app, owner, "/api/notes/related", {
      method: "POST",
      body: {
        title: "Release notes draft",
        tags: ["release"],
        body: "Draft about the RC4 release.",
      },
    });
    expect(relatedResponse.status).toBe(200);
    const related = (await relatedResponse.json()) as {
      related: Array<{ id: string; linkable: boolean }>;
      links: Array<{ title: string; issue: string | null }>;
    };
    expect(related.related.map((entry) => entry.id)).toContain(target.id);
    expect(related.related.find((entry) => entry.id === target.id)?.linkable).toBe(true);

    const reviewsResponse = await listNoteReviews(fixture, owner);
    expect(reviewsResponse.status).toBe(200);
    const reviews = noteReviewResponseSchema.parse(await reviewsResponse.json());
    expect(reviews.counts.brokenLink).toBe(1);
    const broken = reviews.reviews.find((review) => review.kind === "broken-link");
    expect(broken?.id).toBe(`broken-link:${source.id}`);
    expect(broken?.linkIssues).toEqual([{ title: "Missing target", issue: "missing" }]);

    // Fixing the target title in the source removes the broken-link review.
    const fixed = await updateNote(fixture, owner, source.id, {
      body: "Ship per [[RC4 release]].",
    });
    expect(fixed.status).toBe(200);
    const afterFix = noteReviewResponseSchema.parse(
      await (await listNoteReviews(fixture, owner)).json(),
    );
    expect(afterFix.counts.brokenLink).toBe(0);
  });

  it("recovers an interrupted automatic note create on manual accept without duplicating", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const conversationResponse = await requestAs(fixture.harness.app, owner, "/api/conversations", {
      method: "POST",
      body: {},
    });
    const conversation = conversationSchema.parse(await conversationResponse.json());
    const proposalId = randomUUID();
    const recoveredNoteId = randomUUID();
    const startedAuditId = randomUUID();
    const timestamp = new Date("2026-12-19T12:00:00.000Z");
    const recoveredNote = noteFixture({
      id: recoveredNoteId,
      title: "Recovered note",
      body: "Recovered body.",
      tags: ["garden"],
    });
    await writeNoteFile(fixture.harness.vaultRoot, owner.id, recoveredNote);
    fixture.harness.db.db
      .insert(noteProposals)
      .values({
        id: proposalId,
        userId: owner.id,
        conversationId: conversation.id,
        sourceMessageId: null,
        title: recoveredNote.title,
        body: recoveredNote.body,
        tagsJson: JSON.stringify(recoveredNote.tags),
        reason: null,
        status: "pending",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    fixture.harness.db.db
      .insert(auditEvents)
      .values({
        id: startedAuditId,
        userId: owner.id,
        action: "note.proposal_auto_approval_started",
        targetType: "note",
        targetId: recoveredNoteId,
        metadataJson: JSON.stringify({
          proposalId,
          action: "create",
          conversationId: conversation.id,
          messageId: randomUUID(),
        }),
        createdAt: timestamp,
      })
      .run();
    const options = {
      auth: fixture.harness.auth,
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      usageConfig: fixture.harness.usageConfig,
      vaultRoot: fixture.harness.vaultRoot,
      trustedOrigins: fixture.harness.config.trustedOrigins,
      now: () => fixture.harness.clock.now,
    };
    const result = await acceptStoredNoteProposal(options, {
      userId: owner.id,
      proposalId,
      input: {},
      mode: "manual",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected recovered accept");
    expect(result.note?.id).toBe(recoveredNoteId);
    expect(result.proposal).toMatchObject({ id: proposalId, status: "accepted" });
    const notes = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(notes.notes.map((note) => note.id)).toEqual([recoveredNoteId]);
    const audits = fixture.harness.db.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.userId, owner.id))
      .all();
    expect(audits.find((audit) => audit.id === startedAuditId)?.action).toBe(
      "note.proposal_auto_accepted",
    );
    expect(
      audits.filter(
        (audit) => audit.action === "note.proposal_accepted" && audit.targetId === proposalId,
      ),
    ).toHaveLength(1);

    const again = await acceptStoredNoteProposal(options, {
      userId: owner.id,
      proposalId,
      input: {},
      mode: "manual",
    });
    expect(again).toMatchObject({ ok: false, status: 409, code: "NOTE_PROPOSAL_RESOLVED" });
  });

  it("returns a conflict when an interrupted note create left different contents", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;
    const conversationResponse = await requestAs(fixture.harness.app, owner, "/api/conversations", {
      method: "POST",
      body: {},
    });
    const conversation = conversationSchema.parse(await conversationResponse.json());
    const proposalId = randomUUID();
    const existingNoteId = randomUUID();
    const startedAuditId = randomUUID();
    const timestamp = new Date("2026-12-19T12:00:00.000Z");
    const existingNote = noteFixture({
      id: existingNoteId,
      title: "Recovered note",
      body: "Existing different body.",
      tags: ["garden"],
    });
    await writeNoteFile(fixture.harness.vaultRoot, owner.id, existingNote);
    fixture.harness.db.db
      .insert(noteProposals)
      .values({
        id: proposalId,
        userId: owner.id,
        conversationId: conversation.id,
        sourceMessageId: null,
        title: "Recovered note",
        body: "Proposed body.",
        tagsJson: JSON.stringify(["garden"]),
        reason: null,
        status: "pending",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    fixture.harness.db.db
      .insert(auditEvents)
      .values({
        id: startedAuditId,
        userId: owner.id,
        action: "note.proposal_auto_approval_started",
        targetType: "note",
        targetId: existingNoteId,
        metadataJson: JSON.stringify({
          proposalId,
          action: "create",
          conversationId: conversation.id,
          messageId: randomUUID(),
        }),
        createdAt: timestamp,
      })
      .run();
    const options = {
      auth: fixture.harness.auth,
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      usageConfig: fixture.harness.usageConfig,
      vaultRoot: fixture.harness.vaultRoot,
      trustedOrigins: fixture.harness.config.trustedOrigins,
      now: () => fixture.harness.clock.now,
    };
    const result = await acceptStoredNoteProposal(options, {
      userId: owner.id,
      proposalId,
      input: {},
      mode: "manual",
    });
    expect(result).toEqual({
      ok: false,
      status: 409,
      code: "NOTE_PROPOSAL_CONFLICT",
      error: "This note already exists with different contents. Review it before continuing.",
    });
    const row = fixture.harness.db.db
      .select({ status: noteProposals.status })
      .from(noteProposals)
      .where(eq(noteProposals.id, proposalId))
      .get();
    expect(row?.status).toBe("pending");
    const notes = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(notes.notes.map((note) => note.id)).toEqual([existingNoteId]);
    const started = fixture.harness.db.db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.id, startedAuditId))
      .get();
    expect(started?.action).toBe("note.proposal_auto_approval_started");
  });
});
