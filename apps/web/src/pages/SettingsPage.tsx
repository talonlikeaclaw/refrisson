import { versionResponseSchema } from "@refrisson/shared";
import { useEffect, useState } from "react";
import { AccountIcon, AlertIcon, ContrastIcon, InfoIcon, InstallIcon } from "../components/Icons";
import { SettingsAuditPanel } from "../components/SettingsAuditPanel";
import { SettingsCredentialsPanel } from "../components/SettingsCredentialsPanel";
import { SettingsExportPanel } from "../components/SettingsExportPanel";
import { SettingsInvitesPanel } from "../components/SettingsInvitesPanel";
import { SettingsPasskeysPanel } from "../components/SettingsPasskeysPanel";
import { SettingsRecoveryPanel } from "../components/SettingsRecoveryPanel";
import { SettingsSessionsPanel } from "../components/SettingsSessionsPanel";
import { authClient } from "../lib/authClient";
import { clearClientCaches } from "../lib/cache";
import {
  readReducedTransparency,
  readThemePreference,
  saveReducedTransparency,
  saveThemePreference,
  type ThemePreference,
} from "../lib/preferences";
import { isStandaloneDisplay } from "../lib/pwa";

const themeChoices: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function SettingsPage() {
  const { data: session } = authClient.useSession();
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const [reducedTransparency, setReducedTransparency] = useState(readReducedTransparency);
  const [version, setVersion] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const standalone = isStandaloneDisplay();
  const initial = (session?.user.name?.trim() || session?.user.email || "Refrisson")
    .slice(0, 1)
    .toUpperCase();

  useEffect(() => {
    let ignore = false;
    fetch("/api/version")
      .then((response) => (response.ok ? response.json() : null))
      .then((json: unknown) => {
        const parsed = versionResponseSchema.safeParse(json);
        if (!ignore && parsed.success) {
          setVersion(parsed.data.version);
        }
      })
      .catch(() => {
        // The About row falls back to the build label when offline.
      });
    return () => {
      ignore = true;
    };
  }, []);

  async function handleSignOut() {
    setSigningOut(true);
    setSignOutError(null);
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setSignOutError(result.error.message ?? "Sign out failed. Try again.");
        setSigningOut(false);
        return;
      }
      await clearClientCaches();
      window.location.assign("/sign-in");
    } catch {
      setSignOutError("Sign out failed. Try again.");
      setSigningOut(false);
    }
  }

  return (
    <div className="page-scroll">
      <div className="page-column">
        <p className="page-intro">
          Manage your account, sign-in methods, provider credentials, invites, and install options.
        </p>

        <section className="panel" aria-labelledby="account-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <AccountIcon />
            </span>
            <h2 id="account-title">Account</h2>
          </div>
          {session ? (
            <div className="account-identity">
              <span className="profile-avatar" aria-hidden="true">
                {initial}
              </span>
              <span className="account-identity__text">
                <strong>{session.user.name}</strong>
                <span>{session.user.email}</span>
              </span>
            </div>
          ) : null}
          <p>Sign out ends this session in this browser and clears local app data.</p>
          <div className="panel__actions">
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
            >
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
          {signOutError ? (
            <p className="form-error" role="alert">
              <AlertIcon />
              <span>{signOutError}</span>
            </p>
          ) : null}
        </section>

        <SettingsPasskeysPanel />

        <SettingsRecoveryPanel />

        <SettingsSessionsPanel />

        <section className="panel" aria-labelledby="appearance-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <ContrastIcon />
            </span>
            <h2 id="appearance-title">Appearance</h2>
          </div>
          <fieldset className="settings-group">
            <legend className="sr-only">Theme</legend>
            <div className="choice-row">
              {themeChoices.map((choice) => (
                <label className="choice" key={choice.value}>
                  <input
                    type="radio"
                    name="theme"
                    value={choice.value}
                    checked={theme === choice.value}
                    onChange={() => {
                      setTheme(choice.value);
                      saveThemePreference(choice.value);
                    }}
                  />
                  <span>{choice.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="choice">
            <input
              type="checkbox"
              checked={reducedTransparency}
              onChange={(event) => {
                const checked = event.target.checked;
                setReducedTransparency(checked);
                saveReducedTransparency(checked);
              }}
            />
            <span>Use solid surfaces</span>
          </label>
          <p className="form-hint">
            Solid surfaces remove glass depth and shadows. Refrisson also follows reduced motion and
            reduced transparency settings from your device.
          </p>
        </section>

        <section className="panel" aria-labelledby="install-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <InstallIcon />
            </span>
            <h2 id="install-title">Install</h2>
          </div>
          {standalone ? (
            <p>Refrisson is open as an installed app.</p>
          ) : (
            <p>
              Install from a browser tab. The install hint stays hidden inside the installed app.
            </p>
          )}
          <ol className="install-steps">
            <li>Open Refrisson in a browser tab over HTTPS.</li>
            <li>
              On iPhone or iPad, tap Share, then Add to Home Screen, keep Open as Web App on, and
              tap Add.
            </li>
            <li>On Android or desktop, use the browser install option.</li>
          </ol>
        </section>

        <SettingsCredentialsPanel />

        <SettingsInvitesPanel />

        <SettingsAuditPanel />

        <SettingsExportPanel />

        <section className="panel" aria-labelledby="about-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <InfoIcon />
            </span>
            <h2 id="about-title">About</h2>
          </div>
          <p>Refrisson {version ? `v${version}` : "app"}</p>
        </section>
      </div>
    </div>
  );
}
