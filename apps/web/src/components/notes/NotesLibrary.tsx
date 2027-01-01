import type {
  NoteContradiction,
  NoteEpistemicFilter,
  NoteInboxSummary,
  NoteReviewResponse,
  NoteStatus,
  NoteSummary,
} from "@refrisson/shared";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { Link } from "react-router-dom";
import { formatMemoryDate } from "../../lib/chat";
import { formatReviewDate } from "../../lib/reviewDates";
import type { PendingProposalCount } from "../../lib/usePendingProposalCount";
import { AlertIcon, CheckIcon, HistoryIcon, NotesIcon, PlusIcon } from "../Icons";
import { InlineConfirm } from "../InlineConfirm";
import { LiquidButton, LiquidTabs } from "../LiquidControls";
import { GlassCounter } from "../liquid-glass/glass-counter";
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuLabel,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuTrigger,
} from "../liquid-glass/glass-menu";
import { GlassSearch } from "../liquid-glass/glass-search";
import { ReviewDisclosure } from "../ReviewDisclosure";
import {
  captureSourceLabel,
  epistemicLabels,
  evidenceFilterTabs,
  listTitle,
  statusLabels,
  statusTabs,
} from "./noteLabels";

const reviewKindLabels = {
  stale: "Review due",
  duplicate: "Duplicate",
  conflict: "Conflict",
  "broken-link": "Broken link",
} as const;

export interface NotesLibraryProps {
  notes: NoteSummary[];
  allTags: string[];
  searchResetKey: number;
  handleSearchChange: (next: string) => void;
  requestOpenNote: (note: NoteSummary, trigger?: HTMLElement | null) => void;
  statusFilter: NoteStatus | null;
  selectStatusFilter: (value: NoteStatus | null) => void;
  evidenceFilter: NoteEpistemicFilter | null;
  selectEvidenceFilter: (value: NoteEpistemicFilter | null) => void;
  tagFilter: string | null;
  selectTag: (tag: string | null) => void;
  inboxListView: boolean;
  jumpToHeading: (heading: HTMLElement | null) => void;
  inboxSectionHeadingRef: RefObject<HTMLHeadingElement | null>;
  onOpenInboxList: () => void;
  requestStartCreate: () => void;
  requestStartCapture: () => void;
  appliedQuery: string;
  targetedMaintenance: boolean;
  targetedContradictions: boolean;
  reviewsError: string | null;
  reviewsPending: boolean;
  reviewData: NoteReviewResponse | null;
  reviewOpen: boolean;
  toggleReviewOpen: () => void;
  refreshReviews: () => void;
  noteReviewDigest: ReactNode;
  contradictionsOpen: boolean;
  setContradictionsOpen: Dispatch<SetStateAction<boolean>>;
  contradictions: NoteContradiction[];
  reviewWorkingId: string | null;
  reviewActionError: { id: string; message: string } | null;
  setReviewActionError: Dispatch<SetStateAction<{ id: string; message: string } | null>>;
  archiveConfirm: { itemId: string; noteId: string } | null;
  setArchiveConfirm: Dispatch<SetStateAction<{ itemId: string; noteId: string } | null>>;
  handleReview: (note: NoteSummary, reviewId: string) => Promise<void>;
  handleResolveContradiction: (item: NoteContradiction, archiveNoteId?: string) => Promise<void>;
  pendingProposalCount: PendingProposalCount;
  notesProposalsReturnTo: string;
  error: string | null;
  setReloadKey: Dispatch<SetStateAction<number>>;
  loading: boolean;
  emptyTitle: string;
  emptyBody: string;
  filtered: boolean;
  clearFilters: () => void;
  creating: boolean;
  editingId: string | null;
  inboxEditingId: string | null;
  inboxItems: NoteInboxSummary[];
  inboxListError: string | null;
  inboxLoaded: boolean;
  refreshInbox: () => void;
  requestOpenInbox: (item: NoteInboxSummary, trigger?: HTMLElement | null) => void;
}

