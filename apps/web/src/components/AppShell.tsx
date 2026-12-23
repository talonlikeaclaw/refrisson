import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { requestAppRefresh } from "../lib/appRefresh";
import { useOnlineStatus } from "../lib/online";
import { readSidebarCollapsed, saveSidebarCollapsed } from "../lib/preferences";
import { isStandaloneDisplay } from "../lib/pwa";
import { prefetchRoute } from "../lib/routePages";
import {
  BackIcon,
  ChatIcon,
  IncognitoIcon,
  LockIcon,
  MemoryIcon,
  NotesIcon,
  RefreshIcon,
  SettingsIcon,
  ShareIcon,
  SidebarIcon,
} from "./Icons";
import { LiquidButtonGroup, LiquidButtonGroupItem } from "./LiquidControls";
import { SunlitCarafe } from "./SunlitCarafe";

export interface ChatMeta {
  title: string;
  incognito: boolean;
}

export interface ShellContext {
  setChatMeta: (meta: ChatMeta) => void;
}

const navItems = [
  { to: "/", label: "Chat", Icon: ChatIcon, end: true },
  { to: "/memory", label: "Memory", Icon: MemoryIcon, end: false },
  { to: "/notes", label: "Notes", Icon: NotesIcon, end: false },
  { to: "/settings", label: "Settings", Icon: SettingsIcon, end: false },
] as const;

function pageTitle(pathname: string, chatMeta: ChatMeta): string {
  switch (pathname) {
    case "/memory":
      return "Memory";
    case "/notes":
      return "Notes";
    case "/settings":
      return "Settings";
    case "/settings/privacy":
      return "Privacy";
    default:
      return chatMeta.title.trim() || "New chat";
  }
}

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const standalone = isStandaloneDisplay();
  const [chatMeta, setChatMeta] = useState<ChatMeta>({
    title: "New chat",
    incognito: false,
  });
  const [shareStatus, setShareStatus] = useState("");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const mainRef = useRef<HTMLElement>(null);
  const firstRouteRef = useRef(true);
  const dockSliderRef = useRef<HTMLSpanElement>(null);
  const lastDockIndexRef = useRef<number | null>(null);
  const documentTitle = pageTitle(location.pathname, chatMeta);
  const activeDockIndex = Math.max(
    0,
    navItems.findIndex(({ to, end }) =>
      end
        ? location.pathname === to
        : location.pathname === to || location.pathname.startsWith(`${to}/`),
    ),
  );

  useEffect(() => {
    const previous = lastDockIndexRef.current;
    lastDockIndexRef.current = activeDockIndex;
    const slider = dockSliderRef.current;
    if (!slider || previous === null || previous === activeDockIndex) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    slider.animate(
      [
        { scale: "1 1" },
        { scale: "1.06 1.16", offset: 0.38 },
        { scale: "0.98 0.95", offset: 0.72 },
        { scale: "1 1" },
      ],
      { duration: 560, easing: "cubic-bezier(0.22, 1.3, 0.4, 1)" },
    );
  }, [activeDockIndex]);

  useEffect(() => {
    document.title = `${documentTitle} — Refrisson`;
  }, [documentTitle]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: location.pathname triggers focus after navigation.
  useEffect(() => {
    if (firstRouteRef.current) {
      firstRouteRef.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  function toggleSidebar() {
    setSidebarCollapsed((current) => {
      const next = !current;
      saveSidebarCollapsed(next);
      return next;
    });
  }

  async function handleShare() {
    if (navigator.share) {
      try {
        await navigator.share({ title: "Refrisson", url: window.location.href });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
      }
    }
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareStatus("Link copied");
    } catch {
      setShareStatus("Could not copy the link");
    }
  }

  function handleBack() {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("/");
    }
  }

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <div className={`app-frame${sidebarCollapsed ? " app-frame--rail-collapsed" : ""}`}>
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
            {navItems.map(({ to, label, Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className="side-link"
                aria-label={label}
                title={sidebarCollapsed ? label : undefined}
                onMouseEnter={() => prefetchRoute(to)}
                onFocus={() => prefetchRoute(to)}
              >
                <Icon />
                <span>{label}</span>
              </NavLink>
            ))}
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
            <div className="topbar__meta">
              <span
                className={`privacy-badge${location.pathname === "/" && chatMeta.incognito ? " is-incognito" : ""}`}
              >
                {location.pathname === "/" && chatMeta.incognito ? <IncognitoIcon /> : <LockIcon />}
                <span>
                  {location.pathname === "/" && chatMeta.incognito ? "Incognito" : "Private"}
                </span>
              </span>
              {shareStatus ? (
                <span className="share-status" role="status" aria-live="polite">
                  {shareStatus}
                </span>
              ) : null}
              {standalone ? (
                <div className="standalone-controls">
                  <LiquidButtonGroup aria-label="App controls" size="lg" tone="shell">
                    <LiquidButtonGroupItem reveal="Back" onClick={handleBack}>
                      <BackIcon />
                    </LiquidButtonGroupItem>
                    <LiquidButtonGroupItem reveal="Refresh" onClick={requestAppRefresh}>
                      <RefreshIcon />
                    </LiquidButtonGroupItem>
                    <LiquidButtonGroupItem reveal="Share" onClick={() => void handleShare()}>
                      <ShareIcon />
                    </LiquidButtonGroupItem>
                  </LiquidButtonGroup>
                </div>
              ) : null}
            </div>
          </header>

          {!online ? (
            <div className="offline-banner" role="status">
              <span>You are offline. Replies need a connection.</span>
            </div>
          ) : null}

          <div
            className={`app-body${location.pathname === "/" && online ? " app-body--chat" : ""}`}
          >
            <main className="main" id="main" ref={mainRef} tabIndex={-1}>
              <Outlet context={{ setChatMeta } satisfies ShellContext} />
            </main>
          </div>

          <nav className="bottom-dock" aria-label="Primary navigation">
            <span
              ref={dockSliderRef}
              className="dock-slider"
              aria-hidden="true"
              style={{ "--dock-index": activeDockIndex } as CSSProperties}
            />
            {navItems.map(({ to, label, Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className="dock-link"
                onMouseEnter={() => prefetchRoute(to)}
                onFocus={() => prefetchRoute(to)}
              >
                <Icon className="dock-icon" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>
      </div>
    </>
  );
}
