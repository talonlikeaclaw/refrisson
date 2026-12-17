import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { AuthLayout } from "../components/AuthLayout";
import { KeyIcon } from "../components/Icons";
import { AuthApiError, verifyRecoveryCode } from "../lib/authApi";
import { authClient } from "../lib/authClient";
import { getSetupStatus } from "../lib/settingsApi";

type Mode = "passkey" | "recovery";

export function SignInPage() {
  const { data, isPending } = authClient.useSession();
  const [mode, setMode] = useState<Mode>("passkey");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"passkey" | "recovery" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getSetupStatus(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setSetupRequired(response.setupRequired);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSetupRequired(false);
      });
    return () => controller.abort();
  }, []);

  if (!isPending && data) {
    return <Navigate to="/" replace />;
  }

  if (!isPending && !data && setupRequired === true) {
    return <Navigate to="/setup" replace />;
  }

  if (isPending || (!data && setupRequired === null)) {
    return (
      <AuthLayout title="Refrisson">
        <p className="auth-status" role="status">
          Checking your session…
        </p>
      </AuthLayout>
    );
  }

  async function handlePasskey() {
    setBusy("passkey");
    setError(null);
    try {
      const result = await authClient.signIn.passkey();
      if (result.error) {
        setError(result.error.message ?? "Passkey sign-in failed. Try again.");
        return;
      }
      window.location.assign("/");
    } catch {
      setError("Passkey sign-in failed. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedEmail = email.trim();
    const trimmedCode = code.trim();
    if (!trimmedEmail || !trimmedCode) {
      setError("Enter your email and recovery code.");
      return;
    }
    setBusy("recovery");
    setError(null);
    try {
      await verifyRecoveryCode(trimmedEmail, trimmedCode);
      window.location.assign("/");
    } catch (cause) {
      if (cause instanceof AuthApiError) {
        if (cause.status === 401) {
          setError("Email or recovery code is incorrect.");
        } else if (cause.status === 429) {
          setError("Too many attempts. Try again later.");
        } else {
          setError(cause.message);
        }
      } else {
        setError("Sign-in failed. Check your connection and try again.");
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <AuthLayout
      title="Sign in"
      intro="Use a passkey on this device, or a recovery code if you cannot use your passkey."
    >
      {mode === "passkey" ? (
        <div className="auth-actions">
          <button
            type="button"
            className="button button--primary auth-submit"
            onClick={() => void handlePasskey()}
            disabled={busy !== null}
          >
            <KeyIcon />
            <span>{busy === "passkey" ? "Waiting for passkey…" : "Sign in with a passkey"}</span>
          </button>
          <button
            type="button"
            className="button button--quiet auth-submit"
            onClick={() => {
              setMode("recovery");
              setError(null);
            }}
            disabled={busy !== null}
          >
            Use a recovery code
          </button>
        </div>
      ) : (
        <form className="auth-form" onSubmit={handleRecovery}>
          <label className="auth-field">
            <span>Email</span>
            <input
              type="email"
              name="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={busy !== null}
            />
          </label>
          <label className="auth-field">
            <span>Recovery code</span>
            <input
              type="text"
              name="code"
              autoComplete="one-time-code"
              inputMode="text"
              autoCapitalize="characters"
              spellCheck={false}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              required
              disabled={busy !== null}
            />
          </label>
          <button
            type="submit"
            className="button button--primary auth-submit"
            disabled={busy !== null}
          >
            {busy === "recovery" ? "Signing in…" : "Sign in with recovery code"}
          </button>
          <button
            type="button"
            className="button button--quiet auth-submit"
            onClick={() => {
              setMode("passkey");
              setError(null);
            }}
            disabled={busy !== null}
          >
            Use a passkey instead
          </button>
        </form>
      )}

      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}

      <p className="auth-footnote">
        Accounts are invite-only. Open your invite link to set up an account.{" "}
        <Link to="/onboarding">Set up with an invite</Link>
      </p>
    </AuthLayout>
  );
}
