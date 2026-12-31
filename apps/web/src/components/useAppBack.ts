import type { RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { notesLibraryPath, notesPaneFromSearch } from "../lib/notesNavigation";

const MAX_SCROLL_ENTRIES = 24;

function fallbackPath(pathname: string, search: string): string | null {
  if (pathname === "/notes" && notesPaneFromSearch(new URLSearchParams(search)) !== null) {
    return notesLibraryPath(search);
  }
  if (pathname === "/settings/privacy") return "/settings";
  if (pathname === "/proposals") {
    return new URLSearchParams(search).get("kind") === "note" ? "/notes" : "/memory";
  }
  if (pathname === "/review") return "/";
  if (pathname === "/memory" || pathname === "/notes" || pathname === "/settings") return "/";
  return null;
}

/**
 * In-app Back for installed apps: pop only across entries this document
 * created. Direct entries fall back to a deterministic destination.
 */
export function useAppBack(): { canGoBack: boolean; goBack: () => void } {
  const location = useLocation();
  const navigate = useNavigate();
  const navType = useNavigationType();
  const entriesRef = useRef<string[]>([location.key]);
  const cursorRef = useRef(0);
  const [canGoBack, setCanGoBack] = useState(false);
  const fallback = fallbackPath(location.pathname, location.search);

  useEffect(() => {
    const entries = entriesRef.current;
    if (navType === "POP") {
      const index = entries.indexOf(location.key);
      if (index >= 0) {
        cursorRef.current = index;
      } else {
        entriesRef.current = [location.key];
        cursorRef.current = 0;
      }
    } else if (navType === "REPLACE") {
      entries[cursorRef.current] = location.key;
      entries.length = cursorRef.current + 1;
    } else {
      entriesRef.current = [...entries.slice(0, cursorRef.current + 1), location.key];
      cursorRef.current = entriesRef.current.length - 1;
    }
    setCanGoBack(cursorRef.current > 0 || fallback !== null);
  }, [location.key, navType, fallback]);

  const goBack = useCallback(() => {
    if (cursorRef.current > 0) {
      navigate(-1);
      return;
    }
    const current = fallbackPath(window.location.pathname, window.location.search);
    if (current) navigate(current, { replace: true });
  }, [navigate]);

  return { canGoBack, goBack };
}

/** Bounded in-document scroll restoration for POP navigations in library pages. */
export function useLocationScrollRestoration(scrollRef: RefObject<HTMLElement | null>): void {
  const location = useLocation();
  const navType = useNavigationType();
  const positionsRef = useRef(new Map<string, number>());
  const keyRef = useRef(location.key);
  keyRef.current = location.key;

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    const remember = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const scroller = target.closest(".page-scroll") ?? (target === element ? element : null);
      if (!scroller) return;
      const positions = positionsRef.current;
      const key = keyRef.current;
      positions.delete(key);
      positions.set(key, scroller.scrollTop);
      while (positions.size > MAX_SCROLL_ENTRIES) {
        const oldest = positions.keys().next().value;
        if (oldest === undefined) break;
        positions.delete(oldest);
      }
    };
    element.addEventListener("scroll", remember, true);
    return () => element.removeEventListener("scroll", remember, true);
  }, [scrollRef]);

  useEffect(() => {
    if (navType !== "POP" || location.hash || location.pathname === "/") return undefined;
    const saved = positionsRef.current.get(location.key);
    const element = scrollRef.current;
    if (saved === undefined || !element) return undefined;
    let frame = 0;
    let timer = 0;
    const restore = () => {
      const scroller = element.querySelector<HTMLElement>(".page-scroll") ?? element;
      scroller.scrollTop = saved;
    };
    frame = window.requestAnimationFrame(() => {
      restore();
      timer = window.setTimeout(restore, 80);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [location, navType, scrollRef]);
}
