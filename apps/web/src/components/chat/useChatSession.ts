import type {
  ChatStreamEvent,
  Conversation,
  MemoryProposal,
  ModelSelection,
  NoteProposal,
  NoteSummary,
  ThinkingLevel,
} from "@refrisson/shared";
import type { Dispatch, FormEvent, KeyboardEvent, SetStateAction } from "react";
import { useEffect, useRef, useState } from "react";
import { type SetURLSearchParams, useBlocker } from "react-router-dom";
import { ApiError } from "../../lib/apiClient";
import { requestScopedRefresh } from "../../lib/appRefresh";
import { sortConversations, toUiMessage, type UiMessage } from "../../lib/chat";
import {
  type ChatError,
  chatErrorFromCause,
  isAbortError,
  messageFromCause,
} from "../../lib/chatErrors";
import {
  attachConversationStream,
  createConversation,
  createIdempotencyKey,
  deleteConversation,
  editMessage,
  getConversation,
  getMessageAnnotations,
  listMessages,
  retryMessage,
  type StreamRequestOptions,
  sendMessage,
  stopConversation,
} from "../../lib/conversationApi";
import { waitForOnline } from "../../lib/online";
import {
  clearChatDraft,
  clearLastConversation,
  readChatDraft,
  readChatSearchEnabled,
  readLastConversationId,
  saveChatSearchEnabled,
  saveLastConversation,
  transferChatDraft,
  writeChatDraft,
} from "../../lib/preferences";
import { isStandaloneDisplay } from "../../lib/pwa";
import { redirectIfUnauthorized } from "../../lib/requestValidation";

interface DraftSnapshot {
  accountId: string;
  conversationId: string | null;
  revision: string | null;
}

interface PendingSend {
  conversationId: string;
  content: string;
  idempotencyKey: string;
  search: boolean;
  draftAccountId?: string;
  draftConversationId?: string | null;
  draftRevision?: string | null;
}

interface TurnRequest {
  kind: "send" | "retry" | "edit";
  conversationId: string;
  idempotencyKey: string;
  assistantId: string;
  search: boolean;
  userId?: string;
  content?: string;
  messageId?: string;
  draft?: DraftSnapshot;
  attemptId?: number;
}

const RECONNECT_ATTEMPTS = 2;

function isReconnectableError(cause: unknown): boolean {
  if (cause instanceof ApiError) return cause.code === "IDEMPOTENCY_IN_PROGRESS";
  return cause instanceof TypeError || !navigator.onLine;
}

function waitWithSignal(signal: AbortSignal, ms: number): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const handleAbort = () => {
    window.clearTimeout(timer);
    resolve(false);
  };
  const timer = window.setTimeout(() => {
    signal.removeEventListener("abort", handleAbort);
    resolve(true);
  }, ms);
  signal.addEventListener("abort", handleAbort, { once: true });
  return promise;
}

export interface UseChatSessionParams {
  accountId: string;
  searchParams: URLSearchParams;
  setSearchParams: SetURLSearchParams;
  locationKey: string;
  online: boolean;
  newChatModel: ModelSelection | null;
  newChatThinkingLevel: ThinkingLevel | null;
  setNewChatModel: Dispatch<SetStateAction<ModelSelection | null>>;
  setNewChatThinkingLevel: Dispatch<SetStateAction<ThinkingLevel | null>>;
  setHistoryRefreshKey: Dispatch<SetStateAction<number>>;
  setConversations: Dispatch<SetStateAction<Conversation[]>>;
  setHistoryOpen: Dispatch<SetStateAction<boolean>>;
}

