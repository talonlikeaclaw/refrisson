import type {
  Note,
  NoteEpistemic,
  NoteStatus,
  PendingProposalItem,
  PendingProposalKind,
} from "@refrisson/shared";
import type { Dispatch, SetStateAction } from "react";
import { parseNoteTags } from "../../lib/chat";
import {
  noteEpistemicLabels,
  noteEpistemicValues,
  noteProposalContentChanged,
  noteStatusLabels,
  noteStatusValues,
  reviewByFromDateInput,
  reviewDateInputValue,
  withLiveNoteDefaults,
} from "../../lib/noteProposal";
import { AlertIcon, CheckIcon } from "../Icons";
import { GlassSelect } from "../liquid-glass/glass-select";
import { ReviewDateField } from "../ReviewDateField";
import { TextDiff } from "../TextDiff";
import { actionLabel, shortExcerpt } from "./proposalShared";
import type { NoteDraft } from "./useProposalQueue";

export interface NoteProposalRowProps {
  item: Extract<PendingProposalItem, { kind: "note" }>;
  noteDrafts: Record<string, NoteDraft>;
  setNoteDrafts: Dispatch<SetStateAction<Record<string, NoteDraft>>>;
  liveNotes: Record<string, Note | null>;
  rowErrors: Record<string, string>;
  busy: "accept" | "dismiss" | null;
  confirmOnly: (kind: PendingProposalKind, id: string, type: "accept" | "dismiss") => void;
}

