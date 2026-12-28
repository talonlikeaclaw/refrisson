import {
  DEFAULT_WEB_DOMAIN_POLICY,
  type WebDomainPolicy,
  webDomainPolicySchema,
} from "@refrisson/shared";
import { type FormEvent, useEffect, useState } from "react";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { getSettings, saveSettings } from "../lib/settingsApi";
import { AlertIcon, CheckIcon, LockIcon } from "./Icons";
import { LiquidTabs } from "./LiquidControls";

function listText(domains: readonly string[]): string {
  return domains.join("\n");
}

function parseListText(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

const modeOptions = [
  { value: "any", label: "Any domain" },
  { value: "allowlist", label: "Allowlist only" },
];

export function SettingsWebDomainsPanel() {
  const refreshSignal = useAppRefreshSignal();
  const [policy, setPolicy] = useState<WebDomainPolicy>(DEFAULT_WEB_DOMAIN_POLICY);
  const [allowText, setAllowText] = useState("");
  const [blockText, setBlockText] = useState("");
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
        const loaded = response.settings.webDomains;
        setPolicy(loaded);
        setAllowText(listText(loaded.allow));
        setBlockText(listText(loaded.block));
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setLoadError(cause instanceof Error ? cause.message : "Could not load web domain rules.");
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
      const input = webDomainPolicySchema.parse({
        mode: policy.mode,
        allow: parseListText(allowText),
        block: parseListText(blockText),
      });
      const response = await saveSettings({ webDomains: input });
      const saved = response.settings.webDomains;
      setPolicy(saved);
      setAllowText(listText(saved.allow));
      setBlockText(listText(saved.block));
      setStatus("Web domain rules saved.");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(cause instanceof Error ? cause.message : "Could not save web domain rules.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="web-domains-title" id="web-domains">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <LockIcon />
        </span>
        <h3 id="web-domains-title">Web domains</h3>
      </div>
      <p>
        Control which domains web search can cite and web fetch can open. Blocked domains always
        win. A domain also matches its subdomains.
      </p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading web domains">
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
            <legend className="note-field__label">Domain mode</legend>
            <LiquidTabs
              aria-label="Domain mode"
              className="max-w-full self-start"
              onValueChange={(value) => {
                if (value === "any" || value === "allowlist") {
                  setPolicy((current) => ({ ...current, mode: value }));
                  setStatus(null);
                }
              }}
              options={modeOptions}
              size="lg"
              value={policy.mode}
            />
            <p className="form-hint">
              Any domain allows the normal public web rules. Allowlist only rejects domains not in
              the list below.
            </p>
          </fieldset>
          <div className="web-domain-fields">
            <div className="note-field">
              <label className="note-field__label" htmlFor="web-domains-allow">
                Allowed domains
              </label>
              <textarea
                id="web-domains-allow"
                className="settings-textarea"
                disabled={saving}
                onChange={(event) => {
                  setAllowText(event.target.value);
                  setStatus(null);
                }}
                placeholder="example.com"
                rows={4}
                value={allowText}
              />
              <p className="note-field__hint">One per line. Required for Allowlist only mode.</p>
            </div>
            <div className="note-field">
              <label className="note-field__label" htmlFor="web-domains-block">
                Blocked domains
              </label>
              <textarea
                id="web-domains-block"
                className="settings-textarea"
                disabled={saving}
                onChange={(event) => {
                  setBlockText(event.target.value);
                  setStatus(null);
                }}
                placeholder="ads.example.com"
                rows={4}
                value={blockText}
              />
              <p className="note-field__hint">
                One per line. Applied before fetch and on redirects.
              </p>
            </div>
          </div>
          <div className="panel__actions">
            <button type="submit" className="button button--primary" disabled={saving}>
              {saving ? "Saving…" : "Save web domains"}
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
