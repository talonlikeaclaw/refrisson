import type { MouseEvent as ReactMouseEvent } from "react";
import { Link } from "react-router-dom";
import { prefetchRoute } from "../lib/routePages";
import { ChatIcon, MemoryIcon, NotesIcon, SettingsIcon } from "./Icons";

export const navItems = [
  { to: "/", label: "Chat", Icon: ChatIcon, end: true },
  { to: "/memory", label: "Memory", Icon: MemoryIcon, end: false },
  { to: "/notes", label: "Notes", Icon: NotesIcon, end: false },
  { to: "/settings", label: "Settings", Icon: SettingsIcon, end: false },
] as const;

export type NavSection = (typeof navItems)[number]["to"];

/** One derivation for rail, dock, document title, and aria-current. */
export function activeNavSection(pathname: string, search: string): NavSection | null {
  if (pathname === "/review") return null;
  if (pathname === "/proposals") {
    return new URLSearchParams(search).get("kind") === "note" ? "/notes" : "/memory";
  }
  if (pathname === "/settings/privacy") return "/settings";
  const active = navItems.find(({ to, end }) =>
    end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`),
  );
  return active?.to ?? null;
}

export function pageTitleFor(pathname: string, search: string, chatTitle: string): string {
  switch (pathname) {
    case "/memory":
      return "Memory";
    case "/notes":
      return "Notes";
    case "/proposals":
      return new URLSearchParams(search).get("kind") === "note" ? "Note proposals" : "Proposals";
    case "/settings":
      return "Settings";
    case "/settings/privacy":
      return "Privacy";
    case "/review":
      return "Review";
    default:
      return chatTitle.trim() || "New chat";
  }
}

interface AppNavProps {
  variant: "rail" | "dock";
  activeSection: NavSection | null;
  pathname: string;
  notesEditorOpen: boolean;
  currentUrl: string;
  sidebarCollapsed?: boolean;
  onNotesLinkClick?: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
}

export function AppNav({
  variant,
  activeSection,
  pathname,
  notesEditorOpen,
  currentUrl,
  sidebarCollapsed = false,
  onNotesLinkClick,
}: AppNavProps) {
  return (
    <>
      {navItems.map(({ to, label, Icon }) => {
        const isNotesBackTarget = to === "/notes" && notesEditorOpen;
        const ariaCurrent =
          to === activeSection ? (pathname === to ? "page" : "location") : undefined;
        if (variant === "rail") {
          return (
            <Link
              key={to}
              to={isNotesBackTarget ? currentUrl : to}
              className="side-link"
              aria-label={label}
              aria-current={ariaCurrent}
              title={sidebarCollapsed ? label : undefined}
              onMouseEnter={() => prefetchRoute(to)}
              onFocus={() => prefetchRoute(to)}
              onClick={isNotesBackTarget ? onNotesLinkClick : undefined}
            >
              <Icon />
              <span>{label}</span>
            </Link>
          );
        }
        return (
          <Link
            key={to}
            to={isNotesBackTarget ? currentUrl : to}
            className="dock-link"
            aria-current={ariaCurrent}
            onMouseEnter={() => prefetchRoute(to)}
            onFocus={() => prefetchRoute(to)}
            onClick={isNotesBackTarget ? onNotesLinkClick : undefined}
          >
            <Icon className="dock-icon" />
            <span>{label}</span>
          </Link>
        );
      })}
    </>
  );
}
