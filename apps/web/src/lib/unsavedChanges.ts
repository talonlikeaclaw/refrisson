import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

export interface UnsavedChangesGuard {
  pendingNavigation: boolean;
  confirmNavigation: () => void;
  cancelNavigation: () => void;
}

/**
 * Blocks link navigation and page unload while unsaved changes exist.
 * Pages show an InlineConfirm dialog when pendingNavigation is true.
 */
export function useUnsavedChanges(dirty: boolean): UnsavedChangesGuard {
  const navigate = useNavigate();
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) {
      setPendingHref(null);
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

  function confirmNavigation() {
    const href = pendingHref;
    setPendingHref(null);
    if (!href) return;
    try {
      const url = new URL(href);
      navigate(`${url.pathname}${url.search}${url.hash}`);
    } catch {
      window.location.assign(href);
    }
  }

  function cancelNavigation() {
    setPendingHref(null);
  }

  return {
    pendingNavigation: pendingHref !== null,
    confirmNavigation,
    cancelNavigation,
  };
}
