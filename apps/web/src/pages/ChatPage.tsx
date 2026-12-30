import type {
  ChatStreamEvent,
  Conversation,
  MemoryEntry,
  MemoryProposal,
  MessageFeedback,
  ModelProvider,
  ModelSelection,
  Note,
  NoteDraftResponse,
  NoteProposal,
  NoteProposalAcceptInput,
  NoteSummary,
  ThinkingLevel,
} from "@refrisson/shared";
import { noteSummaryFrom } from "@refrisson/shared";
import type { FormEvent, KeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import type { ShellContext } from "../components/AppShell";
import { AssistantTurn } from "../components/AssistantTurn";
import { ConversationHistory } from "../components/ConversationHistory";
import {
  AlertIcon,
  ChevronIcon,
  CloseIcon,
  EditIcon,
  HistoryIcon,
  IncognitoIcon,
  MemoryIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  StopIcon,
} from "../components/Icons";
import { InlineConfirm } from "../components/InlineConfirm";
import { InstallHint } from "../components/InstallHint";
import {
  LiquidButton,
  LiquidButtonGroup,
  LiquidButtonGroupItem,
  LiquidCard,
} from "../components/LiquidControls";
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuGroup,
  GlassMenuItem,
  GlassMenuLabel,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuTrigger,
} from "../components/liquid-glass/glass-menu";
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverDescription,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from "../components/liquid-glass/glass-popover";
import { MarkdownContent } from "../components/MarkdownContent";
import { SunlitCarafe } from "../components/SunlitCarafe";
import { requestScopedRefresh, useAppRefreshSignal } from "../lib/appRefresh";
import {
  CHAT_SCROLL_TO_EVENT,
  contextUsagePercent,
  formatMessageTimestamp,
  formatModelLabel,
  formatModelOptionMeta,
  formatPercent,
  formatThinkingLevel,
  formatTokenCount,
  modelSelectionKey,
  sortConversations,
  thinkingLevelLabels,
  thinkingLevelValues,
  toUiMessage,
  type UiMessage,
} from "../lib/chat";
import {
  type ChatError,
  chatErrorFromCause,
  isAbortError,
  messageFromCause,
} from "../lib/chatErrors";
import {
  isNearThreadBottom,
  nextThreadFollowState,
  scrollElementInThread,
  scrollTopForBottom,
} from "../lib/chatScroll";
import {
  ApiError,
  attachConversationStream,
  compactConversation,
  createConversation,
  createIdempotencyKey,
  deleteArchivedConversations,
  deleteConversation,
  editMessage,
  getConversation,
  getMessageAnnotations,
  listConversations,
  listMessages,
  retryMessage,
  type StreamRequestOptions,
  sendMessage,
  setMessageFeedback,
  stopConversation,
  updateConversation,
} from "../lib/conversationApi";
import {
  acceptMemoryProposal,
  createMemory,
  dismissMemoryProposal,
  proposeMemory,
} from "../lib/memoryApi";
import { acceptNoteProposal, createNote, dismissNoteProposal, draftNote } from "../lib/notesApi";
import { useOnlineStatus, waitForOnline } from "../lib/online";
import {
  clearChatDraft,
  clearLastConversation,
  readChatDraft,
  readChatSearchEnabled,
  readComposerCollapsed,
  readFavoriteModels,
  readLastConversationId,
  saveChatDraft,
  saveChatSearchEnabled,
  saveComposerCollapsed,
  saveLastConversation,
} from "../lib/preferences";
import { isStandaloneDisplay } from "../lib/pwa";
import { getModelCatalog, getSettings, listProviderCredentials } from "../lib/settingsApi";

interface PendingSend {
  conversationId: string;
  content: string;
  idempotencyKey: string;
  search: boolean;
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

function isCredentialError(error: ChatError | null): boolean {
  return error?.code === "CREDENTIAL_REQUIRED" || error?.code === "CREDENTIAL_UNREADABLE";
}

function parseModelSelectionKey(value: string): ModelSelection | null {
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) return null;
  return { provider: value.slice(0, slash), model: value.slice(slash + 1) };
}

function modelLabelForSelection(selection: ModelSelection | null): string | null {
  return selection ? modelSelectionKey(selection) : null;
}

function withSelectedModel(
  providers: readonly ModelProvider[],
  selection: ModelSelection | null,
): ModelProvider[] {
  const entries = providers.map((provider) => ({
    ...provider,
    models: [...provider.models],
  }));
  if (!selection) return entries;
  const existing = entries.find((provider) => provider.provider === selection.provider);
  if (!existing) {
    entries.push({
      provider: selection.provider,
      name: selection.provider,
      credentialConfigured: true,
      models: [
        {
          id: selection.model,
          name: selection.model,
          contextWindow: null,
          maxOutputTokens: null,
          cost: null,
        },
      ],
    });
  } else if (!existing.models.some((model) => model.id === selection.model)) {
    existing.models.push({
      id: selection.model,
      name: selection.model,
      contextWindow: null,
      maxOutputTokens: null,
      cost: null,
    });
  }
  return entries;
}

function scrollThreadToBottom(thread: HTMLDivElement, lastScrollTop: { current: number }): void {
  const target = scrollTopForBottom({
    scrollTop: thread.scrollTop,
    scrollHeight: thread.scrollHeight,
    clientHeight: thread.clientHeight,
  });
  thread.scrollTop = target;
  lastScrollTop.current = thread.scrollTop;
}

