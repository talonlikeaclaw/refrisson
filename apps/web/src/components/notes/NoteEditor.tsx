import type {
  Note,
  NoteEpistemic,
  NoteLinkOccurrence,
  NoteLinkTarget,
  NoteRelatedSuggestion,
  NoteStatus,
} from "@refrisson/shared";
import { NOTE_BODY_MAX_CHARS } from "@refrisson/shared";
import type { Dispatch, FormEvent, RefObject, SetStateAction } from "react";
import { formatMemoryDate } from "../../lib/chat";
import { AlertIcon, ChevronIcon, ExternalLinkIcon, NotesIcon } from "../Icons";
import { LiquidInput } from "../LiquidControls";
import { GlassSelect } from "../liquid-glass/glass-select";
import { NotePreview } from "../NotePreview";
import { ReviewDateField } from "../ReviewDateField";
import {
  captureSourceLabel,
  epistemicLabels,
  epistemicValues,
  statusLabels,
  statusValues,
} from "./noteLabels";

export interface NoteEditorProps {
  editorPaneRef: RefObject<HTMLElement | null>;
  editorHeadingRef: RefObject<HTMLHeadingElement | null>;
  creating: boolean;
  activeNote: Note | null;
  noteLoading: boolean;
  noteError: string | null;
  setNoteReloadKey: Dispatch<SetStateAction<number>>;
  handleSave: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  title: string;
  setTitle: Dispatch<SetStateAction<string>>;
  tagsInput: string;
  setTagsInput: Dispatch<SetStateAction<string>>;
  body: string;
  setBody: Dispatch<SetStateAction<string>>;
  bodyOpen: boolean;
  setBodyOpen: Dispatch<SetStateAction<boolean>>;
  saving: boolean;
  deleting: boolean;
  status: NoteStatus;
  setStatus: Dispatch<SetStateAction<NoteStatus>>;
  epistemic: NoteEpistemic | "";
  setEpistemic: Dispatch<SetStateAction<NoteEpistemic | "">>;
  reviewDate: string;
  setReviewDate: Dispatch<SetStateAction<string>>;
  noteActionError: string | null;
  relatedNotes: readonly NoteRelatedSuggestion[];
  relatedLinks: readonly NoteLinkOccurrence[];
  relatedError: string | null;
  backlinks: readonly NoteLinkTarget[];
  onRetryRelated: () => void;
  onInsertRelatedLink: (suggestion: NoteRelatedSuggestion) => void;
  onOpenLinkedNote: (ref: NoteLinkTarget) => void;
  onBodyEditorDone: () => void;
}

