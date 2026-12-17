import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { type ChatStreamEvent, chatStreamEventSchema } from "@refrisson/shared";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import { credentialAad, encryptCredential } from "./credential-crypto.js";
import { providerKeys } from "./db/schema.js";
import { createAssistantSession } from "./provider-call.js";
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

interface JsonBody {
  model?: string;
  stream?: boolean;
  tools?: Array<{ type?: string; function?: { name?: string } }>;
  messages?: Array<{ role?: string }>;
}

interface RecordedRequest {
  method?: string;
  url?: string;
  authorization?: string;
  body?: JsonBody;
}

type MockHandler = (
  request: RecordedRequest,
  response: ServerResponse,
  rawRequest: IncomingMessage,
) => void | Promise<void>;

interface MockProvider {
  baseUrl: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

const servers: MockProvider[] = [];

function writeSseChunk(response: ServerResponse, payload: unknown): void {
  response.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function startSse(response: ServerResponse): void {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
}

function textChunks(textParts: string[]): Array<Record<string, unknown>> {
  const chunks: Array<Record<string, unknown>> = [
    {
      id: "chatcmpl-test",
      object: "chat.completion.chunk",
      created: 1,
      model: modelName,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content: textParts[0] ?? "" },
          finish_reason: null,
        },
      ],
    },
  ];
  for (const part of textParts.slice(1)) {
    chunks.push({
      id: "chatcmpl-test",
      object: "chat.completion.chunk",
      created: 1,
      model: modelName,
      choices: [{ index: 0, delta: { content: part }, finish_reason: null }],
    });
  }
  chunks.push({
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 1,
    model: modelName,
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
  });
  return chunks;
}

function streamText(response: ServerResponse, parts: string[]): void {
  startSse(response);
  for (const chunk of textChunks(parts)) writeSseChunk(response, chunk);
  response.end("data: [DONE]\n\n");
}

async function startMockProvider(handler: MockHandler): Promise<MockProvider> {
  const requests: RecordedRequest[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    let body: JsonBody | undefined;
    if (raw) {
      try {
        body = JSON.parse(raw) as JsonBody;
      } catch {
        body = undefined;
      }
    }
    const recorded: RecordedRequest = {
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      body,
    };
    requests.push(recorded);
    try {
      await handler(recorded, response, request);
    } catch {
      response.destroy();
    }
  });

  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mock provider did not bind a TCP port");
  }

  const mock: MockProvider = {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: async () => {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
  servers.push(mock);
  return mock;
}

async function storeCredential(
  fixture: TwoAccountFixture,
  apiKey: string,
  account: TestAccount,
): Promise<void> {
  const response = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
    account,
    method: "POST",
    body: { provider, apiKey },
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
  await Promise.all(servers.splice(0).map((server) => server.close()));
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
    expect(session.systemPrompt).not.toContain("PARENT_CONTEXT_SECRET");
    expect(session.systemPrompt).not.toContain("VAULT_OTHER_CONTEXT");
    expect(session.getActiveToolNames()).toEqual(["memory_search"]);
    await session.dispose();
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
