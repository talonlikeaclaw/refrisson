import { versionResponseSchema } from "@refrisson/shared";
import { useEffect, useState } from "react";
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
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const [reducedTransparency, setReducedTransparency] = useState(readReducedTransparency);
  const [version, setVersion] = useState<string | null>(null);
  const standalone = isStandaloneDisplay();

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

  return (
    <div className="page-scroll">
      <div className="page-column">
        <section className="panel" aria-labelledby="appearance-title">
          <h2 id="appearance-title">Appearance</h2>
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
            Solid surfaces remove glass depth and shadows. The app also follows the system reduced
            motion and reduced transparency settings.
          </p>
        </section>

        <section className="panel" aria-labelledby="install-title">
          <h2 id="install-title">Install</h2>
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

        <section className="panel" aria-labelledby="provider-title">
          <h2 id="provider-title">Provider and credentials</h2>
          <p>
            Provider credentials connect in the next milestone. Each account stores its own
            encrypted credential. This preview uses synthetic demo replies and calls no model.
          </p>
        </section>

        <section className="panel" aria-labelledby="about-title">
          <h2 id="about-title">About</h2>
          <p>Refrisson {version ? `v${version}` : "M0 preview"}</p>
        </section>
      </div>
    </div>
  );
}
