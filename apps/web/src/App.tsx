import { toast } from "@ui-sdk/react/toast";
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import {
  createBrowserRouter,
  createRoutesFromElements,
  Navigate,
  Route,
  RouterProvider,
} from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { RequireAuth } from "./components/RequireAuth";
import {
  ChatPage,
  MemoryPage,
  NotesPage,
  OnboardingPage,
  PrivacyPage,
  ProposalsPage,
  SettingsPage,
  SetupPage,
  SignInPage,
  ReviewPage,
} from "./lib/routePages";

const GlassToaster = lazy(() =>
  import("./components/liquid-glass/glass-toast").then((module) => ({
    default: module.GlassToaster,
  })),
);

function subscribeToasts(listener: () => void): () => void {
  return toast.subscribe(listener);
}

function hasQueuedToasts(): boolean {
  return toast.toasts().length > 0;
}

function AppToaster() {
  const hasToasts = useSyncExternalStore(subscribeToasts, hasQueuedToasts, () => false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (hasToasts) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const timer = window.setTimeout(() => setMounted(false), 450);
    return () => window.clearTimeout(timer);
  }, [hasToasts, mounted]);

  if (!mounted && !hasToasts) return null;
  return (
    <Suspense fallback={null}>
      <GlassToaster align="end" side="bottom" title="Notifications" />
    </Suspense>
  );
}

function RouteFallback() {
  return (
    <div className="page-scroll">
      <div className="page-column">
        <section className="panel" role="status" aria-label="Loading page">
          <span className="skeleton skeleton--short" />
          <span className="skeleton skeleton--bubble" />
        </section>
      </div>
    </div>
  );
}

const router = createBrowserRouter(
  createRoutesFromElements(
    <>
      <Route path="sign-in" element={<SignInPage />} />
      <Route path="setup" element={<SetupPage />} />
      <Route path="onboarding" element={<OnboardingPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<ChatPage />} />
          <Route path="memory" element={<MemoryPage />} />
          <Route path="notes" element={<NotesPage />} />
          <Route path="proposals" element={<ProposalsPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="review" element={<ReviewPage />} />
          <Route path="settings/privacy" element={<PrivacyPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Route>
    </>,
  ),
);

export function App() {
  return (
    <>
      <Suspense fallback={<RouteFallback />}>
        <RouterProvider router={router} useTransitions={false} />
      </Suspense>
      <AppToaster />
    </>
  );
}
