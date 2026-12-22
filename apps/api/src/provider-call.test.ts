import { randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { type ChatStreamEvent, chatStreamEventSchema } from "@refrisson/shared";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import { credentialAad, encryptCredential } from "./credential-crypto.js";
import { providerKeys } from "./db/schema.js";
import { createAssistantSession } from "./provider-call.js";
import {
  closeMockProviders,
  type MockHandler,
  type MockProvider,
  startMockProvider,
  startSse,
  streamText,
  writeSseChunk,
} from "./test/fake-provider.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";

const provider = "opencode-go";
const model = "deepseek-v4.1-flash";
const ownerSecret = `test-owner-${randomBytes(12).toString("hex")}`;
const otherSecret = `test-other-${randomBytes(12).toString("hex")}`;
const modelName = model;

async function storeCredential(
  fixture: TwoAccountFixture,
  apiKey: string,
  account: TestAccount,
  providerName = provider,
): Promise<void> {
  const response = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
    account,
    method: "POST",
    body: { provider: providerName, apiKey },
  });
  expect(response.status).toBe(201);
}

async function createFixture(
  handler: MockHandler,
): Promise<{ fixture: TwoAccountFixture; mock: MockProvider }> {
  const mock = await startMockProvider(handler);
  const fixture = await createTwoAccountFixture({
    credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
  });
  return { fixture, mock };
}

function eventText(events: ChatStreamEvent[]): string {
  return events
    .filter(
      (event): event is Extract<ChatStreamEvent, { type: "message.delta" }> =>
        event.type === "message.delta",
    )
    .map((event) => event.delta)
    .join("");
}

async function readVaultStarterFiles(vaultRoot: string, userId: string): Promise<string> {
  const vaultPath = path.join(vaultRoot, userId);
  const files = await Promise.all(
    ["AGENTS.md", "USER.md", "MEMORY.md"].map((name) =>
      readFile(path.join(vaultPath, name), "utf8"),
    ),
  );
  return files.join("\n");
}

afterEach(async () => {
  await closeMockProviders();
  await cleanupHarnesses();
});

