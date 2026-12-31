import type { MemoryProposal } from "@refrisson/shared";
import { proposalReviewPath } from "@refrisson/shared";
import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertIcon } from "../Icons";
import { TextDiff } from "../TextDiff";
export function MemoryProposalCard({
  proposal,
  onAccept,
  onDismiss,
}: {
  proposal: MemoryProposal;
  onAccept: (text: string) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const [text, setText] = useState(proposal.text);
  const [busy, setBusy] = useState<"save" | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      await onAccept(text.trim());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this memory.");
      setBusy(null);
    }
  }

  async function dismiss() {
    if (busy) return;
    setBusy("dismiss");
    setError(null);
    try {
      await onDismiss();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not dismiss this proposal.");
      setBusy(null);
    }
  }

  const isDelete = proposal.action === "delete";
  const isUpdate = proposal.action === "update";
  const isMerge = proposal.action === "merge";
  const actionLabel = isDelete
    ? "Delete this memory?"
    : isMerge
      ? "Merge these memories?"
      : isUpdate
        ? "Update this memory?"
        : "Save this as a memory?";
  return (
    <div className="memory-proposal memory-proposal--auto" data-proposal-id={proposal.id}>
      <p className="memory-proposal__label">{actionLabel}</p>
      {proposal.reason ? <p className="memory-proposal__reason">{proposal.reason}</p> : null}
      <Link className="proposal-review-link" to={proposalReviewPath("memory", proposal.id)}>
        Review in Proposals
      </Link>
      {(isUpdate || isMerge) && proposal.previousText ? (
        proposal.previousText.trim() === text.trim() ? (
          <p className="memory-proposal__reason">No changes yet.</p>
        ) : (
          <div className="proposal-diff">
            <span className="memory-proposal__label">{isMerge ? "Merged result" : "Changes"}</span>
            <TextDiff
              before={proposal.previousText}
              after={text.trim()}
              label={isMerge ? "Merged memory changes" : "Memory changes"}
              mode="words"
            />
          </div>
        )
      ) : null}
      {isDelete ? (
        <p className="memory-proposal__reason">{proposal.text}</p>
      ) : (
        <textarea
          className="memory-proposal__input"
          aria-label="Proposed memory text"
          value={text}
          rows={2}
          maxLength={500}
          onChange={(event) => setText(event.target.value)}
          disabled={busy !== null}
        />
      )}
      {error ? (
        <p className="memory-proposal__error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}
      <div className="memory-proposal__actions">
        <button
          type="button"
          className="button button--compact"
          onClick={() => void dismiss()}
          disabled={busy !== null}
        >
          Dismiss
        </button>
        <button
          type="button"
          className={`button ${isDelete ? "button--danger" : "button--primary"} button--compact`}
          onClick={() => void save()}
          disabled={busy !== null || (!isDelete && text.trim().length === 0)}
        >
          {busy === "save"
            ? isDelete
              ? "Deleting…"
              : isMerge
                ? "Merging…"
                : "Saving…"
            : isDelete
              ? "Delete memory"
              : isMerge
                ? "Merge memories"
                : isUpdate
                  ? "Update memory"
                  : "Save memory"}
        </button>
      </div>
    </div>
  );
}
