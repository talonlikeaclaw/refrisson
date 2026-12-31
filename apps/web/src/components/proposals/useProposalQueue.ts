import type {
  MemoryProposal,
  Note,
  NoteProposal,
  PendingProposalItem,
  PendingProposalKind,
  PendingProposalsResponse,
} from "@refrisson/shared";
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../lib/apiClient";
import { requestScopedRefresh, useAppRefreshSignal } from "../../lib/appRefresh";
import { acceptMemoryProposal, dismissMemoryProposal } from "../../lib/memoryApi";
import {
  buildNoteProposalAcceptInput,
  initialNoteProposalDraft,
  type NoteProposalDraft,
  noteProposalRequiresBody,
  noteProposalRequiresTitle,
  withLiveNoteDefaults,
} from "../../lib/noteProposal";
import { acceptNoteProposal, dismissNoteProposal, getNote } from "../../lib/notesApi";
import { listPendingProposals } from "../../lib/proposalsApi";
import { redirectIfUnauthorized } from "../../lib/requestValidation";

export interface MemoryDraft {
  selected: boolean;
  text: string;
}

export interface NoteDraft extends NoteProposalDraft {
  selected: boolean;
}

export type ConfirmState =
  | { type: "accept"; target: { kind: PendingProposalKind; id: string } | null }
  | { type: "dismiss"; target: { kind: PendingProposalKind; id: string } | null };

const PAGE_SIZE = 50;

type NoteLookup = { status: "pending" } | { status: "settled"; note: Note | null };

interface QueueGeneration {
  key: string;
  controller: AbortController;
  loadMoreController: AbortController | null;
}

