import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import {
  applyProviderCatalog,
  HttpProviderCatalog,
  type ProviderCatalogModel,
} from "./provider-catalog.js";

const EMPTY_CREDENTIAL_STORE = {
  async read() {
    return undefined;
  },
  async list() {
    return [];
  },
  async modify() {
    return undefined;
  },
  async delete() {},
};

function mockResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("provider model catalog", () => {
  it("parses OpenCode Go models, prices, limits, and API types", async () => {
    const requests: { url: string; authorization: string | null }[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requests.push({
        url,
        authorization: new Headers(init?.headers).get("authorization"),
      });
      return mockResponse({
        data: [
          {
            id: "deepseek-v4.1-flash",
            type: "chat",
            name: "DeepSeek V4.1 Flash 1214",
            recommended_api: "chat-completions",
            api: {
              "chat-completions": {
                base_url: "https://opencode.ai/inference/go/openai/v1",
              },
            },
            limit: { context: 1_000_000, output: 384_000 },
            cost: {
              text: {
                input: { price: 0.15, cache: { read: 0.003 } },
                output: { price: 0.6 },
              },
            },
            modalities: { input: ["text", "image/png"] },
            capabilities: { reasoning: { supported: true } },
          },
          {
            id: "claude-haiku-5-5",
            type: "chat",
            name: "Claude Haiku 5.5",
            recommended_api: "messages",
            api: { messages: { base_url: "https://opencode.ai/inference/go/anthropic/v1" } },
            limit: { context: 1_000_000, output: 128_000 },
            cost: {
              text: {
                input: {
                  price: 0.1,
                  cache: { read: 0.01, write: { "30m": 0.125, "12h": 0.25 } },
                },
                output: { price: 0.5 },
              },
            },
          },
          {
            id: "muse-ember-1.1",
            type: "chat",
            name: "Muse Ember 1.1",
            recommended_api: "responses",
            api: { responses: { base_url: "https://opencode.ai/inference/go/openai/v1" } },
            limit: { context: 1_048_576, output: 270_000 },
            cost: {
              text: {
                input: { price: 0.07, cache: { read: 0.002 } },
                output: { price: 0.35 },
              },
            },
            capabilities: {
              reasoning: {
                supported: true,
                effort: ["minimal", "low", "medium", "high", "xhigh", "max"],
              },
            },
          },
          { id: "image-only", type: "image", name: "Image" },
          {
            id: "bad id",
            type: "chat",
            api: { "chat-completions": { base_url: "https://example.test/v1" } },
          },
        ],
      });
    }) as typeof fetch;
    let now = 1_000;
    const catalog = new HttpProviderCatalog({
      fetch: fetchImpl,
      now: () => now,
      cacheTtlMs: 10_000,
    });

    const models = await catalog.listModels("opencode-go", { apiKey: "secret-key" });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("https://opencode.ai/inference/go/openai/v1/models");
    expect(requests[0]?.authorization).toBe("Bearer secret-key");
    expect(models).toHaveLength(3);
    const flash = models?.find((model) => model.id === "deepseek-v4.1-flash");
    expect(flash).toMatchObject({
      name: "DeepSeek V4.1 Flash 1214",
      api: "openai-completions",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      contextWindow: 1_000_000,
      maxOutputTokens: 384_000,
      reasoning: true,
      input: ["text", "image"],
      cost: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
    });
    const haiku = models?.find((model) => model.id === "claude-haiku-5-5");
    expect(haiku).toMatchObject({
      api: "anthropic-messages",
      baseUrl: "https://opencode.ai/inference/go/anthropic",
      cost: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    });
    const muse = models?.find((model) => model.id === "muse-ember-1.1");
    expect(muse).toMatchObject({
      api: "openai-responses",
      reasoning: true,
      thinkingLevelMap: {
        off: null,
        minimal: "minimal",
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh",
        max: "max",
      },
    });

    await catalog.listModels("opencode-go", { apiKey: "secret-key" });
    expect(requests).toHaveLength(1);

    now = 20_000;
    await catalog.listModels("opencode-go", { apiKey: "secret-key" });
    expect(requests).toHaveLength(2);
  });

  it("uses OpenCode Zen's URL and falls back without caching malformed responses", async () => {
    const urls: string[] = [];
    let fail = false;
    const fetchImpl = (async (input: string | URL | Request) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      if (fail) return mockResponse({ error: "down" }, 503);
      return mockResponse({
        data: [
          {
            id: "glm-5.3",
            type: "chat",
            name: "GLM-5.3",
            recommended_api: "chat-completions",
            api: { "chat-completions": { base_url: "https://opencode.ai/inference/openai/v1" } },
            limit: { context: 1_000_000, output: 131_072 },
            cost: {
              text: {
                input: { price: 0.56, cache: { read: 0.104 } },
                output: { price: 1.76 },
              },
            },
          },
        ],
      });
    }) as typeof fetch;
    let now = 100;
    const catalog = new HttpProviderCatalog({ fetch: fetchImpl, now: () => now });

    const models = await catalog.listModels("opencode");
    expect(urls).toEqual(["https://opencode.ai/inference/openai/v1/models"]);
    expect(models?.[0]).toMatchObject({ id: "glm-5.3", name: "GLM-5.3" });

    fail = true;
    const failed = await catalog.listModels("opencode-go", { baseUrl: "http://local.test/v1" });
    expect(urls.at(-1)).toBe("http://local.test/v1/models");
    expect(failed).toBeNull();
    now += 60_000;
    expect(await catalog.listModels("opencode-go")).toBeNull();
  });

  it("applies live metadata and adds live-only models to a Pi runtime", async () => {
    const runtime = await ModelRuntime.create({
      credentials: EMPTY_CREDENTIAL_STORE,
      modelsPath: null,
      allowModelNetwork: false,
    });
    const models: ProviderCatalogModel[] = [
      {
        id: "deepseek-v4.1-flash",
        name: "DeepSeek V4.1 Flash 1214",
        api: "openai-completions",
        baseUrl: "https://opencode.ai/inference/go/openai/v1",
        contextWindow: 1_000_000,
        maxOutputTokens: 384_000,
        cost: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
        reasoning: true,
        thinkingLevelMap: {
          off: null,
          minimal: null,
          low: null,
          medium: null,
          high: "high",
          max: "max",
        },
        input: ["text", "image"],
      },
      {
        id: "deepseek-v4.1-flash-fast",
        name: "DeepSeek V4.1 Flash 1214 Fast",
        api: "openai-completions",
        baseUrl: "https://opencode.ai/inference/go/openai/v1",
        contextWindow: 1_000_000,
        maxOutputTokens: 384_000,
        cost: { input: 0.3, output: 1.2, cacheRead: 0, cacheWrite: 0 },
        reasoning: true,
        thinkingLevelMap: { off: null, minimal: "minimal", high: "high" },
        input: ["text", "image"],
      },
    ];
    applyProviderCatalog(runtime, "opencode-go", models, "http://mock.test/v1");

    expect(runtime.getModel("opencode-go", "deepseek-v4.1-flash")).toMatchObject({
      name: "DeepSeek V4.1 Flash 1214",
      baseUrl: "http://mock.test/v1",
      cost: { input: 0.15, output: 0.6 },
      contextWindow: 1_000_000,
      thinkingLevelMap: {
        off: null,
        minimal: null,
        low: null,
        medium: null,
        high: "high",
        max: "max",
      },
    });
    expect(runtime.getModel("opencode-go", "deepseek-v4.1-flash-fast")).toMatchObject({
      name: "DeepSeek V4.1 Flash 1214 Fast",
      api: "openai-completions",
      baseUrl: "http://mock.test/v1",
      cost: { input: 0.3, output: 1.2 },
      thinkingLevelMap: { off: null, minimal: "minimal", high: "high" },
    });
    expect(runtime.getModel("opencode-go", "deepseek-v4-pro")).toBeDefined();
  });
});
