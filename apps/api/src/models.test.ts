import { modelCatalogResponseSchema } from "@refrisson/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { ProviderCatalog } from "./provider-catalog.js";
import {
  cleanupHarnesses,
  createHarness,
  createTwoAccountFixture,
  registerTestAccount,
  requestAs,
} from "./test/support.js";

afterEach(cleanupHarnesses);

async function storeCredential(
  harness: Awaited<ReturnType<typeof createHarness>>,
  account: Awaited<ReturnType<typeof registerTestAccount>>,
  provider: string,
): Promise<void> {
  const response = await requestAs(harness.app, account, "/api/providers/credentials", {
    method: "POST",
    body: { provider, apiKey: "test-key-1234" },
  });
  expect(response.status).toBe(201);
}

async function readCatalog(
  harness: Awaited<ReturnType<typeof createHarness>>,
  account: Awaited<ReturnType<typeof registerTestAccount>>,
) {
  const response = await requestAs(harness.app, account, "/api/models");
  expect(response.status).toBe(200);
  return modelCatalogResponseSchema.parse(await response.json());
}

describe("model catalog API", () => {
  it("requires a session and returns the instance default provider", async () => {
    const harness = await createHarness();
    expect((await harness.app.request("/api/models")).status).toBe(401);

    const account = await registerTestAccount(harness, {
      email: "person@example.test",
      name: "Person",
    });
    const catalog = await readCatalog(harness, account);
    const defaultProvider = catalog.providers.find(
      (provider) => provider.provider === harness.credentialConfig.defaultProvider,
    );
    expect(defaultProvider).toMatchObject({
      provider: "opencode-go",
      credentialConfigured: false,
    });
    const defaultModel = defaultProvider?.models.find(
      (model) => model.id === harness.credentialConfig.defaultModel,
    );
    expect(defaultModel).toMatchObject({
      id: "deepseek-v4.1-flash",
      contextWindow: 1_000_000,
      maxOutputTokens: 384_000,
      cost: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
    });
  });

  it("includes only the caller's credential providers and omits search credential providers", async () => {
    const fixture = await createTwoAccountFixture();
    await storeCredential(fixture.harness, fixture.owner, "opencode-go");
    await storeCredential(fixture.harness, fixture.owner, "opencode");
    await storeCredential(fixture.harness, fixture.owner, "brave");

    const ownerCatalog = await readCatalog(fixture.harness, fixture.owner);
    const ownerProviders = ownerCatalog.providers.map((provider) => provider.provider);
    expect(ownerProviders).toContain("opencode-go");
    expect(ownerProviders).toContain("opencode");
    expect(ownerProviders).not.toContain("brave");
    expect(
      ownerCatalog.providers.find((provider) => provider.provider === "opencode-go"),
    ).toMatchObject({ credentialConfigured: true });
    expect(
      ownerCatalog.providers.find((provider) => provider.provider === "opencode"),
    ).toMatchObject({ credentialConfigured: true });

    const otherCatalog = await readCatalog(fixture.harness, fixture.other);
    expect(otherCatalog.providers.map((provider) => provider.provider)).not.toContain("opencode");
    expect(
      otherCatalog.providers.find((provider) => provider.provider === "opencode-go"),
    ).toMatchObject({ credentialConfigured: false });
  });

  it("lists a configured custom OpenAI-compatible endpoint with its configured model", async () => {
    const harness = await createHarness({
      credentialConfig: {
        defaultProvider: "local-llm",
        defaultModel: "local-model",
        providerBaseUrls: { "local-llm": "http://127.0.0.1:4010/v1" },
      },
    });
    const account = await registerTestAccount(harness, {
      email: "person@example.test",
      name: "Person",
    });
    await storeCredential(harness, account, "local-llm");

    const catalog = await readCatalog(harness, account);
    expect(catalog.providers).toEqual([
      {
        provider: "local-llm",
        name: "local-llm",
        credentialConfigured: true,
        models: [
          {
            id: "local-model",
            name: "local-model",
            contextWindow: null,
            maxOutputTokens: null,
            cost: null,
          },
        ],
      },
    ]);
  });

  it("overrides OpenCode metadata from the live catalog and accepts live-only models", async () => {
    const catalog: ProviderCatalog = {
      async listModels(provider) {
        if (provider !== "opencode-go") return null;
        return [
          {
            id: "deepseek-v4.1-flash",
            name: "DeepSeek V4.1 Flash 1214",
            api: "openai-completions",
            baseUrl: "https://opencode.ai/inference/go/openai/v1",
            contextWindow: 1_000_000,
            maxOutputTokens: 384_000,
            cost: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
            reasoning: true,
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
            input: ["text", "image"],
          },
        ];
      },
    };
    const harness = await createHarness({ providerCatalog: catalog });
    const account = await registerTestAccount(harness, {
      email: "person@example.test",
      name: "Person",
    });
    await storeCredential(harness, account, "opencode-go");
    await storeCredential(harness, account, "opencode");

    const response = await readCatalog(harness, account);
    const go = response.providers.find((provider) => provider.provider === "opencode-go");
    expect(go?.models.find((model) => model.id === "deepseek-v4.1-flash")).toMatchObject({
      name: "DeepSeek V4.1 Flash 1214",
      contextWindow: 1_000_000,
      maxOutputTokens: 384_000,
      cost: { input: 0.15, output: 0.6 },
    });
    expect(go?.models.find((model) => model.id === "deepseek-v4.1-flash-fast")).toMatchObject({
      name: "DeepSeek V4.1 Flash 1214 Fast",
      cost: { input: 0.3, output: 1.2 },
    });
    const zen = response.providers.find((provider) => provider.provider === "opencode");
    expect(zen?.models.find((model) => model.id === "deepseek-v4.1-flash")).toMatchObject({
      name: "DeepSeek V4.1 Flash 1017",
    });

    const saved = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      body: {
        defaultProvider: "opencode-go",
        defaultModel: "deepseek-v4.1-flash-fast",
      },
    });
    expect(saved.status).toBe(200);
    const savedBody = (await saved.json()) as {
      settings?: { defaultProvider?: string; defaultModel?: string };
    };
    expect(savedBody.settings).toMatchObject({
      defaultProvider: "opencode-go",
      defaultModel: "deepseek-v4.1-flash-fast",
    });
  });
});
