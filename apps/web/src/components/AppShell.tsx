import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";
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
import { BackIcon, RefreshIcon, SidebarIcon } from "./Icons";
import { SunlitCarafe } from "./SunlitCarafe";
import { useAppBack, useLocationScrollRestoration } from "./useAppBack";

export interface ChatMeta {
  title: string;
  ready?: boolean;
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
  const { canGoBack, goBack } = useAppBack();
  const [chatMeta, setChatMeta] = useState<ChatMeta>({
    title: "New chat",
    ready: false,
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const mainRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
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
        className={`app-frame${sidebarCollapsed ? " app-frame--rail-collapsed" : ""}`}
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
          <header className="topbar">
            <div className="topbar__start">
              <Link className="brand" to="/" aria-label="Refrisson home">
                <span className="brand-mark" aria-hidden="true">
                  R
                </span>
                <span className="brand-name">Refrisson</span>
              </Link>
              <span className="topbar__divider" aria-hidden="true" />
              <h1 className="page-title">{documentTitle}</h1>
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
          </header>

          {!online ? (
            <div className="offline-banner" role="status">
              <span>Offline. Drafts work; saved data needs a connection.</span>
            </div>
          ) : null}

          {waitingForUpdate ? (
            <div className="offline-banner update-banner" role="status">
              <span>Update ready. Close all Refrisson windows, then reopen to update.</span>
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
