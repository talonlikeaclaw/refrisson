import type { PendingProposalItem, PendingProposalKind } from "@refrisson/shared";
import type { Dispatch, SetStateAction } from "react";
import { AlertIcon, CheckIcon } from "../Icons";
import { TextDiff } from "../TextDiff";
import { actionLabel, shortExcerpt } from "./proposalShared";
import type { MemoryDraft } from "./useProposalQueue";

export interface MemoryProposalRowProps {
  item: Extract<PendingProposalItem, { kind: "memory" }>;
  memoryDrafts: Record<string, MemoryDraft>;
  setMemoryDrafts: Dispatch<SetStateAction<Record<string, MemoryDraft>>>;
  rowErrors: Record<string, string>;
  busy: "accept" | "dismiss" | null;
  confirmOnly: (kind: PendingProposalKind, id: string, type: "accept" | "dismiss") => void;
}

export function MemoryProposalRow({
  item,
  memoryDrafts,
  setMemoryDrafts,
  rowErrors,
  busy,
  confirmOnly,
}: MemoryProposalRowProps) {
  const proposal = item.proposal;
  const draft = memoryDrafts[proposal.id];
  if (!draft) return null;
  const memoryContext = shortExcerpt(
    proposal.action === "create" ? proposal.text : (proposal.previousText ?? proposal.text),
  );
  return (
    <li
      key={proposal.id}
      className="proposal-review-item"
      data-proposal-id={proposal.id}
      data-proposal-kind="memory"
      tabIndex={-1}
    >
      {rowErrors[proposal.id] ? (
        <p className="memory-feedback memory-feedback--error" role="alert">
          <AlertIcon />
          <span>{rowErrors[proposal.id]}</span>
        </p>
      ) : null}
      <label className="proposal-review-item__select">
        <input
          type="checkbox"
          checked={draft.selected}
          onChange={(event) =>
            setMemoryDrafts((current) => ({
              ...current,
              [proposal.id]: { ...draft, selected: event.target.checked },
            }))
          }
          disabled={busy !== null}
        />
        <span>
          <strong>{actionLabel(proposal.action)} memory</strong>
          {" · "}
          {memoryContext}
        </span>
      </label>
      {proposal.reason ? <p className="memory-proposal__reason">{proposal.reason}</p> : null}
      {proposal.action === "delete" ? (
        <div className="proposal-diff">
          <span className="memory-proposal__label">Will be deleted</span>
          <p className="memory-proposal__reason">{proposal.previousText ?? proposal.text}</p>
        </div>
      ) : (
        <>
          {proposal.previousText &&
          (proposal.action === "update" || proposal.action === "merge") ? (
            <div className="proposal-diff">
              <span className="memory-proposal__label">
                {proposal.action === "merge"
                  ? "Current memory and merged result"
                  : "Current and proposed"}
              </span>
              {draft.text.trim() === proposal.previousText.trim() ? (
                <p className="memory-proposal__reason">No changes yet.</p>
              ) : (
                <TextDiff
                  before={proposal.previousText}
                  after={draft.text}
                  label={proposal.action === "merge" ? "Merged memory changes" : "Memory changes"}
                  mode="words"
                />
              )}
            </div>
          ) : null}
          <label className="memory-proposal__label" htmlFor={`proposal-memory-${proposal.id}`}>
            Proposed text ({memoryContext})
          </label>
          <textarea
            id={`proposal-memory-${proposal.id}`}
            className="memory-proposal__input"
            value={draft.text}
            rows={2}
            maxLength={2000}
            onChange={(event) =>
              setMemoryDrafts((current) => ({
                ...current,
                [proposal.id]: { ...draft, text: event.target.value },
              }))
            }
            disabled={busy !== null}
          />
        </>
      )}
      <div className="memory-actions proposal-review-item__actions">
        <button
          type="button"
          className="button button--primary button--compact"
          disabled={busy !== null}
          aria-label={`Confirm this memory proposal: ${memoryContext}`}
          onClick={() => confirmOnly("memory", proposal.id, "accept")}
        >
          <CheckIcon />
          <span>Confirm</span>
        </button>
        <button
          type="button"
          className="button button--danger button--compact"
          disabled={busy !== null}
          aria-label={`Dismiss this memory proposal: ${memoryContext}`}
          onClick={() => confirmOnly("memory", proposal.id, "dismiss")}
        >
          <span>Dismiss</span>
        </button>
      </div>
    </li>
  );
}
