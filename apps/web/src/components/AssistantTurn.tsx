import type {
  Citation,
  MemoryEntry,
  MemoryProposal,
  MessageFeedback,
  Note,
  NoteDraftResponse,
  NoteProposal,
} from "@refrisson/shared";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  memoryProposalText,
  noteDraftFromMessage,
  parseNoteTags,
  type UiMessage,
  type UiToolStepStatus,
} from "../lib/chat";
import {
  AlertIcon,
  ChevronIcon,
  CopyIcon,
  ExternalLinkIcon,
  MemoryIcon,
  NotesIcon,
  RefreshIcon,
  ThumbDownIcon,
  ThumbUpIcon,
} from "./Icons";
import { MarkdownAnswer } from "./MarkdownAnswer";

interface RibbonPath {
  id: string;
  kind: Citation["kind"];
  d: string;
}

const kindLabels: Record<Citation["kind"], string> = {
  memory: "Memory",
  web: "Web",
  note: "Note",
};

const webToolNames = new Set(["web_search", "web_fetch"]);
const memoryToolNames = new Set(["memory_search", "memory_get"]);
const toolLabels: Record<string, string> = {
  memory_search: "Search memory",
  memory_get: "Read memory",
  web_search: "Web search",
  web_fetch: "Read page",
  note_write: "Propose note",
};

function toolLabel(name: string): string {
  return toolLabels[name] ?? name;
}

function toolArgsSummary(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const record = args as Record<string, unknown>;
  const candidate =
    typeof record.query === "string"
      ? record.query
      : typeof record.url === "string"
        ? record.url
        : typeof record.id === "string"
          ? record.id
          : null;
  if (candidate) {
    return candidate.length > 80 ? `${candidate.slice(0, 80)}…` : candidate;
  }
  try {
    const text = JSON.stringify(args);
    if (!text) return "";
    return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  } catch {
    return "";
  }
}

function toolStatusLabel(status: UiToolStepStatus): string {
  if (status === "running") return "Running";
  if (status === "error") return "Failed";
  return "Done";
}

interface AssistantTurnProps {
  message: UiMessage;
  streaming: boolean;
  errorText?: string | null;
  isLastAssistant: boolean;
  actionsDisabled: boolean;
  onRegenerate: () => void;
  onFeedback?: (message: UiMessage, feedback: MessageFeedback | null) => Promise<void>;
  onPropose?: (message: UiMessage) => Promise<string>;
  onRemember?: (message: UiMessage, text: string) => Promise<MemoryEntry>;
  onAcceptProposal?: (
    message: UiMessage,
    proposal: MemoryProposal,
    text: string,
  ) => Promise<MemoryEntry>;
  onDismissProposal?: (message: UiMessage, proposal: MemoryProposal) => Promise<void>;
  onAcceptNoteProposal?: (
    message: UiMessage,
    proposal: NoteProposal,
    input: { title: string; body: string; tags: string[] },
  ) => Promise<Note>;
  onDismissNoteProposal?: (message: UiMessage, proposal: NoteProposal) => Promise<void>;
  onDraftNote?: (message: UiMessage) => Promise<NoteDraftResponse>;
  onSaveNote?: (
    message: UiMessage,
    input: { title: string; body: string; tags: string[] },
  ) => Promise<Note>;
}

