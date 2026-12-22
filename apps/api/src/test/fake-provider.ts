import { once } from "node:events";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";

export interface JsonBody {
  model?: string;
  stream?: boolean;
  tools?: Array<{ type?: string; function?: { name?: string } }>;
  messages?: Array<{ role?: string; content?: unknown }>;
}

export interface RecordedRequest {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
  authorization?: string;
  body?: JsonBody;
}

export type MockHandler = (
  request: RecordedRequest,
  response: ServerResponse,
  rawRequest: IncomingMessage,
) => void | Promise<void>;

export interface MockProvider {
  baseUrl: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

const mockProviders: MockProvider[] = [];
const defaultModel = "deepseek-v4.1-flash";

export function writeSseChunk(response: ServerResponse, payload: unknown): void {
  response.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export function startSse(response: ServerResponse): void {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
}

function textChunks(textParts: string[], modelName: string): Array<Record<string, unknown>> {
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

export interface MockUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export function streamText(
  response: ServerResponse,
  parts: string[],
  modelName = defaultModel,
  usage?: MockUsage,
): void {
  startSse(response);
  for (const chunk of textChunks(parts, modelName)) writeSseChunk(response, chunk);
  if (usage) {
    const promptTokens = usage.promptTokens ?? 0;
    const completionTokens = usage.completionTokens ?? 0;
    writeSseChunk(response, {
      id: "chatcmpl-test",
      object: "chat.completion.chunk",
      created: 1,
      model: modelName,
      choices: [],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: usage.totalTokens ?? promptTokens + completionTokens,
      },
    });
  }
  response.end("data: [DONE]\n\n");
}

export function streamToolCall(
  response: ServerResponse,
  toolCall: { id?: string; name: string; arguments: unknown },
  modelName = defaultModel,
): void {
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
              id: toolCall.id ?? "call_1",
              type: "function",
              function: {
                name: toolCall.name,
                arguments: JSON.stringify(toolCall.arguments),
              },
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
}

export async function startMockProvider(handler: MockHandler): Promise<MockProvider> {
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
      headers: request.headers,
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
  mockProviders.push(mock);
  return mock;
}

export async function closeMockProviders(): Promise<void> {
  await Promise.all(mockProviders.splice(0).map((provider) => provider.close()));
}
