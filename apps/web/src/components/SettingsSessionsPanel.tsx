import { useEffect, useState } from "react";
import { authClient } from "../lib/authClient";
import { formatDateTime } from "../lib/chat";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, CheckIcon, LockIcon } from "./Icons";
import { InlineConfirm } from "./InlineConfirm";

interface SessionItem {
  id: string;
  token: string;
  expiresAt?: string | Date;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  ipAddress?: string | null;
  userAgent?: string | null;
}

function deviceLabel(userAgent: string | null | undefined): string {
  if (!userAgent) return "Unknown device";
  const browser = /Firefox\//.test(userAgent)
    ? "Firefox"
    : /Edg\//.test(userAgent)
      ? "Edge"
      : /Chrome\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : "Browser";
  const platform = /iPhone|iPad/.test(userAgent)
    ? "iOS"
    : /Android/.test(userAgent)
      ? "Android"
      : /Macintosh/.test(userAgent)
        ? "macOS"
        : /Windows/.test(userAgent)
          ? "Windows"
          : /Linux/.test(userAgent)
            ? "Linux"
            : "Unknown platform";
  return `${browser} on ${platform}`;
}

function timestampLabel(value: string | Date | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : formatDateTime(date);
}

interface SessionGroup {
  key: string;
  label: string;
  ipAddress: string | null;
  sessions: SessionItem[];
  updatedAt: string | Date | undefined;
}

function groupSessions(sessions: readonly SessionItem[]): SessionGroup[] {
  const groups = new Map<string, SessionGroup>();
  for (const session of sessions) {
    const label = deviceLabel(session.userAgent);
    const ipAddress = session.ipAddress ?? null;
    const key = `${label}|${ipAddress ?? ""}`;
    const existing = groups.get(key);
    if (existing) {
      existing.sessions.push(session);
      if (
        new Date(session.updatedAt ?? session.createdAt ?? 0).getTime() >
        new Date(existing.updatedAt ?? 0).getTime()
      ) {
        existing.updatedAt = session.updatedAt ?? session.createdAt;
      }
      continue;
    }
    groups.set(key, {
      key,
      label,
      ipAddress,
      sessions: [session],
      updatedAt: session.updatedAt ?? session.createdAt,
    });
  }
  return [...groups.values()].sort(
    (left, right) =>
      new Date(right.updatedAt ?? 0).getTime() - new Date(left.updatedAt ?? 0).getTime(),
  );
}

