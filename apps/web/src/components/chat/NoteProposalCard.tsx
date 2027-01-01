import type {
  Note,
  NoteEpistemic,
  NoteProposal,
  NoteProposalAcceptInput,
  NoteStatus,
} from "@refrisson/shared";
import { proposalReviewPath } from "@refrisson/shared";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { parseNoteTags } from "../../lib/chat";
import {
  buildNoteProposalAcceptInput,
  initialNoteProposalDraft,
  type NoteProposalDraft,
  noteEpistemicLabels,
  noteEpistemicValues,
  noteProposalContentChanged,
  noteProposalRequiresBody,
  noteProposalRequiresTitle,
  noteStatusLabels,
  noteStatusValues,
  reviewByFromDateInput,
  reviewDateInputValue,
  withLiveNoteDefaults,
} from "../../lib/noteProposal";
import { getNote } from "../../lib/notesApi";
import { AlertIcon, ChevronIcon } from "../Icons";
import { GlassSelect } from "../liquid-glass/glass-select";
import { NotePreview } from "../NotePreview";
import { ReviewDateField } from "../ReviewDateField";
import { TextDiff } from "../TextDiff";
export function NoteProposalCard({
  proposal,
  onAccept,
  onDismiss,
}: {
  proposal: NoteProposal;
  onAccept: (input: NoteProposalAcceptInput) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<NoteProposalDraft>(() => initialNoteProposalDraft(proposal));
  const [bodyOpen, setBodyOpen] = useState(false);
  const [previousNote, setPreviousNote] = useState<Note | null>(null);
  const [previousLoading, setPreviousLoading] = useState(false);
  const [previousError, setPreviousError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (proposal.action !== "update" || !proposal.targetNoteId) return undefined;
    const controller = new AbortController();
    setPreviousLoading(true);
    setPreviousError(null);
    getNote(proposal.targetNoteId, controller.signal)
      .then((note) => {
        if (controller.signal.aborted) return;
        setPreviousNote(note);
        setDraft((current) => withLiveNoteDefaults(proposal, current, note));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setPreviousError("Could not load the current note for comparison.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviousLoading(false);
      });
    return () => controller.abort();
  }, [proposal.action, proposal.targetNoteId, proposal]);

  async function save() {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      await onAccept(buildNoteProposalAcceptInput(proposal, draft));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this note.");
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

  function updateDraft(patch: Partial<NoteProposalDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function touchMetadata(
    patch: Partial<NoteProposalDraft>,
    key: keyof NoteProposalDraft["touched"],
  ) {
    setDraft((current) => ({
      ...current,
      ...patch,
      touched: { ...current.touched, [key]: true },
    }));
  }

  const isDelete = proposal.action === "delete";
  const isUpdate = proposal.action === "update";
  const showTitle = noteProposalContentChanged(proposal, "title");
  const showBody = noteProposalContentChanged(proposal, "body");
  const showTags = noteProposalContentChanged(proposal, "tags");
  const titleRequired = noteProposalRequiresTitle(proposal);
  const bodyRequired = noteProposalRequiresBody(proposal);
  const actionLabel = isDelete
    ? "Delete this note?"
    : isUpdate
      ? "Update this note?"
      : "Save this as a note?";
  const draftTitle = draft.title.trim().replace(/\s+/g, " ");
  const parsedTags = parseNoteTags(draft.tags);
  const parsedTagsText = parsedTags.join(", ");
  const previousTagsText = previousNote?.tags.join(", ") ?? "";
  const hasTitleDiff = showTitle && previousNote !== null && previousNote.title !== draftTitle;
  const hasTagsDiff = showTags && previousNote !== null && previousTagsText !== parsedTagsText;
  const hasBodyDiff = showBody && previousNote !== null && previousNote.body !== draft.body;
  const canSave =
    isDelete ||
    ((!titleRequired || draftTitle.length > 0) && (!bodyRequired || draft.body.trim().length > 0));
  return (
    <div
      className="memory-proposal memory-proposal--auto note-capture"
      data-proposal-id={proposal.id}
    >
      <div className="memory-proposal__head">
        <p className="memory-proposal__label">{actionLabel}</p>
        <Link className="proposal-review-link" to={proposalReviewPath("note", proposal.id)}>
          Review in Proposals
        </Link>
      </div>
      {proposal.reason ? <p className="memory-proposal__reason">{proposal.reason}</p> : null}
      {isDelete ? (
        <>
          <p className="memory-proposal__reason">{proposal.title}</p>
          {proposal.body.trim().length > 0 ? <NotePreview content={proposal.body} /> : null}
        </>
      ) : (
        <>
          {isUpdate ? (
            <div className="proposal-diff">
              <span className="memory-proposal__label">Changes</span>
              {previousLoading ? (
                <p className="memory-proposal__reason">Loading current note…</p>
              ) : previousNote ? (
                hasTitleDiff || hasTagsDiff || hasBodyDiff ? (
                  <>
                    {hasTitleDiff ? (
                      <div className="proposal-diff__row">
                        <span className="proposal-diff__label">Title</span>
                        <TextDiff
                          before={previousNote.title}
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
                          before={previousTagsText}
                          after={parsedTagsText}
                          label="Tag changes"
                          mode="words"
                        />
                      </div>
                    ) : null}
                    {hasBodyDiff ? (
                      <div className="proposal-diff__row">
                        <span className="proposal-diff__label">Body</span>
                        <TextDiff
                          before={previousNote.body}
                          after={draft.body}
                          label="Body changes"
                          mode="lines"
                        />
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="memory-proposal__reason">No content changes.</p>
                )
              ) : previousError ? (
                <p className="memory-proposal__reason">{previousError}</p>
              ) : null}
            </div>
          ) : null}
          {showTitle ? (
            <div className="note-field">
              <label
                className="memory-proposal__label"
                htmlFor={`note-proposal-title-${proposal.id}`}
              >
                Note title
              </label>
              <input
                id={`note-proposal-title-${proposal.id}`}
                className="note-field__input"
                aria-label="Proposed note title"
                value={draft.title}
                onChange={(event) => updateDraft({ title: event.target.value })}
                maxLength={200}
                disabled={busy !== null}
              />
            </div>
          ) : null}
          {showTags ? (
            <div className="note-field">
              <label
                className="memory-proposal__label"
                htmlFor={`note-proposal-tags-${proposal.id}`}
              >
                Tags
              </label>
              <input
                id={`note-proposal-tags-${proposal.id}`}
                className="note-field__input"
                aria-label="Proposed note tags"
                value={draft.tags}
                onChange={(event) => updateDraft({ tags: event.target.value })}
                placeholder="garden, home"
                disabled={busy !== null}
              />
            </div>
          ) : null}
          {!isUpdate && showBody && draft.body.trim().length > 0 ? (
            <div className="note-field">
              <span className="memory-proposal__label">Preview</span>
              <NotePreview content={draft.body} />
            </div>
          ) : null}
          {showBody ? (
            <div className="note-field">
              <details
                className="note-disclosure note-body-disclosure"
                open={bodyOpen}
                onToggle={(event) => setBodyOpen(event.currentTarget.open)}
              >
                <summary className="note-disclosure__summary">
                  <span className="memory-proposal__label">Note body</span>
                  <ChevronIcon className="note-disclosure__chevron" />
                </summary>
                <div className="note-disclosure__body">
                  <label className="sr-only" htmlFor={`note-proposal-body-${proposal.id}`}>
                    Proposed note body
                  </label>
                  <textarea
                    id={`note-proposal-body-${proposal.id}`}
                    className="note-field__textarea note-capture__textarea"
                    aria-label="Proposed note body"
                    value={draft.body}
                    onChange={(event) => updateDraft({ body: event.target.value })}
                    maxLength={20_000}
                    rows={6}
                    disabled={busy !== null}
                  />
                </div>
              </details>
            </div>
          ) : null}
          <GlassSelect
            className="w-full"
            tempo="quick"
            disabled={busy !== null}
            label={<span className="memory-proposal__label">Status</span>}
            onValueChange={(value) => {
              if (value) touchMetadata({ status: value as NoteStatus }, "status");
            }}
            options={noteStatusValues.map((value) => ({ value, label: noteStatusLabels[value] }))}
            value={draft.status}
          />
          <GlassSelect
            className="w-full"
            tempo="quick"
            disabled={busy !== null}
            label={<span className="memory-proposal__label">Evidence</span>}
            onValueChange={(value) =>
              touchMetadata(
                { epistemic: value && value !== "none" ? (value as NoteEpistemic) : null },
                "epistemic",
              )
            }
            options={[
              { value: "none", label: "Not specified" },
              ...noteEpistemicValues.map((value) => ({
                value,
                label: noteEpistemicLabels[value],
              })),
            ]}
            value={draft.epistemic ?? "none"}
          />
          <div className="note-field">
            <span
              className="memory-proposal__label"
              id={`note-proposal-review-date-label-${proposal.id}`}
            >
              Review by
            </span>
            <ReviewDateField
              labelledBy={`note-proposal-review-date-label-${proposal.id}`}
              disabled={busy !== null}
              onChange={(value) =>
                touchMetadata({ reviewBy: reviewByFromDateInput(value) }, "reviewBy")
              }
              value={reviewDateInputValue(draft.reviewBy)}
            />
          </div>
        </>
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
          disabled={busy !== null || !canSave}
        >
          {busy === "save"
            ? isDelete
              ? "Deleting…"
              : "Saving…"
            : isDelete
              ? "Delete note"
              : isUpdate
                ? "Update note"
                : "Save note"}
        </button>
      </div>
    </div>
  );
}
