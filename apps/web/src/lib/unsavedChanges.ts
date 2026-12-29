import { useEffect, useRef, useState } from "react";
import { useBlocker, useLocation, useNavigate } from "react-router-dom";

export interface UnsavedChangesGuard {
  pendingNavigation: boolean;
  confirmNavigation: () => void;
  cancelNavigation: () => void;
}

/**
 * Guards unsaved changes while dirty:
 * - `useBlocker` intercepts router navigations (link clicks that reach the
 *   router, programmatic navigate(), and browser Back / Forward POPs).
 * - A capture-phase click handler intercepts plain anchor clicks first.
 * - `beforeunload` covers refresh/tab close with the native browser prompt
 *   (a page cannot show InlineConfirm for those).
 * Pages show an InlineConfirm dialog when pendingNavigation is true.
 */
export function useUnsavedChanges(dirty: boolean): UnsavedChangesGuard {
  const navigate = useNavigate();
  const location = useLocation();
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  // Set when confirming a click-intercepted href so the blocker lets the
  // follow-up navigate() through; cleared once that navigation lands.
  const bypassRef = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      !bypassRef.current &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  const blockerRef = useRef(blocker);
  blockerRef.current = blocker;

  useEffect(() => {
    if (!dirty) {
      setPendingHref(null);
      if (blockerRef.current.state === "blocked") blockerRef.current.reset();
      return undefined;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    const handleClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.href === window.location.href) return;
      if (
        url.hash &&
        url.pathname === window.location.pathname &&
        url.search === window.location.search
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setPendingHref(url.href);
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleClick, true);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleClick, true);
    };
  }, [dirty]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: location only triggers the bypass reset after a confirmed navigation lands.
  useEffect(() => {
    bypassRef.current = false;
  }, [location]);

  function confirmNavigation() {
    if (blockerRef.current.state === "blocked") {
      setPendingHref(null);
      blockerRef.current.proceed();
      return;
    }
    const href = pendingHref;
    setPendingHref(null);
    if (!href) return;
    bypassRef.current = true;
    try {
      const url = new URL(href);
      navigate(`${url.pathname}${url.search}${url.hash}`);
    } catch {
      window.location.assign(href);
    }
  }

  function cancelNavigation() {
    setPendingHref(null);
    if (blockerRef.current.state === "blocked") blockerRef.current.reset();
  }

  return {
    pendingNavigation: pendingHref !== null || blocker.state === "blocked",
    confirmNavigation,
    cancelNavigation,
  };
}
