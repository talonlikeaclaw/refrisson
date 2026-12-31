import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { authClient } from "../lib/authClient";
import { currentReturnTo, signInPath } from "../lib/authNavigation";
import { AuthLayout } from "./AuthLayout";

export interface RequireAuthContext {
  accountId: string;
}

function NeutralShell({ onRetry }: { onRetry: () => void }) {
  useEffect(() => {
    document.title = "Refrisson";
  }, []);
  return (
    <div className="app-frame">
      <div className="app-column">
        <header className="topbar">
          <div className="topbar__start">
            <span className="brand" aria-hidden="true">
              <span className="brand-mark">R</span>
              <span className="brand-name">Refrisson</span>
            </span>
          </div>
        </header>
        <div className="app-body">
          <main className="main" id="main">
            <div className="page-scroll">
              <div className="page-column">
                <section className="panel" aria-labelledby="unavailable-title">
                  <h1 id="unavailable-title">Can't reach Refrisson</h1>
                  <p>
                    Check your connection, then try again. Saved items and replies need a
                    connection.
                  </p>
                  <button type="button" className="button button--primary" onClick={onRetry}>
                    Try again
                  </button>
                </section>
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}

export function RequireAuth() {
  const { data, isPending, error, refetch } = authClient.useSession();
  const location = useLocation();
  const [verifiedAccountId, setVerifiedAccountId] = useState<string | null>(null);

  const sessionAccountId = data?.user?.id ?? null;
  const unauthorized =
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    (error as { status?: unknown }).status === 401;
  const definitiveSignedOut = !isPending && !data && (!error || unauthorized);

  useEffect(() => {
    if (sessionAccountId) {
      setVerifiedAccountId((current) =>
        current === sessionAccountId ? current : sessionAccountId,
      );
    } else if (definitiveSignedOut) {
      setVerifiedAccountId(null);
    }
  }, [sessionAccountId, definitiveSignedOut]);

  const unavailable = !verifiedAccountId && Boolean(error) && !unauthorized;
  const retry = () => {
    void refetch();
  };

  useEffect(() => {
    if (!unavailable) return undefined;
    const retrySession = () => {
      if (document.visibilityState === "visible" || document.visibilityState === undefined) {
        void refetch();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void refetch();
    };
    window.addEventListener("online", retrySession);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("online", retrySession);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [unavailable, refetch]);

  if (verifiedAccountId && !unauthorized) {
    return (
      <div key={verifiedAccountId}>
        <Outlet context={{ accountId: verifiedAccountId } satisfies RequireAuthContext} />
      </div>
    );
  }

  if (isPending) {
    return (
      <AuthLayout title="Refrisson">
        <p className="auth-status" role="status">
          Checking your session…
        </p>
      </AuthLayout>
    );
  }

  if (error && !unauthorized) {
    return <NeutralShell onRetry={retry} />;
  }

  if (definitiveSignedOut) {
    const returnTo = `${location.pathname}${location.search}${location.hash}` || currentReturnTo();
    return <Navigate to={signInPath(returnTo)} replace />;
  }

  return (
    <AuthLayout title="Refrisson">
      <p className="auth-status" role="status">
        Checking your session…
      </p>
    </AuthLayout>
  );
}
