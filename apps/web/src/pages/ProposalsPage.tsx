import type {
  MemoryProposal,
  Note,
  NoteEpistemic,
  NoteProposal,
  NoteStatus,
  PendingProposalItem,
  PendingProposalKind,
  PendingProposalsResponse,
  ProposalAction,
} from "@refrisson/shared";
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { AlertIcon, BackIcon, CheckIcon } from "../components/Icons";
import { InlineConfirm } from "../components/InlineConfirm";
import { GlassSelect } from "../components/liquid-glass/glass-select";
import { ReviewDateField } from "../components/ReviewDateField";
import { TextDiff } from "../components/TextDiff";
import { requestAppRefresh, useAppRefreshSignal } from "../lib/appRefresh";
import { parseNoteTags } from "../lib/chat";
import { ApiError } from "../lib/conversationApi";
import { acceptMemoryProposal, dismissMemoryProposal } from "../lib/memoryApi";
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
} from "../lib/noteProposal";
import { acceptNoteProposal, dismissNoteProposal, getNote } from "../lib/notesApi";
import { listPendingProposals } from "../lib/proposalsApi";
import { useUnsavedChanges } from "../lib/unsavedChanges";
import { usePendingProposalCount } from "../lib/usePendingProposalCount";

interface MemoryDraft {
  selected: boolean;
  text: string;
}

interface NoteDraft extends NoteProposalDraft {
  selected: boolean;
}

type ConfirmState = { type: "accept" } | { type: "dismiss" };

const PAGE_SIZE = 50;
const ACTION_ORDER: readonly ProposalAction[] = ["create", "update", "delete", "merge"];

function actionLabel(action: MemoryProposal["action"] | NoteProposal["action"]): string {
  if (action === "delete") return "Delete";
  if (action === "merge") return "Merge";
  if (action === "update") return "Update";
  return "Create";
}

