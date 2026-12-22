import { useSyncExternalStore } from "react";
import { readReducedTransparency, TRANSPARENCY_EVENT } from "./preferences";

const REDUCED_TRANSPARENCY_QUERY = "(prefers-reduced-transparency: reduce)";

function getSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  const matches =
    typeof window.matchMedia === "function"
      ? window.matchMedia(REDUCED_TRANSPARENCY_QUERY).matches
      : false;
  return readReducedTransparency() || matches;
}

function subscribe(change: () => void): () => void {
  const media =
    typeof window.matchMedia === "function" ? window.matchMedia(REDUCED_TRANSPARENCY_QUERY) : null;
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === "refrisson.transparency") change();
  };
  window.addEventListener(TRANSPARENCY_EVENT, change);
  window.addEventListener("storage", onStorage);
  media?.addEventListener("change", change);
  return () => {
    window.removeEventListener(TRANSPARENCY_EVENT, change);
    window.removeEventListener("storage", onStorage);
    media?.removeEventListener("change", change);
  };
}

/** True when the user or device asks for opaque, non-glass surfaces. */
export function useSolidSurfaces(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
