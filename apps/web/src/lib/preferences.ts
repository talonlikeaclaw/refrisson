export type ThemePreference = "system" | "light" | "dark";

const THEME_KEY = "refrisson.theme";
const TRANSPARENCY_KEY = "refrisson.transparency";
const SIDEBAR_KEY = "refrisson.sidebar";

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable in private mode. The in-memory UI state still works.
  }
}

export function isThemePreference(value: string | null): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

export function readThemePreference(): ThemePreference {
  const value = readStorage(THEME_KEY);
  return isThemePreference(value) ? value : "system";
}

export function readReducedTransparency(): boolean {
  return readStorage(TRANSPARENCY_KEY) === "solid";
}

export function applyPreferences(theme: ThemePreference, reducedTransparency: boolean): void {
  const root = document.documentElement;
  if (theme === "system") {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = theme;
  }
  if (reducedTransparency) {
    root.dataset.transparency = "solid";
  } else {
    delete root.dataset.transparency;
  }
}

export function applyStoredPreferences(): void {
  applyPreferences(readThemePreference(), readReducedTransparency());
}

export function saveThemePreference(theme: ThemePreference): void {
  writeStorage(THEME_KEY, theme);
  applyPreferences(theme, readReducedTransparency());
}

export function saveReducedTransparency(reduced: boolean): void {
  writeStorage(TRANSPARENCY_KEY, reduced ? "solid" : "translucent");
  applyPreferences(readThemePreference(), reduced);
}

export function readSidebarCollapsed(): boolean {
  return readStorage(SIDEBAR_KEY) === "collapsed";
}

export function saveSidebarCollapsed(collapsed: boolean): void {
  writeStorage(SIDEBAR_KEY, collapsed ? "collapsed" : "expanded");
}