export function NoteProposalRow({
  item,
  noteDrafts,
  setNoteDrafts,
  liveNotes,
  rowErrors,
  busy,
  confirmOnly,
}: NoteProposalRowProps) {
  const proposal = item.proposal;
  const draft = noteDrafts[proposal.id];
  if (!draft) return null;
  const targetNoteId = proposal.targetNoteId;
  const live = targetNoteId ? (liveNotes[targetNoteId] ?? null) : null;
  const liveKnown = targetNoteId ? Object.hasOwn(liveNotes, targetNoteId) : true;
  const effectiveDraft = live ? withLiveNoteDefaults(proposal, draft, live) : draft;
  const noteContext = shortExcerpt(
    proposal.action === "create"
      ? proposal.title
      : (proposal.targetTitle ?? live?.title ?? proposal.title),
  );
  const showTitle = noteProposalContentChanged(proposal, "title");
  const showTags = noteProposalContentChanged(proposal, "tags");
  const showBody = noteProposalContentChanged(proposal, "body");
  const draftTitle = draft.title.trim().replace(/\s+/g, " ");
  const draftTagsText = parseNoteTags(draft.tags).join(", ");
  const liveTagsText = live?.tags.join(", ") ?? "";
  const hasTitleDiff = showTitle && live !== null && live.title !== draftTitle;
  const hasTagsDiff = showTags && live !== null && liveTagsText !== draftTagsText;
  const hasBodyDiff = showBody && live !== null && live.body !== draft.body;
  const hasContentFields = showTitle || showTags || showBody;
  return (
    <li
      key={proposal.id}
      className="proposal-review-item"
      data-proposal-id={proposal.id}
      data-proposal-kind="note"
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
            setNoteDrafts((current) => ({
              ...current,
              [proposal.id]: { ...draft, selected: event.target.checked },
            }))
          }
          disabled={busy !== null}
        />
        <span>
          <strong>{actionLabel(proposal.action)} note</strong>
          {" · "}
          {noteContext}
        </span>
      </label>
      {proposal.reason ? <p className="memory-proposal__reason">{proposal.reason}</p> : null}
      {proposal.action === "delete" ? (
        <div className="proposal-diff">
          <span className="memory-proposal__label">Will be deleted</span>
          {live ? (
            <>
              <p className="memory-proposal__reason">
                <strong>{live.title}</strong>
              </p>
              {live.tags.length > 0 ? (
                <p className="memory-proposal__reason">Tags: {live.tags.join(", ")}</p>
              ) : null}
              {live.body.trim().length > 0 ? (
                <section className="text-diff text-diff--lines" aria-label="Note body to delete">
                  <span className="text-diff__line">{live.body}</span>
                </section>
              ) : null}
            </>
          ) : liveKnown ? (
            <>
              <p className="memory-proposal__reason">
                <strong>{proposal.targetTitle ?? "This note"}</strong>
              </p>
              <p className="memory-proposal__reason">
                Could not load the current note. It may have changed or been deleted.
              </p>
            </>
          ) : (
            <p className="memory-proposal__reason">Loading current note…</p>
          )}
        </div>
      ) : (
        <>
          {proposal.action === "update" ? (
            <div className="proposal-diff">
              <span className="memory-proposal__label">Changes</span>
              {live ? (
                hasContentFields ? (
                  hasTitleDiff || hasTagsDiff || hasBodyDiff ? (
                    <>
                      {hasTitleDiff ? (
                        <div className="proposal-diff__row">
                          <span className="proposal-diff__label">Title</span>
                          <TextDiff
                            before={live.title}
                            after={draftTitle}
                            label="Title changes"
                            mode="words"
                          />
                        </div>
                      ) : null}
                      {hasTagsDiff ? (
                        <div className="proposal-diff__row">
                          <span className="proposal-diff__label">Tags</span>
                          <TextDiff
                            before={liveTagsText}
                            after={draftTagsText}
                            label="Tag changes"
                            mode="words"
                          />
                        </div>
                      ) : null}
                      {hasBodyDiff ? (
                        <div className="proposal-diff__row">
                          <span className="proposal-diff__label">Body</span>
                          <TextDiff
                            before={live.body}
                            after={draft.body}
                            label="Body changes"
                            mode="lines"
                          />
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <p className="memory-proposal__reason">No content changes yet.</p>
                  )
                ) : (
                  <p className="memory-proposal__reason">Content stays the same.</p>
                )
              ) : liveKnown ? (
                <p className="memory-proposal__reason">
                  Could not load the current note for comparison.
                </p>
              ) : (
                <p className="memory-proposal__reason">Loading current note…</p>
              )}
            </div>
          ) : null}
          {showTitle ? (
            <>
              <label
                className="memory-proposal__label"
                htmlFor={`proposal-note-title-${proposal.id}`}
              >
                Title<span className="sr-only"> ({noteContext})</span>
              </label>
              <input
                id={`proposal-note-title-${proposal.id}`}
                className="note-field__input"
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
            </>
          ) : null}
          {showTags ? (
            <>
              <label
                className="memory-proposal__label"
                htmlFor={`proposal-note-tags-${proposal.id}`}
              >
                Tags<span className="sr-only"> ({noteContext})</span>
              </label>
              <input
                id={`proposal-note-tags-${proposal.id}`}
                className="note-field__input"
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
            </>
          ) : null}
          {showBody ? (
            <>
              <label
                className="memory-proposal__label"
                htmlFor={`proposal-note-body-${proposal.id}`}
              >
                Body<span className="sr-only"> ({noteContext})</span>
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
            </>
          ) : null}
          <GlassSelect
            className="w-full"
            tempo="quick"
            disabled={busy !== null}
            label={
              <span className="memory-proposal__label">
                Status<span className="sr-only"> ({noteContext})</span>
              </span>
            }
            onValueChange={(value) => {
              if (!value) return;
              setNoteDrafts((current) => ({
                ...current,
                [proposal.id]: {
                  ...draft,
                  status: value as NoteStatus,
                  touched: { ...draft.touched, status: true },
                },
              }));
            }}
            options={noteStatusValues.map((value) => ({
              value,
              label: noteStatusLabels[value],
            }))}
            value={effectiveDraft.status}
          />
          <GlassSelect
            className="w-full"
            tempo="quick"
            disabled={busy !== null}
            label={
              <span className="memory-proposal__label">
                Evidence<span className="sr-only"> ({noteContext})</span>
              </span>
            }
            onValueChange={(value) =>
              setNoteDrafts((current) => ({
                ...current,
                [proposal.id]: {
                  ...draft,
                  epistemic: value && value !== "none" ? (value as NoteEpistemic) : null,
                  touched: { ...draft.touched, epistemic: true },
                },
              }))
            }
            options={[
              { value: "none", label: "Not specified" },
              ...noteEpistemicValues.map((value) => ({
                value,
                label: noteEpistemicLabels[value],
              })),
            ]}
            value={effectiveDraft.epistemic ?? "none"}
          />
          <div className="note-field">
            <span
              className="memory-proposal__label"
              id={`proposal-note-review-date-label-${proposal.id}`}
            >
              Review by<span className="sr-only"> ({noteContext})</span>
            </span>
            <ReviewDateField
              labelledBy={`proposal-note-review-date-label-${proposal.id}`}
              disabled={busy !== null}
              onChange={(value) =>
                setNoteDrafts((current) => ({
                  ...current,
                  [proposal.id]: {
                    ...draft,
                    reviewBy: reviewByFromDateInput(value),
                    touched: { ...draft.touched, reviewBy: true },
                  },
                }))
              }
              value={reviewDateInputValue(effectiveDraft.reviewBy)}
            />
          </div>
        </>
      )}
      <div className="memory-actions proposal-review-item__actions">
        <button
          type="button"
          className="button button--primary button--compact"
          disabled={busy !== null}
          aria-label={`Confirm this note proposal: ${noteContext}`}
          onClick={() => confirmOnly("note", proposal.id, "accept")}
        >
          <CheckIcon />
          <span>Confirm</span>
        </button>
        <button
          type="button"
          className="button button--danger button--compact"
          disabled={busy !== null}
          aria-label={`Dismiss this note proposal: ${noteContext}`}
          onClick={() => confirmOnly("note", proposal.id, "dismiss")}
        >
          <span>Dismiss</span>
        </button>
      </div>
    </li>
  );
}
