import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { AuthLayout } from "../components/AuthLayout";
import { KeyIcon } from "../components/Icons";
import { LiquidActionButton, LiquidButton, LiquidInput } from "../components/LiquidControls";
import { AuthApiError, verifyRecoveryCode } from "../lib/authApi";
import { authClient } from "../lib/authClient";
import { passkeyErrorMessage } from "../lib/passkeyErrors";
import { getSetupStatus } from "../lib/settingsApi";
import { safeReturnTo } from "../lib/authNavigation";

type Mode = "passkey" | "recovery";

export function SignInPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const returnTo = safeReturnTo(searchParams.get("returnTo"));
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
    return <Navigate to={returnTo} replace />;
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

  async function handlePasskeyAction(): Promise<void> {
    setBusy("passkey");
    setError(null);
    try {
      const result = await authClient.signIn.passkey();
      if (result.error) {
        const message = passkeyErrorMessage(result.error, "Passkey sign-in failed. Try again.");
        setError(message);
        throw new Error(message);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Passkey sign-in failed. Try again.");
      throw cause;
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
      window.location.replace(returnTo);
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
          <LiquidActionButton
            className="w-full"
            disabled={busy !== null}
            icon={<KeyIcon />}
            onAction={handlePasskeyAction}
            onActionError={() => undefined}
            pendingLabel="Waiting for passkey…"
            size="lg"
            successLabel="Signed in"
            sweep={{ change: () => navigate("/", { replace: true }) }}
          >
            Sign in with a passkey
          </LiquidActionButton>
          <LiquidButton
            className="auth-submit"
            disabled={busy !== null}
            onClick={() => {
              setMode("recovery");
              setError(null);
            }}
            size="lg"
            variant="quiet"
          >
            Use a recovery code
          </LiquidButton>
        </div>
      ) : (
        <form className="auth-form" onSubmit={handleRecovery}>
          <div className="auth-field">
            <label htmlFor="signin-recovery-email">Email</label>
            <LiquidInput
              autoComplete="username"
              clearLabel="Clear email"
              disabled={busy !== null}
              id="signin-recovery-email"
              name="email"
              onValueChange={setEmail}
              required
              type="email"
              value={email}
            />
          </div>
          <div className="auth-field">
            <label htmlFor="signin-recovery-code">Recovery code</label>
            <LiquidInput
              autoCapitalize="characters"
              autoComplete="one-time-code"
              clearLabel="Clear recovery code"
              disabled={busy !== null}
              id="signin-recovery-code"
              inputMode="text"
              name="code"
              onValueChange={setCode}
              required
              spellCheck={false}
              type="text"
              value={code}
            />
          </div>
          <LiquidButton className="auth-submit" disabled={busy !== null} size="lg" type="submit">
            {busy === "recovery" ? "Signing in…" : "Sign in with recovery code"}
          </LiquidButton>
          <LiquidButton
            className="auth-submit"
            disabled={busy !== null}
            onClick={() => {
              setMode("passkey");
              setError(null);
            }}
            size="lg"
            variant="quiet"
          >
            Use a passkey instead
          </LiquidButton>
        </form>
      )}

      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}

      <p className="auth-footnote">
        Accounts are invite-only. Paste your invite link or code to set up an account.{" "}
        <Link to="/onboarding">Set up with an invite</Link>
      </p>
    </AuthLayout>
  );
}
