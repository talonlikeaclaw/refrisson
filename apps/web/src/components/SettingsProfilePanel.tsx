import type { AccountSettings } from "@refrisson/shared";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { getSettings, saveSettings } from "../lib/settingsApi";
import { userErrorMessage } from "../lib/userError";
import { AccountIcon, AlertIcon, CheckIcon } from "./Icons";
import { LiquidInput } from "./LiquidControls";
import { GlassSelect } from "./liquid-glass/glass-select";

const FALLBACK_TIMEZONES = [
  "UTC",
  "Europe/London",
  "Europe/Amsterdam",
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function timeZoneOptions(current: string): string[] {
  let supported: string[] = [];
  try {
    const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
    supported = intl.supportedValuesOf?.("timeZone") ?? [];
  } catch {
    supported = [];
  }
  const zones = new Set(
    ["UTC", ...FALLBACK_TIMEZONES, localTimeZone(), current, ...supported].filter(Boolean),
  );
  return [...zones].sort((left, right) => {
    if (left === "UTC") return -1;
    if (right === "UTC") return 1;
    return left.localeCompare(right);
  });
}

function timeZoneSearchValue(value: string): string {
  return value.toLowerCase().replace(/[_-]/g, " ");
}

export function SettingsProfilePanel({
  active,
  refreshSignal,
  onSaved,
}: {
  active: boolean;
  refreshSignal: number;
  onSaved?: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [zoneQuery, setZoneQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const serverDefaultsRef = useRef<{ name: string; timezone: string } | null>(null);
  const zones = useMemo(() => timeZoneOptions(timezone), [timezone]);
  const zoneSelectOptions = useMemo(() => {
    const query = timeZoneSearchValue(zoneQuery.trim());
    const base = query
      ? zones.filter((zone) => timeZoneSearchValue(zone).includes(query)).slice(0, 60)
      : [
          ...new Set(["UTC", localTimeZone(), timezone, ...FALLBACK_TIMEZONES].filter(Boolean)),
        ].sort((left, right) => {
          if (left === "UTC") return -1;
          if (right === "UTC") return 1;
          return left.localeCompare(right);
        });
    const options = base.map((zone) => ({ value: zone, label: zone }));
    if (query && timezone && !options.some((option) => option.value === timezone)) {
      options.unshift({ value: timezone, label: timezone });
    }
    return options;
  }, [timezone, zoneQuery, zones]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    getSettings(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        rebaseSettings(response.settings);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setLoadError(userErrorMessage(cause, "Could not load profile settings."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, reloadKey, refreshSignal]);

  function applySettings(settings: AccountSettings) {
    serverDefaultsRef.current = { name: settings.name, timezone: settings.timezone };
    setName(settings.name);
    setEmail(settings.email);
    setTimezone(settings.timezone);
    setZoneQuery("");
  }

  function rebaseSettings(settings: AccountSettings) {
    const previous = serverDefaultsRef.current;
    serverDefaultsRef.current = { name: settings.name, timezone: settings.timezone };
    setEmail(settings.email);
    setName((current) => (previous && current !== previous.name ? current : settings.name));
    setTimezone((current) =>
      previous && current !== previous.timezone ? current : settings.timezone,
    );
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Enter a display name.");
      setStatus(null);
      return;
    }
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const response = await saveSettings({ name: trimmedName, timezone });
      applySettings(response.settings);
      setStatus("Profile saved.");
      onSaved?.();
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(userErrorMessage(cause, "Could not save profile settings."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="profile-title" id="profile">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <AccountIcon />
        </span>
        <h3 id="profile-title">Profile</h3>
      </div>
      <p>
        Set the name shown in Refrisson and the time zone for your account. Changes apply after you
        select Save profile.
      </p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading profile">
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
          <div className="settings-form__grid settings-form__grid--profile">
            <div className="settings-field">
              <label htmlFor="profile-name">Display name</label>
              <LiquidInput
                autoComplete="name"
                clearable={false}
                disabled={saving}
                id="profile-name"
                maxLength={120}
                name="name"
                onValueChange={(value) => {
                  setName(value);
                  setStatus(null);
                }}
                required
                type="text"
                value={name}
              />
            </div>
            <div className="settings-field">
              <label htmlFor="profile-email">Email</label>
              <input id="profile-email" name="email" readOnly type="email" value={email} />
              <p className="form-hint">Email stays tied to your sign-in and invite.</p>
            </div>
            <div className="settings-field settings-field--timezone">
              <span>Time zone</span>
              <div className="settings-timezone-controls">
                <LiquidInput
                  aria-label="Search time zones"
                  autoComplete="off"
                  clearLabel="Clear time zone search"
                  disabled={saving}
                  id="profile-timezone-search"
                  placeholder="Search time zones"
                  spellCheck={false}
                  type="text"
                  value={zoneQuery}
                  onValueChange={(value) => {
                    setZoneQuery(value);
                    setStatus(null);
                  }}
                />
                <GlassSelect
                  className="settings-timezone-select settings-select w-full"
                  disabled={saving}
                  label={<span className="sr-only">Time zone</span>}
                  options={zoneSelectOptions}
                  placeholder="Choose a time zone"
                  tempo="quick"
                  value={timezone}
                  onValueChange={(value) => {
                    if (value) {
                      setTimezone(value);
                      setZoneQuery("");
                      setStatus(null);
                    }
                  }}
                />
              </div>
            </div>
          </div>
          <div className="panel__actions">
            <button type="submit" className="button button--primary" disabled={saving}>
              {saving ? "Saving…" : "Save profile"}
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
