import type { UsageSummary } from "@refrisson/shared";
import { useEffect, useState } from "react";
import { ApiError } from "../lib/apiClient";
import { getUsageSummary } from "../lib/settingsApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, HistoryIcon } from "./Icons";

const numberFormat = new Intl.NumberFormat("en-US");

function formatTokens(value: number): string {
  return numberFormat.format(value);
}

function formatCost(value: number): string {
  return `$${value.toFixed(4)}`;
}

export function SettingsUsagePanel({
  active,
  refreshSignal,
}: {
  active: boolean;
  refreshSignal: number;
}) {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the request.
  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    getUsageSummary(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setUsage(response.usage);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          redirectIfUnauthorized(cause);
          return;
        }
        setLoadError(userErrorMessage(cause, "Could not load usage."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, reloadKey, refreshSignal]);

  return (
    <section className="panel" aria-labelledby="usage-title" id="usage">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <HistoryIcon />
        </span>
        <h3 id="usage-title">Usage</h3>
      </div>
      <p>
        Model token usage for the current UTC month. The person who manages this instance can set an
        optional monthly cap for all providers and a separate cap for each provider.
      </p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading usage">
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
      ) : usage ? (
        <>
          <p className={usage.capReached ? "form-error" : "form-hint"} role="status">
            {usage.monthlyCapTokens === null
              ? "No monthly cap is set for all providers."
              : usage.capReached
                ? "Monthly usage cap reached. New model calls are blocked until next month."
                : `${formatTokens(usage.remainingTokens ?? 0)} tokens remain under the monthly cap.`}
          </p>
          <ul className="settings-list">
            <li className="settings-item">
              <div className="settings-item__head">
                <span className="settings-item__title">Month</span>
                <span className="settings-item__secret">{usage.month}</span>
              </div>
              <p className="settings-item__meta">
                <span>{formatTokens(usage.totalTokens)} total tokens</span>
                <span>{formatTokens(usage.inputTokens)} input</span>
                <span>{formatTokens(usage.outputTokens)} output</span>
                <span>{formatTokens(usage.calls)} calls</span>
              </p>
            </li>
            <li className="settings-item">
              <div className="settings-item__head">
                <span className="settings-item__title">Monthly cap for all providers</span>
                <span className="settings-item__secret">
                  {usage.monthlyCapTokens === null
                    ? "None"
                    : `${formatTokens(usage.monthlyCapTokens)} tokens`}
                </span>
              </div>
              <p className="settings-item__meta">
                <span>Estimated cost {formatCost(usage.costUsd)}</span>
                {usage.remainingTokens !== null ? (
                  <span>{formatTokens(usage.remainingTokens)} remaining</span>
                ) : null}
              </p>
            </li>
          </ul>
          <div className="settings-subsection">
            <h4>By provider</h4>
            {usage.providers.length === 0 ? (
              <p className="settings-empty">
                No provider usage or provider caps recorded this month.
              </p>
            ) : (
              <ul className="settings-list">
                {usage.providers.map((providerUsage) => (
                  <li className="settings-item" key={providerUsage.provider}>
                    <div className="settings-item__head">
                      <span className="settings-item__title">{providerUsage.provider}</span>
                      <span className="settings-item__secret">
                        {providerUsage.monthlyCapTokens === null
                          ? "No cap"
                          : `${formatTokens(providerUsage.monthlyCapTokens)} cap`}
                      </span>
                    </div>
                    <p className="settings-item__meta">
                      <span>{formatTokens(providerUsage.totalTokens)} total tokens</span>
                      <span>{formatTokens(providerUsage.inputTokens)} input</span>
                      <span>{formatTokens(providerUsage.outputTokens)} output</span>
                      <span>{formatTokens(providerUsage.calls)} calls</span>
                      {providerUsage.remainingTokens !== null ? (
                        <span>{formatTokens(providerUsage.remainingTokens)} remaining</span>
                      ) : null}
                      <span>Estimated cost {formatCost(providerUsage.costUsd)}</span>
                    </p>
                    {providerUsage.capReached ? (
                      <p className="form-error" role="status">
                        Monthly cap reached for this provider.
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="panel__actions">
            <button
              type="button"
              className="button button--quiet button--compact"
              onClick={() => setReloadKey((current) => current + 1)}
              disabled={loading}
            >
              Refresh
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
