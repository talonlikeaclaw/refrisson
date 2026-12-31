import type { Conversation } from "@refrisson/shared";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../lib/apiClient";
import { sortConversations } from "../../lib/chat";
import { isAbortError, messageFromCause } from "../../lib/chatErrors";
import {
  deleteArchivedConversations,
  deleteConversation,
  listConversations,
  updateConversation,
} from "../../lib/conversationApi";
import {
  clearChatDraft,
  clearLastConversation,
  readLastConversationId,
} from "../../lib/preferences";
import { redirectIfUnauthorized } from "../../lib/requestValidation";

export interface UseChatHistoryParams {
  accountId: string;
  activeConversationId: string | null;
  selectedId: string | null;
  online: boolean;
  onActiveConversationChanged: (conversation: Conversation) => void;
  onSelectedDeleted: () => void;
}

export function useChatHistory(params: UseChatHistoryParams) {
  const {
    accountId,
    activeConversationId,
    online,
    onActiveConversationChanged,
    onSelectedDeleted,
    selectedId,
  } = params;
  const previousOnlineRef = useRef(online);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [historyQuery, setHistoryQuery] = useState("");
  const [archivedView, setArchivedView] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyMoreError, setHistoryMoreError] = useState<string | null>(null);
  const [historyNextCursor, setHistoryNextCursor] = useState<string | null>(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const loadMoreGenerationRef = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: historyRefreshKey reloads history after mutations.
  useEffect(() => {
    const controller = new AbortController();
      const generationAtSchedule = loadMoreGenerationRef.current;
    const timer = window.setTimeout(() => {
      if (loadMoreGenerationRef.current !== generationAtSchedule) return;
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
            redirectIfUnauthorized(cause);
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
  async function loadMoreHistory() {
    if (!historyNextCursor || historyLoading) return;
    loadMoreGenerationRef.current += 1;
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
        redirectIfUnauthorized(cause);
        return;
      }
      setHistoryMoreError(messageFromCause(cause, "Could not load more conversations."));
    } finally {
      setHistoryLoading(false);
    }
  }
  async function handleRename(id: string, title: string) {
    try {
      const updated = await updateConversation(id, { title });
      setConversations((current) =>
        sortConversations(current.map((item) => (item.id === id ? updated : item))),
      );
      if (activeConversationId === id) onActiveConversationChanged(updated);
      setHistoryError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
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
      if (activeConversationId === updated.id) onActiveConversationChanged(updated);
      setHistoryError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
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
      if (activeConversationId === updated.id) onActiveConversationChanged(updated);
      setHistoryRefreshKey((current) => current + 1);
      setHistoryError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        redirectIfUnauthorized(cause);
        return;
      }
      setHistoryError(messageFromCause(cause, "Could not update this conversation."));
    }
  }

  function applyConversationDeletion(ids: readonly string[]) {
    const deleted = new Set(ids);
    for (const id of deleted) clearChatDraft(accountId, id);
    const lastConversationId = readLastConversationId(accountId);
    if (lastConversationId && deleted.has(lastConversationId)) clearLastConversation(accountId);
    setConversations((current) => current.filter((item) => !deleted.has(item.id)));
    if (selectedId && deleted.has(selectedId)) {
      onSelectedDeleted();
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
        redirectIfUnauthorized(cause);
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
        redirectIfUnauthorized(cause);
        throw new Error("Sign in to continue.");
      }
      throw new Error(messageFromCause(cause, "Could not delete archived chats."));
    }
  }

  return {
    historyOpen,
    setHistoryOpen,
    conversations,
    setConversations,
    historyQuery,
    setHistoryQuery,
    archivedView,
    setArchivedView,
    historyLoading,
    historyError,
    setHistoryError,
    historyMoreError,
    historyNextCursor,
    setHistoryRefreshKey,
    setHistoryLoading,
    loadMoreHistory,
    handleRename,
    handleTogglePin,
    handleToggleArchive,
    handleDelete,
    handleDeleteArchived,
  };
}
