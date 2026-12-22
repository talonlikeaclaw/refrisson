import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { RequireAuth } from "./components/RequireAuth";
import {
  ChatPage,
  MemoryPage,
  NotesPage,
  OnboardingPage,
  SettingsPage,
  SetupPage,
  SignInPage,
} from "./lib/routePages";

const AppShell = lazy(() =>
  import("./components/AppShell").then((module) => ({ default: module.AppShell })),
);
const GlassToaster = lazy(() =>
  import("./components/liquid-glass/glass-toast").then((module) => ({
    default: module.GlassToaster,
  })),
);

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

export function App() {
  return (
    <>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="sign-in" element={<SignInPage />} />
          <Route path="setup" element={<SetupPage />} />
          <Route path="onboarding" element={<OnboardingPage />} />
          <Route element={<RequireAuth />}>
            <Route element={<AppShell />}>
              <Route index element={<ChatPage />} />
              <Route path="memory" element={<MemoryPage />} />
              <Route path="notes" element={<NotesPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Route>
        </Routes>
      </Suspense>
      <Suspense fallback={null}>
        <GlassToaster align="end" side="bottom" title="Notifications" />
      </Suspense>
    </>
  );
}
