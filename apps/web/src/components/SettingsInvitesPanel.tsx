import type { InviteSummary } from "@refrisson/shared";
import { type FormEvent, useEffect, useState } from "react";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { formatDateTime } from "../lib/chat";
import { ApiError } from "../lib/conversationApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { createInvite, listInvites } from "../lib/settingsApi";
import { AlertIcon, CheckIcon, CopyIcon } from "./Icons";
import { LiquidButton, LiquidInput } from "./LiquidControls";
import { GlassBadge } from "./liquid-glass/glass-badge";
import { GlassSelect } from "./liquid-glass/glass-select";

function inviteState(invite: InviteSummary): "Used" | "Expired" | "Open" {
  if (invite.usedAt) return "Used";
  if (new Date(invite.expiresAt).getTime() <= Date.now()) return "Expired";
  return "Open";
}

export function SettingsInvitesPanel() {
  const refreshSignal = useAppRefreshSignal();
  const [invites, setInvites] = useState<InviteSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState("7");
  const [creating, setCreating] = useState(false);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    listInvites(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setInvites(response.invites);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setLoadError(cause instanceof Error ? cause.message : "Could not load invites.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, refreshSignal]);

  useEffect(() => {
    if (!copyStatus) return undefined;
    const timer = window.setTimeout(() => setCopyStatus(""), 2500);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError("Enter an email address for the invite.");
      setStatus(null);
      return;
    }
    setCreating(true);
    setError(null);
    setStatus(null);
    try {
      const created = await createInvite({
        email: trimmedEmail,
        name: name.trim() || undefined,
        expiresInDays: Number(expiresInDays),
      });
      setEmail("");
      setName("");
      setCreatedUrl(created.url);
      setStatus(`Invite created for ${created.invite.email}. Copy the link now; it is shown once.`);
      setReloadKey((current) => current + 1);
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(cause instanceof Error ? cause.message : "The invite could not be created.");
    } finally {
      setCreating(false);
    }
  }

  async function handleCopy() {
    if (!createdUrl) return;
    try {
      await navigator.clipboard.writeText(createdUrl);
      setCopyStatus("Invite link copied.");
    } catch {
      setCopyStatus("Could not copy. Select the link and copy it manually.");
    }
  }

  return (
    <section className="panel" id="invites" aria-labelledby="invites-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <CopyIcon />
        </span>
        <h3 id="invites-title">Invites</h3>
      </div>
      <p>
        Invite another person to create their own account and passkey. Each link works once and
        expires.
      </p>

      <form className="settings-form" onSubmit={handleCreate}>
        <div className="settings-form__grid">
          <div className="settings-field">
            <label htmlFor="invite-name">Name (optional)</label>
            <LiquidInput
              autoComplete="off"
              clearLabel="Clear invite name"
              disabled={creating}
              id="invite-name"
              maxLength={120}
              name="inviteName"
              onValueChange={setName}
              placeholder="Person"
              type="text"
              value={name}
            />
          </div>
          <div className="settings-field">
            <label htmlFor="invite-email">Email</label>
            <LiquidInput
              autoComplete="off"
              clearLabel="Clear invite email"
              disabled={creating}
              id="invite-email"
              name="inviteEmail"
              onValueChange={setEmail}
              placeholder="person@example.com"
              required
              type="email"
              value={email}
            />
          </div>
          <GlassSelect
            className="w-full"
            disabled={creating}
            tempo="quick"
            label="Expires after"
            onValueChange={(value) => {
              if (value) setExpiresInDays(value);
            }}
            options={[
              { value: "1", label: "1 day" },
              { value: "7", label: "7 days" },
              { value: "14", label: "14 days" },
              { value: "30", label: "30 days" },
            ]}
            value={expiresInDays}
          />
        </div>
        <div className="panel__actions">
          <button type="submit" className="button button--primary" disabled={creating}>
            {creating ? "Creating invite…" : "Create invite link"}
          </button>
        </div>
      </form>

      {createdUrl ? (
        <div className="invite-result">
          <p className="form-hint">One-time invite link</p>
          <div className="invite-link">
            <LiquidInput
              aria-label="Invite link"
              clearable={false}
              onFocus={(event) => event.currentTarget.select()}
              onValueChange={() => undefined}
              readOnly
              type="text"
              value={createdUrl}
            />
            <LiquidButton
              icon={<CopyIcon />}
              onClick={() => void handleCopy()}
              size="lg"
              variant="quiet"
            >
              {copyStatus === "Invite link copied." ? "Copied" : "Copy link"}
            </LiquidButton>
          </div>
          <span className="sr-only" role="status" aria-live="polite">
            {copyStatus}
          </span>
          {copyStatus ? <p className="form-hint">{copyStatus}</p> : null}
        </div>
      ) : null}

      <div className="settings-subsection">
        <h4>Recent invites</h4>
        {loading ? (
          <div className="settings-loading" role="status" aria-label="Loading invites">
            <span className="skeleton skeleton--short" />
            <span className="skeleton skeleton--bubble" />
          </div>
        ) : loadError ? (
          <div className="settings-inline-error" role="alert">
            <p className="form-error">
              <AlertIcon />
              <span>{loadError}</span>
            </p>
            <button
              type="button"
              className="button button--primary button--compact"
              onClick={() => setReloadKey((current) => current + 1)}
            >
              Try again
            </button>
          </div>
        ) : invites.length === 0 ? (
          <p className="settings-empty">No invites created yet.</p>
        ) : (
          <ul className="settings-list">
            {invites.map((invite) => (
              <li key={invite.id} className="settings-item">
                <div className="settings-item__head">
                  <span className="settings-item__title">
                    {invite.name?.trim() ? `${invite.name.trim()} · ${invite.email}` : invite.email}
                  </span>
                  {inviteState(invite) === "Expired" ? (
                    <span className="settings-badge">Expired</span>
                  ) : (
                    <GlassBadge
                      className={
                        inviteState(invite) === "Open"
                          ? "bg-emerald-600 text-white"
                          : "bg-neutral-600 text-white"
                      }
                      dotColor={inviteState(invite) === "Open" ? "#a7f3d0" : "#d4d4d8"}
                    >
                      {inviteState(invite)}
                    </GlassBadge>
                  )}
                </div>
                <p className="settings-item__meta">
                  <span>
                    Created{" "}
                    <time dateTime={invite.createdAt}>{formatDateTime(invite.createdAt)}</time>
                  </span>
                  <span>
                    Expires{" "}
                    <time dateTime={invite.expiresAt}>{formatDateTime(invite.expiresAt)}</time>
                  </span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {status ? (
        <p className="settings-feedback" role="status">
          <CheckIcon />
          <span>{status}</span>
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}
    </section>
  );
}
