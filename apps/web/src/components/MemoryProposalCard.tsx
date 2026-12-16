import type { MemoryProposal } from "@refrisson/shared";
import { useState } from "react";
import { CheckIcon, EditIcon } from "./Icons";

type ProposalMode = "pending" | "editing" | "saved" | "dismissed";

export function MemoryProposalCard({ proposal }: { proposal: MemoryProposal }) {
  const [mode, setMode] = useState<ProposalMode>("pending");
  const [draft, setDraft] = useState(proposal.text);

  if (mode === "saved") {
    return (
      <div className="proposal-card proposal-card--settled" role="status">
        <p className="proposal-title">Saved to memory (demo)</p>
        <p className="proposal-text">{draft}</p>
        <div className="proposal-actions">
          <button type="button" className="button button--quiet" onClick={() => setMode("pending")}>
            Undo
          </button>
        </div>
      </div>
    );
  }

  if (mode === "dismissed") {
    return (
      <div className="proposal-card proposal-card--settled" role="status">
        <p className="proposal-title">Forgotten for this preview</p>
        <div className="proposal-actions">
          <button
            type="button"
            className="button button--quiet"
            onClick={() => {
              setDraft(proposal.text);
              setMode("pending");
            }}
          >
            Undo
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="proposal-card" aria-label="Memory proposal">
      <div className="proposal-head">
        <span className="proposal-label">Memory proposal</span>
      </div>

      {mode === "editing" ? (
        <>
          <label className="sr-only" htmlFor={`proposal-edit-${proposal.id}`}>
            Edit memory
          </label>
          <textarea
            id={`proposal-edit-${proposal.id}`}
            className="proposal-input"
            value={draft}
            rows={2}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="proposal-actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => setMode("saved")}
              disabled={draft.trim().length === 0}
            >
              Save
            </button>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => {
                setDraft(proposal.text);
                setMode("pending");
              }}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="proposal-text">{proposal.text}</p>
          {proposal.reason ? <p className="proposal-reason">{proposal.reason}</p> : null}
          <div className="proposal-actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => setMode("saved")}
            >
              <CheckIcon />
              <span>Confirm</span>
            </button>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => setMode("editing")}
            >
              <EditIcon />
              <span>Edit</span>
            </button>
            <button
              type="button"
              className="button button--danger"
              onClick={() => setMode("dismissed")}
            >
              Forget
            </button>
          </div>
        </>
      )}
    </section>
  );
}
