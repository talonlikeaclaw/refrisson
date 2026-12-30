import type { Conversation } from "@refrisson/shared";
import type { FormEvent, KeyboardEvent, MouseEvent } from "react";
import { useEffect, useRef, useState } from "react";
import {
  AlertIcon,
  ArchiveIcon,
  CloseIcon,
  EditIcon,
  HistoryIcon,
  MoreIcon,
  PinIcon,
  PlusIcon,
  TrashIcon,
} from "./Icons";
import { InlineConfirm } from "./InlineConfirm";
import { LiquidTabs } from "./LiquidControls";
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from "./liquid-glass/glass-dropdown-menu";
import { GlassSearch } from "./liquid-glass/glass-search";

interface ConversationHistoryProps {
  open: boolean;
  onClose: () => void;
  activeId: string | null;
  conversations: Conversation[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  loadMoreError: string | null;
  query: string;
  onQueryChange: (query: string) => void;
  archivedView: boolean;
  onArchivedViewChange: (archived: boolean) => void;
  hasMore: boolean;
  onLoadMore: () => void;
  busy: boolean;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onRename: (id: string, title: string) => Promise<void> | void;
  onTogglePin: (conversation: Conversation) => void;
  onToggleArchive: (conversation: Conversation) => void;
  onDelete: (id: string) => Promise<void> | void;
  onDeleteArchived: () => Promise<void>;
}

function formatUpdated(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

export function ConversationHistory({
  open,
  onClose,
  activeId,
  conversations,
  loading,
  error,
  onRetry,
  loadMoreError,
  query,
  onQueryChange,
  archivedView,
  onArchivedViewChange,
  hasMore,
  onLoadMore,
  busy,
  onSelect,
  onNewChat,
  onRename,
  onTogglePin,
  onToggleArchive,
  onDelete,
  onDeleteArchived,
}: ConversationHistoryProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteArchived, setConfirmDeleteArchived] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      setRenamingId(null);
      setConfirmDeleteId(null);
      setConfirmDeleteArchived(false);
      setRenameError(null);
      setRenameSaving(false);
    }
  }, [open]);

  useEffect(() => {
    if (!renamingId) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingId]);

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "Escape") {
      if ((event.target as Element).closest?.('[role="alertdialog"]')) return;
      event.preventDefault();
      onClose();
    }
  }

  function startRename(conversation: Conversation) {
    setRenamingId(conversation.id);
    setRenameValue(conversation.title ?? "");
    setRenameError(null);
    setConfirmDeleteId(null);
  }

  function closeRename(id: string) {
    setRenamingId(null);
    setRenameError(null);
    window.requestAnimationFrame(() => {
      const trigger = dialogRef.current?.querySelector<HTMLButtonElement>(
        `[data-history-more="${CSS.escape(id)}"]`,
      );
      trigger?.focus();
    });
  }

  async function handleRenameSubmit(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const title = renameValue.trim();
    if (!title || renameSaving) return;
    setRenameSaving(true);
    setRenameError(null);
    try {
      await onRename(id, title);
      closeRename(id);
    } catch (cause) {
      setRenameError(
        cause instanceof Error ? cause.message : "Could not rename this conversation.",
      );
    } finally {
      setRenameSaving(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="history-dialog"
      aria-label="Conversation history"
      onClose={onClose}
      onClick={handleBackdropClick}
      onKeyDown={handleDialogKeyDown}
    >
      <div className="history-panel">
        <div className="history-head">
          <h2>History</h2>
          <div className="history-head__actions">
            <button
              type="button"
              className="button button--primary button--compact"
              disabled={busy}
              onClick={onNewChat}
            >
              <PlusIcon />
              <span>New chat</span>
            </button>
            <button type="button" className="icon-button icon-button--light" onClick={onClose}>
              <CloseIcon />
              <span className="sr-only">Close history</span>
            </button>
          </div>
        </div>

        <GlassSearch
          className="history-search-glass w-full"
          empty="No conversations match this search."
          label="Search conversations"
          layers={[
            {
              value: "conversations",
              label: "Conversations",
              icon: <HistoryIcon />,
              items: conversations.map((conversation) => ({
                value: conversation.id,
                label: conversation.title ?? "New chat",
                description: conversation.pinnedAt ? "Pinned" : undefined,
              })),
            },
          ]}
          blur={8}
          onAction={(item) => {
            onSelect(item.value);
            onClose();
          }}
          onQueryChange={onQueryChange}
          placeholder="Search conversations"
        />

        <LiquidTabs
          aria-label="Conversation filter"
          className="tabs-equal"
          onValueChange={(value) => {
            setConfirmDeleteArchived(false);
            onArchivedViewChange(value === "archived");
          }}
          options={[
            { value: "active", label: "Active" },
            { value: "archived", label: "Archived" },
          ]}
          size="lg"
          value={archivedView ? "archived" : "active"}
        />

        {archivedView &&
        !query.trim() &&
        conversations.some((conversation) => conversation.archivedAt) ? (
          <button
            type="button"
            className="button button--danger button--compact"
            disabled={loading || renameSaving || busy}
            onClick={() => setConfirmDeleteArchived(true)}
          >
            Delete all archived chats
          </button>
        ) : null}

        {error ? (
          <div className="history-error" role="alert">
            <AlertIcon />
            <span>{error}</span>
            <button
              type="button"
              className="button button--quiet button--compact history-error__retry"
              onClick={onRetry}
              disabled={loading}
            >
              {loading ? "Retrying…" : "Try again"}
            </button>
          </div>
        ) : null}

        {loading && conversations.length === 0 ? (
          <div className="history-loading" role="status" aria-label="Loading conversations">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        ) : conversations.length === 0 ? (
          error ? null : (
            <div className="history-empty">
              <HistoryIcon />
              <p>
                {query.trim()
                  ? "No conversations match this search."
                  : archivedView
                    ? "No archived conversations."
                    : "No conversations yet. Start a new chat."}
              </p>
            </div>
          )
        ) : (
          <ul className="history-list">
            {conversations.map((conversation) => {
              const title = conversation.title ?? "New chat";
              const renaming = renamingId === conversation.id;
              return (
                <li
                  key={conversation.id}
                  className={`history-item${conversation.id === activeId ? " is-active" : ""}`}
                >
                  <div className="history-row">
                    <button
                      type="button"
                      className="history-open"
                      onClick={() => onSelect(conversation.id)}
                      disabled={busy}
                      aria-current={conversation.id === activeId ? "true" : undefined}
                    >
                      <span className="history-title">{title}</span>
                      <span className="history-meta">
                        {conversation.pinnedAt ? "Pinned · " : ""}
                        <time dateTime={conversation.updatedAt}>
                          {formatUpdated(conversation.updatedAt)}
                        </time>
                      </span>
                    </button>
                    <GlassDropdownMenu tempo="quick">
                      <GlassDropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="icon-button icon-button--light history-more"
                          data-history-more={conversation.id}
                          aria-label={`Actions for ${title}`}
                          disabled={busy}
                        >
                          <MoreIcon />
                        </button>
                      </GlassDropdownMenuTrigger>
                      <GlassDropdownMenuContent align="end">
                        <GlassDropdownMenuItem
                          onSelect={() => {
                            startRename(conversation);
                          }}
                        >
                          <EditIcon />
                          Rename
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem
                          onSelect={() => {
                            setRenamingId(null);
                            onTogglePin(conversation);
                          }}
                        >
                          <PinIcon />
                          {conversation.pinnedAt ? "Unpin" : "Pin"}
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem
                          onSelect={() => {
                            setRenamingId(null);
                            onToggleArchive(conversation);
                          }}
                        >
                          <ArchiveIcon />
                          {conversation.archivedAt ? "Restore" : "Archive"}
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuSeparator />
                        <GlassDropdownMenuItem
                          destructive
                          onSelect={() => {
                            setRenamingId(null);
                            setConfirmDeleteId(conversation.id);
                          }}
                        >
                          <TrashIcon />
                          Delete
                        </GlassDropdownMenuItem>
                      </GlassDropdownMenuContent>
                    </GlassDropdownMenu>
                  </div>

                  {renaming ? (
                    <>
                      <form
                        className="history-rename"
                        aria-busy={renameSaving}
                        onSubmit={(event) => void handleRenameSubmit(event, conversation.id)}
                      >
                        <label className="sr-only" htmlFor={`rename-${conversation.id}`}>
                          Conversation title
                        </label>
                        <input
                          ref={renameInputRef}
                          id={`rename-${conversation.id}`}
                          type="text"
                          value={renameValue}
                          maxLength={200}
                          disabled={renameSaving}
                          onChange={(event) => {
                            setRenameValue(event.target.value);
                            setRenameError(null);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Escape") {
                              event.preventDefault();
                              event.stopPropagation();
                              closeRename(conversation.id);
                            }
                          }}
                        />
                        <button
                          type="submit"
                          className="button button--primary button--compact"
                          disabled={renameSaving || renameValue.trim().length === 0}
                        >
                          {renameSaving ? "Saving…" : "Save"}
                        </button>
                        <button
                          type="button"
                          className="button button--quiet button--compact"
                          disabled={renameSaving}
                          onClick={() => closeRename(conversation.id)}
                        >
                          Cancel
                        </button>
                      </form>
                      {renameError ? (
                        <p className="history-error history-rename-error" role="alert">
                          <AlertIcon />
                          <span>{renameError}</span>
                        </p>
                      ) : null}
                    </>
                  ) : null}
                  {confirmDeleteId === conversation.id ? (
                    <InlineConfirm
                      message={`Delete “${title}”? This cannot be undone.`}
                      confirmLabel="Delete"
                      busy={busy}
                      onConfirm={() => onDelete(conversation.id)}
                      onCancel={() => setConfirmDeleteId(null)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {loadMoreError ? (
          <div className="history-error history-load-more-error" role="alert">
            <AlertIcon />
            <span>{loadMoreError}</span>
            <button
              type="button"
              className="button button--quiet button--compact history-error__retry"
              onClick={onLoadMore}
              disabled={loading}
            >
              {loading ? "Retrying…" : "Try again"}
            </button>
          </div>
        ) : null}

        {hasMore && !loadMoreError ? (
          <button
            type="button"
            className="button button--quiet history-more-button"
            onClick={onLoadMore}
            disabled={loading}
          >
            {loading ? "Loading…" : "Load more"}
          </button>
        ) : null}

        {confirmDeleteArchived ? (
          <InlineConfirm
            message="Delete all archived chats? This permanently deletes every archived chat, not just the ones shown. Active chats will stay."
            confirmLabel="Delete all archived chats"
            slideInstruction="Slide to delete all archived chats"
            busy={busy}
            onConfirm={onDeleteArchived}
            onCancel={() => setConfirmDeleteArchived(false)}
          />
        ) : null}
      </div>
    </dialog>
  );
}
