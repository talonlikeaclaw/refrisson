import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelCost, ThinkingLevel } from "@refrisson/shared";
import { modelNameSchema } from "@refrisson/shared";
import { z } from "zod";

export type ProviderCatalogApi =
  "openai-completions" | "openai-responses" | "anthropic-messages" | "google-generative-ai";

export interface ProviderCatalogModel {
  id: string;
  name: string;
  api: ProviderCatalogApi;
  baseUrl: string;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  cost: ModelCost | null;
  reasoning: boolean;
  thinkingLevelMap?: Partial<Record<ThinkingLevel, string | null>>;
  input: ("text" | "image")[];
}

export interface ProviderCatalogRequest {
  baseUrl?: string;
  apiKey?: string;
  signal?: AbortSignal;
}

export interface ProviderCatalog {
  listModels(
    provider: string,
    request?: ProviderCatalogRequest,
  ): Promise<readonly ProviderCatalogModel[] | null>;
}

export interface HttpProviderCatalogOptions {
  fetch?: typeof fetch;
  now?: () => number;
  cacheTtlMs?: number;
  failureCacheTtlMs?: number;
  timeoutMs?: number;
}

const OPEN_CODE_MODEL_URLS: Record<string, string> = {
  "opencode-go": "https://opencode.ai/inference/go/openai/v1/models",
  opencode: "https://opencode.ai/inference/openai/v1/models",
};

const API_BY_OPEN_CODE_NAME: Record<string, ProviderCatalogApi> = {
  "chat-completions": "openai-completions",
  responses: "openai-responses",
  messages: "anthropic-messages",
  "generate-content": "google-generative-ai",
  interactions: "google-generative-ai",
};

const ZERO_COST: ModelCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const openCodePriceSchema = z.number().finite().nonnegative();
const openCodeCacheSchema = z.object({
  read: z.unknown().optional(),
  write: z.unknown().optional(),
});
const openCodeModelSchema = z.object({
  id: z.string(),
  type: z.string().optional(),
  name: z.string().optional(),
  recommended_api: z.string().optional(),
  api: z.record(z.string(), z.unknown()).optional(),
  limit: z
    .object({
      context: z.number().optional(),
      output: z.number().optional(),
    })
    .optional(),
  modalities: z
    .object({
      input: z.array(z.string()).optional(),
    })
    .optional(),
  capabilities: z
    .object({
      reasoning: z
        .object({
          supported: z.boolean().optional(),
          effort: z.array(z.string()).optional(),
        })
        .optional(),
    })
    .optional(),
  cost: z
    .object({
      text: z
        .object({
          input: z
            .object({
              price: openCodePriceSchema,
              cache: openCodeCacheSchema.optional(),
            })
            .optional(),
          output: z.object({ price: openCodePriceSchema }).optional(),
        })
        .optional(),
    })
    .optional(),
});
const openCodeApiSchema = z.object({ base_url: z.string().trim().min(1) });

type OpenCodeModelPayload = z.infer<typeof openCodeModelSchema>;

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function cachedPrice(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  const parsed = z.record(z.string(), z.number().finite().nonnegative()).safeParse(value);
  if (!parsed.success) return 0;
  const values = Object.values(parsed.data);
  return values.length > 0 ? Math.min(...values) : 0;
}

function parseCost(raw: OpenCodeModelPayload["cost"]): ModelCost | null {
  const input = raw?.text?.input;
  const output = raw?.text?.output;
  if (!input || !output) return null;
  return {
    input: input.price,
    output: output.price,
    cacheRead: cachedPrice(input.cache?.read),
    cacheWrite: cachedPrice(input.cache?.write),
  };
}

function normalizeBaseUrl(api: ProviderCatalogApi, raw: string): string {
  let normalized = raw.trim().replace(/\/+$/, "");
  if (api === "anthropic-messages") normalized = normalized.replace(/\/v1$/, "");
  return normalized;
}

