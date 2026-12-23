import type {
  Conversation,
  MemoryEntry,
  MemoryProposal,
  MessageFeedback,
  Note,
  NoteDraftResponse,
  NoteProposal,
} from "@refrisson/shared";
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
import { InstallHint } from "../components/InstallHint";
import {
  LiquidButton,
  LiquidButtonGroup,
  LiquidButtonGroupItem,
  LiquidCard,
} from "../components/LiquidControls";
import { SunlitCarafe } from "../components/SunlitCarafe";
import { useAppRefreshSignal } from "../lib/appRefresh";
import {
  formatMessageTimestamp,
  formatModelLabel,
  sortConversations,
  toUiMessage,
  type UiMessage,
} from "../lib/chat";
import { isNearThreadBottom, nextThreadFollowState, scrollTopForBottom } from "../lib/chatScroll";
import {
  ApiError,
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
  listPendingNoteProposals,
} from "../lib/notesApi";
import { useOnlineStatus } from "../lib/online";
import { readComposerCollapsed, saveComposerCollapsed } from "../lib/preferences";
import { getSettings, listProviderCredentials } from "../lib/settingsApi";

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

function isAbortError(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === "AbortError";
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

  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [messageCursor, setMessageCursor] = useState<string | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<"idle" | "streaming">("idle");
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [error, setError] = useState<ChatError | null>(null);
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
  const [composerCollapsed, setComposerCollapsed] = useState(readComposerCollapsed);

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
  const latestModel =
    [...visibleMessages].reverse().find((message) => message.role === "assistant" && message.model)
      ?.model ?? null;
  const lastAssistantId =
    [...visibleMessages].reverse().find((message) => message.role === "assistant")?.id ?? null;
  const hasMessages = visibleMessages.length > 0;
  const emptyChat = !hasMessages && !selectionLoading;

  function resetThreadFollow() {
    stickToBottomRef.current = true;
    lastThreadScrollTopRef.current = 0;
    setShowLatest(false);
  }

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

    if (selectedId === streamConversationRef.current) {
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
    setInput("");
    setMessages([]);
    setMessageCursor(null);
    setActiveConversation(null);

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
        setMessages(await withPendingProposals(page.messages.map(toUiMessage), controller.signal));
        setMessageCursor(page.nextCursor);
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
        if (!controller.signal.aborted) setTimeZone(response.settings.timezone);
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
      const [{ proposals }, { proposals: noteProposals }] = await Promise.all([
        listPendingMemoryProposals(signal),
        listPendingNoteProposals(signal),
      ]);
      if (proposals.length === 0 && noteProposals.length === 0) return list;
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
      return list.map((message) => {
        const found = bySource.get(message.id);
        const foundNotes = noteBySource.get(message.id);
        if (!found && !foundNotes) return message;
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
        };
      });
    } catch {
      return list;
    }
  }

  async function reloadMessages(conversationId: string) {
    try {
      const [page, conversation] = await Promise.all([
        listMessages(conversationId, { limit: 100 }),
        getConversation(conversationId).catch(() => null),
      ]);
      if (
        selectedIdRef.current !== conversationId &&
        streamConversationRef.current !== conversationId
      ) {
        return;
      }
      setMessages((current) => {
        const citations = new Map(current.map((message) => [message.id, message.citations]));
        const tools = new Map(current.map((message) => [message.id, message.tools]));
        const proposals = new Map(current.map((message) => [message.id, message.proposals]));
        const noteProposals = new Map(
          current.map((message) => [message.id, message.noteProposals]),
        );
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

  async function runTurn(request: TurnRequest) {
    const controller = new AbortController();
    abortRef.current = controller;
    let assistantId = request.assistantId;
    let accepted = false;
    setStatus("streaming");
    resetThreadFollow();
    setStreamingId(assistantId);
    setError(null);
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
      onEvent: (event) => {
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
              message.id === assistantId &&
              !message.proposals.some((p) => p.id === event.proposal.id)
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
      },
    };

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
          setInput((current) => (current.length > 0 ? current : (request.content ?? "")));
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
        if (replyError.code === "CREDENTIAL_REQUIRED") setProviderConfigured(false);
        setError(replyError);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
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
      try {
        const created = await createConversation({ incognito: incognitoMode });
        conversationId = created.id;
        streamConversationRef.current = conversationId;
        selectedIdRef.current = conversationId;
        setActiveConversation(created);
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
        setInput(text);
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
    setInput("");
    void submitSend(text, undefined, undefined, searchEnabled);
  }

  function handleRetryFailedSend() {
    const pending = pendingSend;
    if (!pending || status === "streaming" || !online) return;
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
    if (!selectedId) {
      abortRef.current?.abort();
      setStatus("idle");
      return;
    }
    try {
      const result = await stopConversation(selectedId);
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
    setIncognitoMode(false);
    setEphemeralConversationId(null);
    setActiveConversation(null);
    setMessages([]);
    setMessageCursor(null);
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
    resetThreadFollow();
    setSearchParams({});
    setIncognitoMode(true);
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
    setInput("");
    setMessages([]);
    setMessageCursor(null);
    setActiveConversation(null);
    setIncognitoMode(false);
    setEphemeralConversationId(null);
    resetThreadFollow();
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
      setConversations((current) => current.filter((item) => item.id !== id));
      if (selectedId === id) {
        setMessages([]);
        setMessageCursor(null);
        setActiveConversation(null);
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
  ): Promise<Note> {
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
    _message: UiMessage,
    input: { title: string; body: string; tags: string[] },
  ): Promise<Note> {
    try {
      return await createNote({ ...input, epistemic: null });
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
  const composerNote = searchEnabled
    ? incognitoActive
      ? "Incognito + web search: context off."
      : "Web search pauses saved context."
    : incognitoActive
      ? "Incognito skips memory and notes."
      : "Notes and memory when relevant.";

  return (
    <section className={`chat-page${emptyChat ? " chat-page--empty" : ""}`} aria-label="Chat">
      <div className="chat-toolbar">
        <div className="chat-toolbar__inner">
          <LiquidButtonGroup aria-label="Chat actions" size="lg" tone="clear" tint={0.52} blur={5}>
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
            {status === "streaming" ? "Assistant is replying." : ""}
          </div>
        </div>
      </div>

      {error ? (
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
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder="Ask anything"
              rows={1}
              maxLength={20000}
              disabled={!online || selectionLoading}
            />
            <LiquidButton
              className={`composer__toggle${
                composerCollapsed && (searchEnabled || incognitoActive) ? " is-active" : ""
              }`}
              aria-label={composerCollapsed ? "Show chat tools" : "Hide chat tools"}
              aria-expanded={!composerCollapsed}
              aria-controls="composer-extra"
              icon={<ChevronIcon />}
              iconOnly
              size="lg"
              title={
                composerCollapsed
                  ? searchEnabled || incognitoActive
                    ? "Show chat tools (a tool is active)"
                    : "Show chat tools"
                  : "Hide chat tools"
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
                size="lg"
                type="button"
              />
            ) : (
              <LiquidButton
                aria-label="Send message"
                disabled={input.trim().length === 0 || composerDisabled}
                icon={<SendIcon />}
                iconOnly
                size="lg"
                type="submit"
              />
            )}
          </div>
          <div className="composer__extra" id="composer-extra">
            <div className="composer__tools">
              <LiquidButtonGroup aria-label="Chat tools" size="lg" tone="surface">
                <LiquidButtonGroupItem
                  aria-label="Web search"
                  aria-pressed={searchEnabled}
                  className={`composer-tool composer-tool--search${searchEnabled ? " is-active" : ""}`}
                  disabled={composerDisabled}
                  onClick={() => setSearchEnabled((current) => !current)}
                >
                  <SearchIcon />
                  <span>Web search</span>
                  <span className="search-toggle__state" aria-hidden="true">
                    {searchEnabled ? "On" : "Off"}
                  </span>
                </LiquidButtonGroupItem>
                <LiquidButtonGroupItem
                  aria-label="Incognito chat"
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
              <p className="composer__note" role="status">
                {composerNote}
              </p>
              <span
                className="model-chip"
                title={latestModel ? `Model: ${formatModelLabel(latestModel)}` : "Default model"}
              >
                {formatModelLabel(latestModel)}
              </span>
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
