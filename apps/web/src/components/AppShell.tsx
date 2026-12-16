import { useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useOnlineStatus } from "../lib/online";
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
} from "./Icons";

export interface ShellContext {
  incognito: boolean;
}

const navItems = [
  { to: "/", label: "Chat", Icon: ChatIcon, end: true },
  { to: "/memory", label: "Memory", Icon: MemoryIcon, end: false },
  { to: "/notes", label: "Notes", Icon: NotesIcon, end: false },
  { to: "/settings", label: "Settings", Icon: SettingsIcon, end: false },
] as const;

function pageTitle(pathname: string): string {
  switch (pathname) {
    case "/memory":
      return "Memory";
    case "/notes":
      return "Notes";
    case "/settings":
      return "Settings";
    default:
      return "Kitchen & garden";
  }
}

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const standalone = isStandaloneDisplay();
  const [incognito, setIncognito] = useState(false);
  const [shareStatus, setShareStatus] = useState("");
  const isChat = location.pathname === "/";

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
      <div className="app-frame">
        <header className="topbar">
          <div className="topbar__brand-row">
            <Link className="brand" to="/" aria-label="Refrisson home">
              <span className="brand-mark" aria-hidden="true">
                R
              </span>
              <span className="brand-name">Refrisson</span>
            </Link>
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
          <div className="topbar__title-row">
            <h1 className="page-title">{pageTitle(location.pathname)}</h1>
            <div className="topbar__meta">
              {isChat ? (
                <button
                  type="button"
                  className="incognito-toggle"
                  aria-pressed={incognito}
                  onClick={() => setIncognito((current) => !current)}
                >
                  <IncognitoIcon />
                  <span>Incognito</span>
                </button>
              ) : (
                <span className="privacy-badge">
                  <LockIcon />
                  <span>Private</span>
                </span>
              )}
              <span
                className="model-chip"
                title="Model selection arrives with provider credentials"
              >
                Auto
              </span>
            </div>
          </div>
        </header>

        {!online ? (
          <div className="offline-banner" role="status">
            <span>You are offline. Replies need a connection.</span>
          </div>
        ) : null}

        <div className="app-body">
          <aside className="side-rail">
            <nav className="side-nav" aria-label="Side navigation">
              {navItems.map(({ to, label, Icon, end }) => (
                <NavLink key={to} to={to} end={end} className="side-link">
                  <Icon />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>
          </aside>
          <main className="main" id="main">
            <Outlet context={{ incognito } satisfies ShellContext} />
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

        <span className="sr-only" role="status" aria-live="polite">
          {shareStatus}
        </span>
      </div>
    </>
  );
}