export function SettingsSessionsPanel({
  active,
  refreshSignal,
}: {
  active: boolean;
  refreshSignal: number;
}) {
  const { data: current } = authClient.useSession();
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [confirmRevokeOthers, setConfirmRevokeOthers] = useState(false);
  const [feedback, setFeedback] = useState<{
    key: string;
    tone: "success" | "error";
    message: string;
  } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the list request.
  useEffect(() => {
    if (!active) return undefined;
    let ignore = false;
    setLoading(true);
    setLoadError(null);
    authClient
      .listSessions()
      .then((result) => {
        if (ignore) return;
        if (result.error) {
          if (redirectIfUnauthorized(result.error)) return;
          setLoadError(userErrorMessage(result.error, "Could not load sessions."));
          return;
        }
        const list = (result.data ?? []) as SessionItem[];
        setSessions(
          [...list].sort((left, right) => {
            const leftTime = new Date(left.updatedAt ?? left.createdAt ?? 0).getTime();
            const rightTime = new Date(right.updatedAt ?? right.createdAt ?? 0).getTime();
            return rightTime - leftTime;
          }),
        );
      })
      .catch((cause: unknown) => {
        if (!ignore) setLoadError(userErrorMessage(cause, "Could not load sessions."));
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [active, reloadKey, refreshSignal]);

  async function handleRevokeGroup(group: SessionGroup): Promise<void> {
    const targets = group.sessions.filter((session) => !isCurrent(session));
    if (targets.length === 0) return;
    setRevokingId(group.key);
    setFeedback(null);
    const revoked: SessionItem[] = [];
    let failure: unknown = null;
    try {
      for (const session of targets) {
        try {
          const result = await authClient.revokeSession({ token: session.token });
          if (result.error) {
            if (redirectIfUnauthorized(result.error)) return;
            failure = result.error;
            break;
          }
          revoked.push(session);
        } catch (cause) {
          failure = cause;
          break;
        }
      }
      if (revoked.length > 0) {
        const revokedIds = new Set(revoked.map((session) => session.id));
        setSessions((currentSessions) =>
          currentSessions.filter((item) => !revokedIds.has(item.id)),
        );
      }
      if (!failure) {
        setConfirmRevokeId(null);
        setFeedback({
          key: group.key,
          tone: "success",
          message:
            revoked.length === 1 ? "Session revoked." : `${revoked.length} sessions revoked.`,
        });
        return;
      }
      const detail = userErrorMessage(failure, "Try again.");
      const message =
        revoked.length > 0
          ? `${revoked.length} of ${targets.length} sessions were revoked. ${detail}`
          : userErrorMessage(failure, "Session could not be revoked. Try again.");
      setFeedback({ key: group.key, tone: "error", message });
      throw new Error(message);
    } finally {
      setRevokingId(null);
    }
  }

  async function handleRevokeOthers(): Promise<void> {
    setRevokingOthers(true);
    setFeedback(null);
    try {
      const result = await authClient.revokeOtherSessions();
      if (result.error) {
        if (redirectIfUnauthorized(result.error)) return;
        const message = userErrorMessage(result.error, "Other sessions could not be revoked.");
        setFeedback({ key: "others", tone: "error", message });
        throw new Error(message);
      }
      setConfirmRevokeOthers(false);
      setFeedback({ key: "others", tone: "success", message: "Other sessions revoked." });
      setReloadKey((current) => current + 1);
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      const message = userErrorMessage(cause, "Other sessions could not be revoked. Try again.");
      setFeedback({ key: "others", tone: "error", message });
      throw new Error(message);
    } finally {
      setRevokingOthers(false);
    }
  }

  function renderFeedback(key: string) {
    if (!feedback || feedback.key !== key) return null;
    return feedback.tone === "error" ? (
      <p className="form-error" role="alert">
        <AlertIcon />
        <span>{feedback.message}</span>
      </p>
    ) : (
      <p className="settings-feedback" role="status">
        <CheckIcon />
        <span>{feedback.message}</span>
      </p>
    );
  }

  const currentId = current?.session.id;
  const currentToken = (current?.session as { token?: string } | undefined)?.token;
  const isCurrent = (session: SessionItem) =>
    session.id === currentId || (currentToken !== undefined && session.token === currentToken);
  const groups = groupSessions(sessions);
  const otherCount = sessions.filter((session) => !isCurrent(session)).length;

  return (
    <section className="panel" id="sessions" aria-labelledby="sessions-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <LockIcon />
        </span>
        <h3 id="sessions-title">Sessions</h3>
      </div>
      <p>These browsers and devices can use your account. Revoke anything you do not recognize.</p>

      {loading ? (
        <div className="settings-loading" role="status" aria-label="Loading sessions">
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
            onClick={() => setReloadKey((currentKey) => currentKey + 1)}
          >
            Try again
          </button>
        </div>
      ) : sessions.length === 0 ? (
        <p className="settings-empty">No active sessions found.</p>
      ) : (
        <ul className="settings-list">
          {groups.map((group) => {
            const currentSession = group.sessions.some((session) => isCurrent(session));
            const otherSessions = group.sessions.filter((session) => !isCurrent(session));
            const lastSeen = timestampLabel(group.updatedAt);
            const revokeLabel = currentSession
              ? `Revoke ${otherSessions.length} other ${otherSessions.length === 1 ? "session" : "sessions"}`
              : otherSessions.length > 1
                ? `Revoke ${otherSessions.length} sessions`
                : "Revoke";
            return (
              <li key={group.key} className="settings-item">
                <div className="settings-item__head">
                  <span className="settings-item__title">{group.label}</span>
                  {currentSession ? <span className="settings-badge">This device</span> : null}
                </div>
                <p className="settings-item__meta">
                  {lastSeen ? (
                    <span>
                      Last active <time dateTime={String(group.updatedAt)}>{lastSeen}</time>
                    </span>
                  ) : null}
                  {group.ipAddress ? <span>{group.ipAddress}</span> : null}
                  {group.sessions.length > 1 ? <span>{group.sessions.length} sessions</span> : null}
                </p>
                {otherSessions.length > 0 ? (
                  <div className="settings-item__actions">
                    {confirmRevokeId === group.key ? (
                      <InlineConfirm
                        message={
                          currentSession
                            ? `Revoke ${otherSessions.length} other ${otherSessions.length === 1 ? "session" : "sessions"} for ${group.label}?`
                            : `Revoke ${otherSessions.length} ${otherSessions.length === 1 ? "session" : "sessions"} for ${group.label}?`
                        }
                        confirmLabel={otherSessions.length === 1 ? "Revoke" : "Revoke sessions"}
                        busy={revokingId === group.key}
                        onConfirm={() => handleRevokeGroup(group)}
                        onCancel={() => setConfirmRevokeId(null)}
                      />
                    ) : (
                      <button
                        type="button"
                        className="button button--danger button--compact"
                        onClick={() => {
                          setFeedback(null);
                          setConfirmRevokeId(group.key);
                        }}
                      >
                        {revokeLabel}
                      </button>
                    )}
                  </div>
                ) : null}
                {renderFeedback(group.key)}
              </li>
            );
          })}
        </ul>
      )}

      {otherCount > 0 ? (
        <>
          <div className="panel__actions">
            {confirmRevokeOthers ? (
              <InlineConfirm
                message={`Revoke ${otherCount} other ${otherCount === 1 ? "session" : "sessions"}?`}
                confirmLabel="Revoke others"
                busy={revokingOthers}
                onConfirm={() => handleRevokeOthers()}
                onCancel={() => setConfirmRevokeOthers(false)}
              />
            ) : (
              <button
                type="button"
                className="button button--quiet"
                onClick={() => {
                  setFeedback(null);
                  setConfirmRevokeOthers(true);
                }}
              >
                Revoke other sessions
              </button>
            )}
          </div>
          {renderFeedback("others")}
        </>
      ) : null}
    </section>
  );
}