export function useChatSession(params: UseChatSessionParams) {
  const {
    accountId,
    searchParams,
    setSearchParams,
    locationKey,
    online,
    newChatModel,
    newChatThinkingLevel,
    setNewChatModel,
    setNewChatThinkingLevel,
    setHistoryRefreshKey,
    setConversations,
    setHistoryOpen,
  } = params;
  const urlConversationId = searchParams.get("conversation");
  const targetMessageId = searchParams.get("message");
  const [ephemeralConversationId, setEphemeralConversationId] = useState<string | null>(null);
  const [incognitoMode, setIncognitoMode] = useState(false);
  const selectedId = ephemeralConversationId ?? urlConversationId;
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const restoreAttemptedRef = useRef(false);
  const persistLastChatRef = useRef(false);
  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;
  const sendAttemptRef = useRef(0);
  const inFlightSendTextRef = useRef<string | null>(null);

  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [messageCursor, setMessageCursor] = useState<string | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<"idle" | "streaming">("idle");
  const [reconnecting, setReconnecting] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [error, setError] = useState<ChatError | null>(null);
  const [olderLoadError, setOlderLoadError] = useState<string | null>(null);
  const [incognitoConfirmOpen, setIncognitoConfirmOpen] = useState(false);
  const [pendingSend, setPendingSend] = useState<PendingSend | null>(null);
  const [messageErrors, setMessageErrors] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [searchEnabled, setSearchEnabled] = useState(false);
  const searchEnabledRef = useRef(false);
  searchEnabledRef.current = searchEnabled;
  const previousSearchConversationRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedId) {
      previousSearchConversationRef.current = null;
      return;
    }
    const stored = readChatSearchEnabled(accountId, selectedId);
    if (stored !== null) {
      setSearchEnabled(stored);
    } else if (previousSearchConversationRef.current === null) {
      saveChatSearchEnabled(accountId, selectedId, searchEnabledRef.current);
    } else {
      setSearchEnabled(false);
    }
    previousSearchConversationRef.current = selectedId;
  }, [accountId, selectedId]);
  function toggleSearchEnabled() {
    const next = !searchEnabledRef.current;
    setSearchEnabled(next);
    if (selectedId) saveChatSearchEnabled(accountId, selectedId, next);
  }
  const [contextStatus, setContextStatus] = useState<string | null>(null);
  const [conversationReloadKey, setConversationReloadKey] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const stickToBottomRef = useRef(true);
  const lastThreadScrollTopRef = useRef(0);
  const suppressFollowRef = useRef(false);
  const scrollRequestTimerRef = useRef<number | null>(null);
  const [showLatest, setShowLatest] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const streamConversationRef = useRef<string | null>(null);
  const loadRequestRef = useRef(0);
  const messageCursorRef = useRef<string | null>(null);
  const reloadTokenRef = useRef(0);
  const reloadControllerRef = useRef<AbortController | null>(null);
  const annotationControllersRef = useRef<Set<AbortController>>(new Set());
  const annotationSeqRef = useRef(0);
  const annotationTokenByMessageRef = useRef<Map<string, number>>(new Map());
  const activeAnnotationCountRef = useRef(0);
  const savedNoteRevisionRef = useRef<Map<string, number>>(new Map());
  const savedNoteSeqRef = useRef(0);
  const proposalJournalRef = useRef<{
    revision: number;
    upserts: Array<{
      revision: number;
      messageId: string;
      kind: "memory" | "note";
      proposal: MemoryProposal | NoteProposal;
    }>;
    removals: Array<{ revision: number; kind: "memory" | "note"; proposalId: string }>;
  }>({ revision: 0, upserts: [], removals: [] });
  const deltaBatchRef = useRef<{
    controller: AbortController | null;
    assistantId: string;
    conversationId: string;
    text: string;
    frameId: number | null;
  } | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const reloadMessagesRef = useRef<((conversationId: string) => Promise<void>) | null>(null);
  const editInputRef = useRef<HTMLTextAreaElement>(null);
  const selectionMatches = selectedId === null || activeConversation?.id === selectedId;
  const visibleMessages = selectionMatches ? messages : [];
  const threadCursor = selectionMatches ? messageCursor : null;
  const selectionUnavailable = selectedId !== null && !selectionMatches;
  const selectionLoading = loadingMessages || (selectionUnavailable && !loadFailed);

  const incognitoActive = incognitoMode || activeConversation?.incognito === true;
  const incognitoActiveRef = useRef(incognitoActive);
  incognitoActiveRef.current = incognitoActive;
  const restorableConversationId =
    activeConversation &&
    activeConversation.id === urlConversationId &&
    !activeConversation.incognito
      ? urlConversationId
      : null;
  const draftTarget = incognitoActive ? undefined : selectedId;
  const hasMessages = visibleMessages.length > 0;
  const incognitoLive = incognitoActive && hasMessages;
  const incognitoBypassRef = useRef(false);
  const incognitoBlocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (incognitoBypassRef.current) return false;
    return (
      incognitoLive &&
      (nextLocation.pathname !== currentLocation.pathname ||
        nextLocation.search !== currentLocation.search)
    );
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: location.key resets the one-shot bypass after navigation lands.
  useEffect(() => {
    incognitoBypassRef.current = false;
  }, [locationKey]);
  function resetThreadFollow() {
    stickToBottomRef.current = true;
    lastThreadScrollTopRef.current = 0;
    setShowLatest(false);
  }

  function setComposerDraft(value: string): void {
    setInput(value);
    if (draftTarget === undefined) return;
    writeChatDraft(accountId, draftTarget, value);
  }

  function captureDraftSnapshot(): DraftSnapshot {
    if (draftTarget === undefined) {
      return { accountId, conversationId: null, revision: null };
    }
    const stored = readChatDraft(accountId, draftTarget);
    return { accountId, conversationId: draftTarget, revision: stored?.revision ?? null };
  }
  useEffect(() => {
    if (restoreAttemptedRef.current) return;
    restoreAttemptedRef.current = true;
    if (urlConversationId || searchParams.get("message") || searchParams.get("new") === "1") return;
    if (ephemeralConversationId || incognitoMode) return;
    const lastConversationId = readLastConversationId(accountId);
    if (lastConversationId) {
      setSearchParams({ conversation: lastConversationId }, { replace: true });
    }
  }, [
    accountId,
    ephemeralConversationId,
    incognitoMode,
    searchParams,
    setSearchParams,
    urlConversationId,
  ]);

  useEffect(() => {
    if (!restorableConversationId) return undefined;
    persistLastChatRef.current = true;
    saveLastConversation(accountId, restorableConversationId);
    return () => {
      if (persistLastChatRef.current) saveLastConversation(accountId, restorableConversationId);
    };
  }, [accountId, restorableConversationId]);
  useEffect(() => {
    if (!editingId) return undefined;
    const frame = window.requestAnimationFrame(() => editInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [editingId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!ephemeralConversationId) return undefined;
    const handlePageHide = () => {
      void fetch(`/api/conversations/${encodeURIComponent(ephemeralConversationId)}`, {
        method: "DELETE",
        credentials: "same-origin",
        keepalive: true,
      });
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      handlePageHide();
    };
  }, [ephemeralConversationId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: conversationReloadKey retries the conversation load.
  useEffect(() => {
    if (streamConversationRef.current && streamConversationRef.current !== selectedId) {
      abortRef.current?.abort();
      streamConversationRef.current = null;
    }

    if (selectedId !== null && selectedId === streamConversationRef.current) {
      return;
    }

    const requestToken = ++loadRequestRef.current;
    for (const c of annotationControllersRef.current) c.abort();
    annotationControllersRef.current.clear();
    reloadControllerRef.current?.abort();
    proposalJournalRef.current = { revision: 0, upserts: [], removals: [] };
    stickToBottomRef.current = true;
    lastThreadScrollTopRef.current = 0;
    setShowLatest(false);
    setEditingId(null);
    setEditDraft("");
    setError(null);
    setOlderLoadError(null);
    setLoadFailed(false);
    setPendingSend(null);
    setMessageErrors({});
    setReconnecting(false);
    setInput(selectedId ? "" : (readChatDraft(accountId, null)?.text ?? ""));
    setMessages([]);
    setCursor(null);
    setActiveConversation(null);
    setContextStatus(null);

    if (!selectedId) {
      setLoadingMessages(false);
      return;
    }

    const controller = new AbortController();
    setLoadingMessages(true);
    Promise.all([
      getConversation(selectedId, controller.signal),
      listMessages(selectedId, { limit: 100 }, controller.signal),
    ])
      .then(([conversation, page]) => {
        if (controller.signal.aborted || loadRequestRef.current !== requestToken) return;
        if (selectedIdRef.current !== selectedId) return;
        setLoadFailed(false);
        setActiveConversation(conversation);
        setIncognitoMode(conversation.incognito);
        if (conversation.incognito) {
          setInput("");
        } else {
          setInput(readChatDraft(accountId, selectedId)?.text ?? "");
        }
        const loaded = page.messages.map(toUiMessage);
        setMessages(loaded);
        setCursor(page.nextCursor);
        setLoadingMessages(false);
        const activeReply = [...loaded]
          .reverse()
          .find((message) => message.role === "assistant" && message.status === "streaming");
        if (activeReply) {
          void attachToActiveStream(selectedId, activeReply.id);
        }
        if (!conversation.incognito) {
          void hydrateAnnotations(selectedId, loaded, controller.signal);
        }
      })
      .catch((cause: unknown) => {
        if (
          controller.signal.aborted ||
          loadRequestRef.current !== requestToken ||
          isAbortError(cause)
        ) {
          return;
        }
        if (cause instanceof ApiError && cause.status === 401) {
          redirectIfUnauthorized(cause);
          return;
        }
        if (cause instanceof ApiError && (cause.status === 404 || cause.status === 403)) {
          clearLastConversation(accountId);
        }
        setLoadFailed(true);
        setError(chatErrorFromCause(cause, "Could not load this conversation."));
      })
      .finally(() => {
        if (!controller.signal.aborted && loadRequestRef.current === requestToken) {
          setLoadingMessages(false);
        }
      });

    return () => {
      controller.abort();
      for (const c of annotationControllersRef.current) c.abort();
      annotationControllersRef.current.clear();
      reloadControllerRef.current?.abort();
      discardDeltaBatch();
    };
  }, [accountId, selectedId, conversationReloadKey]);
  function setCursor(value: string | null) {
    messageCursorRef.current = value;
    setMessageCursor(value);
  }

  function recordProposalUpsert(
    messageId: string,
    kind: "memory" | "note",
    proposal: MemoryProposal | NoteProposal,
  ) {
    const journal = proposalJournalRef.current;
    journal.revision += 1;
    journal.upserts.push({ revision: journal.revision, messageId, kind, proposal });
  }

  function recordProposalRemoval(kind: "memory" | "note", proposalId: string) {
    const journal = proposalJournalRef.current;
    journal.revision += 1;
    journal.removals.push({ revision: journal.revision, kind, proposalId });
  }

  async function loadOlderMessages() {
    const conversationId = selectedId;
    const capturedCursor = messageCursorRef.current;
    if (!conversationId || !capturedCursor || loadingMessages) return;
    const epoch = loadRequestRef.current;
    const reloadToken = reloadTokenRef.current;
    setLoadingMessages(true);
    setOlderLoadError(null);
    const stale = () =>
      loadRequestRef.current !== epoch ||
      selectedIdRef.current !== conversationId ||
      reloadTokenRef.current !== reloadToken ||
      messageCursorRef.current !== capturedCursor;
    try {
      const page = await listMessages(conversationId, { cursor: capturedCursor, limit: 100 });
      if (stale()) return;
      const older = page.messages.map(toUiMessage);
      const olderIds = new Set(older.map((message) => message.id));
      setMessages((current) => [...older, ...current.filter((m) => !olderIds.has(m.id))]);
      setCursor(page.nextCursor);
      if (!incognitoActiveRef.current) void hydrateAnnotations(conversationId, older);
    } catch (cause) {
      if (stale() || isAbortError(cause)) return;
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
        return;
      }
      setOlderLoadError(messageFromCause(cause, "Could not load older messages."));
    } finally {
      if (loadRequestRef.current === epoch && selectedIdRef.current === conversationId) {
        setLoadingMessages(false);
      }
    }
  }

  async function hydrateAnnotations(
    conversationId: string,
    rows: readonly UiMessage[],
    externalSignal?: AbortSignal,
  ) {
    const ids = [
      ...new Set(
        rows
          .filter((row) => row.role === "assistant" && row.status !== "streaming")
          .map((row) => row.id),
      ),
    ];
    if (ids.length === 0 || incognitoActiveRef.current) return;
    const epoch = loadRequestRef.current;
    const seq = ++annotationSeqRef.current;
    for (const id of ids) annotationTokenByMessageRef.current.set(id, seq);
    const snapshotRevision = proposalJournalRef.current.revision;
    const snapshotSavedSeq = savedNoteSeqRef.current;
    const controller = new AbortController();
    annotationControllersRef.current.add(controller);
    activeAnnotationCountRef.current += 1;
    const abortFromExternal = () => controller.abort();
    externalSignal?.addEventListener("abort", abortFromExternal, { once: true });
    const stale = () =>
      controller.signal.aborted ||
      selectedIdRef.current !== conversationId ||
      loadRequestRef.current !== epoch;
    try {
      const resp = await getMessageAnnotations(
        conversationId,
        ids.slice(0, 100),
        controller.signal,
      );
      if (stale()) return;
      const memBySource = new Map<string, MemoryProposal[]>();
      const noteBySource = new Map<string, NoteProposal[]>();
      for (const item of resp.proposals) {
        const source = item.proposal.sourceMessageId;
        if (!source) continue;
        if (item.kind === "memory") {
          const group = memBySource.get(source) ?? [];
          group.push(item.proposal);
          memBySource.set(source, group);
        } else {
          const group = noteBySource.get(source) ?? [];
          group.push(item.proposal);
          noteBySource.set(source, group);
        }
      }
      const savedBySource = new Map<string, NoteSummary>();
      if (resp.savedNotes) {
        for (const note of resp.savedNotes) {
          if (note.sourceMessageId) savedBySource.set(note.sourceMessageId, note);
        }
      }
      const applicable = new Set(
        ids.filter((id) => annotationTokenByMessageRef.current.get(id) === seq),
      );
      const journal = proposalJournalRef.current;
      const upserts = journal.upserts.filter((entry) => entry.revision > snapshotRevision);
      const removals = journal.removals.filter((entry) => entry.revision > snapshotRevision);
      setMessages((current) =>
        current.map((message) => {
          if (!applicable.has(message.id) || message.status === "streaming") return message;
          let proposals = memBySource.get(message.id) ?? [];
          let noteProposals = noteBySource.get(message.id) ?? [];
          for (const upsert of upserts) {
            if (upsert.messageId !== message.id) continue;
            if (upsert.kind === "memory") {
              const proposal = upsert.proposal as MemoryProposal;
              proposals = [...proposals.filter((p) => p.id !== proposal.id), proposal];
            } else {
              const proposal = upsert.proposal as NoteProposal;
              noteProposals = [...noteProposals.filter((p) => p.id !== proposal.id), proposal];
            }
          }
          for (const removal of removals) {
            if (removal.kind === "memory") {
              proposals = proposals.filter((p) => p.id !== removal.proposalId);
            } else {
              noteProposals = noteProposals.filter((p) => p.id !== removal.proposalId);
            }
          }
          let savedNote = message.savedNote ?? null;
          if (resp.savedNotes) {
            const localRevision = savedNoteRevisionRef.current.get(message.id) ?? 0;
            if (localRevision <= snapshotSavedSeq) {
              savedNote = savedBySource.get(message.id) ?? null;
            }
          }
          const sameProposals =
            proposals.length === message.proposals.length &&
            proposals.every((p, i) => p.id === message.proposals[i]?.id);
          const sameNoteProposals =
            noteProposals.length === message.noteProposals.length &&
            noteProposals.every((p, i) => p.id === message.noteProposals[i]?.id);
          const currentSaved = message.savedNote ?? null;
          const sameSaved =
            (savedNote === null && currentSaved === null) ||
            (savedNote !== null &&
              currentSaved !== null &&
              savedNote.id === currentSaved.id &&
              savedNote.title === currentSaved.title &&
              savedNote.excerpt === currentSaved.excerpt &&
              savedNote.updatedAt === currentSaved.updatedAt &&
              savedNote.status === currentSaved.status &&
              savedNote.epistemic === currentSaved.epistemic &&
              savedNote.reviewBy === currentSaved.reviewBy &&
              savedNote.tags.join(",") === currentSaved.tags.join(","));
          if (sameProposals && sameNoteProposals && sameSaved) return message;
          return {
            ...message,
            proposals: sameProposals ? message.proposals : proposals,
            noteProposals: sameNoteProposals ? message.noteProposals : noteProposals,
            savedNote: sameSaved ? (message.savedNote ?? null) : savedNote,
          };
        }),
      );
    } catch (cause) {
      if (stale() || isAbortError(cause)) return;
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
      }
      return;
    } finally {
      externalSignal?.removeEventListener("abort", abortFromExternal);
      annotationControllersRef.current.delete(controller);
      activeAnnotationCountRef.current -= 1;
      if (activeAnnotationCountRef.current <= 0) {
        activeAnnotationCountRef.current = 0;
        proposalJournalRef.current.upserts = [];
        proposalJournalRef.current.removals = [];
      }
    }
  }

  async function reloadMessages(conversationId: string) {
    flushDeltaBatch();
    reloadControllerRef.current?.abort();
    const controller = new AbortController();
    reloadControllerRef.current = controller;
    const token = ++reloadTokenRef.current;
    const epoch = loadRequestRef.current;
    const stale = () =>
      controller.signal.aborted ||
      reloadTokenRef.current !== token ||
      loadRequestRef.current !== epoch ||
      selectedIdRef.current !== conversationId;
    try {
      const [page, conversation] = await Promise.all([
        listMessages(conversationId, { limit: 100 }, controller.signal),
        getConversation(conversationId, controller.signal).catch(() => null),
      ]);
      if (stale()) return;
      const incognito = conversation?.incognito === true || incognitoActiveRef.current;
      const rows = page.messages.map(toUiMessage);
      setMessages((current) => {
        const citations = new Map(current.map((message) => [message.id, message.citations]));
        const tools = new Map(current.map((message) => [message.id, message.tools]));
        const proposals = new Map(current.map((message) => [message.id, message.proposals]));
        const noteProposals = new Map(
          current.map((message) => [message.id, message.noteProposals]),
        );
        const savedNotes = new Map(current.map((message) => [message.id, message.savedNote]));
        return rows.map((message) => {
          const live = citations.get(message.id);
          const liveTools = tools.get(message.id);
          const liveProposals = proposals.get(message.id);
          const liveNoteProposals = noteProposals.get(message.id);
          return {
            ...message,
            citations: live && live.length > 0 ? live : message.citations,
            tools: liveTools && liveTools.length > 0 ? liveTools : message.tools,
            proposals: incognito
              ? []
              : liveProposals && liveProposals.length > 0
                ? liveProposals
                : message.proposals,
            noteProposals: incognito
              ? []
              : liveNoteProposals && liveNoteProposals.length > 0
                ? liveNoteProposals
                : message.noteProposals,
            savedNote: incognito ? null : (savedNotes.get(message.id) ?? null),
          };
        });
      });
      setCursor(page.nextCursor);
      if (conversation) setActiveConversation(conversation);
      setHistoryRefreshKey((current) => current + 1);
      if (!incognito) void hydrateAnnotations(conversationId, rows, controller.signal);
    } catch (cause) {
      if (stale() || isAbortError(cause)) return;
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
        return;
      }
      setError(chatErrorFromCause(cause, "Could not refresh messages."));
    }
  }

  reloadMessagesRef.current = reloadMessages;

  function flushDeltaBatch() {
    const batch = deltaBatchRef.current;
    if (!batch) return;
    deltaBatchRef.current = null;
    if (batch.frameId !== null) cancelAnimationFrame(batch.frameId);
    if (batch.controller === null || abortRef.current !== batch.controller) return;
    if (selectedIdRef.current !== batch.conversationId) return;
    if (batch.text.length === 0) return;
    const { assistantId, text } = batch;
    setMessages((current) =>
      current.map((message) =>
        message.id === assistantId
          ? { ...message, content: message.content + text, status: "streaming" }
          : message,
      ),
    );
  }

  function discardDeltaBatch() {
    const batch = deltaBatchRef.current;
    if (batch?.frameId !== null && batch) cancelAnimationFrame(batch.frameId);
    deltaBatchRef.current = null;
  }

  function handleStreamEvent(
    event: ChatStreamEvent,
    assistantId: string,
    conversationId: string,
  ): void {
    if (event.type !== "message.delta") flushDeltaBatch();
    if (event.type === "message.delta") {
      const controller = abortRef.current;
      let batch = deltaBatchRef.current;
      if (
        batch &&
        (batch.controller !== controller ||
          batch.assistantId !== assistantId ||
          batch.conversationId !== conversationId)
      ) {
        if (batch.controller !== null && batch.controller === abortRef.current) {
          flushDeltaBatch();
        } else {
          discardDeltaBatch();
        }
        batch = null;
      }
      if (!batch) {
        batch = { controller, assistantId, conversationId, text: "", frameId: null };
        deltaBatchRef.current = batch;
      }
      batch.text += event.delta;
      if (batch.frameId === null) {
        const scheduled = batch;
        scheduled.frameId = requestAnimationFrame(() => {
          if (deltaBatchRef.current !== scheduled) return;
          scheduled.frameId = null;
          flushDeltaBatch();
        });
      }
    } else if (event.type === "citation") {
      setMessages((current) =>
        current.map((message) => {
          if (message.id !== assistantId) return message;
          const existingIndex = message.citations.findIndex(
            (citation) => citation.id === event.citation.id,
          );
          if (existingIndex < 0) {
            return { ...message, citations: [...message.citations, event.citation] };
          }
          return {
            ...message,
            citations: message.citations.map((citation) =>
              citation.id === event.citation.id ? event.citation : citation,
            ),
          };
        }),
      );
    } else if (event.type === "tool.start") {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId
            ? {
                ...message,
                tools: [
                  ...message.tools,
                  {
                    toolCallId: event.toolCallId,
                    toolName: event.toolName,
                    args: event.args,
                    status: "running",
                    output: "",
                  },
                ],
              }
            : message,
        ),
      );
    } else if (event.type === "tool.result") {
      setMessages((current) =>
        current.map((message) => {
          if (message.id !== assistantId) return message;
          const details: unknown = event.details;
          const inboxItemId =
            details !== null &&
            typeof details === "object" &&
            "inboxItemId" in details &&
            typeof details.inboxItemId === "string"
              ? details.inboxItemId
              : undefined;
          const status = event.isError ? ("error" as const) : ("done" as const);
          const existing = message.tools.some((tool) => tool.toolCallId === event.toolCallId);
          if (!existing) {
            return {
              ...message,
              tools: [
                ...message.tools,
                {
                  toolCallId: event.toolCallId,
                  toolName: event.toolName,
                  args: null,
                  status,
                  output: event.output,
                  ...(inboxItemId ? { inboxItemId } : {}),
                },
              ],
            };
          }
          return {
            ...message,
            tools: message.tools.map((tool) =>
              tool.toolCallId === event.toolCallId
                ? { ...tool, status, output: event.output, ...(inboxItemId ? { inboxItemId } : {}) }
                : tool,
            ),
          };
        }),
      );
    } else if (event.type === "memory.proposed") {
      if (incognitoActiveRef.current) return;
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId && !message.proposals.some((p) => p.id === event.proposal.id)
            ? { ...message, proposals: [...message.proposals, event.proposal] }
            : message,
        ),
      );
      recordProposalUpsert(event.proposal.sourceMessageId ?? assistantId, "memory", event.proposal);
      requestScopedRefresh("proposals");
    } else if (event.type === "note.proposed") {
      if (incognitoActiveRef.current) return;
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId &&
          !message.noteProposals.some((p) => p.id === event.proposal.id)
            ? { ...message, noteProposals: [...message.noteProposals, event.proposal] }
            : message,
        ),
      );
      recordProposalUpsert(event.proposal.sourceMessageId ?? assistantId, "note", event.proposal);
      requestScopedRefresh("proposals");
    } else if (event.type === "proposal.closed") {
      setMessages((current) =>
        current.map((message) => ({
          ...message,
          proposals:
            event.kind === "memory"
              ? message.proposals.filter((proposal) => proposal.id !== event.proposalId)
              : message.proposals,
          noteProposals:
            event.kind === "note"
              ? message.noteProposals.filter((proposal) => proposal.id !== event.proposalId)
              : message.noteProposals,
        })),
      );
      recordProposalRemoval(event.kind, event.proposalId);
      requestScopedRefresh("proposals");
    } else if (event.type === "conversation.renamed") {
      setActiveConversation((current) =>
        current && current.id === conversationId ? { ...current, title: event.title } : current,
      );
      setConversations((current) =>
        sortConversations(
          current.map((conversation) =>
            conversation.id === conversationId
              ? { ...conversation, title: event.title }
              : conversation,
          ),
        ),
      );
      setHistoryRefreshKey((current) => current + 1);
    } else if (event.type === "error") {
      setMessageErrors((current) => ({ ...current, [assistantId]: event.message }));
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId ? { ...message, status: "error" } : message,
        ),
      );
    } else if (event.type === "done") {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId
            ? {
                ...message,
                status: message.status === "error" ? "error" : "complete",
                updatedAt: new Date().toISOString(),
              }
            : message,
        ),
      );
    }
  }

  async function attachToActiveStream(conversationId: string, assistantId: string) {
    if (selectedIdRef.current !== conversationId) return;
    reloadTokenRef.current += 1;
    reloadControllerRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    streamConversationRef.current = conversationId;
    setStatus("streaming");
    resetThreadFollow();
    setStreamingId(assistantId);
    setError(null);
    setMessageErrors((current) => {
      const next = { ...current };
      delete next[assistantId];
      return next;
    });

    const resetStreamingMessage = () => {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId
            ? {
                ...message,
                content: "",
                status: "streaming",
                citations: [],
                tools: [],
                proposals: [],
                noteProposals: [],
              }
            : message,
        ),
      );
    };

    try {
      for (let attempt = 0; ; attempt += 1) {
        resetStreamingMessage();
        discardDeltaBatch();
        try {
          await attachConversationStream(conversationId, {
            signal: controller.signal,
            onEvent: (event) => handleStreamEvent(event, assistantId, conversationId),
          });
          if (selectedIdRef.current === conversationId && abortRef.current === controller) {
            await reloadMessages(conversationId);
          }
          break;
        } catch (cause) {
          if (controller.signal.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          if (
            isAbortError(cause) ||
            !isReconnectableError(cause) ||
            attempt >= RECONNECT_ATTEMPTS
          ) {
            throw cause;
          }
          setReconnecting(true);
          const ready = navigator.onLine
            ? await waitWithSignal(controller.signal, 600)
            : await waitForOnline(controller.signal, 30_000);
          if (controller.signal.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          if (!ready) throw cause;
          setReconnecting(false);
        }
      }
      if (abortRef.current === controller) setReconnecting(false);
    } catch (cause) {
      if (isAbortError(cause)) {
        if (selectedIdRef.current === conversationId && abortRef.current === controller) {
          await reloadMessages(conversationId);
        }
      } else if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
      } else {
        if (selectedIdRef.current === conversationId && abortRef.current === controller) {
          await reloadMessages(conversationId);
          setError(
            chatErrorFromCause(cause, "Could not restore this reply. Refresh to try again."),
          );
        }
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setReconnecting(false);
        setStreamingId(null);
        setStatus("idle");
      }
    }
  }

  async function runTurn(request: TurnRequest) {
    const controller = new AbortController();
    abortRef.current = controller;
    let assistantId = request.assistantId;
    let accepted = false;
    reloadTokenRef.current += 1;
    reloadControllerRef.current?.abort();
    setStatus("streaming");
    resetThreadFollow();
    setStreamingId(assistantId);
    setError(null);
    setContextStatus(null);
    setMessageErrors((current) => {
      const next = { ...current };
      delete next[request.assistantId];
      return next;
    });

    const callbacks: StreamRequestOptions = {
      signal: controller.signal,
      idempotencyKey: request.idempotencyKey,
      search: request.search,
      onAccepted: (info) => {
        accepted = true;
        if (
          request.draft?.revision &&
          accountIdRef.current === request.draft.accountId &&
          (request.attemptId === undefined || request.attemptId === sendAttemptRef.current)
        ) {
          clearChatDraft(
            request.draft.accountId,
            request.draft.conversationId,
            request.draft.revision,
          );
        }
        if (request.userId && info.userMessageId && info.userMessageId !== request.userId) {
          setMessages((current) =>
            current.map((message) =>
              message.id === request.userId
                ? { ...message, id: info.userMessageId ?? message.id }
                : message,
            ),
          );
        }
        if (info.assistantMessageId) {
          flushDeltaBatch();
          const previousId = assistantId;
          assistantId = info.assistantMessageId;
          setStreamingId(assistantId);
          setMessages((current) =>
            current.map((message) =>
              message.id === previousId || message.id === assistantId
                ? {
                    ...message,
                    id: assistantId,
                    model: info.model ?? message.model,
                    status: "streaming",
                  }
                : message,
            ),
          );
        } else if (info.model) {
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantId
                ? { ...message, model: info.model ?? message.model }
                : message,
            ),
          );
        }
      },
      onEvent: (event) => handleStreamEvent(event, assistantId, request.conversationId),
    };

    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          if (request.kind === "send") {
            await sendMessage(request.conversationId, request.content ?? "", callbacks);
          } else if (request.kind === "retry") {
            await retryMessage(request.conversationId, request.messageId ?? "", callbacks);
          } else {
            await editMessage(
              request.conversationId,
              request.messageId ?? "",
              request.content ?? "",
              callbacks,
            );
          }
          break;
        } catch (cause) {
          if (controller.signal.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          if (
            isAbortError(cause) ||
            !isReconnectableError(cause) ||
            attempt >= RECONNECT_ATTEMPTS
          ) {
            throw cause;
          }
          setReconnecting(true);
          const ready = navigator.onLine
            ? await waitWithSignal(
                controller.signal,
                cause instanceof ApiError && cause.code === "IDEMPOTENCY_IN_PROGRESS" ? 900 : 600,
              )
            : await waitForOnline(controller.signal, 30_000);
          if (controller.signal.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          if (!ready) throw cause;
          discardDeltaBatch();
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantId
                ? { ...message, content: "", status: "streaming" }
                : message,
            ),
          );
          setReconnecting(false);
        }
      }
      if (abortRef.current === controller) setReconnecting(false);
      if (selectedIdRef.current === request.conversationId && abortRef.current === controller) {
        await reloadMessages(request.conversationId);
      }
    } catch (cause) {
      if (isAbortError(cause)) {
        if (
          accepted &&
          selectedIdRef.current === request.conversationId &&
          abortRef.current === controller
        ) {
          await reloadMessages(request.conversationId);
        }
      } else if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(
          cause,
          request.kind === "edit" ? undefined : `/?conversation=${request.conversationId}`,
        );
      } else if (
        selectedIdRef.current === request.conversationId &&
        abortRef.current === controller
      ) {
        if (accepted) {
          await reloadMessages(request.conversationId);
        } else if (request.kind === "send") {
          setMessages((current) =>
            current.filter(
              (message) => message.id !== request.userId && message.id !== assistantId,
            ),
          );
          setInput((current) => (current.length > 0 ? current : (request.content ?? "")));
          setPendingSend({
            conversationId: request.conversationId,
            content: request.content ?? "",
            idempotencyKey: request.idempotencyKey,
            search: request.search,
            draftAccountId: request.draft?.accountId,
            draftConversationId: request.draft?.conversationId ?? null,
            draftRevision: request.draft?.revision ?? null,
          });
        } else {
          await reloadMessages(request.conversationId);
        }
        const replyError = chatErrorFromCause(cause, "The reply failed. Try again.");
        setError(replyError);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setReconnecting(false);
        setStreamingId(null);
        setStatus("idle");
      }
    }
  }

  async function submitSend(
    content: string,
    existingConversationId?: string,
    idempotencyKey: string = createIdempotencyKey(),
    search: boolean = searchEnabled,
    draftSnapshot?: DraftSnapshot,
  ) {
    const text = content.trim();
    if (!text || status === "streaming" || selectionLoading || selectionUnavailable) return;
    const attemptId = ++sendAttemptRef.current;
    const attemptAccountId = accountIdRef.current;
    inFlightSendTextRef.current = text;
    const stale = () =>
      attemptId !== sendAttemptRef.current || accountIdRef.current !== attemptAccountId;
    let effectiveDraft: DraftSnapshot | undefined =
      draftSnapshot ??
      (existingConversationId || selectedId
        ? {
            accountId: attemptAccountId,
            conversationId: existingConversationId ?? selectedId,
            revision: incognitoActive
              ? null
              : (readChatDraft(attemptAccountId, existingConversationId ?? selectedId)?.revision ??
                null),
          }
        : undefined);

    setStatus("streaming");
    setError(null);
    setPendingSend(null);
    setEditingId(null);

    let conversationId = existingConversationId ?? selectedId;
    if (!conversationId) {
      const pendingModel = newChatModel;
      const pendingThinking = newChatThinkingLevel;
      try {
        const created = await createConversation({
          incognito: incognitoMode,
          ...(pendingModel ? { provider: pendingModel.provider, model: pendingModel.model } : {}),
          ...(pendingThinking ? { thinkingLevel: pendingThinking } : {}),
        });
        conversationId = created.id;
        if (stale()) {
          if (inFlightSendTextRef.current === text) inFlightSendTextRef.current = null;
          return;
        }
        if (effectiveDraft?.revision && !created.incognito) {
          const transferred = transferChatDraft(
            attemptAccountId,
            effectiveDraft.conversationId,
            created.id,
            effectiveDraft.revision,
          );
          if (transferred) {
            effectiveDraft = { ...effectiveDraft, conversationId: created.id };
          }
        }
        streamConversationRef.current = conversationId;
        selectedIdRef.current = conversationId;
        setActiveConversation(created);
        if (pendingModel) setNewChatModel(null);
        if (pendingThinking) setNewChatThinkingLevel(null);
        if (created.incognito) {
          setEphemeralConversationId(created.id);
        } else {
          setSearchParams({ conversation: conversationId }, { replace: true });
          setHistoryRefreshKey((current) => current + 1);
        }
      } catch (cause) {
        if (stale()) return;
        if (cause instanceof ApiError && cause.status === 401) {
          redirectIfUnauthorized(
            cause,
            draftSnapshot && draftSnapshot.conversationId === null && !incognitoMode
              ? "/?new=1"
              : undefined,
          );
          return;
        }
        setStatus("idle");
        if (inFlightSendTextRef.current === text) inFlightSendTextRef.current = null;
        setInput((current) => (current.length > 0 ? current : text));
        setError(chatErrorFromCause(cause, "Could not start a conversation."));
        return;
      }
    }

    const sequenceBase = messages.reduce((max, message) => Math.max(max, message.sequence), 0);
    const stamp = crypto.randomUUID();
    const sentAt = new Date().toISOString();
    const userId = `local-user-${stamp}`;
    const assistantId = `local-assistant-${stamp}`;
    setMessages((current) => [
      ...current,
      {
        id: userId,
        conversationId,
        role: "user",
        content: text,
        status: "complete",
        model: null,
        sequence: sequenceBase + 1,
        citations: [],
        feedback: null,
        tools: [],
        proposals: [],
        noteProposals: [],
        updatedAt: sentAt,
      },
      {
        id: assistantId,
        conversationId,
        role: "assistant",
        content: "",
        status: "streaming",
        model: null,
        sequence: sequenceBase + 2,
        citations: [],
        feedback: null,
        tools: [],
        proposals: [],
        noteProposals: [],
        updatedAt: sentAt,
      },
    ]);

    await runTurn({
      kind: "send",
      conversationId,
      content: text,
      idempotencyKey,
      search,
      userId,
      assistantId,
      draft: effectiveDraft,
      attemptId,
    });
    if (inFlightSendTextRef.current === text) inFlightSendTextRef.current = null;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (!text || status === "streaming" || !online || selectionLoading || selectionUnavailable) {
      return;
    }
    const snapshot = captureDraftSnapshot();
    setInput("");
    void submitSend(text, undefined, undefined, searchEnabled, snapshot);
  }

  function handleRetryFailedSend() {
    const pending = pendingSend;
    if (!pending || status === "streaming" || !online) return;
    setInput((current) => (current.trim() === pending.content.trim() ? "" : current));
    const snapshot: DraftSnapshot | undefined = pending.draftAccountId
      ? {
          accountId: pending.draftAccountId,
          conversationId: pending.draftConversationId ?? null,
          revision: pending.draftRevision ?? null,
        }
      : undefined;
    void submitSend(
      pending.content,
      pending.conversationId,
      pending.idempotencyKey,
      pending.search,
      snapshot,
    );
  }

  async function handleStop() {
    if (status !== "streaming") return;
    const conversationId = selectedId ?? streamConversationRef.current;
    if (!conversationId) {
      sendAttemptRef.current += 1;
      abortRef.current?.abort();
      const text = inFlightSendTextRef.current;
      inFlightSendTextRef.current = null;
      setInput((current) => (current.length > 0 ? current : (text ?? current)));
      setStreamingId(null);
      setStatus("idle");
      return;
    }
    try {
      const result = await stopConversation(conversationId);
      if (!result.stopped) {
        abortRef.current?.abort();
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
        return;
      }
      setError({ message: "Couldn't confirm the reply stopped. Try again." });
    }
  }

  async function handleRegenerate(message: UiMessage) {
    if (!selectedId || status === "streaming") return;
    setMessageErrors((current) => {
      const next = { ...current };
      delete next[message.id];
      return next;
    });
    setMessages((current) =>
      current.map((item) =>
        item.id === message.id
          ? {
              ...item,
              content: "",
              status: "streaming",
              citations: [],
              feedback: null,
              tools: [],
              updatedAt: new Date().toISOString(),
            }
          : item,
      ),
    );
    await runTurn({
      kind: "retry",
      conversationId: selectedId,
      messageId: message.id,
      idempotencyKey: createIdempotencyKey(),
      search: searchEnabled,
      assistantId: message.id,
    });
  }

  function startEditing(message: UiMessage) {
    if (status === "streaming") return;
    setEditingId(message.id);
    setEditDraft(message.content);
    setError(null);
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>, message: UiMessage) {
    event.preventDefault();
    const text = editDraft.trim();
    if (!text || !selectedId || status === "streaming") return;
    const index = messages.findIndex((item) => item.id === message.id);
    if (index < 0) return;
    setEditingId(null);
    setEditDraft("");
    setError(null);
    const stamp = crypto.randomUUID();
    const editedAt = new Date().toISOString();
    const assistantId = `local-assistant-${stamp}`;
    const nextUser: UiMessage = { ...message, content: text, updatedAt: editedAt };
    const placeholder: UiMessage = {
      id: assistantId,
      conversationId: selectedId,
      role: "assistant",
      content: "",
      status: "streaming",
      model: null,
      sequence: message.sequence + 1,
      citations: [],
      feedback: null,
      tools: [],
      proposals: [],
      noteProposals: [],
      updatedAt: editedAt,
    };
    setMessages([...messages.slice(0, index), nextUser, placeholder]);
    await runTurn({
      kind: "edit",
      conversationId: selectedId,
      messageId: message.id,
      content: text,
      idempotencyKey: createIdempotencyKey(),
      search: searchEnabled,
      assistantId,
    });
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    const submitModifier = event.metaKey || event.ctrlKey;
    const touchOrStandalone =
      isStandaloneDisplay() || window.matchMedia("(pointer: coarse)").matches;
    if ((touchOrStandalone && !submitModifier) || event.shiftKey) return;
    if (
      status === "streaming" ||
      !online ||
      selectionLoading ||
      selectionUnavailable ||
      event.currentTarget.value.trim().length === 0
    ) {
      return;
    }
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  async function discardEphemeralConversation(id: string | null): Promise<void> {
    if (!id) return;
    try {
      await deleteConversation(id);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
        return;
      }
      if (!(cause instanceof ApiError && cause.status === 404)) {
        setError(chatErrorFromCause(cause, "Could not end the incognito chat."));
      }
    }
  }

  function clearIncognitoChat(): void {
    setIncognitoMode(false);
    setEphemeralConversationId(null);
    setActiveConversation(null);
    setMessages([]);
    setMessageCursor(null);
    setOlderLoadError(null);
    setError(null);
    setPendingSend(null);
    setEditingId(null);
    setEditDraft("");
    setMessageErrors({});
    setInput(readChatDraft(accountId, null)?.text ?? "");
    resetThreadFollow();
  }

  function enterIncognito(): void {
    setHistoryOpen(false);
    setIncognitoConfirmOpen(false);
    setError(null);
    setPendingSend(null);
    setEditingId(null);
    setEditDraft("");
    setMessageErrors({});
    setInput("");
    setMessages([]);
    setMessageCursor(null);
    setOlderLoadError(null);
    setActiveConversation(null);
    setEphemeralConversationId(null);
    setNewChatModel(null);
    setNewChatThinkingLevel(null);
    setContextStatus(null);
    resetThreadFollow();
    persistLastChatRef.current = false;
    clearLastConversation(accountId);
    setSearchParams({});
    setIncognitoMode(true);
  }

  async function handleToggleIncognito(): Promise<void> {
    if (status === "streaming") return;
    if (incognitoActive) {
      const id = ephemeralConversationId;
      clearIncognitoChat();
      await discardEphemeralConversation(id);
      return;
    }
    if (hasMessages || input.trim().length > 0 || pendingSend !== null) {
      setIncognitoConfirmOpen(true);
      return;
    }
    enterIncognito();
  }

  return {
    ephemeralConversationId,
    setEphemeralConversationId,
    incognitoMode,
    setIncognitoMode,
    selectedId,
    targetMessageId,
    persistLastChatRef,
    activeConversation,
    setActiveConversation,
    messages,
    setMessages,
    messageCursor,
    setMessageCursor,
    loadingMessages,
    setLoadingMessages,
    input,
    setInput,
    status,
    reconnecting,
    streamingId,
    error,
    setError,
    olderLoadError,
    incognitoConfirmOpen,
    setIncognitoConfirmOpen,
    pendingSend,
    messageErrors,
    editingId,
    editDraft,
    setEditDraft,
    searchEnabled,
    toggleSearchEnabled,
    contextStatus,
    setContextStatus,
    conversationReloadKey,
    setConversationReloadKey,
    loadFailed,
    setLoadFailed,
    stickToBottomRef,
    lastThreadScrollTopRef,
    suppressFollowRef,
    scrollRequestTimerRef,
    showLatest,
    setShowLatest,
    editInputRef,
    reloadMessagesRef,
    statusRef,
    visibleMessages,
    threadCursor,
    selectionLoading,
    selectionUnavailable,
    incognitoActive,
    incognitoLive,
    incognitoBlocker,
    draftTarget,
    hasMessages,
    resetThreadFollow,
    setComposerDraft,
    captureDraftSnapshot,
    loadOlderMessages,
    reloadMessages,
    handleSubmit,
    handleRetryFailedSend,
    handleStop,
    handleRegenerate,
    startEditing,
    handleEditSubmit,
    handleComposerKeyDown,
    enterIncognito,
    clearIncognitoChat,
    handleToggleIncognito,
    setCursor,
    selectedIdRef,
    setPendingSend,
    setEditingId,
    incognitoBypassRef,
    discardEphemeralConversation,
    recordProposalUpsert,
    recordProposalRemoval,
    savedNoteSeqRef,
    savedNoteRevisionRef,
  };
}
