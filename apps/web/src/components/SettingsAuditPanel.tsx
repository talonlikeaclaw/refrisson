import type { AuditEvent } from "@refrisson/shared";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { formatDateTime } from "../lib/chat";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { listAuditEvents } from "../lib/settingsApi";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon, ChevronIcon, HistoryIcon } from "./Icons";

const actionLabels: Record<string, string> = {
  "auth.signin": "Signed in",
  "conversation.renamed": "Renamed a conversation",
  "credential.added": "Added a credential",
  "credential.replaced": "Replaced a credential",
  "credential.deleted": "Removed a credential",
  "credential.rotated": "Rotated a credential",
  "recovery.generated": "Generated recovery codes",
  "memory.proposed": "Proposed a memory",
  "memory.proposal_accepted": "Accepted a memory proposal",
  "memory.proposal_dismissed": "Dismissed a memory proposal",
  "memory.proposal_superseded": "Replaced a memory proposal",
  "memory.proposal_withdrawn": "Withdrew a memory proposal",
  "memory.proposal_auto_accepted": "Automatically saved a memory",
  "memory.proposal_auto_approval_started": "Automatic save needs checking",
  "memory.conflict_dismissed": "Dismissed a memory conflict",
  "memory.merged": "Merged memories",
  "memory.reviewed": "Reviewed a memory",
  "memory.edited": "Edited a memory",
  "memory.deleted": "Moved a memory to Deleted",
  "memory.restored": "Restored a memory",
  "memory.forgotten": "Forgot a memory",
  "memory.exported": "Exported memories",
  "memory.imported": "Imported memories",
  "note.proposed": "Proposed a note",
  "note.proposal_accepted": "Accepted a note proposal",
  "note.proposal_dismissed": "Dismissed a note proposal",
  "note.proposal_superseded": "Replaced a note proposal",
  "note.proposal_withdrawn": "Withdrew a note proposal",
  "note.proposal_auto_accepted": "Automatically saved a note",
  "note.proposal_auto_approval_started": "Automatic save needs checking",
  "note.capture_promoted": "Promoted a capture to a note",
  "note.capture_discarded": "Discarded a capture",
  "note.reviewed": "Reviewed a note",
  "note.contradiction_resolved": "Resolved a note contradiction",
  "web.sources_used": "Used web sources",
  "account.exported": "Exported account data",
  "account.imported": "Imported account data",
  "account.deleted": "Deleted account",
};

export function SettingsAuditPanel({
  active,
  refreshSignal,
}: {
  active: boolean;
  refreshSignal: number;
}) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [open, setOpen] = useState(false);
  const [automaticOnly, setAutomaticOnly] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: open, reloadKey, and refreshSignal trigger the request.
  useEffect(() => {
    if (!open || !active) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    listAuditEvents(50, controller.signal, automaticOnly ? "automatic-proposals" : undefined)
      .then((response) => {
        if (controller.signal.aborted) return;
        setEvents(response.events);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setLoadError(userErrorMessage(cause, "Could not load account activity."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, automaticOnly, open, reloadKey, refreshSignal]);

  return (
    <section className="panel" id="audit-log" aria-labelledby="audit-log-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <HistoryIcon />
        </span>
        <h3 id="audit-log-title">Audit log</h3>
        <button
          type="button"
          className="icon-button audit-log-toggle"
          aria-expanded={open}
          aria-controls="audit-log-body"
          aria-label={open ? "Collapse audit log" : "Expand audit log"}
          onClick={() => setOpen((current) => !current)}
        >
          <ChevronIcon className={`source-chevron${open ? " is-open" : ""}`} />
        </button>
      </div>
      {open ? (
        <div id="audit-log-body" className="audit-log__body">
          <p>Recent account activity. The log does not store memory text or credential secrets.</p>
          <div className="memory-actions">
            <button
              type="button"
              className="button button--quiet button--compact"
              aria-pressed={automaticOnly}
              onClick={() => setAutomaticOnly((current) => !current)}
            >
              Automatic saves only
            </button>
          </div>

          {loading ? (
            <div className="settings-loading" role="status" aria-label="Loading account activity">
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
          ) : events.length === 0 ? (
            <p className="settings-empty">No account activity recorded yet.</p>
          ) : (
            <ul className="settings-list audit-log__scroll" aria-label="Account activity events">
              {events.map((event) => {
                const provider = event.metadata.provider;
                const conversationId =
                  typeof event.metadata.conversationId === "string"
                    ? event.metadata.conversationId
                    : null;
                return (
                  <li key={event.id} className="settings-item">
                    <div className="settings-item__head">
                      <span className="settings-item__title">
                        {actionLabels[event.action] ?? "Account activity"}
                      </span>
                      <time className="audit-time" dateTime={event.createdAt}>
                        {formatDateTime(event.createdAt)}
                      </time>
                    </div>
                    {typeof provider === "string" && provider.length > 0 ? (
                      <p className="settings-item__meta">
                        <span>{provider}</span>
                      </p>
                    ) : null}
                    {conversationId ? (
                      <p className="settings-item__meta">
                        <Link to={`/?conversation=${encodeURIComponent(conversationId)}`}>
                          Open source chat
                        </Link>
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="audit-log__footer">
            <span className="settings-item__meta">
              {events.length > 0 ? `Latest ${events.length} events` : "No events"}
            </span>
            <button
              type="button"
              className="button button--quiet button--compact"
              onClick={() => setReloadKey((current) => current + 1)}
              disabled={loading}
            >
              Refresh
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
