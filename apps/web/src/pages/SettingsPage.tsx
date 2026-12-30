import { versionResponseSchema } from "@refrisson/shared";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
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
import { SettingsDeleteAccountPanel } from "../components/SettingsDeleteAccountPanel";
import { SettingsExportPanel } from "../components/SettingsExportPanel";
import { SettingsInvitesPanel } from "../components/SettingsInvitesPanel";
import { SettingsPasskeysPanel } from "../components/SettingsPasskeysPanel";
import { SettingsProfilePanel } from "../components/SettingsProfilePanel";
import { SettingsProvidersPanels } from "../components/SettingsProvidersPanels";
import { SettingsRecoveryPanel } from "../components/SettingsRecoveryPanel";
import { SettingsSessionsPanel } from "../components/SettingsSessionsPanel";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { authClient } from "../lib/authClient";
import { clearClientCaches } from "../lib/cache";
import { promptInstall, useInstallPromptState } from "../lib/installPrompt";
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
import { userErrorMessage } from "../lib/userError";

const themeChoices: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

type SettingsSection = "general" | "access" | "providers" | "data";

const settingsSections: readonly {
  value: SettingsSection;
  label: string;
  description: string;
}[] = [
  {
    value: "general",
    label: "General",
    description: "Profile, appearance, install guide, privacy, and version.",
  },
  {
    value: "access",
    label: "Access",
    description: "Passkeys, recovery codes, invites, sessions, and sign-out.",
  },
  {
    value: "providers",
    label: "Providers",
    description:
      "Provider credentials, default model and catalog favorites, model checks, and monthly usage.",
  },
  {
    value: "data",
    label: "Data",
    description: "Export and import, audit log, and permanent account deletion.",
  },
];

const sectionByPanelId: Record<string, SettingsSection> = {
  profile: "general",
  appearance: "general",
  "install-guide": "general",
  privacy: "general",
  about: "general",
  "default-model": "providers",
  "model-catalog": "providers",
  "provider-credentials": "providers",
  "model-checks": "providers",
  usage: "providers",
  account: "access",
  passkeys: "access",
  recovery: "access",
  sessions: "access",
  invites: "access",
  "audit-log": "data",
  "data-export": "data",
  "delete-account": "data",
  general: "general",
  access: "access",
  providers: "providers",
  data: "data",
};

