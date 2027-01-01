import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate, useOutletContext } from "react-router-dom";
import { requestAppRefresh } from "../lib/appRefresh";
import { notesLibraryPath, notesPaneFromSearch } from "../lib/notesNavigation";
import { useOnlineStatus } from "../lib/online";
import { readSidebarCollapsed, saveSidebarCollapsed } from "../lib/preferences";
import { isStandaloneDisplay } from "../lib/pwa";
import { checkForAppUpdate, useWaitingForUpdate } from "../lib/serviceWorker";
import { useAppViewport } from "../lib/useAppViewport";
import { AppNav, activeNavSection, navItems, pageTitleFor } from "./AppNav";
import { BackIcon, CloseIcon, RefreshIcon, SidebarIcon } from "./Icons";
import { SunlitCarafe } from "./SunlitCarafe";
import { useAppBack, useLocationScrollRestoration } from "./useAppBack";

export interface ChatMeta {
  title: string;
  ready?: boolean;
  zen?: boolean;
  onZenChange?: (on: boolean) => void;
}

export interface ShellContext {
  setChatMeta: (meta: ChatMeta) => void;
  accountId: string;
}

interface AppShellParentContext {
  accountId: string;
}

export function AppShell() {
  const { accountId } = useOutletContext<AppShellParentContext>();
  const location = useLocation();
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const standalone = isStandaloneDisplay();
  const waitingForUpdate = useWaitingForUpdate();
  const [updateNoticeDismissed, setUpdateNoticeDismissed] = useState(false);
  const { canGoBack, goBack } = useAppBack();
  useEffect(() => {
    if (!waitingForUpdate) setUpdateNoticeDismissed(false);
  }, [waitingForUpdate]);
  const [chatMeta, setChatMeta] = useState<ChatMeta>({
    title: "New chat",
    ready: false,
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const mainRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [coarsePointer, setCoarsePointer] = useState(
    () =>
      typeof window !== "undefined" &&
      (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0),
  );
  const [narrowViewport, setNarrowViewport] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 899px)").matches,
  );
  const zenGestureRef = useRef<{ id: number; x: number; y: number; cancelled: boolean } | null>(
    null,
  );
  useEffect(() => {
    const media = window.matchMedia("(pointer: coarse)");
    const narrowMedia = window.matchMedia("(max-width: 899px)");
    const sync = () => setCoarsePointer(media.matches || navigator.maxTouchPoints > 0);
    const syncNarrow = () => setNarrowViewport(narrowMedia.matches);
    media.addEventListener("change", sync);
    narrowMedia.addEventListener("change", syncNarrow);
    return () => {
      media.removeEventListener("change", sync);
      narrowMedia.removeEventListener("change", syncNarrow);
    };
  }, []);
  const zenActive =
    standalone &&
    coarsePointer &&
    narrowViewport &&
    location.pathname === "/" &&
    chatMeta.zen === true;
  const zenEligible =
    standalone &&
    coarsePointer &&
    narrowViewport &&
    location.pathname === "/" &&
    chatMeta.onZenChange !== undefined &&
    chatMeta.zen !== true;
  function handleZenGestureStart(event: ReactPointerEvent<HTMLElement>) {
    if (!zenEligible) return;
    if (event.pointerType !== "touch") return;
    if (event.clientX < 24 || event.clientX > window.innerWidth - 24) return;
    if (zenGestureRef.current) {
      zenGestureRef.current.cancelled = true;
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("a,button,input,textarea,select,[role='button'],.update-popover")) return;
    zenGestureRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      cancelled: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort; the gesture still works inside the header.
    }
  }
  function handleZenGestureMove(event: ReactPointerEvent<HTMLElement>) {
    const gesture = zenGestureRef.current;
    if (!gesture || gesture.cancelled || gesture.id !== event.pointerId) return;
    const dy = event.clientY - gesture.y;
    const dx = event.clientX - gesture.x;
    if (dy >= 48 && dy >= Math.abs(dx) * 2) {
      zenGestureRef.current = null;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Capture may already be released by the browser.
      }
      chatMeta.onZenChange?.(true);
    }
  }
  function handleZenGestureEnd(event: ReactPointerEvent<HTMLElement>) {
    if (zenGestureRef.current?.id === event.pointerId) {
      zenGestureRef.current = null;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Capture may already be released by the browser.
      }
    }
  }
  function exitZen() {
    chatMeta.onZenChange?.(false);
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>("[data-zen-focus]")?.focus();
    });
  }
  const lastPathnameRef = useRef(location.pathname);
  const documentTitle = pageTitleFor(location.pathname, location.search, chatMeta.title);
  const activeSection = activeNavSection(location.pathname, location.search);
  const activeDockIndex =
    activeSection === null ? null : navItems.findIndex(({ to }) => to === activeSection);
  const notesEditorOpen =
    location.pathname === "/notes" &&
    notesPaneFromSearch(new URLSearchParams(location.search)) !== null;
  const currentUrl = `${location.pathname}${location.search}${location.hash}`;

  useAppViewport(frameRef, standalone);
  useLocationScrollRestoration(mainRef);

  useEffect(() => {
    document.title = `${documentTitle}: Refrisson`;
  }, [documentTitle]);

  useEffect(() => {
    if (lastPathnameRef.current === location.pathname) return;
    lastPathnameRef.current = location.pathname;
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  function toggleSidebar() {
    setSidebarCollapsed((current) => {
      const next = !current;
      saveSidebarCollapsed(next);
      return next;
    });
  }

  function handleNotesLinkClick(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(notesLibraryPath(location.search), { replace: true });
  }

  function handleRefresh() {
    requestAppRefresh();
    checkForAppUpdate();
  }

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <div
        ref={frameRef}
        className={`app-frame${sidebarCollapsed ? " app-frame--rail-collapsed" : ""}${zenActive ? " app-frame--zen" : ""}`}
      >
        <aside className="side-rail">
          <div className="side-rail__head">
            <Link className="side-brand" to="/" aria-label="Refrisson home">
              <span className="brand-mark" aria-hidden="true">
                R
              </span>
              <span className="side-brand__name">Refrisson</span>
            </Link>
            <button
              type="button"
              className="side-toggle"
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!sidebarCollapsed}
              aria-controls="side-navigation"
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              <SidebarIcon />
            </button>
          </div>
          <nav className="side-nav" id="side-navigation" aria-label="Side navigation">
            <AppNav
              variant="rail"
              activeSection={activeSection}
              pathname={location.pathname}
              notesEditorOpen={notesEditorOpen}
              currentUrl={currentUrl}
              sidebarCollapsed={sidebarCollapsed}
              onNotesLinkClick={handleNotesLinkClick}
            />
          </nav>
          <div className="side-rail__art" aria-hidden="true">
            <SunlitCarafe />
          </div>
        </aside>

        <div className={`app-column${standalone ? " app-column--standalone" : ""}`}>
          <header
            className={`topbar${zenEligible ? " topbar--zen-trigger" : ""}`}
            onPointerDown={handleZenGestureStart}
            onPointerMove={handleZenGestureMove}
            onPointerUp={handleZenGestureEnd}
            onPointerCancel={handleZenGestureEnd}
          >
            <div className="topbar__start">
              <Link className="brand" to="/" aria-label="Refrisson home">
                <span className="brand-mark" aria-hidden="true">
                  R
                </span>
                <span className="brand-name">Refrisson</span>
              </Link>
              <span className="topbar__divider" aria-hidden="true" />
              <h1 className="page-title" tabIndex={-1}>
                {documentTitle}
              </h1>
              {zenActive ? (
                <button
                  type="button"
                  className="icon-button topbar__zen-exit"
                  aria-label="Exit Zen mode"
                  title="Exit Zen mode"
                  onClick={exitZen}
                >
                  <CloseIcon />
                </button>
              ) : null}
            </div>
            {standalone ? (
              <div className="topbar__meta">
                <fieldset className="standalone-controls" aria-label="App controls">
                  {canGoBack ? (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Back"
                      title="Back"
                      onClick={goBack}
                    >
                      <BackIcon />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Refresh"
                    title="Refresh"
                    onClick={handleRefresh}
                  >
                    <RefreshIcon />
                  </button>
                </fieldset>
              </div>
            ) : null}
            {waitingForUpdate && !updateNoticeDismissed ? (
              <aside className="update-popover" aria-label="Update ready">
                <div className="update-popover__copy" role="status">
                  <strong>Update ready</strong>
                  <span>Close all Refrisson windows, then reopen to update.</span>
                </div>
                <button
                  type="button"
                  className="icon-button update-popover__close"
                  aria-label="Dismiss update notice"
                  title="Dismiss update notice"
                  onClick={() => setUpdateNoticeDismissed(true)}
                >
                  <CloseIcon />
                </button>
              </aside>
            ) : null}
          </header>

          {!online ? (
            <div className="offline-banner" role="status">
              <span>Offline. Drafts work; saved data needs a connection.</span>
            </div>
          ) : null}

          <div className="app-body">
            <main className="main" id="main" ref={mainRef} tabIndex={-1}>
              <Outlet context={{ setChatMeta, accountId } satisfies ShellContext} />
            </main>
          </div>

          <nav
            className="bottom-dock"
            aria-label="Primary navigation"
            style={{ "--dock-count": navItems.length } as CSSProperties}
          >
            {activeDockIndex !== null && activeDockIndex >= 0 ? (
              <span
                className="dock-slider"
                aria-hidden="true"
                style={{ "--dock-index": activeDockIndex } as CSSProperties}
              />
            ) : null}
            <AppNav
              variant="dock"
              activeSection={activeSection}
              pathname={location.pathname}
              notesEditorOpen={notesEditorOpen}
              currentUrl={currentUrl}
              onNotesLinkClick={handleNotesLinkClick}
            />
          </nav>
        </div>
      </div>
    </>
  );
}
