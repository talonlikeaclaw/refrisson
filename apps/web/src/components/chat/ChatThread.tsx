import type { ComponentProps, FormEvent, RefObject } from "react";
import { formatMessageTimestamp, type UiMessage } from "../../lib/chat";
import { AssistantTurn } from "../AssistantTurn";
import { AlertIcon, ChevronIcon, EditIcon, IncognitoIcon, MemoryIcon, SearchIcon } from "../Icons";
import { InstallHint } from "../InstallHint";
import { LiquidCard } from "../LiquidControls";
import { MarkdownContent } from "../MarkdownContent";
import { SunlitCarafe } from "../SunlitCarafe";

type TurnProps = ComponentProps<typeof AssistantTurn>;
type TurnHandler<K extends keyof TurnProps> = NonNullable<TurnProps[K]>;

export interface ChatThreadProps {
  threadRef: RefObject<HTMLDivElement | null>;
  threadContentRef: RefObject<HTMLDivElement | null>;
  handleThreadScroll: () => void;
  onUserScrollIntent: () => void;
  threadCursor: string | null;
  hasMessages: boolean;
  olderLoadError: string | null;
  loadOlderMessages: () => void;
  loadingMessages: boolean;
  selectionLoading: boolean;
  incognitoActive: boolean;
  visibleMessages: readonly UiMessage[];
  targetMessageId: string | null;
  editingId: string | null;
  handleEditSubmit: (event: FormEvent<HTMLFormElement>, message: UiMessage) => void;
  editInputRef: RefObject<HTMLTextAreaElement | null>;
  editDraft: string;
  setEditDraft: (value: string) => void;
  setEditingId: (value: string | null) => void;
  status: "idle" | "streaming";
  startEditing: (message: UiMessage) => void;
  timeZone: string;
  streamingId: string | null;
  messageErrors: Readonly<Record<string, string>>;
  lastAssistantId: string | null;
  handleFeedback: TurnHandler<"onFeedback">;
  canRemember: boolean;
  handleRegenerate: (message: UiMessage) => void;
  canSaveNote: boolean;
  handleProposeMemory: TurnHandler<"onPropose">;
  handleRemember: TurnHandler<"onRemember">;
  handleAcceptProposal: TurnHandler<"onAcceptProposal">;
  handleDismissProposal: TurnHandler<"onDismissProposal">;
  handleAcceptNoteProposal: TurnHandler<"onAcceptNoteProposal">;
  handleDismissNoteProposal: TurnHandler<"onDismissNoteProposal">;
  handleDraftNote: TurnHandler<"onDraftNote">;
  handleSaveNote: TurnHandler<"onSaveNote">;
  showLatest: boolean;
  scrollToLatest: () => void;
  mobileStreamFollow: boolean;
  reconnecting: boolean;
}

export function ChatThread(props: ChatThreadProps) {
  const {
    canRemember,
    canSaveNote,
    editDraft,
    editInputRef,
    editingId,
    handleAcceptNoteProposal,
    handleAcceptProposal,
    handleDismissNoteProposal,
    handleDismissProposal,
    handleDraftNote,
    handleEditSubmit,
    handleFeedback,
    handleProposeMemory,
    handleRegenerate,
    handleRemember,
    handleSaveNote,
    handleThreadScroll,
    hasMessages,
    onUserScrollIntent,
    incognitoActive,
    lastAssistantId,
    loadOlderMessages,
    loadingMessages,
    messageErrors,
    olderLoadError,
    reconnecting,
    scrollToLatest,
    selectionLoading,
    setEditDraft,
    setEditingId,
    showLatest,
    startEditing,
    status,
    mobileStreamFollow,
    streamingId,
    targetMessageId,
    threadContentRef,
    threadCursor,
    threadRef,
    timeZone,
    visibleMessages,
  } = props;
  return (
    <div
      className="thread-scroll"
      ref={threadRef}
      onScroll={handleThreadScroll}
      onTouchStart={onUserScrollIntent}
      onTouchMove={onUserScrollIntent}
      onWheel={onUserScrollIntent}
    >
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
                        ? "On. Not saved in history, memory, or notes. Your model provider still receives messages."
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
                        {visibleMessages.length - messageIndex - 1 === 1 ? "message" : "messages"}.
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
                  streamEndMarker={mobileStreamFollow}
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
  );
}
