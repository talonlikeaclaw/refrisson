/** Canvas controls need a concrete color, not a CSS variable. */
export function resolvedActionColor(): string {
  try {
    const value = window
      .getComputedStyle(document.documentElement)
      .getPropertyValue("--action-primary")
      .trim();
    return value || "#1d6a54";
  } catch {
    return "#1d6a54";
  }
}
