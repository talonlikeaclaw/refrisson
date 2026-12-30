export type ThemePreference = "system" | "light" | "dark";

const THEME_KEY = "refrisson.theme";
const TRANSPARENCY_KEY = "refrisson.transparency";
const SIDEBAR_KEY = "refrisson.sidebar";
const COMPOSER_KEY = "refrisson.composer";
const MEMORY_REVIEW_OPEN_KEY = "refrisson.memoryReviewOpen";
const NOTE_REVIEW_OPEN_KEY = "refrisson.noteReviewOpen";
const TEXT_SCALE_KEY = "refrisson.textScale";
const FAVORITE_MODELS_KEY = "refrisson.favoriteModels";
const DRAFT_KEY_PREFIX = "refrisson.draft.";
const CHAT_SEARCH_KEY_PREFIX = "refrisson.chatSearch.";
const LAST_CONVERSATION_KEY = "refrisson.lastConversation";
const LAST_CONVERSATION_TTL_MS = 15 * 60 * 1000;
export const TRANSPARENCY_EVENT = "refrisson:transparency";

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

function removeStorage(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in private mode. The in-memory UI state still works.
  }
}

function draftStorageKey(conversationId: string | null): string {
  return `${DRAFT_KEY_PREFIX}${conversationId ?? "new"}`;
}

export function readChatDraft(conversationId: string | null): string {
  return readStorage(draftStorageKey(conversationId)) ?? "";
}

export function saveChatDraft(conversationId: string | null, value: string): void {
  if (value.length === 0) {
    removeStorage(draftStorageKey(conversationId));
    return;
  }
  writeStorage(draftStorageKey(conversationId), value);
}

export function clearChatDraft(conversationId: string | null): void {
  removeStorage(draftStorageKey(conversationId));
}

export function readChatSearchEnabled(conversationId: string): boolean | null {
  const value = readStorage(`${CHAT_SEARCH_KEY_PREFIX}${conversationId}`);
  return value === "1" ? true : value === "0" ? false : null;
}

export function saveChatSearchEnabled(conversationId: string, enabled: boolean): void {
  writeStorage(`${CHAT_SEARCH_KEY_PREFIX}${conversationId}`, enabled ? "1" : "0");
}

export function readLastConversationId(now = Date.now()): string | null {
  const raw = readStorage(LAST_CONVERSATION_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("Invalid last conversation");
    }
    const { id, savedAt } = parsed as { id?: unknown; savedAt?: unknown };
    if (typeof id !== "string" || id.length === 0 || typeof savedAt !== "number") {
      throw new Error("Invalid last conversation");
    }
    const age = now - savedAt;
    if (!Number.isFinite(age) || age < 0 || age > LAST_CONVERSATION_TTL_MS) {
      removeStorage(LAST_CONVERSATION_KEY);
      return null;
    }
    return id;
  } catch {
    removeStorage(LAST_CONVERSATION_KEY);
    return null;
  }
}

export function saveLastConversation(id: string, now = Date.now()): void {
  writeStorage(LAST_CONVERSATION_KEY, JSON.stringify({ id, savedAt: now }));
}

export function clearLastConversation(): void {
  removeStorage(LAST_CONVERSATION_KEY);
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

function resolveTheme(theme: ThemePreference): "light" | "dark" {
  if (theme !== "system") return theme;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyPreferences(theme: ThemePreference, reducedTransparency: boolean): void {
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(theme);
  root.style.fontSize = `${readTextScale()}%`;
  if (reducedTransparency) {
    root.dataset.transparency = "solid";
  } else {
    delete root.dataset.transparency;
  }
}

export function readTextScale(): number {
  const stored = readStorage(TEXT_SCALE_KEY);
  if (!stored) return 100;
  const raw = Number(stored);
  if (!Number.isFinite(raw)) return 100;
  return Math.min(120, Math.max(90, Math.round(raw / 5) * 5));
}

export function saveTextScale(value: number): void {
  const next = Math.min(120, Math.max(90, Math.round(value / 5) * 5));
  writeStorage(TEXT_SCALE_KEY, String(next));
  document.documentElement.style.fontSize = `${next}%`;
}

export function watchSystemTheme(): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const update = () => {
    if (readThemePreference() === "system") {
      applyPreferences("system", readReducedTransparency());
    }
  };
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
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
  window.dispatchEvent(new Event(TRANSPARENCY_EVENT));
}

export function readSidebarCollapsed(): boolean {
  return readStorage(SIDEBAR_KEY) === "collapsed";
}

export function saveSidebarCollapsed(collapsed: boolean): void {
  writeStorage(SIDEBAR_KEY, collapsed ? "collapsed" : "expanded");
}

export function readComposerCollapsed(): boolean {
  return readStorage(COMPOSER_KEY) !== "expanded";
}

export function saveComposerCollapsed(collapsed: boolean): void {
  writeStorage(COMPOSER_KEY, collapsed ? "collapsed" : "expanded");
}

export function readMemoryReviewOpen(): boolean {
  return readStorage(MEMORY_REVIEW_OPEN_KEY) === "open";
}

export function saveMemoryReviewOpen(open: boolean): void {
  writeStorage(MEMORY_REVIEW_OPEN_KEY, open ? "open" : "closed");
}

export function readNoteReviewOpen(): boolean {
  return readStorage(NOTE_REVIEW_OPEN_KEY) === "open";
}

export function saveNoteReviewOpen(open: boolean): void {
  writeStorage(NOTE_REVIEW_OPEN_KEY, open ? "open" : "closed");
}

export function readFavoriteModels(): string[] {
  const stored = readStorage(FAVORITE_MODELS_KEY);
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    const keys = parsed.filter(
      (value): value is string => typeof value === "string" && value.includes("/"),
    );
    return [...new Set(keys)];
  } catch {
    return [];
  }
}

export function saveFavoriteModels(keys: readonly string[]): void {
  const unique = [...new Set(keys.filter((value) => value.includes("/")))];
  writeStorage(FAVORITE_MODELS_KEY, JSON.stringify(unique));
}
