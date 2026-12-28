import { lazy } from "react";

const loadChatPage = () =>
  import("../pages/ChatPage").then((module) => ({ default: module.ChatPage }));
const loadMemoryPage = () =>
  import("../pages/MemoryPage").then((module) => ({ default: module.MemoryPage }));
const loadNotesPage = () =>
  import("../pages/NotesPage").then((module) => ({ default: module.NotesPage }));
const loadProposalsPage = () =>
  import("../pages/ProposalsPage").then((module) => ({ default: module.ProposalsPage }));
const loadSettingsPage = () =>
  import("../pages/SettingsPage").then((module) => ({ default: module.SettingsPage }));
const loadWorkspacePage = () =>
  import("../pages/WorkspacePage").then((module) => ({ default: module.WorkspacePage }));
const loadPrivacyPage = () =>
  import("../pages/PrivacyPage").then((module) => ({ default: module.PrivacyPage }));
const loadOnboardingPage = () =>
  import("../pages/OnboardingPage").then((module) => ({ default: module.OnboardingPage }));
const loadSetupPage = () =>
  import("../pages/SetupPage").then((module) => ({ default: module.SetupPage }));
const loadSignInPage = () =>
  import("../pages/SignInPage").then((module) => ({ default: module.SignInPage }));

export const ChatPage = lazy(loadChatPage);
export const MemoryPage = lazy(loadMemoryPage);
export const NotesPage = lazy(loadNotesPage);
export const ProposalsPage = lazy(loadProposalsPage);
export const SettingsPage = lazy(loadSettingsPage);
export const WorkspacePage = lazy(loadWorkspacePage);
export const PrivacyPage = lazy(loadPrivacyPage);
export const OnboardingPage = lazy(loadOnboardingPage);
export const SetupPage = lazy(loadSetupPage);
export const SignInPage = lazy(loadSignInPage);

const routeLoaders: Record<string, () => Promise<unknown>> = {
  "/": loadChatPage,
  "/memory": loadMemoryPage,
  "/notes": loadNotesPage,
  "/proposals": loadProposalsPage,
  "/settings": loadSettingsPage,
  "/workspace": loadWorkspacePage,
  "/settings/privacy": loadPrivacyPage,
  "/onboarding": loadOnboardingPage,
  "/setup": loadSetupPage,
  "/sign-in": loadSignInPage,
};

/** Start fetching a route's code before the click, on hover or keyboard focus. */
export function prefetchRoute(pathname: string): void {
  void routeLoaders[pathname]?.().catch(() => {});
}
