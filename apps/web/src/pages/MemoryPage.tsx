import type {
  MemoryEntry,
  MemoryHistoryAction,
  MemoryHistoryEntry,
  MemoryReviewKind,
  MemoryReviewResponse,
  MemoryStatus,
} from "@refrisson/shared";
import { toast } from "@ui-sdk/react/toast";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertIcon,
  CheckIcon,
  ChevronIcon,
  ExternalLinkIcon,
  HistoryIcon,
  MemoryIcon,
  RefreshIcon,
} from "../components/Icons";
import { InlineConfirm } from "../components/InlineConfirm";
import { LiquidTabs } from "../components/LiquidControls";
import { GlassCounter } from "../components/liquid-glass/glass-counter";
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from "../components/liquid-glass/glass-popover";
import { GlassSearch } from "../components/liquid-glass/glass-search";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { formatDateTime, formatMemoryDate, formatReviewWeek } from "../lib/chat";
import { ApiError } from "../lib/conversationApi";
import {
  deleteMemory,
  forgetDeletedMemories,
  forgetMemory,
  getMemoryHistory,
  getMemoryReviews,
  listMemories,
  restoreMemory,
  reviewMemory,
  updateMemory,
} from "../lib/memoryApi";
import { readMemoryReviewOpen, saveMemoryReviewOpen } from "../lib/preferences";
import { formatReviewDate } from "../lib/reviewDates";
import { useUnsavedChanges } from "../lib/unsavedChanges";
import { usePendingProposalCount } from "../lib/usePendingProposalCount";

type StatusFilter = MemoryStatus | "all";

const statusTabs: Array<{ value: StatusFilter; label: string }> = [
  { value: "active", label: "Active" },
  { value: "superseded", label: "Deleted" },
  { value: "all", label: "All" },
];

function sourceHref(entry: MemoryEntry): string {
  const params = new URLSearchParams({ conversation: entry.sourceConversationId ?? "" });
  if (entry.sourceMessageId) params.set("message", entry.sourceMessageId);
  return `/?${params.toString()}`;
}

function statusLabel(entry: MemoryEntry): string {
  return entry.status === "active" ? "active" : "deleted";
}

function historyActionLabel(action: MemoryHistoryAction): string {
  if (action === "edited") return "Before edit";
  if (action === "deleted") return "Before delete";
  if (action === "reviewed") return "Before review";
  return "Before restore";
}

function reviewKindLabel(kind: MemoryReviewKind): string {
  if (kind === "stale") return "Review due";
  if (kind === "duplicate") return "Duplicate";
  return "Conflict";
}

function memorySnippet(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length > 64 ? `${normalized.slice(0, 63)}…` : normalized;
}

function epistemicLabel(value: string): string {
  if (value === "verified") return "Verified";
  if (value === "assumption") return "Assumption";
  if (value === "opinion") return "Opinion";
  return value;
}

function redirectIfUnauthorized(cause: unknown): boolean {
  if (cause instanceof ApiError && cause.status === 401) {
    window.location.assign("/sign-in");
    return true;
  }
  return false;
}

function listTitle(statusFilter: StatusFilter, query: string): string {
  if (query.trim()) return "Search results";
  if (statusFilter === "superseded") return "Deleted memories";
  if (statusFilter === "all") return "All memories";
  return "Active memories";
}

