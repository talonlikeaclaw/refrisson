import type { NotificationPreferences } from "@refrisson/shared";
import { type FormEvent, useEffect, useState } from "react";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { getSettings, saveSettings } from "../lib/settingsApi";
import { AlertIcon, BellIcon, CheckIcon } from "./Icons";
import { LiquidSwitch } from "./LiquidControls";

export function SettingsNotificationsPanel() {
  const refreshSignal = useAppRefreshSignal();
  const [notifications, setNotifications] = useState<NotificationPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    getSettings(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setNotifications(response.settings.notifications);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setLoadError(
          cause instanceof Error ? cause.message : "Could not load notification settings.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, refreshSignal]);

  function updatePreference(key: keyof NotificationPreferences, checked: boolean) {
    setNotifications((current) => (current ? { ...current, [key]: checked } : current));
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!notifications) return;
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const response = await saveSettings({ notifications });
      setNotifications(response.settings.notifications);
      setStatus("Notification preferences saved.");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(cause instanceof Error ? cause.message : "Could not save notification preferences.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel" id="notifications" aria-labelledby="notifications-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <BellIcon />
        </span>
        <h3 id="notifications-title">Notifications</h3>
      </div>
      <p>
        Choose which account alerts you want. These preferences apply when notifications are enabled
        on an installed device.
      </p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading notification settings">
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
      ) : notifications ? (
        <form className="settings-form" onSubmit={handleSave}>
          <div>
            <div className="settings-switch-row">
              <LiquidSwitch
                checked={notifications.enabled}
                className="settings-switch"
                color="#1d6a54"
                description="Store the account preference for Web Push alerts."
                disabled={saving}
                label="Allow notifications"
                onChange={(checked) => updatePreference("enabled", checked)}
              />
            </div>
            <div className="settings-switch-row">
              <LiquidSwitch
                checked={notifications.replies}
                className="settings-switch"
                color="#1d6a54"
                description="Replies that finish while the app is in the background."
                disabled={saving}
                label="Chat replies"
                onChange={(checked) => updatePreference("replies", checked)}
              />
            </div>
            <div className="settings-switch-row">
              <LiquidSwitch
                checked={notifications.memoryReview}
                className="settings-switch"
                color="#1d6a54"
                description="Memories that need review or have a conflict."
                disabled={saving}
                label="Memory review reminders"
                onChange={(checked) => updatePreference("memoryReview", checked)}
              />
            </div>
            <div className="settings-switch-row">
              <LiquidSwitch
                checked={notifications.weeklyDigest}
                className="settings-switch"
                color="#1d6a54"
                description="The weekly memory review summary."
                disabled={saving}
                label="Weekly memory digest"
                onChange={(checked) => updatePreference("weeklyDigest", checked)}
              />
            </div>
          </div>
          <div className="panel__actions">
            <button type="submit" className="button button--primary" disabled={saving}>
              {saving ? "Saving…" : "Save notifications"}
            </button>
          </div>
        </form>
      ) : null}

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
  );
}
