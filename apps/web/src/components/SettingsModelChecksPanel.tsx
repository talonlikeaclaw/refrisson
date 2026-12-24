import type { ModelCheckRun, ModelProvider, ThinkingLevel } from "@refrisson/shared";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { formatTokenCount } from "../lib/chat";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { getModelCatalog, getSettings, runModelChecks } from "../lib/settingsApi";
import { AlertIcon, CheckIcon } from "./Icons";
import { GlassSelect } from "./liquid-glass/glass-select";
import { modelOptionLabel, providerLabel, thinkingLevelOptions } from "./SettingsModelPanel";

function formatCost(value: number): string {
  return `$${value.toFixed(4)}`;
}

export function SettingsModelChecksPanel() {
  const refreshSignal = useAppRefreshSignal();
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<ModelCheckRun | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const currentProvider = providers.find((entry) => entry.provider === provider) ?? null;
  const modelOptions = useMemo(
    () =>
      (currentProvider?.models ?? []).map((entry) => ({
        value: entry.id,
        label: modelOptionLabel(entry.id, entry.name),
      })),
    [currentProvider],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey and refreshSignal trigger the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    Promise.all([getSettings(controller.signal), getModelCatalog(controller.signal)])
      .then(([settingsResponse, catalogResponse]) => {
        if (controller.signal.aborted) return;
        const configured = catalogResponse.providers.filter((entry) => entry.credentialConfigured);
        setProviders(configured);
        const saved = settingsResponse.settings;
        const preferred = configured.find((entry) => entry.provider === saved.defaultProvider);
        const nextProvider = preferred ?? configured[0] ?? null;
        setProvider(nextProvider?.provider ?? "");
        if (nextProvider) {
          setModel(
            nextProvider.models.some((entry) => entry.id === saved.defaultModel)
              ? saved.defaultModel
              : (nextProvider.models[0]?.id ?? ""),
          );
        } else {
          setModel("");
        }
        setThinkingLevel(saved.thinkingLevel);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setLoadError(
          cause instanceof Error && cause.message.length > 0
            ? cause.message
            : "Could not load model checks.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, refreshSignal]);

  async function handleRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!provider || !model || running) return;
    setRunning(true);
    setError(null);
    setRun(null);
    try {
      const response = await runModelChecks({ provider, model, thinkingLevel });
      setRun(response.run);
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(cause instanceof Error ? cause.message : "Model checks could not be completed.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="model-checks-title" id="model-checks">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <CheckIcon />
        </span>
        <h3 id="model-checks-title">Model checks</h3>
      </div>
      <p>
        Run six short Refrisson behavior checks against one of your configured models. Checks use
        isolated fixtures, so they do not read or change your conversations, memories, notes, or
        search history.
      </p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading model checks">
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
      ) : providers.length === 0 ? (
        <p className="settings-empty">
          Add a saved provider credential above, then run model checks against its models.
        </p>
      ) : (
        <form className="settings-form" onSubmit={handleRun}>
          <div className="settings-form__grid">
            <GlassSelect
              className="w-full"
              disabled={running}
              label="Check provider"
              onValueChange={(value) => {
                const next = providers.find((entry) => entry.provider === value);
                if (!next) return;
                setProvider(next.provider);
                setModel(next.models[0]?.id ?? "");
                setRun(null);
              }}
              options={providers.map((entry) => ({
                value: entry.provider,
                label: providerLabel(entry),
              }))}
              placeholder="Choose a provider"
              tempo="quick"
              value={provider || null}
            />
            <GlassSelect
              className="w-full"
              disabled={running || modelOptions.length === 0}
              label="Check model"
              onValueChange={(value) => {
                if (!value) return;
                setModel(value);
                setRun(null);
              }}
              options={modelOptions}
              placeholder="Choose a model"
              tempo="quick"
              value={model || null}
            />
            <GlassSelect
              className="model-thinking-select w-full"
              disabled={running}
              label="Check thinking level"
              onValueChange={(value) => {
                setThinkingLevel(value && value !== "auto" ? (value as ThinkingLevel) : null);
                setRun(null);
              }}
              options={[...thinkingLevelOptions]}
              placeholder="Auto (model default)"
              tempo="quick"
              value={thinkingLevel ?? "auto"}
            />
          </div>

          <p className="model-checks-warning" role="note">
            <AlertIcon />
            <span>
              A run makes six checks, and some use several tool steps. It can use a noticeable
              number of tokens and may take a minute. Token usage is recorded in Usage.
            </span>
          </p>

          <div className="panel__actions">
            <button
              type="submit"
              className="button button--primary"
              disabled={running || !provider || !model}
            >
              {running ? "Running checks…" : "Run model checks"}
            </button>
          </div>

          {running ? (
            <p className="settings-feedback" role="status">
              <span>Running six checks. This can take a minute.</span>
            </p>
          ) : null}
        </form>
      )}

      {error ? (
        <p className="form-error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}

      {run ? (
        <div className="model-checks-results">
          <div className="model-checks-results__summary" role="status">
            <strong>
              {run.passed} of {run.total} checks passed
            </strong>
            {run.passed < run.total ? (
              <span className="model-checks-results__failed">
                {run.checks.filter((check) => check.status === "fail").length} failed
                {run.checks.some((check) => check.status === "error")
                  ? ` · ${run.checks.filter((check) => check.status === "error").length} error`
                  : ""}
              </span>
            ) : null}
            <span className="model-checks-results__model">
              {run.provider}/{run.model}
            </span>
            <span>
              {run.thinkingLevel
                ? (thinkingLevelOptions.find((option) => option.value === run.thinkingLevel)
                    ?.label ?? run.thinkingLevel)
                : "Auto thinking"}
            </span>
            <span>
              {formatTokenCount(run.totalUsage.totalTokens)} tokens ·{" "}
              {formatCost(run.totalUsage.costUsd)}
            </span>
          </div>
          <ul className="settings-list">
            {run.checks.map((check) => (
              <li className="settings-item model-check" key={check.id}>
                <div className="settings-item__head">
                  <span className="settings-item__title">{check.label}</span>
                  <span
                    className={`settings-badge model-check__badge model-check__badge--${check.status}`}
                  >
                    {check.status === "pass" ? "Pass" : check.status === "fail" ? "Fail" : "Error"}
                  </span>
                </div>
                <p className="model-check__summary">{check.summary}</p>
                {check.response ? (
                  <details className="model-check__response">
                    <summary>View response</summary>
                    <pre>{check.response}</pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
