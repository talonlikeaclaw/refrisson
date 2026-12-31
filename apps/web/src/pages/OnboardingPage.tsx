import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { AuthLayout } from "../components/AuthLayout";
import { AlertIcon, ArrowRightIcon, CheckIcon, CopyIcon, KeyIcon } from "../components/Icons";
import { LiquidActionButton, LiquidButton, LiquidInput } from "../components/LiquidControls";
import { Checkbox } from "../components/liquid-glass/controls/Checkbox";
import { resolvedActionColor } from "../lib/actionColor";
import { generateRecoveryCodes } from "../lib/authApi";
import { authClient } from "../lib/authClient";
import { passkeyErrorMessage } from "../lib/passkeyErrors";
import { prefetchRoute } from "../lib/routePages";
import { getSetupStatus } from "../lib/settingsApi";
import { userErrorMessage } from "../lib/userError";

type Step = "intro" | "codes";
type Busy = "codes" | null;

function normalizeInviteInput(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  const looksLikeUrl =
    /^https?:\/\//i.test(value) || value.startsWith("/") || value.includes("?invite=");
  if (looksLikeUrl) {
    try {
      const url = new URL(value, window.location.origin);
      const token = url.searchParams.get("invite")?.trim() ?? "";
      return token && !/\s/.test(token) ? token : null;
    } catch {
      return null;
    }
  }
  return /^[A-Za-z0-9._~-]+$/.test(value) ? value : null;
}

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
  const [setupError, setSetupError] = useState(false);
  const [setupReloadKey, setSetupReloadKey] = useState(0);
  const [inviteInput, setInviteInput] = useState("");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const codesRef = useRef<HTMLUListElement>(null);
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: setupReloadKey retries the status check.
  useEffect(() => {
    if (invite) return undefined;
    const controller = new AbortController();
    setSetupRequired(null);
    setSetupError(false);
    getSetupStatus(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setSetupRequired(response.setupRequired);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSetupError(true);
      });
    return () => controller.abort();
  }, [invite, setupReloadKey]);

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
      <AuthLayout
        title="Already signed in"
        intro="You are signed in in this browser. Did you save your recovery codes? Open Settings, then Access, then Recovery codes. Generate new codes there if you need them."
      >
        <div className="auth-actions">
          <Link className="button button--primary auth-submit" to="/">
            Open chat
          </Link>
          <Link className="button button--quiet auth-submit" to="/settings#recovery">
            Open recovery codes in Settings
          </Link>
        </div>
      </AuthLayout>
    );
  }

  function handleInviteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = normalizeInviteInput(inviteInput);
    if (!token) {
      setInviteError(
        "Enter a valid invite link or invite code. Paste the full link, or paste only the code.",
      );
      return;
    }
    setInviteError(null);
    setInviteInput("");
    navigate(`/onboarding?invite=${encodeURIComponent(token)}`, { replace: true });
  }

  if (!invite) {
    if (setupError) {
      return (
        <AuthLayout title="Setup could not load" intro="Check the connection and try again.">
          <div className="auth-actions">
            <p className="auth-error" role="alert">
              <AlertIcon />
              <span>Refrisson could not check whether setup is needed.</span>
            </p>
            <button
              type="button"
              className="button button--primary auth-submit"
              onClick={() => setSetupReloadKey((current) => current + 1)}
            >
              Try again
            </button>
          </div>
        </AuthLayout>
      );
    }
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
        intro="Create an account with an invite link. Ask the person who set up Refrisson for an invite. Or paste your link or code below."
      >
        <form className="auth-form" onSubmit={handleInviteSubmit}>
          <div className="auth-field">
            <label htmlFor="onboarding-invite">Invite link or code</label>
            <LiquidInput
              autoCapitalize="none"
              autoComplete="off"
              clearLabel="Clear invite link"
              id="onboarding-invite"
              name="invite"
              onValueChange={(value) => {
                setInviteInput(value);
                setInviteError(null);
              }}
              placeholder="Paste link or code"
              spellCheck={false}
              type="text"
              value={inviteInput}
            />
          </div>
          <LiquidButton
            className="auth-submit"
            icon={<ArrowRightIcon />}
            iconPosition="end"
            size="lg"
            type="submit"
          >
            Continue setup
          </LiquidButton>
          {inviteError ? (
            <p className="auth-error" role="alert">
              {inviteError}
            </p>
          ) : null}
        </form>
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
      setSaved(false);
      setStep("codes");
    } catch (cause) {
      setStep("codes");
      setError(userErrorMessage(cause, "Recovery codes could not be created. Try again."));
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
          ? "This invite is invalid, expired, or already used. Ask the person who invited you for a new invite link."
          : passkeyErrorMessage(result.error, "Passkey setup failed. Try again."),
      );
    }

    let codes: string[] = [];
    let codeError: string | null = null;
    try {
      codes = await generateRecoveryCodes();
    } catch (cause) {
      codeError = userErrorMessage(cause, "Recovery codes could not be created. Try again.");
    }
    pendingRegistration.current = { codes, error: codeError };
  }

  function finishRegistration(): void {
    const next = pendingRegistration.current;
    if (!next) return;
    pendingRegistration.current = null;
    setCodes(next.codes);
    setSaved(false);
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

  function selectAllCodes() {
    const node = codesRef.current;
    if (!node) return;
    const selection = window.getSelection();
    if (!selection) {
      setCopyStatus("Select the codes and copy them manually.");
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
    setCopyStatus("All codes selected. Copy them now.");
  }

  return (
    <AuthLayout
      title={step === "intro" ? "Set up your account" : "Save your recovery codes"}
      intro={
        step === "intro"
          ? "Create a passkey for this account. Your device uses Face ID, Touch ID, Windows Hello, or your unlock method."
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
          <ul
            ref={codesRef}
            className="recovery-codes liquid-recovery-codes"
            aria-label="Recovery codes"
          >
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
          <LiquidButton className="auth-submit" onClick={selectAllCodes} size="lg" variant="quiet">
            Select all codes
          </LiquidButton>
          <div className="auth-check liquid-checkbox">
            <Checkbox
              checked={saved}
              color={resolvedActionColor()}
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