function settingsSectionForHash(hash: string): SettingsSection | null {
  if (!hash) return null;
  try {
    const id = decodeURIComponent(hash.replace(/^#/, ""));
    return sectionByPanelId[id] ?? null;
  } catch {
    return null;
  }
}

export function SettingsPage() {
  const { data: session, refetch } = authClient.useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLDivElement>(null);
  const refreshSignal = useAppRefreshSignal();
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const [reducedTransparency, setReducedTransparency] = useState(readReducedTransparency);
  const [textScale, setTextScale] = useState(readTextScale);
  const [version, setVersion] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [section, setSection] = useState<SettingsSection>(
    () => settingsSectionForHash(location.hash) ?? "general",
  );
  const [visitedSections, setVisitedSections] = useState<SettingsSection[]>(() => [section]);
  const headingRefs = useRef<Partial<Record<SettingsSection, HTMLHeadingElement | null>>>({});
  const pendingHeadingFocus = useRef<SettingsSection | null>(null);
  const standalone = isStandaloneDisplay();
  const ios = isIosDevice(navigator.userAgent, navigator.maxTouchPoints);
  const installPrompt = useInstallPromptState();
  const initial = (session?.user.name?.trim() || session?.user.email || "Refrisson")
    .slice(0, 1)
    .toUpperCase();
  const visibleSections = settingsSections.filter((entry) => visitedSections.includes(entry.value));

  useEffect(() => {
    const nextSection = settingsSectionForHash(location.hash);
    if (!nextSection) return;
    setVisitedSections((current) =>
      current.includes(nextSection) ? current : [...current, nextSection],
    );
    setSection(nextSection);
  }, [location.hash]);

  useEffect(() => {
    const target = pendingHeadingFocus.current;
    if (!target || target !== section) return;
    pendingHeadingFocus.current = null;
    headingRefs.current[target]?.focus({ preventScroll: true });
  }, [section]);

  useEffect(() => {
    if (!location.hash) {
      scrollRef.current?.scrollTo({ top: 0 });
      return undefined;
    }
    let id = "";
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {
      return undefined;
    }
    const targetSection = sectionByPanelId[id];
    if (!targetSection) return undefined;
    if (id === "general" || id === "access" || id === "providers" || id === "data") {
      scrollRef.current?.scrollTo({ top: 0 });
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (!target) return;
      target.scrollIntoView({ block: "start" });
      const labelledBy = target.getAttribute("aria-labelledby")?.trim() ?? "";
      const labelledIds = labelledBy ? labelledBy.split(/\s+/) : [];
      const focusTarget = labelledIds.length === 1 ? document.getElementById(labelledIds[0]) : null;
      const resolved = focusTarget ?? target;
      if (!resolved.hasAttribute("tabindex")) resolved.setAttribute("tabindex", "-1");
      resolved.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [location.hash]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSignal retries the version fetch only in General.
  useEffect(() => {
    if (section !== "general") return undefined;
    const controller = new AbortController();
    fetch("/api/version", { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((json: unknown) => {
        if (controller.signal.aborted) return;
        const parsed = versionResponseSchema.safeParse(json);
        if (parsed.success) {
          setVersion(parsed.data.version);
        }
      })
      .catch(() => {
        // The About row falls back to the build label when offline.
      });
    return () => {
      controller.abort();
    };
  }, [section, refreshSignal]);

  function handleSectionChange(value: SettingsSection) {
    if (value === section) {
      headingRefs.current[value]?.focus({ preventScroll: true });
      return;
    }
    pendingHeadingFocus.current = value;
    setVisitedSections((current) => (current.includes(value) ? current : [...current, value]));
    setSection(value);
    const nextHash = value === "general" ? "" : `#${value}`;
    navigate(
      { pathname: location.pathname, search: location.search, hash: nextHash },
      { replace: true },
    );
    scrollRef.current?.scrollTo({ top: 0 });
  }

  async function handleSignOut() {
    setSigningOut(true);
    setSignOutError(null);
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setSignOutError(userErrorMessage(result.error, "Sign out failed. Try again."));
        setSigningOut(false);
        return;
      }
      await clearClientCaches();
      window.location.assign("/sign-in");
    } catch (cause) {
      setSignOutError(userErrorMessage(cause, "Sign out failed. Try again."));
      setSigningOut(false);
    }
  }

  return (
    <div className="page-scroll" ref={scrollRef}>
      <div className="page-column">
        <div className="settings-tabs-sticky">
          <LiquidTabs
            aria-label="Settings sections"
            className="settings-section-tabs tabs-equal"
            onValueChange={(value) => handleSectionChange(value as SettingsSection)}
            options={settingsSections.map((entry) => ({
              value: entry.value,
              label: entry.label,
            }))}
            size="lg"
            value={section}
          />
        </div>

        {visibleSections.map((entry) => {
          const isActive = entry.value === section;
          return (
            <section
              key={entry.value}
              className="settings-section"
              id={`settings-${entry.value}`}
              aria-labelledby={`settings-${entry.value}-title`}
              hidden={!isActive}
            >
              <div className="settings-section__head">
                <h2
                  id={`settings-${entry.value}-title`}
                  ref={(node) => {
                    headingRefs.current[entry.value] = node;
                  }}
                  tabIndex={-1}
                >
                  {entry.label}
                </h2>
                <p>{entry.description}</p>
              </div>

              {entry.value === "general" ? (
                <div className="settings-section__panels">
                  <SettingsProfilePanel
                    active={isActive}
                    refreshSignal={isActive ? refreshSignal : 0}
                    onSaved={() => {
                      void refetch();
                    }}
                  />

                  <section className="panel" id="appearance" aria-labelledby="appearance-title">
                    <div className="panel__head">
                      <span className="panel__icon" aria-hidden="true">
                        <ContrastIcon />
                      </span>
                      <h3 id="appearance-title">Appearance</h3>
                    </div>
                    <p className="form-hint">Changes apply immediately.</p>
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
                      Solid surfaces remove glass depth and shadows. Refrisson also follows reduced
                      motion and reduced transparency settings from your device.
                    </p>
                  </section>

                  <section className="panel" id="install-guide" aria-labelledby="install-title">
                    <div className="panel__head">
                      <span className="panel__icon" aria-hidden="true">
                        <InstallIcon />
                      </span>
                      <h3 id="install-title">Install guide</h3>
                    </div>
                    {standalone ? (
                      <p>
                        Refrisson is open as an installed app. Install steps below still help on
                        another device.
                      </p>
                    ) : (
                      <p>
                        Install Refrisson from a browser tab over HTTPS. The install hint stays
                        hidden inside the installed app.
                      </p>
                    )}
                    {!standalone && installPrompt.available ? (
                      <div className="panel__actions">
                        <button
                          type="button"
                          className="button button--primary"
                          onClick={() => void promptInstall()}
                        >
                          Install app
                        </button>
                      </div>
                    ) : null}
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
                            On Android, open the browser menu and choose Install app or Add to Home
                            screen.
                          </li>
                          <li>On desktop, choose Install from the address bar or browser menu.</li>
                        </>
                      )}
                    </ol>
                    <p className="form-hint">
                      Installed apps run as a standalone app, keep the offline app shell, remember
                      the standalone controls, and add shortcuts for New chat, Notes, and Memory.
                    </p>
                  </section>

                  <section className="panel" id="privacy" aria-labelledby="privacy-title">
                    <div className="panel__head">
                      <span className="panel__icon" aria-hidden="true">
                        <LockIcon />
                      </span>
                      <h3 id="privacy-title">Privacy</h3>
                    </div>
                    <p>
                      Refrisson keeps account data on this instance and sends model or search
                      requests only to the providers you configure.
                    </p>
                    <div className="panel__actions">
                      <Link className="button button--quiet button--compact" to="/settings/privacy">
                        Read privacy details
                      </Link>
                    </div>
                  </section>

                  <section className="panel" id="about" aria-labelledby="about-title">
                    <div className="panel__head">
                      <span className="panel__icon" aria-hidden="true">
                        <InfoIcon />
                      </span>
                      <h3 id="about-title">About</h3>
                    </div>
                    <p>Refrisson {version ? `v${version}` : "app"}</p>
                  </section>
                </div>
              ) : null}

              {entry.value === "access" ? (
                <div className="settings-section__panels">
                  <SettingsPasskeysPanel
                    active={isActive}
                    refreshSignal={isActive ? refreshSignal : 0}
                  />
                  <SettingsRecoveryPanel />
                  <SettingsInvitesPanel
                    active={isActive}
                    refreshSignal={isActive ? refreshSignal : 0}
                  />
                  <SettingsSessionsPanel
                    active={isActive}
                    refreshSignal={isActive ? refreshSignal : 0}
                  />

                  <section className="panel" id="account" aria-labelledby="account-title">
                    <div className="panel__head">
                      <span className="panel__icon" aria-hidden="true">
                        <AccountIcon />
                      </span>
                      <h3 id="account-title">Account</h3>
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
                </div>
              ) : null}

              {entry.value === "providers" ? (
                <div className="settings-section__panels">
                  <SettingsProvidersPanels
                    active={isActive}
                    refreshSignal={isActive ? refreshSignal : 0}
                  />
                </div>
              ) : null}

              {entry.value === "data" ? (
                <div className="settings-section__panels">
                  <SettingsExportPanel />
                  <SettingsAuditPanel
                    active={isActive}
                    refreshSignal={isActive ? refreshSignal : 0}
                  />
                  <SettingsDeleteAccountPanel />
                </div>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
