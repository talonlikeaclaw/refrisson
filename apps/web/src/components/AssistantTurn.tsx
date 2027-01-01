import type {
  Citation,
  MemoryEntry,
  MemoryProposal,
  MessageFeedback,
  Note,
  NoteDraftResponse,
  NoteProposal,
  NoteProposalAcceptInput,
  ProposalAction,
} from "@refrisson/shared";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  formatMessageTimestamp,
  memoryProposalText,
  noteDraftFromMessage,
  parseNoteTags,
  requestChatScroll,
  type UiMessage,
  type UiToolStep,
  type UiToolStepStatus,
} from "../lib/chat";
import { notesPanePath } from "../lib/notesNavigation";
import { CaptureReviewCard } from "./chat/CaptureReviewCard";
import { MemoryProposalCard } from "./chat/MemoryProposalCard";
import { NoteProposalCard } from "./chat/NoteProposalCard";
import { ProvenanceShelf } from "./chat/ProvenanceShelf";
import {
  AlertIcon,
  CheckIcon,
  ChevronIcon,
  CopyIcon,
  ExternalLinkIcon,
  MemoryIcon,
  MoreIcon,
  NotesIcon,
  RefreshIcon,
  ThumbDownIcon,
  ThumbUpIcon,
} from "./Icons";
import {
  GlassAccordion,
  GlassAccordionContent,
  GlassAccordionItem,
  GlassAccordionTrigger,
} from "./liquid-glass/glass-accordion";
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from "./liquid-glass/glass-dropdown-menu";
import { MarkdownAnswer } from "./MarkdownAnswer";
import { NotePreview } from "./NotePreview";

interface RibbonPath {
  id: string;
  kind: Citation["kind"];
  d: string;
}

const webToolNames: Record<string, true> = {
  web_search: true,
  web_fetch: true,
  web_fetch_many: true,
};
const memoryToolNames: Record<string, true> = {
  memory_search: true,
  memory_get: true,
  memory_list: true,
  memory_propose: true,
  pending_proposals_list: true,
  pending_proposal_withdraw: true,
  memory_conflicts_list: true,
  memory_conflict_dismiss: true,
  memory_conflict_resolve: true,
  memory_review_summary: true,
};
const noteToolNames: Record<string, true> = {
  note_search: true,
  note_read: true,
  note_list: true,
  note_write: true,
  note_capture_url: true,
};
const chatToolNames: Record<string, true> = {
  conversation_search: true,
  conversation_read: true,
};
const toolLabels: Record<string, string> = {
  memory_search: "Search memory",
  memory_get: "Read memory",
  memory_list: "Browse memories",
  memory_propose: "Propose memory",
  pending_proposals_list: "List pending proposals",
  pending_proposal_withdraw: "Withdraw proposal",
  memory_conflicts_list: "List memory conflicts",
  memory_conflict_dismiss: "Dismiss memory conflict",
  memory_conflict_resolve: "Propose conflict resolution",
  memory_review_summary: "Summarize memory review",
  note_search: "Search notes",
  note_read: "Read note",
  note_list: "List notes",
  note_write: "Propose note",
  note_capture_url: "Capture page",
  rename_chat: "Rename chat",
  conversation_search: "Search past chats",
  conversation_read: "Read past chat",
  web_search: "Web search",
  web_fetch: "Read page",
  web_fetch_many: "Read web pages",
};

const toolActivityLabels: Record<string, string> = {
  memory_search: "Searching saved memories",
  memory_get: "Reading a saved memory",
  memory_list: "Browsing saved memories",
  memory_propose: "Drafting a memory proposal",
  pending_proposals_list: "Checking pending proposals",
  pending_proposal_withdraw: "Withdrawing a proposal",
  memory_conflicts_list: "Reviewing memory conflicts",
  memory_conflict_dismiss: "Dismissing a memory conflict",
  memory_conflict_resolve: "Drafting a conflict resolution",
  memory_review_summary: "Summarizing memory review",
  note_search: "Searching saved notes",
  note_read: "Reading a saved note",
  note_list: "Listing notes",
  note_write: "Drafting a note proposal",
  note_capture_url: "Capturing a web page",
  rename_chat: "Renaming the chat",
  conversation_search: "Searching past chats",
  conversation_read: "Reading a past chat",
  web_search: "Searching the web",
  web_fetch: "Reading a web page",
  web_fetch_many: "Reading web pages",
};

