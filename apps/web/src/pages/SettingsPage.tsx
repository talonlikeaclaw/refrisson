import { versionResponseSchema } from "@refrisson/shared";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  AccountIcon,
  AlertIcon,
  ContrastIcon,
  InfoIcon,
  InstallIcon,
  LockIcon,
} from "../components/Icons";
import { LiquidButton, LiquidSwitch, LiquidTabs } from "../components/LiquidControls";
import { RangeSlider } from "../components/liquid-glass/controls/RangeSlider";
import { SettingsAuditPanel } from "../components/SettingsAuditPanel";
import { SettingsCredentialsPanel } from "../components/SettingsCredentialsPanel";
import { SettingsDeleteAccountPanel } from "../components/SettingsDeleteAccountPanel";
import { SettingsExportPanel } from "../components/SettingsExportPanel";
import { SettingsInvitesPanel } from "../components/SettingsInvitesPanel";
import { SettingsNotificationsPanel } from "../components/SettingsNotificationsPanel";
import { SettingsPasskeysPanel } from "../components/SettingsPasskeysPanel";
import { SettingsProfilePanel } from "../components/SettingsProfilePanel";
import { SettingsRecoveryPanel } from "../components/SettingsRecoveryPanel";
import { SettingsSessionsPanel } from "../components/SettingsSessionsPanel";
import { SettingsUsagePanel } from "../components/SettingsUsagePanel";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { authClient } from "../lib/authClient";
import { clearClientCaches } from "../lib/cache";
import {
  readReducedTransparency,
  readTextScale,
  readThemePreference,
  saveReducedTransparency,
  saveTextScale,
  saveThemePreference,
  type ThemePreference,
} from "../lib/preferences";
import { isIosDevice, isStandaloneDisplay } from "../lib/pwa";

const themeChoices: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function SettingsPage() {
  const { data: session, refetch } = authClient.useSession();
  const location = useLocation();
  const refreshSignal = useAppRefreshSignal();
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const [reducedTransparency, setReducedTransparency] = useState(readReducedTransparency);
  const [textScale, setTextScale] = useState(readTextScale);
  const [version, setVersion] = useState<string | null>(null);
  const [versionReloadKey, setVersionReloadKey] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const standalone = isStandaloneDisplay();
  const ios = isIosDevice(navigator.userAgent, navigator.maxTouchPoints);
  const initial = (session?.user.name?.trim() || session?.user.email || "Refrisson")
    .slice(0, 1)
    .toUpperCase();

  useEffect(() => {
    if (!location.hash) return undefined;
    const id = decodeURIComponent(location.hash.slice(1));
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [location.hash]);

  useEffect(() => {
    if (refreshSignal === 0) return;
    setVersionReloadKey((current) => current + 1);
  }, [refreshSignal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: versionReloadKey retries the version fetch.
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
  }, [versionReloadKey]);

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
          Manage your profile, sign-in methods, provider credentials, invites, and install options.
        </p>

        <SettingsProfilePanel
          onSaved={() => {
            void refetch();
          }}
        />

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
            <LiquidButton
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              size="lg"
              variant="quiet"
            >
              {signingOut ? "Signing out…" : "Sign out"}
            </LiquidButton>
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
            <LiquidTabs
              aria-label="Theme"
              className="max-w-full self-start"
              onValueChange={(value) => {
                setTheme(value);
                saveThemePreference(value);
              }}
              options={themeChoices}
              size="lg"
              value={theme}
            />
          </fieldset>
          <div className="settings-switch-row">
            <LiquidSwitch
              checked={reducedTransparency}
              className="settings-switch"
              color="#1d6a54"
              label="Use solid surfaces"
              onChange={(checked) => {
                setReducedTransparency(checked);
                saveReducedTransparency(checked);
              }}
            />
          </div>
          <div className="settings-slider-row">
            <RangeSlider
              color="#1d6a54"
              label="Text size"
              max={120}
              min={90}
              onChange={(value) => {
                setTextScale(value);
                saveTextScale(value);
              }}
              showValue
              size="md"
              step={5}
              value={textScale}
            />
          </div>
          <p className="form-hint">
            Solid surfaces remove glass depth and shadows. Refrisson also follows reduced motion and
            reduced transparency settings from your device.
          </p>
        </section>

        <SettingsNotificationsPanel />

        <section className="panel" aria-labelledby="install-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <InstallIcon />
            </span>
            <h2 id="install-title">Install guide</h2>
          </div>
          {standalone ? (
            <p>
              Refrisson is open as an installed app. Install steps below still help on another
              device.
            </p>
          ) : (
            <p>
              Install Refrisson from a browser tab over HTTPS. The install hint stays hidden inside
              the installed app.
            </p>
          )}
          <ol className="install-steps">
            {ios ? (
              <>
                <li>Open Refrisson in a browser tab over HTTPS.</li>
                <li>Tap Share, then Add to Home Screen.</li>
                <li>Keep Open as Web App on, then tap Add.</li>
              </>
            ) : (
              <>
                <li>Open Refrisson in a browser tab over HTTPS.</li>
                <li>
                  On Android, open the browser menu and choose Install app or Add to Home screen.
                </li>
                <li>On desktop, choose Install from the address bar or browser menu.</li>
              </>
            )}
          </ol>
          <p className="form-hint">
            Installed apps open full screen, keep the offline app shell, and remember the standalone
            controls.
          </p>
        </section>

        <section className="panel" aria-labelledby="privacy-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <LockIcon />
            </span>
            <h2 id="privacy-title">Privacy</h2>
          </div>
          <p>
            Refrisson keeps account data on this instance and sends model or search requests only to
            the providers you configure.
          </p>
          <div className="panel__actions">
            <Link className="button button--quiet button--compact" to="/settings/privacy">
              Read privacy details
            </Link>
          </div>
        </section>

        <SettingsCredentialsPanel />

        <SettingsUsagePanel />

        <SettingsInvitesPanel />

        <SettingsAuditPanel />

        <SettingsExportPanel />

        <SettingsDeleteAccountPanel />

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