function parseApi(raw: OpenCodeModelPayload): {
  api: ProviderCatalogApi;
  baseUrl: string;
} | null {
  if (!raw.api) return null;
  const preferred = raw.recommended_api ?? null;
  const names = preferred ? [preferred, ...Object.keys(raw.api)] : Object.keys(raw.api);
  for (const name of names) {
    const api = API_BY_OPEN_CODE_NAME[name];
    if (!api) continue;
    const parsed = openCodeApiSchema.safeParse(raw.api[name]);
    if (!parsed.success) continue;
    return { api, baseUrl: normalizeBaseUrl(api, parsed.data.base_url) };
  }
  return null;
}

function parseInput(raw: OpenCodeModelPayload): ("text" | "image")[] {
  const entries = raw.modalities?.input ?? [];
  const hasImage = entries.some((entry) => entry === "image" || entry.startsWith("image/"));
  return hasImage ? ["text", "image"] : ["text"];
}

function parseThinkingLevelMap(
  raw: OpenCodeModelPayload,
  reasoning: boolean,
): Partial<Record<ThinkingLevel, string | null>> | undefined {
  const efforts = raw.capabilities?.reasoning?.effort;
  if (!reasoning || !efforts || efforts.length === 0) return undefined;
  const values = new Map<string, string>();
  for (const effort of efforts) {
    const normalized = effort.trim().toLowerCase();
    if (normalized) values.set(normalized, normalized);
  }
  if (values.size === 0) return undefined;
  const map: Partial<Record<ThinkingLevel, string | null>> = {
    off: values.get("none") ?? values.get("off") ?? null,
  };
  for (const level of ["minimal", "low", "medium", "high", "xhigh", "max"] as const) {
    const mapped = values.get(level);
    if (mapped) map[level] = mapped;
    else if (level !== "xhigh" && level !== "max") map[level] = null;
  }
  return map;
}

