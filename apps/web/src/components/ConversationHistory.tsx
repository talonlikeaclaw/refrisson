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
  onDelete: (id: string) => void;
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
}: ConversationHistoryProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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
    }
  }, [open]);

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  function startRename(conversation: Conversation) {
    setRenamingId(conversation.id);
    setRenameValue(conversation.title ?? "");
    setConfirmDeleteId(null);
  }

  async function handleRenameSubmit(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const title = renameValue.trim();
    if (!title) return;
    await onRename(id, title);
    setRenamingId(null);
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
          onValueChange={(value) => onArchivedViewChange(value === "archived")}
          options={[
            { value: "active", label: "Active" },
            { value: "archived", label: "Archived" },
          ]}
          size="lg"
          value={archivedView ? "archived" : "active"}
        />

        {error ? (
          <p className="history-error" role="alert">
            <AlertIcon />
            <span>{error}</span>
          </p>
        ) : null}

        {loading && conversations.length === 0 ? (
          <div className="history-loading" role="status" aria-label="Loading conversations">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        ) : conversations.length === 0 ? (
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
                    <form
                      className="history-rename"
                      onSubmit={(event) => void handleRenameSubmit(event, conversation.id)}
                    >
                      <label className="sr-only" htmlFor={`rename-${conversation.id}`}>
                        Conversation title
                      </label>
                      <input
                        id={`rename-${conversation.id}`}
                        type="text"
                        value={renameValue}
                        maxLength={200}
                        onChange={(event) => setRenameValue(event.target.value)}
                      />
                      <button
                        type="submit"
                        className="button button--primary button--compact"
                        disabled={renameValue.trim().length === 0}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="button button--quiet button--compact"
                        onClick={() => setRenamingId(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  ) : null}
                  {confirmDeleteId === conversation.id ? (
                    <InlineConfirm
                      message={`Delete “${title}”? This cannot be undone.`}
                      confirmLabel="Delete"
                      busy={busy}
                      onConfirm={() => {
                        onDelete(conversation.id);
                        setConfirmDeleteId(null);
                      }}
                      onCancel={() => setConfirmDeleteId(null)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {hasMore ? (
          <button
            type="button"
            className="button button--quiet history-more-button"
            onClick={onLoadMore}
            disabled={loading}
          >
            {loading ? "Loading…" : "Load more"}
          </button>
        ) : null}
      </div>
    </dialog>
  );
}