function itemKey(kind: PendingProposalItem["kind"], id: string): string {
  return `${kind}:${id}`;
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

function memoryDraftDirty(proposal: MemoryProposal, draft: MemoryDraft): boolean {
  return proposal.action !== "delete" && draft.text !== proposal.text;
}

function noteDraftDirty(proposal: NoteProposal, draft: NoteDraft, live: Note | null): boolean {
  if (proposal.action === "delete") return false;
  const initial = initialNoteProposalDraft(proposal);
  const defaults = live ? withLiveNoteDefaults(proposal, initial, live) : initial;
  const effective = live ? withLiveNoteDefaults(proposal, draft, live) : draft;
  return (
    effective.title !== defaults.title ||
    effective.body !== defaults.body ||
    effective.tags !== defaults.tags ||
    effective.status !== defaults.status ||
    effective.epistemic !== defaults.epistemic ||
    effective.reviewBy !== defaults.reviewBy
  );
}

export interface UseProposalQueueParams {
  activeKind: PendingProposalKind;
  deepLink: { kind: "memory" | "note"; id: string } | null;
}

export function useProposalQueue({ activeKind, deepLink }: UseProposalQueueParams) {
  const [memoryProposalCount, setMemoryProposalCount] = useState(0);
  const [noteProposalCount, setNoteProposalCount] = useState(0);
  const [items, setItems] = useState<PendingProposalItem[]>([]);
  const itemsRef = useRef<PendingProposalItem[]>([]);
  const generationRef = useRef<QueueGeneration | null>(null);
  const prevActiveKindRef = useRef<PendingProposalKind | null>(null);
  const noteLookupRef = useRef<Map<string, NoteLookup>>(new Map());
  const nextCursorRef = useRef<string | null>(null);
  const [liveNotes, setLiveNotes] = useState<Record<string, Note | null>>({});
  const [count, setCount] = useState(0);
  const [nextCursor, setNextCursorState] = useState<string | null>(null);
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
  const refreshSignal = useAppRefreshSignal("proposals");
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

  function setNextCursor(value: string | null) {
    nextCursorRef.current = value;
    setNextCursorState(value);
  }

  function isCurrentGeneration(gen: QueueGeneration | null): boolean {
    return gen !== null && generationRef.current === gen && !gen.controller.signal.aborted;
  }

  function publishLiveNote(gen: QueueGeneration, targetNoteId: string, note: Note | null) {
    if (!isCurrentGeneration(gen)) return;
    setLiveNotes((current) =>
      Object.hasOwn(current, targetNoteId) && current[targetNoteId] === note
        ? current
        : { ...current, [targetNoteId]: note },
    );
  }

  function startNoteLookup(gen: QueueGeneration, targetNoteId: string) {
    const existing = noteLookupRef.current.get(targetNoteId);
    if (existing?.status === "settled") {
      publishLiveNote(gen, targetNoteId, existing.note);
      return;
    }
    if (existing?.status === "pending") return;
    noteLookupRef.current.set(targetNoteId, { status: "pending" });
    void getNote(targetNoteId, gen.controller.signal)
      .then((note) => {
        if (!isCurrentGeneration(gen)) return;
        noteLookupRef.current.set(targetNoteId, { status: "settled", note });
        publishLiveNote(gen, targetNoteId, note);
      })
      .catch((cause: unknown) => {
        if (gen.controller.signal.aborted || !isCurrentGeneration(gen)) return;
        if (cause instanceof ApiError && cause.status === 401) {
          redirectIfUnauthorized(cause);
          return;
        }
        noteLookupRef.current.set(targetNoteId, { status: "settled", note: null });
        publishLiveNote(gen, targetNoteId, null);
      });
  }

  function applyPage(response: PendingProposalsResponse, replace: boolean, gen: QueueGeneration) {
    if (!isCurrentGeneration(gen)) return;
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
    setMemoryProposalCount(response.memoryCount);
    setNoteProposalCount(response.noteCount);
    setNextCursor(response.nextCursor);
    if (deepLink && replace) {
      setDeepLinkNotice(response.requestedItem === null);
      if (response.requestedItem) setFocusTargetId(response.requestedItem.proposal.id);
    }
    if (replace) setLiveNotes({});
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
        next[item.proposal.id] = current[item.proposal.id] ?? {
          selected: false,
          ...initialNoteProposalDraft(item.proposal),
        };
      }
      return next;
    });
    const targets = new Set<string>();
    for (const item of combined) {
      if (item.kind !== "note") continue;
      if (item.proposal.action !== "update" && item.proposal.action !== "delete") continue;
      if (item.proposal.targetNoteId) targets.add(item.proposal.targetNoteId);
    }
    // Publish settled results synchronously, then start/attach pending lookups.
    if (replace) {
      const settled: Record<string, Note | null> = {};
      for (const targetNoteId of targets) {
        const lookup = noteLookupRef.current.get(targetNoteId);
        if (lookup?.status === "settled") settled[targetNoteId] = lookup.note;
      }
      if (Object.keys(settled).length > 0) setLiveNotes(settled);
    }
    for (const targetNoteId of targets) startNoteLookup(gen, targetNoteId);
  }
  const generationKey = `${activeKind}:${deepLink?.id ?? ""}:${reloadKey}:${refreshSignal}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: generationKey bundles activeKind, deep link, reloadKey, refreshSignal.
  useEffect(() => {
    const gen: QueueGeneration = {
      key: generationKey,
      controller: new AbortController(),
      loadMoreController: null,
    };
    generationRef.current = gen;
    noteLookupRef.current = new Map();
    setLiveNotes({});
    if (prevActiveKindRef.current !== null && prevActiveKindRef.current !== activeKind) {
      setBusy(null);
      setConfirmState(null);
    }
    prevActiveKindRef.current = activeKind;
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
          signal: gen.controller.signal,
        });
        if (!isCurrentGeneration(gen)) return;
        applyPage(response, true, gen);
      } catch (cause: unknown) {
        if (!isCurrentGeneration(gen)) return;
        if (cause instanceof ApiError && cause.status === 401) {
          redirectIfUnauthorized(cause);
          return;
        }
        setError(errorMessage(cause, "Could not load pending proposals."));
      } finally {
        if (isCurrentGeneration(gen)) setLoading(false);
      }
    })();
    return () => {
      gen.controller.abort();
      gen.loadMoreController?.abort();
      if (generationRef.current === gen) generationRef.current = null;
    };
  }, [generationKey]);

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
    const gen = generationRef.current;
    const capturedCursor = nextCursorRef.current;
    if (!gen || !capturedCursor || gen.loadMoreController) return;
    const controller = new AbortController();
    gen.loadMoreController = controller;
    setLoadingMore(true);
    setActionError(null);
    try {
      const response = await listPendingProposals({
        limit: PAGE_SIZE,
        kind: activeKind,
        cursor: capturedCursor,
        signal: controller.signal,
      });
      if (!isCurrentGeneration(gen) || controller.signal.aborted) return;
      if (nextCursorRef.current !== capturedCursor) return;
      applyPage(response, false, gen);
    } catch (cause) {
      if (!isCurrentGeneration(gen) || controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
        return;
      }
      setActionError(errorMessage(cause, "Could not load more proposals."));
    } finally {
      if (gen.loadMoreController === controller) gen.loadMoreController = null;
      if (isCurrentGeneration(gen)) setLoadingMore(false);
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
      ? noteDraftDirty(
          item.proposal,
          draft,
          item.proposal.targetNoteId ? (liveNotes[item.proposal.targetNoteId] ?? null) : null,
        )
      : false;
  });
  function removeItem(kind: PendingProposalItem["kind"], id: string) {
    setQueueItems(
      itemsRef.current.filter((item) => !(item.kind === kind && item.proposal.id === id)),
    );
    setCount((current) => Math.max(0, current - 1));
    if (kind === "memory") setMemoryProposalCount((c) => Math.max(0, c - 1));
    else setNoteProposalCount((c) => Math.max(0, c - 1));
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
  function confirmOnly(kind: PendingProposalKind, id: string, type: ConfirmState["type"]) {
    setConfirmState({ type, target: { kind, id } });
  }

  async function runBulkAction(action: "accept" | "dismiss") {
    const target = confirmState?.target ?? null;
    const targetMemory = (
      target
        ? items.filter(
            (item): item is Extract<PendingProposalItem, { kind: "memory" }> =>
              item.kind === "memory" && item.proposal.id === target.id && target.kind === "memory",
          )
        : selectedMemory
    ) as typeof selectedMemory;
    const targetNotes = (
      target
        ? items.filter(
            (item): item is Extract<PendingProposalItem, { kind: "note" }> =>
              item.kind === "note" && item.proposal.id === target.id && target.kind === "note",
          )
        : selectedNotes
    ) as typeof selectedNotes;
    if (busy) return;
    if (target ? targetMemory.length + targetNotes.length === 0 : selectedCount === 0) return;
    const gen = generationRef.current;
    const verb = action === "accept" ? "confirm" : "dismiss";
    const past = action === "accept" ? "Confirmed" : "Dismissed";
    // Invalidate outstanding pagination before optimistic removal.
    if (gen) {
      gen.loadMoreController?.abort();
      gen.loadMoreController = null;
      if (isCurrentGeneration(gen)) setLoadingMore(false);
    }
    if (isCurrentGeneration(gen)) {
      setBusy(action);
      setActionError(null);
      setRowErrors({});
    }
    const failures: Record<string, string> = {};
    let changed = 0;
    let acceptedMemory = false;
    let acceptedNote = false;
    for (const item of targetMemory) {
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
        if (isCurrentGeneration(gen)) removeItem("memory", proposal.id);
        changed += 1;
        if (action === "accept") acceptedMemory = true;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          if (isCurrentGeneration(gen)) {
            redirectIfUnauthorized(cause);
            setBusy(null);
          }
          throw new Error("Sign in to continue.");
        }
        failures[proposal.id] = errorMessage(cause, `Could not ${verb} this proposal.`);
      }
    }
    for (const item of targetNotes) {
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
        if (isCurrentGeneration(gen)) removeItem("note", proposal.id);
        changed += 1;
        if (action === "accept") acceptedNote = true;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          if (isCurrentGeneration(gen)) {
            redirectIfUnauthorized(cause);
            setBusy(null);
          }
          throw new Error("Sign in to continue.");
        }
        failures[proposal.id] = errorMessage(cause, `Could not ${verb} this proposal.`);
      }
    }
    const failureCount = Object.keys(failures).length;
    const failureSummary =
      failureCount > 0
        ? `Could not ${verb} ${failureCount} proposal${failureCount === 1 ? "" : "s"}.`
        : null;
    const current = isCurrentGeneration(gen);
    if (current) {
      setRowErrors(failures);
      if (failureSummary) setActionError(failureSummary);
      setBusy(null);
      if (!failureSummary) setConfirmState(null);
    }
    if (changed > 0) {
      toast.success(`${past} ${changed} proposal${changed === 1 ? "" : "s"}.`, {
        id: "proposals-status",
      });
      requestScopedRefresh("proposals");
      if (acceptedMemory) requestScopedRefresh("memory");
      if (acceptedNote) requestScopedRefresh("notes");
    }
    if (failureSummary && current) throw new Error(failureSummary);
  }
  return {
    memoryProposalCount,
    noteProposalCount,
    items,
    liveNotes,
    count,
    nextCursor,
    deepLinkNotice,
    setDeepLinkNotice,
    memoryDrafts,
    setMemoryDrafts,
    noteDrafts,
    setNoteDrafts,
    rowErrors,
    setRowErrors,
    loading,
    loadingMore,
    error,
    setError,
    actionError,
    setActionError,
    busy,
    confirmState,
    setConfirmState,
    setReloadKey,
    loadMore,
    selectedMemory,
    selectedNotes,
    selectedCount,
    hasDraftEdits,
    confirmOnly,
    runBulkAction,
  };
}
