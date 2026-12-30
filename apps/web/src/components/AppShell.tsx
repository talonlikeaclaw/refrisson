import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { requestAppRefresh } from "../lib/appRefresh";
import { notesPaneFromState } from "../lib/notesNavigation";
import { useOnlineStatus } from "../lib/online";
import { readSidebarCollapsed, saveSidebarCollapsed } from "../lib/preferences";
import { isStandaloneDisplay } from "../lib/pwa";
import { prefetchRoute } from "../lib/routePages";
import {
  BackIcon,
  ChatIcon,
  MemoryIcon,
  NotesIcon,
  RefreshIcon,
  SettingsIcon,
  SidebarIcon,
} from "./Icons";
import { SunlitCarafe } from "./SunlitCarafe";

export interface ChatMeta {
  title: string;
  ready?: boolean;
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

function activeNavSection(pathname: string): (typeof navItems)[number]["to"] {
  if (pathname === "/proposals") return "/memory";
  if (pathname === "/settings/privacy") return "/settings";
  const active = navItems.find(({ to, end }) =>
    end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`),
  );
  return active?.to ?? "/";
}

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

const KEYBOARD_OPEN_INSET = 140;
const KEYBOARD_CLOSE_INSET = 110;
const NON_TEXT_INPUT_TYPES: Record<string, true> = {
  button: true,
  checkbox: true,
  color: true,
  file: true,
  hidden: true,
  image: true,
  radio: true,
  range: true,
  reset: true,
  submit: true,
};

function isTextEntryTarget(target: Element | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && NON_TEXT_INPUT_TYPES[target.type] !== true;
}

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const standalone = isStandaloneDisplay();
  const [chatMeta, setChatMeta] = useState<ChatMeta>({
    title: "New chat",
    ready: false,
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const mainRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const lastPathnameRef = useRef(location.pathname);
  const dockSliderRef = useRef<HTMLSpanElement>(null);
  const lastDockIndexRef = useRef<number | null>(null);
  const documentTitle = pageTitle(location.pathname, chatMeta);
  const activeSection = activeNavSection(location.pathname);
  const matchedDockIndex = navItems.findIndex(({ to, end }) =>
    end
      ? location.pathname === to
      : location.pathname === to || location.pathname.startsWith(`${to}/`),
  );
  const activeDockIndex = matchedDockIndex >= 0 ? matchedDockIndex : null;
  const notesEditorOpen =
    location.pathname === "/notes" && notesPaneFromState(location.state) !== null;
  const currentUrl = `${location.pathname}${location.search}${location.hash}`;

  useEffect(() => {
    const previous = lastDockIndexRef.current;
    lastDockIndexRef.current = activeDockIndex;
    const slider = dockSliderRef.current;
    if (!slider || previous === null || activeDockIndex === null || previous === activeDockIndex) {
      return;
    }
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
    document.title = `${documentTitle}: Refrisson`;
  }, [documentTitle]);

  useEffect(() => {
    const frame = frameRef.current;
    const clear = () => {
      if (!frame) {
        document.documentElement.style.removeProperty("--keyboard-inset");
        return;
      }
      if (frame.style.getPropertyValue("--app-visible-height") !== "") {
        frame.style.removeProperty("--app-visible-height");
      }
      if (frame.style.getPropertyValue("--app-visible-top") !== "") {
        frame.style.removeProperty("--app-visible-top");
      }
      if (document.documentElement.style.getPropertyValue("--keyboard-inset") !== "") {
        document.documentElement.style.removeProperty("--keyboard-inset");
      }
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
    let keyboardActive = false;
    // The shell height comes from CSS (100dvh in tabs, 100lvh in installed apps).
    // Only an on-screen keyboard shrinks visualViewport without resizing layout;
    // ignore safe-area and scroll deltas so they cannot resize or pan the frame.
    const applyViewport = () => {
      frameRequest = null;
      const current = window.visualViewport;
      if (!current || !frame || Math.abs(current.scale - 1) > 0.01 || current.height <= 0) {
        keyboardActive = false;
        clear();
        return;
      }
      const layoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
      const inset = Math.max(0, layoutHeight - Math.round(current.height));
      if (!keyboardActive) {
        if (!isTextEntryTarget(document.activeElement) || inset < KEYBOARD_OPEN_INSET) {
          clear();
          return;
        }
        keyboardActive = true;
      }
      if (inset <= KEYBOARD_CLOSE_INSET) {
        keyboardActive = false;
        clear();
        return;
      }
      const visibleHeight = Math.round(current.height);
      const visibleTop = Math.max(0, Math.round(current.offsetTop));
      frame.style.setProperty("--app-visible-height", `${visibleHeight}px`);
      frame.style.setProperty("--app-visible-top", `${visibleTop}px`);
      const visualBottom = current.offsetTop + current.height;
      const keyboardInset = Math.max(0, Math.round(layoutHeight - visualBottom));
      document.documentElement.style.setProperty("--keyboard-inset", `${keyboardInset}px`);
    };
    const schedule = () => {
      if (frameRequest !== null) return;
      frameRequest = window.requestAnimationFrame(applyViewport);
    };
    const handleFocusChange = () => {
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
    window.addEventListener("focusin", handleFocusChange, true);
    window.addEventListener("focusout", handleFocusChange, true);
    schedule();
    return () => {
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.removeEventListener("pageshow", schedule);
      window.removeEventListener("focusin", handleFocusChange, true);
      window.removeEventListener("focusout", handleFocusChange, true);
      if (frameRequest !== null) window.cancelAnimationFrame(frameRequest);
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      clear();
    };
  }, [standalone]);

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

  function handleBack() {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("/");
    }
  }

  function handleNotesLinkClick(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    handleBack();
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
            {navItems.map(({ to, label, Icon }) => (
              <Link
                key={to}
                to={to === "/notes" && notesEditorOpen ? currentUrl : to}
                className="side-link"
                aria-label={label}
                aria-current={
                  to === activeSection
                    ? location.pathname === to
                      ? "page"
                      : "location"
                    : undefined
                }
                title={sidebarCollapsed ? label : undefined}
                onMouseEnter={() => prefetchRoute(to)}
                onFocus={() => prefetchRoute(to)}
                onClick={to === "/notes" && notesEditorOpen ? handleNotesLinkClick : undefined}
              >
                <Icon />
                <span>{label}</span>
              </Link>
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
            {standalone ? (
              <div className="topbar__meta">
                <fieldset className="standalone-controls" aria-label="App controls">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Back"
                    title="Back"
                    onClick={handleBack}
                  >
                    <BackIcon />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Refresh"
                    title="Refresh"
                    onClick={requestAppRefresh}
                  >
                    <RefreshIcon />
                  </button>
                </fieldset>
              </div>
            ) : null}
          </header>

          {!online ? (
            <div className="offline-banner" role="status">
              <span>You are offline. Drafts work. Saved data and replies need a connection.</span>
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
            {activeDockIndex !== null ? (
              <span
                ref={dockSliderRef}
                className="dock-slider"
                aria-hidden="true"
                style={{ "--dock-index": activeDockIndex } as CSSProperties}
              />
            ) : null}
            {navItems.map(({ to, label, Icon }) => (
              <Link
                key={to}
                to={to === "/notes" && notesEditorOpen ? currentUrl : to}
                className="dock-link"
                aria-current={
                  to === activeSection
                    ? location.pathname === to
                      ? "page"
                      : "location"
                    : undefined
                }
                onMouseEnter={() => prefetchRoute(to)}
                onFocus={() => prefetchRoute(to)}
                onClick={to === "/notes" && notesEditorOpen ? handleNotesLinkClick : undefined}
              >
                <Icon className="dock-icon" />
                <span>{label}</span>
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </>
  );
}