function parseOpenCodeModels(payload: unknown): ProviderCatalogModel[] {
  const response = z.object({ data: z.array(z.unknown()) }).safeParse(payload);
  if (!response.success) return [];
  const models = new Map<string, ProviderCatalogModel>();
  for (const candidate of response.data.data) {
    const parsedModel = openCodeModelSchema.safeParse(candidate);
    if (!parsedModel.success) continue;
    const raw = parsedModel.data;
    if (raw.type !== undefined && raw.type !== "chat") continue;
    const idResult = modelNameSchema.safeParse(raw.id);
    if (!idResult.success) continue;
    const api = parseApi(raw);
    if (!api) continue;
    const id = idResult.data;
    if (models.has(id)) continue;
    const name = raw.name?.trim() ? raw.name.trim().slice(0, 200) : id;
    const reasoning = raw.capabilities?.reasoning?.supported === true;
    models.set(id, {
      id,
      name,
      api: api.api,
      baseUrl: api.baseUrl,
      contextWindow: positiveInteger(raw.limit?.context),
      maxOutputTokens: positiveInteger(raw.limit?.output),
      cost: parseCost(raw.cost),
      reasoning,
      thinkingLevelMap: parseThinkingLevelMap(raw, reasoning),
      input: parseInput(raw),
    });
  }
  return [...models.values()].sort(
    (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
  );
}

function keyFingerprint(value: string | undefined): string {
  if (!value) return "public";
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${value.length}:${hash >>> 0}`;
}

export class HttpProviderCatalog implements ProviderCatalog {
  private readonly cache = new Map<
    string,
    { expiresAt: number; models: readonly ProviderCatalogModel[] | null }
  >();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private readonly failureCacheTtlMs: number;
  private readonly timeoutMs: number;

  constructor(options: HttpProviderCatalogOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.cacheTtlMs = options.cacheTtlMs ?? 10 * 60 * 1000;
    this.failureCacheTtlMs = options.failureCacheTtlMs ?? 30 * 1000;
    this.timeoutMs = options.timeoutMs ?? 4_000;
  }

  async listModels(
    provider: string,
    request: ProviderCatalogRequest = {},
  ): Promise<readonly ProviderCatalogModel[] | null> {
    if (!(provider in OPEN_CODE_MODEL_URLS)) return null;
    const baseUrl = request.baseUrl?.trim().replace(/\/+$/, "");
    const url = baseUrl ? `${baseUrl}/models` : OPEN_CODE_MODEL_URLS[provider];
    if (!url) return null;
    const key = `${provider}|${url}|${keyFingerprint(request.apiKey)}`;
    const now = this.now();
    const cached = this.cache.get(key);
    if (cached && now < cached.expiresAt) return cached.models;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(1, this.timeoutMs));
    timeout.unref?.();
    const signal = request.signal
      ? AbortSignal.any([request.signal, controller.signal])
      : controller.signal;
    try {
      const response = await this.fetchImpl(url, {
        headers: {
          accept: "application/json",
          ...(request.apiKey ? { authorization: `Bearer ${request.apiKey}` } : {}),
        },
        signal,
      });
      if (!response.ok) throw new Error(`Model catalog request failed: ${response.status}`);
      const models = parseOpenCodeModels(await response.json());
      if (models.length === 0) throw new Error("Model catalog was empty");
      this.cache.set(key, { expiresAt: now + this.cacheTtlMs, models });
      return models;
    } catch {
      this.cache.set(key, {
        expiresAt: this.now() + this.failureCacheTtlMs,
        models: null,
      });
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }
}

type ProviderRegistration = Parameters<ModelRuntime["registerProvider"]>[1];
type ProviderModelDefinition = NonNullable<ProviderRegistration["models"]>[number];
type ProviderChatDefinition = Extract<ProviderModelDefinition, { reasoning: boolean }>;

export function applyProviderCatalog(
  runtime: ModelRuntime,
  provider: string,
  models: readonly ProviderCatalogModel[],
  baseUrlOverride?: string,
): void {
  const existing = new Map(runtime.getModels(provider).map((model) => [model.id, model]));
  const definitions = new Map<string, ProviderChatDefinition>();

  for (const model of existing.values()) {
    definitions.set(model.id, {
      id: model.id,
      name: model.name,
      type: "chat",
      api: model.api,
      baseUrl: baseUrlOverride ?? model.baseUrl,
      reasoning: model.reasoning,
      thinkingLevelMap: model.thinkingLevelMap,
      input: [...model.input],
      inputLimits: model.inputLimits,
      cost: model.cost,
      promptCache: model.promptCache,
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
      samplingParams: model.samplingParams,
      samplingParamsByThinkingLevel: model.samplingParamsByThinkingLevel,
      compat: model.compat,
    });
  }

  for (const model of models) {
    const previous = existing.get(model.id);
    const baseUrl = baseUrlOverride ?? model.baseUrl;
    if (!baseUrl) continue;
    const priorDefinition = definitions.get(model.id);
    if (previous && priorDefinition) {
      definitions.set(model.id, {
        ...priorDefinition,
        name: model.name,
        baseUrl,
        reasoning: model.reasoning || previous.reasoning,
        input: model.input.length > 0 ? model.input : priorDefinition.input,
        cost: model.cost ?? previous.cost,
        contextWindow: model.contextWindow ?? previous.contextWindow,
        maxTokens: model.maxOutputTokens ?? previous.maxTokens,
        thinkingLevelMap: model.thinkingLevelMap ?? priorDefinition.thinkingLevelMap,
      });
      continue;
    }
    definitions.set(model.id, {
      id: model.id,
      name: model.name,
      type: "chat",
      api: model.api,
      baseUrl,
      reasoning: model.reasoning,
      thinkingLevelMap: model.thinkingLevelMap,
      input: model.input.length > 0 ? model.input : ["text"],
      cost: model.cost ?? ZERO_COST,
      contextWindow: model.contextWindow ?? 128_000,
      maxTokens: model.maxOutputTokens ?? 16_384,
    });
  }

  if (definitions.size === 0) return;
  runtime.registerProvider(provider, { models: [...definitions.values()] });
}

export async function applyProviderCatalogForRequest(
  runtime: ModelRuntime,
  provider: string,
  catalog: ProviderCatalog | undefined,
  request: ProviderCatalogRequest = {},
): Promise<void> {
  if (!catalog) return;
  try {
    const models = await catalog.listModels(provider, request);
    if (models && models.length > 0) {
      applyProviderCatalog(runtime, provider, models, request.baseUrl);
    }
  } catch {
    // A provider catalog is an enhancement; bundled models remain usable.
  }
}
