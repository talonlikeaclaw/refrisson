import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { AuthLayout } from "../components/AuthLayout";
import { CheckIcon, CopyIcon, KeyIcon } from "../components/Icons";
import { LiquidButton } from "../components/LiquidControls";
import { Checkbox } from "../components/liquid-glass/controls/Checkbox";
import { AuthApiError, generateRecoveryCodes } from "../lib/authApi";
import { authClient } from "../lib/authClient";
import { passkeyErrorMessage } from "../lib/passkeyErrors";
import { getSetupStatus } from "../lib/settingsApi";

type Step = "intro" | "codes";
type Busy = "register" | "codes" | null;

export function OnboardingPage() {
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

  useEffect(() => {
    if (copyStatus) {
      const timer = window.setTimeout(() => setCopyStatus(""), 2500);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [copyStatus]);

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

  const onboardingInProgress = busy === "register" || registered || step === "codes";

  if (isPending) {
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

  async function handleRegister() {
    if (registered) {
      await createCodes();
      return;
    }
    setBusy("register");
    setError(null);
    try {
      const result = await authClient.passkey.addPasskey({
        context: invite,
        name: "This device",
        createSession: true,
      });
      if (result.error) {
        const isInvalidInvite = "code" in result.error && result.error.code === "INVALID_INVITE";
        setError(
          isInvalidInvite
            ? "This invite is invalid, expired, or already used. Ask the operator for a new invite link."
            : passkeyErrorMessage(result.error, "Passkey setup failed. Try again."),
        );
        return;
      }
      setRegistered(true);
      await createCodes();
    } catch {
      setError("Passkey setup failed. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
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
          <LiquidButton
            className="auth-submit"
            disabled={busy !== null}
            icon={<KeyIcon />}
            onClick={() => void handleRegister()}
            size="lg"
          >
            {busy === "register" ? "Waiting for passkey…" : "Create a passkey"}
          </LiquidButton>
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
              onClick={() => window.location.assign("/")}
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
          <LiquidButton
            className="auth-submit"
            disabled={!saved}
            icon={<CheckIcon />}
            onClick={() => window.location.assign("/")}
            size="lg"
          >
            Continue to chat
          </LiquidButton>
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
