import { useState } from "react";
import { Link } from "react-router-dom";
import { notesInboxListPath, notesPanePath } from "../../lib/notesNavigation";
import { AlertIcon } from "../Icons";
import { InlineConfirm } from "../InlineConfirm";
import { NotePreview } from "../NotePreview";
import { useCaptureReview } from "../notes/useCaptureReview";
export function CaptureReviewCard({ inboxItemId }: { inboxItemId: string }) {
  const review = useCaptureReview(inboxItemId);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const { busy, error, item, status } = review;

  if (status === "not-found") {
    return (
      <div
        className="memory-proposal memory-proposal--auto capture-review"
        data-capture-id={inboxItemId}
      >
        <p className="memory-proposal__label">This capture is no longer in the Inbox.</p>
        <Link className="proposal-review-link" to={notesInboxListPath()}>
          Open captures
        </Link>
      </div>
    );
  }
  if (status === "promoted") {
    return (
      <div
        className="memory-proposal memory-proposal--auto capture-review"
        data-capture-id={inboxItemId}
      >
        <p className="memory-proposal__label">Capture moved to notes.</p>
        <Link
          className="proposal-review-link"
          to={
            review.promotedNote
              ? notesPanePath({ kind: "note", id: review.promotedNote.id })
              : "/notes"
          }
        >
          Open note
        </Link>
      </div>
    );
  }
  if (status === "discarded") {
    return (
      <div
        className="memory-proposal memory-proposal--auto capture-review"
        data-capture-id={inboxItemId}
      >
        <p className="memory-proposal__label">Capture discarded.</p>
      </div>
    );
  }
  return (
    <div
      className="memory-proposal memory-proposal--auto capture-review"
      data-capture-id={inboxItemId}
    >
      <p className="memory-proposal__label">Review this capture</p>
      {item?.sourceUrl ? (
        <p className="memory-proposal__reason">
          <a href={item.sourceUrl} target="_blank" rel="noreferrer noopener">
            {item.sourceUrl}
          </a>
        </p>
      ) : null}
      {status === "ready" && item ? (
        <>
          <input
            className="memory-proposal__input"
            aria-label="Capture title"
            value={review.title}
            maxLength={200}
            onChange={(event) => review.setTitle(event.target.value)}
            disabled={busy !== null}
          />
          <input
            className="memory-proposal__input"
            aria-label="Capture tags"
            value={review.tagsInput}
            placeholder="Tags (comma separated)"
            onChange={(event) => review.setTagsInput(event.target.value)}
            disabled={busy !== null}
          />
          <div className="capture-review__preview">
            <NotePreview content={item.body} />
          </div>
        </>
      ) : status === "loading" ? (
        <p className="memory-proposal__reason">Loading capture…</p>
      ) : null}
      {error ? (
        <p className="memory-proposal__error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}
      <div className="memory-proposal__actions">
        {confirmDiscard ? (
          <InlineConfirm
            message="Discard this capture? This cannot be undone."
            confirmLabel="Discard capture"
            slideInstruction="Slide to discard capture"
            busy={busy !== null}
            onConfirm={() => review.discard()}
            onCancel={() => setConfirmDiscard(false)}
          />
        ) : (
          <button
            type="button"
            className="button button--compact"
            onClick={() => setConfirmDiscard(true)}
            disabled={busy !== null || status !== "ready"}
          >
            Discard capture
          </button>
        )}
        <Link
          className="button button--compact"
          to={notesPanePath({ kind: "inbox", id: inboxItemId })}
        >
          Open in Notes
        </Link>
        {status === "error" ? (
          <button type="button" className="button button--compact" onClick={review.retry}>
            Try again
          </button>
        ) : (
          <button
            type="button"
            className="button button--primary button--compact"
            onClick={() => void review.move()}
            disabled={busy !== null || status !== "ready" || review.title.trim().length === 0}
          >
            {busy === "move" ? "Moving…" : "Move to note"}
          </button>
        )}
      </div>
    </div>
  );
}
