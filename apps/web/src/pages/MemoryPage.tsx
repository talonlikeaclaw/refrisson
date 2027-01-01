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
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  AlertIcon,
  CheckIcon,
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
import { MemoryCard, memorySnippet, reviewKindLabel, statusLabel } from "../components/MemoryCard";
import { ReviewDisclosure } from "../components/ReviewDisclosure";
import { ApiError } from "../lib/apiClient";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { formatDateTime, formatMemoryDate, formatReviewWeek } from "../lib/chat";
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
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { formatReviewDate } from "../lib/reviewDates";
import { useUnsavedChanges } from "../lib/unsavedChanges";
import { usePendingProposalCount } from "../lib/usePendingProposalCount";

type StatusFilter = MemoryStatus | "all";

const statusTabs: Array<{ value: StatusFilter; label: string }> = [
  { value: "active", label: "Active" },
  { value: "superseded", label: "Deleted" },
  { value: "all", label: "All" },
];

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
  const [searchParams, setSearchParams] = useSearchParams();
  const [appliedQuery, setAppliedQuery] = useState(() => searchParams.get("q") ?? "");
  const location = useLocation();
  const targetedReview = location.hash === "#memory-review-title";
  const targetedDue = location.hash === "#memory-review-due";
  const targetedConflicts = location.hash === "#memory-review-conflicts";
  const fromReview = (location.state as { returnTo?: unknown } | null)?.returnTo === "/review";
  const [debouncedQuery, setDebouncedQuery] = useState(() => searchParams.get("q") ?? "");
  const [searchResetKey, setSearchResetKey] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => {
    const status = searchParams.get("status");
    return status === "all" || status === "active" || status === "superseded" ? status : "active";
  });
  const lastFilterSerialRef = useRef(
    JSON.stringify({
      q: searchParams.get("q") ?? "",
      status: searchParams.get("status") ?? "active",
    }),
  );
  const [editingEntry, setEditingEntry] = useState<MemoryEntry | null>(null);
  const editingId = editingEntry?.id ?? null;
  const [editText, setEditText] = useState("");
  const [editReviewBy, setEditReviewBy] = useState<string | null>(null);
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
  const [reviewOpen, setReviewOpen] = useState(
    () =>
      readMemoryReviewOpen() ||
      location.hash === "#memory-review-title" ||
      location.hash === "#memory-review-due" ||
      location.hash === "#memory-review-conflicts",
  );

  const editingVisible =
    editingEntry !== null && memories.some((entry) => entry.id === editingEntry.id);
  const editDirty =
    editingEntry !== null &&
    (editText !== editingEntry.text || editReviewBy !== editingEntry.reviewBy);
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

  function replaceFilterParams(mutate: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(searchParams);
    mutate(params);
    lastFilterSerialRef.current = JSON.stringify({
      q: params.get("q") ?? "",
      status: params.get("status") ?? "active",
    });
    setSearchParams(params, { replace: true });
  }

  useEffect(() => {
    const serial = JSON.stringify({
      q: searchParams.get("q") ?? "",
      status: searchParams.get("status") ?? "active",
    });
    if (serial === lastFilterSerialRef.current) return;
    lastFilterSerialRef.current = serial;
    const status = searchParams.get("status");
    setAppliedQuery(searchParams.get("q") ?? "");
    setStatusFilter(
      status === "all" || status === "active" || status === "superseded" ? status : "active",
    );
    setSearchResetKey((current) => current + 1);
  }, [searchParams]);

  function handleSearchChange(next: string) {
    const trimmed = next.trim();
    setAppliedQuery(trimmed);
    setConfirmDeleteId(null);
    setConfirmForgetId(null);
    setConfirmForgetDeleted(false);
    setHistoryOpenId(null);
    setHistoryError(null);
    replaceFilterParams((params) => {
      if (trimmed) params.set("q", trimmed);
      else params.delete("q");
    });
  }

  function clearSearch() {
    setAppliedQuery("");
    setDebouncedQuery("");
    setSearchResetKey((current) => current + 1);
    setConfirmDeleteId(null);
    setConfirmForgetId(null);
    setConfirmForgetDeleted(false);
    replaceFilterParams((params) => params.delete("q"));
  }

  function selectStatusFilter(next: StatusFilter) {
    setStatusFilter(next);
    setConfirmDeleteId(null);
    setConfirmForgetId(null);
    setConfirmForgetDeleted(false);
    setHistoryOpenId(null);
    setHistoryError(null);
    replaceFilterParams((params) => {
      if (next === "active") params.delete("status");
      else params.set("status", next);
    });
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
    replaceFilterParams((params) => {
      params.delete("q");
      if (statusFilter !== "all" && statusFilter !== entry.status) {
        if (entry.status === "active") params.delete("status");
        else params.set("status", entry.status);
      }
    });
  }

  function focusMemoryCard(entry: MemoryEntry) {
    const card = document.querySelector<HTMLElement>(`[data-memory-id="${entry.id}"]`);
    if (!card) return;
    card.scrollIntoView({ block: "nearest" });
    card.focus();
  }

  function startEdit(entry: MemoryEntry, reveal = false) {
    if (reveal && !memories.some((item) => item.id === entry.id)) revealFilteredEntry(entry);
    setEditingEntry(entry);
    setEditText(entry.text);
    setEditReviewBy(entry.reviewBy);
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
    setEditReviewBy(null);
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
      const input: Parameters<typeof updateMemory>[1] = {};
      if (text !== entry.text) input.text = text;
      if (editReviewBy !== entry.reviewBy) input.reviewBy = editReviewBy;
      const updated = await updateMemory(entry.id, input);
      setMemories((current) => current.map((item) => (item.id === entry.id ? updated : item)));
      clearHistoryCache(entry.id);
      setEditingEntry(null);
      setEditText("");
      setEditReviewBy(null);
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
  const memoryReviewDigest = reviewData ? (
    <p className="memory-review__digest">
      <span>
        Week of <time dateTime={reviewData.weekOf}>{formatReviewWeek(reviewData.weekOf)}</time>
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
  ) : null;
  function toggleReviewOpen() {
    setReviewOpen((current) => {
      const next = !current;
      saveMemoryReviewOpen(next);
      return next;
    });
  }

  useEffect(() => {
    if (!targetedReview || !reviewData) return;
    const heading = document.getElementById("memory-review-title");
    heading?.scrollIntoView({ block: "start" });
    heading?.focus();
  }, [targetedReview, reviewData]);

  useEffect(() => {
    const targetId = targetedDue
      ? "memory-review-due"
      : targetedConflicts
        ? "memory-review-conflicts"
        : null;
    if (!targetId || !reviewData) return;
    if (!reviewOpen) {
      setReviewOpen(true);
      return;
    }
    const heading = document.getElementById(targetId);
    heading?.scrollIntoView({ block: "start" });
    heading?.focus();
  }, [reviewOpen, targetedConflicts, targetedDue, reviewData]);
  const staleReviews = (reviewData?.reviews ?? []).filter((review) => review.kind === "stale");
  const otherReviews = (reviewData?.reviews ?? []).filter((review) => review.kind !== "stale");
  function renderReviewItem(review: NonNullable<typeof reviewData>["reviews"][number]) {
    const staleMemory = review.kind === "stale" ? review.memories[0] : undefined;
    return (
      <li key={review.id} className={`memory-review-item memory-review-item--${review.kind}`}>
        <span className="memory-review-kind">{reviewKindLabel(review.kind)}</span>
        <p className="memory-review-item__summary">{review.summary}</p>
        {review.reason ? (
          <p className="memory-review-item__reason">Why it was flagged: {review.reason}</p>
        ) : null}
        {staleMemory?.reviewBy ? (
          <p className="memory-review-item__reason">
            Due{" "}
            <time dateTime={staleMemory.reviewBy}>{formatReviewDate(staleMemory.reviewBy)}</time>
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
                void handleReview(staleMemory, { type: "review", reviewId: review.id })
              }
              disabled={workingId === staleMemory.id}
            >
              <CheckIcon />
              <span>{workingId === staleMemory.id ? "Saving…" : "Mark reviewed"}</span>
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
  }

  const memoryFilterParams = new URLSearchParams();
  if (appliedQuery.trim()) memoryFilterParams.set("q", appliedQuery.trim());
  if (statusFilter !== "active") memoryFilterParams.set("status", statusFilter);
  const memoryProposalsReturnTo = `/memory${memoryFilterParams.toString() ? `?${memoryFilterParams.toString()}` : ""}`;
  return (
    <>
      <div className="page-scroll">
        <div className="page-column">
          {fromReview ? (
            <p>
              <Link className="button button--quiet button--compact" to="/review">
                Back to Review
              </Link>
            </p>
          ) : null}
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
                if (entry) focusMemoryCard(entry);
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
            {pendingProposalCount.state === "unavailable" ||
            (pendingProposalCount.state === "ready" && pendingProposalCount.count > 0) ? (
              <Link
                className="button button--quiet button--compact"
                state={{ returnTo: memoryProposalsReturnTo }}
                to="/proposals?kind=memory"
              >
                <span>Review pending proposals</span>
              </Link>
            ) : null}
            <Link className="button button--quiet button--compact" to="/review">
              Review
            </Link>
          </section>

          {targetedReview ||
          targetedDue ||
          targetedConflicts ||
          reviewsError ||
          (reviewData && reviewData.reviews.length > 0) ? (
            <ReviewDisclosure
              bodyId="memory-review-body"
              titleId="memory-review-title"
              title="Memories to review"
              toggleLabel="memories to review"
              icon={<HistoryIcon />}
              digest={memoryReviewDigest}
              open={reviewOpen}
              onToggle={toggleReviewOpen}
              error={reviewsError}
              onRetry={refreshReviews}
            >
              {reviewData &&
              reviewData.reviews.length === 0 &&
              !targetedDue &&
              !targetedConflicts ? (
                <p className="memory-review__empty">No memories to review.</p>
              ) : reviewData ? (
                <>
                  <h3 id="memory-review-due" tabIndex={-1}>
                    Review due
                  </h3>
                  {staleReviews.length > 0 ? (
                    <ul className="memory-review-list">{staleReviews.map(renderReviewItem)}</ul>
                  ) : (
                    <p className="memory-review__empty">No memories are due for review.</p>
                  )}
                  <h3 id="memory-review-conflicts" tabIndex={-1}>
                    Conflicts and duplicates
                  </h3>
                  {otherReviews.length > 0 ? (
                    <ul className="memory-review-list">{otherReviews.map(renderReviewItem)}</ul>
                  ) : (
                    <p className="memory-review__empty">No conflicts or duplicates.</p>
                  )}
                </>
              ) : null}
            </ReviewDisclosure>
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
                {memories.map((entry) => (
                  <MemoryCard
                    key={entry.id}
                    entry={entry}
                    editing={editingId === entry.id}
                    editText={editText}
                    onEditTextChange={setEditText}
                    editReviewBy={editReviewBy}
                    onEditReviewByChange={setEditReviewBy}
                    editInputRef={editInputRef}
                    editError={editError}
                    savingId={savingId}
                    onSaveEdit={(event) => handleSaveEdit(event, entry)}
                    onCancelEdit={requestCancelEdit}
                    reviewFlags={reviewFlags}
                    cardError={cardError}
                    workingId={workingId}
                    historyOpen={historyOpenId === entry.id}
                    history={histories[entry.id]}
                    historyLoading={historyLoadingId === entry.id}
                    historyError={historyError}
                    onToggleHistory={() => void toggleHistory(entry)}
                    onRestore={(eventId) => void handleRestore(entry, eventId)}
                    onStartEdit={() => requestStartEdit(entry)}
                    confirmDelete={confirmDeleteId === entry.id}
                    onConfirmDelete={() => handleDelete(entry)}
                    onCancelConfirmDelete={() => setConfirmDeleteId(null)}
                    onRequestDelete={() => {
                      setCardError(null);
                      setConfirmForgetId(null);
                      setConfirmDeleteId(entry.id);
                    }}
                    confirmForget={confirmForgetId === entry.id}
                    onConfirmForget={() => handleForget(entry)}
                    onCancelConfirmForget={() => setConfirmForgetId(null)}
                    onRequestForget={() => {
                      setCardError(null);
                      setConfirmDeleteId(null);
                      setConfirmForgetId(entry.id);
                    }}
                    onReview={() => void handleReview(entry, { type: "card" })}
                  />
                ))}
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
