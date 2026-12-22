import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

export type ProviderAdapterApi = "pi" | "openai-completions";

export type ProviderAdapter =
  | { provider: string; api: "pi"; baseUrl?: string }
  | { provider: string; api: "openai-completions"; baseUrl: string };

const OPENAI_COMPATIBLE_CONTEXT_WINDOW = 128_000;
const OPENAI_COMPATIBLE_MAX_TOKENS = 16_384;

export function resolveProviderAdapter(
  provider: string,
  baseUrl: string | undefined,
  hasNativeProvider: boolean,
): ProviderAdapter | null {
  if (hasNativeProvider) {
    return baseUrl ? { provider, api: "pi", baseUrl } : { provider, api: "pi" };
  }
  if (baseUrl) return { provider, api: "openai-completions", baseUrl };
  return null;
}

export function applyProviderAdapter(
  runtime: ModelRuntime,
  adapter: ProviderAdapter,
  modelId: string,
): void {
  if (adapter.api === "pi") {
    if (adapter.baseUrl) runtime.registerProvider(adapter.provider, { baseUrl: adapter.baseUrl });
    return;
  }
  runtime.registerProvider(adapter.provider, {
    baseUrl: adapter.baseUrl,
    api: "openai-completions",
    models: [
      {
        id: modelId,
        name: modelId,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: OPENAI_COMPATIBLE_CONTEXT_WINDOW,
        maxTokens: OPENAI_COMPATIBLE_MAX_TOKENS,
      },
    ],
  });
}
