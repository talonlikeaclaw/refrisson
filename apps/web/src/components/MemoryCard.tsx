import type {
  MemoryEntry,
  MemoryHistoryAction,
  MemoryHistoryEntry,
  MemoryReviewKind,
} from "@refrisson/shared";
import type { FormEvent, RefObject } from "react";
import { Link } from "react-router-dom";
import { formatDateTime, formatMemoryDate } from "../lib/chat";
import { formatReviewDate } from "../lib/reviewDates";
import {
  AlertIcon,
  CheckIcon,
  ExternalLinkIcon,
  HistoryIcon,
  RefreshIcon,
} from "./Icons";
import { InlineConfirm } from "./InlineConfirm";
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from "./liquid-glass/glass-popover";

export function sourceHref(entry: MemoryEntry): string {
  const params = new URLSearchParams({ conversation: entry.sourceConversationId ?? "" });
  if (entry.sourceMessageId) params.set("message", entry.sourceMessageId);
  return `/?${params.toString()}`;
}

export function statusLabel(entry: MemoryEntry): string {
  return entry.status === "active" ? "active" : "deleted";
}

export function historyActionLabel(action: MemoryHistoryAction): string {
  if (action === "edited") return "Before edit";
  if (action === "deleted") return "Before delete";
  if (action === "reviewed") return "Before review";
  return "Before restore";
}

export function reviewKindLabel(kind: MemoryReviewKind): string {
  if (kind === "stale") return "Review due";
  if (kind === "duplicate") return "Duplicate";
  return "Conflict";
}

export function memorySnippet(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length > 64 ? `${normalized.slice(0, 63)}…` : normalized;
}

export function epistemicLabel(value: string): string {
  if (value === "verified") return "Verified";
  if (value === "assumption") return "Assumption";
  if (value === "opinion") return "Opinion";
  return value;
}

interface MemoryCardProps {
  entry: MemoryEntry;
  editing: boolean;
  editText: string;
  onEditTextChange: (value: string) => void;
  editInputRef: RefObject<HTMLTextAreaElement | null>;
  editError: string | null;
  savingId: string | null;
  onSaveEdit: (event: FormEvent<HTMLFormElement>) => void;
  onCancelEdit: () => void;
  reviewFlags: ReadonlyMap<string, ReadonlySet<MemoryReviewKind>>;
  cardError: { id: string; message: string } | null;
  workingId: string | null;
  historyOpen: boolean;
  history: readonly MemoryHistoryEntry[] | undefined;
  historyLoading: boolean;
  historyError: string | null;
  onToggleHistory: () => void;
  onRestore: (eventId?: string) => void;
  onStartEdit: () => void;
  confirmDelete: boolean;
  onConfirmDelete: () => void;
  onCancelConfirmDelete: () => void;
  onRequestDelete: () => void;
  confirmForget: boolean;
  onConfirmForget: () => void;
  onCancelConfirmForget: () => void;
  onRequestForget: () => void;
  onReview: () => void;
}

