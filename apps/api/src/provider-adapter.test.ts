import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { applyProviderAdapter, resolveProviderAdapter } from "./provider-adapter.js";

const tempDirs: string[] = [];

async function createRuntime(): Promise<ModelRuntime> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "refrisson-adapter-"));
  tempDirs.push(dir);
  return ModelRuntime.create({
    authPath: path.join(dir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
  });
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("provider adapter boundary", () => {
  it("selects native and OpenAI-compatible adapters from runtime and configuration", () => {
    expect(resolveProviderAdapter("opencode-go", undefined, true)).toEqual({
      provider: "opencode-go",
      api: "pi",
    });
    expect(resolveProviderAdapter("opencode-go", "http://127.0.0.1:4010/v1", true)).toEqual({
      provider: "opencode-go",
      api: "pi",
      baseUrl: "http://127.0.0.1:4010/v1",
    });
    expect(resolveProviderAdapter("local-llm", "http://127.0.0.1:4010/v1", false)).toEqual({
      provider: "local-llm",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:4010/v1",
    });
    expect(resolveProviderAdapter("local-llm", undefined, false)).toBeNull();
  });

  it("registers an OpenAI-compatible provider with one configured chat model", async () => {
    const runtime = await createRuntime();
    const adapter = resolveProviderAdapter("local-llm", "http://127.0.0.1:4010/v1", false);
    expect(adapter).not.toBeNull();
    if (!adapter) throw new Error("Adapter must resolve");

    applyProviderAdapter(runtime, adapter, "local-model");

    const model = runtime.getModel("local-llm", "local-model");
    expect(model).toMatchObject({
      id: "local-model",
      name: "local-model",
      api: "openai-completions",
      provider: "local-llm",
      baseUrl: "http://127.0.0.1:4010/v1",
      reasoning: false,
      input: ["text"],
      contextWindow: 128000,
      maxTokens: 16384,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
  });

  it("overrides a native provider base URL without replacing its model catalog", async () => {
    const runtime = await createRuntime();
    expect(runtime.getModel("opencode-go", "deepseek-v4.1-flash")).toBeDefined();
    const adapter = resolveProviderAdapter(
      "opencode-go",
      "http://127.0.0.1:4010/v1",
      runtime.getProvider("opencode-go") !== undefined,
    );
    expect(adapter).not.toBeNull();
    if (!adapter) throw new Error("Adapter must resolve");

    applyProviderAdapter(runtime, adapter, "deepseek-v4.1-flash");

    expect(runtime.getModel("opencode-go", "deepseek-v4.1-flash")?.baseUrl).toBe(
      "http://127.0.0.1:4010/v1",
    );
  });
});