export function ChatPage() {
  const { setChatMeta } = useOutletContext<ShellContext>();
  const online = useOnlineStatus();
  const refreshSignal = useAppRefreshSignal();
  const providerSignal = useAppRefreshSignal("providers");
  const [searchParams, setSearchParams] = useSearchParams();
  const urlConversationId = searchParams.get("conversation");
  const [ephemeralConversationId, setEphemeralConversationId] = useState<string | null>(null);
  const [incognitoMode, setIncognitoMode] = useState(false);
  const selectedId = ephemeralConversationId ?? urlConversationId;
  const targetMessageId = searchParams.get("message");
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const restoreAttemptedRef = useRef(false);
  const persistLastChatRef = useRef(false);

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
  const [configuredProviderIds, setConfiguredProviderIds] = useState<ReadonlySet<string> | null>(
    null,
  );
  const [timeZone, setTimeZone] = useState<string>(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );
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
    const stored = readChatSearchEnabled(selectedId);
    if (stored !== null) {
      setSearchEnabled(stored);
    } else if (previousSearchConversationRef.current === null) {
      saveChatSearchEnabled(selectedId, searchEnabledRef.current);
    } else {
      setSearchEnabled(false);
    }
    previousSearchConversationRef.current = selectedId;
  }, [selectedId]);
  function toggleSearchEnabled() {
    const next = !searchEnabledRef.current;
    setSearchEnabled(next);
    if (selectedId) saveChatSearchEnabled(selectedId, next);
  }
  const [composerCollapsed, setComposerCollapsed] = useState(readComposerCollapsed);
  const [composerTall, setComposerTall] = useState(false);
  const [defaultModel, setDefaultModel] = useState<ModelSelection | null>(null);
  const [defaultThinkingLevel, setDefaultThinkingLevel] = useState<ThinkingLevel | null>(null);
  const [modelCatalog, setModelCatalog] = useState<ModelProvider[]>([]);
  const [favoriteModelKeys] = useState(readFavoriteModels);
  const [expandedProviders, setExpandedProviders] = useState<Set<string> | null>(null);
  const [newChatModel, setNewChatModel] = useState<ModelSelection | null>(null);
  const [newChatThinkingLevel, setNewChatThinkingLevel] = useState<ThinkingLevel | null>(null);
  const [modelSaving, setModelSaving] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [thinkingSaving, setThinkingSaving] = useState(false);
  const [thinkingMenuOpen, setThinkingMenuOpen] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [contextStatus, setContextStatus] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [historyQuery, setHistoryQuery] = useState("");
  const [archivedView, setArchivedView] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyMoreError, setHistoryMoreError] = useState<string | null>(null);
  const [historyNextCursor, setHistoryNextCursor] = useState<string | null>(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [conversationReloadKey, setConversationReloadKey] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);

  const threadRef = useRef<HTMLDivElement>(null);
  const threadContentRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const lastThreadScrollTopRef = useRef(0);
  const suppressFollowRef = useRef(false);
  const scrollRequestTimerRef = useRef<number | null>(null);
  const [showLatest, setShowLatest] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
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
  const previousOnlineRef = useRef(online);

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
  const latestModel =
    [...visibleMessages].reverse().find((message) => message.role === "assistant" && message.model)
      ?.model ?? null;
  const conversationModel: ModelSelection | null =
    activeConversation?.provider && activeConversation.model
      ? { provider: activeConversation.provider, model: activeConversation.model }
      : null;
  const selectedModel = activeConversation ? conversationModel : newChatModel;
  const effectiveModel = selectedModel ?? defaultModel;
  const activeProviderId = effectiveModel?.provider ?? null;
  const activeProviderMissing =
    configuredProviderIds !== null &&
    activeProviderId !== null &&
    !configuredProviderIds.has(activeProviderId);
  const activeProviderCatalog = activeProviderId
    ? modelCatalog.find((provider) => provider.provider === activeProviderId)
    : null;
  const activeProviderName = activeProviderCatalog?.name || activeProviderId || "";
  const useDefaultModelSetup =
    activeProviderMissing &&
    selectedModel === null &&
    defaultModel !== null &&
    configuredProviderIds !== null &&
    modelCatalog.some(
      (provider) =>
        provider.provider !== activeProviderId &&
        provider.models.length > 0 &&
        configuredProviderIds.has(provider.provider),
    );
  const selectedThinkingLevel = activeConversation
    ? activeConversation.thinkingLevel
    : newChatThinkingLevel;
  const effectiveThinkingLevel = selectedThinkingLevel ?? defaultThinkingLevel;
  const currentThinkingValue = selectedThinkingLevel ?? "default";
  const effectiveThinkingLabel = formatThinkingLevel(effectiveThinkingLevel);
  const effectiveModelLabel = effectiveModel
    ? formatModelLabel(modelLabelForSelection(effectiveModel))
    : formatModelLabel(latestModel);
  const currentModelValue = selectedModel ? modelSelectionKey(selectedModel) : "default";
  const modelMenuProviders = withSelectedModel(modelCatalog, selectedModel);
  const modelMenuOptions = modelMenuProviders.flatMap((provider) =>
    provider.models.map((model) => ({ provider, model })),
  );
  const modelMenuOptionsByKey = new Map(
    modelMenuOptions.map((entry) => [
      modelSelectionKey({ provider: entry.provider.provider, model: entry.model.id }),
      entry,
    ]),
  );
  const favoriteModelOptions = favoriteModelKeys
    .map((key) => modelMenuOptionsByKey.get(key))
    .filter((entry): entry is (typeof modelMenuOptions)[number] => entry !== undefined);
  const defaultExpandedProviders = new Set<string>();
  if (effectiveModel) defaultExpandedProviders.add(effectiveModel.provider);
  else if (modelMenuProviders.length === 1)
    defaultExpandedProviders.add(modelMenuProviders[0].provider);
  const effectiveModelMeta = effectiveModel
    ? (modelMenuOptions.find(
        (entry) =>
          entry.provider.provider === effectiveModel.provider &&
          entry.model.id === effectiveModel.model,
      )?.model ?? null)
    : null;
  const defaultModelMeta = defaultModel
    ? (modelMenuOptions.find(
        (entry) =>
          entry.provider.provider === defaultModel.provider &&
          entry.model.id === defaultModel.model,
      )?.model ?? null)
    : null;
  const chatContextTokens = activeConversation ? activeConversation.contextTokens : 0;
  const chatContextWindow =
    activeConversation?.contextWindow ?? effectiveModelMeta?.contextWindow ?? null;
  const chatContextPercent = contextUsagePercent(chatContextTokens, chatContextWindow);
  const chatCompacted =
    activeConversation?.compacted === true && activeConversation.contextTokens === null;
  const contextChipLabel = chatCompacted
    ? "Summarized"
    : chatContextPercent !== null
      ? `${formatPercent(chatContextPercent)} used`
      : "Usage";
  const contextUsageDescription = chatCompacted
    ? "Earlier messages were combined into a summary. Usage updates after the next reply."
    : chatContextWindow && chatContextTokens !== null
      ? `${formatTokenCount(chatContextTokens)} of ${formatTokenCount(chatContextWindow)} tokens used${
          chatContextPercent !== null ? ` (${formatPercent(chatContextPercent)})` : ""
        }.`
      : chatContextWindow
        ? `${formatTokenCount(chatContextWindow)} token limit. Usage appears after the first reply.`
        : "Token usage is not available for this custom endpoint.";
  const lastAssistantId =
    [...visibleMessages].reverse().find((message) => message.role === "assistant")?.id ?? null;
  const hasMessages = visibleMessages.length > 0;
  const emptyChat = !hasMessages && !selectionLoading;
  const activeModeNames = [
    ...(searchEnabled ? ["Web search"] : []),
    ...(incognitoActive ? ["Incognito"] : []),
  ];
  const activeModesSummary =
    activeModeNames.length > 0 ? `${activeModeNames.join(" and ")} on` : null;
  const toolsToggleLabel = `${composerCollapsed ? "Show" : "Hide"} chat tools${
    activeModesSummary ? `, ${activeModesSummary}` : ""
  }`;
  const toolsToggleTitle = composerCollapsed
    ? activeModesSummary
      ? `Show chat tools (${activeModesSummary})`
      : "Show chat tools"
    : activeModesSummary
      ? `Hide chat tools (${activeModesSummary})`
      : "Hide chat tools";
  const incognitoConfirmMessage = [
    "Start an incognito chat?",
    ...(hasMessages ? ["The current chat stays in History."] : []),
    ...(input.trim().length > 0 ? ["Your typed draft is kept for later."] : []),
    ...(pendingSend ? ["The unsent message is discarded."] : []),
    "Incognito messages are not saved in history, memory, or notes.",
  ].join(" ");

  function resetThreadFollow() {
    stickToBottomRef.current = true;
    lastThreadScrollTopRef.current = 0;
    setShowLatest(false);
  }

  function setComposerDraft(value: string): void {
    setInput(value);
    if (draftTarget === undefined) return;
    saveChatDraft(draftTarget, value);
  }

  useEffect(() => {
    const textarea = composerRef.current;
    if (!textarea) return undefined;
    const media = window.matchMedia("(width < 900px)");
    const sync = () => {
      if (!media.matches) {
        setComposerTall(false);
        return;
      }
      const height = textarea.getBoundingClientRect().height;
      // Wrapped text uses hysteresis so widening the draft cannot oscillate.
      setComposerTall((current) => (current ? height > 54 : height >= 94));
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(textarea);
    media.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", sync);
    };
  }, []);

  useEffect(() => {
    const handleScrollRequest = (event: Event) => {
      const element = (event as CustomEvent<{ element?: unknown }>).detail?.element;
      const thread = threadRef.current;
      if (!(element instanceof HTMLElement) || !thread?.contains(element)) return;
      const containerRect = thread.getBoundingClientRect();
      const targetRect = element.getBoundingClientRect();
      if (targetRect.top >= containerRect.top && targetRect.bottom <= containerRect.bottom) {
        return;
      }
      stickToBottomRef.current = false;
      setShowLatest(
        !isNearThreadBottom({
          scrollTop: thread.scrollTop,
          scrollHeight: thread.scrollHeight,
          clientHeight: thread.clientHeight,
        }),
      );
      suppressFollowRef.current = true;
      if (scrollRequestTimerRef.current !== null) {
        window.clearTimeout(scrollRequestTimerRef.current);
      }
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scrollRequestTimerRef.current = window.setTimeout(
        () => {
          suppressFollowRef.current = false;
          scrollRequestTimerRef.current = null;
        },
        reduceMotion ? 250 : 700,
      );
      const block = element.id.startsWith("message-") ? "center" : "start";
      scrollElementInThread(thread, element, block, reduceMotion ? "auto" : "smooth");
    };
    window.addEventListener(CHAT_SCROLL_TO_EVENT, handleScrollRequest);
    return () => {
      window.removeEventListener(CHAT_SCROLL_TO_EVENT, handleScrollRequest);
      if (scrollRequestTimerRef.current !== null) {
        window.clearTimeout(scrollRequestTimerRef.current);
        scrollRequestTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (restoreAttemptedRef.current) return;
    restoreAttemptedRef.current = true;
    if (urlConversationId || searchParams.get("message")) return;
    if (ephemeralConversationId || incognitoMode) return;
    const lastConversationId = readLastConversationId();
    if (lastConversationId) {
      setSearchParams({ conversation: lastConversationId }, { replace: true });
    }
  }, [ephemeralConversationId, incognitoMode, searchParams, setSearchParams, urlConversationId]);

  useEffect(() => {
    if (!restorableConversationId) return undefined;
    persistLastChatRef.current = true;
    saveLastConversation(restorableConversationId);
    return () => {
      if (persistLastChatRef.current) saveLastConversation(restorableConversationId);
    };
  }, [restorableConversationId]);

  useEffect(() => {
    setChatMeta({
      title: activeConversation?.title ?? (incognitoActive ? "Incognito chat" : "New chat"),
      ready: true,
    });
  }, [activeConversation?.title, incognitoActive, setChatMeta]);

  function handleThreadScroll() {
    const thread = threadRef.current;
    if (!thread) return;
    const previousScrollTop = lastThreadScrollTopRef.current;
    lastThreadScrollTopRef.current = thread.scrollTop;
    const nearBottom = isNearThreadBottom({
      scrollTop: thread.scrollTop,
      scrollHeight: thread.scrollHeight,
      clientHeight: thread.clientHeight,
    });
    if (suppressFollowRef.current) {
      setShowLatest((current) => (current === !nearBottom ? current : !nearBottom));
      return;
    }
    const following = nextThreadFollowState({
      following: stickToBottomRef.current,
      previousScrollTop,
      scrollTop: thread.scrollTop,
      nearBottom,
    });
    stickToBottomRef.current = following;
    setShowLatest((current) => (current === !following ? current : !following));
  }

  function scrollToLatest() {
    stickToBottomRef.current = true;
    lastThreadScrollTopRef.current = 0;
    suppressFollowRef.current = false;
    if (scrollRequestTimerRef.current !== null) {
      window.clearTimeout(scrollRequestTimerRef.current);
      scrollRequestTimerRef.current = null;
    }
    setShowLatest(false);
    const thread = threadRef.current;
    if (thread) scrollThreadToBottom(thread, lastThreadScrollTopRef);
  }

  useEffect(() => {
    const thread = threadRef.current;
    const content = threadContentRef.current;
    if (!thread || !content) return undefined;
    const pin = (entries: ResizeObserverEntry[]) => {
      if (!stickToBottomRef.current || suppressFollowRef.current || !hasMessages) return;
      const contentOnly = entries.every((entry) => entry.target === content);
      if (contentOnly && status !== "streaming" && !loadingMessages) return;
      scrollThreadToBottom(thread, lastThreadScrollTopRef);
    };
    const observer = new ResizeObserver(pin);
    observer.observe(content);
    observer.observe(thread);
    return () => observer.disconnect();
  }, [hasMessages, loadingMessages, status]);

  useEffect(() => {
    if (!targetMessageId || visibleMessages.length === 0) return;
    stickToBottomRef.current = false;
    setShowLatest(true);
    const frame = window.requestAnimationFrame(() => {
      const thread = threadRef.current;
      const element = document.getElementById(`message-${targetMessageId}`);
      if (!thread || !element || !thread.contains(element)) return;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scrollElementInThread(thread, element, "center", reduceMotion ? "auto" : "smooth");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [targetMessageId, visibleMessages.length]);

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
    setInput(readChatDraft(selectedId));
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
          clearChatDraft(selectedId);
          setInput("");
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
          window.location.assign("/sign-in");
          return;
        }
        if (cause instanceof ApiError && (cause.status === 404 || cause.status === 403)) {
          clearLastConversation();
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
  }, [selectedId, conversationReloadKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: providerSignal refreshes provider readiness.
  useEffect(() => {
    const controller = new AbortController();
    listProviderCredentials(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setConfiguredProviderIds(
            new Set(response.credentials.map((credential) => credential.provider)),
          );
        }
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setConfiguredProviderIds(null);
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
        }
      });
    getSettings(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setTimeZone(response.settings.timezone);
        setDefaultModel({
          provider: response.settings.defaultProvider,
          model: response.settings.defaultModel,
        });
        setDefaultThinkingLevel(response.settings.thinkingLevel);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted && cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
        }
      });
    getModelCatalog(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setModelCatalog(response.providers);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted && cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
        }
      });
    return () => controller.abort();
  }, [providerSignal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: historyRefreshKey reloads history after mutations.
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setHistoryLoading(true);
      setHistoryError(null);
      setHistoryMoreError(null);
      listConversations({ q: historyQuery, archived: archivedView, limit: 50 }, controller.signal)
        .then((page) => {
          if (controller.signal.aborted) return;
          setConversations(
            sortConversations(page.conversations.filter((conversation) => !conversation.incognito)),
          );
          setHistoryNextCursor(page.nextCursor);
        })
        .catch((cause: unknown) => {
          if (controller.signal.aborted || isAbortError(cause)) return;
          if (cause instanceof ApiError && cause.status === 401) {
            window.location.assign("/sign-in");
            return;
          }
          setHistoryError(messageFromCause(cause, "Could not load conversations."));
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setHistoryLoading(false);
          }
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [historyQuery, archivedView, historyRefreshKey]);

  useEffect(() => {
    if (!historyOpen) return;
    setHistoryRefreshKey((current) => current + 1);
  }, [historyOpen]);

  useEffect(() => {
    if (online && !previousOnlineRef.current) {
      setHistoryRefreshKey((current) => current + 1);
    }
    previousOnlineRef.current = online;
  }, [online]);

  useEffect(() => {
    if (refreshSignal === 0) return;
    const conversationId = selectedIdRef.current;
    if (!conversationId) {
      setHistoryRefreshKey((current) => current + 1);
      return;
    }
    if (statusRef.current !== "streaming") void reloadMessagesRef.current?.(conversationId);
  }, [refreshSignal]);

  async function loadMoreHistory() {
    if (!historyNextCursor || historyLoading) return;
    setHistoryLoading(true);
    setHistoryMoreError(null);
    try {
      const page = await listConversations({
        q: historyQuery,
        archived: archivedView,
        cursor: historyNextCursor,
        limit: 50,
      });
      const added = page.conversations.filter((conversation) => !conversation.incognito);
      setConversations((current) => {
        const known = new Set(current.map((conversation) => conversation.id));
        return sortConversations([
          ...current,
          ...added.filter((conversation) => !known.has(conversation.id)),
        ]);
      });
      setHistoryNextCursor(page.nextCursor);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setHistoryMoreError(messageFromCause(cause, "Could not load more conversations."));
    } finally {
      setHistoryLoading(false);
    }
  }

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
        window.location.assign("/sign-in");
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
        window.location.assign("/sign-in");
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
        window.location.assign("/sign-in");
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
        window.location.assign("/sign-in");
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
        window.location.assign("/sign-in");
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
          setInput((current) => {
            if (current.length > 0) return current;
            const restored = request.content ?? "";
            if (!incognitoActive) saveChatDraft(request.conversationId, restored);
            return restored;
          });
          setPendingSend({
            conversationId: request.conversationId,
            content: request.content ?? "",
            idempotencyKey: request.idempotencyKey,
            search: request.search,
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
  ) {
    const text = content.trim();
    if (!text || status === "streaming" || selectionLoading || selectionUnavailable) return;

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
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setStatus("idle");
        setComposerDraft(text);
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
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (!text || status === "streaming" || !online || selectionLoading || selectionUnavailable) {
      return;
    }
    if (draftTarget !== undefined) clearChatDraft(draftTarget);
    setInput("");
    void submitSend(text, undefined, undefined, searchEnabled);
  }

  function handleRetryFailedSend() {
    const pending = pendingSend;
    if (!pending || status === "streaming" || !online) return;
    if (!incognitoActive) clearChatDraft(pending.conversationId);
    setInput("");
    void submitSend(
      pending.content,
      pending.conversationId,
      pending.idempotencyKey,
      pending.search,
    );
  }

  async function handleStop() {
    if (status !== "streaming") return;
    const conversationId = selectedId ?? streamConversationRef.current;
    if (!conversationId) {
      abortRef.current?.abort();
      setStatus("idle");
      return;
    }
    try {
      const result = await stopConversation(conversationId);
      if (!result.stopped) {
        abortRef.current?.abort();
      }
    } catch {
      abortRef.current?.abort();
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
        window.location.assign("/sign-in");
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
    setInput(readChatDraft(null));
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
    clearLastConversation();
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

  async function handleThinkingChange(value: string) {
    if (status === "streaming" || thinkingSaving) return;
    const next =
      value === "default"
        ? null
        : thinkingLevelValues.includes(value as ThinkingLevel)
          ? (value as ThinkingLevel)
          : undefined;
    if (next === undefined) return;
    setError(null);
    setThinkingMenuOpen(false);
    if (!selectedId) {
      setNewChatThinkingLevel(next);
      return;
    }
    setThinkingSaving(true);
    try {
      const updated = await updateConversation(selectedId, { thinkingLevel: next });
      setActiveConversation(updated);
      setConversations((current) =>
        sortConversations(
          current.map((conversation) => (conversation.id === updated.id ? updated : conversation)),
        ),
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setError(
        chatErrorFromCause(cause, "Could not change the reasoning effort for this conversation."),
      );
    } finally {
      setThinkingSaving(false);
    }
  }

  async function handleModelChange(value: string) {
    if (status === "streaming" || modelSaving) return;
    const next = value === "default" ? null : parseModelSelectionKey(value);
    if (value !== "default" && !next) return;
    setError(null);
    setModelMenuOpen(false);
    if (!selectedId) {
      setNewChatModel(next);
      return;
    }
    setModelSaving(true);
    try {
      const updated = await updateConversation(selectedId, {
        provider: next?.provider ?? null,
        model: next?.model ?? null,
      });
      setActiveConversation(updated);
      setConversations((current) =>
        sortConversations(
          current.map((conversation) => (conversation.id === updated.id ? updated : conversation)),
        ),
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setError(chatErrorFromCause(cause, "Could not change the model for this conversation."));
    } finally {
      setModelSaving(false);
    }
  }

  async function handleCompactContext() {
    if (!selectedId || compacting || status === "streaming") return;
    setCompacting(true);
    setError(null);
    setContextStatus(null);
    try {
      const result = await compactConversation(selectedId);
      setActiveConversation(result.conversation);
      setConversations((current) =>
        sortConversations(
          current.map((conversation) =>
            conversation.id === result.conversation.id ? result.conversation : conversation,
          ),
        ),
      );
      setContextStatus(
        result.compacted
          ? "Older messages were combined into a summary."
          : result.message.includes("empty summary")
            ? result.message
            : "There are not enough older messages to summarize yet.",
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setError(chatErrorFromCause(cause, "Could not summarize this conversation."));
    } finally {
      setCompacting(false);
    }
  }

  function handleSelectConversation(id: string) {
    if (status === "streaming") return;
    const ephemeralId = ephemeralConversationId;
    setHistoryOpen(false);
    setError(null);
    setPendingSend(null);
    setEditingId(null);
    setIncognitoMode(false);
    setEphemeralConversationId(null);
    setNewChatModel(null);
    setNewChatThinkingLevel(null);
    resetThreadFollow();
    if (ephemeralId) void discardEphemeralConversation(ephemeralId);
    setSearchParams({ conversation: id });
  }

  function handleNewChat() {
    if (status === "streaming") return;
    const ephemeralId = ephemeralConversationId;
    setHistoryOpen(false);
    setError(null);
    setPendingSend(null);
    setEditingId(null);
    setInput(readChatDraft(null));
    setMessages([]);
    setMessageCursor(null);
    setActiveConversation(null);
    setIncognitoMode(false);
    setEphemeralConversationId(null);
    setNewChatModel(null);
    setNewChatThinkingLevel(null);
    resetThreadFollow();
    persistLastChatRef.current = false;
    clearLastConversation();
    if (ephemeralId) void discardEphemeralConversation(ephemeralId);
    setSearchParams({});
  }

  async function handleRename(id: string, title: string) {
    try {
      const updated = await updateConversation(id, { title });
      setConversations((current) =>
        sortConversations(current.map((item) => (item.id === id ? updated : item))),
      );
      if (activeConversation?.id === id) setActiveConversation(updated);
      setHistoryError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        throw new Error("Sign in to continue.");
      }
      throw new Error(messageFromCause(cause, "Could not rename this conversation."));
    }
  }

  async function handleTogglePin(conversation: Conversation) {
    try {
      const updated = await updateConversation(conversation.id, {
        pinned: !conversation.pinnedAt,
      });
      setConversations((current) =>
        sortConversations(current.map((item) => (item.id === updated.id ? updated : item))),
      );
      if (activeConversation?.id === updated.id) setActiveConversation(updated);
      setHistoryError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setHistoryError(messageFromCause(cause, "Could not update this conversation."));
    }
  }

  async function handleToggleArchive(conversation: Conversation) {
    try {
      const updated = await updateConversation(conversation.id, {
        archived: !conversation.archivedAt,
      });
      if (activeConversation?.id === updated.id) setActiveConversation(updated);
      setHistoryRefreshKey((current) => current + 1);
      setHistoryError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setHistoryError(messageFromCause(cause, "Could not update this conversation."));
    }
  }

  function applyConversationDeletion(ids: readonly string[]) {
    const deleted = new Set(ids);
    for (const id of deleted) clearChatDraft(id);
    const lastConversationId = readLastConversationId();
    if (lastConversationId && deleted.has(lastConversationId)) clearLastConversation();
    setConversations((current) => current.filter((item) => !deleted.has(item.id)));
    if (selectedIdRef.current && deleted.has(selectedIdRef.current)) {
      setMessages([]);
      setMessageCursor(null);
      setActiveConversation(null);
      setNewChatModel(null);
      setNewChatThinkingLevel(null);
      setInput(readChatDraft(null));
      persistLastChatRef.current = false;
      clearLastConversation();
      setSearchParams({});
    }
    setHistoryRefreshKey((current) => current + 1);
    setHistoryError(null);
  }

  async function handleDelete(id: string) {
    try {
      await deleteConversation(id);
      applyConversationDeletion([id]);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        throw new Error("Sign in to continue.");
      }
      throw new Error(messageFromCause(cause, "Could not delete this conversation."));
    }
  }

  async function handleDeleteArchived() {
    try {
      const deletedIds = await deleteArchivedConversations();
      applyConversationDeletion(deletedIds);
      setHistoryNextCursor(null);
      setHistoryMoreError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        throw new Error("Sign in to continue.");
      }
      throw new Error(messageFromCause(cause, "Could not delete archived chats."));
    }
  }

  async function handleProposeMemory(message: UiMessage): Promise<string> {
    try {
      return await proposeMemory(message.conversationId, message.id);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      }
      throw new Error(messageFromCause(cause, "Could not create a memory proposal."));
    }
  }

  async function handleRemember(message: UiMessage, text: string): Promise<MemoryEntry> {
    try {
      return await createMemory({
        text,
        sourceConversationId: message.conversationId,
        sourceMessageId: message.id,
      });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      }
      throw new Error(messageFromCause(cause, "Could not save this memory."));
    }
  }

  function removeProposal(messageId: string, proposalId: string) {
    recordProposalRemoval("memory", proposalId);
    setMessages((current) =>
      current.map((message) =>
        message.id === messageId
          ? { ...message, proposals: message.proposals.filter((p) => p.id !== proposalId) }
          : message,
      ),
    );
  }

  async function handleAcceptProposal(
    message: UiMessage,
    proposal: MemoryProposal,
    text: string,
  ): Promise<MemoryEntry> {
    try {
      const { memory } = await acceptMemoryProposal(proposal.id, text);
      removeProposal(message.id, proposal.id);
      requestScopedRefresh("proposals");
      requestScopedRefresh("memory");
      return memory;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      }
      throw new Error(messageFromCause(cause, "Could not save this memory."));
    }
  }

  async function handleDismissProposal(
    message: UiMessage,
    proposal: MemoryProposal,
  ): Promise<void> {
    try {
      await dismissMemoryProposal(proposal.id);
      removeProposal(message.id, proposal.id);
      requestScopedRefresh("proposals");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      }
      throw new Error(messageFromCause(cause, "Could not dismiss this proposal."));
    }
  }

  function removeNoteProposal(messageId: string, proposalId: string) {
    recordProposalRemoval("note", proposalId);
    setMessages((current) =>
      current.map((message) =>
        message.id === messageId
          ? {
              ...message,
              noteProposals: message.noteProposals.filter((p) => p.id !== proposalId),
            }
          : message,
      ),
    );
  }

  async function handleAcceptNoteProposal(
    message: UiMessage,
    proposal: NoteProposal,
    input: NoteProposalAcceptInput,
  ): Promise<Note | null> {
    try {
      const { note } = await acceptNoteProposal(proposal.id, input);
      removeNoteProposal(message.id, proposal.id);
      requestScopedRefresh("proposals");
      requestScopedRefresh("notes");
      return note;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      }
      throw new Error(messageFromCause(cause, "Could not save this note."));
    }
  }

  async function handleDismissNoteProposal(
    message: UiMessage,
    proposal: NoteProposal,
  ): Promise<void> {
    try {
      await dismissNoteProposal(proposal.id);
      removeNoteProposal(message.id, proposal.id);
      requestScopedRefresh("proposals");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      }
      throw new Error(messageFromCause(cause, "Could not dismiss this proposal."));
    }
  }

  async function handleDraftNote(message: UiMessage): Promise<NoteDraftResponse> {
    try {
      return await draftNote(message.content);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      }
      throw new Error(messageFromCause(cause, "Could not organize this note."));
    }
  }

  async function handleSaveNote(
    message: UiMessage,
    input: { title: string; body: string; tags: string[] },
  ): Promise<Note> {
    try {
      const note = await createNote({ ...input, epistemic: null, sourceMessageId: message.id });
      const summary = noteSummaryFrom(note);
      savedNoteSeqRef.current += 1;
      savedNoteRevisionRef.current.set(message.id, savedNoteSeqRef.current);
      setMessages((current) =>
        current.map((item) => (item.id === message.id ? { ...item, savedNote: summary } : item)),
      );
      return note;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      }
      throw new Error(messageFromCause(cause, "Could not save this note."));
    }
  }

  async function handleFeedback(
    message: UiMessage,
    feedback: MessageFeedback | null,
  ): Promise<void> {
    try {
      const result = await setMessageFeedback(message.conversationId, message.id, feedback);
      setMessages((current) =>
        current.map((item) =>
          item.id === message.id ? { ...item, feedback: result.feedback } : item,
        ),
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      throw new Error(messageFromCause(cause, "Could not save answer feedback."));
    }
  }

  const canRemember = !incognitoActive;
  const canSaveNote = !incognitoActive;

  const composerDisabled =
    status === "streaming" || !online || selectionLoading || selectionUnavailable;
  return (
    <section className={`chat-page${emptyChat ? " chat-page--empty" : ""}`} aria-label="Chat">
      <div className="chat-toolbar">
        <div className="chat-toolbar__inner">
          <LiquidButtonGroup aria-label="Chat actions" size="md" tone="clear" tint={0.52} blur={5}>
            <LiquidButtonGroupItem onClick={() => setHistoryOpen(true)}>
              <HistoryIcon />
              <span>History</span>
            </LiquidButtonGroupItem>
            <LiquidButtonGroupItem disabled={status === "streaming"} onClick={handleNewChat}>
              <PlusIcon />
              <span>New chat</span>
            </LiquidButtonGroupItem>
          </LiquidButtonGroup>
        </div>
      </div>

      <div className="thread-scroll" ref={threadRef} onScroll={handleThreadScroll}>
        <div className="thread" ref={threadContentRef}>
          {threadCursor && hasMessages ? (
            olderLoadError ? (
              <div className="load-older-error message-error" role="alert">
                <AlertIcon />
                <span>{olderLoadError}</span>
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={() => void loadOlderMessages()}
                  disabled={loadingMessages}
                >
                  Try again
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="load-older button button--quiet"
                onClick={() => void loadOlderMessages()}
                disabled={loadingMessages}
              >
                {loadingMessages ? "Loading…" : "Load older messages"}
              </button>
            )
          ) : null}

          {selectionLoading && !hasMessages ? (
            <div className="message-skeleton" role="status" aria-label="Loading conversation">
              <span className="skeleton skeleton--short" />
              <span className="skeleton skeleton--bubble" />
            </div>
          ) : !hasMessages ? (
            <div className="chat-empty">
              <SunlitCarafe className="chat-empty__carafe" />
              <LiquidCard blur={14} className="chat-empty__card" material="tinted">
                <div className="chat-empty__copy">
                  <h2>{incognitoActive ? "Start an incognito chat" : "Start a conversation"}</h2>
                </div>
                <ul className="tool-guide" aria-label="How chat tools behave">
                  <li className="tool-guide__item tool-guide__item--web">
                    <span className="tool-guide__icon" aria-hidden="true">
                      <SearchIcon />
                    </span>
                    <span className="tool-guide__copy">
                      <strong className="tool-guide__title">Web search</strong>
                      <span className="tool-guide__text">
                        Search the web for current information.
                      </span>
                    </span>
                  </li>
                  <li className="tool-guide__item tool-guide__item--incognito">
                    <span className="tool-guide__icon" aria-hidden="true">
                      <IncognitoIcon />
                    </span>
                    <span className="tool-guide__copy">
                      <strong className="tool-guide__title">Incognito</strong>
                      <span className="tool-guide__text">
                        {incognitoActive
                          ? "On. Not saved in history, memory, or notes."
                          : "Not saved in history, memory, or notes."}
                      </span>
                    </span>
                  </li>
                  <li className="tool-guide__item tool-guide__item--memory">
                    <span className="tool-guide__icon" aria-hidden="true">
                      <MemoryIcon />
                    </span>
                    <span className="tool-guide__copy">
                      <strong className="tool-guide__title">Notes &amp; memory</strong>
                      <span className="tool-guide__text">
                        {incognitoActive ? "Off for this chat." : "Used when relevant and cited."}
                      </span>
                    </span>
                  </li>
                </ul>
              </LiquidCard>
            </div>
          ) : (
            visibleMessages.map((message, messageIndex) =>
              message.role === "user" ? (
                <div
                  key={message.id}
                  id={`message-${message.id}`}
                  className={`message-user-block${targetMessageId === message.id ? " is-target" : ""}`}
                >
                  {editingId === message.id ? (
                    <form
                      className="edit-message"
                      onSubmit={(event) => void handleEditSubmit(event, message)}
                    >
                      <label className="sr-only" htmlFor={`edit-message-${message.id}`}>
                        Edit message
                      </label>
                      <textarea
                        ref={editInputRef}
                        id={`edit-message-${message.id}`}
                        className="edit-message__input"
                        value={editDraft}
                        rows={2}
                        maxLength={20000}
                        onChange={(event) => setEditDraft(event.target.value)}
                      />
                      {messageIndex < visibleMessages.length - 1 ? (
                        <p className="form-hint">
                          Saving removes {visibleMessages.length - messageIndex - 1} later{" "}
                          {visibleMessages.length - messageIndex - 1 === 1 ? "message" : "messages"}
                          .
                        </p>
                      ) : null}
                      <div className="edit-message__actions">
                        <button
                          type="submit"
                          className="button button--primary button--compact"
                          disabled={editDraft.trim().length === 0}
                        >
                          {messageIndex < visibleMessages.length - 1
                            ? "Save and replace"
                            : "Save and send"}
                        </button>
                        <button
                          type="button"
                          className="button button--quiet button--compact"
                          onClick={() => {
                            setEditingId(null);
                            setEditDraft("");
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="message-row message-row--user">
                        <div className="user-bubble markdown-prose markdown-prose--prompt">
                          <MarkdownContent content={message.content} mode="prompt" />
                        </div>
                      </div>
                      <div className="message-footer message-footer--user">
                        <time
                          className="message-timestamp"
                          dateTime={message.updatedAt}
                          title={`Sent ${formatMessageTimestamp(message.updatedAt, timeZone)}`}
                        >
                          {formatMessageTimestamp(message.updatedAt, timeZone)}
                        </time>
                        {status !== "streaming" ? (
                          <div className="message-actions message-actions--user">
                            <button
                              type="button"
                              className="message-action"
                              onClick={() => startEditing(message)}
                              aria-label="Edit"
                              title="Edit message"
                            >
                              <EditIcon />
                              <span className="message-action__label">Edit</span>
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div
                  key={message.id}
                  id={`message-${message.id}`}
                  className={`message-row message-row--assistant${targetMessageId === message.id ? " is-target" : ""}`}
                >
                  <AssistantTurn
                    message={message}
                    timeZone={timeZone}
                    streaming={status === "streaming" && streamingId === message.id}
                    errorText={messageErrors[message.id] ?? null}
                    isLastAssistant={message.id === lastAssistantId}
                    actionsDisabled={status === "streaming"}
                    onRegenerate={() => void handleRegenerate(message)}
                    onFeedback={handleFeedback}
                    onPropose={canRemember ? handleProposeMemory : undefined}
                    onRemember={canRemember ? handleRemember : undefined}
                    onAcceptProposal={canRemember ? handleAcceptProposal : undefined}
                    onDismissProposal={canRemember ? handleDismissProposal : undefined}
                    onAcceptNoteProposal={canSaveNote ? handleAcceptNoteProposal : undefined}
                    onDismissNoteProposal={canSaveNote ? handleDismissNoteProposal : undefined}
                    onDraftNote={canSaveNote ? handleDraftNote : undefined}
                    onSaveNote={canSaveNote ? handleSaveNote : undefined}
                  />
                </div>
              ),
            )
          )}

          {showLatest && hasMessages ? (
            <button
              type="button"
              className="latest-jump"
              aria-label="Jump to latest"
              onClick={scrollToLatest}
            >
              <ChevronIcon />
            </button>
          ) : null}

          <InstallHint />

          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {status === "streaming"
              ? reconnecting
                ? "Connection lost. Reconnecting."
                : "Assistant is replying."
              : ""}
          </div>
        </div>
      </div>

      <div className="chat-notices">
        {reconnecting ? (
          <div className="chat-error-wrap">
            <div className="reconnect-banner">
              <AlertIcon />
              <p>Connection lost. Reconnecting…</p>
            </div>
          </div>
        ) : error ? (
          <div className="chat-error-wrap">
            <div className="stream-error" role="alert">
              <div className="stream-error__copy">
                <AlertIcon />
                <p>{error.message}</p>
              </div>
              <div className="stream-error__actions">
                {isCredentialError(error) ? (
                  <Link
                    className="button button--primary button--compact"
                    to={
                      useDefaultModelSetup
                        ? "/settings#default-model"
                        : "/settings#provider-credentials"
                    }
                  >
                    {useDefaultModelSetup ? "Choose default model" : "Configure provider"}
                  </Link>
                ) : pendingSend ? (
                  <button
                    type="button"
                    className="button button--primary button--compact"
                    onClick={handleRetryFailedSend}
                    disabled={status === "streaming" || !online}
                  >
                    Try again
                  </button>
                ) : selectedId && loadFailed ? (
                  <button
                    type="button"
                    className="button button--primary button--compact"
                    onClick={() => setConversationReloadKey((current) => current + 1)}
                    disabled={status === "streaming"}
                  >
                    Try again
                  </button>
                ) : null}
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={() => setError(null)}
                >
                  <CloseIcon />
                  <span>Dismiss</span>
                </button>
              </div>
            </div>
          </div>
        ) : activeProviderMissing ? (
          <div className="chat-error-wrap">
            <div className="chat-onboarding" role="status">
              <p>
                <strong>
                  {useDefaultModelSetup ? "Choose a default model" : "Connect a model provider"}
                </strong>
                <span>
                  {useDefaultModelSetup
                    ? "Use a model from a provider you already connected."
                    : `Add an API key for ${activeProviderName} in Settings to get replies.`}
                </span>
              </p>
              <Link
                className="button button--primary button--compact"
                to={
                  useDefaultModelSetup
                    ? "/settings#default-model"
                    : "/settings#provider-credentials"
                }
              >
                {useDefaultModelSetup ? "Choose default model" : "Set up provider"}
              </Link>
            </div>
          </div>
        ) : null}
      </div>

      <div className="composer-wrap">
        <form
          className={`composer${composerCollapsed ? " composer--collapsed" : ""}${
            composerTall ? " composer--tall" : ""
          }`}
          onSubmit={handleSubmit}
          aria-label="Message composer"
        >
          {searchEnabled || incognitoActive ? (
            <div className="composer__active-modes" role="status" aria-live="polite">
              {searchEnabled ? (
                <span className="composer__active-mode composer__active-mode--search">
                  Web search on
                </span>
              ) : null}
              {incognitoActive ? (
                <span className="composer__active-mode composer__active-mode--incognito">
                  Incognito: not saved
                </span>
              ) : null}
            </div>
          ) : null}
          <div className="composer__row">
            <label className="sr-only" htmlFor="chat-message">
              Message
            </label>
            <textarea
              ref={composerRef}
              id="chat-message"
              className="composer__input"
              value={input}
              onChange={(event) => setComposerDraft(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder={online ? "Ask anything" : "Draft while offline"}
              rows={1}
              maxLength={20000}
              disabled={selectionLoading || selectionUnavailable}
            />
            <div className="composer__actions">
              <LiquidButton
                className={`composer__toggle${
                  composerCollapsed && (searchEnabled || incognitoActive) ? " is-active" : ""
                }`}
                aria-label={toolsToggleLabel}
                aria-expanded={!composerCollapsed}
                aria-controls="composer-extra"
                icon={<ChevronIcon />}
                iconOnly
                size="md"
                title={toolsToggleTitle}
                variant="quiet"
                onClick={() => {
                  const next = !composerCollapsed;
                  setComposerCollapsed(next);
                  saveComposerCollapsed(next);
                }}
              />
              {status === "streaming" ? (
                <LiquidButton
                  aria-label="Stop reply"
                  icon={<StopIcon />}
                  iconOnly
                  onClick={() => void handleStop()}
                  size="md"
                  type="button"
                />
              ) : (
                <LiquidButton
                  aria-label="Send message"
                  disabled={input.trim().length === 0 || composerDisabled}
                  icon={<SendIcon />}
                  iconOnly
                  size="md"
                  type="submit"
                />
              )}
            </div>
          </div>
          <div className="composer__extra" id="composer-extra">
            <div className="composer__tools">
              <LiquidButtonGroup aria-label="Chat tools" size="md" tone="surface">
                <LiquidButtonGroupItem
                  aria-label="Web search"
                  aria-pressed={searchEnabled}
                  className={`composer-tool composer-tool--search${searchEnabled ? " is-active" : ""}`}
                  disabled={composerDisabled}
                  onClick={toggleSearchEnabled}
                >
                  <SearchIcon />
                  <span>Web search</span>
                  <span className="search-toggle__state" aria-hidden="true">
                    {searchEnabled ? "On" : "Off"}
                  </span>
                </LiquidButtonGroupItem>
                <LiquidButtonGroupItem
                  aria-label={incognitoActive ? "Turn off incognito chat" : "Start incognito chat"}
                  aria-pressed={incognitoActive}
                  className={`composer-tool composer-tool--incognito${incognitoActive ? " is-active" : ""}`}
                  disabled={composerDisabled}
                  onClick={() => void handleToggleIncognito()}
                >
                  <IncognitoIcon />
                  <span>Incognito</span>
                  <span className="search-toggle__state" aria-hidden="true">
                    {incognitoActive ? "On" : "Off"}
                  </span>
                </LiquidButtonGroupItem>
              </LiquidButtonGroup>
            </div>
            <div className="composer__meta">
              <div className="composer__meta-row">
                <GlassMenu open={modelMenuOpen} tempo="quick" onOpenChange={setModelMenuOpen}>
                  <GlassMenuTrigger asChild>
                    <button
                      type="button"
                      className="model-chip model-chip--button"
                      aria-label={`Change chat model, current model ${effectiveModelLabel}`}
                      title={
                        effectiveModel
                          ? `Model: ${effectiveModel.provider}/${effectiveModel.model}`
                          : "Default model"
                      }
                      disabled={status === "streaming" || modelSaving || selectionLoading}
                    >
                      <span>{effectiveModelLabel}</span>
                      <ChevronIcon />
                    </button>
                  </GlassMenuTrigger>
                  <GlassMenuContent align="end" side="top" className="model-menu">
                    <div className="model-menu__scroll">
                      <GlassMenuRadioGroup
                        value={currentModelValue}
                        onValueChange={(value) => void handleModelChange(value)}
                      >
                        {favoriteModelOptions.length > 0 ? (
                          <GlassMenuGroup className="model-menu__group">
                            <GlassMenuLabel>Favorites</GlassMenuLabel>
                            {favoriteModelOptions.map(({ provider, model }) => (
                              <GlassMenuRadioItem
                                key={`favorite-${provider.provider}/${model.id}`}
                                value={modelSelectionKey({
                                  provider: provider.provider,
                                  model: model.id,
                                })}
                                className="model-option"
                              >
                                <span className="model-option__text">
                                  <span className="model-option__name">{model.name}</span>
                                  <span className="model-option__meta">
                                    {provider.name} · {formatModelOptionMeta(model)}
                                  </span>
                                </span>
                              </GlassMenuRadioItem>
                            ))}
                          </GlassMenuGroup>
                        ) : null}
                        <GlassMenuGroup className="model-menu__group">
                          <GlassMenuLabel>Account</GlassMenuLabel>
                          <GlassMenuRadioItem value="default" className="model-option">
                            <span className="model-option__text">
                              <span className="model-option__name">Account default</span>
                              <span className="model-option__meta">
                                {defaultModel
                                  ? `Uses ${defaultModel.provider}/${defaultModel.model}`
                                  : "Uses the account default model"}
                                {defaultModelMeta
                                  ? ` · ${formatModelOptionMeta(defaultModelMeta)}`
                                  : ""}
                              </span>
                            </span>
                          </GlassMenuRadioItem>
                        </GlassMenuGroup>
                        {modelMenuProviders.map((provider) => {
                          const expanded = (expandedProviders ?? defaultExpandedProviders).has(
                            provider.provider,
                          );
                          return (
                            <GlassMenuGroup key={provider.provider} className="model-menu__group">
                              <GlassMenuItem
                                aria-expanded={expanded}
                                className={`model-menu__toggle${expanded ? " is-expanded" : ""}`}
                                closeOnSelect={false}
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setExpandedProviders((current) => {
                                    const next = new Set(current ?? defaultExpandedProviders);
                                    if (next.has(provider.provider)) {
                                      next.delete(provider.provider);
                                    } else {
                                      next.add(provider.provider);
                                    }
                                    return next;
                                  });
                                }}
                              >
                                <span className="model-option__text">
                                  <span className="model-option__name">{provider.name}</span>
                                  <span className="model-option__meta">
                                    {provider.models.length}{" "}
                                    {provider.models.length === 1 ? "model" : "models"}
                                    {provider.credentialConfigured ? "" : " · credential needed"}
                                  </span>
                                </span>
                                <ChevronIcon className="model-menu__chevron" />
                              </GlassMenuItem>
                              {expanded
                                ? provider.models.map((model) => (
                                    <GlassMenuRadioItem
                                      key={`${provider.provider}/${model.id}`}
                                      value={modelSelectionKey({
                                        provider: provider.provider,
                                        model: model.id,
                                      })}
                                      className="model-option"
                                    >
                                      <span className="model-option__text">
                                        <span className="model-option__name">{model.name}</span>
                                        <span className="model-option__meta">
                                          {formatModelOptionMeta(model)}
                                        </span>
                                      </span>
                                    </GlassMenuRadioItem>
                                  ))
                                : null}
                            </GlassMenuGroup>
                          );
                        })}
                      </GlassMenuRadioGroup>
                    </div>
                  </GlassMenuContent>
                </GlassMenu>
                <GlassMenu open={thinkingMenuOpen} tempo="quick" onOpenChange={setThinkingMenuOpen}>
                  <GlassMenuTrigger asChild>
                    <button
                      type="button"
                      className="thinking-chip"
                      aria-label={`Change thinking level, current level ${effectiveThinkingLabel}`}
                      title={
                        effectiveThinkingLevel
                          ? `Thinking level: ${thinkingLevelLabels[effectiveThinkingLevel]}`
                          : "Thinking level: Auto (account default)"
                      }
                      disabled={status === "streaming" || thinkingSaving || selectionLoading}
                    >
                      <span>{effectiveThinkingLabel}</span>
                      <ChevronIcon />
                    </button>
                  </GlassMenuTrigger>
                  <GlassMenuContent align="end" side="top" className="thinking-menu">
                    <GlassMenuRadioGroup
                      value={currentThinkingValue}
                      onValueChange={(value) => void handleThinkingChange(value)}
                    >
                      <GlassMenuGroup className="model-menu__group">
                        <GlassMenuLabel>Thinking level</GlassMenuLabel>
                        <GlassMenuRadioItem value="default" className="model-option">
                          <span className="model-option__text">
                            <span className="model-option__name">Account default</span>
                            <span className="model-option__meta">
                              Uses {formatThinkingLevel(defaultThinkingLevel)}
                            </span>
                          </span>
                        </GlassMenuRadioItem>
                        {thinkingLevelValues.map((level) => (
                          <GlassMenuRadioItem key={level} value={level} className="model-option">
                            <span className="model-option__text">
                              <span className="model-option__name">
                                {thinkingLevelLabels[level]}
                              </span>
                            </span>
                          </GlassMenuRadioItem>
                        ))}
                      </GlassMenuGroup>
                    </GlassMenuRadioGroup>
                  </GlassMenuContent>
                </GlassMenu>
                <GlassPopover tempo="quick">
                  <GlassPopoverTrigger
                    className="context-chip"
                    aria-label={`Chat context usage, ${contextChipLabel}`}
                  >
                    <span className="context-chip__meter" aria-hidden="true">
                      <span
                        className="context-chip__fill"
                        style={{ width: `${chatContextPercent ?? 0}%` }}
                      />
                    </span>
                    <span>{contextChipLabel}</span>
                  </GlassPopoverTrigger>
                  <GlassPopoverContent
                    className="context-popover"
                    over="edge"
                    side="top"
                    align="end"
                  >
                    <GlassPopoverTitle>Chat context</GlassPopoverTitle>
                    <GlassPopoverDescription>{contextUsageDescription}</GlassPopoverDescription>
                    <div className="context-details">
                      <span className="context-details__model">
                        {effectiveModel
                          ? `${effectiveModel.provider}/${effectiveModel.model}`
                          : "Account default"}
                      </span>
                      <span className="context-details__meta">
                        {effectiveModelMeta
                          ? formatModelOptionMeta(effectiveModelMeta)
                          : "Pricing unavailable"}
                      </span>
                    </div>
                    {activeConversation?.compacted ? (
                      <p className="context-details__note">
                        This chat includes a compacted summary of older turns.
                      </p>
                    ) : null}
                    <p className="form-hint">
                      Older turns compact automatically as the chat grows. Manual compaction keeps
                      the latest messages and stores a summary.
                    </p>
                    <div className="context-popover__actions">
                      <GlassPopoverClose>Close</GlassPopoverClose>
                      <LiquidButton
                        disabled={
                          !selectedId || messages.length < 8 || compacting || status === "streaming"
                        }
                        onClick={() => void handleCompactContext()}
                        size="md"
                        variant="primary"
                      >
                        {compacting ? "Compacting…" : "Compact context"}
                      </LiquidButton>
                    </div>
                    {contextStatus ? (
                      <p className="form-hint" role="status">
                        {contextStatus}
                      </p>
                    ) : null}
                  </GlassPopoverContent>
                </GlassPopover>
              </div>
            </div>
          </div>
        </form>
      </div>

      <ConversationHistory
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        activeId={selectedId}
        conversations={conversations}
        loading={historyLoading}
        error={historyError}
        onRetry={() => {
          setHistoryError(null);
          setHistoryLoading(true);
          setHistoryRefreshKey((current) => current + 1);
        }}
        loadMoreError={historyMoreError}
        query={historyQuery}
        onQueryChange={setHistoryQuery}
        archivedView={archivedView}
        onArchivedViewChange={setArchivedView}
        hasMore={historyNextCursor !== null}
        onLoadMore={() => void loadMoreHistory()}
        busy={status === "streaming"}
        onSelect={handleSelectConversation}
        onNewChat={handleNewChat}
        onRename={handleRename}
        onTogglePin={(conversation) => void handleTogglePin(conversation)}
        onToggleArchive={(conversation) => void handleToggleArchive(conversation)}
        onDelete={(id) => handleDelete(id)}
        onDeleteArchived={handleDeleteArchived}
      />

      {incognitoConfirmOpen ? (
        <InlineConfirm
          message={incognitoConfirmMessage}
          confirmLabel="Start Incognito"
          onConfirm={async () => {
            enterIncognito();
          }}
          onCancel={() => setIncognitoConfirmOpen(false)}
        />
      ) : null}
    </section>
  );
}
