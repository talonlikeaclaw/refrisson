import { type FormEvent, useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { AuthLayout } from "../components/AuthLayout";
import { AlertIcon, ArrowRightIcon } from "../components/Icons";
import { authClient } from "../lib/authClient";
import { ApiError } from "../lib/conversationApi";
import { createSetupInvite, getSetupStatus } from "../lib/settingsApi";

type SetupStatus = "loading" | "required" | "complete" | "error";

export function SetupPage() {
  const { data, isPending } = authClient.useSession();
  const navigate = useNavigate();
  const [status, setStatus] = useState<SetupStatus>("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the status check.
  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    getSetupStatus(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setStatus(response.setupRequired ? "required" : "complete");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("error");
      });
    return () => controller.abort();
  }, [reloadKey]);

  if (isPending || status === "loading") {
    return (
      <AuthLayout title="Refrisson">
        <p className="auth-status" role="status">
          Checking setup…
        </p>
      </AuthLayout>
    );
  }

  if (data) {
    return <Navigate to="/" replace />;
  }

  if (status === "complete") {
    return (
      <AuthLayout
        title="Setup is complete"
        intro="This instance already has an account. Sign in to continue."
      >
        <div className="auth-actions">
          <Link className="button button--primary auth-submit" to="/sign-in">
            Sign in
          </Link>
        </div>
      </AuthLayout>
    );
  }

  if (status === "error") {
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
            onClick={() => setReloadKey((current) => current + 1)}
          >
            Try again
          </button>
        </div>
      </AuthLayout>
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName || !trimmedEmail) {
      setError("Enter your name and email address.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await createSetupInvite({ name: trimmedName, email: trimmedEmail });
      navigate(`/onboarding?invite=${encodeURIComponent(created.token)}`);
    } catch (cause) {
      if (cause instanceof ApiError) {
        if (cause.status === 409) {
          setStatus("complete");
          return;
        }
        if (cause.status === 429) {
          setError("Too many attempts. Try again later.");
          return;
        }
        setError(cause.message);
      } else {
        setError("Setup could not start. Check your connection and try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      title="Set up Refrisson"
      intro="Create the first account for this instance. You will add a passkey and save recovery codes next. After this, new accounts need an invite."
    >
      <form className="auth-form" onSubmit={handleSubmit}>
        <label className="auth-field">
          <span>Your name</span>
          <input
            type="text"
            name="name"
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            disabled={busy}
            maxLength={120}
          />
        </label>
        <label className="auth-field">
          <span>Email</span>
          <input
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            disabled={busy}
            maxLength={320}
          />
        </label>
        <button type="submit" className="button button--primary auth-submit" disabled={busy}>
          <span>{busy ? "Starting setup…" : "Continue to passkey"}</span>
          <ArrowRightIcon />
        </button>
        {error ? (
          <p className="auth-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
      <p className="auth-footnote">
        Already have an account? <Link to="/sign-in">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
