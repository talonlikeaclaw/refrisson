import type { ModelProvider, ThinkingLevel } from "@refrisson/shared";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useAppRefreshSignal } from "../lib/appRefresh";
import {
  formatModelOptionMeta,
  formatModelRate,
  formatTokenCount,
  modelSelectionKey,
} from "../lib/chat";
import { readFavoriteModels, saveFavoriteModels } from "../lib/preferences";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { getModelCatalog, getSettings, saveSettings } from "../lib/settingsApi";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, ChatIcon, CheckIcon, SearchIcon, StarIcon } from "./Icons";
import { LiquidInput } from "./LiquidControls";
import { GlassSelect } from "./liquid-glass/glass-select";

type CatalogSort = "name" | "provider" | "context" | "input" | "output";

export const thinkingLevelOptions: readonly { value: string; label: string }[] = [
  { value: "auto", label: "Auto (model default)" },
  { value: "off", label: "Off" },
  { value: "minimal", label: "Minimal" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Max" },
];

const catalogSortOptions: readonly { value: CatalogSort; label: string }[] = [
  { value: "name", label: "Model name" },
  { value: "provider", label: "Provider" },
  { value: "context", label: "Largest context" },
  { value: "input", label: "Lowest input price" },
  { value: "output", label: "Lowest output price" },
];

export function providerLabel(provider: ModelProvider): string {
  return provider.name === provider.provider
    ? provider.provider
    : `${provider.name} (${provider.provider})`;
}

export function modelOptionLabel(id: string, name: string): string {
  return name === id ? id : name;
}

export function SettingsModelPanel() {
  const refreshSignal = useAppRefreshSignal();
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [defaultProvider, setDefaultProvider] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [favoriteKeys, setFavoriteKeys] = useState<string[]>(readFavoriteModels);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogProvider, setCatalogProvider] = useState("all");
  const [catalogSort, setCatalogSort] = useState<CatalogSort>("name");

  const providerEntries = useMemo(() => {
    const entries = [...providers];
    if (
      defaultProvider &&
      defaultModel &&
      !entries.some((provider) => provider.provider === defaultProvider)
    ) {
      entries.push({
        provider: defaultProvider,
        name: defaultProvider,
        credentialConfigured: false,
        models: [
          {
            id: defaultModel,
            name: defaultModel,
            contextWindow: null,
            maxOutputTokens: null,
            cost: null,
          },
        ],
      });
    }
    return entries;
  }, [defaultModel, defaultProvider, providers]);

  const currentProvider =
    providerEntries.find((provider) => provider.provider === defaultProvider) ?? null;
  const selectedModel = currentProvider?.models.find((model) => model.id === defaultModel) ?? null;
  const modelOptions = useMemo(() => {
    if (!currentProvider) return [];
    const models = [...currentProvider.models];
    if (defaultModel && !models.some((model) => model.id === defaultModel)) {
      models.push({
        id: defaultModel,
        name: defaultModel,
        contextWindow: null,
        maxOutputTokens: null,
        cost: null,
      });
    }
    return models.map((model) => ({
      value: model.id,
      label: modelOptionLabel(model.id, model.name),
    }));
  }, [currentProvider, defaultModel]);

  const catalogEntries = useMemo(
    () =>
      providers.flatMap((provider) =>
        provider.models.map((model) => ({
          key: modelSelectionKey({ provider: provider.provider, model: model.id }),
          provider,
          model,
        })),
      ),
    [providers],
  );

  const filteredCatalogEntries = useMemo(() => {
    const query = catalogQuery.trim().toLowerCase();
    return catalogEntries
      .filter((entry) => catalogProvider === "all" || entry.provider.provider === catalogProvider)
      .filter(
        (entry) =>
          !query ||
          `${entry.provider.name} ${entry.provider.provider} ${entry.model.name} ${entry.model.id}`
            .toLowerCase()
            .includes(query),
      )
      .sort((left, right) => {
        switch (catalogSort) {
          case "provider":
            return (
              left.provider.name.localeCompare(right.provider.name) ||
              left.provider.provider.localeCompare(right.provider.provider) ||
              left.model.name.localeCompare(right.model.name)
            );
          case "context":
            return (
              (right.model.contextWindow ?? -1) - (left.model.contextWindow ?? -1) ||
              left.model.name.localeCompare(right.model.name)
            );
          case "input":
            return (
              (left.model.cost?.input ?? Number.POSITIVE_INFINITY) -
                (right.model.cost?.input ?? Number.POSITIVE_INFINITY) ||
              left.model.name.localeCompare(right.model.name)
            );
          case "output":
            return (
              (left.model.cost?.output ?? Number.POSITIVE_INFINITY) -
                (right.model.cost?.output ?? Number.POSITIVE_INFINITY) ||
              left.model.name.localeCompare(right.model.name)
            );
          default:
            return (
              left.model.name.localeCompare(right.model.name) ||
              left.model.id.localeCompare(right.model.id)
            );
        }
      });
  }, [catalogEntries, catalogProvider, catalogQuery, catalogSort]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey and refreshSignal trigger the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    setCatalogError(null);
    const settingsRequest = getSettings(controller.signal);
    const catalogRequest = getModelCatalog(controller.signal);
    Promise.allSettled([settingsRequest, catalogRequest])
      .then(([settingsResult, catalogResult]) => {
        if (controller.signal.aborted) return;
        if (settingsResult.status === "fulfilled") {
          setDefaultProvider(settingsResult.value.settings.defaultProvider);
          setDefaultModel(settingsResult.value.settings.defaultModel);
          setThinkingLevel(settingsResult.value.settings.thinkingLevel);
        } else {
          const cause = settingsResult.reason;
          if (redirectIfUnauthorized(cause)) return;
          setLoadError(userErrorMessage(cause, "Could not load model settings."));
        }
        if (catalogResult.status === "fulfilled") {
          setProviders(catalogResult.value.providers);
        } else {
          const cause = catalogResult.reason;
          if (redirectIfUnauthorized(cause)) return;
          setCatalogError(userErrorMessage(cause, "The model catalog is unavailable."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, refreshSignal]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!defaultProvider || !defaultModel) {
      setError("Choose a default provider and model.");
      setStatus(null);
      return;
    }
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const response = await saveSettings({
        defaultProvider,
        defaultModel,
        thinkingLevel,
      });
      setDefaultProvider(response.settings.defaultProvider);
      setDefaultModel(response.settings.defaultModel);
      setThinkingLevel(response.settings.thinkingLevel);
      setStatus("Default model saved.");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(userErrorMessage(cause, "Could not save default model."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <section className="panel" aria-labelledby="default-model-title" id="default-model">
        <div className="panel__head">
          <span className="panel__icon" aria-hidden="true">
            <ChatIcon />
          </span>
          <h3 id="default-model-title">Default model</h3>
        </div>
        <p>
          Choose the provider and model for your account. Chat can switch one conversation to
          another model without changing this default. Changes apply after you select Save default
          model.
        </p>

        {loading ? (
          <div className="settings-loading" role="status" aria-label="Loading default model">
            <span className="skeleton skeleton--short" />
            <span className="skeleton skeleton--bubble" />
          </div>
        ) : loadError ? (
          <div className="settings-inline-error" role="alert">
            <p className="form-error">
              <AlertIcon />
              <span>{loadError}</span>
            </p>
            <button
              type="button"
              className="button button--primary button--compact"
              onClick={() => setReloadKey((current) => current + 1)}
            >
              Try again
            </button>
          </div>
        ) : (
          <form className="settings-form" onSubmit={handleSave}>
            <div className="settings-form__grid">
              <GlassSelect
                className="settings-select w-full"
                disabled={saving || providerEntries.length === 0}
                label="Default provider"
                onValueChange={(value) => {
                  const next = providerEntries.find((provider) => provider.provider === value);
                  if (!next) return;
                  setStatus(null);
                  setError(null);
                  setDefaultProvider(next.provider);
                  if (!next.models.some((model) => model.id === defaultModel)) {
                    setDefaultModel(next.models[0]?.id ?? "");
                  }
                }}
                options={providerEntries.map((provider) => ({
                  value: provider.provider,
                  label: providerLabel(provider),
                }))}
                placeholder="Choose a provider"
                tempo="quick"
                value={defaultProvider || null}
              />
              <GlassSelect
                className="settings-select w-full"
                disabled={saving || modelOptions.length === 0}
                label="Default model"
                onValueChange={(value) => {
                  if (value) {
                    setDefaultModel(value);
                    setStatus(null);
                    setError(null);
                  }
                }}
                options={modelOptions}
                placeholder="Choose a model"
                tempo="quick"
                value={defaultModel || null}
              />
              <GlassSelect
                className="model-thinking-select settings-select w-full"
                disabled={saving}
                label="Thinking level"
                onValueChange={(value) => {
                  setThinkingLevel(value && value !== "auto" ? (value as ThinkingLevel) : null);
                  setStatus(null);
                  setError(null);
                }}
                options={[...thinkingLevelOptions]}
                placeholder="Auto (model default)"
                tempo="quick"
                value={thinkingLevel ?? "auto"}
              />
            </div>
            <p className="form-hint">
              Auto uses the model default and drops levels the model does not support. The selected
              level applies to new chat replies and when Refrisson shortens a long conversation.
            </p>
            {selectedModel ? (
              <dl className="model-details">
                <div className="model-details__item">
                  <dt>Context window</dt>
                  <dd>
                    {selectedModel.contextWindow
                      ? `${formatTokenCount(selectedModel.contextWindow)} tokens`
                      : "Not reported"}
                  </dd>
                </div>
                <div className="model-details__item">
                  <dt>Max output</dt>
                  <dd>
                    {selectedModel.maxOutputTokens
                      ? `${formatTokenCount(selectedModel.maxOutputTokens)} tokens`
                      : "Not reported"}
                  </dd>
                </div>
                <div className="model-details__item">
                  <dt>Input price / 1M</dt>
                  <dd>
                    {selectedModel.cost
                      ? `$${formatModelRate(selectedModel.cost.input)}`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="model-details__item">
                  <dt>Output price / 1M</dt>
                  <dd>
                    {selectedModel.cost
                      ? `$${formatModelRate(selectedModel.cost.output)}`
                      : "Unavailable"}
                  </dd>
                </div>
              </dl>
            ) : null}
            <p className="form-hint">
              {currentProvider && !currentProvider.credentialConfigured
                ? `Add a credential for provider ${currentProvider.provider} in Provider credentials above to use it.`
                : selectedModel?.cost
                  ? "The selected model is used for new chats and account support calls. Prices are USD per 1M tokens. OpenCode Go and OpenCode Zen refresh metadata from the provider API. They fall back to bundled metadata when offline. Refrisson records billed cost in Usage."
                  : "The selected model is used for new chats and account support calls. This provider does not report pricing or context metadata in the model catalog."}
            </p>
            <div className="panel__actions">
              <button type="submit" className="button button--primary" disabled={saving}>
                {saving ? "Saving…" : "Save default model"}
              </button>
            </div>
          </form>
        )}

        {status ? (
          <p className="settings-feedback" role="status">
            <CheckIcon />
            <span>{status}</span>
          </p>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            <AlertIcon />
            <span>{error}</span>
          </p>
        ) : null}
      </section>
      <section className="panel" aria-labelledby="model-catalog-title" id="model-catalog">
        <div className="panel__head">
          <span className="panel__icon" aria-hidden="true">
            <StarIcon />
          </span>
          <h3 id="model-catalog-title">Model catalog</h3>
        </div>
        <p>
          Filter and sort models from every configured provider. Favorite models appear at the top
          of the Chat model picker. Favorites are stored on this device.
        </p>
        {loading ? (
          <div className="settings-loading" role="status" aria-label="Loading model catalog">
            <span className="skeleton skeleton--short" />
            <span className="skeleton skeleton--bubble" />
          </div>
        ) : catalogError ? (
          <div className="settings-inline-error" role="alert">
            <p className="form-error">
              <AlertIcon />
              <span>{catalogError}</span>
            </p>
            <button
              type="button"
              className="button button--primary button--compact"
              onClick={() => setReloadKey((current) => current + 1)}
            >
              Try again
            </button>
          </div>
        ) : catalogEntries.length === 0 ? (
          <p className="settings-empty">No models are available for this account yet.</p>
        ) : (
          <>
            <div className="model-catalog__filters">
              <div className="settings-field model-catalog__search">
                <label htmlFor="model-catalog-search">Filter models</label>
                <LiquidInput
                  clearLabel="Clear model filter"
                  id="model-catalog-search"
                  placeholder="Name or provider"
                  start={<SearchIcon />}
                  type="text"
                  value={catalogQuery}
                  onValueChange={setCatalogQuery}
                />
              </div>
              <GlassSelect
                className="settings-select w-full"
                label="Catalog provider"
                onValueChange={(value) => setCatalogProvider(value ?? "all")}
                options={[
                  { value: "all", label: "All providers" },
                  ...providers.map((provider) => ({
                    value: provider.provider,
                    label: providerLabel(provider),
                  })),
                ]}
                placeholder="All providers"
                tempo="quick"
                value={catalogProvider}
              />
              <GlassSelect
                className="settings-select w-full"
                label="Sort by"
                onValueChange={(value) => setCatalogSort((value as CatalogSort | null) ?? "name")}
                options={[...catalogSortOptions]}
                placeholder="Model name"
                tempo="quick"
                value={catalogSort}
              />
            </div>
            {filteredCatalogEntries.length === 0 ? (
              <p className="settings-empty">No models match these filters.</p>
            ) : (
              <ul className="model-catalog__list">
                {filteredCatalogEntries.map(({ key, provider, model }) => {
                  const isFavorite = favoriteKeys.includes(key);
                  return (
                    <li key={key} className="model-catalog-row" data-model-key={key}>
                      <button
                        type="button"
                        className={`model-favorite-toggle${isFavorite ? " is-favorite" : ""}`}
                        aria-label={`${isFavorite ? "Remove" : "Add"} ${model.name} ${
                          isFavorite ? "from" : "to"
                        } favorites`}
                        aria-pressed={isFavorite}
                        title={isFavorite ? "Remove from favorites" : "Add to favorites"}
                        onClick={() => {
                          setFavoriteKeys((current) => {
                            const next = isFavorite
                              ? current.filter((entry) => entry !== key)
                              : [...current, key];
                            saveFavoriteModels(next);
                            return next;
                          });
                        }}
                      >
                        <StarIcon />
                      </button>
                      <span className="model-catalog-row__text">
                        <span className="model-catalog-row__name">{model.name}</span>
                        <span className="model-catalog-row__meta">
                          {provider.name} · {formatModelOptionMeta(model)}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </section>
    </>
  );
}
