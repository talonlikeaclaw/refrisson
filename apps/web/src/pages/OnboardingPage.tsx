import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { AuthLayout } from "../components/AuthLayout";
import { CheckIcon, CopyIcon, KeyIcon } from "../components/Icons";
import { LiquidActionButton, LiquidButton } from "../components/LiquidControls";
import { Checkbox } from "../components/liquid-glass/controls/Checkbox";
import { AuthApiError, generateRecoveryCodes } from "../lib/authApi";
import { authClient } from "../lib/authClient";
import { passkeyErrorMessage } from "../lib/passkeyErrors";
import { prefetchRoute } from "../lib/routePages";
import { getSetupStatus } from "../lib/settingsApi";

type Step = "intro" | "codes";
type Busy = "codes" | null;

export function OnboardingPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const invite = searchParams.get("invite");
  const { data, isPending } = authClient.useSession();
  const [step, setStep] = useState<Step>("intro");
  const [registered, setRegistered] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  const pendingRegistration = useRef<{ codes: string[]; error: string | null } | null>(null);

  useEffect(() => {
    if (copyStatus) {
      const timer = window.setTimeout(() => setCopyStatus(""), 2500);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [copyStatus]);

  useEffect(() => {
    prefetchRoute("/");
  }, []);

  useEffect(() => {
    if (invite) return undefined;
    const controller = new AbortController();
    getSetupStatus(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setSetupRequired(response.setupRequired);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSetupRequired(false);
      });
    return () => controller.abort();
  }, [invite]);

  const onboardingInProgress = registered || step === "codes";

  if (isPending && !onboardingInProgress) {
    return (
      <AuthLayout title="Refrisson">
        <p className="auth-status" role="status">
          Checking your session…
        </p>
      </AuthLayout>
    );
  }

  if (data && !onboardingInProgress) {
    return (
      <AuthLayout title="Already signed in" intro="This browser already has an account session.">
        <div className="auth-actions">
          <Link className="button button--primary auth-submit" to="/">
            Open chat
          </Link>
        </div>
      </AuthLayout>
    );
  }

  if (!invite) {
    if (setupRequired === true) {
      return <Navigate to="/setup" replace />;
    }
    if (setupRequired === null) {
      return (
        <AuthLayout title="Refrisson">
          <p className="auth-status" role="status">
            Checking setup…
          </p>
        </AuthLayout>
      );
    }
    return (
      <AuthLayout
        title="Invite needed"
        intro="Account setup needs an invite link. Ask the person who set up Refrisson for an invite."
      >
        <p className="auth-footnote">
          Already have an account? <Link to="/sign-in">Sign in</Link>
        </p>
      </AuthLayout>
    );
  }

  async function createCodes() {
    setBusy("codes");
    setError(null);
    try {
      const generated = await generateRecoveryCodes();
      setCodes(generated);
      setStep("codes");
    } catch (cause) {
      setStep("codes");
      setError(
        cause instanceof AuthApiError
          ? cause.message
          : "Recovery codes could not be created. Try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function registerPasskey(): Promise<void> {
    // Hold this page through the session update until the recovery codes step is shown.
    setRegistered(true);
    setError(null);
    pendingRegistration.current = null;
    const result = await authClient.passkey
      .addPasskey({
        context: invite,
        name: "This device",
        createSession: true,
      })
      .catch(() => null);
    if (!result) {
      throw new Error("Passkey setup failed. Check your connection and try again.");
    }
    if (result.error) {
      const isInvalidInvite = "code" in result.error && result.error.code === "INVALID_INVITE";
      throw new Error(
        isInvalidInvite
          ? "This invite is invalid, expired, or already used. Ask the operator for a new invite link."
          : passkeyErrorMessage(result.error, "Passkey setup failed. Try again."),
      );
    }

    let codes: string[] = [];
    let codeError: string | null = null;
    try {
      codes = await generateRecoveryCodes();
    } catch (cause) {
      codeError =
        cause instanceof AuthApiError
          ? cause.message
          : "Recovery codes could not be created. Try again.";
    }
    pendingRegistration.current = { codes, error: codeError };
  }

  function finishRegistration(): void {
    const next = pendingRegistration.current;
    if (!next) return;
    pendingRegistration.current = null;
    setCodes(next.codes);
    setError(next.error);
    setStep("codes");
  }

  function handleRegistrationError(cause: unknown): void {
    setRegistered(false);
    setError(
      cause instanceof Error
        ? cause.message
        : "Passkey setup failed. Check your connection and try again.",
    );
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopyStatus("Recovery codes copied.");
    } catch {
      setCopyStatus("Could not copy. Select the codes and copy them manually.");
    }
  }

  return (
    <AuthLayout
      title={step === "intro" ? "Set up your account" : "Save your recovery codes"}
      intro={
        step === "intro"
          ? "Create a passkey for this account. It uses Face ID, Touch ID, Windows Hello, or your device unlock."
          : "These codes sign you in if you lose your passkey. Each code works once."
      }
    >
      <ol className="auth-progress" aria-label="Account setup steps">
        <li
          className={step === "intro" ? "is-current" : "is-done"}
          aria-current={step === "intro" ? "step" : undefined}
        >
          <span className="auth-progress__dot" aria-hidden="true">
            1
          </span>
          <span>Passkey</span>
        </li>
        <li
          className={step === "codes" ? "is-current" : undefined}
          aria-current={step === "codes" ? "step" : undefined}
        >
          <span className="auth-progress__dot" aria-hidden="true">
            2
          </span>
          <span>Recovery codes</span>
        </li>
      </ol>

      {step === "intro" ? (
        <div className="auth-actions">
          <LiquidActionButton
            className="w-full"
            icon={<KeyIcon />}
            onAction={registerPasskey}
            onActionError={handleRegistrationError}
            pendingLabel="Waiting for passkey…"
            size="lg"
            successLabel="Passkey created"
            sweep={{ change: finishRegistration }}
          >
            Create a passkey
          </LiquidActionButton>
          {error ? (
            <p className="auth-error" role="alert">
              {error}
            </p>
          ) : null}
          <p className="auth-footnote">
            Already have an account? <Link to="/sign-in">Sign in</Link>
          </p>
        </div>
      ) : codes.length === 0 ? (
        <div className="auth-actions">
          <p className="auth-error" role="alert">
            {error ?? "Recovery codes are not available yet."}
          </p>
          <LiquidButton
            className="auth-submit"
            disabled={busy !== null}
            onClick={() => void createCodes()}
            size="lg"
          >
            {busy === "codes" ? "Creating codes…" : "Create recovery codes"}
          </LiquidButton>
          {error ? (
            <LiquidButton
              className="auth-submit"
              disabled={busy !== null}
              onClick={() => navigate("/", { replace: true })}
              size="lg"
              variant="quiet"
            >
              Continue to chat without codes
            </LiquidButton>
          ) : null}
        </div>
      ) : (
        <div className="auth-actions">
          <ul className="recovery-codes" aria-label="Recovery codes">
            {codes.map((recoveryCode) => (
              <li key={recoveryCode}>{recoveryCode}</li>
            ))}
          </ul>
          <LiquidButton
            className="auth-submit"
            icon={<CopyIcon />}
            onClick={() => void handleCopy()}
            size="lg"
            variant="quiet"
          >
            Copy all codes
          </LiquidButton>
          <div className="auth-check">
            <Checkbox
              checked={saved}
              color="#1d6a54"
              label="I saved these codes in a safe place."
              onChange={setSaved}
            />
          </div>
          <LiquidActionButton
            className="w-full"
            disabled={!saved}
            icon={<CheckIcon />}
            onAction={() => undefined}
            onActionError={() => undefined}
            pendingLabel="Opening chat…"
            size="lg"
            successLabel="Ready"
            sweep={{ change: () => navigate("/", { replace: true }) }}
          >
            Continue to chat
          </LiquidActionButton>
        </div>
      )}

      {error && codes.length > 0 ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}

      <span className="sr-only" role="status" aria-live="polite">
        {copyStatus}
      </span>
      {copyStatus ? <p className="auth-status">{copyStatus}</p> : null}
    </AuthLayout>
  );
}
