import type { AccountSettings, ModelProvider } from "@refrisson/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { ApiError } from "../lib/conversationApi";
import { getModelCatalog, getSettings } from "../lib/settingsApi";
import { userErrorMessage } from "../lib/userError";
import { SettingsCredentialsPanel } from "./SettingsCredentialsPanel";
import { SettingsModelChecksPanel } from "./SettingsModelChecksPanel";
import { SettingsModelPanel } from "./SettingsModelPanel";
import { SettingsUsagePanel } from "./SettingsUsagePanel";

export function SettingsProvidersPanels({
  active,
  refreshSignal,
}: {
  active: boolean;
  refreshSignal: number;
}) {
  const providerSignal = useAppRefreshSignal("providers");
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<AccountSettings | null>(null);
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const saveGenerationRef = useRef(0);

  const onRetry = useCallback(() => setRetryKey((current) => current + 1), []);
  const handleSaved = useCallback((next: AccountSettings) => {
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
    Promise.allSettled([getSettings(controller.signal), getModelCatalog(controller.signal)])
      .then(([settingsResult, catalogResult]) => {
        if (controller.signal.aborted) return;
        if (settingsResult.status === "fulfilled") {
          if (saveGenerationRef.current === saveGenerationAtStart) {
            setSettings(settingsResult.value.settings);
          }
          setSettingsError(null);
        } else {
          const cause = settingsResult.reason;
          if (cause instanceof ApiError && cause.status === 401) {
            window.location.assign("/sign-in");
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
            window.location.assign("/sign-in");
            return;
          }
          setCatalogError(userErrorMessage(cause, "The model catalog is unavailable."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, refreshSignal, providerSignal, retryKey]);

  const shared = { loading, settings, providers, settingsError, catalogError, onRetry };

  return (
    <>
      <SettingsCredentialsPanel active={active} refreshSignal={providerSignal} />
      <SettingsModelPanel {...shared} onSaved={handleSaved} />
      <SettingsModelChecksPanel {...shared} />
      <SettingsUsagePanel active={active} refreshSignal={refreshSignal} />
    </>
  );
}