function toolsSummaryLabel(tools: readonly UiToolStep[]): string {
  const failed = tools.filter((tool) => tool.status === "error").length;
  const label = (() => {
    if (tools.every((tool) => webToolNames[tool.toolName])) return "Web tools";
    if (tools.every((tool) => memoryToolNames[tool.toolName])) return "Memory tools";
    if (tools.every((tool) => noteToolNames[tool.toolName])) return "Note tools";
    if (tools.every((tool) => chatToolNames[tool.toolName])) return "Past chat tools";
    if (tools.every((tool) => memoryToolNames[tool.toolName] || noteToolNames[tool.toolName])) {
      return "Memory and note tools";
    }
    return "Tools";
  })();
  return failed > 0 ? `${label} · ${failed} failed` : label;
}

function toolActivityLabel(tool: UiToolStep): string {
  const base = toolActivityLabels[tool.toolName] ?? `Running ${toolLabel(tool.toolName)}`;
  const summary = toolArgsSummary(tool.args);
  return summary ? `${base} · ${summary}` : base;
}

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
  timeZone: string;
  streaming: boolean;
  streamEndMarker?: boolean;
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
    input: NoteProposalAcceptInput,
  ) => Promise<Note | null>;
  onDismissNoteProposal?: (message: UiMessage, proposal: NoteProposal) => Promise<void>;
  onDraftNote?: (message: UiMessage) => Promise<NoteDraftResponse>;
  onSaveNote?: (
    message: UiMessage,
    input: { title: string; body: string; tags: string[] },
  ) => Promise<Note>;
}

