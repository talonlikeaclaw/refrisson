import { useEffect, useState } from "react";
import { resolvedActionColor } from "../lib/actionColor";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { getSettings, saveSettings } from "../lib/settingsApi";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, ChatIcon } from "./Icons";
import { LiquidSwitch } from "./LiquidControls";

export function SettingsChatPanel({
  active,
  refreshSignal,
}: {
  active: boolean;
  refreshSignal: number;
}) {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    getSettings(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setEnabled(response.settings.autoApproveProposals === true);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setLoadError(userErrorMessage(cause, "Could not load chat defaults."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, refreshSignal, reloadKey]);

  async function handleChange(next: boolean) {
    const previous = enabled;
    setEnabled(next);
    setSaving(true);
    setSaveError(null);
    try {
      const response = await saveSettings({ autoApproveProposals: next });
      setEnabled(response.settings.autoApproveProposals === true);
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setEnabled(previous);
      setSaveError(userErrorMessage(cause, "Could not save chat defaults."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel" id="chat-defaults" aria-labelledby="chat-defaults-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <ChatIcon />
        </span>
        <h3 id="chat-defaults-title">Chat defaults</h3>
      </div>
      <p>Defaults for new chats. Change auto-approval for one chat from its toolbar.</p>
      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading chat defaults">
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
        <>
          <div className="settings-switch-row">
            <LiquidSwitch
              checked={enabled}
              className="settings-switch"
              color={resolvedActionColor()}
              disabled={saving}
              label="Auto-approve proposals"
              onChange={(checked) => void handleChange(checked)}
            />
          </div>
          <p className="form-hint">
            Some note and memory proposals save automatically. Deletions, merges, sensitive content,
            web search, and links still need review. Automatic saves appear in the audit log.
          </p>
          {saveError ? (
            <p className="form-error" role="alert">
              <AlertIcon />
              <span>{saveError}</span>
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