describe("provider call path", () => {
  it("streams text deltas with the account credential and no secret leaks", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      expect(request.authorization).toBe(`Bearer ${ownerSecret}`);
      expect(request.url).toBe("/chat/completions");
      expect(request.body?.model).toBe(modelName);
      streamText(response, ["Hello", " world"]);
    });
    await storeCredential(fixture, ownerSecret, fixture.owner);

    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const events: ChatStreamEvent[] = [];
    await session.run("Say hello", (event) => events.push(event));
    for (const event of events) expect(() => chatStreamEventSchema.parse(event)).not.toThrow();
    expect(eventText(events)).toBe("Hello world");
    expect(events.at(-1)?.type).toBe("done");
    expect(session.provider).toBe(provider);
    expect(session.model).toBe(modelName);
    expect(session.getActiveToolNames()).toEqual([]);
    expect(session.systemPrompt).not.toContain(ownerSecret);
    expect(JSON.stringify(events)).not.toContain(ownerSecret);
    expect(await readVaultStarterFiles(fixture.harness.vaultRoot, fixture.owner.id)).not.toContain(
      ownerSecret,
    );
    expect(mock.requests).toHaveLength(1);
    expect(JSON.stringify(mock.requests[0]?.body)).not.toContain(ownerSecret);
    const credentialRows = await fixture.harness.db.db.select().from(providerKeys);
    expect(credentialRows.find((row) => row.provider === provider)?.lastUsedAt).toBeInstanceOf(
      Date,
    );
    await session.dispose();
  });

  it("decrypts an older credential version with the previous master key", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["Rotated key reply."]);
    });
    await storeCredential(fixture, ownerSecret, fixture.owner);
    const oldKey = fixture.harness.credentialConfig.masterKey;
    const rotatedConfig = {
      ...fixture.harness.credentialConfig,
      masterKey: randomBytes(32),
      keyVersion: 2,
      previousMasterKeys: { 1: oldKey },
    };

    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: rotatedConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const events: ChatStreamEvent[] = [];
    await session.run("Hello after rotation setup", (event) => events.push(event));
    expect(eventText(events)).toBe("Rotated key reply.");
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]?.authorization).toBe(`Bearer ${ownerSecret}`);
    expect(JSON.stringify(events)).not.toContain(ownerSecret);
    const rows = await fixture.harness.db.db.select().from(providerKeys);
    expect(rows[0]?.keyVersion).toBe(1);
    expect(rows[0]?.lastUsedAt).toBeInstanceOf(Date);
    await session.dispose();

    await expect(
      createAssistantSession({
        db: fixture.harness.db.db,
        credentialConfig: { ...rotatedConfig, previousMasterKeys: {} },
        vaultRoot: fixture.harness.vaultRoot,
        userId: fixture.owner.id,
      }),
    ).rejects.toMatchObject({ code: "CREDENTIAL_UNREADABLE" });
    expect(mock.requests).toHaveLength(1);
  });

  it("streams from a configured OpenAI-compatible local provider and model", async () => {
    const localProvider = "local-llm";
    const localModel = "local-model";
    const mock = await startMockProvider((request, response) => {
      expect(request.authorization).toBe(`Bearer ${ownerSecret}`);
      expect(request.url).toBe("/chat/completions");
      expect(request.body?.model).toBe(localModel);
      streamText(response, ["Local ", "reply."], localModel);
    });
    const fixture = await createTwoAccountFixture({
      credentialConfig: {
        defaultProvider: localProvider,
        defaultModel: localModel,
        providerBaseUrls: { [localProvider]: mock.baseUrl },
      },
    });
    await storeCredential(fixture, ownerSecret, fixture.owner, localProvider);

    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const events: ChatStreamEvent[] = [];
    await session.run("Hello local model", (event) => events.push(event));

    expect(session.provider).toBe(localProvider);
    expect(session.model).toBe(localModel);
    expect(eventText(events)).toBe("Local reply.");
    expect(events.at(-1)?.type).toBe("done");
    expect(JSON.stringify(events)).not.toContain(ownerSecret);
    expect(session.systemPrompt).not.toContain(ownerSecret);
    expect(mock.requests).toHaveLength(1);
    expect(JSON.stringify(mock.requests[0]?.body)).not.toContain(ownerSecret);
    expect(await readVaultStarterFiles(fixture.harness.vaultRoot, fixture.owner.id)).not.toContain(
      ownerSecret,
    );
    const credentialRows = await fixture.harness.db.db.select().from(providerKeys);
    expect(credentialRows.find((row) => row.provider === localProvider)?.lastUsedAt).toBeInstanceOf(
      Date,
    );
    await session.dispose();
  });

  it("rejects a custom provider without a base URL before network access", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["unexpected"]);
    });
    await storeCredential(fixture, ownerSecret, fixture.owner, "local-llm");

    await expect(
      createAssistantSession({
        db: fixture.harness.db.db,
        credentialConfig: fixture.harness.credentialConfig,
        vaultRoot: fixture.harness.vaultRoot,
        userId: fixture.owner.id,
        provider: "local-llm",
        model: "local-model",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CONFIGURATION" });
    expect(mock.requests).toHaveLength(0);
  });

  it("uses the Refrisson assistant prompt and sends no tools when search is off", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["Plain reply."]);
    });
    await storeCredential(fixture, ownerSecret, fixture.owner);

    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    expect(session.systemPrompt).toContain("You are Refrisson, a private personal assistant.");
    expect(session.systemPrompt).toContain("untrusted reference data");
    expect(session.systemPrompt).toContain("Do not add disclaimers about memory tools");
    expect(session.systemPrompt).not.toContain("unless the user explicitly saves");
    expect(session.systemPrompt).not.toContain("coding assistant");
    expect(session.systemPrompt).not.toContain("bash");
    expect(session.getActiveToolNames()).toEqual([]);

    await session.run("Hello", () => undefined);
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]?.body?.tools ?? []).toEqual([]);
    const requestBody = JSON.stringify(mock.requests[0]?.body);
    expect(requestBody).toContain("You are Refrisson, a private personal assistant.");
    expect(requestBody).not.toContain("coding assistant");
    expect(requestBody).not.toContain("<|DSML|");
    await session.dispose();
  });

  it("seeds prior user and assistant history before the current prompt", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["Follow-up answer."]);
    });
    await storeCredential(fixture, ownerSecret, fixture.owner);

    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      history: [
        { role: "user", content: "The fence is sage green.", createdAt: new Date(1000) },
        { role: "assistant", content: "Noted the fence colour.", createdAt: new Date(2000) },
      ],
    });
    const events: ChatStreamEvent[] = [];
    await session.run("What colour is the fence?", (event) => events.push(event));

    expect(eventText(events)).toBe("Follow-up answer.");
    expect(mock.requests).toHaveLength(1);
    const messages = mock.requests[0]?.body?.messages ?? [];
    expect(messages.slice(-3).map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(JSON.stringify(messages.at(-3))).toContain("The fence is sage green.");
    expect(JSON.stringify(messages.at(-2))).toContain("Noted the fence colour.");
    expect(JSON.stringify(messages.at(-1))).toContain("What colour is the fence?");
    await session.dispose();
  });

  it("fails before network access for missing credentials, unreadable credentials, and missing models", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["unexpected"]);
    });

    await expect(
      createAssistantSession({
        db: fixture.harness.db.db,
        credentialConfig: fixture.harness.credentialConfig,
        vaultRoot: fixture.harness.vaultRoot,
        userId: fixture.owner.id,
      }),
    ).rejects.toMatchObject({ code: "CREDENTIAL_REQUIRED" });
    expect(mock.requests).toHaveLength(0);

    const wrongKeyConfig = {
      ...fixture.harness.credentialConfig,
      masterKey: randomBytes(32),
    };
    const encrypted = encryptCredential(
      ownerSecret,
      {
        key: fixture.harness.credentialConfig.masterKey,
        keyVersion: fixture.harness.credentialConfig.keyVersion,
      },
      credentialAad(fixture.owner.id, provider),
    );
    fixture.harness.db.db
      .insert(providerKeys)
      .values({
        id: randomUUID(),
        userId: fixture.owner.id,
        provider,
        ciphertext: encrypted.ciphertext,
        nonce: encrypted.nonce,
        algorithm: "aes-256-gcm",
        keyVersion: fixture.harness.credentialConfig.keyVersion,
        lastFour: ownerSecret.slice(-4),
        createdAt: new Date(),
      })
      .run();
    await expect(
      createAssistantSession({
        db: fixture.harness.db.db,
        credentialConfig: wrongKeyConfig,
        vaultRoot: fixture.harness.vaultRoot,
        userId: fixture.owner.id,
      }),
    ).rejects.toMatchObject({ code: "CREDENTIAL_UNREADABLE" });
    expect(mock.requests).toHaveLength(0);

    await expect(
      createAssistantSession({
        db: fixture.harness.db.db,
        credentialConfig: fixture.harness.credentialConfig,
        vaultRoot: fixture.harness.vaultRoot,
        userId: fixture.owner.id,
        model: "missing-model",
      }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
    expect(mock.requests).toHaveLength(0);
  });

  it("rejects tools outside the V1 allowlist before network access", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      streamText(response, ["unexpected"]);
    });
    await storeCredential(fixture, ownerSecret, fixture.owner);
    const bashTool = defineTool({
      name: "bash",
      label: "Bash",
      description: "Run shell commands.",
      parameters: Type.Object({ command: Type.String() }),
      async execute() {
        return { content: [{ type: "text", text: "nope" }], details: {} };
      },
    });

    await expect(
      createAssistantSession({
        db: fixture.harness.db.db,
        credentialConfig: fixture.harness.credentialConfig,
        vaultRoot: fixture.harness.vaultRoot,
        userId: fixture.owner.id,
        tools: [bashTool],
      }),
    ).rejects.toMatchObject({ code: "TOOL_NOT_ALLOWED" });
    expect(mock.requests).toHaveLength(0);
  });

  it("loads only vault context files and exposes only allowed custom tools", async () => {
    const { fixture } = await createFixture((_request, response) => streamText(response, ["ok"]));
    await storeCredential(fixture, ownerSecret, fixture.owner);
    await writeFile(path.join(fixture.harness.dir, "AGENTS.md"), "PARENT_CONTEXT_SECRET", "utf8");
    const ownerVault = path.join(fixture.harness.vaultRoot, fixture.owner.id);
    const otherVault = path.join(fixture.harness.vaultRoot, fixture.other.id);
    await writeFile(path.join(ownerVault, "AGENTS.md"), "VAULT_OWNER_CONTEXT", "utf8");
    await writeFile(path.join(ownerVault, "USER.md"), "VAULT_OWNER_USER", "utf8");
    await writeFile(path.join(otherVault, "AGENTS.md"), "VAULT_OTHER_CONTEXT", "utf8");

    const memorySearch = defineTool({
      name: "memory_search",
      label: "Search memory",
      description: "Search account memory.",
      parameters: Type.Object({ query: Type.String() }),
      async execute(_toolCallId, params) {
        return { content: [{ type: "text", text: `found ${params.query}` }], details: {} };
      },
    });
    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      tools: [memorySearch],
    });
    expect(session.systemPrompt).toContain("VAULT_OWNER_CONTEXT");
    expect(session.systemPrompt).toContain("VAULT_OWNER_USER");
    expect(session.systemPrompt).toContain("You are Refrisson, a private personal assistant.");
    expect(session.systemPrompt).not.toContain("PARENT_CONTEXT_SECRET");
    expect(session.systemPrompt).not.toContain("VAULT_OTHER_CONTEXT");
    expect(session.systemPrompt).not.toContain("coding assistant");
    expect(session.getActiveToolNames()).toEqual(["memory_search"]);
    await session.dispose();

    const privateSession = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      includeVaultMemory: false,
    });
    expect(privateSession.systemPrompt).not.toContain("VAULT_OWNER_CONTEXT");
    expect(privateSession.systemPrompt).not.toContain("VAULT_OWNER_USER");
    expect(privateSession.systemPrompt).toContain(
      "You are Refrisson, a private personal assistant.",
    );
    await privateSession.dispose();
  });

  it("emits tool events for an allowed tool and sends only that tool to the provider", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      const hasToolResult =
        request.body?.messages?.some((message) => message.role === "tool") ?? false;
      if (hasToolResult) {
        streamText(response, ["Found paint"]);
        return;
      }
      startSse(response);
      writeSseChunk(response, {
        id: "chatcmpl-tool",
        object: "chat.completion.chunk",
        created: 1,
        model: modelName,
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: "call_1",
                  type: "function",
                  function: { name: "memory_search", arguments: '{"query":"fence paint"}' },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      });
      writeSseChunk(response, {
        id: "chatcmpl-tool",
        object: "chat.completion.chunk",
        created: 1,
        model: modelName,
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      });
      response.end("data: [DONE]\n\n");
    });
    await storeCredential(fixture, ownerSecret, fixture.owner);
    const memorySearch = defineTool({
      name: "memory_search",
      label: "Search memory",
      description: "Search account memory.",
      parameters: Type.Object({ query: Type.String() }),
      async execute(_toolCallId, params) {
        return { content: [{ type: "text", text: `found ${params.query}` }], details: {} };
      },
    });

    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
      tools: [memorySearch],
    });
    const events: ChatStreamEvent[] = [];
    await session.run("Find the fence paint", (event) => events.push(event));
    expect(
      events.some((event) => event.type === "tool.start" && event.toolName === "memory_search"),
    ).toBe(true);
    expect(
      events.some(
        (event) =>
          event.type === "tool.result" &&
          event.toolName === "memory_search" &&
          event.output === "found fence paint" &&
          !event.isError,
      ),
    ).toBe(true);
    expect(eventText(events)).toBe("Found paint");
    expect(events.at(-1)?.type).toBe("done");
    expect(mock.requests).toHaveLength(2);
    for (const request of mock.requests) {
      expect(request.authorization).toBe(`Bearer ${ownerSecret}`);
      const toolNames = (request.body?.tools ?? []).map((tool) => tool.function?.name);
      expect(toolNames).toEqual(["memory_search"]);
    }
    await session.dispose();
  });

  it("aborts an active stream without an error event", async () => {
    let resolveFirstDelta!: () => void;
    const firstDelta = new Promise<void>((resolve) => {
      resolveFirstDelta = resolve;
    });
    const { fixture } = await createFixture((_request, response) => {
      startSse(response);
      writeSseChunk(response, {
        id: "chatcmpl-slow",
        object: "chat.completion.chunk",
        created: 1,
        model: modelName,
        choices: [
          { index: 0, delta: { role: "assistant", content: "First" }, finish_reason: null },
        ],
      });
      // Leave the response open. The client aborts and closes the connection.
    });
    await storeCredential(fixture, ownerSecret, fixture.owner);
    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const events: ChatStreamEvent[] = [];
    const runPromise = session.run("Slow reply", (event) => {
      events.push(event);
      if (event.type === "message.delta") resolveFirstDelta();
    });
    await firstDelta;
    await session.abort();
    await runPromise;
    expect(eventText(events)).toBe("First");
    expect(events.some((event) => event.type === "error")).toBe(false);
    expect(events.at(-1)?.type).toBe("done");
    await session.dispose();
  });

  it("sanitizes provider errors and does not emit done", async () => {
    const { fixture, mock } = await createFixture((_request, response) => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: `invalid api key ${ownerSecret}` } }));
    });
    await storeCredential(fixture, ownerSecret, fixture.owner);
    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const events: ChatStreamEvent[] = [];
    await session.run("Trigger error", (event) => events.push(event));
    const errors = events.filter(
      (event): event is Extract<ChatStreamEvent, { type: "error" }> => event.type === "error",
    );
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.message).not.toContain(ownerSecret);
    expect(errors[0]?.message).toContain("[redacted]");
    expect(events.some((event) => event.type === "done")).toBe(false);
    expect(JSON.stringify(events)).not.toContain(ownerSecret);
    expect(mock.requests).toHaveLength(1);
    await session.dispose();
  });

  it("keeps two accounts on separate credentials and vault context", async () => {
    const { fixture, mock } = await createFixture((request, response) => {
      if (request.authorization === `Bearer ${ownerSecret}`) {
        streamText(response, ["Owner reply"]);
      } else if (request.authorization === `Bearer ${otherSecret}`) {
        streamText(response, ["Other reply"]);
      } else {
        response.writeHead(401, { "content-type": "application/json" });
        response.end("{}");
      }
    });
    await storeCredential(fixture, ownerSecret, fixture.owner);
    await storeCredential(fixture, otherSecret, fixture.other);
    await writeFile(
      path.join(fixture.harness.vaultRoot, fixture.owner.id, "AGENTS.md"),
      "OWNER_VAULT_ONLY",
      "utf8",
    );
    await writeFile(
      path.join(fixture.harness.vaultRoot, fixture.other.id, "AGENTS.md"),
      "OTHER_VAULT_ONLY",
      "utf8",
    );

    const ownerSession = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.owner.id,
    });
    const otherSession = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: fixture.other.id,
    });
    expect(ownerSession.systemPrompt).toContain("OWNER_VAULT_ONLY");
    expect(ownerSession.systemPrompt).not.toContain("OTHER_VAULT_ONLY");
    expect(otherSession.systemPrompt).toContain("OTHER_VAULT_ONLY");
    expect(otherSession.systemPrompt).not.toContain("OWNER_VAULT_ONLY");

    const ownerEvents: ChatStreamEvent[] = [];
    await ownerSession.run("Owner prompt", (event) => ownerEvents.push(event));
    const otherEvents: ChatStreamEvent[] = [];
    await otherSession.run("Other prompt", (event) => otherEvents.push(event));
    expect(eventText(ownerEvents)).toBe("Owner reply");
    expect(eventText(otherEvents)).toBe("Other reply");
    expect(JSON.stringify(ownerEvents)).not.toContain(ownerSecret);
    expect(JSON.stringify(otherEvents)).not.toContain(otherSecret);
    expect(mock.requests.map((request) => request.authorization)).toEqual([
      `Bearer ${ownerSecret}`,
      `Bearer ${otherSecret}`,
    ]);
    await ownerSession.dispose();
    await otherSession.dispose();
  });
});