function itemKey(kind: PendingProposalItem["kind"], id: string): string {
  return `${kind}:${id}`;
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

function shortExcerpt(text: string, max = 60): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length === 0) return "Untitled";
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, max - 1).trimEnd()}…`;
}

function joinList(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

function selectionSummary(
  memoryItems: readonly Extract<PendingProposalItem, { kind: "memory" }>[],
  noteItems: readonly Extract<PendingProposalItem, { kind: "note" }>[],
): string {
  const parts: string[] = [];
  for (const action of ACTION_ORDER) {
    const memoryCount = memoryItems.filter((item) => item.proposal.action === action).length;
    if (memoryCount > 0) {
      if (action === "create") {
        parts.push(`${memoryCount} new ${memoryCount === 1 ? "memory" : "memories"}`);
      } else {
        const noun = action === "update" ? "update" : action === "delete" ? "deletion" : "merge";
        parts.push(`${memoryCount} memory ${noun}${memoryCount === 1 ? "" : "s"}`);
      }
    }
    if (action === "merge") continue;
    const noteCount = noteItems.filter((item) => item.proposal.action === action).length;
    if (noteCount > 0) {
      if (action === "create") {
        parts.push(`${noteCount} new ${noteCount === 1 ? "note" : "notes"}`);
      } else {
        const noun = action === "update" ? "update" : "deletion";
        parts.push(`${noteCount} note ${noun}${noteCount === 1 ? "" : "s"}`);
      }
    }
  }
  return joinList(parts);
}

function memoryDraftDirty(proposal: MemoryProposal, draft: MemoryDraft): boolean {
  return proposal.action !== "delete" && draft.text !== proposal.text;
}

function noteDraftDirty(proposal: NoteProposal, draft: NoteDraft, live: Note | null): boolean {
  if (proposal.action === "delete") return false;
  const initial = initialNoteProposalDraft(proposal);
  const defaults = live ? withLiveNoteDefaults(proposal, initial, live) : initial;
  return (
    draft.title !== defaults.title ||
    draft.body !== defaults.body ||
    draft.tags !== defaults.tags ||
    draft.status !== defaults.status ||
    draft.epistemic !== defaults.epistemic ||
    draft.reviewBy !== defaults.reviewBy
  );
}

export function ProposalsPage() {
  const location = useLocation();
  const fromNotes = (location.state as { from?: string } | null)?.from === "/notes";
  const refreshSignal = useAppRefreshSignal();
  const [searchParams] = useSearchParams();
  const deepKindParam = searchParams.get("kind");
  const deepIdParam = searchParams.get("id");
  const deepLink: { kind: "memory" | "note"; id: string } | null =
    (deepKindParam === "memory" || deepKindParam === "note") && deepIdParam
      ? { kind: deepKindParam, id: deepIdParam }
      : null;
  const activeKind: PendingProposalKind =
    deepKindParam === "note" || deepKindParam === "memory"
      ? deepKindParam
      : fromNotes
        ? "note"
        : "memory";
  const memoryProposalCount = usePendingProposalCount("memory");
  const noteProposalCount = usePendingProposalCount("note");
  const [items, setItems] = useState<PendingProposalItem[]>([]);
  const itemsRef = useRef<PendingProposalItem[]>([]);
  const liveNotesRef = useRef<Map<string, Note | null>>(new Map());
  const [liveNotes, setLiveNotes] = useState<Record<string, Note | null>>({});
  const [count, setCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [deepLinkNotice, setDeepLinkNotice] = useState(false);
  const [focusTargetId, setFocusTargetId] = useState<string | null>(null);
  const [memoryDrafts, setMemoryDrafts] = useState<Record<string, MemoryDraft>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, NoteDraft>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"accept" | "dismiss" | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  function setQueueItems(next: PendingProposalItem[]) {
    const seen = new Set<string>();
    const deduped = next.filter((item) => {
      const key = itemKey(item.kind, item.proposal.id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    itemsRef.current = deduped;
    setItems(deduped);
  }

  async function applyPage(
    response: PendingProposalsResponse,
    replace: boolean,
    signal?: AbortSignal,
  ) {
    let combined = replace ? [...response.items] : [...itemsRef.current, ...response.items];
    if (
      response.requestedItem &&
      !combined.some(
        (item) =>
          itemKey(item.kind, item.proposal.id) ===
          itemKey(
            response.requestedItem?.kind ?? "memory",
            response.requestedItem?.proposal.id ?? "",
          ),
      )
    ) {
      combined = [response.requestedItem, ...combined];
    }
    setQueueItems(combined);
    setRowErrors((current) => {
      const ids = new Set(combined.map((item) => item.proposal.id));
      const next: Record<string, string> = {};
      for (const [id, message] of Object.entries(current)) {
        if (ids.has(id)) next[id] = message;
      }
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
    setCount(response.count);
    setNextCursor(response.nextCursor);
    if (deepLink && replace) {
      setDeepLinkNotice(response.requestedItem === null);
      if (response.requestedItem) setFocusTargetId(response.requestedItem.proposal.id);
    }
    if (replace) liveNotesRef.current.clear();
    const noteProposalIds = new Set(
      combined
        .filter(
          (item): item is Extract<PendingProposalItem, { kind: "note" }> => item.kind === "note",
        )
        .map((item) => item.proposal.id),
    );
    for (const proposalId of liveNotesRef.current.keys()) {
      if (!noteProposalIds.has(proposalId)) liveNotesRef.current.delete(proposalId);
    }
    const noteTargets = new Map<string, string>();
    for (const item of combined) {
      if (item.kind !== "note") continue;
      if (item.proposal.action !== "update" && item.proposal.action !== "delete") continue;
      if (!item.proposal.targetNoteId) {
        liveNotesRef.current.set(item.proposal.id, null);
        continue;
      }
      if (liveNotesRef.current.has(item.proposal.id)) continue;
      noteTargets.set(item.proposal.id, item.proposal.targetNoteId);
    }
    await Promise.all(
      [...noteTargets.entries()].map(async ([proposalId, targetNoteId]) => {
        try {
          const live = await getNote(targetNoteId, signal);
          liveNotesRef.current.set(proposalId, live);
        } catch {
          liveNotesRef.current.set(proposalId, null);
        }
      }),
    );
    if (signal?.aborted) return;
    setLiveNotes(Object.fromEntries(liveNotesRef.current));
    setMemoryDrafts((current) => {
      const next: Record<string, MemoryDraft> = {};
      for (const item of itemsRef.current) {
        if (item.kind !== "memory") continue;
        next[item.proposal.id] = current[item.proposal.id] ?? {
          selected: false,
          text: item.proposal.text,
        };
      }
      return next;
    });
    setNoteDrafts((current) => {
      const next: Record<string, NoteDraft> = {};
      for (const item of itemsRef.current) {
        if (item.kind !== "note") continue;
        const existing = current[item.proposal.id];
        if (existing) {
          next[item.proposal.id] = existing;
          continue;
        }
        const proposal = item.proposal;
        const initial = initialNoteProposalDraft(proposal);
        const live = liveNotesRef.current.get(proposal.id) ?? null;
        const draft = live ? withLiveNoteDefaults(proposal, initial, live) : initial;
        next[proposal.id] = { selected: false, ...draft };
      }
      return next;
    });
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey, deep link, and refreshSignal retry the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setActionError(null);
    setLoadingMore(false);
    void (async () => {
      try {
        const response = await listPendingProposals({
          limit: PAGE_SIZE,
          kind: activeKind,
          ...(deepLink ? { id: deepLink.id } : {}),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        await applyPage(response, true, controller.signal);
      } catch (cause: unknown) {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setError(errorMessage(cause, "Could not load pending proposals."));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [reloadKey, refreshSignal, activeKind, deepLink?.id]);

  const focusId = focusTargetId;
  // biome-ignore lint/correctness/useExhaustiveDependencies: restart focus after the loaded items render.
  useEffect(() => {
    if (!focusId) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const element = document.querySelector(
        `[data-proposal-id="${CSS.escape(focusId)}"]`,
      ) as HTMLElement | null;
      if (!element) return;
      element.scrollIntoView({ block: "center" });
      element.focus({ preventScroll: true });
      setFocusTargetId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusId, items]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setActionError(null);
    try {
      const response = await listPendingProposals({
        limit: PAGE_SIZE,
        kind: activeKind,
        cursor: nextCursor,
      });
      await applyPage(response, false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setActionError(errorMessage(cause, "Could not load more proposals."));
    } finally {
      setLoadingMore(false);
    }
  }

  const selectedMemory = items.filter(
    (item): item is Extract<PendingProposalItem, { kind: "memory" }> =>
      item.kind === "memory" && memoryDrafts[item.proposal.id]?.selected === true,
  );
  const selectedNotes = items.filter(
    (item): item is Extract<PendingProposalItem, { kind: "note" }> =>
      item.kind === "note" && noteDrafts[item.proposal.id]?.selected === true,
  );
  const selectedCount = selectedMemory.length + selectedNotes.length;

  const hasDraftEdits = items.some((item) => {
    if (item.kind === "memory") {
      const draft = memoryDrafts[item.proposal.id];
      return draft ? memoryDraftDirty(item.proposal, draft) : false;
    }
    const draft = noteDrafts[item.proposal.id];
    return draft
      ? noteDraftDirty(item.proposal, draft, liveNotes[item.proposal.id] ?? null)
      : false;
  });

  const unsavedGuard = useUnsavedChanges(hasDraftEdits);

  function removeItem(kind: PendingProposalItem["kind"], id: string) {
    setQueueItems(
      itemsRef.current.filter((item) => !(item.kind === kind && item.proposal.id === id)),
    );
    setCount((current) => Math.max(0, current - 1));
    if (kind === "memory") {
      setMemoryDrafts((current) => {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
    } else {
      liveNotesRef.current.delete(id);
      setLiveNotes((current) => {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
      setNoteDrafts((current) => {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }

  function confirmOnly(kind: PendingProposalKind, id: string, type: ConfirmState["type"]) {
    if (kind === "memory") {
      setMemoryDrafts((current) =>
        Object.fromEntries(
          Object.entries(current).map(([key, draft]) => [key, { ...draft, selected: key === id }]),
        ),
      );
    } else {
      setNoteDrafts((current) =>
        Object.fromEntries(
          Object.entries(current).map(([key, draft]) => [key, { ...draft, selected: key === id }]),
        ),
      );
    }
    setConfirmState({ type });
  }

  async function runBulkAction(action: "accept" | "dismiss") {
    if (busy || selectedCount === 0) return;
    const verb = action === "accept" ? "confirm" : "dismiss";
    const past = action === "accept" ? "Confirmed" : "Dismissed";
    setBusy(action);
    setActionError(null);
    setRowErrors({});
    const failures: Record<string, string> = {};
    let changed = 0;
    for (const item of selectedMemory) {
      const proposal = item.proposal;
      try {
        if (action === "accept") {
          const draft = memoryDrafts[proposal.id];
          const text = (draft?.text ?? proposal.text).trim();
          if (text.length === 0) throw new Error("Memory proposal text is empty.");
          await acceptMemoryProposal(
            proposal.id,
            proposal.action === "delete" ? proposal.text : text,
          );
        } else {
          await dismissMemoryProposal(proposal.id);
        }
        removeItem("memory", proposal.id);
        changed += 1;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          setBusy(null);
          throw new Error("Sign in to continue.");
        }
        failures[proposal.id] = errorMessage(cause, `Could not ${verb} this proposal.`);
      }
    }
    for (const item of selectedNotes) {
      const proposal = item.proposal;
      try {
        if (action === "accept") {
          const draft = noteDrafts[proposal.id];
          if (!draft) continue;
          if (
            noteProposalRequiresTitle(proposal) &&
            draft.title.trim().replace(/\s+/g, " ").length === 0
          ) {
            throw new Error("Note proposal title is empty.");
          }
          if (noteProposalRequiresBody(proposal) && draft.body.trim().length === 0) {
            throw new Error("Note proposal body is empty.");
          }
          await acceptNoteProposal(proposal.id, buildNoteProposalAcceptInput(proposal, draft));
        } else {
          await dismissNoteProposal(proposal.id);
        }
        removeItem("note", proposal.id);
        changed += 1;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          setBusy(null);
          throw new Error("Sign in to continue.");
        }
        failures[proposal.id] = errorMessage(cause, `Could not ${verb} this proposal.`);
      }
    }
    const failureCount = Object.keys(failures).length;
    setRowErrors(failures);
    const failureSummary =
      failureCount > 0
        ? `Could not ${verb} ${failureCount} proposal${failureCount === 1 ? "" : "s"}.`
        : null;
    if (failureSummary) setActionError(failureSummary);
    if (changed > 0) {
      toast.success(`${past} ${changed} proposal${changed === 1 ? "" : "s"}.`, {
        id: "proposals-status",
      });
      requestAppRefresh();
    }
    setBusy(null);
    if (failureSummary) throw new Error(failureSummary);
    setConfirmState(null);
  }

  const selectionText = selectionSummary(selectedMemory, selectedNotes);
  const memoryDeletes = selectedMemory.filter((item) => item.proposal.action === "delete").length;
  const noteDeletes = selectedNotes.filter((item) => item.proposal.action === "delete").length;
  const deleteParts: string[] = [];
  if (memoryDeletes > 0)
    deleteParts.push(`${memoryDeletes} ${memoryDeletes === 1 ? "memory" : "memories"}`);
  if (noteDeletes > 0) deleteParts.push(`${noteDeletes} ${noteDeletes === 1 ? "note" : "notes"}`);
  const deleteSentence = deleteParts.length > 0 ? ` This deletes ${joinList(deleteParts)}.` : "";
  const kindNoun = activeKind === "note" ? "note" : "memory";
  const confirmMessage =
    confirmState?.type === "dismiss"
      ? `Dismiss ${selectedCount} selected ${selectedCount === 1 ? "proposal" : "proposals"}? This removes ${selectionText} from the list. ${activeKind === "note" ? "Notes do" : "Memory does"} not change.`
      : `Confirm ${selectedCount} selected ${selectedCount === 1 ? "proposal" : "proposals"}? This applies ${selectionText}.${deleteSentence}`;
  const confirmLabel = confirmState?.type === "dismiss" ? "Dismiss selected" : "Confirm selected";

  return (
    <div className="page-scroll">
      <div className="page-column">
        <div className="proposals-back">
          <Link
            className="button button--quiet button--compact"
            to={activeKind === "note" ? "/notes" : "/memory"}
          >
            <BackIcon />
            <span>{activeKind === "note" ? "Back to Notes" : "Back to Memory"}</span>
          </Link>
        </div>
        <nav className="proposals-kind-tabs" aria-label="Proposal types">
          <Link
            className="button button--quiet button--compact"
            to="/proposals?kind=memory"
            aria-current={activeKind === "memory" ? "page" : undefined}
          >
            <span>Memory proposals ({memoryProposalCount})</span>
          </Link>
          <Link
            className="button button--quiet button--compact"
            to="/proposals?kind=note"
            aria-current={activeKind === "note" ? "page" : undefined}
          >
            <span>Note proposals ({noteProposalCount})</span>
          </Link>
        </nav>
        <p className="page-intro">
          {activeKind === "note"
            ? "Review note proposals here. Edit fields before you confirm a proposal. Dismiss a proposal to leave notes unchanged."
            : "Review memory proposals here. Edit text before you confirm a proposal. Dismiss a proposal to leave memory unchanged."}
        </p>

        {deepLinkNotice ? (
          <p className="memory-feedback" role="status">
            <span>This proposal is no longer pending.</span>
          </p>
        ) : null}

        {actionError ? (
          <p className="memory-feedback memory-feedback--error" role="alert">
            <AlertIcon />
            <span>{actionError}</span>
          </p>
        ) : null}

        {loading && items.length === 0 ? (
          <section className="panel" role="status" aria-label="Loading proposals">
            <span className="skeleton skeleton--short" />
            <span className="skeleton skeleton--bubble" />
          </section>
        ) : error && items.length === 0 ? (
          <section className="panel" role="alert">
            <div className="panel__head">
              <span className="panel__icon" aria-hidden="true">
                <AlertIcon />
              </span>
              <h2>{activeKind === "note" ? "Note" : "Memory"} proposals could not load</h2>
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
        ) : count === 0 && items.length === 0 ? (
          <section className="panel" aria-labelledby="proposals-empty-title">
            <h2 id="proposals-empty-title">No pending {kindNoun} proposals</h2>
            <p>
              {activeKind === "note"
                ? "New note proposals from chat appear here for review."
                : "New memory proposals from chat appear here for review."}
            </p>
          </section>
        ) : (
          <>
            <section className="panel proposals-bulk-bar" aria-label="Bulk proposal actions">
              <p>
                {selectedCount} of {count} selected
              </p>
              <div className="memory-actions">
                <button
                  type="button"
                  className="button button--primary button--compact"
                  onClick={() => setConfirmState({ type: "accept" })}
                  disabled={busy !== null || selectedCount === 0}
                >
                  <CheckIcon />
                  <span>{busy === "accept" ? "Confirming…" : "Confirm selected"}</span>
                </button>
                <button
                  type="button"
                  className="button button--danger button--compact"
                  onClick={() => setConfirmState({ type: "dismiss" })}
                  disabled={busy !== null || selectedCount === 0}
                >
                  <span>{busy === "dismiss" ? "Dismissing…" : "Dismiss selected"}</span>
                </button>
              </div>
            </section>

            {(() => {
              const memoryItems = items.filter(
                (item): item is Extract<PendingProposalItem, { kind: "memory" }> =>
                  item.kind === "memory",
              );
              const noteItems = items.filter(
                (item): item is Extract<PendingProposalItem, { kind: "note" }> =>
                  item.kind === "note",
              );
              return (
                <>
                  {memoryItems.length > 0 ? (
                    <section className="panel" aria-labelledby="pending-memory-proposals-title">
                      <div className="panel__head">
                        <span className="panel__icon" aria-hidden="true">
                          <CheckIcon />
                        </span>
                        <h2 id="pending-memory-proposals-title">
                          Memory proposals ({memoryItems.length})
                        </h2>
                      </div>
                      <ul className="proposal-review-list">
                        {memoryItems.map((item) => {
                          const proposal = item.proposal;
                          const draft = memoryDrafts[proposal.id];
                          if (!draft) return null;
                          const memoryContext = shortExcerpt(
                            proposal.action === "create"
                              ? proposal.text
                              : (proposal.previousText ?? proposal.text),
                          );
                          return (
                            <li
                              key={proposal.id}
                              className="proposal-review-item"
                              data-proposal-id={proposal.id}
                              data-proposal-kind="memory"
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
                                    setMemoryDrafts((current) => ({
                                      ...current,
                                      [proposal.id]: { ...draft, selected: event.target.checked },
                                    }))
                                  }
                                  disabled={busy !== null}
                                />
                                <span>
                                  <strong>{actionLabel(proposal.action)} memory</strong>
                                  {" · "}
                                  {memoryContext}
                                </span>
                              </label>
                              {proposal.reason ? (
                                <p className="memory-proposal__reason">{proposal.reason}</p>
                              ) : null}
                              {proposal.action === "delete" ? (
                                <div className="proposal-diff">
                                  <span className="memory-proposal__label">Will be deleted</span>
                                  <p className="memory-proposal__reason">
                                    {proposal.previousText ?? proposal.text}
                                  </p>
                                </div>
                              ) : (
                                <>
                                  {proposal.previousText &&
                                  (proposal.action === "update" || proposal.action === "merge") ? (
                                    <div className="proposal-diff">
                                      <span className="memory-proposal__label">
                                        {proposal.action === "merge"
                                          ? "Current memory and merged result"
                                          : "Current and proposed"}
                                      </span>
                                      {draft.text.trim() === proposal.previousText.trim() ? (
                                        <p className="memory-proposal__reason">No changes yet.</p>
                                      ) : (
                                        <TextDiff
                                          before={proposal.previousText}
                                          after={draft.text}
                                          label={
                                            proposal.action === "merge"
                                              ? "Merged memory changes"
                                              : "Memory changes"
                                          }
                                          mode="words"
                                        />
                                      )}
                                    </div>
                                  ) : null}
                                  <label
                                    className="memory-proposal__label"
                                    htmlFor={`proposal-memory-${proposal.id}`}
                                  >
                                    Proposed text ({memoryContext})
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
                                    disabled={busy !== null}
                                  />
                                </>
                              )}
                              <div className="memory-actions proposal-review-item__actions">
                                <button
                                  type="button"
                                  className="button button--primary button--compact"
                                  disabled={busy !== null}
                                  aria-label={`Confirm this memory proposal: ${memoryContext}`}
                                  onClick={() => confirmOnly("memory", proposal.id, "accept")}
                                >
                                  <CheckIcon />
                                  <span>Confirm</span>
                                </button>
                                <button
                                  type="button"
                                  className="button button--danger button--compact"
                                  disabled={busy !== null}
                                  aria-label={`Dismiss this memory proposal: ${memoryContext}`}
                                  onClick={() => confirmOnly("memory", proposal.id, "dismiss")}
                                >
                                  <span>Dismiss</span>
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ) : null}

                  {noteItems.length > 0 ? (
                    <section className="panel" aria-labelledby="pending-note-proposals-title">
                      <div className="panel__head">
                        <span className="panel__icon" aria-hidden="true">
                          <CheckIcon />
                        </span>
                        <h2 id="pending-note-proposals-title">
                          Note proposals ({noteItems.length})
                        </h2>
                      </div>
                      <ul className="proposal-review-list">
                        {noteItems.map((item) => {
                          const proposal = item.proposal;
                          const draft = noteDrafts[proposal.id];
                          if (!draft) return null;
                          const live = liveNotes[proposal.id] ?? null;
                          const liveKnown = Object.hasOwn(liveNotes, proposal.id);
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
                          const hasTitleDiff =
                            showTitle && live !== null && live.title !== draftTitle;
                          const hasTagsDiff =
                            showTags && live !== null && liveTagsText !== draftTagsText;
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
                              {proposal.reason ? (
                                <p className="memory-proposal__reason">{proposal.reason}</p>
                              ) : null}
                              {proposal.action === "delete" ? (
                                <div className="proposal-diff">
                                  <span className="memory-proposal__label">Will be deleted</span>
                                  {live ? (
                                    <>
                                      <p className="memory-proposal__reason">
                                        <strong>{live.title}</strong>
                                      </p>
                                      {live.tags.length > 0 ? (
                                        <p className="memory-proposal__reason">
                                          Tags: {live.tags.join(", ")}
                                        </p>
                                      ) : null}
                                      {live.body.trim().length > 0 ? (
                                        <section
                                          className="text-diff text-diff--lines"
                                          aria-label="Note body to delete"
                                        >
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
                                        Could not load the current note. It may have changed or been
                                        deleted.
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
                                                  <span className="proposal-diff__label">
                                                    Title
                                                  </span>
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
                                            <p className="memory-proposal__reason">
                                              No content changes yet.
                                            </p>
                                          )
                                        ) : (
                                          <p className="memory-proposal__reason">
                                            Content stays the same.
                                          </p>
                                        )
                                      ) : liveKnown ? (
                                        <p className="memory-proposal__reason">
                                          Could not load the current note for comparison.
                                        </p>
                                      ) : (
                                        <p className="memory-proposal__reason">
                                          Loading current note…
                                        </p>
                                      )}
                                    </div>
                                  ) : null}
                                  {showTitle ? (
                                    <>
                                      <label
                                        className="memory-proposal__label"
                                        htmlFor={`proposal-note-title-${proposal.id}`}
                                      >
                                        Title ({noteContext})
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
                                    </>
                                  ) : null}
                                  {showTags ? (
                                    <>
                                      <label
                                        className="memory-proposal__label"
                                        htmlFor={`proposal-note-tags-${proposal.id}`}
                                      >
                                        Tags ({noteContext})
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
                                    </>
                                  ) : null}
                                  {showBody ? (
                                    <>
                                      <label
                                        className="memory-proposal__label"
                                        htmlFor={`proposal-note-body-${proposal.id}`}
                                      >
                                        Body ({noteContext})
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
                                    label={`Status (${noteContext})`}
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
                                    value={draft.status}
                                  />
                                  <GlassSelect
                                    className="w-full"
                                    tempo="quick"
                                    disabled={busy !== null}
                                    label={`Evidence (${noteContext})`}
                                    onValueChange={(value) =>
                                      setNoteDrafts((current) => ({
                                        ...current,
                                        [proposal.id]: {
                                          ...draft,
                                          epistemic:
                                            value && value !== "none"
                                              ? (value as NoteEpistemic)
                                              : null,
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
                                    value={draft.epistemic ?? "none"}
                                  />
                                  <div className="note-field">
                                    <span
                                      className="note-field__label"
                                      id={`proposal-note-review-date-label-${proposal.id}`}
                                    >
                                      Review by ({noteContext})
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
                                      value={reviewDateInputValue(draft.reviewBy)}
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
                        })}
                      </ul>
                    </section>
                  ) : null}
                </>
              );
            })()}

            {nextCursor ? (
              <div className="memory-actions">
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={() => void loadMore()}
                  disabled={loadingMore || busy !== null}
                >
                  <span>{loadingMore ? "Loading…" : "Load more"}</span>
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
      {confirmState ? (
        <InlineConfirm
          message={confirmMessage}
          confirmLabel={confirmLabel}
          busy={busy !== null}
          onConfirm={() => runBulkAction(confirmState.type)}
          onCancel={() => {
            if (busy === null) setConfirmState(null);
          }}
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
    </div>
  );
}