export function NotesLibrary(props: NotesLibraryProps) {
  const {
    notes,
    allTags,
    searchResetKey,
    handleSearchChange,
    requestOpenNote,
    statusFilter,
    selectStatusFilter,
    evidenceFilter,
    selectEvidenceFilter,
    tagFilter,
    selectTag,
    inboxListView,
    jumpToHeading,
    inboxSectionHeadingRef,
    onOpenInboxList,
    requestStartCreate,
    requestStartCapture,
    appliedQuery,
    targetedMaintenance,
    targetedContradictions,
    reviewsError,
    reviewsPending,
    reviewData,
    reviewOpen,
    toggleReviewOpen,
    refreshReviews,
    noteReviewDigest,
    contradictionsOpen,
    setContradictionsOpen,
    contradictions,
    reviewWorkingId,
    reviewActionError,
    setReviewActionError,
    archiveConfirm,
    setArchiveConfirm,
    handleReview,
    handleResolveContradiction,
    pendingProposalCount,
    notesProposalsReturnTo,
    error,
    setReloadKey,
    loading,
    emptyTitle,
    emptyBody,
    filtered,
    clearFilters,
    creating,
    editingId,
    inboxEditingId,
    inboxItems,
    inboxListError,
    inboxLoaded,
    refreshInbox,
    requestOpenInbox,
  } = props;
  return (
    <section className="notes-list-pane" aria-label="Notes list">
      <div className="notes-toolbar">
        <GlassSearch
          key={searchResetKey}
          className="notes-search-glass w-full"
          empty="No notes match this search."
          label="Search notes"
          layers={[
            {
              value: "notes",
              label: "Notes",
              icon: <NotesIcon />,
              items: notes.map((note) => ({
                value: note.id,
                label: note.title,
                description: note.excerpt ?? undefined,
              })),
            },
          ]}
          blur={8}
          onAction={(item) => {
            const note = notes.find((entry) => entry.id === item.value);
            if (note) requestOpenNote(note);
          }}
          onQueryChange={handleSearchChange}
          placeholder="Search notes"
        />
        <LiquidTabs
          aria-label="Note status"
          className="notes-status-filters tabs-equal"
          onValueChange={(value) => selectStatusFilter(value === "all" ? null : value)}
          options={statusTabs}
          size="lg"
          value={statusFilter ?? "all"}
        />
        <div className="notes-filter-menus">
          <GlassMenu tempo="quick">
            <GlassMenuTrigger className="notes-tag-filter notes-filter-menu-trigger">
              Evidence:{" "}
              {evidenceFilter === null
                ? "All"
                : evidenceFilter === "none"
                  ? "None"
                  : epistemicLabels[evidenceFilter]}
            </GlassMenuTrigger>
            <GlassMenuContent align="start" className="max-h-72 overflow-y-auto">
              <GlassMenuRadioGroup
                onValueChange={(value) =>
                  selectEvidenceFilter(value === "__all__" ? null : (value as NoteEpistemicFilter))
                }
                value={evidenceFilter ?? "__all__"}
              >
                <GlassMenuLabel>Filter by evidence</GlassMenuLabel>
                <GlassMenuRadioItem value="__all__">All evidence</GlassMenuRadioItem>
                {evidenceFilterTabs.map(({ value, label }) => (
                  <GlassMenuRadioItem key={value} value={value}>
                    {label}
                  </GlassMenuRadioItem>
                ))}
              </GlassMenuRadioGroup>
            </GlassMenuContent>
          </GlassMenu>
          {allTags.length > 0 ? (
            <GlassMenu tempo="quick">
              <GlassMenuTrigger className="notes-tag-filter notes-filter-menu-trigger">
                Tags: {tagFilter ?? "All"}
              </GlassMenuTrigger>
              <GlassMenuContent align="start" className="max-h-72 overflow-y-auto">
                <GlassMenuRadioGroup
                  onValueChange={(value) => selectTag(value === "__all__" ? null : value)}
                  value={tagFilter ?? "__all__"}
                >
                  <GlassMenuLabel>Filter by tag</GlassMenuLabel>
                  <GlassMenuRadioItem value="__all__">All tags</GlassMenuRadioItem>
                  {allTags.map((tag) => (
                    <GlassMenuRadioItem key={tag} value={tag}>
                      {tag}
                    </GlassMenuRadioItem>
                  ))}
                </GlassMenuRadioGroup>
              </GlassMenuContent>
            </GlassMenu>
          ) : null}
        </div>
        <div className="memory-actions">
          <button
            type="button"
            className="button button--quiet button--compact"
            onClick={() =>
              inboxListView ? jumpToHeading(inboxSectionHeadingRef.current) : onOpenInboxList()
            }
          >
            Captures to review
            {inboxListError ? "" : ` (${inboxItems.length})`}
          </button>
        </div>
        <div className="notes-toolbar__row">
          <LiquidButton
            id="notes-new-button"
            className="notes-new-button"
            icon={<PlusIcon />}
            onClick={() => requestStartCreate()}
            size="lg"
          >
            New note
          </LiquidButton>
          <LiquidButton
            id="notes-capture-button"
            className="notes-capture-button"
            icon={<NotesIcon />}
            onClick={() => requestStartCapture()}
            size="lg"
            variant="quiet"
          >
            Capture
          </LiquidButton>
          <Link className="button button--quiet notes-review-link" to="/review">
            Review
          </Link>
        </div>
      </div>
      <h2 id="notes-list-title" className="memory-list-title">
        {listTitle(appliedQuery, tagFilter, statusFilter, evidenceFilter)}
      </h2>
      {targetedMaintenance || reviewsError || (reviewData && reviewData.reviews.length > 0) ? (
        <ReviewDisclosure
          bodyId="note-review-body"
          titleId="note-review-title"
          title="Notes to review"
          toggleLabel="notes to review"
          icon={<HistoryIcon />}
          digest={noteReviewDigest}
          open={reviewOpen}
          onToggle={toggleReviewOpen}
          error={reviewsError}
          onRetry={refreshReviews}
        >
          {reviewData && reviewData.reviews.length === 0 ? (
            <p className="memory-review__empty">No notes to review.</p>
          ) : reviewData ? (
            <ul className="memory-review-list">
              {reviewData.reviews.map((review) => {
                const staleNote = review.kind === "stale" ? review.notes[0] : undefined;
                return (
                  <li
                    key={review.id}
                    className={`memory-review-item memory-review-item--${review.kind}`}
                  >
                    <span className="memory-review-kind">{reviewKindLabels[review.kind]}</span>
                    <p className="memory-review-item__summary">{review.summary}</p>
                    {review.reason ? (
                      <p className="memory-review-item__reason">
                        Why it was flagged: {review.reason}
                      </p>
                    ) : null}
                    {review.linkIssues && review.linkIssues.length > 0 ? (
                      <ul className="memory-review-item__reason" aria-label="Broken links">
                        {review.linkIssues.map((issue) => (
                          <li key={`${issue.issue}-${issue.title}`}>
                            [[{issue.title}]] —{" "}
                            {issue.issue === "ambiguous"
                              ? "Title matches more than one note."
                              : "No note has this title."}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="memory-review-item__memories">
                      {review.notes.map((note) => (
                        <div key={note.id} className="memory-review-item__memories">
                          <p className="memory-review-item__text">{note.title}</p>
                          <p className="memory-review-item__summary">
                            {note.excerpt || "Empty note"}
                          </p>
                          <div className="memory-actions">
                            <button
                              type="button"
                              className="button button--quiet button--compact"
                              aria-label={`Open note "${note.title}"`}
                              onClick={(event) => requestOpenNote(note, event.currentTarget)}
                            >
                              Open note
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    {staleNote ? (
                      <div className="memory-actions">
                        <button
                          type="button"
                          className="button button--primary button--compact"
                          aria-label={`Mark note reviewed "${staleNote.title}"`}
                          onClick={() => void handleReview(staleNote, review.id)}
                          disabled={reviewWorkingId === staleNote.id}
                        >
                          <CheckIcon />
                          <span>
                            {reviewWorkingId === staleNote.id ? "Saving…" : "Mark reviewed"}
                          </span>
                        </button>
                      </div>
                    ) : null}
                    {reviewActionError?.id === review.id ? (
                      <p className="note-feedback note-feedback--error" role="alert">
                        <AlertIcon />
                        <span>{reviewActionError.message}</span>
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </ReviewDisclosure>
      ) : null}

      {targetedContradictions || contradictions.length > 0 ? (
        <ReviewDisclosure
          bodyId="note-contradictions-body"
          titleId="note-contradictions-title"
          title="Conflicting notes"
          toggleLabel="conflicting notes"
          icon={<AlertIcon />}
          className="note-contradictions"
          open={contradictionsOpen}
          onToggle={() => setContradictionsOpen((current) => !current)}
        >
          {targetedContradictions && contradictions.length === 0 ? (
            <p className="memory-review__empty">No conflicting notes.</p>
          ) : null}
          <ul className="memory-review-list">
            {contradictions.map((item) => (
              <li key={item.id} className="memory-review-item memory-review-item--conflict">
                <span className="memory-review-kind">Conflict</span>
                <p className="memory-review-item__summary">{item.summary}</p>
                <p className="memory-review-item__summary">
                  Archive one note to resolve the conflict, or keep both notes. The assistant does
                  not use archived notes in answers or saved-note search.
                </p>
                <div className="memory-review-item__memories">
                  {[item.left, item.right].map((side) => (
                    <div key={side.id} className="memory-review-item__memories">
                      <p className="memory-review-item__text">{side.title}</p>
                      <p className="memory-review-item__summary">{side.excerpt || "Empty note"}</p>
                      <div className="memory-actions">
                        <button
                          type="button"
                          className="button button--quiet button--compact"
                          aria-label={`Open note "${side.title}"`}
                          onClick={(event) => requestOpenNote(side, event.currentTarget)}
                        >
                          Open note
                        </button>
                        {archiveConfirm?.itemId === item.id && archiveConfirm.noteId === side.id ? (
                          <InlineConfirm
                            message={`Archive "${side.title}"? The assistant does not use archived notes in answers or saved-note search. Change the status to active to restore the note.`}
                            confirmLabel="Archive note"
                            busy={reviewWorkingId === item.id}
                            onConfirm={() => handleResolveContradiction(item, side.id)}
                            onCancel={() => setArchiveConfirm(null)}
                          />
                        ) : (
                          <button
                            type="button"
                            className="button button--quiet button--compact"
                            aria-label={`Archive note "${side.title}"`}
                            onClick={() => {
                              setReviewActionError(null);
                              setArchiveConfirm({ itemId: item.id, noteId: side.id });
                            }}
                            disabled={reviewWorkingId === item.id}
                          >
                            Archive note
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="memory-actions">
                  <button
                    type="button"
                    className="button button--quiet button--compact"
                    onClick={() => {
                      void handleResolveContradiction(item).catch(() => undefined);
                    }}
                    disabled={reviewWorkingId === item.id}
                  >
                    <span>Keep both</span>
                  </button>
                </div>
                {reviewActionError?.id === item.id ? (
                  <p className="note-feedback note-feedback--error" role="alert">
                    <AlertIcon />
                    <span>{reviewActionError.message}</span>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </ReviewDisclosure>
      ) : null}
      {pendingProposalCount.state === "unavailable" ||
      (pendingProposalCount.state === "ready" && pendingProposalCount.count > 0) ? (
        <Link
          className="button button--quiet button--compact"
          state={{ returnTo: notesProposalsReturnTo }}
          to="/proposals?kind=note"
        >
          <span>Review pending proposals</span>
        </Link>
      ) : null}

      {error ? (
        <section className="panel" role="alert">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <AlertIcon />
            </span>
            <h2>Notes could not load</h2>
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
      ) : reviewsPending || (loading && notes.length === 0) ? (
        <section className="panel" role="status" aria-label="Loading notes">
          <span className="skeleton skeleton--short" />
          <span className="skeleton skeleton--bubble" />
        </section>
      ) : notes.length === 0 ? (
        <section className="panel empty-feature" aria-labelledby="notes-empty-title">
          <span className="empty-feature__icon" aria-hidden="true">
            <NotesIcon />
          </span>
          <h2 id="notes-empty-title">{emptyTitle}</h2>
          <p>{emptyBody}</p>
          <div className="empty-feature__action">
            {filtered ? (
              <button type="button" className="button button--primary" onClick={clearFilters}>
                Clear filters
              </button>
            ) : (
              <button
                type="button"
                className="button button--primary"
                onClick={() => requestStartCreate()}
              >
                <PlusIcon />
                <span>Create a note</span>
              </button>
            )}
          </div>
        </section>
      ) : (
        <section aria-labelledby="notes-list-title" aria-busy={loading}>
          <ul className="notes-list">
            {notes.map((note) => (
              <li key={note.id}>
                <button
                  type="button"
                  className="note-card"
                  aria-pressed={!creating && editingId === note.id}
                  onClick={(event) => requestOpenNote(note, event.currentTarget)}
                >
                  <span className="note-card__title">{note.title}</span>
                  <span
                    className={`note-card__excerpt${note.excerpt ? "" : " note-card__excerpt--empty"}`}
                  >
                    {note.excerpt || "Empty note"}
                  </span>
                  <span className="note-card__badges">
                    <span className={`note-status note-status--${note.status}`}>
                      {statusLabels[note.status]}
                    </span>
                    {note.epistemic ? (
                      <span className={`note-epistemic note-epistemic--${note.epistemic}`}>
                        {epistemicLabels[note.epistemic]}
                      </span>
                    ) : null}
                  </span>
                  {note.tags.length > 0 ? (
                    <span className="note-card__submeta">
                      <span className="note-card__tags">
                        {note.tags.map((tag) => (
                          <span key={tag} className="note-tag">
                            {tag}
                          </span>
                        ))}
                      </span>
                    </span>
                  ) : null}
                  <span className="note-card__meta">
                    <span className="note-card__date">
                      Updated{" "}
                      <time dateTime={note.updatedAt}>{formatMemoryDate(note.updatedAt)}</time>
                    </span>
                    {note.reviewBy ? (
                      <span className="note-review-date">
                        Review by{" "}
                        <time dateTime={note.reviewBy}>{formatReviewDate(note.reviewBy)}</time>
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {inboxListView || inboxListError || inboxItems.length > 0 ? (
        <section className="panel note-inbox" aria-labelledby="note-inbox-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <NotesIcon />
            </span>
            <h2 id="note-inbox-title" ref={inboxSectionHeadingRef} tabIndex={-1}>
              Captures to review
            </h2>
          </div>
          {inboxListError ? (
            <div className="memory-review__error" role="alert">
              <p>
                <AlertIcon />
                <span>{inboxListError}</span>
              </p>
              <button
                type="button"
                className="button button--quiet button--compact"
                onClick={refreshInbox}
              >
                Try again
              </button>
            </div>
          ) : inboxItems.length === 0 ? (
            <p className="memory-review__empty">
              {inboxLoaded ? "No captures to review." : "Loading captures…"}
            </p>
          ) : (
            <ul className="notes-list">
              {inboxItems.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="note-card"
                    aria-pressed={inboxEditingId === item.id}
                    onClick={(event) => requestOpenInbox(item, event.currentTarget)}
                  >
                    <span className="note-card__title">{item.title}</span>
                    <span
                      className={`note-card__excerpt${item.excerpt ? "" : " note-card__excerpt--empty"}`}
                    >
                      {item.excerpt || "Empty capture"}
                    </span>
                    <span className="note-card__meta">
                      <span className="note-status note-status--quarantined">Needs review</span>
                      {item.sourceUrl ? (
                        <span className="note-card__date">
                          {captureSourceLabel(item.sourceUrl)}
                        </span>
                      ) : null}
                      <span className="note-card__date">
                        Captured{" "}
                        <time dateTime={item.createdAt}>{formatMemoryDate(item.createdAt)}</time>
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </section>
  );
}