export function NoteEditor(props: NoteEditorProps) {
  const {
    editorPaneRef,
    editorHeadingRef,
    creating,
    activeNote,
    noteLoading,
    noteError,
    setNoteReloadKey,
    handleSave,
    title,
    setTitle,
    tagsInput,
    setTagsInput,
    body,
    setBody,
    bodyOpen,
    setBodyOpen,
    saving,
    deleting,
    status,
    setStatus,
    epistemic,
    setEpistemic,
    reviewDate,
    setReviewDate,
    noteActionError,
    relatedNotes,
    relatedLinks,
    relatedError,
    backlinks,
    onRetryRelated,
    onInsertRelatedLink,
    onOpenLinkedNote,
    onBodyEditorDone,
  } = props;
  return (
    <section
      ref={editorPaneRef}
      className="panel note-editor-pane"
      aria-labelledby="note-editor-title"
    >
      <div className="note-editor__head">
        <div className="note-editor__heading">
          <span className="panel__icon" aria-hidden="true">
            <NotesIcon />
          </span>
          <div>
            <h2 id="note-editor-title" ref={editorHeadingRef} tabIndex={-1}>
              {creating ? "New note" : "Edit note"}
            </h2>
            {!creating && activeNote ? (
              <p className="note-editor__meta">
                Updated{" "}
                <time dateTime={activeNote.updatedAt}>
                  {formatMemoryDate(activeNote.updatedAt)}
                </time>
              </p>
            ) : null}
            {!creating && activeNote?.sourceUrl ? (
              <p className="note-editor__source">
                <ExternalLinkIcon />
                <a href={activeNote.sourceUrl} target="_blank" rel="noreferrer noopener">
                  {captureSourceLabel(activeNote.sourceUrl)}
                </a>
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {noteLoading ? (
        <div className="note-editor__loading" role="status" aria-label="Loading note">
          <span className="skeleton skeleton--short" />
          <span className="skeleton skeleton--bubble" />
        </div>
      ) : noteError ? (
        <div className="settings-inline-error" role="alert">
          <p className="form-error">
            <AlertIcon />
            <span>{noteError}</span>
          </p>
          <div className="panel__actions">
            <button
              type="button"
              className="button button--primary button--compact"
              onClick={() => setNoteReloadKey((current) => current + 1)}
            >
              Try again
            </button>
          </div>
        </div>
      ) : (
        <form
          id="note-editor-form"
          className="note-editor__form"
          onSubmit={(event) => void handleSave(event)}
        >
          <div className="note-field">
            <label className="note-field__label" htmlFor="note-title-input">
              Note title
            </label>
            <LiquidInput
              clearLabel="Clear note title"
              disabled={saving || deleting}
              id="note-title-input"
              maxLength={200}
              onValueChange={setTitle}
              required
              type="text"
              value={title}
            />
          </div>
          <div className="note-field">
            <label className="note-field__label" htmlFor="note-tags-input">
              Tags
            </label>
            <LiquidInput
              aria-describedby="note-tags-hint"
              clearLabel="Clear note tags"
              disabled={saving || deleting}
              id="note-tags-input"
              onValueChange={setTagsInput}
              placeholder="garden, home"
              type="text"
              value={tagsInput}
            />
            <p id="note-tags-hint" className="note-field__hint">
              Separate tags with commas.
            </p>
          </div>
          {body.trim().length > 0 ? (
            <section className="note-field" aria-label="Note preview">
              <span className="note-field__label">Preview</span>
              <NotePreview content={body} links={relatedLinks} />
              {relatedLinks.some((link) => link.issue !== null) ? (
                <ul className="note-field__hint" aria-label="Links that need attention">
                  {[
                    ...new Map(
                      relatedLinks
                        .filter((link) => link.issue !== null)
                        .map((link) => [`${link.issue}:${link.title.toLowerCase()}`, link]),
                    ).values(),
                  ].map((link) => (
                    <li key={`${link.issue}-${link.title}`}>
                      [[{link.title}]] —{" "}
                      {link.issue === "ambiguous"
                        ? "Title matches more than one note."
                        : "No note has this title."}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
          <div className="note-field">
            <details
              className="note-disclosure note-body-disclosure"
              open={bodyOpen}
              onToggle={(event) => {
                setBodyOpen(event.currentTarget.open);
                if (!event.currentTarget.open) onBodyEditorDone();
              }}
            >
              <summary className="note-disclosure__summary">
                <span className="note-field__label">Note body</span>
                <ChevronIcon className="note-disclosure__chevron" />
              </summary>
              <div className="note-disclosure__body">
                <label className="sr-only" htmlFor="note-body-input">
                  Note body
                </label>
                <textarea
                  id="note-body-input"
                  className="note-field__textarea"
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  onBlur={() => onBodyEditorDone()}
                  placeholder="Write Markdown..."
                  maxLength={NOTE_BODY_MAX_CHARS}
                  rows={12}
                  disabled={saving || deleting}
                />
              </div>
            </details>
          </div>
          <section className="note-field" aria-label="Related notes">
            <span className="note-field__label">Related notes</span>
            {relatedError ? (
              <p className="note-feedback note-feedback--error" role="alert">
                <AlertIcon />
                <span>{relatedError}</span>{" "}
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={onRetryRelated}
                >
                  Retry
                </button>
              </p>
            ) : relatedNotes.length === 0 ? (
              <p className="note-field__hint">No related notes.</p>
            ) : (
              <ul className="related-notes-list">
                {relatedNotes.map((suggestion) => (
                  <li key={suggestion.id}>
                    <span>
                      <strong>{suggestion.title}</strong> ·{" "}
                      {suggestion.reason === "shared-tags" ? "Shares tags" : "Similar content"}
                      {suggestion.tags.length > 0 ? ` (${suggestion.tags.join(", ")})` : ""}
                    </span>
                    <span className="memory-actions">
                      <button
                        type="button"
                        className="button button--quiet button--compact"
                        disabled={saving || deleting}
                        onClick={() =>
                          onOpenLinkedNote({ id: suggestion.id, title: suggestion.title })
                        }
                      >
                        Open note
                      </button>
                      <button
                        type="button"
                        className="button button--quiet button--compact"
                        disabled={saving || deleting || !suggestion.linkable}
                        title={
                          suggestion.linkable
                            ? undefined
                            : "Ambiguous title. Open the note to link it."
                        }
                        onClick={() => onInsertRelatedLink(suggestion)}
                      >
                        Insert link
                      </button>
                    </span>
                    {!suggestion.linkable ? (
                      <span className="note-field__hint">Ambiguous title. Link it manually.</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {activeNote && backlinks.length > 0 ? (
            <section className="note-field" aria-label="Linked from">
              <span className="note-field__label">Linked from</span>
              <ul className="related-notes-list">
                {backlinks.map((backlink) => (
                  <li key={backlink.id}>
                    <button
                      type="button"
                      className="button button--quiet button--compact"
                      disabled={saving || deleting}
                      onClick={() => onOpenLinkedNote(backlink)}
                    >
                      {backlink.title}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <GlassSelect
            className="w-full"
            tempo="quick"
            disabled={saving || deleting}
            label="Status"
            onValueChange={(value) => {
              if (value) setStatus(value as NoteStatus);
            }}
            options={statusValues.map((value) => ({ value, label: statusLabels[value] }))}
            value={status}
          />
          <p className="note-field__hint">
            The assistant can use active notes to answer you. It does not use archived notes.
          </p>
          <GlassSelect
            className="w-full"
            tempo="quick"
            disabled={saving || deleting}
            label="Evidence"
            onValueChange={(value) =>
              setEpistemic(value && value !== "none" ? (value as NoteEpistemic) : "")
            }
            options={[
              { value: "none", label: "Not specified" },
              ...epistemicValues.map((value) => ({
                value,
                label: epistemicLabels[value],
              })),
            ]}
            value={epistemic || "none"}
          />
          <div className="note-field">
            <span className="note-field__label" id="note-review-date-label">
              Review by
            </span>
            <ReviewDateField
              labelledBy="note-review-date-label"
              disabled={saving || deleting}
              onChange={setReviewDate}
              value={reviewDate}
            />
            <p className="note-field__hint">Optional. Leave empty to skip scheduling a review.</p>
          </div>
          {noteActionError ? (
            <p className="note-feedback note-feedback--error" role="alert">
              <AlertIcon />
              <span>{noteActionError}</span>
            </p>
          ) : null}
        </form>
      )}
    </section>
  );
}
