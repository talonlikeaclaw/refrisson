import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { formatModelLabel } from "../lib/chat";
import { useOnlineStatus } from "../lib/online";
import { readSidebarCollapsed, saveSidebarCollapsed } from "../lib/preferences";
import { isStandaloneDisplay } from "../lib/pwa";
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
import { SunlitCarafe } from "./SunlitCarafe";

export interface ChatMeta {
  title: string;
  model: string | null;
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
    model: null,
    incognito: false,
  });
  const [shareStatus, setShareStatus] = useState("");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const mainRef = useRef<HTMLElement>(null);
  const firstRouteRef = useRef(true);
  const documentTitle = pageTitle(location.pathname, chatMeta);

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

        <div className="app-column">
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
              <span className="model-chip" title={chatMeta.model ?? "Default model"}>
                {formatModelLabel(chatMeta.model)}
              </span>
              {shareStatus ? (
                <span className="share-status" role="status" aria-live="polite">
                  {shareStatus}
                </span>
              ) : null}
              {standalone ? (
                <div className="standalone-controls">
                  <button
                    type="button"
                    className="icon-button"
                    onClick={handleBack}
                    aria-label="Back"
                  >
                    <BackIcon />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => window.location.reload()}
                    aria-label="Refresh"
                  >
                    <RefreshIcon />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => void handleShare()}
                    aria-label="Share"
                  >
                    <ShareIcon />
                  </button>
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

          <nav className="bottom-dock" aria-label="Primary navigation">
            {navItems.map(({ to, label, Icon, end }) => (
              <NavLink key={to} to={to} end={end} className="dock-link">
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
