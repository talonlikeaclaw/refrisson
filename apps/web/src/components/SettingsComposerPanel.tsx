import {
  type ComposerControls,
  composerControlsSchema,
  DEFAULT_COMPOSER_CONTROLS,
} from "@refrisson/shared";
import { type FormEvent, useEffect, useState } from "react";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { getSettings, saveSettings } from "../lib/settingsApi";
import { AlertIcon, ChatIcon, CheckIcon } from "./Icons";
import { LiquidTabs } from "./LiquidControls";

const modeOptions = [
  { value: "simple", label: "Search & Incognito" },
  { value: "detailed", label: "Per-turn toggles" },
];

export function SettingsComposerPanel() {
  const refreshSignal = useAppRefreshSignal();
  const [controls, setControls] = useState<ComposerControls>(DEFAULT_COMPOSER_CONTROLS);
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
        setControls(response.settings.composerControls);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setLoadError(cause instanceof Error ? cause.message : "Could not load composer settings.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, refreshSignal]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const input = composerControlsSchema.parse(controls);
      const response = await saveSettings({ composerControls: input });
      setControls(response.settings.composerControls);
      setStatus("Composer controls saved.");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(cause instanceof Error ? cause.message : "Could not save composer controls.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="composer-controls-title" id="composer-controls">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <ChatIcon />
        </span>
        <h3 id="composer-controls-title">Composer controls</h3>
      </div>
      <p>Choose how much control the chat composer shows on every conversation.</p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading composer controls">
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
          <fieldset className="settings-group">
            <legend className="note-field__label">Composer mode</legend>
            <LiquidTabs
              aria-label="Composer mode"
              className="max-w-full self-start"
              onValueChange={(value) => {
                if (value === "simple" || value === "detailed") {
                  setControls(value);
                  setStatus(null);
                }
              }}
              options={modeOptions}
              size="lg"
              value={controls}
            />
            <p className="form-hint">
              Search &amp; Incognito keeps Memory on and lets Web search open pages. Per-turn
              toggles adds Memory and Pages controls to the composer.
            </p>
          </fieldset>
          <div className="panel__actions">
            <button type="submit" className="button button--primary" disabled={saving}>
              {saving ? "Saving…" : "Save composer"}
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
  );
}