function AutoProposalCard({
  proposal,
  onAccept,
  onDismiss,
}: {
  proposal: MemoryProposal;
  onAccept: (text: string) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const [text, setText] = useState(proposal.text);
  const [busy, setBusy] = useState<"save" | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      await onAccept(text.trim());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this memory.");
      setBusy(null);
    }
  }

  async function dismiss() {
    if (busy) return;
    setBusy("dismiss");
    setError(null);
    try {
      await onDismiss();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not dismiss this proposal.");
      setBusy(null);
    }
  }

  return (
    <div className="memory-proposal memory-proposal--auto">
      <p className="memory-proposal__label">Save this as a memory?</p>
      {proposal.reason ? <p className="memory-proposal__reason">{proposal.reason}</p> : null}
      <textarea
        className="memory-proposal__input"
        aria-label="Proposed memory text"
        value={text}
        rows={2}
        maxLength={500}
        onChange={(event) => setText(event.target.value)}
        disabled={busy !== null}
      />
      {error ? (
        <p className="memory-proposal__error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}
      <div className="memory-proposal__actions">
        <button
          type="button"
          className="button button--compact"
          onClick={() => void dismiss()}
          disabled={busy !== null}
        >
          Dismiss
        </button>
        <button
          type="button"
          className="button button--primary button--compact"
          onClick={() => void save()}
          disabled={busy !== null || text.trim().length === 0}
        >
          {busy === "save" ? "Saving…" : "Save memory"}
        </button>
      </div>
    </div>
  );
}

function NoteProposalCard({
  proposal,
  onAccept,
  onDismiss,
}: {
  proposal: NoteProposal;
  onAccept: (input: { title: string; body: string; tags: string[] }) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const [title, setTitle] = useState(proposal.title);
  const [body, setBody] = useState(proposal.body);
  const [tags, setTags] = useState(proposal.tags.join(", "));
  const [busy, setBusy] = useState<"save" | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      await onAccept({ title: title.trim(), body: body.trim(), tags: parseNoteTags(tags) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this note.");
      setBusy(null);
    }
  }

  async function dismiss() {
    if (busy) return;
    setBusy("dismiss");
    setError(null);
    try {
      await onDismiss();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not dismiss this proposal.");
      setBusy(null);
    }
  }

  return (
    <div className="memory-proposal memory-proposal--auto note-capture">
      <p className="memory-proposal__label">Save this as a note?</p>
      {proposal.reason ? <p className="memory-proposal__reason">{proposal.reason}</p> : null}
      <div className="note-field">
        <label className="memory-proposal__label" htmlFor={`note-proposal-title-${proposal.id}`}>
          Note title
        </label>
        <input
          id={`note-proposal-title-${proposal.id}`}
          className="note-field__input"
          aria-label="Proposed note title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={200}
          disabled={busy !== null}
        />
      </div>
      <div className="note-field">
        <label className="memory-proposal__label" htmlFor={`note-proposal-tags-${proposal.id}`}>
          Tags
        </label>
        <input
          id={`note-proposal-tags-${proposal.id}`}
          className="note-field__input"
          aria-label="Proposed note tags"
          value={tags}
          onChange={(event) => setTags(event.target.value)}
          placeholder="garden, home"
          disabled={busy !== null}
        />
      </div>
      <div className="note-field">
        <label className="memory-proposal__label" htmlFor={`note-proposal-body-${proposal.id}`}>
          Note body
        </label>
        <textarea
          id={`note-proposal-body-${proposal.id}`}
          className="note-field__textarea note-capture__textarea"
          aria-label="Proposed note body"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={20_000}
          rows={6}
          disabled={busy !== null}
        />
      </div>
      {error ? (
        <p className="memory-proposal__error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}
      <div className="memory-proposal__actions">
        <button
          type="button"
          className="button button--compact"
          onClick={() => void dismiss()}
          disabled={busy !== null}
        >
          Dismiss
        </button>
        <button
          type="button"
          className="button button--primary button--compact"
          onClick={() => void save()}
          disabled={busy !== null || title.trim().length === 0 || body.trim().length === 0}
        >
          {busy === "save" ? "Saving…" : "Save note"}
        </button>
      </div>
    </div>
  );
}

export function AssistantTurn({
  message,
  streaming,
  errorText,
  isLastAssistant,
  actionsDisabled,
  onRegenerate,
  onFeedback,
  onPropose,
  onRemember,
  onAcceptProposal,
  onDismissProposal,
  onAcceptNoteProposal,
  onDismissNoteProposal,
  onDraftNote,
  onSaveNote,
}: AssistantTurnProps) {
  const citations = message.citations;
  const [activeCitationId, setActiveCitationId] = useState<string | null>(null);
  const [showAllSources, setShowAllSources] = useState(false);
  const citedIndexes = new Set<number>();
  for (const match of message.content.matchAll(/\[(\d+)\]/g)) {
    citedIndexes.add(Number(match[1]));
  }
  const citedCitations = citations.filter((citation) => citedIndexes.has(citation.index));
  const visibleCitations = showAllSources
    ? citations
    : citedCitations.length > 0
      ? citedCitations
      : citations.slice(0, 3);
  const hiddenSourceCount = citations.length - visibleCitations.length;
  const [ribbonPaths, setRibbonPaths] = useState<RibbonPath[]>([]);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">("idle");
  const [proposalOpen, setProposalOpen] = useState(false);
  const [proposalText, setProposalText] = useState("");
  const [proposalLoading, setProposalLoading] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [savedMemory, setSavedMemory] = useState<MemoryEntry | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteTags, setNoteTags] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteDrafting, setNoteDrafting] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<Note | null>(null);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const turnRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLElement>(null);
  const proposalRef = useRef<HTMLDivElement>(null);
  const proposalInputRef = useRef<HTMLTextAreaElement>(null);
  const rememberButtonRef = useRef<HTMLButtonElement>(null);
  const proposalWasOpenRef = useRef(false);
  const noteCardRef = useRef<HTMLDivElement>(null);
  const noteButtonRef = useRef<HTMLButtonElement>(null);
  const noteTitleRef = useRef<HTMLInputElement>(null);
  const noteWasOpenRef = useRef(false);

  useEffect(() => {
    if (proposalOpen) {
      proposalWasOpenRef.current = true;
      const frame = window.requestAnimationFrame(() => {
        proposalRef.current?.scrollIntoView({ block: "end" });
        if (!proposalLoading) proposalInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (proposalWasOpenRef.current) {
      proposalWasOpenRef.current = false;
      const frame = window.requestAnimationFrame(() => rememberButtonRef.current?.focus());
      return () => window.cancelAnimationFrame(frame);
    }
    return undefined;
  }, [proposalOpen, proposalLoading]);

  useLayoutEffect(() => {
    if (noteOpen) {
      noteWasOpenRef.current = true;
      noteCardRef.current?.scrollIntoView({ block: "end" });
      noteTitleRef.current?.focus();
      return;
    }
    if (noteWasOpenRef.current) {
      noteWasOpenRef.current = false;
      noteButtonRef.current?.focus();
    }
  }, [noteOpen]);

  useLayoutEffect(() => {
    const root = turnRef.current;
    const shelf = shelfRef.current;
    if (!root || !shelf) {
      return;
    }
    if (message.content.length === 0) {
      setRibbonPaths([]);
      return;
    }

    const updatePaths = () => {
      const shelfRect = shelf.getBoundingClientRect();
      const nextPaths: RibbonPath[] = [];

      for (const citation of citations) {
        const escapedId = CSS.escape(citation.id);
        const bead = root.querySelector<HTMLElement>(`[data-citation-id="${escapedId}"]`);
        const row = root.querySelector<HTMLElement>(`[data-source-id="${escapedId}"]`);
        if (!bead || !row) {
          continue;
        }
        const beadRect = bead.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        if (beadRect.width === 0 || rowRect.width === 0) {
          continue;
        }
        const startX = beadRect.left + beadRect.width / 2 - shelfRect.left;
        const startY = beadRect.bottom - shelfRect.top;
        const endX = rowRect.left - shelfRect.left + 24;
        const endY = rowRect.top - shelfRect.top + 24;
        const drop = Math.max(28, Math.min(110, endY - startY));
        const d = [
          `M ${startX.toFixed(1)} ${startY.toFixed(1)}`,
          `C ${startX.toFixed(1)} ${(startY + drop).toFixed(1)}`,
          `${(endX - 36).toFixed(1)} ${endY.toFixed(1)}`,
          `${endX.toFixed(1)} ${endY.toFixed(1)}`,
        ].join(" ");
        nextPaths.push({ id: citation.id, kind: citation.kind, d });
      }

      setRibbonPaths(nextPaths);
    };

    updatePaths();
    const observer = new ResizeObserver(updatePaths);
    observer.observe(root);
    observer.observe(shelf);
    window.addEventListener("resize", updatePaths);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updatePaths);
    };
  }, [citations, message.content]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("error");
    }
  }

  async function openProposal() {
    setProposalOpen(true);
    setProposalText("");
    setMemoryError(null);
    if (!onPropose) {
      setProposalText(memoryProposalText(message.content));
      return;
    }
    setProposalLoading(true);
    try {
      setProposalText(await onPropose(message));
    } catch (cause) {
      setMemoryError(
        cause instanceof Error ? cause.message : "Could not create a memory proposal.",
      );
    } finally {
      setProposalLoading(false);
    }
  }

  function closeProposal() {
    setProposalOpen(false);
    setProposalLoading(false);
    setMemoryError(null);
  }

  async function handleSaveMemory() {
    const text = proposalText.trim();
    if (!onRemember || !text || savingMemory) return;
    setSavingMemory(true);
    setMemoryError(null);
    try {
      const saved = await onRemember(message, text);
      setSavedMemory(saved);
      setProposalOpen(false);
    } catch (cause) {
      setMemoryError(cause instanceof Error ? cause.message : "Could not save this memory.");
    } finally {
      setSavingMemory(false);
    }
  }

  async function openNoteDraft() {
    if (noteDrafting) return;
    const fallback = noteDraftFromMessage(message.content);
    setNoteError(null);
    if (!onDraftNote) {
      setNoteTitle(fallback.title);
      setNoteBody(fallback.body);
      setNoteTags("");
      setNoteOpen(true);
      return;
    }
    setNoteDrafting(true);
    try {
      const draft = await onDraftNote(message);
      setNoteTitle(draft.title);
      setNoteBody(draft.body);
      setNoteTags("");
      setNoteOpen(true);
    } catch (cause) {
      setNoteTitle(fallback.title);
      setNoteBody(fallback.body);
      setNoteTags("");
      setNoteError(cause instanceof Error ? cause.message : "Could not organize this note.");
      setNoteOpen(true);
    } finally {
      setNoteDrafting(false);
    }
  }

  function closeNoteDraft() {
    setNoteOpen(false);
    setNoteError(null);
  }

  async function handleSaveNote() {
    const title = noteTitle.trim();
    if (!onSaveNote || !title || noteSaving) return;
    const tags = parseNoteTags(noteTags);
    if (tags.length > 20) {
      setNoteError("Use 20 tags or fewer.");
      return;
    }
    setNoteSaving(true);
    setNoteError(null);
    try {
      const saved = await onSaveNote(message, { title, body: noteBody, tags });
      setSavedNote(saved);
      setNoteOpen(false);
    } catch (cause) {
      setNoteError(cause instanceof Error ? cause.message : "Could not save this note.");
    } finally {
      setNoteSaving(false);
    }
  }

  async function handleFeedback(next: MessageFeedback) {
    if (!onFeedback || feedbackBusy) return;
    setFeedbackBusy(true);
    setFeedbackError(null);
    try {
      await onFeedback(message, message.feedback === next ? null : next);
    } catch (cause) {
      setFeedbackError(cause instanceof Error ? cause.message : "Could not save answer feedback.");
    } finally {
      setFeedbackBusy(false);
    }
  }

  const showMemoryAction =
    onRemember !== undefined &&
    message.status !== "error" &&
    message.content.length > 0 &&
    !proposalOpen &&
    savedMemory === null;

  const showNoteAction =
    onSaveNote !== undefined &&
    message.status !== "error" &&
    message.content.length > 0 &&
    !noteOpen &&
    savedNote === null;

  const showFeedbackAction =
    onFeedback !== undefined && message.status !== "error" && message.content.length > 0;

  const showActions =
    !streaming &&
    (message.content.length > 0 ||
      isLastAssistant ||
      proposalOpen ||
      savedMemory !== null ||
      noteOpen ||
      savedNote !== null ||
      memoryError !== null ||
      noteError !== null);

  return (
    <div className="assistant-turn" ref={turnRef}>
      {message.tools.length > 0 ? (
        <details className="tool-steps">
          <summary className="tool-steps__summary">
            <span>
              {message.tools.every((tool) => webToolNames.has(tool.toolName))
                ? "Web tools"
                : message.tools.every((tool) => memoryToolNames.has(tool.toolName))
                  ? "Memory tools"
                  : "Tools"}
            </span>
            <span className="tool-steps__count">{message.tools.length}</span>
            <ChevronIcon className="tool-steps__chevron" />
          </summary>
          <ol className="tool-steps__list">
            {message.tools.map((tool) => (
              <li key={tool.toolCallId} className={`tool-step tool-step--${tool.status}`}>
                <div className="tool-step__head">
                  <span className="tool-step__label">{toolLabel(tool.toolName)}</span>
                  {toolArgsSummary(tool.args) ? (
                    <span className="tool-step__args">{toolArgsSummary(tool.args)}</span>
                  ) : null}
                  <span className="tool-step__status">{toolStatusLabel(tool.status)}</span>
                </div>
                {tool.output ? <pre className="tool-step__output">{tool.output}</pre> : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <div className="assistant-answer" aria-busy={streaming}>
        {message.content.length > 0 ? (
          <MarkdownAnswer
            content={message.content}
            citations={citations}
            activeCitationId={activeCitationId}
            onCitationSelect={(id) =>
              setActiveCitationId((current) => (current === id ? null : id))
            }
          />
        ) : streaming ? (
          <span className="typing-indicator" role="status" aria-label="Assistant is replying">
            <span />
            <span />
            <span />
          </span>
        ) : message.status === "stopped" ? (
          <p className="assistant-empty">Reply stopped.</p>
        ) : null}
      </div>

      {citations.length > 0 ? (
        <section
          className="provenance-shelf"
          ref={shelfRef}
          aria-label="Sources used in this answer"
        >
          {ribbonPaths.length > 0 ? (
            <svg className="ribbon-layer" aria-hidden="true">
              {ribbonPaths.map((path) => (
                <path
                  key={path.id}
                  d={path.d}
                  className={`ribbon ribbon--${path.kind}${path.id === activeCitationId ? " is-active" : ""}`}
                />
              ))}
            </svg>
          ) : null}

          <div className="shelf-head">
            <h2 className="shelf-title">Sources</h2>
            <span className="shelf-hint">Tap a number or source</span>
          </div>

          <ul className="source-list">
            {visibleCitations.map((citation) => {
              const isActive = citation.id === activeCitationId;
              const detailId = `source-detail-${message.id}-${citation.id}`;
              const sourceUrl =
                citation.url && /^https?:\/\//i.test(citation.url) ? citation.url : null;
              return (
                <li
                  key={citation.id}
                  className={`source-row source-row--${citation.kind}${isActive ? " is-active" : ""}`}
                  data-source-id={citation.id}
                >
                  <button
                    type="button"
                    className="source-row__toggle"
                    aria-expanded={isActive}
                    aria-controls={detailId}
                    onClick={() =>
                      setActiveCitationId((current) =>
                        current === citation.id ? null : citation.id,
                      )
                    }
                  >
                    <span className="source-index" aria-hidden="true">
                      {citation.index}
                    </span>
                    <span className="source-copy">
                      <span className="source-eyebrow">
                        <span className="source-kind">{kindLabels[citation.kind]}</span>
                        {citation.meta ? (
                          <span className="source-meta">{citation.meta}</span>
                        ) : null}
                      </span>
                      <span className="source-title">{citation.title}</span>
                    </span>
                    <ChevronIcon className={`source-chevron${isActive ? " is-open" : ""}`} />
                  </button>

                  {isActive ? (
                    <div className="source-detail" id={detailId}>
                      {citation.quote ? <blockquote>{citation.quote}</blockquote> : null}
                      {citation.snippet ? <p>{citation.snippet}</p> : null}
                      {sourceUrl ? (
                        <a
                          className="source-link"
                          href={sourceUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          <span>Open source</span>
                          <ExternalLinkIcon />
                        </a>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {hiddenSourceCount > 0 || showAllSources ? (
            <button
              type="button"
              className="button button--quiet button--compact source-show-more"
              aria-expanded={showAllSources}
              onClick={() => setShowAllSources((current) => !current)}
            >
              {showAllSources
                ? "Show fewer sources"
                : `Show ${hiddenSourceCount} more source${hiddenSourceCount === 1 ? "" : "s"}`}
            </button>
          ) : null}
        </section>
      ) : null}

      {message.status === "error" ? (
        <p className="message-error" role="alert">
          <AlertIcon />
          <span>{errorText ?? "This reply failed."}</span>
        </p>
      ) : null}

      {message.status === "stopped" && message.content.length > 0 ? (
        <p className="message-status" role="status">
          Stopped
        </p>
      ) : null}

      {showActions ? (
        <fieldset className="message-actions">
          <legend className="sr-only">Message actions</legend>
          {message.content.length > 0 ? (
            <button
              type="button"
              className="message-action"
              onClick={() => void handleCopy()}
              disabled={actionsDisabled}
            >
              <CopyIcon />
              <span>
                {copyStatus === "copied"
                  ? "Copied"
                  : copyStatus === "error"
                    ? "Copy failed"
                    : "Copy"}
              </span>
            </button>
          ) : null}
          {isLastAssistant ? (
            <button
              type="button"
              className="message-action"
              onClick={onRegenerate}
              disabled={actionsDisabled}
            >
              <RefreshIcon />
              <span>{message.status === "error" ? "Try again" : "Regenerate"}</span>
            </button>
          ) : null}
          {showFeedbackAction ? (
            <>
              <button
                type="button"
                className={`message-action${message.feedback === "helpful" ? " is-active" : ""}`}
                aria-pressed={message.feedback === "helpful"}
                onClick={() => void handleFeedback("helpful")}
                disabled={actionsDisabled || feedbackBusy}
              >
                <ThumbUpIcon />
                <span>Helpful</span>
              </button>
              <button
                type="button"
                className={`message-action${message.feedback === "not_helpful" ? " is-active" : ""}`}
                aria-pressed={message.feedback === "not_helpful"}
                onClick={() => void handleFeedback("not_helpful")}
                disabled={actionsDisabled || feedbackBusy}
              >
                <ThumbDownIcon />
                <span>Not helpful</span>
              </button>
            </>
          ) : null}
          {showMemoryAction ? (
            <button
              ref={rememberButtonRef}
              type="button"
              className="message-action"
              onClick={() => void openProposal()}
              disabled={actionsDisabled}
            >
              <MemoryIcon />
              <span>Remember this</span>
            </button>
          ) : null}
          {showNoteAction ? (
            <button
              ref={noteButtonRef}
              type="button"
              className="message-action"
              onClick={() => void openNoteDraft()}
              disabled={actionsDisabled || noteDrafting}
              aria-busy={noteDrafting}
            >
              <NotesIcon />
              <span>{noteDrafting ? "Drafting note…" : "Save to notes"}</span>
            </button>
          ) : null}
        </fieldset>
      ) : null}

      {feedbackError ? (
        <p className="message-error" role="alert">
          <AlertIcon />
          <span>{feedbackError}</span>
        </p>
      ) : null}

      {proposalOpen ? (
        <div className="memory-proposal" ref={proposalRef} aria-busy={proposalLoading}>
          <label className="memory-proposal__label" htmlFor={`memory-proposal-${message.id}`}>
            Memory proposal
          </label>
          <textarea
            ref={proposalInputRef}
            id={`memory-proposal-${message.id}`}
            className="memory-proposal__input"
            value={proposalText}
            placeholder={proposalLoading ? "Drafting a concise memory…" : undefined}
            rows={3}
            maxLength={2000}
            onChange={(event) => setProposalText(event.target.value)}
            disabled={savingMemory || proposalLoading}
          />
          {memoryError ? (
            <p className="memory-proposal__error" role="alert">
              <AlertIcon />
              <span>{memoryError}</span>
            </p>
          ) : null}
          <div className="memory-proposal__actions">
            <button
              type="button"
              className="button button--compact"
              onClick={closeProposal}
              disabled={savingMemory}
            >
              Forget
            </button>
            <button
              type="button"
              className="button button--primary button--compact"
              onClick={() => void handleSaveMemory()}
              disabled={savingMemory || proposalLoading || proposalText.trim().length === 0}
            >
              {savingMemory ? "Saving…" : "Save memory"}
            </button>
          </div>
        </div>
      ) : null}

      {message.proposals.map((proposal) => (
        <AutoProposalCard
          key={proposal.id}
          proposal={proposal}
          onAccept={async (text) => {
            if (!onAcceptProposal) return;
            setSavedMemory(await onAcceptProposal(message, proposal, text));
          }}
          onDismiss={async () => {
            await onDismissProposal?.(message, proposal);
          }}
        />
      ))}

      {message.noteProposals.map((proposal) => (
        <NoteProposalCard
          key={proposal.id}
          proposal={proposal}
          onAccept={async (input) => {
            if (!onAcceptNoteProposal) return;
            setSavedNote(await onAcceptNoteProposal(message, proposal, input));
          }}
          onDismiss={async () => {
            await onDismissNoteProposal?.(message, proposal);
          }}
        />
      ))}

      {savedMemory ? (
        <p className="memory-saved" role="status">
          <MemoryIcon />
          <span>Saved to memory.</span>
          <Link to="/memory">Open memory</Link>
        </p>
      ) : null}

      {noteOpen ? (
        <div className="memory-proposal note-capture" ref={noteCardRef} aria-busy={noteSaving}>
          <div className="note-field">
            <label className="memory-proposal__label" htmlFor={`note-title-${message.id}`}>
              Note title
            </label>
            <input
              ref={noteTitleRef}
              id={`note-title-${message.id}`}
              className="note-field__input"
              value={noteTitle}
              onChange={(event) => setNoteTitle(event.target.value)}
              maxLength={200}
              required
              disabled={noteSaving}
            />
          </div>
          <div className="note-field">
            <label className="memory-proposal__label" htmlFor={`note-tags-${message.id}`}>
              Tags
            </label>
            <input
              id={`note-tags-${message.id}`}
              className="note-field__input"
              value={noteTags}
              onChange={(event) => setNoteTags(event.target.value)}
              placeholder="garden, home"
              disabled={noteSaving}
            />
          </div>
          <div className="note-field">
            <label className="memory-proposal__label" htmlFor={`note-body-${message.id}`}>
              Note body
            </label>
            <textarea
              id={`note-body-${message.id}`}
              className="note-field__textarea note-capture__textarea"
              value={noteBody}
              onChange={(event) => setNoteBody(event.target.value)}
              maxLength={50_000}
              rows={6}
              disabled={noteSaving}
            />
          </div>
          {noteError ? (
            <p className="memory-proposal__error" role="alert">
              <AlertIcon />
              <span>{noteError}</span>
            </p>
          ) : null}
          <div className="memory-proposal__actions">
            <button
              type="button"
              className="button button--quiet button--compact"
              onClick={closeNoteDraft}
              disabled={noteSaving}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button button--primary button--compact"
              onClick={() => void handleSaveNote()}
              disabled={noteSaving || noteTitle.trim().length === 0}
            >
              {noteSaving ? "Saving…" : "Save note"}
            </button>
          </div>
        </div>
      ) : null}

      {savedNote ? (
        <p className="memory-saved note-saved" role="status">
          <NotesIcon />
          <span>Saved to notes.</span>
          <Link to="/notes">Open notes</Link>
        </p>
      ) : null}
    </div>
  );
}
