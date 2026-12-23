import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
  type ModelCatalogResponse,
  type ModelOption,
  type ModelSelection,
  modelCatalogResponseSchema,
  modelNameSchema,
  providerNameSchema,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { CredentialConfig } from "./config.js";
import { credentialAad, decryptCredentialWithConfig } from "./credential-crypto.js";
import type { AppDatabase } from "./db/index.js";
import { providerKeys } from "./db/schema.js";
import { resolveAccountModelSelection } from "./model-defaults.js";
import { applyProviderAdapter, resolveProviderAdapter } from "./provider-adapter.js";
import { ProviderCallError } from "./provider-call.js";
import {
  applyProviderCatalogForRequest,
  type ProviderCatalog,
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

async function createCatalogRuntime(): Promise<ModelRuntime> {
  return ModelRuntime.create({
    credentials: EMPTY_CREDENTIAL_STORE,
    modelsPath: null,
    allowModelNetwork: false,
  });
}

export async function validateModelSelection(
  config: CredentialConfig,
  selection: ModelSelection,
  catalog?: ProviderCatalog,
): Promise<void> {
  if (!providerNameSchema.safeParse(selection.provider).success) {
    throw new ProviderCallError("INVALID_CONFIGURATION", "Provider name is invalid");
  }
  if (!modelNameSchema.safeParse(selection.model).success) {
    throw new ProviderCallError("INVALID_CONFIGURATION", "Model ID is invalid");
  }
  const runtime = await createCatalogRuntime();
  const baseUrl = config.providerBaseUrls[selection.provider];
  const adapter = resolveProviderAdapter(
    selection.provider,
    baseUrl,
    runtime.getProvider(selection.provider) !== undefined,
  );
  if (!adapter) {
    throw new ProviderCallError(
      "INVALID_CONFIGURATION",
      `Provider ${selection.provider} requires a base URL in PROVIDER_BASE_URLS`,
    );
  }
  applyProviderAdapter(runtime, adapter, selection.model);
  await applyProviderCatalogForRequest(runtime, selection.provider, catalog, { baseUrl });
  if (!runtime.getModel(selection.provider, selection.model)) {
    throw new ProviderCallError(
      "MODEL_NOT_FOUND",
      `Model ${selection.provider}/${selection.model} is not available`,
    );
  }
}

export async function buildModelCatalog(
  db: AppDatabase,
  config: CredentialConfig,
  userId: string,
  catalog?: ProviderCatalog,
): Promise<ModelCatalogResponse> {
  const credentialRows = db
    .select({
      provider: providerKeys.provider,
      ciphertext: providerKeys.ciphertext,
      nonce: providerKeys.nonce,
      algorithm: providerKeys.algorithm,
      keyVersion: providerKeys.keyVersion,
    })
    .from(providerKeys)
    .where(eq(providerKeys.userId, userId))
    .all();
  const configured = new Set(credentialRows.map((row) => row.provider));
  const credentials = new Map<string, string>();
  for (const row of credentialRows) {
    try {
      credentials.set(
        row.provider,
        decryptCredentialWithConfig(
          {
            ciphertext: row.ciphertext,
            nonce: row.nonce,
            algorithm: row.algorithm,
            keyVersion: row.keyVersion,
          },
          config,
          credentialAad(userId, row.provider),
        ),
      );
    } catch {
      // An unreadable credential does not prevent reading the public model catalog.
    }
  }
  const accountDefault = resolveAccountModelSelection(db, config, userId);
  const selectedProviders = [
    ...new Set([config.defaultProvider, accountDefault.provider, ...configured]),
  ]
    .filter((provider) => providerNameSchema.safeParse(provider).success)
    .sort();

  const runtime = await createCatalogRuntime();
  const providers: ModelCatalogResponse["providers"] = [];

  for (const provider of selectedProviders) {
    const nativeProvider = runtime.getProvider(provider);
    const baseUrl = config.providerBaseUrls[provider];
    if (nativeProvider) {
      const staticModels: ModelOption[] = runtime.getModels(provider).map((model) => ({
        id: model.id,
        name: model.name.trim() || model.id,
        contextWindow: model.contextWindow > 0 ? model.contextWindow : null,
        maxOutputTokens: model.maxTokens > 0 ? model.maxTokens : null,
        cost:
          model.cost &&
          [model.cost.input, model.cost.output, model.cost.cacheRead, model.cost.cacheWrite].every(
            (value) => Number.isFinite(value) && value >= 0,
          )
            ? {
                input: model.cost.input,
                output: model.cost.output,
                cacheRead: model.cost.cacheRead,
                cacheWrite: model.cost.cacheWrite,
              }
            : null,
      }));
      let remoteModels: readonly ProviderCatalogModel[] | null = null;
      if (catalog) {
        try {
          remoteModels = await catalog.listModels(provider, {
            baseUrl,
            apiKey: credentials.get(provider),
          });
        } catch {
          remoteModels = null;
        }
      }
      const byId = new Map<string, ModelOption>(staticModels.map((model) => [model.id, model]));
      for (const remote of remoteModels ?? []) {
        const existing = byId.get(remote.id);
        byId.set(remote.id, {
          id: remote.id,
          name: remote.name || existing?.name || remote.id,
          contextWindow: remote.contextWindow ?? existing?.contextWindow ?? null,
          maxOutputTokens: remote.maxOutputTokens ?? existing?.maxOutputTokens ?? null,
          cost: remote.cost ?? existing?.cost ?? null,
        });
      }
      const models = [...byId.values()].sort(
        (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
      );
      if (models.length === 0) continue;
      providers.push({
        provider,
        name: nativeProvider.name.trim() || provider,
        credentialConfigured: configured.has(provider),
        models,
      });
      continue;
    }
    if (!baseUrl) continue;
    const models = new Map<string, string>([[config.defaultModel, config.defaultModel]]);
    if (accountDefault.provider === provider) {
      models.set(accountDefault.model, accountDefault.model);
    }
    providers.push({
      provider,
      name: provider,
      credentialConfigured: configured.has(provider),
      models: [...models.entries()]
        .map(([id, name]) => ({
          id,
          name,
          contextWindow: null,
          maxOutputTokens: null,
          cost: null,
        }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    });
  }

  providers.sort(
    (left, right) =>
      left.name.localeCompare(right.name) || left.provider.localeCompare(right.provider),
  );
  return modelCatalogResponseSchema.parse({ providers });
}

export interface ModelRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  config: CredentialConfig;
  catalog?: ProviderCatalog;
}

export function registerModelRoutes(app: Hono, options: ModelRoutesOptions): void {
  async function requireUserId(c: Context): Promise<string | null> {
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    return session?.user.id ?? null;
  }

  app.get("/api/models", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    try {
      return c.json(
        await buildModelCatalog(options.db, options.config, userId, options.catalog),
        200,
      );
    } catch (error) {
      if (error instanceof ProviderCallError) {
        return c.json({ error: error.message, code: error.code }, 400);
      }
      return c.json({ error: "Could not load model catalog" }, 500);
    }
  });
}