export function MemoryCard(props: MemoryCardProps) {
  const {
    cardError,
    confirmDelete,
    confirmForget,
    editError,
    editInputRef,
    editText,
    editing,
    entry,
    history,
    historyError,
    historyLoading,
    historyOpen,
    onCancelConfirmDelete,
    onCancelConfirmForget,
    onEditTextChange,
    onConfirmDelete,
    onConfirmForget,
    onCancelEdit,
    onRequestDelete,
    onRequestForget,
    onRestore,
    onReview,
    onSaveEdit,
    onStartEdit,
    onToggleHistory,
    reviewFlags,
    savingId,
    workingId,
  } = props;
  return (
                    <li
                      key={entry.id}
                      id={`memory-card-${entry.id}`}
                      data-memory-id={entry.id}
                      tabIndex={-1}
                      className={`memory-card${entry.status === "superseded" ? " memory-card--deleted" : ""}`}
                    >
                      {editing ? (
                        <form
                          className="memory-edit"
                          onSubmit={onSaveEdit}
                        >
                          <label className="memory-edit__label" htmlFor={`memory-edit-${entry.id}`}>
                            Edit memory text
                          </label>
                          <textarea
                            ref={editInputRef}
                            id={`memory-edit-${entry.id}`}
                            className="memory-edit__input"
                            value={editText}
                            onChange={(event) => onEditTextChange(event.target.value)}
                            maxLength={2000}
                            required
                            disabled={savingId === entry.id}
                          />
                          {editError ? (
                            <p className="memory-feedback memory-feedback--error" role="alert">
                              <AlertIcon />
                              <span>{editError}</span>
                            </p>
                          ) : null}
                          <div className="memory-actions">
                            <button
                              type="submit"
                              className="button button--primary button--compact"
                              disabled={
                                savingId === entry.id ||
                                editText.trim().length === 0 ||
                                editText === entry.text
                              }
                            >
                              {savingId === entry.id ? "Saving…" : "Save"}
                            </button>
                            <button
                              type="button"
                              className="button button--quiet button--compact"
                              onClick={onCancelEdit}
                              disabled={savingId === entry.id}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <p className="memory-card__text">{entry.text}</p>
                          <div className="memory-card__meta">
                            <span
                              className={`memory-status${entry.status === "superseded" ? " memory-status--deleted" : ""}`}
                            >
                              {statusLabel(entry)}
                            </span>
                            {[...(reviewFlags.get(entry.id) ?? [])].map((kind) => (
                              <span
                                key={kind}
                                className={`memory-review-badge memory-review-badge--${kind}`}
                              >
                                {reviewKindLabel(kind)}
                              </span>
                            ))}
                            <span>
                              Saved{" "}
                              <time dateTime={entry.createdAt}>
                                {formatMemoryDate(entry.createdAt)}
                              </time>
                            </span>
                            {entry.updatedAt !== entry.createdAt ? (
                              <span>
                                Updated{" "}
                                <time dateTime={entry.updatedAt}>
                                  {formatMemoryDate(entry.updatedAt)}
                                </time>
                              </span>
                            ) : null}
                            {entry.epistemic ? (
                              <span>Evidence: {epistemicLabel(entry.epistemic)}</span>
                            ) : null}
                            <span>{Math.round(entry.confidence * 100)}% confident</span>
                            {entry.reviewBy ? (
                              <span>
                                Review by{" "}
                                <time dateTime={entry.reviewBy}>
                                  {formatReviewDate(entry.reviewBy)}
                                </time>
                              </span>
                            ) : null}
                          </div>
                          {entry.sourceConversationId ? (
                            <Link
                              className="source-link memory-source-link"
                              aria-label={`${
                                entry.sourceMessageId
                                  ? "Open source message"
                                  : "Open source conversation"
                              }: ${memorySnippet(entry.text)}`}
                              to={sourceHref(entry)}
                            >
                              <span>
                                {entry.sourceMessageId
                                  ? "Open source message"
                                  : "Open source conversation"}
                              </span>
                              <ExternalLinkIcon />
                            </Link>
                          ) : null}
                          {cardError?.id === entry.id ? (
                            <p className="memory-feedback memory-feedback--error" role="alert">
                              <AlertIcon />
                              <span>{cardError.message}</span>
                            </p>
                          ) : null}
                          {entry.status === "active" && reviewFlags.get(entry.id)?.has("stale") ? (
                            <div className="memory-card__review-action">
                              <button
                                type="button"
                                className="button button--primary button--compact"
                                aria-label={`Mark memory reviewed: ${memorySnippet(entry.text)}`}
                                onClick={onReview}
                                disabled={workingId === entry.id}
                              >
                                <CheckIcon />
                                <span>{workingId === entry.id ? "Saving…" : "Mark reviewed"}</span>
                              </button>
                            </div>
                          ) : null}
                          <div className="memory-actions">
                            <GlassPopover
                              open={historyOpen}
                              tempo="quick"
                              onOpenChange={(open) => {
                                if (open !== historyOpen) onToggleHistory();
                              }}
                            >
                              <GlassPopoverTrigger
                                className="memory-history-trigger"
                                aria-label={`Memory history: ${memorySnippet(entry.text)}`}
                              >
                                <HistoryIcon />
                                <span>History</span>
                              </GlassPopoverTrigger>
                              <GlassPopoverContent
                                align="start"
                                className="memory-history-popover"
                                over="edge"
                                side="bottom"
                              >
                                <GlassPopoverTitle>Memory history</GlassPopoverTitle>
                                <div className="memory-history" id={`memory-history-${entry.id}`}>
                                  {historyLoading ? (
                                    <span
                                      className="skeleton skeleton--short"
                                      role="status"
                                      aria-label="Loading memory history"
                                    />
                                  ) : historyError ? (
                                    <p className="memory-proposal__error" role="alert">
                                      <AlertIcon />
                                      <span>{historyError}</span>
                                    </p>
                                  ) : !history || history.length === 0 ? (
                                    <p className="memory-history__empty">
                                      No earlier versions for this memory.
                                    </p>
                                  ) : (
                                    <ul className="memory-history__list">
                                      {history.map((event) => (
                                        <li key={event.eventId} className="memory-history__item">
                                          <div className="memory-history__meta">
                                            <span className="memory-history__action">
                                              {historyActionLabel(event.action)}
                                            </span>
                                            <time dateTime={event.at}>
                                              {formatDateTime(event.at)}
                                            </time>
                                          </div>
                                          <p className="memory-history__text">
                                            {event.snapshot.text}
                                          </p>
                                          <button
                                            type="button"
                                            className="button button--quiet button--compact"
                                            aria-label={`Restore version from ${formatDateTime(event.at)}: ${memorySnippet(event.snapshot.text)}`}
                                            onClick={() => onRestore(event.eventId)}
                                            disabled={workingId === entry.id}
                                          >
                                            Restore this version
                                          </button>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                                <GlassPopoverClose>Close</GlassPopoverClose>
                              </GlassPopoverContent>
                            </GlassPopover>
                            {entry.status === "active" ? (
                              <>
                                <button
                                  type="button"
                                  className="button button--quiet button--compact"
                                  aria-label={`Edit memory: ${memorySnippet(entry.text)}`}
                                  onClick={onStartEdit}
                                >
                                  Edit
                                </button>
                                {confirmDelete ? (
                                  <InlineConfirm
                                    message="Move this memory to Deleted? You can restore it later."
                                    confirmLabel="Move to Deleted"
                                    busy={workingId === entry.id}
                                    onConfirm={onConfirmDelete}
                                    onCancel={onCancelConfirmDelete}
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    className="button button--quiet button--compact"
                                    aria-label={`Move memory to Deleted: ${memorySnippet(entry.text)}`}
                                    title="Move to Deleted. You can restore it later."
                                    onClick={onRequestDelete}
                                  >
                                    Move to Deleted
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                className="button button--primary button--compact"
                                aria-label={`Restore memory: ${memorySnippet(entry.text)}`}
                                onClick={() => onRestore()}
                                disabled={workingId === entry.id}
                              >
                                <RefreshIcon />
                                <span>{workingId === entry.id ? "Restoring…" : "Restore"}</span>
                              </button>
                            )}
                            {confirmForget ? (
                              <InlineConfirm
                                message="Forget this memory permanently? You cannot undo this. Recall stops and its history is deleted."
                                confirmLabel="Forget permanently"
                                slideInstruction="Slide to forget permanently"
                                busy={workingId === entry.id}
                                onConfirm={onConfirmForget}
                                onCancel={onCancelConfirmForget}
                              />
                            ) : (
                              <button
                                type="button"
                                className="button button--danger button--compact"
                                aria-label={`Forget memory permanently: ${memorySnippet(entry.text)}`}
                                title="Permanently forget this memory and its history."
                                onClick={onRequestForget}
                              >
                                Forget permanently
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </li>
  );
}
