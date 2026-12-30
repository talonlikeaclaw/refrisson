import type { AccountSettings, ModelProvider, ThinkingLevel } from "@refrisson/shared";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  formatModelOptionMeta,
  formatModelRate,
  formatTokenCount,
  modelSelectionKey,
} from "../lib/chat";
import { readFavoriteModels, saveFavoriteModels } from "../lib/preferences";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { saveSettings } from "../lib/settingsApi";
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

const catalogPageSize = 25;

export function providerLabel(provider: ModelProvider): string {
  return provider.name === provider.provider
    ? provider.provider
    : `${provider.name} (${provider.provider})`;
}

export function modelOptionLabel(id: string, name: string): string {
  return name === id ? id : name;
}

export function SettingsModelPanel({
  loading,
  settings,
  providers,
  settingsError,
  catalogError,
  onRetry,
  onSaved,
}: {
  loading: boolean;
  settings: AccountSettings | null;
  providers: ModelProvider[];
  settingsError: string | null;
  catalogError: string | null;
  onRetry: () => void;
  onSaved: (settings: AccountSettings) => void;
}) {
  const [defaultProvider, setDefaultProvider] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel | null>(null);
  const loadError = settings === null ? settingsError : null;
  const savedDefaultsRef = useRef<{
    provider: string;
    model: string;
    thinkingLevel: ThinkingLevel | null;
  } | null>(null);
  const formRef = useRef({ provider: "", model: "", thinkingLevel: null as ThinkingLevel | null });
  formRef.current = { provider: defaultProvider, model: defaultModel, thinkingLevel };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [favoriteKeys, setFavoriteKeys] = useState<string[]>(readFavoriteModels);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogProvider, setCatalogProvider] = useState("all");
  const [catalogSort, setCatalogSort] = useState<CatalogSort>("name");
  const [visibleCatalogCount, setVisibleCatalogCount] = useState(catalogPageSize);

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

  useEffect(() => {
    if (!settings) return;
    const previous = savedDefaultsRef.current;
    const form = formRef.current;
    savedDefaultsRef.current = {
      provider: settings.defaultProvider,
      model: settings.defaultModel,
      thinkingLevel: settings.thinkingLevel,
    };
    if (!previous || (form.provider === previous.provider && form.model === previous.model)) {
      setDefaultProvider(settings.defaultProvider);
      setDefaultModel(settings.defaultModel);
    }
    if (!previous || form.thinkingLevel === previous.thinkingLevel) {
      setThinkingLevel(settings.thinkingLevel);
    }
  }, [settings]);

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
      savedDefaultsRef.current = {
        provider: response.settings.defaultProvider,
        model: response.settings.defaultModel,
        thinkingLevel: response.settings.thinkingLevel,
      };
      setDefaultProvider(response.settings.defaultProvider);
      setDefaultModel(response.settings.defaultModel);
      setThinkingLevel(response.settings.thinkingLevel);
      onSaved(response.settings);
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
              onClick={onRetry}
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
              onClick={onRetry}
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
                  onValueChange={(value) => {
                    setCatalogQuery(value);
                    setVisibleCatalogCount(catalogPageSize);
                  }}
                />
              </div>
              <GlassSelect
                className="settings-select w-full"
                label="Catalog provider"
                onValueChange={(value) => {
                  setCatalogProvider(value ?? "all");
                  setVisibleCatalogCount(catalogPageSize);
                }}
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
                onValueChange={(value) => {
                  setCatalogSort((value as CatalogSort | null) ?? "name");
                  setVisibleCatalogCount(catalogPageSize);
                }}
                options={[...catalogSortOptions]}
                placeholder="Model name"
                tempo="quick"
                value={catalogSort}
              />
            </div>
            {filteredCatalogEntries.length === 0 ? (
              <p className="settings-empty">No models match these filters.</p>
            ) : (
              <>
                <ul className="model-catalog__list">
                  {filteredCatalogEntries
                    .slice(0, visibleCatalogCount)
                    .map(({ key, provider, model }) => {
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
                <div className="model-catalog__more">
                  <p className="model-catalog__count" role="status">
                    Showing {Math.min(visibleCatalogCount, filteredCatalogEntries.length)} of{" "}
                    {filteredCatalogEntries.length} models
                  </p>
                  {visibleCatalogCount < filteredCatalogEntries.length ? (
                    <button
                      type="button"
                      className="button button--secondary button--compact"
                      onClick={() => setVisibleCatalogCount((current) => current + catalogPageSize)}
                    >
                      Show more models
                    </button>
                  ) : null}
                </div>
              </>
            )}
          </>
        )}
      </section>
    </>
  );
}
