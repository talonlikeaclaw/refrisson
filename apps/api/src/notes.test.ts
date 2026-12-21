import { randomBytes, randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  conversationSchema,
  noteDeleteResponseSchema,
  noteDraftResponseSchema,
  noteListResponseSchema,
  noteProposalAcceptResponseSchema,
  noteProposalDismissResponseSchema,
  noteProposalListResponseSchema,
  noteSchema,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { noteProposals, notes as notesTable } from "./db/schema.js";
import { NoteFileError, parseNoteFile, rebuildNoteIndex, serializeNoteFile } from "./notes.js";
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
      body: "\n---\n\n- Paint the fence\n- Buy sage green paint\n",
    });
    const file = serializeNoteFile(note);
    expect(file).toContain("format: refrisson-note-v1");
    expect(file).toContain("title: Garden: plan | spring");
    expect(file).toContain("tags: garden, home projects");
    expect(file).toContain("source_url: https://example.test/garden?ref=1");
    expect(file).toContain("epistemic: opinion");
    expect(parseNoteFile(file)).toEqual(note);
    expect(parseNoteFile(file, note.id)).toEqual(note);
    const legacy = parseNoteFile(
      file
        .replace("source_url: https://example.test/garden?ref=1\n", "")
        .replace("epistemic: opinion\n", ""),
    );
    expect(legacy.sourceUrl).toBeNull();
    expect(legacy.epistemic).toBeNull();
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
        epistemic: "verified",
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
    const urlNote = noteSchema.parse(await urlResponse.json());
    expect(urlNote).toMatchObject({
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

    fixture.harness.clock.now = new Date("2026-12-19T12:01:00.000Z");
    const textResponse = await ingestNote(fixture, owner, {
      kind: "text",
      text: "## Bins schedule\r\n\r\nBins go out on Tuesday.",
      tags: ["home"],
    });
    expect(textResponse.status).toBe(201);
    const textNote = noteSchema.parse(await textResponse.json());
    expect(textNote).toMatchObject({
      title: "Bins schedule",
      body: "## Bins schedule\n\nBins go out on Tuesday.",
      tags: ["home"],
      sourceUrl: null,
    });
    expect((await readFile(notePath(fixture, owner, textNote.id), "utf8")).startsWith("---")).toBe(
      true,
    );

    const titledResponse = await ingestNote(fixture, owner, {
      kind: "text",
      text: "Body text",
      title: "  Custom\tcapture  ",
    });
    expect(titledResponse.status).toBe(201);
    expect(noteSchema.parse(await titledResponse.json())).toMatchObject({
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
    const curated = noteSchema.parse(await curatedResponse.json());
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

    modelReply = "not json";
    const fallbackResponse = await ingestNote(fixture, owner, {
      kind: "url",
      url: "https://public.test/fallback",
      title: "My fence notes",
    });
    expect(fallbackResponse.status).toBe(201);
    const fallback = noteSchema.parse(await fallbackResponse.json());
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
    const curated = noteSchema.parse(await curatedResponse.json());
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
    const fallback = noteSchema.parse(await fallbackResponse.json());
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
    const note = noteSchema.parse(await response.json());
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
    const note = noteSchema.parse(await response.json());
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

    const ownerNote = noteSchema.parse(
      await (await ingestNote(fixture, owner, { kind: "text", text: "Owner capture" })).json(),
    );
    const otherNote = noteSchema.parse(
      await (await ingestNote(fixture, other, { kind: "text", text: "Other capture" })).json(),
    );
    const ownerList = noteListResponseSchema.parse(await (await listNotes(fixture, owner)).json());
    expect(ownerList.notes.map((note) => note.id)).toEqual([ownerNote.id]);
    const otherList = noteListResponseSchema.parse(await (await listNotes(fixture, other)).json());
    expect(otherList.notes.map((note) => note.id)).toEqual([otherNote.id]);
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
});
