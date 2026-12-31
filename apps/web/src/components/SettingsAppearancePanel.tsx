import { useState } from "react";
import { resolvedActionColor } from "../lib/actionColor";
import {
  readReducedTransparency,
  readTextScale,
  readThemePreference,
  saveReducedTransparency,
  saveTextScale,
  saveThemePreference,
  type ThemePreference,
} from "../lib/preferences";
import { useSolidSurfaces } from "../lib/solidSurfaces";
import { ContrastIcon } from "./Icons";
import { LiquidSwitch, LiquidTabs } from "./LiquidControls";
import { RangeSlider } from "./liquid-glass/controls/RangeSlider";

const themeChoices: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function SettingsAppearancePanel() {
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const [reducedTransparency, setReducedTransparency] = useState(readReducedTransparency);
  const [textScale, setTextScale] = useState(readTextScale);
  const solid = useSolidSurfaces();
  const actionColor = resolvedActionColor();
  return (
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
          color={actionColor}
          label="Use solid surfaces"
          onChange={(checked) => {
            setReducedTransparency(checked);
            saveReducedTransparency(checked);
          }}
        />
      </div>
      <div className="settings-slider-row">
        {solid ? (
          <div className="settings-native-range">
            <label htmlFor="text-size-range">Text size</label>
            <input
              id="text-size-range"
              type="range"
              min={90}
              max={120}
              step={5}
              value={textScale}
              onChange={(event) => {
                const next = Number(event.target.value);
                setTextScale(next);
                saveTextScale(next);
              }}
            />
            <output htmlFor="text-size-range">{textScale}%</output>
          </div>
        ) : (
          <RangeSlider
            color={actionColor}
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
        )}
      </div>
      <p className="form-hint">
        Solid surfaces remove glass depth and shadows. Refrisson also follows reduced motion and
        reduced transparency settings from your device.
      </p>
    </section>
  );
}