export function AssistantTurn({
  message,
  timeZone,
  streaming,
  streamEndMarker = false,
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
  const runningTool = message.tools.find((tool) => tool.status === "running") ?? null;
  const [activeCitationId, setActiveCitationId] = useState<string | null>(null);
  const [citationScroll, setCitationScroll] = useState<{
    id: string;
    nonce: number;
  } | null>(null);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia("(min-width: 900px)").matches,
  );
  const [showAllSources, setShowAllSources] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(() =>
    typeof window === "undefined" ? true : window.matchMedia("(min-width: 600px)").matches,
  );
  const handleCitationSelect = useCallback(
    (id: string) => {
      const next = activeCitationId === id ? null : id;
      setSourcesOpen(true);
      setActiveCitationId(next);
      if (next) {
        setCitationScroll((current) => ({
          id: next,
          nonce: (current?.nonce ?? 0) + 1,
        }));
      }
    },
    [activeCitationId],
  );
  const citedIndexes = new Set<number>();
  for (const match of message.content.matchAll(/\[(\d+)\]/g)) {
    citedIndexes.add(Number(match[1]));
  }
  const citedCitations = citations.filter((citation) => citedIndexes.has(citation.index));
  const desktopVisibleCitations = (() => {
    const base = citedCitations.length > 0 ? citedCitations : citations;
    const firstFive = base.slice(0, 5);
    if (activeCitationId === null) return firstFive;
    const active = citations.find((citation) => citation.id === activeCitationId);
    if (!active || firstFive.some((citation) => citation.id === active.id)) return firstFive;
    return [...firstFive.slice(0, 4), active];
  })();
  const visibleCitations = showAllSources
    ? citations
    : isDesktop
      ? desktopVisibleCitations
      : citedCitations.length > 0
        ? citedCitations
        : citations.slice(0, 3);
  const visibleCitationsKey = visibleCitations.map((citation) => citation.id).join("\u0000");
  const hiddenSourceCount = citations.length - visibleCitations.length;
  const [ribbonPaths, setRibbonPaths] = useState<RibbonPath[]>([]);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">("idle");
  const [proposalOpen, setProposalOpen] = useState(false);
  const [proposalText, setProposalText] = useState("");
  const [proposalLoading, setProposalLoading] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [savedMemory, setSavedMemory] = useState<MemoryEntry | null>(null);
  const [savedMemoryAction, setSavedMemoryAction] = useState<ProposalAction>("create");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteTags, setNoteTags] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteDrafting, setNoteDrafting] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const canSaveNote = onSaveNote !== undefined;
  const [savedNote, setSavedNote] = useState<{
    id: string;
    title: string;
    action: "saved" | "updated" | "deleted";
  } | null>(() =>
    canSaveNote && message.savedNote
      ? { id: message.savedNote.id, title: message.savedNote.title, action: "saved" }
      : null,
  );

  useEffect(() => {
    if (!canSaveNote) {
      setSavedNote(null);
      return;
    }
    if (!message.savedNote) return;
    setSavedNote({
      id: message.savedNote.id,
      title: message.savedNote.title,
      action: "saved",
    });
  }, [canSaveNote, message.savedNote]);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const turnRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLElement>(null);
  const proposalRef = useRef<HTMLDivElement>(null);
  const proposalInputRef = useRef<HTMLTextAreaElement>(null);
  const moreActionsRef = useRef<HTMLButtonElement>(null);
  const proposalWasOpenRef = useRef(false);
  const noteCardRef = useRef<HTMLDivElement>(null);
  const noteTitleRef = useRef<HTMLInputElement>(null);
  const noteWasOpenRef = useRef(false);
  const seenProposalIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 600px)");
    const desktopMedia = window.matchMedia("(min-width: 900px)");
    const sync = () => setSourcesOpen(media.matches);
    const syncDesktop = () => setIsDesktop(desktopMedia.matches);
    media.addEventListener("change", sync);
    desktopMedia.addEventListener("change", syncDesktop);
    return () => {
      media.removeEventListener("change", sync);
      desktopMedia.removeEventListener("change", syncDesktop);
    };
  }, []);

  useEffect(() => {
    if (proposalOpen) {
      proposalWasOpenRef.current = true;
      const frame = window.requestAnimationFrame(() => {
        requestChatScroll(proposalRef.current);
        if (!proposalLoading) proposalInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (proposalWasOpenRef.current) {
      proposalWasOpenRef.current = false;
      const frame = window.requestAnimationFrame(() => moreActionsRef.current?.focus());
      return () => window.cancelAnimationFrame(frame);
    }
    return undefined;
  }, [proposalOpen, proposalLoading]);

  useLayoutEffect(() => {
    if (noteOpen) {
      noteWasOpenRef.current = true;
      requestChatScroll(noteCardRef.current);
      noteTitleRef.current?.focus();
      return;
    }
    if (noteWasOpenRef.current) {
      noteWasOpenRef.current = false;
      moreActionsRef.current?.focus();
    }
  }, [noteOpen]);

  useEffect(() => {
    if (!citationScroll) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const row = turnRef.current?.querySelector<HTMLElement>(
        `[data-source-id="${CSS.escape(citationScroll.id)}"]`,
      );
      if (!row) return;
      row.querySelector<HTMLButtonElement>(".source-row__toggle")?.focus({ preventScroll: true });
      requestChatScroll(row);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [citationScroll]);

  useEffect(() => {
    if (streaming) return undefined;
    const ids = [...message.proposals.map((p) => p.id), ...message.noteProposals.map((p) => p.id)];
    const seen = seenProposalIdsRef.current;
    if (seen === null) {
      seenProposalIdsRef.current = new Set(ids);
      return undefined;
    }
    const unseen = ids.filter((id) => !seen.has(id));
    for (const id of ids) seen.add(id);
    if (unseen.length === 0 || streamEndMarker) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const id = unseen[0];
      if (!id) return;
      const target = turnRef.current?.querySelector<HTMLElement>(
        `[data-proposal-id="${CSS.escape(id)}"]`,
      );
      requestChatScroll(target);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [message.noteProposals, message.proposals, streamEndMarker, streaming]);

  useLayoutEffect(() => {
    const root = turnRef.current;
    const shelf = shelfRef.current;
    if (!root || !shelf || citations.length === 0 || message.content.length === 0) {
      setRibbonPaths([]);
      return;
    }

    const updatePaths = () => {
      const shelfRect = shelf.getBoundingClientRect();
      const nextPaths: RibbonPath[] = [];
      const visibleIds = new Set(visibleCitationsKey ? visibleCitationsKey.split("\u0000") : []);
      const tracing = sourcesOpen && activeCitationId !== null ? activeCitationId : null;

      for (const citation of citations) {
        if (!visibleIds.has(citation.id) || (tracing !== null && citation.id !== tracing)) {
          continue;
        }
        const escapedId = CSS.escape(citation.id);
        const bead = root.querySelector<HTMLElement>(`[data-citation-id="${escapedId}"]`);
        const row = root.querySelector<HTMLElement>(`[data-source-id="${escapedId}"]`);
        const number = bead?.querySelector<HTMLElement>(".citation-bead__number");
        if (!number || !row) {
          continue;
        }
        const beadRect = number.getBoundingClientRect();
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
  }, [citations, message.content, sourcesOpen, activeCitationId, visibleCitationsKey]);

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
      setSavedNote({ id: saved.id, title: saved.title, action: "saved" });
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
        <GlassAccordion className="tool-steps" tempo="quick" variant="tiles">
          <GlassAccordionItem value="tools">
            <GlassAccordionTrigger>
              <span className="tool-steps__heading">
                <span>{toolsSummaryLabel(message.tools)}</span>
                <span className="tool-steps__count">{message.tools.length}</span>
                {streaming && runningTool ? (
                  <span className="tool-steps__live">Working</span>
                ) : null}
              </span>
            </GlassAccordionTrigger>
            <GlassAccordionContent>
              <ol className="tool-steps__list">
                {message.tools.map((tool) => (
                  <li key={tool.toolCallId} className={`tool-step tool-step--${tool.status}`}>
                    <div className="tool-step__head">
                      <span className="tool-step__label">{toolLabel(tool.toolName)}</span>
                      {toolArgsSummary(tool.args) ? (
                        <span className="tool-step__args">{toolArgsSummary(tool.args)}</span>
                      ) : null}
                      <span className="tool-step__status" role="status">
                        {toolStatusLabel(tool.status)}
                      </span>
                    </div>
                    {tool.output ? (
                      <section
                        aria-label={tool.status === "error" ? "Failed tool output" : "Tool output"}
                      >
                        <pre className="tool-step__output">{tool.output}</pre>
                      </section>
                    ) : tool.status === "error" ? (
                      <p className="tool-step__error" role="alert">
                        Tool failed without details.
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            </GlassAccordionContent>
          </GlassAccordionItem>
        </GlassAccordion>
      ) : null}
      {streaming && runningTool ? (
        <p className="tool-activity" role="status">
          <span className="tool-activity__pulse" aria-hidden="true" />
          <span>{toolActivityLabel(runningTool)}</span>
        </p>
      ) : null}
      <div className="assistant-answer assistant-answer--chat markdown-prose" aria-busy={streaming}>
        {message.content.length > 0 ? (
          <MarkdownAnswer
            content={message.content}
            citations={citations}
            activeCitationId={activeCitationId}
            onCitationSelect={handleCitationSelect}
          />
        ) : streaming && !runningTool ? (
          <span className="typing-indicator" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        ) : message.status === "stopped" ? (
          <p className="assistant-empty">Reply stopped.</p>
        ) : null}
      </div>
      {streamEndMarker && streaming ? (
        <div className="stream-end-marker" data-stream-end-marker aria-hidden="true" />
      ) : null}

      {citations.length > 0 ? (
        <ProvenanceShelf
          messageId={message.id}
          citations={citations}
          visibleCitations={visibleCitations}
          hiddenSourceCount={hiddenSourceCount}
          showAllSources={showAllSources}
          onToggleShowAllSources={() => {
            if (showAllSources && isDesktop) {
              const activeInFirstFive = citations
                .slice(0, 5)
                .some((citation) => citation.id === activeCitationId);
              if (activeCitationId !== null && !activeInFirstFive) setActiveCitationId(null);
            }
            setShowAllSources((current) => !current);
          }}
          sourcesOpen={sourcesOpen}
          onToggleSources={() => setSourcesOpen((current) => !current)}
          activeCitationId={activeCitationId}
          onCitationToggle={(id) => setActiveCitationId((current) => (current === id ? null : id))}
          ribbonPaths={ribbonPaths}
          shelfRef={shelfRef}
        />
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

      {!streaming || showActions ? (
        <div className="message-footer">
          {!streaming ? (
            <time
              className="message-timestamp"
              dateTime={message.updatedAt}
              title={`Replied ${formatMessageTimestamp(message.updatedAt, timeZone)}`}
            >
              {formatMessageTimestamp(message.updatedAt, timeZone)}
            </time>
          ) : null}
          {showActions ? (
            <fieldset className="message-actions">
              <legend className="sr-only">Message actions</legend>
              {message.content.length > 0 ? (
                <button
                  type="button"
                  className={`message-action${copyStatus === "copied" ? " is-confirmed" : ""}`}
                  onClick={() => void handleCopy()}
                  disabled={actionsDisabled}
                  aria-label={
                    copyStatus === "copied"
                      ? "Copied"
                      : copyStatus === "error"
                        ? "Copy failed"
                        : "Copy"
                  }
                  title="Copy reply"
                >
                  {copyStatus === "copied" ? (
                    <CheckIcon />
                  ) : copyStatus === "error" ? (
                    <AlertIcon />
                  ) : (
                    <CopyIcon />
                  )}
                  <span className="message-action__label">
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
                  aria-label={message.status === "error" ? "Try again" : "Regenerate"}
                  title={message.status === "error" ? "Try again" : "Regenerate"}
                >
                  <RefreshIcon />
                  <span className="message-action__label">
                    {message.status === "error" ? "Try again" : "Regenerate"}
                  </span>
                </button>
              ) : null}
              {showMemoryAction ? (
                <button
                  type="button"
                  className="message-action"
                  onClick={() => void openProposal()}
                  disabled={actionsDisabled}
                  aria-label="Remember this"
                  title="Remember this"
                >
                  <MemoryIcon />
                  <span className="message-action__label">Remember this</span>
                </button>
              ) : null}
              {showNoteAction ? (
                <button
                  type="button"
                  className="message-action"
                  onClick={() => void openNoteDraft()}
                  disabled={actionsDisabled || noteDrafting}
                  aria-label="Save to notes"
                  title="Save to notes"
                >
                  <NotesIcon />
                  <span className="message-action__label">
                    {noteDrafting ? "Drafting note…" : "Save to notes"}
                  </span>
                </button>
              ) : null}
              {showFeedbackAction ? (
                <GlassDropdownMenu tempo="quick">
                  <GlassDropdownMenuTrigger asChild>
                    <button
                      ref={moreActionsRef}
                      type="button"
                      className="message-action message-action--more"
                      aria-label="More actions"
                      title="More actions"
                    >
                      <MoreIcon />
                    </button>
                  </GlassDropdownMenuTrigger>
                  <GlassDropdownMenuContent align="end">
                    <GlassDropdownMenuItem
                      className={message.feedback === "helpful" ? "is-active" : undefined}
                      disabled={actionsDisabled || feedbackBusy}
                      onSelect={() => void handleFeedback("helpful")}
                    >
                      <ThumbUpIcon />
                      Helpful
                    </GlassDropdownMenuItem>
                    <GlassDropdownMenuItem
                      className={message.feedback === "not_helpful" ? "is-active" : undefined}
                      disabled={actionsDisabled || feedbackBusy}
                      onSelect={() => void handleFeedback("not_helpful")}
                    >
                      <ThumbDownIcon />
                      Not helpful
                    </GlassDropdownMenuItem>
                  </GlassDropdownMenuContent>
                </GlassDropdownMenu>
              ) : null}
            </fieldset>
          ) : null}
        </div>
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
              Cancel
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

      {message.tools.map((tool) =>
        tool.toolName === "note_capture_url" && tool.status === "done" && tool.inboxItemId ? (
          <CaptureReviewCard key={tool.toolCallId} inboxItemId={tool.inboxItemId} />
        ) : null,
      )}

      {!streaming && onAcceptProposal && onDismissProposal
        ? message.proposals.map((proposal) => (
            <MemoryProposalCard
              key={proposal.id}
              proposal={proposal}
              onAccept={async (text) => {
                if (!onAcceptProposal) return;
                const memory = await onAcceptProposal(message, proposal, text);
                setSavedMemory(memory);
                setSavedMemoryAction(proposal.action);
              }}
              onDismiss={async () => {
                if (!onDismissProposal) return;
                await onDismissProposal(message, proposal);
              }}
            />
          ))
        : null}

      {!streaming && onAcceptNoteProposal && onDismissNoteProposal
        ? message.noteProposals.map((proposal) => (
            <NoteProposalCard
              key={proposal.id}
              proposal={proposal}
              onAccept={async (input) => {
                if (!onAcceptNoteProposal) return;
                const note = await onAcceptNoteProposal(message, proposal, input);
                if (note) {
                  setSavedNote({
                    id: note.id,
                    title: note.title,
                    action: proposal.action === "update" ? "updated" : "saved",
                  });
                } else {
                  setSavedNote({
                    id: proposal.targetNoteId ?? proposal.id,
                    title: proposal.targetTitle ?? proposal.title,
                    action: "deleted",
                  });
                }
              }}
              onDismiss={async () => {
                if (!onDismissNoteProposal) return;
                await onDismissNoteProposal(message, proposal);
              }}
            />
          ))
        : null}

      {savedMemory ? (
        <p className="memory-saved" role="status">
          <MemoryIcon />
          <span>
            {savedMemoryAction === "delete"
              ? "Memory deleted."
              : savedMemoryAction === "update"
                ? "Memory updated."
                : "Saved to memory."}
          </span>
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
          {noteBody.trim().length > 0 ? (
            <div className="note-field">
              <span className="memory-proposal__label">Preview</span>
              <NotePreview content={noteBody} />
            </div>
          ) : null}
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
          <span>
            {savedNote.action === "deleted"
              ? "Deleted note."
              : savedNote.action === "updated"
                ? "Updated note."
                : "Saved to notes."}
          </span>
          <Link to={notesPanePath({ kind: "note", id: savedNote.id })}>Open notes</Link>
        </p>
      ) : null}
    </div>
  );
}
