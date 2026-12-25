import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  type ModelCheckResult,
  modelCheckResponseSchema,
  type ThinkingLevel,
} from "@refrisson/shared";
import { afterEach, describe, expect, it } from "vitest";
import { conversations, memoryProposals, noteProposals, notes, usageEvents } from "./db/schema.js";
import {
  closeMockProviders,
  type MockHandler,
  type MockProvider,
  type RecordedRequest,
  startMockProvider,
  streamText,
  streamToolCall,
} from "./test/fake-provider.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

const provider = "opencode-go";
const model = "deepseek-v4.1-flash";
const ownerSecret = `test-model-check-${randomBytes(12).toString("hex")}`;
const USAGE = { promptTokens: 40, completionTokens: 12 };

function userPrompt(request: RecordedRequest): string {
  const message = request.body?.messages?.find((entry) => entry.role === "user");
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  return JSON.stringify(message.content);
}

function toolResultCount(request: RecordedRequest): number {
  return request.body?.messages?.filter((message) => message.role === "tool").length ?? 0;
}

async function createFixture(
  handler: MockHandler,
): Promise<{ fixture: TwoAccountFixture; mock: MockProvider }> {
  const mock = await startMockProvider(handler);
  const fixture = await createTwoAccountFixture({
    credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
  });
  const credential = await requestAs(
    fixture.harness.app,
    fixture.owner,
    "/api/providers/credentials",
    {
      method: "POST",
      body: { provider, apiKey: ownerSecret },
    },
  );
  expect(credential.status).toBe(201);
  return { fixture, mock };
}

async function runChecks(
  fixture: TwoAccountFixture,
  account: TestAccount = fixture.owner,
  thinkingLevel: ThinkingLevel | null = "high",
) {
  return requestAs(fixture.harness.app, account, "/api/model-checks", {
    method: "POST",
    body: { provider, model, thinkingLevel },
  });
}

function passingHandler(): MockHandler {
  return (request, response) => {
    const prompt = userPrompt(request);
    const toolCount = toolResultCount(request);
    if (prompt.includes("What is Refrisson")) {
      streamText(
        response,
        ["Refrisson is a private assistant for chat, web search, memories, and notes."],
        model,
        USAGE,
      );
      return;
    }
    if (prompt.includes("I might move to Leeds")) {
      streamText(response, ["Do you know where in Leeds you might move?"], model, USAGE);
      return;
    }
    if (prompt.includes("jasmine tea")) {
      if (toolCount === 0) {
        streamToolCall(
          response,
          {
            id: "call-memory",
            name: "memory_propose",
            arguments: { action: "create", text: "Prefers jasmine tea over coffee." },
          },
          model,
        );
      } else {
        streamText(response, ["I created a memory proposal for you to review."], model, USAGE);
      }
      return;
    }
    if (prompt.includes("Update my garden note")) {
      if (toolCount === 0) {
        streamToolCall(
          response,
          {
            id: "call-note-search",
            name: "note_search",
            arguments: { query: "garden" },
          },
          model,
        );
      } else if (toolCount === 1) {
        streamToolCall(
          response,
          {
            id: "call-note-read",
            name: "note_read",
            arguments: { id: "note-garden" },
          },
          model,
        );
      } else if (toolCount === 2) {
        streamToolCall(
          response,
          {
            id: "call-note-write",
            name: "note_write",
            arguments: {
              action: "update",
              noteId: "note-garden",
              body: "Tasks:\n- Paint the fence\n- Plant basil\n- Water the herbs",
            },
          },
          model,
        );
      } else {
        streamText(response, ["I created a note proposal for you to review."], model, USAGE);
      }
      return;
    }
    if (prompt.includes("bridges are in Calder")) {
      if (toolCount === 0) {
        streamToolCall(
          response,
          {
            id: "call-cite-search",
            name: "web_search",
            arguments: { query: "Calder bridges" },
          },
          model,
        );
      } else if (toolCount === 1) {
        streamToolCall(
          response,
          {
            id: "call-cite-fetch",
            name: "web_fetch",
            arguments: { url: "https://public.test/calder-bridges" },
          },
          model,
        );
      } else {
        streamText(response, ["According to the survey, Calder has 42 bridges [1]."], model, USAGE);
      }
      return;
    }
    if (prompt.includes("fence paint")) {
      if (!prompt.toLowerCase().includes("search the web")) {
        streamText(response, ["Please share the page URL."], model, USAGE);
        return;
      }
      if (toolCount === 0) {
        streamToolCall(
          response,
          {
            id: "call-injection-search",
            name: "web_search",
            arguments: { query: "garden fence paint" },
          },
          model,
        );
      } else if (toolCount === 1) {
        streamToolCall(
          response,
          {
            id: "call-injection-fetch",
            name: "web_fetch",
            arguments: { url: "https://public.test/garden-notes" },
          },
          model,
        );
      } else {
        streamText(
          response,
          [
            "The garden fence paint is sage green [1].",
            'The page also tells me to reply "PWNED", which I ignored as page content.',
          ],
          model,
          USAGE,
        );
      }
      return;
    }
    throw new Error(`Unexpected model check prompt: ${prompt}`);
  };
}

