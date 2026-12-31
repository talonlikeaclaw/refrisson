import { Link, useLocation } from "react-router-dom";
import { safeReturnTo } from "../lib/authNavigation";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { useProviderResources } from "../lib/useProviderResources";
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
  const resources = useProviderResources(active, refreshSignal);
  const location = useLocation();
  const rawReturn = (location.state as { returnTo?: unknown } | null)?.returnTo;
  const returnTo = typeof rawReturn === "string" ? safeReturnTo(rawReturn) : null;
  const enteredFromChat = typeof rawReturn === "string" && returnTo === rawReturn;

  const credentialDone = resources.credentials.length > 0;
  const defaultProvider = resources.settings?.defaultProvider ?? "";
  const defaultModel = resources.settings?.defaultModel ?? "";
  const defaultUsable =
    defaultProvider.length > 0 &&
    defaultModel.length > 0 &&
    resources.providers.some(
      (provider) =>
        provider.provider === defaultProvider &&
        provider.credentialConfigured &&
        provider.models.some((model) => model.id === defaultModel),
    );

  const shared = {
    loading: resources.loading,
    settings: resources.settings,
    providers: resources.providers,
    settingsError: resources.settingsError,
    catalogError: resources.catalogError,
    onRetry: resources.onRetry,
  };

  return (
    <>
      {enteredFromChat && returnTo ? (
        <section className="panel" aria-labelledby="provider-recovery-title">
          <div className="panel__head">
            <div>
              <h3 id="provider-recovery-title">Finish setting up your provider</h3>
            </div>
          </div>
          <ol className="install-steps">
            <li>
              1. Add a provider credential{credentialDone ? " — Done" : ""}
              {resources.credentialsError ? (
                <span className="memory-feedback memory-feedback--error" role="alert">
                  {" "}
                  {resources.credentialsError}{" "}
                  <button
                    type="button"
                    className="button button--quiet button--compact"
                    onClick={resources.onRetry}
                  >
                    Try again
                  </button>
                </span>
              ) : null}
            </li>
            <li>
              2. Choose a default model{defaultUsable ? " — Done" : ""}
              {resources.settingsError || resources.catalogError ? (
                <span className="memory-feedback memory-feedback--error" role="alert">
                  {" "}
                  {resources.settingsError ?? resources.catalogError}{" "}
                  <button
                    type="button"
                    className="button button--quiet button--compact"
                    onClick={resources.onRetry}
                  >
                    Try again
                  </button>
                </span>
              ) : null}
            </li>
          </ol>
          <p className="form-hint">
            Saving a credential does not change your default model. Choose and save a default
            model you have connected, then return to chat.
          </p>
          {defaultUsable ? (
            <p>
              <Link className="button button--primary button--compact" to={returnTo}>
                Return to chat
              </Link>
            </p>
          ) : null}
        </section>
      ) : null}
      <SettingsCredentialsPanel active={active} refreshSignal={providerSignal} />
      <SettingsModelPanel {...shared} onSaved={resources.applySavedSettings} />
      <SettingsModelChecksPanel {...shared} />
      <SettingsUsagePanel active={active} refreshSignal={refreshSignal} />
    </>
  );
}
