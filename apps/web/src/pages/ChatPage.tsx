import type {
  ChatStreamEvent,
  Conversation,
  ConversationMode,
  MemoryEntry,
  MemoryProposal,
  MessageFeedback,
  ModelProvider,
  ModelSelection,
  Note,
  NoteDraftResponse,
  NoteProposal,
  NoteSummary,
  RoleModelSettings,
  ThinkingLevel,
  WorkspaceApproval,
} from "@refrisson/shared";
import { type ComposerControls, DEFAULT_COMPOSER_CONTROLS } from "@refrisson/shared";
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
  ExternalLinkIcon,
  HistoryIcon,
  IncognitoIcon,
  MemoryIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  StopIcon,
} from "../components/Icons";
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
import { SunlitCarafe } from "../components/SunlitCarafe";
import { useAppRefreshSignal } from "../lib/appRefresh";
import {
  CHAT_SCROLL_TO_EVENT,
  contextUsagePercent,
  conversationModeLabels,
  conversationModeToolSummaries,
  conversationModeValues,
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
import { isNearThreadBottom, nextThreadFollowState, scrollTopForBottom } from "../lib/chatScroll";
import {
  ApiError,
  attachConversationStream,
  compactConversation,
  createConversation,
  createIdempotencyKey,
  deleteConversation,
  editMessage,
  getConversation,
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
  listPendingMemoryProposals,
  proposeMemory,
} from "../lib/memoryApi";
import {
  acceptNoteProposal,
  createNote,
  dismissNoteProposal,
  draftNote,
  listNotes,
  listPendingNoteProposals,
} from "../lib/notesApi";
import { useOnlineStatus, waitForOnline } from "../lib/online";
import {
  clearChatDraft,
  clearLastConversation,
  readChatDraft,
  readComposerCollapsed,
  readFavoriteModels,
  readLastConversationId,
  saveChatDraft,
  saveComposerCollapsed,
  saveLastConversation,
} from "../lib/preferences";
import { getModelCatalog, getSettings, listProviderCredentials } from "../lib/settingsApi";
import {
  approveWorkspaceApproval,
  denyWorkspaceApproval,
  requestPasskeyStepUp,
} from "../lib/workspaceApi";

interface PendingSend {
  conversationId: string;
  content: string;
  idempotencyKey: string;
  search: boolean;
  fetch: boolean;
  memory: boolean;
}

interface TurnRequest {
  kind: "send" | "retry" | "edit";
  conversationId: string;
  idempotencyKey: string;
  assistantId: string;
  search: boolean;
  fetch: boolean;
  memory: boolean;
  userId?: string;
  content?: string;
  messageId?: string;
}

function isAbortError(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === "AbortError";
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

interface ChatError {
  message: string;
  code?: string;
}

function messageFromCause(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError || cause instanceof Error) {
    return cause.message;
  }
  return fallback;
}

function chatErrorFromCause(cause: unknown, fallback: string): ChatError {
  return {
    message: messageFromCause(cause, fallback),
    code: cause instanceof ApiError ? cause.code : undefined,
  };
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
  const [workspaceApprovals, setWorkspaceApprovals] = useState<WorkspaceApproval[]>([]);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [providerConfigured, setProviderConfigured] = useState<boolean | null>(null);
  const [providerReloadKey, setProviderReloadKey] = useState(0);
  const [timeZone, setTimeZone] = useState<string>(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );
  const [pendingSend, setPendingSend] = useState<PendingSend | null>(null);
  const [messageErrors, setMessageErrors] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [searchEnabled, setSearchEnabled] = useState(false);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [fetchEnabled, setFetchEnabled] = useState(true);
  const [composerControls, setComposerControls] =
    useState<ComposerControls>(DEFAULT_COMPOSER_CONTROLS);
  const [newChatMode, setNewChatMode] = useState<ConversationMode>("act");
  const [modeSaving, setModeSaving] = useState(false);
  const [composerCollapsed, setComposerCollapsed] = useState(readComposerCollapsed);
  const [defaultModel, setDefaultModel] = useState<ModelSelection | null>(null);
  const [defaultThinkingLevel, setDefaultThinkingLevel] = useState<ThinkingLevel | null>(null);
  const [roleModels, setRoleModels] = useState<RoleModelSettings | null>(null);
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
  const [historyNextCursor, setHistoryNextCursor] = useState<string | null>(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [conversationReloadKey, setConversationReloadKey] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);

  const threadRef = useRef<HTMLDivElement>(null);
  const threadContentRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const lastThreadScrollTopRef = useRef(0);
  const [showLatest, setShowLatest] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const streamConversationRef = useRef<string | null>(null);
  const loadRequestRef = useRef(0);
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
  const activeMode: ConversationMode =
    activeConversation?.mode ?? (selectedId === null ? newChatMode : "act");
  const activeModeLabel = conversationModeLabels[activeMode];
  const activeRole = activeMode === "plan" ? "planning" : "chat";
  const activeRoleLabel = activeRole === "planning" ? "Planning" : "Chat";
  const activeRoleModel = roleModels?.[activeRole];
  const roleModelSelection: ModelSelection | null =
    activeRoleModel?.provider && activeRoleModel.model
      ? { provider: activeRoleModel.provider, model: activeRoleModel.model }
      : null;
  const roleDefaultModel = roleModelSelection ?? defaultModel;
  const roleThinkingLevel = activeRoleModel?.thinkingLevel ?? defaultThinkingLevel;
  const selectedModel = activeConversation ? conversationModel : newChatModel;
  const effectiveModel = selectedModel ?? roleDefaultModel;
  const selectedThinkingLevel = activeConversation
    ? activeConversation.thinkingLevel
    : newChatThinkingLevel;
  const effectiveThinkingLevel = selectedThinkingLevel ?? roleThinkingLevel;
  const currentThinkingValue = selectedThinkingLevel ?? "default";
  const modelSourceLabel = selectedModel
    ? "Conversation override"
    : roleModelSelection
      ? `${activeRoleLabel} role`
      : "Account default";
  const thinkingSourceLabel = selectedThinkingLevel
    ? "Conversation override"
    : activeRoleModel?.thinkingLevel
      ? `${activeRoleLabel} role`
      : "Account default";
  const effectiveSearchEnabled = searchEnabled && activeMode !== "chat";
  const detailedComposerControls = composerControls === "detailed";
  const effectiveMemoryEnabled =
    !incognitoActive && (detailedComposerControls ? memoryEnabled : true);
  const effectiveWebFetchEnabled = detailedComposerControls ? fetchEnabled : true;
  const memoryOff = !incognitoActive && !effectiveMemoryEnabled;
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
  const roleDefaultModelMeta = roleDefaultModel
    ? (modelMenuOptions.find(
        (entry) =>
          entry.provider.provider === roleDefaultModel.provider &&
          entry.model.id === roleDefaultModel.model,
      )?.model ?? null)
    : null;
  const chatContextTokens = activeConversation ? activeConversation.contextTokens : 0;
  const chatContextWindow =
    activeConversation?.contextWindow ?? effectiveModelMeta?.contextWindow ?? null;
  const chatContextPercent = contextUsagePercent(chatContextTokens, chatContextWindow);
  const chatCompacted =
    activeConversation?.compacted === true && activeConversation.contextTokens === null;
  const contextChipLabel = chatCompacted
    ? "Compacted"
    : chatContextPercent !== null
      ? `${formatPercent(chatContextPercent)} ctx`
      : "ctx";
  const contextUsageDescription = chatCompacted
    ? "Earlier messages were compacted into a summary. Usage updates after the next reply."
    : chatContextWindow && chatContextTokens !== null
      ? `${formatTokenCount(chatContextTokens)} of ${formatTokenCount(chatContextWindow)} estimated context tokens used${
          chatContextPercent !== null ? ` (${formatPercent(chatContextPercent)})` : ""
        }.`
      : chatContextWindow
        ? `Context window ${formatTokenCount(chatContextWindow)} tokens. Usage appears after the first reply.`
        : "Context metadata is not available for this custom endpoint.";
  const lastAssistantId =
    [...visibleMessages].reverse().find((message) => message.role === "assistant")?.id ?? null;
  const hasMessages = visibleMessages.length > 0;
  const emptyChat = !hasMessages && !selectionLoading;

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
    const handleScrollRequest = (event: Event) => {
      const element = (event as CustomEvent<{ element?: unknown }>).detail?.element;
      if (!(element instanceof HTMLElement)) return;
      stickToBottomRef.current = false;
      setShowLatest(true);
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      element.scrollIntoView({
        block: "start",
        behavior: reduceMotion ? "auto" : "smooth",
      });
    };
    window.addEventListener(CHAT_SCROLL_TO_EVENT, handleScrollRequest);
    return () => window.removeEventListener(CHAT_SCROLL_TO_EVENT, handleScrollRequest);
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
      incognito: incognitoActive,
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
    setShowLatest(false);
    const thread = threadRef.current;
    if (thread) scrollThreadToBottom(thread, lastThreadScrollTopRef);
  }

  useEffect(() => {
    const thread = threadRef.current;
    const content = threadContentRef.current;
    if (!thread || !content) return undefined;
    const pin = () => {
      if (!stickToBottomRef.current || !hasMessages) return;
      scrollThreadToBottom(thread, lastThreadScrollTopRef);
    };
    const observer = new ResizeObserver(pin);
    observer.observe(content);
    observer.observe(thread);
    return () => observer.disconnect();
  }, [hasMessages]);

  useEffect(() => {
    if (!targetMessageId || visibleMessages.length === 0) return;
    stickToBottomRef.current = false;
    setShowLatest(true);
    const frame = window.requestAnimationFrame(() => {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById(`message-${targetMessageId}`)?.scrollIntoView({
        block: "center",
        behavior: reduceMotion ? "auto" : "smooth",
      });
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
    stickToBottomRef.current = true;
    lastThreadScrollTopRef.current = 0;
    setShowLatest(false);
    setEditingId(null);
    setEditDraft("");
    setError(null);
    setLoadFailed(false);
    setPendingSend(null);
    setMessageErrors({});
    setReconnecting(false);
    setInput(readChatDraft(selectedId));
    setMessages([]);
    setMessageCursor(null);
    setActiveConversation(null);
    setContextStatus(null);
    setNewChatMode("act");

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
      .then(async ([conversation, page]) => {
        if (controller.signal.aborted || loadRequestRef.current !== requestToken) return;
        setLoadFailed(false);
        setActiveConversation(conversation);
        setIncognitoMode(conversation.incognito);
        if (conversation.incognito) {
          clearChatDraft(selectedId);
          setInput("");
        }
        const loaded = await withPendingProposals(
          page.messages.map(toUiMessage),
          controller.signal,
        );
        if (controller.signal.aborted || loadRequestRef.current !== requestToken) return;
        setMessages(loaded);
        setMessageCursor(page.nextCursor);
        const activeReply = [...loaded]
          .reverse()
          .find((message) => message.role === "assistant" && message.status === "streaming");
        if (activeReply) {
          void attachToActiveStream(selectedId, activeReply.id);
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
    };
  }, [selectedId, conversationReloadKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: providerReloadKey refreshes provider readiness.
  useEffect(() => {
    const controller = new AbortController();
    listProviderCredentials(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setProviderConfigured(response.credentials.length > 0);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted && cause instanceof ApiError && cause.status === 401) {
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
        setRoleModels(response.settings.roleModels);
        setComposerControls(response.settings.composerControls);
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
  }, [providerReloadKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: historyRefreshKey reloads history after mutations.
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setHistoryLoading(true);
      setHistoryError(null);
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
    if (refreshSignal === 0) return;
    const conversationId = selectedIdRef.current;
    setProviderReloadKey((current) => current + 1);
    if (!conversationId) {
      setHistoryRefreshKey((current) => current + 1);
      return;
    }
    if (statusRef.current !== "streaming") void reloadMessagesRef.current?.(conversationId);
  }, [refreshSignal]);

  async function loadMoreHistory() {
    if (!historyNextCursor || historyLoading) return;
    setHistoryLoading(true);
    setHistoryError(null);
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
      setHistoryError(messageFromCause(cause, "Could not load more conversations."));
    } finally {
      setHistoryLoading(false);
    }
  }

  async function loadOlderMessages() {
    if (!selectedId || !messageCursor || loadingMessages) return;
    setLoadingMessages(true);
    try {
      const page = await listMessages(selectedId, { cursor: messageCursor, limit: 100 });
      const older = await withPendingProposals(page.messages.map(toUiMessage));
      setMessages((current) => [...older, ...current]);
      setMessageCursor(page.nextCursor);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setError(chatErrorFromCause(cause, "Could not load older messages."));
    } finally {
      setLoadingMessages(false);
    }
  }

  async function withPendingProposals(
    list: UiMessage[],
    signal?: AbortSignal,
  ): Promise<UiMessage[]> {
    try {
      const [{ proposals }, { proposals: noteProposals }, { notes }] = await Promise.all([
        listPendingMemoryProposals(signal),
        listPendingNoteProposals(signal),
        listNotes("", null, null, signal),
      ]);
      const bySource = new Map<string, MemoryProposal[]>();
      for (const proposal of proposals) {
        if (!proposal.sourceMessageId) continue;
        const group = bySource.get(proposal.sourceMessageId) ?? [];
        group.push(proposal);
        bySource.set(proposal.sourceMessageId, group);
      }
      const noteBySource = new Map<string, NoteProposal[]>();
      for (const proposal of noteProposals) {
        if (!proposal.sourceMessageId) continue;
        const group = noteBySource.get(proposal.sourceMessageId) ?? [];
        group.push(proposal);
        noteBySource.set(proposal.sourceMessageId, group);
      }
      const savedNoteBySource = new Map<string, NoteSummary>();
      for (const note of notes) {
        if (note.sourceMessageId) savedNoteBySource.set(note.sourceMessageId, note);
      }
      if (proposals.length === 0 && noteProposals.length === 0 && savedNoteBySource.size === 0) {
        return list;
      }
      return list.map((message) => {
        const found = bySource.get(message.id);
        const foundNotes = noteBySource.get(message.id);
        const savedNote = savedNoteBySource.get(message.id);
        if (!found && !foundNotes && !savedNote) return message;
        return {
          ...message,
          proposals: found
            ? [...message.proposals.filter((p) => !found.some((f) => f.id === p.id)), ...found]
            : message.proposals,
          noteProposals: foundNotes
            ? [
                ...message.noteProposals.filter((p) => !foundNotes.some((f) => f.id === p.id)),
                ...foundNotes,
              ]
            : message.noteProposals,
          savedNote: savedNote ?? message.savedNote ?? null,
        };
      });
    } catch {
      return list;
    }
  }

  async function reloadMessages(conversationId: string) {
    try {
      const [page, conversation, notePage] = await Promise.all([
        listMessages(conversationId, { limit: 100 }),
        getConversation(conversationId).catch(() => null),
        listNotes().catch(() => null),
      ]);
      if (
        selectedIdRef.current !== conversationId &&
        streamConversationRef.current !== conversationId
      ) {
        return;
      }
      const noteBySource = new Map<string, NoteSummary>();
      for (const note of notePage?.notes ?? []) {
        if (note.sourceMessageId) noteBySource.set(note.sourceMessageId, note);
      }
      setMessages((current) => {
        const citations = new Map(current.map((message) => [message.id, message.citations]));
        const tools = new Map(current.map((message) => [message.id, message.tools]));
        const proposals = new Map(current.map((message) => [message.id, message.proposals]));
        const noteProposals = new Map(
          current.map((message) => [message.id, message.noteProposals]),
        );
        const savedNotes = new Map(current.map((message) => [message.id, message.savedNote]));
        return page.messages.map(toUiMessage).map((message) => {
          const live = citations.get(message.id);
          const liveTools = tools.get(message.id);
          const liveProposals = proposals.get(message.id);
          const liveNoteProposals = noteProposals.get(message.id);
          return {
            ...message,
            citations: live && live.length > 0 ? live : message.citations,
            tools: liveTools && liveTools.length > 0 ? liveTools : message.tools,
            proposals:
              liveProposals && liveProposals.length > 0 ? liveProposals : message.proposals,
            noteProposals:
              liveNoteProposals && liveNoteProposals.length > 0
                ? liveNoteProposals
                : message.noteProposals,
            savedNote: noteBySource.get(message.id) ?? savedNotes.get(message.id) ?? null,
          };
        });
      });
      setMessageCursor(page.nextCursor);
      if (conversation) setActiveConversation(conversation);
      setHistoryRefreshKey((current) => current + 1);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!isAbortError(cause)) {
        setError(chatErrorFromCause(cause, "Could not refresh messages."));
      }
    }
  }

  reloadMessagesRef.current = reloadMessages;

  function handleStreamEvent(
    event: ChatStreamEvent,
    assistantId: string,
    conversationId: string,
  ): void {
    if (event.type === "message.delta") {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId
            ? { ...message, content: message.content + event.delta, status: "streaming" }
            : message,
        ),
      );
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
                },
              ],
            };
          }
          return {
            ...message,
            tools: message.tools.map((tool) =>
              tool.toolCallId === event.toolCallId
                ? { ...tool, status, output: event.output }
                : tool,
            ),
          };
        }),
      );
    } else if (event.type === "memory.proposed") {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId && !message.proposals.some((p) => p.id === event.proposal.id)
            ? { ...message, proposals: [...message.proposals, event.proposal] }
            : message,
        ),
      );
    } else if (event.type === "note.proposed") {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId &&
          !message.noteProposals.some((p) => p.id === event.proposal.id)
            ? { ...message, noteProposals: [...message.noteProposals, event.proposal] }
            : message,
        ),
      );
    } else if (event.type === "workspace.approval") {
      setApprovalError(null);
      setWorkspaceApprovals((current) => [
        ...current.filter((approval) => approval.id !== event.approval.id),
        event.approval,
      ]);
    } else if (event.type === "workspace.approval.resolved") {
      setWorkspaceApprovals((current) =>
        current.filter((approval) => approval.id !== event.approvalId),
      );
    } else if (event.type === "done") {
      setWorkspaceApprovals([]);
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
    }
  }

  async function attachToActiveStream(conversationId: string, assistantId: string) {
    if (selectedIdRef.current !== conversationId) return;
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
        try {
          await attachConversationStream(conversationId, {
            signal: controller.signal,
            onEvent: (event) => handleStreamEvent(event, assistantId, conversationId),
          });
          if (
            selectedIdRef.current === conversationId ||
            streamConversationRef.current === conversationId
          ) {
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
      setReconnecting(false);
    } catch (cause) {
      if (isAbortError(cause)) {
        if (
          selectedIdRef.current === conversationId ||
          streamConversationRef.current === conversationId
        ) {
          await reloadMessages(conversationId);
        }
      } else if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      } else {
        if (
          selectedIdRef.current === conversationId ||
          streamConversationRef.current === conversationId
        ) {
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
      fetch: request.fetch,
      memory: request.memory,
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
      setReconnecting(false);
      if (
        selectedIdRef.current === request.conversationId ||
        streamConversationRef.current === request.conversationId
      ) {
        await reloadMessages(request.conversationId);
      }
    } catch (cause) {
      if (isAbortError(cause)) {
        if (
          accepted &&
          (selectedIdRef.current === request.conversationId ||
            streamConversationRef.current === request.conversationId)
        ) {
          await reloadMessages(request.conversationId);
        }
      } else if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      } else {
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
            fetch: request.fetch,
            memory: request.memory,
          });
        } else {
          await reloadMessages(request.conversationId);
        }
        const replyError = chatErrorFromCause(cause, "The reply failed. Try again.");
        if (replyError.code === "CREDENTIAL_REQUIRED") setProviderConfigured(false);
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
    search: boolean = effectiveSearchEnabled,
    fetch: boolean = effectiveWebFetchEnabled,
    memory: boolean = effectiveMemoryEnabled,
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
      const pendingMode = newChatMode;
      try {
        const created = await createConversation({
          incognito: incognitoMode,
          mode: pendingMode,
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
        mode: null,
        thinkingLevel: null,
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
        mode: activeMode,
        thinkingLevel: null,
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
      fetch,
      memory,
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
    void submitSend(
      text,
      undefined,
      undefined,
      effectiveSearchEnabled,
      effectiveWebFetchEnabled,
      effectiveMemoryEnabled,
    );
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
      pending.fetch,
      pending.memory,
    );
  }

  async function handleApproveWorkspaceApproval(approval: WorkspaceApproval): Promise<void> {
    setApprovalBusyId(approval.id);
    setApprovalError(null);
    try {
      await requestPasskeyStepUp();
      await approveWorkspaceApproval(approval.id);
      setWorkspaceApprovals((current) => current.filter((item) => item.id !== approval.id));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setApprovalError(messageFromCause(cause, "Could not approve this workspace action."));
    } finally {
      setApprovalBusyId(null);
    }
  }

  async function handleDenyWorkspaceApproval(approval: WorkspaceApproval): Promise<void> {
    setApprovalBusyId(approval.id);
    setApprovalError(null);
    try {
      await denyWorkspaceApproval(approval.id);
      setWorkspaceApprovals((current) => current.filter((item) => item.id !== approval.id));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setApprovalError(messageFromCause(cause, "Could not deny this workspace action."));
    } finally {
      setApprovalBusyId(null);
    }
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
              mode: activeMode,
              model: null,
              thinkingLevel: null,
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
      search: effectiveSearchEnabled,
      fetch: effectiveWebFetchEnabled,
      memory: effectiveMemoryEnabled,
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
      mode: activeMode,
      thinkingLevel: null,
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
      search: effectiveSearchEnabled,
      fetch: effectiveWebFetchEnabled,
      memory: effectiveMemoryEnabled,
      assistantId,
    });
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (status !== "streaming") {
        event.currentTarget.form?.requestSubmit();
      }
    }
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
    setWorkspaceApprovals([]);
    setApprovalError(null);
    setIncognitoMode(false);
    setEphemeralConversationId(null);
    setActiveConversation(null);
    setMessages([]);
    setMessageCursor(null);
    setInput(readChatDraft(null));
    setNewChatMode("act");
    setFetchEnabled(true);
    setMemoryEnabled(true);
    resetThreadFollow();
  }

  async function handleToggleIncognito(): Promise<void> {
    if (status === "streaming") return;
    if (incognitoActive) {
      const id = ephemeralConversationId;
      clearIncognitoChat();
      await discardEphemeralConversation(id);
      return;
    }
    setHistoryOpen(false);
    setError(null);
    setPendingSend(null);
    setEditingId(null);
    setInput("");
    setMessages([]);
    setMessageCursor(null);
    setActiveConversation(null);
    setEphemeralConversationId(null);
    setNewChatModel(null);
    setNewChatThinkingLevel(null);
    setNewChatMode("private");
    setFetchEnabled(true);
    setMemoryEnabled(true);
    resetThreadFollow();
    persistLastChatRef.current = false;
    clearLastConversation();
    setSearchParams({});
    setIncognitoMode(true);
  }

  async function handleModeChange(mode: ConversationMode) {
    if (status === "streaming" || modeSaving || selectionLoading || selectionUnavailable) return;
    if (!conversationModeValues.includes(mode)) return;
    if (selectedId === null) {
      setNewChatMode(mode);
      return;
    }
    if (activeConversation?.mode === mode) return;
    const conversationId = selectedId;
    setError(null);
    setModeSaving(true);
    try {
      const updated = await updateConversation(conversationId, { mode });
      setActiveConversation((current) => (current?.id === updated.id ? updated : current));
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
      setError(chatErrorFromCause(cause, "Could not change the mode for this conversation."));
    } finally {
      setModeSaving(false);
    }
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
        chatErrorFromCause(cause, "Could not change the thinking level for this conversation."),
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
      setContextStatus(result.message);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setError(chatErrorFromCause(cause, "Could not compact this conversation."));
    } finally {
      setCompacting(false);
    }
  }

  function handleSelectConversation(id: string) {
    if (status === "streaming") return;
    const ephemeralId = ephemeralConversationId;
    setHistoryOpen(false);
    setWorkspaceApprovals([]);
    setApprovalError(null);
    setError(null);
    setPendingSend(null);
    setEditingId(null);
    setIncognitoMode(false);
    setEphemeralConversationId(null);
    setNewChatModel(null);
    setNewChatThinkingLevel(null);
    setNewChatMode("act");
    setFetchEnabled(true);
    setMemoryEnabled(true);
    resetThreadFollow();
    if (ephemeralId) void discardEphemeralConversation(ephemeralId);
    setSearchParams({ conversation: id });
  }

  function handleNewChat() {
    if (status === "streaming") return;
    const ephemeralId = ephemeralConversationId;
    setHistoryOpen(false);
    setWorkspaceApprovals([]);
    setApprovalError(null);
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
    setNewChatMode("act");
    setFetchEnabled(true);
    setMemoryEnabled(true);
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
        return;
      }
      setHistoryError(messageFromCause(cause, "Could not rename this conversation."));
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

  async function handleDelete(id: string) {
    try {
      await deleteConversation(id);
      clearChatDraft(id);
      setConversations((current) => current.filter((item) => item.id !== id));
      if (selectedId === id) {
        setMessages([]);
        setMessageCursor(null);
        setActiveConversation(null);
        setNewChatModel(null);
        setNewChatThinkingLevel(null);
        setNewChatMode("act");
        setInput(readChatDraft(null));
        persistLastChatRef.current = false;
        clearLastConversation();
        setSearchParams({});
      }
      setHistoryRefreshKey((current) => current + 1);
      setHistoryError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      setHistoryError(messageFromCause(cause, "Could not delete this conversation."));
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
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign("/sign-in");
      }
      throw new Error(messageFromCause(cause, "Could not dismiss this proposal."));
    }
  }

  function removeNoteProposal(messageId: string, proposalId: string) {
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
    input: { title: string; body: string; tags: string[] },
  ): Promise<Note | null> {
    try {
      const { note } = await acceptNoteProposal(proposal.id, input);
      removeNoteProposal(message.id, proposal.id);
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
      return await createNote({ ...input, epistemic: null, sourceMessageId: message.id });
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
            <button
              type="button"
              className="button button--quiet load-older"
              onClick={() => void loadOlderMessages()}
              disabled={loadingMessages}
            >
              {loadingMessages ? "Loading…" : "Load older messages"}
            </button>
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
                        {incognitoActive
                          ? "Web pages; saved context off."
                          : "Web pages; saved context paused."}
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
                          ? "On; memory, notes, history off."
                          : "Nothing saved or used."}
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
                        {incognitoActive ? "Off for this chat." : "Recalled when relevant; cited."}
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
                        <div className="user-bubble">
                          <p>{message.content}</p>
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
                    onAcceptProposal={handleAcceptProposal}
                    onDismissProposal={handleDismissProposal}
                    onAcceptNoteProposal={handleAcceptNoteProposal}
                    onDismissNoteProposal={handleDismissNoteProposal}
                    onDraftNote={canSaveNote ? handleDraftNote : undefined}
                    onSaveNote={canSaveNote ? handleSaveNote : undefined}
                  />
                </div>
              ),
            )
          )}

          {showLatest && hasMessages ? (
            <button type="button" className="latest-jump" onClick={scrollToLatest}>
              ↓ Latest
            </button>
          ) : null}

          <InstallHint />

          <div className="sr-only" role="status" aria-live="polite">
            {status === "streaming"
              ? reconnecting
                ? "Connection lost. Reconnecting."
                : "Assistant is replying."
              : ""}
          </div>
        </div>
      </div>

      {workspaceApprovals.length > 0 ? (
        <div className="chat-error-wrap">
          <section className="workspace-approval-stack" aria-label="Workspace approvals">
            <p className="workspace-approval-stack__title">Workspace approval required</p>
            {approvalError ? (
              <p className="form-error workspace-approval__error" role="alert">
                <AlertIcon />
                <span>{approvalError}</span>
              </p>
            ) : null}
            {workspaceApprovals.map((approval) => (
              <div key={approval.id} className="workspace-approval">
                <div className="workspace-approval__copy">
                  <strong>
                    {approval.kind === "grant"
                      ? "Allow workspace writes for this turn"
                      : approval.summary}
                  </strong>
                  {approval.targets.length > 0 ? (
                    <span className="workspace-approval__targets">
                      {approval.targets.join(", ")}
                    </span>
                  ) : null}
                  <span className="workspace-approval__hint">
                    Approve with your passkey. Expires{" "}
                    {new Date(approval.expiresAt).toLocaleTimeString()}.
                  </span>
                </div>
                <div className="workspace-approval__actions">
                  <button
                    type="button"
                    className="button button--primary button--compact"
                    onClick={() => void handleApproveWorkspaceApproval(approval)}
                    disabled={approvalBusyId !== null}
                  >
                    {approvalBusyId === approval.id ? "Waiting for passkey…" : "Approve"}
                  </button>
                  <button
                    type="button"
                    className="button button--quiet button--compact"
                    onClick={() => void handleDenyWorkspaceApproval(approval)}
                    disabled={approvalBusyId !== null}
                  >
                    Deny
                  </button>
                </div>
              </div>
            ))}
          </section>
        </div>
      ) : null}

      {reconnecting ? (
        <div className="chat-error-wrap">
          <div className="reconnect-banner" role="status" aria-live="polite">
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
                  to="/settings#provider-credentials"
                >
                  Configure provider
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
      ) : providerConfigured === false ? (
        <div className="chat-error-wrap">
          <div className="chat-onboarding" role="status">
            <p>
              <strong>Connect a model provider</strong>
              <span>Add a provider API key in Settings to start chatting.</span>
            </p>
            <Link
              className="button button--primary button--compact"
              to="/settings#provider-credentials"
            >
              Set up provider
            </Link>
          </div>
        </div>
      ) : null}

      <div className="composer-wrap">
        <form
          className={`composer${composerCollapsed ? " composer--collapsed" : ""}`}
          onSubmit={handleSubmit}
          aria-label="Message composer"
        >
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
            <LiquidButton
              className={`composer__toggle${
                composerCollapsed &&
                (searchEnabled || incognitoActive || activeMode !== "act" || memoryOff)
                  ? " is-active"
                  : ""
              }`}
              aria-label={composerCollapsed ? "Show chat settings" : "Hide chat settings"}
              aria-expanded={!composerCollapsed}
              aria-controls="composer-extra"
              icon={<ChevronIcon />}
              iconOnly
              size="md"
              title={
                composerCollapsed
                  ? activeMode !== "act"
                    ? `Show chat settings (${activeModeLabel} mode)`
                    : searchEnabled || incognitoActive || memoryOff
                      ? "Show chat settings (a tool is active or memory is off)"
                      : "Show chat settings"
                  : "Hide chat settings"
              }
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
          <div className="composer__extra" id="composer-extra">
            <div className="composer__mode">
              {incognitoActive ? (
                <fieldset className="mode-switch mode-switch--single" aria-label="Chat mode">
                  <span
                    className="mode-switch__option mode-switch__option--static"
                    data-mode="private"
                    data-selected="true"
                    aria-current="true"
                    title={`${conversationModeLabels.private}: ${conversationModeToolSummaries.private}`}
                  >
                    {conversationModeLabels.private}
                  </span>
                </fieldset>
              ) : (
                <fieldset className="mode-switch" aria-label="Chat mode">
                  {conversationModeValues.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={activeMode === mode}
                      aria-label={`${conversationModeLabels[mode]} mode. ${conversationModeToolSummaries[mode]}`}
                      title={`${conversationModeLabels[mode]}: ${conversationModeToolSummaries[mode]}`}
                      className="mode-switch__option"
                      data-mode={mode}
                      disabled={
                        status === "streaming" ||
                        modeSaving ||
                        selectionLoading ||
                        selectionUnavailable
                      }
                      onClick={() => {
                        if (activeMode !== mode) void handleModeChange(mode);
                      }}
                    >
                      {conversationModeLabels[mode]}
                    </button>
                  ))}
                </fieldset>
              )}
            </div>
            <div className="composer__tools">
              <LiquidButtonGroup aria-label="Chat tools" size="md" tone="surface">
                <LiquidButtonGroupItem
                  aria-label="Web search"
                  aria-pressed={effectiveSearchEnabled}
                  className={`composer-tool composer-tool--search${effectiveSearchEnabled ? " is-active" : ""}`}
                  disabled={composerDisabled || activeMode === "chat"}
                  title={
                    activeMode === "chat"
                      ? "Web search is unavailable in Chat mode"
                      : `${effectiveSearchEnabled ? "Turn off" : "Turn on"} web search`
                  }
                  onClick={() => setSearchEnabled((current) => !current)}
                >
                  <SearchIcon />
                  <span>Web search</span>
                </LiquidButtonGroupItem>
                {detailedComposerControls && effectiveSearchEnabled ? (
                  <LiquidButtonGroupItem
                    aria-label="Fetch pages"
                    aria-pressed={effectiveWebFetchEnabled}
                    className={`composer-tool composer-tool--fetch${effectiveWebFetchEnabled ? " is-active" : ""}`}
                    disabled={composerDisabled}
                    title={
                      effectiveWebFetchEnabled
                        ? "Turn off opening pages from search results this turn"
                        : "Turn on opening pages from search results this turn"
                    }
                    onClick={() => setFetchEnabled((current) => !current)}
                  >
                    <ExternalLinkIcon />
                  </LiquidButtonGroupItem>
                ) : null}
                {detailedComposerControls && !incognitoActive ? (
                  <LiquidButtonGroupItem
                    aria-label="Memory"
                    aria-pressed={effectiveMemoryEnabled}
                    className={`composer-tool composer-tool--memory${effectiveMemoryEnabled ? " is-active" : ""}`}
                    disabled={composerDisabled}
                    title={
                      effectiveMemoryEnabled
                        ? "Turn off saved memories for this turn"
                        : "Turn on saved memories for this turn"
                    }
                    onClick={() => setMemoryEnabled((current) => !current)}
                  >
                    <MemoryIcon />
                  </LiquidButtonGroupItem>
                ) : null}
                <LiquidButtonGroupItem
                  aria-label="Incognito chat"
                  aria-pressed={incognitoActive}
                  className={`composer-tool composer-tool--incognito${incognitoActive ? " is-active" : ""}`}
                  disabled={composerDisabled}
                  title={`${incognitoActive ? "Turn off" : "Turn on"} incognito chat`}
                  onClick={() => void handleToggleIncognito()}
                >
                  <IncognitoIcon />
                  <span>Incognito</span>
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
                      aria-label={`Change chat model, current model ${effectiveModelLabel} for ${activeModeLabel} mode`}
                      title={
                        effectiveModel
                          ? `Model: ${effectiveModel.provider}/${effectiveModel.model} · ${modelSourceLabel}`
                          : `Default model · ${modelSourceLabel}`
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
                              <span className="model-option__name">Mode default</span>
                              <span className="model-option__meta">
                                {roleDefaultModel
                                  ? `${roleModelSelection ? activeRoleLabel : "Account"} role · ${roleDefaultModel.provider}/${roleDefaultModel.model}`
                                  : "Uses the account default model"}
                                {roleDefaultModelMeta
                                  ? ` · ${formatModelOptionMeta(roleDefaultModelMeta)}`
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
                      aria-label={`Change thinking level, current level ${effectiveThinkingLabel} for ${activeModeLabel} mode`}
                      title={
                        effectiveThinkingLevel
                          ? `Thinking level: ${thinkingLevelLabels[effectiveThinkingLevel]} · ${thinkingSourceLabel}`
                          : `Thinking level: Auto · ${thinkingSourceLabel}`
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
                            <span className="model-option__name">Mode default</span>
                            <span className="model-option__meta">
                              {activeRoleModel?.thinkingLevel
                                ? `${activeRoleLabel} role · `
                                : "Account default · "}
                              {formatThinkingLevel(roleThinkingLevel)}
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
        onDelete={(id) => void handleDelete(id)}
      />
    </section>
  );
}
