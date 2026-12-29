import type {
  MemoryProposal,
  Note,
  NoteEpistemic,
  NoteProposal,
  NoteStatus,
  PendingProposalItem,
  PendingProposalsResponse,
} from "@refrisson/shared";
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertIcon, CheckIcon } from "../components/Icons";
import { GlassDateReel } from "../components/liquid-glass/glass-date-reel";
import { GlassSelect } from "../components/liquid-glass/glass-select";
import { requestAppRefresh, useAppRefreshSignal } from "../lib/appRefresh";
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

interface MemoryDraft {
  selected: boolean;
  text: string;
}

interface NoteDraft extends NoteProposalDraft {
  selected: boolean;
}

const PAGE_SIZE = 50;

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

export function ProposalsPage() {
  const refreshSignal = useAppRefreshSignal();
  const [searchParams] = useSearchParams();
  const deepKindParam = searchParams.get("kind");
  const deepIdParam = searchParams.get("id");
  const deepLink: { kind: "memory" | "note"; id: string } | null =
    (deepKindParam === "memory" || deepKindParam === "note") && deepIdParam
      ? { kind: deepKindParam, id: deepIdParam }
      : null;
  const [items, setItems] = useState<PendingProposalItem[]>([]);
  const itemsRef = useRef<PendingProposalItem[]>([]);
  const liveNotesRef = useRef<Map<string, Note>>(new Map());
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
    const noteTargets = new Map<string, string>();
    for (const item of combined) {
      if (item.kind !== "note" || item.proposal.action !== "update") continue;
      if (!item.proposal.targetNoteId) continue;
      if (liveNotesRef.current.has(item.proposal.id)) continue;
      noteTargets.set(item.proposal.id, item.proposal.targetNoteId);
    }
    await Promise.all(
      [...noteTargets.entries()].map(async ([proposalId, targetNoteId]) => {
        try {
          const live = await getNote(targetNoteId, signal);
          liveNotesRef.current.set(proposalId, live);
        } catch {
          // Keep proposal values when the live note is unavailable.
        }
      }),
    );
    if (signal?.aborted) return;
    setMemoryDrafts((current) => {
      const next: Record<string, MemoryDraft> = {};
      for (const item of itemsRef.current) {
        if (item.kind !== "memory") continue;
        next[item.proposal.id] = current[item.proposal.id] ?? {
          selected: true,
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
        const live = liveNotesRef.current.get(proposal.id);
        const draft = live ? withLiveNoteDefaults(proposal, initial, live) : initial;
        next[proposal.id] = { selected: true, ...draft };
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
          ...(deepLink ? { kind: deepLink.kind, id: deepLink.id } : {}),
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
  }, [reloadKey, refreshSignal, deepLink?.kind, deepLink?.id]);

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
      setNoteDrafts((current) => {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }

  async function confirmSelected() {
    if (busy || selectedCount === 0) return;
    setBusy("accept");
    setActionError(null);
    const failures: Record<string, string> = {};
    let confirmed = 0;
    for (const item of selectedMemory) {
      const proposal = item.proposal;
      const draft = memoryDrafts[proposal.id];
      try {
        const text = (draft?.text ?? proposal.text).trim();
        if (text.length === 0) throw new Error("Memory proposal text is empty.");
        await acceptMemoryProposal(
          proposal.id,
          proposal.action === "delete" ? proposal.text : text,
        );
        removeItem("memory", proposal.id);
        confirmed += 1;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          setBusy(null);
          return;
        }
        failures[proposal.id] = errorMessage(cause, "Could not confirm this proposal.");
      }
    }
    for (const item of selectedNotes) {
      const proposal = item.proposal;
      const draft = noteDrafts[proposal.id];
      if (!draft) continue;
      try {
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
        removeItem("note", proposal.id);
        confirmed += 1;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          setBusy(null);
          return;
        }
        failures[proposal.id] = errorMessage(cause, "Could not confirm this proposal.");
      }
    }
    setRowErrors(failures);
    if (Object.keys(failures).length > 0) {
      setActionError(
        `Could not confirm ${Object.keys(failures).length} proposal${Object.keys(failures).length === 1 ? "" : "s"}.`,
      );
    }
    if (confirmed > 0) {
      toast.success(`Confirmed ${confirmed} proposal${confirmed === 1 ? "" : "s"}.`, {
        id: "proposals-status",
      });
      requestAppRefresh();
    }
    setBusy(null);
  }

  async function dismissSelected() {
    if (busy || selectedCount === 0) return;
    setBusy("dismiss");
    setActionError(null);
    const failures: Record<string, string> = {};
    let dismissed = 0;
    for (const item of selectedMemory) {
      const proposal = item.proposal;
      try {
        await dismissMemoryProposal(proposal.id);
        removeItem("memory", proposal.id);
        dismissed += 1;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          setBusy(null);
          return;
        }
        failures[proposal.id] = errorMessage(cause, "Could not dismiss this proposal.");
      }
    }
    for (const item of selectedNotes) {
      const proposal = item.proposal;
      try {
        await dismissNoteProposal(proposal.id);
        removeItem("note", proposal.id);
        dismissed += 1;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          setBusy(null);
          return;
        }
        failures[proposal.id] = errorMessage(cause, "Could not dismiss this proposal.");
      }
    }
    setRowErrors(failures);
    if (Object.keys(failures).length > 0) {
      setActionError(
        `Could not dismiss ${Object.keys(failures).length} proposal${Object.keys(failures).length === 1 ? "" : "s"}.`,
      );
    }
    if (dismissed > 0) {
      toast.success(`Dismissed ${dismissed} proposal${dismissed === 1 ? "" : "s"}.`, {
        id: "proposals-status",
      });
      requestAppRefresh();
    }
    setBusy(null);
  }

  return (
    <div className="page-scroll">
      <div className="page-column">
        <p className="page-intro">
          Review pending memory and note proposals in one place. Edit any text before you confirm
          it. Dismissing a proposal does not change memory or notes.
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
        ) : count === 0 && !deepLinkNotice ? (
          <section className="panel" aria-labelledby="proposals-empty-title">
            <h2 id="proposals-empty-title">No pending proposals</h2>
            <p>New memory and note proposals from chat appear here for review.</p>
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
                                  {proposal.targetMemoryId
                                    ? ` · target ${proposal.targetMemoryId}`
                                    : ""}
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
                                  {proposal.targetTitle || proposal.targetNoteId
                                    ? ` · target ${proposal.targetTitle ?? proposal.targetNoteId}`
                                    : ""}
                                </span>
                              </label>
                              {proposal.reason ? (
                                <p className="memory-proposal__reason">{proposal.reason}</p>
                              ) : null}
                              {noteProposalContentChanged(proposal, "title") ? (
                                <>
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
                                </>
                              ) : null}
                              {noteProposalContentChanged(proposal, "tags") ? (
                                <>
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
                                </>
                              ) : null}
                              {noteProposalContentChanged(proposal, "body") ? (
                                <>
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
                                </>
                              ) : null}
                              {proposal.action !== "delete" ? (
                                <>
                                  <GlassSelect
                                    className="w-full"
                                    tempo="quick"
                                    disabled={busy !== null}
                                    label="Status"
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
                                    label="Evidence"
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
                                      Review by
                                    </span>
                                    <GlassDateReel
                                      aria-labelledby={`proposal-note-review-date-label-${proposal.id}`}
                                      className="note-review-reel"
                                      disabled={busy !== null}
                                      intro={false}
                                      mode="date"
                                      onValueChange={(value) =>
                                        setNoteDrafts((current) => ({
                                          ...current,
                                          [proposal.id]: {
                                            ...draft,
                                            reviewBy: reviewByFromDateInput(
                                              typeof value === "string" ? value : "",
                                            ),
                                            touched: { ...draft.touched, reviewBy: true },
                                          },
                                        }))
                                      }
                                      value={reviewDateInputValue(draft.reviewBy) || null}
                                    />
                                  </div>
                                </>
                              ) : null}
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
    </div>
  );
}
