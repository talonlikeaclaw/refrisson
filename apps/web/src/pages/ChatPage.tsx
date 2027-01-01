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
import type { Dispatch, FormEvent, KeyboardEvent, SetStateAction } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useBlocker, useLocation, useOutletContext, useSearchParams } from "react-router-dom";
import type { ShellContext } from "../components/AppShell";
import { AssistantTurn } from "../components/AssistantTurn";
import { ConversationHistory } from "../components/ConversationHistory";
import { ChatComposer } from "../components/chat/ChatComposer";
import { ChatNotices } from "../components/chat/ChatNotices";
import { ChatThread } from "../components/chat/ChatThread";
import { useChatHistory } from "../components/chat/useChatHistory";
import { useChatSession } from "../components/chat/useChatSession";
import {
  AlertIcon,
  AutoApproveIcon,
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
  ZenIcon,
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
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverDescription,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from "../components/liquid-glass/glass-popover";
import { MarkdownContent } from "../components/MarkdownContent";
import { SunlitCarafe } from "../components/SunlitCarafe";
import { ApiError } from "../lib/apiClient";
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
  nextEndMarkerFollowState,
  nextThreadFollowState,
  scrollElementInThread,
  scrollTopForBottom,
  scrollTopForEndMarker,
} from "../lib/chatScroll";
import {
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
  readChatZen,
  readComposerCollapsed,
  readFavoriteModels,
  readLastConversationId,
  saveChatSearchEnabled,
  saveChatZen,
  saveComposerCollapsed,
  saveLastConversation,
  transferChatDraft,
  writeChatDraft,
} from "../lib/preferences";
import { isStandaloneDisplay } from "../lib/pwa";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { getModelCatalog, getSettings, listProviderCredentials } from "../lib/settingsApi";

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

function activeStreamEndMarker(thread: HTMLDivElement): Element | null {
  const marker = thread.querySelector("[data-stream-end-marker]");
  if (!marker) return null;
  const answer = marker.previousElementSibling;
  return answer && (answer.textContent?.trim().length ?? 0) > 0 ? marker : null;
}

function scrollThreadToActiveEnd(
  thread: HTMLDivElement,
  lastScrollTop: { current: number },
  mobileFollow: boolean,
): boolean {
  if (!mobileFollow) return false;
  const marker = activeStreamEndMarker(thread);
  if (!marker) return false;
  const threadRect = thread.getBoundingClientRect();
  const markerRect = marker.getBoundingClientRect();
  thread.scrollTop = scrollTopForEndMarker({
    scrollTop: thread.scrollTop,
    markerOffset: markerRect.bottom - threadRect.bottom,
    scrollHeight: thread.scrollHeight,
    clientHeight: thread.clientHeight,
  });
  lastScrollTop.current = thread.scrollTop;
  return true;
}

function scrollThreadToAnswerEnd(
  thread: HTMLDivElement,
  lastScrollTop: { current: number },
): boolean {
  const answers = thread.querySelectorAll<HTMLElement>(".assistant-answer");
  const answer = answers[answers.length - 1];
  if (!answer || (answer.textContent?.trim().length ?? 0) === 0) return false;
  const threadRect = thread.getBoundingClientRect();
  const answerRect = answer.getBoundingClientRect();
  thread.scrollTop = scrollTopForEndMarker({
    scrollTop: thread.scrollTop,
    markerOffset: answerRect.bottom - threadRect.bottom,
    scrollHeight: thread.scrollHeight,
    clientHeight: thread.clientHeight,
  });
  lastScrollTop.current = thread.scrollTop;
  return true;
}