export function MemoryPage() {
  const pendingProposalCount = usePendingProposalCount("memory");
  const refreshSignal = useAppRefreshSignal("memory");
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [appliedQuery, setAppliedQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [searchResetKey, setSearchResetKey] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [editingEntry, setEditingEntry] = useState<MemoryEntry | null>(null);
  const editingId = editingEntry?.id ?? null;
  const [editText, setEditText] = useState("");
  const editInputRef = useRef<HTMLTextAreaElement>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [pendingEdit, setPendingEdit] = useState<{
    entry: MemoryEntry;
    reveal: boolean;
  } | null>(null);
  const [confirmDiscardEdit, setConfirmDiscardEdit] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmForgetId, setConfirmForgetId] = useState<string | null>(null);
  const [confirmForgetDeleted, setConfirmForgetDeleted] = useState(false);
  const [cardError, setCardError] = useState<{ id: string; message: string } | null>(null);
  const [reviewError, setReviewError] = useState<{ id: string; message: string } | null>(null);
  const [historyOpenId, setHistoryOpenId] = useState<string | null>(null);
  const [historyLoadingId, setHistoryLoadingId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [histories, setHistories] = useState<Record<string, MemoryHistoryEntry[]>>({});
  const [reviewData, setReviewData] = useState<MemoryReviewResponse | null>(null);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [reviewsReloadKey, setReviewsReloadKey] = useState(0);
  const [reviewOpen, setReviewOpen] = useState(readMemoryReviewOpen);

  const editingVisible =
    editingEntry !== null && memories.some((entry) => entry.id === editingEntry.id);
  const editDirty = editingEntry !== null && editText !== editingEntry.text;
  const unsavedGuard = useUnsavedChanges(editDirty);

  useEffect(() => {
    if (!editingId || !editingVisible) return undefined;
    const frame = window.requestAnimationFrame(() => editInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [editingId, editingVisible]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(appliedQuery), 250);
    return () => window.clearTimeout(timer);
  }, [appliedQuery]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const status = statusFilter === "all" ? undefined : statusFilter;
    listMemories(debouncedQuery, controller.signal, status)
      .then((response) => {
        if (controller.signal.aborted) return;
        setMemories(response.memories);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setError(cause instanceof Error ? cause.message : "Could not load memory.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, debouncedQuery, statusFilter, refreshSignal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reviewsReloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setReviewsError(null);
    getMemoryReviews(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setReviewData(response);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setReviewsError(cause instanceof Error ? cause.message : "Could not load memory reviews.");
      });
    return () => controller.abort();
  }, [reviewsReloadKey, refreshSignal]);

  function refreshReviews() {
    setReviewsReloadKey((current) => current + 1);
  }

  function clearHistoryCache(id: string) {
    setHistories((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  function handleSearchChange(next: string) {
    setAppliedQuery(next.trim());
    setConfirmDeleteId(null);
    setConfirmForgetId(null);
    setConfirmForgetDeleted(false);
    setHistoryOpenId(null);
    setHistoryError(null);
  }

  function clearSearch() {
    setAppliedQuery("");
    setDebouncedQuery("");
    setSearchResetKey((current) => current + 1);
    setConfirmDeleteId(null);
    setConfirmForgetId(null);
    setConfirmForgetDeleted(false);
  }

  function selectStatusFilter(next: StatusFilter) {
    setStatusFilter(next);
    setConfirmDeleteId(null);
    setConfirmForgetId(null);
    setConfirmForgetDeleted(false);
    setHistoryOpenId(null);
    setHistoryError(null);
  }

  function revealFilteredEntry(entry: MemoryEntry) {
    if (appliedQuery) {
      setAppliedQuery("");
      setDebouncedQuery("");
      setSearchResetKey((current) => current + 1);
    }
    if (statusFilter !== "all" && statusFilter !== entry.status) {
      setStatusFilter(entry.status);
    }
  }

  function startEdit(entry: MemoryEntry, reveal = false) {
    if (reveal && !memories.some((item) => item.id === entry.id)) revealFilteredEntry(entry);
    setEditingEntry(entry);
    setEditText(entry.text);
    setEditError(null);
    setConfirmDeleteId(null);
    setConfirmForgetId(null);
    setHistoryOpenId(null);
    setHistoryError(null);
    setCardError(null);
  }

  function requestStartEdit(entry: MemoryEntry, reveal = false) {
    if (editingEntry?.id === entry.id) {
      if (reveal && !editingVisible) revealFilteredEntry(entry);
      return;
    }
    if (editDirty) {
      setPendingEdit({ entry, reveal });
      return;
    }
    startEdit(entry, reveal);
  }

  function confirmPendingEdit() {
    const next = pendingEdit;
    setPendingEdit(null);
    if (next) startEdit(next.entry, next.reveal);
  }

  function cancelEdit() {
    setEditingEntry(null);
    setEditText("");
    setEditError(null);
    setConfirmDiscardEdit(false);
    setSavingId(null);
  }

  function requestCancelEdit() {
    if (editDirty) {
      setConfirmDiscardEdit(true);
      return;
    }
    cancelEdit();
  }

  async function saveEdit(entry: MemoryEntry) {
    const text = editText.trim();
    if (!text) {
      setEditError("Enter memory text.");
      return;
    }
    setSavingId(entry.id);
    setEditError(null);
    try {
      const updated = await updateMemory(entry.id, { text });
      setMemories((current) => current.map((item) => (item.id === entry.id ? updated : item)));
      clearHistoryCache(entry.id);
      setEditingEntry(null);
      setEditText("");
      setConfirmDiscardEdit(false);
      toast.success("Memory updated.", { id: "memory-status" });
      refreshReviews();
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setEditError(cause instanceof Error ? cause.message : "Could not update this memory.");
    } finally {
      setSavingId(null);
    }
  }

  function handleSaveEdit(event: FormEvent<HTMLFormElement>, entry: MemoryEntry) {
    event.preventDefault();
    void saveEdit(entry);
  }

  async function handleDelete(entry: MemoryEntry) {
    setWorkingId(entry.id);
    setCardError(null);
    try {
      const updated = await deleteMemory(entry.id);
      setConfirmDeleteId(null);
      setConfirmForgetId(null);
      if (editingEntry?.id === entry.id) cancelEdit();
      setHistoryOpenId((current) => (current === entry.id ? null : current));
      clearHistoryCache(entry.id);
      setMemories((current) => {
        if (statusFilter === "active") {
          return current.filter((item) => item.id !== entry.id);
        }
        return current.map((item) => (item.id === entry.id ? updated : item));
      });
      toast.success("Memory moved to Deleted.", { id: "memory-status" });
      refreshReviews();
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setCardError({
        id: entry.id,
        message: cause instanceof Error ? cause.message : "Could not delete this memory.",
      });
      throw cause;
    } finally {
      setWorkingId(null);
    }
  }

  async function handleForget(entry: MemoryEntry) {
    setWorkingId(entry.id);
    setCardError(null);
    try {
      await forgetMemory(entry.id);
      setConfirmForgetId(null);
      setConfirmDeleteId(null);
      if (editingEntry?.id === entry.id) cancelEdit();
      setHistoryOpenId((current) => (current === entry.id ? null : current));
      setHistoryError(null);
      clearHistoryCache(entry.id);
      setMemories((current) => current.filter((item) => item.id !== entry.id));
      toast.success("Memory forgotten.", { id: "memory-status" });
      refreshReviews();
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setCardError({
        id: entry.id,
        message: cause instanceof Error ? cause.message : "Could not forget this memory.",
      });
      throw cause;
    } finally {
      setWorkingId(null);
    }
  }

  async function handleForgetDeleted() {
    try {
      const forgottenIds = await forgetDeletedMemories();
      const forgotten = new Set(forgottenIds);
      setConfirmForgetDeleted(false);
      setConfirmForgetId((current) => (current && forgotten.has(current) ? null : current));
      setConfirmDeleteId((current) => (current && forgotten.has(current) ? null : current));
      if (editingEntry?.id && forgotten.has(editingEntry.id)) cancelEdit();
      setHistoryOpenId((current) => (current && forgotten.has(current) ? null : current));
      setHistories((current) => {
        let next: Record<string, MemoryHistoryEntry[]> | null = null;
        for (const id of forgotten) {
          if (current[id]) {
            next ??= { ...current };
            delete next[id];
          }
        }
        return next ?? current;
      });
      setMemories((current) => current.filter((item) => !forgotten.has(item.id)));
      setReloadKey((current) => current + 1);
      refreshReviews();
      toast.success(
        forgottenIds.length > 0 ? "Deleted memories forgotten." : "No deleted memories to forget.",
        { id: "memory-status" },
      );
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setReloadKey((current) => current + 1);
      refreshReviews();
      throw cause;
    }
  }

  async function handleRestore(entry: MemoryEntry, eventId?: string) {
    setWorkingId(entry.id);
    setCardError(null);
    try {
      const updated = await restoreMemory(entry.id, eventId);
      setConfirmDeleteId(null);
      setConfirmForgetId(null);
      if (editingEntry?.id === entry.id) cancelEdit();
      setHistoryOpenId((current) => (current === entry.id ? null : current));
      setHistoryError(null);
      clearHistoryCache(entry.id);
      setMemories((current) => {
        if (statusFilter === "superseded") {
          return current.filter((item) => item.id !== entry.id);
        }
        return current.map((item) => (item.id === entry.id ? updated : item));
      });
      toast.success("Memory restored.", { id: "memory-status" });
      refreshReviews();
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setCardError({
        id: entry.id,
        message: cause instanceof Error ? cause.message : "Could not restore this memory.",
      });
    } finally {
      setWorkingId(null);
    }
  }

  async function handleReview(
    entry: MemoryEntry,
    target: { type: "card" } | { type: "review"; reviewId: string },
  ) {
    setWorkingId(entry.id);
    if (target.type === "card") setCardError(null);
    else setReviewError(null);
    try {
      const updated = await reviewMemory(entry.id);
      clearHistoryCache(entry.id);
      setMemories((current) => current.map((item) => (item.id === entry.id ? updated : item)));
      toast.success("Memory marked reviewed.", { id: "memory-status" });
      refreshReviews();
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      const message = cause instanceof Error ? cause.message : "Could not review this memory.";
      if (target.type === "card") setCardError({ id: entry.id, message });
      else setReviewError({ id: target.reviewId, message });
    } finally {
      setWorkingId(null);
    }
  }

  async function toggleHistory(entry: MemoryEntry) {
    if (historyOpenId === entry.id) {
      setHistoryOpenId(null);
      setHistoryError(null);
      return;
    }
    setHistoryOpenId(entry.id);
    setHistoryError(null);
    if (histories[entry.id]) return;
    setHistoryLoadingId(entry.id);
    try {
      const response = await getMemoryHistory(entry.id);
      setHistories((current) => ({ ...current, [entry.id]: response.history }));
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setHistoryError(cause instanceof Error ? cause.message : "Could not load history.");
    } finally {
      setHistoryLoadingId((current) => (current === entry.id ? null : current));
    }
  }

  const emptyTitle = appliedQuery.trim()
    ? "No matching memories"
    : statusFilter === "superseded"
      ? "No deleted memories"
      : "No saved memories";
  const emptyBody = appliedQuery.trim()
    ? "Try a different search or clear the search."
    : statusFilter === "superseded"
      ? "Deleted memories stay here and can be restored later."
      : "Saved memories appear here. Open a chat reply and select Remember this to save a fact. The assistant then uses active memories in chat.";
  const reviewFlags = new Map<string, Set<MemoryReviewKind>>();
  const reviewCounts = { stale: 0, duplicate: 0, conflict: 0, total: 0 };
  for (const review of reviewData?.reviews ?? []) {
    reviewCounts[review.kind] += 1;
    reviewCounts.total += 1;
    for (const memory of review.memories) {
      const kinds = reviewFlags.get(memory.id) ?? new Set<MemoryReviewKind>();
      kinds.add(review.kind);
      reviewFlags.set(memory.id, kinds);
    }
  }
  function toggleReviewOpen() {
    setReviewOpen((current) => {
      const next = !current;
      saveMemoryReviewOpen(next);
      return next;
    });
  }

  return (
    <>
      <div className="page-scroll">
        <div className="page-column">
          <p className="page-intro">
            The assistant uses active memories in chat. Delete stops use of a memory until you
            restore it. Forget deletes a memory and its history permanently.
          </p>

          <section className="memory-toolbar" aria-label="Memory filters">
            <GlassSearch
              key={searchResetKey}
              className="memory-search-glass w-full"
              empty="No memories match this search."
              label="Search memories"
              layers={[
                {
                  value: "memories",
                  label: "Memories",
                  icon: <MemoryIcon />,
                  items: memories.map((entry) => ({
                    value: entry.id,
                    label: entry.text,
                    description: statusLabel(entry),
                  })),
                },
              ]}
              blur={8}
              onAction={(item) => {
                const entry = memories.find((memory) => memory.id === item.value);
                if (entry) requestStartEdit(entry);
              }}
              onQueryChange={handleSearchChange}
              placeholder="Search memories"
            />
            <LiquidTabs
              aria-label="Memory filter"
              className="tabs-equal"
              onValueChange={selectStatusFilter}
              options={statusTabs}
              size="lg"
              value={statusFilter}
            />
            {pendingProposalCount > 0 ? (
              <Link
                className="button button--quiet button--compact"
                state={{ from: "/memory" }}
                to="/proposals?kind=memory"
              >
                <span>Review pending proposals</span>
              </Link>
            ) : null}
          </section>

          {reviewsError || (reviewData && reviewData.reviews.length > 0) ? (
            <section className="panel memory-review" aria-labelledby="memory-review-title">
              <div className="panel__head memory-review__head">
                <span className="panel__icon" aria-hidden="true">
                  <HistoryIcon />
                </span>
                <div className="memory-review__heading">
                  <h2 id="memory-review-title">Memories to review</h2>
                  {reviewData ? (
                    <p className="memory-review__digest">
                      <span>
                        Week of{" "}
                        <time dateTime={reviewData.weekOf}>
                          {formatReviewWeek(reviewData.weekOf)}
                        </time>
                      </span>
                      <span>
                        <GlassCounter value={reviewCounts.total} /> need review
                      </span>
                      <span>
                        <GlassCounter value={reviewCounts.conflict} /> conflicts
                      </span>
                      <span>
                        <GlassCounter value={reviewCounts.stale} /> review due
                      </span>
                      <span>
                        <GlassCounter value={reviewCounts.duplicate} /> duplicates
                      </span>
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="memory-review__toggle"
                  aria-expanded={reviewOpen}
                  aria-controls="memory-review-body"
                  aria-label={
                    reviewOpen ? "Collapse memories to review" : "Expand memories to review"
                  }
                  onClick={toggleReviewOpen}
                >
                  <ChevronIcon
                    className={`memory-review__chevron${reviewOpen ? " is-open" : ""}`}
                  />
                </button>
              </div>
              {reviewsError || reviewOpen ? (
                <div id="memory-review-body" className="memory-review__body">
                  {reviewsError ? (
                    <div className="memory-review__error" role="alert">
                      <p>
                        <AlertIcon />
                        <span>{reviewsError}</span>
                      </p>
                      <button
                        type="button"
                        className="button button--quiet button--compact"
                        onClick={refreshReviews}
                      >
                        Try again
                      </button>
                    </div>
                  ) : reviewData ? (
                    <ul className="memory-review-list">
                      {reviewData.reviews.map((review) => {
                        const staleMemory =
                          review.kind === "stale" ? review.memories[0] : undefined;
                        return (
                          <li
                            key={review.id}
                            className={`memory-review-item memory-review-item--${review.kind}`}
                          >
                            <span className="memory-review-kind">
                              {reviewKindLabel(review.kind)}
                            </span>
                            <p className="memory-review-item__summary">{review.summary}</p>
                            {review.reason ? (
                              <p className="memory-review-item__reason">
                                Why it was flagged: {review.reason}
                              </p>
                            ) : null}
                            <div className="memory-review-item__memories">
                              {review.memories.map((memory) => (
                                <div key={memory.id} className="memory-review-item__memories">
                                  <p className="memory-review-item__text">{memory.text}</p>
                                  <div className="memory-actions">
                                    <button
                                      type="button"
                                      className="button button--quiet button--compact"
                                      aria-label={`Open memory: ${memorySnippet(memory.text)}`}
                                      onClick={() => requestStartEdit(memory, true)}
                                    >
                                      Open memory
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                            {staleMemory ? (
                              <div className="memory-actions">
                                <button
                                  type="button"
                                  className="button button--primary button--compact"
                                  aria-label={`Mark memory reviewed: ${memorySnippet(staleMemory.text)}`}
                                  onClick={() =>
                                    void handleReview(staleMemory, {
                                      type: "review",
                                      reviewId: review.id,
                                    })
                                  }
                                  disabled={workingId === staleMemory.id}
                                >
                                  <CheckIcon />
                                  <span>
                                    {workingId === staleMemory.id ? "Saving…" : "Mark reviewed"}
                                  </span>
                                </button>
                              </div>
                            ) : null}
                            {reviewError?.id === review.id ? (
                              <p className="memory-feedback memory-feedback--error" role="alert">
                                <AlertIcon />
                                <span>{reviewError.message}</span>
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {editingEntry && !loading && !editingVisible && !error ? (
            <section className="panel" aria-label="Unsaved memory edit">
              <p className="memory-feedback" role="status">
                <span>Your edit is still open, but this search or filter hides it.</span>
              </p>
              {editError ? (
                <p className="memory-feedback memory-feedback--error" role="alert">
                  <AlertIcon />
                  <span>{editError}</span>
                </p>
              ) : null}
              <div className="memory-actions">
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={() => revealFilteredEntry(editingEntry)}
                >
                  Show edit
                </button>
                <button
                  type="button"
                  className="button button--primary button--compact"
                  onClick={() => void saveEdit(editingEntry)}
                  disabled={
                    savingId === editingEntry.id || editText.trim().length === 0 || !editDirty
                  }
                >
                  {savingId === editingEntry.id ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={requestCancelEdit}
                  disabled={savingId === editingEntry.id}
                >
                  Discard edit
                </button>
              </div>
            </section>
          ) : null}

          {error ? (
            <section className="panel" role="alert">
              <div className="panel__head">
                <span className="panel__icon" aria-hidden="true">
                  <AlertIcon />
                </span>
                <h2>Memory could not load</h2>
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
          ) : loading && memories.length === 0 ? (
            <section className="panel" role="status" aria-label="Loading memory">
              <span className="skeleton skeleton--short" />
              <span className="skeleton skeleton--bubble" />
            </section>
          ) : memories.length === 0 ? (
            <section className="panel empty-feature" aria-labelledby="memory-empty-title">
              <span className="empty-feature__icon" aria-hidden="true">
                <MemoryIcon />
              </span>
              <h2 id="memory-empty-title">{emptyTitle}</h2>
              <p>{emptyBody}</p>
              <div className="empty-feature__action">
                {appliedQuery.trim() ? (
                  <button type="button" className="button button--primary" onClick={clearSearch}>
                    Clear search
                  </button>
                ) : statusFilter === "superseded" ? (
                  <button
                    type="button"
                    className="button button--primary"
                    onClick={() => selectStatusFilter("active")}
                  >
                    View active memories
                  </button>
                ) : (
                  <Link className="button button--primary" to="/">
                    Open chat
                  </Link>
                )}
              </div>
            </section>
          ) : (
            <section aria-labelledby="memory-list-title" aria-busy={loading}>
              <div className="memory-list-head">
                <h2 id="memory-list-title" className="memory-list-title">
                  {listTitle(statusFilter, appliedQuery)}
                </h2>
                {statusFilter === "superseded" &&
                !appliedQuery.trim() &&
                !debouncedQuery.trim() &&
                memories.some((entry) => entry.status === "superseded") ? (
                  <button
                    type="button"
                    className="button button--danger button--compact"
                    disabled={loading || workingId !== null || savingId !== null}
                    onClick={() => setConfirmForgetDeleted(true)}
                  >
                    Forget all
                  </button>
                ) : null}
              </div>
              <ul className="memory-list">
                {memories.map((entry) => {
                  const editing = editingId === entry.id;
                  const historyOpen = historyOpenId === entry.id;
                  const history = histories[entry.id];
                  return (
                    <li
                      key={entry.id}
                      className={`memory-card${entry.status === "superseded" ? " memory-card--deleted" : ""}`}
                    >
                      {editing ? (
                        <form
                          className="memory-edit"
                          onSubmit={(event) => handleSaveEdit(event, entry)}
                        >
                          <label className="memory-edit__label" htmlFor={`memory-edit-${entry.id}`}>
                            Edit memory text
                          </label>
                          <textarea
                            ref={editInputRef}
                            id={`memory-edit-${entry.id}`}
                            className="memory-edit__input"
                            value={editText}
                            onChange={(event) => setEditText(event.target.value)}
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
                              onClick={requestCancelEdit}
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
                                onClick={() => void handleReview(entry, { type: "card" })}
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
                                if (open !== historyOpen) void toggleHistory(entry);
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
                                  {historyLoadingId === entry.id ? (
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
                                            onClick={() => void handleRestore(entry, event.eventId)}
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
                                  onClick={() => requestStartEdit(entry)}
                                >
                                  Edit
                                </button>
                                {confirmDeleteId === entry.id ? (
                                  <InlineConfirm
                                    message="Move this memory to Deleted? You can restore it later."
                                    confirmLabel="Move to Deleted"
                                    busy={workingId === entry.id}
                                    onConfirm={() => handleDelete(entry)}
                                    onCancel={() => setConfirmDeleteId(null)}
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    className="button button--quiet button--compact"
                                    aria-label={`Move memory to Deleted: ${memorySnippet(entry.text)}`}
                                    title="Move to Deleted. You can restore it later."
                                    onClick={() => {
                                      setCardError(null);
                                      setConfirmForgetId(null);
                                      setConfirmDeleteId(entry.id);
                                    }}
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
                                onClick={() => void handleRestore(entry)}
                                disabled={workingId === entry.id}
                              >
                                <RefreshIcon />
                                <span>{workingId === entry.id ? "Restoring…" : "Restore"}</span>
                              </button>
                            )}
                            {confirmForgetId === entry.id ? (
                              <InlineConfirm
                                message="Forget this memory permanently? You cannot undo this. Recall stops and its history is deleted."
                                confirmLabel="Forget permanently"
                                slideInstruction="Slide to forget permanently"
                                busy={workingId === entry.id}
                                onConfirm={() => handleForget(entry)}
                                onCancel={() => setConfirmForgetId(null)}
                              />
                            ) : (
                              <button
                                type="button"
                                className="button button--danger button--compact"
                                aria-label={`Forget memory permanently: ${memorySnippet(entry.text)}`}
                                title="Permanently forget this memory and its history."
                                onClick={() => {
                                  setCardError(null);
                                  setConfirmDeleteId(null);
                                  setConfirmForgetId(entry.id);
                                }}
                              >
                                Forget permanently
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
      {confirmForgetDeleted ? (
        <InlineConfirm
          message="Forget all deleted memories permanently? This also removes their history and cannot be undone."
          confirmLabel="Forget all"
          slideInstruction="Slide to forget all deleted memories"
          onConfirm={handleForgetDeleted}
          onCancel={() => setConfirmForgetDeleted(false)}
        />
      ) : null}
      {pendingEdit ? (
        <InlineConfirm
          message="Discard unsaved memory changes? Your edits will be lost."
          confirmLabel="Discard changes"
          onConfirm={confirmPendingEdit}
          onCancel={() => setPendingEdit(null)}
        />
      ) : null}
      {confirmDiscardEdit ? (
        <InlineConfirm
          message="Discard unsaved memory changes? Your edits will be lost."
          confirmLabel="Discard changes"
          onConfirm={cancelEdit}
          onCancel={() => setConfirmDiscardEdit(false)}
        />
      ) : null}
      {unsavedGuard.pendingNavigation ? (
        <InlineConfirm
          message="Leave this page? Your unsaved changes will be lost."
          confirmLabel="Leave page"
          onConfirm={unsavedGuard.confirmNavigation}
          onCancel={unsavedGuard.cancelNavigation}
        />
      ) : null}
    </>
  );
}