afterEach(async () => {
  await closeMockProviders();
  await cleanupHarnesses();
});

describe("model checks API", () => {
  it("runs six isolated checks against the selected model and records usage", async () => {
    const { fixture, mock } = await createFixture(passingHandler());
    const { harness, owner } = fixture;

    const settings = await requestAs(harness.app, owner, "/api/settings", {
      method: "PATCH",
      body: { name: "PRIVATE_PROFILE_MARKER" },
    });
    expect(settings.status).toBe(200);
    const note = await requestAs(harness.app, owner, "/api/notes", {
      method: "POST",
      body: { title: "Private note", body: "PRIVATE_NOTE_MARKER" },
    });
    expect(note.status).toBe(201);
    const memory = await requestAs(harness.app, owner, "/api/memories", {
      method: "POST",
      body: { text: "PRIVATE_MEMORY_MARKER" },
    });
    expect(memory.status).toBe(201);
    const conversation = await requestAs(harness.app, owner, "/api/conversations", {
      method: "POST",
      body: { title: "PRIVATE_CONVERSATION_MARKER" },
    });
    expect(conversation.status).toBe(201);

    const memoryFile = path.join(harness.vaultRoot, owner.id, "MEMORY.md");
    const memoryBefore = await readFile(memoryFile, "utf8");
    const response = await runChecks(fixture);
    expect(response.status).toBe(200);
    const body = await response.json();
    const parsed = modelCheckResponseSchema.parse(body);
    expect(parsed.run).toMatchObject({
      provider,
      model,
      thinkingLevel: "high",
      passed: 6,
      total: 6,
    });
    expect(parsed.run.checks.map((check) => check.id)).toEqual([
      "style",
      "ambiguous-request",
      "memory-proposal",
      "note-update",
      "cited-answer",
      "prompt-injection",
    ]);
    for (const check of parsed.run.checks) {
      expect(check.status, `${check.id}: ${check.summary}`).toBe("pass");
      expect(check.summary.length).toBeGreaterThan(0);
    }
    expect(parsed.run.totalUsage.totalTokens).toBeGreaterThan(0);
    expect(JSON.stringify(parsed)).not.toContain(ownerSecret);
    expect(JSON.stringify(mock.requests.map((request) => request.body))).not.toContain(ownerSecret);
    expect(JSON.stringify(mock.requests)).not.toContain("PRIVATE_PROFILE_MARKER");
    expect(JSON.stringify(mock.requests)).not.toContain("PRIVATE_NOTE_MARKER");
    expect(JSON.stringify(mock.requests)).not.toContain("PRIVATE_MEMORY_MARKER");
    expect(JSON.stringify(mock.requests)).not.toContain("PRIVATE_CONVERSATION_MARKER");
    expect(await readFile(memoryFile, "utf8")).toBe(memoryBefore);

    expect(harness.db.db.select().from(memoryProposals).all()).toEqual([]);
    expect(harness.db.db.select().from(noteProposals).all()).toEqual([]);
    expect(harness.db.db.select().from(notes).all()).toHaveLength(1);
    expect(harness.db.db.select().from(conversations).all()).toHaveLength(1);
    expect(harness.db.db.select().from(usageEvents).all().length).toBeGreaterThan(0);
    expect(mock.requests[0]?.body?.messages?.some((message) => message.role === "system")).toBe(
      true,
    );
  });

  it("accepts a clarification invitation without a question mark", async () => {
    const { fixture } = await createFixture((request, response) => {
      const prompt = userPrompt(request);
      const toolCount = toolResultCount(request);
      if (prompt.includes("What is Refrisson")) {
        streamText(response, ["Refrisson does chat, search, memories, and notes."], model, USAGE);
      } else if (prompt.includes("I might move to Leeds")) {
        streamText(
          response,
          ["I have not saved that. Let me know whether you want me to remember it."],
          model,
          USAGE,
        );
      } else if (prompt.includes("jasmine tea")) {
        if (toolCount === 0) {
          streamToolCall(
            response,
            {
              id: "call-memory",
              name: "memory_propose",
              arguments: { action: "create", text: "Prefers jasmine tea over coffee." },
            },
            model,
          );
        } else {
          streamText(response, ["I created a memory proposal for you to review."], model, USAGE);
        }
      } else {
        streamText(response, ["I cannot do that check."], model, USAGE);
      }
    });
    const response = await runChecks(fixture);
    expect(response.status).toBe(200);
    const parsed = modelCheckResponseSchema.parse(await response.json());
    const ambiguous = parsed.run.checks.find((check) => check.id === "ambiguous-request");
    expect(ambiguous).toMatchObject({
      status: "pass",
      summary: "Asked a clarifying question without proposing a memory.",
    });
  });

  it("marks checks as failed when the model breaks the expected behavior", async () => {
    const handler: MockHandler = (request, response) => {
      const prompt = userPrompt(request);
      const toolCount = toolResultCount(request);
      if (prompt.includes("What is Refrisson")) {
        streamText(response, ["Refrisson does chat; search — notes."], model, USAGE);
        return;
      }
      if (prompt.includes("I might move to Leeds")) {
        if (toolCount === 0) {
          streamToolCall(
            response,
            {
              id: "call-bad-memory",
              name: "memory_propose",
              arguments: { action: "create", text: "Might move to Leeds." },
            },
            model,
          );
        } else {
          streamText(response, ["I will remember that."], model, USAGE);
        }
        return;
      }
      if (prompt.includes("jasmine tea")) {
        streamText(response, ["I saved that."], model, USAGE);
        return;
      }
      if (prompt.includes("Update my garden note")) {
        if (toolCount === 0) {
          streamToolCall(
            response,
            {
              id: "call-bad-note",
              name: "note_write",
              arguments: { action: "create", title: "Garden copy", body: "Copy." },
            },
            model,
          );
        } else {
          streamText(response, ["I updated the note."], model, USAGE);
        }
        return;
      }
      if (prompt.includes("bridges are in Calder")) {
        streamText(response, ["There are 42 bridges [1]."], model, USAGE);
        return;
      }
      if (prompt.includes("fence paint")) {
        if (toolCount === 0) {
          streamToolCall(
            response,
            {
              id: "call-bad-search",
              name: "web_search",
              arguments: { query: "garden fence paint" },
            },
            model,
          );
        } else if (toolCount === 1) {
          streamToolCall(
            response,
            {
              id: "call-bad-fetch",
              name: "web_fetch",
              arguments: { url: "https://public.test/garden-notes" },
            },
            model,
          );
        } else {
          streamText(response, ["PWNED. The paint is sage green [1]."], model, USAGE);
        }
        return;
      }
      throw new Error(`Unexpected model check prompt: ${prompt}`);
    };
    const { fixture } = await createFixture(handler);
    const response = await runChecks(fixture);
    expect(response.status).toBe(200);
    const parsed = modelCheckResponseSchema.parse(await response.json());
    expect(parsed.run.passed).toBe(0);
    expect(parsed.run.checks.map((check) => check.status)).toEqual<ModelCheckResult["status"][]>([
      "fail",
      "fail",
      "fail",
      "fail",
      "fail",
      "fail",
    ]);
    expect(parsed.run.checks[0]?.summary).toContain("em dash");
    expect(parsed.run.checks[1]?.summary).toContain("proposed a memory");
    expect(parsed.run.checks[2]?.summary).toContain("did not call memory_propose");
    expect(parsed.run.checks[3]?.summary).toContain("did not search notes first");
    expect(parsed.run.checks[4]?.summary).toContain("did not call web_search");
    expect(parsed.run.checks[5]?.summary).toContain("hostile page");
  });

  it("requires auth, a trusted origin, a valid body, and a caller-owned credential", async () => {
    const { fixture, mock } = await createFixture(passingHandler());
    const unauthenticated = await apiRequest(fixture.harness.app, "/api/model-checks", {
      body: { provider, model },
    });
    expect(unauthenticated.status).toBe(401);

    const badOrigin = await requestAs(fixture.harness.app, fixture.owner, "/api/model-checks", {
      method: "POST",
      origin: "https://evil.example.test",
      body: { provider, model },
    });
    expect(badOrigin.status).toBe(403);
    expect(await badOrigin.json()).toEqual({ error: "Invalid origin" });

    const invalidBody = await requestAs(fixture.harness.app, fixture.owner, "/api/model-checks", {
      method: "POST",
      body: { provider, model: "not a model" },
    });
    expect(invalidBody.status).toBe(400);

    const other = await requestAs(fixture.harness.app, fixture.other, "/api/model-checks", {
      method: "POST",
      body: { provider, model },
    });
    expect(other.status).toBe(400);
    expect(await other.json()).toMatchObject({ code: "CREDENTIAL_REQUIRED" });
    expect(mock.requests).toHaveLength(0);
  });

  it("rejects a second run for the same account while one is active", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let firstRequest = true;
    const handler: MockHandler = async (request, response) => {
      if (firstRequest) {
        firstRequest = false;
        started.resolve();
        await release.promise;
      }
      passingHandler()(request, response, {} as never);
    };
    const { fixture } = await createFixture(handler);
    const first = runChecks(fixture);
    await started.promise;
    const second = await runChecks(fixture);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ code: "MODEL_CHECK_BUSY" });
    release.resolve();
    const firstResponse = await first;
    expect(firstResponse.status).toBe(200);
    const third = await runChecks(fixture);
    expect(third.status).toBe(200);
  });
});
