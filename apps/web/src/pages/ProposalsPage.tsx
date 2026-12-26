import type { MemoryProposal, NoteProposal } from "@refrisson/shared";
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useState } from "react";
import { AlertIcon, CheckIcon } from "../components/Icons";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { parseNoteTags } from "../lib/chat";
import { ApiError } from "../lib/conversationApi";
import {
  acceptMemoryProposal,
  dismissMemoryProposal,
  listPendingMemoryProposals,
} from "../lib/memoryApi";
import { acceptNoteProposal, dismissNoteProposal, listPendingNoteProposals } from "../lib/notesApi";

interface MemoryDraft {
  selected: boolean;
  text: string;
}

interface NoteDraft {
  selected: boolean;
  title: string;
  body: string;
  tags: string;
}

function actionLabel(action: MemoryProposal["action"] | NoteProposal["action"]): string {
  if (action === "delete") return "Delete";
  if (action === "merge") return "Merge";
  if (action === "update") return "Update";
  return "Create";
}

export function ProposalsPage() {
  const refreshSignal = useAppRefreshSignal();
  const [memoryProposals, setMemoryProposals] = useState<MemoryProposal[]>([]);
  const [noteProposals, setNoteProposals] = useState<NoteProposal[]>([]);
  const [memoryDrafts, setMemoryDrafts] = useState<Record<string, MemoryDraft>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, NoteDraft>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"accept" | "dismiss" | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey and refreshSignal retry the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      listPendingMemoryProposals(controller.signal),
      listPendingNoteProposals(controller.signal),
    ])
      .then(([memory, note]) => {
        if (controller.signal.aborted) return;
        setMemoryProposals(memory.proposals);
        setNoteProposals(note.proposals);
        setMemoryDrafts(
          Object.fromEntries(
            memory.proposals.map((proposal) => [
              proposal.id,
              { selected: true, text: proposal.text },
            ]),
          ),
        );
        setNoteDrafts(
          Object.fromEntries(
            note.proposals.map((proposal) => [
              proposal.id,
              {
                selected: true,
                title: proposal.title,
                body: proposal.body,
                tags: proposal.tags.join(", "),
              },
            ]),
          ),
        );
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setError(cause instanceof Error ? cause.message : "Could not load pending proposals.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, refreshSignal]);

  const selectedMemory = memoryProposals.filter((proposal) => memoryDrafts[proposal.id]?.selected);
  const selectedNotes = noteProposals.filter((proposal) => noteDrafts[proposal.id]?.selected);
  const selectedCount = selectedMemory.length + selectedNotes.length;

  async function confirmSelected() {
    if (busy || selectedCount === 0) return;
    setBusy("accept");
    setActionError(null);
    let confirmed = 0;
    try {
      for (const proposal of selectedMemory) {
        const draft = memoryDrafts[proposal.id];
        const text = (draft?.text ?? proposal.text).trim();
        if (text.length === 0) throw new Error("Memory proposal text is empty.");
        await acceptMemoryProposal(
          proposal.id,
          proposal.action === "delete" ? proposal.text : text,
        );
        confirmed += 1;
      }
      for (const proposal of selectedNotes) {
        const draft = noteDrafts[proposal.id];
        const title = (draft?.title ?? proposal.title).trim();
        const body = draft?.body ?? proposal.body;
        if (title.length === 0) throw new Error("Note proposal title is empty.");
        await acceptNoteProposal(proposal.id, {
          title,
          body,
          tags: parseNoteTags(draft?.tags ?? proposal.tags.join(", ")),
        });
        confirmed += 1;
      }
      if (confirmed > 0) {
        toast.success(`Confirmed ${confirmed} proposal${confirmed === 1 ? "" : "s"}.`, {
          id: "proposals-status",
        });
      }
      setReloadKey((current) => current + 1);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setActionError(cause instanceof Error ? cause.message : "Could not confirm proposals.");
      setReloadKey((current) => current + 1);
    } finally {
      setBusy(null);
    }
  }

  async function dismissSelected() {
    if (busy || selectedCount === 0) return;
    setBusy("dismiss");
    setActionError(null);
    let dismissed = 0;
    try {
      for (const proposal of selectedMemory) {
        await dismissMemoryProposal(proposal.id);
        dismissed += 1;
      }
      for (const proposal of selectedNotes) {
        await dismissNoteProposal(proposal.id);
        dismissed += 1;
      }
      if (dismissed > 0) {
        toast.success(`Dismissed ${dismissed} proposal${dismissed === 1 ? "" : "s"}.`, {
          id: "proposals-status",
        });
      }
      setReloadKey((current) => current + 1);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setActionError(cause instanceof Error ? cause.message : "Could not dismiss proposals.");
      setReloadKey((current) => current + 1);
    } finally {
      setBusy(null);
    }
  }

  const total = memoryProposals.length + noteProposals.length;

  return (
    <div className="page-scroll">
      <div className="page-column">
        <p className="page-intro">
          Review pending memory and note proposals in one place. Edit any text before you confirm
          it. Dismissing a proposal does not change memory or notes.
        </p>

        {actionError ? (
          <p className="memory-feedback memory-feedback--error" role="alert">
            <AlertIcon />
            <span>{actionError}</span>
          </p>
        ) : null}

        {loading ? (
          <section className="panel" role="status" aria-label="Loading proposals">
            <span className="skeleton skeleton--short" />
            <span className="skeleton skeleton--bubble" />
          </section>
        ) : error ? (
          <section className="panel" role="alert">
            <div className="panel__head">
              <span className="panel__icon" aria-hidden="true">
                <AlertIcon />
              </span>
              <h2>Proposals could not load</h2>
            </div>
            <p>{error}</p>
            <div className="panel__actions">
              <button
                type="button"
                className="button button--primary button--compact"
                onClick={() => setReloadKey((current) => current + 1)}
              >
                Try again
              </button>
            </div>
          </section>
        ) : total === 0 ? (
          <section className="panel" aria-labelledby="proposals-empty-title">
            <h2 id="proposals-empty-title">No pending proposals</h2>
            <p>New memory and note proposals from chat appear here for review.</p>
          </section>
        ) : (
          <>
            <section className="panel proposals-bulk-bar" aria-label="Bulk proposal actions">
              <p>
                {selectedCount} of {total} selected
              </p>
              <div className="memory-actions">
                <button
                  type="button"
                  className="button button--primary button--compact"
                  onClick={() => void confirmSelected()}
                  disabled={busy !== null || selectedCount === 0}
                >
                  <CheckIcon />
                  <span>{busy === "accept" ? "Confirming…" : "Confirm selected"}</span>
                </button>
                <button
                  type="button"
                  className="button button--danger button--compact"
                  onClick={() => void dismissSelected()}
                  disabled={busy !== null || selectedCount === 0}
                >
                  <span>{busy === "dismiss" ? "Dismissing…" : "Dismiss selected"}</span>
                </button>
              </div>
            </section>

            {memoryProposals.length > 0 ? (
              <section className="panel" aria-labelledby="pending-memory-proposals-title">
                <div className="panel__head">
                  <span className="panel__icon" aria-hidden="true">
                    <CheckIcon />
                  </span>
                  <h2 id="pending-memory-proposals-title">
                    Memory proposals ({memoryProposals.length})
                  </h2>
                </div>
                <ul className="proposal-review-list">
                  {memoryProposals.map((proposal) => {
                    const draft = memoryDrafts[proposal.id];
                    if (!draft) return null;
                    return (
                      <li key={proposal.id} className="proposal-review-item">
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
                            {proposal.targetMemoryId ? ` · target ${proposal.targetMemoryId}` : ""}
                          </span>
                        </label>
                        {proposal.reason ? (
                          <p className="memory-proposal__reason">{proposal.reason}</p>
                        ) : null}
                        {proposal.previousText ? (
                          <p className="memory-proposal__reason">
                            Current: {proposal.previousText}
                          </p>
                        ) : null}
                        <label
                          className="memory-proposal__label"
                          htmlFor={`proposal-memory-${proposal.id}`}
                        >
                          Proposed text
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
                          disabled={busy !== null || proposal.action === "delete"}
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}

            {noteProposals.length > 0 ? (
              <section className="panel" aria-labelledby="pending-note-proposals-title">
                <div className="panel__head">
                  <span className="panel__icon" aria-hidden="true">
                    <CheckIcon />
                  </span>
                  <h2 id="pending-note-proposals-title">Note proposals ({noteProposals.length})</h2>
                </div>
                <ul className="proposal-review-list">
                  {noteProposals.map((proposal) => {
                    const draft = noteDrafts[proposal.id];
                    if (!draft) return null;
                    return (
                      <li key={proposal.id} className="proposal-review-item">
                        <label className="proposal-review-item__select">
                          <input
                            type="checkbox"
                            checked={draft.selected}
                            onChange={(event) =>
                              setNoteDrafts((current) => ({
                                ...current,
                                [proposal.id]: { ...draft, selected: event.target.checked },
                              }))
                            }
                            disabled={busy !== null}
                          />
                          <span>
                            <strong>{actionLabel(proposal.action)} note</strong>
                            {proposal.targetTitle || proposal.targetNoteId
                              ? ` · target ${proposal.targetTitle ?? proposal.targetNoteId}`
                              : ""}
                          </span>
                        </label>
                        {proposal.reason ? (
                          <p className="memory-proposal__reason">{proposal.reason}</p>
                        ) : null}
                        <label
                          className="memory-proposal__label"
                          htmlFor={`proposal-note-title-${proposal.id}`}
                        >
                          Title
                        </label>
                        <input
                          id={`proposal-note-title-${proposal.id}`}
                          className="glass-input"
                          value={draft.title}
                          maxLength={200}
                          onChange={(event) =>
                            setNoteDrafts((current) => ({
                              ...current,
                              [proposal.id]: { ...draft, title: event.target.value },
                            }))
                          }
                          disabled={busy !== null}
                        />
                        <label
                          className="memory-proposal__label"
                          htmlFor={`proposal-note-tags-${proposal.id}`}
                        >
                          Tags
                        </label>
                        <input
                          id={`proposal-note-tags-${proposal.id}`}
                          className="glass-input"
                          value={draft.tags}
                          placeholder="garden, home"
                          onChange={(event) =>
                            setNoteDrafts((current) => ({
                              ...current,
                              [proposal.id]: { ...draft, tags: event.target.value },
                            }))
                          }
                          disabled={busy !== null}
                        />
                        <label
                          className="memory-proposal__label"
                          htmlFor={`proposal-note-body-${proposal.id}`}
                        >
                          Body
                        </label>
                        <textarea
                          id={`proposal-note-body-${proposal.id}`}
                          className="memory-proposal__input"
                          value={draft.body}
                          rows={4}
                          onChange={(event) =>
                            setNoteDrafts((current) => ({
                              ...current,
                              [proposal.id]: { ...draft, body: event.target.value },
                            }))
                          }
                          disabled={busy !== null}
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
