import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { requestAppRefresh, useAppRefreshSignal } from "../lib/appRefresh";
import { useOnlineStatus } from "../lib/online";
import { readSidebarCollapsed, saveSidebarCollapsed } from "../lib/preferences";
import { listPendingProposals } from "../lib/proposalsApi";
import { isStandaloneDisplay } from "../lib/pwa";
import { prefetchRoute } from "../lib/routePages";
import {
  BackIcon,
  ChatIcon,
  IncognitoIcon,
  LockIcon,
  MemoryIcon,
  NotesIcon,
  ProposalsIcon,
  RefreshIcon,
  SettingsIcon,
  SidebarIcon,
} from "./Icons";
import { LiquidButtonGroup, LiquidButtonGroupItem } from "./LiquidControls";
import { SunlitCarafe } from "./SunlitCarafe";

export interface ChatMeta {
  title: string;
  incognito: boolean;
  ready?: boolean;
}

export interface ShellContext {
  setChatMeta: (meta: ChatMeta) => void;
}

const navItems = [
  { to: "/", label: "Chat", Icon: ChatIcon, end: true },
  { to: "/memory", label: "Memory", Icon: MemoryIcon, end: false },
  { to: "/notes", label: "Notes", Icon: NotesIcon, end: false },
  { to: "/proposals", label: "Proposals", Icon: ProposalsIcon, end: false },
  { to: "/settings", label: "Settings", Icon: SettingsIcon, end: false },
] as const;

function pageTitle(pathname: string, chatMeta: ChatMeta): string {
  switch (pathname) {
    case "/memory":
      return "Memory";
    case "/notes":
      return "Notes";
    case "/proposals":
      return "Proposals";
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
  const refreshSignal = useAppRefreshSignal();
  const [chatMeta, setChatMeta] = useState<ChatMeta>({
    title: "New chat",
    incognito: false,
    ready: false,
  });
  const [proposalCount, setProposalCount] = useState<number | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const mainRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    const frame = frameRef.current;
    const clear = () => {
      frame?.style.removeProperty("--app-visible-height");
      frame?.style.removeProperty("--app-visible-top");
      document.documentElement.style.removeProperty("--keyboard-inset");
    };
    const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
    const coarse =
      typeof window !== "undefined" &&
      (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0);
    if (!standalone || !coarse || !viewport) {
      clear();
      return undefined;
    }
    let frameRequest: number | null = null;
    let focusTimer: number | null = null;
    const applyViewport = () => {
      frameRequest = null;
      const current = window.visualViewport;
      if (!current || !frame || Math.abs(current.scale - 1) > 0.01 || current.height <= 0) {
        clear();
        return;
      }
      const visibleHeight = Math.round(current.height);
      const visibleTop = Math.max(0, Math.round(current.offsetTop));
      frame.style.setProperty("--app-visible-height", `${visibleHeight}px`);
      frame.style.setProperty("--app-visible-top", `${visibleTop}px`);
      const visualBottom = current.offsetTop + current.height;
      const keyboardInset = Math.max(0, Math.round(window.innerHeight - visualBottom));
      document.documentElement.style.setProperty("--keyboard-inset", `${keyboardInset}px`);
    };
    const schedule = () => {
      if (frameRequest !== null) return;
      frameRequest = window.requestAnimationFrame(applyViewport);
    };
    const handleFocusOut = () => {
      schedule();
      window.requestAnimationFrame(() => schedule());
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        focusTimer = null;
        schedule();
      }, 350);
    };
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    window.addEventListener("pageshow", schedule);
    window.addEventListener("focusout", handleFocusOut, true);
    schedule();
    return () => {
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.removeEventListener("pageshow", schedule);
      window.removeEventListener("focusout", handleFocusOut, true);
      if (frameRequest !== null) window.cancelAnimationFrame(frameRequest);
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      clear();
    };
  }, [standalone]);

  const onChat = location.pathname === "/";
  const incognitoChat = onChat && chatMeta.incognito;
  const chatMetaNotReady = onChat && chatMeta.ready !== true;
  // biome-ignore lint/correctness/useExhaustiveDependencies: refetch the badge on route and app refresh changes.
  useEffect(() => {
    if (incognitoChat || chatMetaNotReady) return undefined;
    const controller = new AbortController();
    listPendingProposals({ limit: 1, signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setProposalCount(response.count);
      })
      .catch(() => {
        // Keep the last count when the transport fails.
      });
    return () => controller.abort();
  }, [location.pathname, refreshSignal, incognitoChat, chatMetaNotReady]);
  const proposalBadge = proposalCount !== null && proposalCount > 0 ? proposalCount : 0;
  function navAriaLabel(to: string, label: string): string | undefined {
    if (to === "/proposals" && proposalBadge > 0) {
      return `${label}, ${proposalBadge} pending`;
    }
    return undefined;
  }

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
            {navItems.map(({ to, label, Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className="side-link"
                aria-label={navAriaLabel(to, label) ?? label}
                title={sidebarCollapsed ? label : undefined}
                onMouseEnter={() => prefetchRoute(to)}
                onFocus={() => prefetchRoute(to)}
              >
                <Icon />
                <span>{label}</span>
                {to === "/proposals" && proposalBadge > 0 ? (
                  <span className="nav-badge" aria-hidden="true">
                    {proposalBadge}
                  </span>
                ) : null}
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
              {standalone ? (
                <div className="standalone-controls">
                  <LiquidButtonGroup aria-label="App controls" size="lg" tone="shell">
                    <LiquidButtonGroupItem reveal="Back" onClick={handleBack}>
                      <BackIcon />
                    </LiquidButtonGroupItem>
                    <LiquidButtonGroupItem reveal="Refresh" onClick={requestAppRefresh}>
                      <RefreshIcon />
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

          <div className="app-body">
            <main className="main" id="main" ref={mainRef} tabIndex={-1}>
              <Outlet context={{ setChatMeta } satisfies ShellContext} />
            </main>
          </div>

          <nav
            className="bottom-dock"
            aria-label="Primary navigation"
            style={{ "--dock-count": navItems.length } as CSSProperties}
          >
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
                aria-label={navAriaLabel(to, label)}
                onMouseEnter={() => prefetchRoute(to)}
                onFocus={() => prefetchRoute(to)}
              >
                <Icon className="dock-icon" />
                <span>{label}</span>
                {to === "/proposals" && proposalBadge > 0 ? (
                  <span className="nav-badge" aria-hidden="true">
                    {proposalBadge}
                  </span>
                ) : null}
              </NavLink>
            ))}
          </nav>
        </div>
      </div>
    </>
  );
}