export function ChatPage() {
  const { setChatMeta, accountId } = useOutletContext<ShellContext>();
  const location = useLocation();
  const chatReturnTo = `${location.pathname}${location.search}${location.hash}`;
  const online = useOnlineStatus();
  const refreshSignal = useAppRefreshSignal();
  const providerSignal = useAppRefreshSignal("providers");
  const [searchParams, setSearchParams] = useSearchParams();
  const urlConversationId = searchParams.get("conversation");
  const [configuredProviderIds, setConfiguredProviderIds] = useState<ReadonlySet<string> | null>(
    null,
  );
  const [timeZone, setTimeZone] = useState<string>(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );
  const [composerCollapsed, setComposerCollapsed] = useState(readComposerCollapsed);
  const [composerTall, setComposerTall] = useState(false);
  const syncComposerHeightRef = useRef<() => void>(() => {});
  const [accountAutoApprove, setAccountAutoApprove] = useState(false);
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
  const setHistoryRefreshKeyRef = useRef<Dispatch<SetStateAction<number>>>(() => {});
  const setHistoryRefreshKeyStable = useCallback<Dispatch<SetStateAction<number>>>(
    (updater) => setHistoryRefreshKeyRef.current(updater),
    [],
  );
  const setConversationsRef = useRef<Dispatch<SetStateAction<Conversation[]>>>(() => {});
  const setConversationsStable = useCallback<Dispatch<SetStateAction<Conversation[]>>>(
    (updater) => setConversationsRef.current(updater),
    [],
  );
  const setHistoryOpenRef = useRef<Dispatch<SetStateAction<boolean>>>(() => {});
  const setHistoryOpenStable = useCallback<Dispatch<SetStateAction<boolean>>>(
    (updater) => setHistoryOpenRef.current(updater),
    [],
  );
  const {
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
    input,
    setInput,
    status,
    reconnecting,
    streamingId,
    error,
    setError,
    olderLoadError,
    incognitoConfirmOpen,
    pendingSend,
    messageErrors,
    editingId,
    editDraft,
    searchEnabled,
    toggleSearchEnabled,
    contextStatus,
    conversationReloadKey,
    setConversationReloadKey,
    loadFailed,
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
    loadOlderMessages,
    handleSubmit,
    handleRetryFailedSend,
    handleStop,
    handleRegenerate,
    startEditing,
    handleEditSubmit,
    handleComposerKeyDown,
    enterIncognito,
    handleToggleIncognito,
    selectedIdRef,
    ephemeralConversationId,
    setEphemeralConversationId,
    setPendingSend,
    setEditingId,
    setIncognitoConfirmOpen,
    setIncognitoMode,
    setEditDraft,
    setContextStatus,
    incognitoBypassRef,
    discardEphemeralConversation,
    recordProposalUpsert,
    recordProposalRemoval,
    savedNoteSeqRef,
    savedNoteRevisionRef,
  } = useChatSession({
    accountId,
    searchParams,
    setSearchParams,
    locationKey: location.key,
    online,
    newChatModel,
    newChatThinkingLevel,
    setNewChatModel,
    setNewChatThinkingLevel,
    setHistoryRefreshKey: setHistoryRefreshKeyStable,
    setConversations: setConversationsStable,
    setHistoryOpen: setHistoryOpenStable,
  });
  function computeZenEligible(): boolean {
    return (
      isStandaloneDisplay() &&
      typeof window !== "undefined" &&
      (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0) &&
      window.matchMedia("(max-width: 899px)").matches
    );
  }
  const [zenEligible, setZenEligible] = useState(computeZenEligible);
  // biome-ignore lint/correctness/useExhaustiveDependencies: eligibility is recomputed from browser media on change events.
  useEffect(() => {
    const sync = () => setZenEligible(computeZenEligible());
    const coarseMedia = window.matchMedia("(pointer: coarse)");
    const narrowMedia = window.matchMedia("(max-width: 899px)");
    coarseMedia.addEventListener("change", sync);
    narrowMedia.addEventListener("change", sync);
    window.addEventListener("resize", sync);
    return () => {
      coarseMedia.removeEventListener("change", sync);
      narrowMedia.removeEventListener("change", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);
  const [zen, setZenState] = useState(false);
  const zenRef = useRef(false);
  const setZen = useCallback(
    (on: boolean) => {
      zenRef.current = on;
      setZenState(on);
      if (selectedId && !incognitoActive) saveChatZen(accountId, selectedId, on);
    },
    [accountId, incognitoActive, selectedId],
  );
  const zenConversationRef = useRef<string | null>(null);
  const viewportGuardUntilRef = useRef(0);
  const userScrollIntentRef = useRef(false);
  const userScrollTimerRef = useRef<number | null>(null);
  const markerFollowActiveRef = useRef(false);
  useEffect(() => {
    if (incognitoActive && zenRef.current) {
      zenRef.current = false;
      setZenState(false);
    }
    const key = selectedId ?? "__blank__";
    if (key === zenConversationRef.current) return;
    zenConversationRef.current = key;
    const stored = selectedId && !incognitoActive ? readChatZen(accountId, selectedId) : false;
    zenRef.current = stored;
    setZenState(stored);
  }, [accountId, incognitoActive, selectedId]);
  useEffect(() => {
    const frame = document.querySelector(".app-frame");
    if (!frame) return undefined;
    let keyboardWasActive = false;
    const observer = new MutationObserver(() => {
      viewportGuardUntilRef.current = performance.now() + 400;
      const active = frame.getAttribute("data-keyboard-active") === "true";
      if (keyboardWasActive && !active && zenRef.current) setZen(false);
      keyboardWasActive = active;
    });
    observer.observe(frame, { attributes: true, attributeFilter: ["data-keyboard-active"] });
    return () => observer.disconnect();
  }, [setZen]);
  useEffect(() => {
    const markViewportChange = () => {
      viewportGuardUntilRef.current = performance.now() + 400;
    };
    window.addEventListener("resize", markViewportChange);
    window.addEventListener("orientationchange", markViewportChange);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", markViewportChange);
    viewport?.addEventListener("scroll", markViewportChange);
    return () => {
      window.removeEventListener("resize", markViewportChange);
      window.removeEventListener("orientationchange", markViewportChange);
      viewport?.removeEventListener("resize", markViewportChange);
      viewport?.removeEventListener("scroll", markViewportChange);
    };
  }, []);
  useEffect(
    () => () => {
      if (userScrollTimerRef.current !== null) window.clearTimeout(userScrollTimerRef.current);
    },
    [],
  );
  const [mobileStreamFollow] = useState(
    () =>
      isStandaloneDisplay() &&
      typeof window !== "undefined" &&
      (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0) &&
      window.matchMedia("(max-width: 899px)").matches,
  );
  const mobileStreamFollowRef = useRef(mobileStreamFollow);
  mobileStreamFollowRef.current = mobileStreamFollow;
  const lastThreadClientHeightRef = useRef(0);
  const zenScrollConversationRef = useRef<string | null>(null);
  const {
    archivedView,
    conversations,
    handleDelete,
    handleDeleteArchived,
    handleRename,
    handleToggleArchive,
    handleTogglePin,
    historyError,
    historyLoading,
    historyMoreError,
    historyNextCursor,
    historyOpen,
    historyQuery,
    loadMoreHistory,
    setArchivedView,
    setConversations,
    setHistoryError,
    setHistoryLoading,
    setHistoryOpen,
    setHistoryQuery,
    setHistoryRefreshKey,
  } = useChatHistory({
    accountId,
    activeConversationId: activeConversation?.id ?? null,
    selectedId,
    online,
    onActiveConversationChanged: setActiveConversation,
    onSelectedDeleted: () => {
      setMessages([]);
      setMessageCursor(null);
      setActiveConversation(null);
      setNewChatModel(null);
      setNewChatThinkingLevel(null);
      setInput(readChatDraft(accountId, null)?.text ?? "");
      persistLastChatRef.current = false;
      clearLastConversation(accountId);
      setSearchParams({});
    },
  });
  setHistoryRefreshKeyRef.current = setHistoryRefreshKey;
  setConversationsRef.current = setConversations;
  setHistoryOpenRef.current = setHistoryOpen;

  const threadRef = useRef<HTMLDivElement>(null);
  const threadContentRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const previousStatusRef = useRef(status);
  const streamingConversationRef = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and scroll helpers are stable; status/selectedId drive the transition.
  useLayoutEffect(() => {
    const previous = previousStatusRef.current;
    previousStatusRef.current = status;
    if (status === "streaming") {
      if (previous !== "streaming" || streamingConversationRef.current === null) {
        streamingConversationRef.current = selectedId;
      }
      return;
    }
    if (previous !== "streaming" || !mobileStreamFollowRef.current) return;
    if (
      streamingConversationRef.current !== null &&
      streamingConversationRef.current !== selectedIdRef.current
    ) {
      streamingConversationRef.current = null;
      return;
    }
    streamingConversationRef.current = null;
    const thread = threadRef.current;
    if (!thread) return;
    markerFollowActiveRef.current = false;
    if (stickToBottomRef.current) scrollThreadToAnswerEnd(thread, lastThreadScrollTopRef);
    stickToBottomRef.current = false;
    setShowLatest(
      !isNearThreadBottom({
        scrollTop: thread.scrollTop,
        scrollHeight: thread.scrollHeight,
        clientHeight: thread.clientHeight,
      }),
    );
  }, [status, selectedId]);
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

  useEffect(() => {
    const textarea = composerRef.current;
    const composer = textarea?.closest<HTMLElement>(".composer");
    const row = textarea?.parentElement;
    const actions = row?.querySelector<HTMLElement>(".composer__actions");
    if (!textarea || !composer || !row || !actions) return undefined;
    const media = window.matchMedia("(width < 900px)");
    const mirror = document.createElement("div");
    mirror.setAttribute("aria-hidden", "true");
    Object.assign(mirror.style, {
      position: "absolute",
      left: "-9999px",
      top: "0",
      visibility: "hidden",
      pointerEvents: "none",
      boxSizing: "border-box",
      whiteSpace: "pre-wrap",
      overflowWrap: "break-word",
      wordBreak: "break-word",
    });
    composer.appendChild(mirror);
    const sync = () => {
      if (!media.matches) {
        setComposerTall(false);
        return;
      }
      const style = getComputedStyle(textarea);
      const composerStyle = getComputedStyle(composer);
      const rowStyle = getComputedStyle(row);
      const actionsStyle = getComputedStyle(actions);
      const buttons = actions.querySelectorAll<HTMLElement>("button");
      const buttonWidth = buttons[0]?.getBoundingClientRect().width ?? 44;
      const actionGap = Number.parseFloat(actionsStyle.columnGap || actionsStyle.gap) || 0;
      const rowActionsWidth =
        buttonWidth * buttons.length + actionGap * Math.max(0, buttons.length - 1);
      const rowGap = Number.parseFloat(rowStyle.columnGap || rowStyle.gap) || 0;
      const composerWidth =
        composer.clientWidth -
        (Number.parseFloat(composerStyle.paddingLeft) || 0) -
        (Number.parseFloat(composerStyle.paddingRight) || 0);
      const rowWidth = Math.max(80, composerWidth - rowActionsWidth - rowGap);
      mirror.style.width = `${rowWidth}px`;
      mirror.style.fontFamily = style.fontFamily;
      mirror.style.fontSize = style.fontSize;
      mirror.style.fontWeight = style.fontWeight;
      mirror.style.fontStyle = style.fontStyle;
      mirror.style.lineHeight = style.lineHeight;
      mirror.style.letterSpacing = style.letterSpacing;
      mirror.style.wordSpacing = style.wordSpacing;
      mirror.style.padding = `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`;
      mirror.style.borderLeft = `${style.borderLeftWidth} solid transparent`;
      mirror.style.borderRight = `${style.borderRightWidth} solid transparent`;
      mirror.textContent = textarea.value.length > 0 ? `${textarea.value}\u200b` : "";
      const lineHeight = Number.parseFloat(style.lineHeight) || 22;
      const paddingY =
        (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
      const contentHeight = mirror.getBoundingClientRect().height - paddingY;
      setComposerTall(textarea.value.length > 0 && contentHeight > lineHeight * 1.5);
    };
    sync();
    syncComposerHeightRef.current = sync;
    const observer = new ResizeObserver(sync);
    observer.observe(textarea);
    observer.observe(composer);
    media.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", sync);
      mirror.remove();
      syncComposerHeightRef.current = () => {};
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: input triggers the composer measurement ref.
  useEffect(() => {
    syncComposerHeightRef.current();
  }, [input]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: thread refs are stable; listener registers once.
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

  const autoApproveOverride =
    activeConversation?.autoApproveProposals === undefined
      ? null
      : activeConversation.autoApproveProposals;
  const autoApproveOn = !incognitoActive && (autoApproveOverride ?? accountAutoApprove === true);
  useEffect(() => {
    setChatMeta({
      title: activeConversation?.title ?? (incognitoActive ? "Incognito chat" : "New chat"),
      ready: true,
      zen: zenEligible ? zen : false,
      onZenChange: zenEligible ? setZen : undefined,
    });
  }, [activeConversation?.title, incognitoActive, setChatMeta, setZen, zen, zenEligible]);

  function markUserScrollIntent() {
    userScrollIntentRef.current = true;
    if (userScrollTimerRef.current !== null) window.clearTimeout(userScrollTimerRef.current);
    userScrollTimerRef.current = window.setTimeout(() => {
      userScrollIntentRef.current = false;
      userScrollTimerRef.current = null;
    }, 250);
  }

  function handleThreadScroll() {
    const thread = threadRef.current;
    if (!thread) return;
    if (userScrollIntentRef.current) markUserScrollIntent();
    const previousScrollTop = lastThreadScrollTopRef.current;
    const layoutShift =
      lastThreadClientHeightRef.current !== 0 &&
      thread.clientHeight !== lastThreadClientHeightRef.current;
    lastThreadClientHeightRef.current = thread.clientHeight;
    const zenConversation = selectedIdRef.current;
    const sameConversationAsLastScroll = zenScrollConversationRef.current === zenConversation;
    zenScrollConversationRef.current = zenConversation;
    if (
      zenRef.current &&
      !suppressFollowRef.current &&
      !layoutShift &&
      performance.now() > viewportGuardUntilRef.current &&
      sameConversationAsLastScroll &&
      previousScrollTop > 24 &&
      thread.scrollTop <= 0
    ) {
      setZen(false);
    }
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
    if (mobileStreamFollowRef.current) {
      const marker = activeStreamEndMarker(thread);
      if (marker) {
        if (!userScrollIntentRef.current) {
          markerFollowActiveRef.current = true;
          const following = stickToBottomRef.current;
          setShowLatest((current) => (current === !following ? current : !following));
          return;
        }
        const markerOffset =
          marker.getBoundingClientRect().bottom - thread.getBoundingClientRect().bottom;
        const following = nextEndMarkerFollowState({
          following: stickToBottomRef.current,
          previousScrollTop,
          scrollTop: thread.scrollTop,
          markerOffset,
          layoutShift,
        });
        stickToBottomRef.current = following;
        setShowLatest((current) => (current === !following ? current : !following));
        return;
      }
      if (status === "streaming" && !userScrollIntentRef.current) {
        const following = stickToBottomRef.current;
        setShowLatest((current) => (current === !following ? current : !following));
        return;
      }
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
    userScrollIntentRef.current = false;
    if (userScrollTimerRef.current !== null) {
      window.clearTimeout(userScrollTimerRef.current);
      userScrollTimerRef.current = null;
    }
    lastThreadScrollTopRef.current = 0;
    suppressFollowRef.current = false;
    if (scrollRequestTimerRef.current !== null) {
      window.clearTimeout(scrollRequestTimerRef.current);
      scrollRequestTimerRef.current = null;
    }
    setShowLatest(false);
    const thread = threadRef.current;
    if (
      thread &&
      scrollThreadToActiveEnd(thread, lastThreadScrollTopRef, mobileStreamFollowRef.current)
    ) {
      markerFollowActiveRef.current = true;
      return;
    }
    if (thread) scrollThreadToBottom(thread, lastThreadScrollTopRef);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: thread refs are stable; observer tracks message/status changes.
  useEffect(() => {
    const thread = threadRef.current;
    const content = threadContentRef.current;
    if (!thread || !content) return undefined;
    let pinFrame: number | null = null;
    const pin = (entries: ResizeObserverEntry[]) => {
      if (!stickToBottomRef.current || suppressFollowRef.current || !hasMessages) return;
      const contentOnly = entries.every((entry) => entry.target === content);
      if (
        contentOnly &&
        status !== "streaming" &&
        !loadingMessages &&
        !markerFollowActiveRef.current
      ) {
        return;
      }
      if (pinFrame !== null) return;
      pinFrame = window.requestAnimationFrame(() => {
        pinFrame = null;
        if (
          scrollThreadToActiveEnd(thread, lastThreadScrollTopRef, mobileStreamFollowRef.current)
        ) {
          markerFollowActiveRef.current = true;
          return;
        }
        if (mobileStreamFollowRef.current && markerFollowActiveRef.current) {
          // Streaming ended and the marker was removed: keep the final answer
          // text in view, then let idle Latest reflect attached cards below it.
          markerFollowActiveRef.current = false;
          if (stickToBottomRef.current) scrollThreadToAnswerEnd(thread, lastThreadScrollTopRef);
          stickToBottomRef.current = false;
          setShowLatest(
            !isNearThreadBottom({
              scrollTop: thread.scrollTop,
              scrollHeight: thread.scrollHeight,
              clientHeight: thread.clientHeight,
            }),
          );
          return;
        }
        scrollThreadToBottom(thread, lastThreadScrollTopRef);
      });
    };
    const observer = new ResizeObserver(pin);
    observer.observe(content);
    observer.observe(thread);
    return () => {
      observer.disconnect();
      if (pinFrame !== null) window.cancelAnimationFrame(pinFrame);
    };
  }, [hasMessages, loadingMessages, status]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: thread refs are stable; effect tracks the target message.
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
          redirectIfUnauthorized(cause);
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
        setAccountAutoApprove(response.settings.autoApproveProposals === true);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted && cause instanceof ApiError && cause.status === 401) {
          redirectIfUnauthorized(cause);
        }
      });
    getModelCatalog(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setModelCatalog(response.providers);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted && cause instanceof ApiError && cause.status === 401) {
          redirectIfUnauthorized(cause);
        }
      });
    return () => controller.abort();
  }, [providerSignal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs read the latest session values; refreshSignal drives the effect.
  useEffect(() => {
    if (refreshSignal === 0) return;
    const conversationId = selectedIdRef.current;
    if (!conversationId) {
      setHistoryRefreshKey((current) => current + 1);
      return;
    }
    if (statusRef.current !== "streaming") void reloadMessagesRef.current?.(conversationId);
  }, [refreshSignal, setHistoryRefreshKey]);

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
        redirectIfUnauthorized(cause);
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
        redirectIfUnauthorized(cause);
        return;
      }
      setError(chatErrorFromCause(cause, "Could not change the model for this conversation."));
    } finally {
      setModelSaving(false);
    }
  }

  const [autoApproveConfirmOpen, setAutoApproveConfirmOpen] = useState(false);
  const canAutoApprove = Boolean(selectedId && activeConversation && !incognitoActive);
  async function setAutoApprove(on: boolean | null) {
    if (!selectedId) return;
    setError(null);
    try {
      const updated = await updateConversation(selectedId, { autoApproveProposals: on });
      setActiveConversation(updated);
      setConversations((current) =>
        sortConversations(
          current.map((conversation) => (conversation.id === updated.id ? updated : conversation)),
        ),
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
        return;
      }
      setError(chatErrorFromCause(cause, "Could not update auto-approval."));
    }
  }

  async function setAutoApprovePreference(next: boolean) {
    await setAutoApprove(next === accountAutoApprove ? null : next);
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
        redirectIfUnauthorized(cause);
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
    incognitoBypassRef.current = true;
    setSearchParams({ conversation: id });
  }

  function handleNewChat() {
    if (status === "streaming") return;
    const ephemeralId = ephemeralConversationId;
    setHistoryOpen(false);
    setError(null);
    setPendingSend(null);
    setEditingId(null);
    setInput(readChatDraft(accountId, null)?.text ?? "");
    setMessages([]);
    setMessageCursor(null);
    setActiveConversation(null);
    setIncognitoMode(false);
    setEphemeralConversationId(null);
    setNewChatModel(null);
    setNewChatThinkingLevel(null);
    resetThreadFollow();
    persistLastChatRef.current = false;
    clearLastConversation(accountId);
    if (ephemeralId) void discardEphemeralConversation(ephemeralId);
    incognitoBypassRef.current = true;
    setSearchParams({ new: "1" });
  }

  async function handleProposeMemory(message: UiMessage): Promise<string> {
    try {
      return await proposeMemory(message.conversationId, message.id);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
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
        redirectIfUnauthorized(cause);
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
        redirectIfUnauthorized(cause);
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
        redirectIfUnauthorized(cause);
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
        redirectIfUnauthorized(cause);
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
        redirectIfUnauthorized(cause);
      }
      throw new Error(messageFromCause(cause, "Could not dismiss this proposal."));
    }
  }

  async function handleDraftNote(message: UiMessage): Promise<NoteDraftResponse> {
    try {
      return await draftNote(message.content);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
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
        redirectIfUnauthorized(cause);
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
        redirectIfUnauthorized(cause);
        return;
      }
      throw new Error(messageFromCause(cause, "Could not save answer feedback."));
    }
  }

  const canRemember = !incognitoActive;
  const canSaveNote = !incognitoActive;

  const composerDisabled =
    status === "streaming" || !online || selectionLoading || selectionUnavailable;
  const chatActionButtons = (
    <>
      <LiquidButtonGroupItem data-zen-focus onClick={() => setHistoryOpen(true)}>
        <HistoryIcon />
        <span>History</span>
      </LiquidButtonGroupItem>
      <LiquidButtonGroupItem disabled={status === "streaming"} onClick={handleNewChat}>
        <PlusIcon />
        <span>New chat</span>
      </LiquidButtonGroupItem>
      {zenEligible && !zen ? (
        <LiquidButtonGroupItem
          aria-label="Enter Zen mode"
          title="Zen mode"
          onClick={() => setZen(true)}
        >
          <ZenIcon />
          <span>Zen</span>
        </LiquidButtonGroupItem>
      ) : null}
      {canAutoApprove ? (
        <LiquidButtonGroupItem
          aria-label="Auto-approve proposals"
          aria-pressed={autoApproveOn}
          className={`chat-toolbar__toggle${autoApproveOn ? " is-active" : ""}`}
          title={autoApproveOn ? "Auto-approve: on" : "Auto-approve: off"}
          onClick={() => {
            if (autoApproveOn) void setAutoApprovePreference(false);
            else setAutoApproveConfirmOpen(true);
          }}
        >
          <AutoApproveIcon />
          <span>Auto</span>
        </LiquidButtonGroupItem>
      ) : null}
    </>
  );
  return (
    <section className={`chat-page${emptyChat ? " chat-page--empty" : ""}`} aria-label="Chat">
      <div className="chat-toolbar">
        <div className="chat-toolbar__inner">
          <LiquidButtonGroup aria-label="Chat actions" size="md" tone="clear" tint={0.52} blur={5}>
            {chatActionButtons}
          </LiquidButtonGroup>
        </div>
      </div>

      <ChatThread
        threadRef={threadRef}
        threadContentRef={threadContentRef}
        handleThreadScroll={handleThreadScroll}
        onUserScrollIntent={markUserScrollIntent}
        threadCursor={threadCursor}
        hasMessages={hasMessages}
        olderLoadError={olderLoadError}
        loadOlderMessages={() => void loadOlderMessages()}
        loadingMessages={loadingMessages}
        selectionLoading={selectionLoading}
        incognitoActive={incognitoActive}
        visibleMessages={visibleMessages}
        targetMessageId={targetMessageId}
        editingId={editingId}
        handleEditSubmit={(event, message) => void handleEditSubmit(event, message)}
        editInputRef={editInputRef}
        editDraft={editDraft}
        setEditDraft={setEditDraft}
        setEditingId={setEditingId}
        status={status}
        startEditing={startEditing}
        timeZone={timeZone}
        streamingId={streamingId}
        messageErrors={messageErrors}
        lastAssistantId={lastAssistantId}
        handleRegenerate={handleRegenerate}
        handleFeedback={handleFeedback}
        canRemember={canRemember}
        canSaveNote={canSaveNote}
        handleProposeMemory={handleProposeMemory}
        handleRemember={handleRemember}
        handleAcceptProposal={handleAcceptProposal}
        handleDismissProposal={handleDismissProposal}
        handleAcceptNoteProposal={handleAcceptNoteProposal}
        handleDismissNoteProposal={handleDismissNoteProposal}
        handleDraftNote={handleDraftNote}
        handleSaveNote={handleSaveNote}
        showLatest={showLatest}
        scrollToLatest={scrollToLatest}
        mobileStreamFollow={mobileStreamFollow}
        reconnecting={reconnecting}
      />

      <ChatNotices
        reconnecting={reconnecting}
        error={error}
        credentialError={isCredentialError(error)}
        useDefaultModelSetup={useDefaultModelSetup}
        chatReturnTo={chatReturnTo}
        pendingSend={pendingSend !== null}
        onRetryFailedSend={handleRetryFailedSend}
        retryDisabled={status === "streaming" || !online}
        showLoadRetry={Boolean(selectedId && loadFailed)}
        onReloadConversation={() => setConversationReloadKey((current) => current + 1)}
        streaming={status === "streaming"}
        onDismissError={() => setError(null)}
        activeProviderMissing={activeProviderMissing}
        activeProviderName={activeProviderName}
      />
      <ChatComposer
        composerCollapsed={composerCollapsed}
        composerTall={composerTall}
        handleSubmit={handleSubmit}
        searchEnabled={searchEnabled}
        autoApproveActive={autoApproveOn}
        incognitoActive={incognitoActive}
        composerRef={composerRef}
        input={input}
        setComposerDraft={setComposerDraft}
        handleComposerKeyDown={handleComposerKeyDown}
        online={online}
        selectionLoading={selectionLoading}
        selectionUnavailable={selectionUnavailable}
        toolsToggleLabel={toolsToggleLabel}
        toolsToggleTitle={toolsToggleTitle}
        setComposerCollapsed={setComposerCollapsed}
        saveComposerCollapsed={saveComposerCollapsed}
        status={status}
        handleStop={() => void handleStop()}
        composerDisabled={composerDisabled}
        toggleSearchEnabled={toggleSearchEnabled}
        handleToggleIncognito={() => void handleToggleIncognito()}
        modelMenuOpen={modelMenuOpen}
        setModelMenuOpen={setModelMenuOpen}
        effectiveModelLabel={effectiveModelLabel}
        effectiveModel={effectiveModel}
        modelSaving={modelSaving}
        currentModelValue={currentModelValue}
        handleModelChange={(value) => void handleModelChange(value)}
        favoriteModelOptions={favoriteModelOptions}
        defaultModel={defaultModel}
        defaultModelMeta={defaultModelMeta}
        modelMenuProviders={modelMenuProviders}
        expandedProviders={expandedProviders}
        defaultExpandedProviders={defaultExpandedProviders}
        setExpandedProviders={setExpandedProviders}
        thinkingMenuOpen={thinkingMenuOpen}
        setThinkingMenuOpen={setThinkingMenuOpen}
        effectiveThinkingLabel={effectiveThinkingLabel}
        effectiveThinkingLevel={effectiveThinkingLevel}
        thinkingSaving={thinkingSaving}
        currentThinkingValue={currentThinkingValue}
        handleThinkingChange={(value) => void handleThinkingChange(value)}
        defaultThinkingLevel={defaultThinkingLevel}
        contextChipLabel={contextChipLabel}
        chatContextPercent={chatContextPercent}
        contextUsageDescription={contextUsageDescription}
        effectiveModelMeta={effectiveModelMeta}
        activeConversation={activeConversation}
        selectedId={selectedId}
        messages={messages}
        compacting={compacting}
        handleCompactContext={() => void handleCompactContext()}
        contextStatus={contextStatus}
      />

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

      {autoApproveConfirmOpen ? (
        <InlineConfirm
          message="Turn on auto-approval for this chat? Some note and memory proposals save automatically. Deletions, merges, sensitive content, web search, and links still need review. Automatic saves appear in Settings > Audit log."
          confirmLabel="Turn on"
          onConfirm={async () => {
            setAutoApproveConfirmOpen(false);
            await setAutoApprovePreference(true);
          }}
          onCancel={() => setAutoApproveConfirmOpen(false)}
        />
      ) : null}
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
      {incognitoBlocker.state === "blocked" ? (
        <InlineConfirm
          message="Leave this incognito chat? It will end and will not be saved."
          confirmLabel="Leave and end chat"
          onConfirm={() => incognitoBlocker.proceed()}
          onCancel={() => incognitoBlocker.reset()}
        />
      ) : null}
    </section>
  );
}
