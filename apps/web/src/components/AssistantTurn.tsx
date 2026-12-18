import type { Citation, MemoryEntry, MessageFeedback } from "@refrisson/shared";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { memoryProposalText, type UiMessage, type UiToolStepStatus } from "../lib/chat";
import {
  AlertIcon,
  ChevronIcon,
  CopyIcon,
  ExternalLinkIcon,
  MemoryIcon,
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
}: AssistantTurnProps) {
  const citations = message.citations;
  const [activeCitationId, setActiveCitationId] = useState<string | null>(() => {
    return citations.find((citation) => citation.kind === "web")?.id ?? citations[0]?.id ?? null;
  });
  const [ribbonPaths, setRibbonPaths] = useState<RibbonPath[]>([]);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">("idle");
  const [proposalOpen, setProposalOpen] = useState(false);
  const [proposalText, setProposalText] = useState("");
  const [proposalLoading, setProposalLoading] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [savedMemory, setSavedMemory] = useState<MemoryEntry | null>(null);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const turnRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLElement>(null);
  const proposalRef = useRef<HTMLDivElement>(null);
  const proposalInputRef = useRef<HTMLTextAreaElement>(null);
  const rememberButtonRef = useRef<HTMLButtonElement>(null);
  const proposalWasOpenRef = useRef(false);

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

  useEffect(() => {
    if (activeCitationId && citations.some((citation) => citation.id === activeCitationId)) {
      return;
    }
    const preferred = citations.find((citation) => citation.kind === "web") ?? citations[0];
    if (preferred) {
      setActiveCitationId(preferred.id);
    }
  }, [activeCitationId, citations]);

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

  const showFeedbackAction =
    onFeedback !== undefined && message.status !== "error" && message.content.length > 0;

  const showActions =
    !streaming &&
    (message.content.length > 0 ||
      isLastAssistant ||
      proposalOpen ||
      savedMemory !== null ||
      memoryError !== null);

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
            onCitationSelect={setActiveCitationId}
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
            {citations.map((citation) => {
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
                    onClick={() => setActiveCitationId(citation.id)}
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
              className="button button--danger button--compact"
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

      {savedMemory ? (
        <p className="memory-saved" role="status">
          <MemoryIcon />
          <span>Saved to memory.</span>
          <Link to="/memory">Open memory</Link>
        </p>
      ) : null}
    </div>
  );
}
