import type { InviteSummary } from "@refrisson/shared";
import { type FormEvent, useEffect, useState } from "react";
import { formatDateTime } from "../lib/chat";
import { ApiError } from "../lib/conversationApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { createInvite, listInvites } from "../lib/settingsApi";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, CheckIcon, CopyIcon } from "./Icons";
import { LiquidButton, LiquidInput } from "./LiquidControls";
import { GlassSelect } from "./liquid-glass/glass-select";

function inviteState(invite: InviteSummary): "Used" | "Expired" | "Open" {
  if (invite.usedAt) return "Used";
  if (new Date(invite.expiresAt).getTime() <= Date.now()) return "Expired";
  return "Open";
}

export function SettingsInvitesPanel({
  active,
  refreshSignal,
}: {
  active: boolean;
  refreshSignal: number;
}) {
  const [invites, setInvites] = useState<InviteSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState("7");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ url: string; email: string } | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    if (!active) return undefined;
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
        setLoadError(userErrorMessage(cause, "Could not load invites."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, reloadKey, refreshSignal]);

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
      setCreated({ url: created.url, email: created.invite.email });
      setCopyStatus("");
      setStatus(`Invite created for ${created.invite.email}.`);
      setReloadKey((current) => current + 1);
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(userErrorMessage(cause, "The invite could not be created."));
    } finally {
      setCreating(false);
    }
  }

  async function handleCopy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      setCopyStatus("Invite link copied.");
    } catch {
      setCopyStatus("Could not copy the link. Select the link above and copy it manually.");
    }
  }

  function dismissCreated() {
    setCreated(null);
    setCopyStatus("");
    setStatus(null);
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
        expires. Refrisson does not send email. You must copy the link and share it yourself. The
        link is shown once after you create it.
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
              onValueChange={(value) => {
                setName(value);
                setStatus(null);
                setError(null);
              }}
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
              onValueChange={(value) => {
                setEmail(value);
                setStatus(null);
                setError(null);
              }}
              placeholder="person@example.com"
              required
              type="email"
              value={email}
            />
          </div>
          <GlassSelect
            className="settings-select w-full"
            disabled={creating}
            tempo="quick"
            label="Expires after"
            onValueChange={(value) => {
              if (value) {
                setExpiresInDays(value);
                setStatus(null);
                setError(null);
              }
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

      {created ? (
        <div className="invite-result">
          <p className="settings-item__title">One-time invite link for {created.email}</p>
          <p className="form-hint">
            Refrisson does not send email. Share this link yourself. It is shown only once, and
            anyone who has it can create the invited account.
          </p>
          <div className="invite-link">
            <LiquidInput
              aria-label="Invite link"
              clearable={false}
              onClick={(event) => event.currentTarget.select()}
              onFocus={(event) => event.currentTarget.select()}
              onValueChange={() => undefined}
              readOnly
              type="text"
              value={created.url}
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
          {copyStatus ? (
            <p className="form-hint" role="status">
              {copyStatus}
            </p>
          ) : null}
          <div className="panel__actions">
            <button
              type="button"
              className="button button--quiet button--compact"
              onClick={dismissCreated}
            >
              Dismiss link
            </button>
          </div>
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
                    <span
                      className={`settings-badge invite-status-badge ${
                        inviteState(invite) === "Open" ? "bg-emerald-600" : "bg-neutral-600"
                      }`}
                    >
                      {inviteState(invite)}
                    </span>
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
    </section>
  );
}
