import type { AccountSettings, ModelProvider, ProviderCredentialMetadata } from "@refrisson/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "./apiClient";
import { useAppRefreshSignal } from "./appRefresh";
import { redirectIfUnauthorized } from "./requestValidation";
import { getModelCatalog, getSettings, listProviderCredentials } from "./settingsApi";
import { userErrorMessage } from "./userError";

export interface ProviderResources {
  loading: boolean;
  settings: AccountSettings | null;
  providers: ModelProvider[];
  credentials: ProviderCredentialMetadata[];
  settingsError: string | null;
  catalogError: string | null;
  credentialsError: string | null;
  onRetry: () => void;
  applySavedSettings: (next: AccountSettings) => void;
}

/**
 * Shared settings/catalog/credential reads for the Providers section.
 * Each resource fails independently; a mounted save wins over a stale read.
 */
export function useProviderResources(active: boolean, refreshSignal: number): ProviderResources {
  const providerSignal = useAppRefreshSignal("providers");
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<AccountSettings | null>(null);
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [credentials, setCredentials] = useState<ProviderCredentialMetadata[]>([]);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [credentialsError, setCredentialsError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const saveGenerationRef = useRef(0);

  const onRetry = useCallback(() => setRetryKey((current) => current + 1), []);
  const applySavedSettings = useCallback((next: AccountSettings) => {
    saveGenerationRef.current += 1;
    setSettings(next);
    setSettingsError(null);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: active and signals gate/trigger the shared load.
  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    const saveGenerationAtStart = saveGenerationRef.current;
    setLoading(true);
    setSettingsError(null);
    setCatalogError(null);
    setCredentialsError(null);
    Promise.allSettled([
      getSettings(controller.signal),
      getModelCatalog(controller.signal),
      listProviderCredentials(controller.signal),
    ])
      .then(([settingsResult, catalogResult, credentialsResult]) => {
        if (controller.signal.aborted) return;
        if (settingsResult.status === "fulfilled") {
          if (saveGenerationRef.current === saveGenerationAtStart) {
            setSettings(settingsResult.value.settings);
          }
          setSettingsError(null);
        } else {
          const cause = settingsResult.reason;
          if (cause instanceof ApiError && cause.status === 401) {
            redirectIfUnauthorized(cause);
            return;
          }
          setSettingsError(userErrorMessage(cause, "Could not load model settings."));
        }
        if (catalogResult.status === "fulfilled") {
          setProviders(catalogResult.value.providers);
          setCatalogError(null);
        } else {
          const cause = catalogResult.reason;
          if (cause instanceof ApiError && cause.status === 401) {
            redirectIfUnauthorized(cause);
            return;
          }
          setCatalogError(userErrorMessage(cause, "The model catalog is unavailable."));
        }
        if (credentialsResult.status === "fulfilled") {
          setCredentials(credentialsResult.value.credentials);
          setCredentialsError(null);
        } else {
          const cause = credentialsResult.reason;
          if (cause instanceof ApiError && cause.status === 401) {
            redirectIfUnauthorized(cause);
            return;
          }
          setCredentialsError(userErrorMessage(cause, "Could not load provider credentials."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, refreshSignal, providerSignal, retryKey]);

  return {
    loading,
    settings,
    providers,
    credentials,
    settingsError,
    catalogError,
    credentialsError,
    onRetry,
    applySavedSettings,
  };
}
