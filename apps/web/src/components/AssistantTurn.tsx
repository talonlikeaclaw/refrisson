import type {
  Citation,
  MemoryEntry,
  MemoryProposal,
  MessageFeedback,
  Note,
  NoteDraftResponse,
  NoteEpistemic,
  NoteInboxItem,
  NoteProposal,
  NoteProposalAcceptInput,
  NoteStatus,
  ProposalAction,
} from "@refrisson/shared";
import { proposalReviewPath } from "@refrisson/shared";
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
import {
  buildNoteProposalAcceptInput,
  initialNoteProposalDraft,
  type NoteProposalDraft,
  noteEpistemicLabels,
  noteEpistemicValues,
  noteProposalContentChanged,
  noteProposalRequiresBody,
  noteProposalRequiresTitle,
  noteStatusLabels,
  noteStatusValues,
  reviewByFromDateInput,
  reviewDateInputValue,
  withLiveNoteDefaults,
} from "../lib/noteProposal";
import {
  discardNoteInboxItem,
  getNote,
  getNoteInboxItem,
  promoteNoteInboxItem,
} from "../lib/notesApi";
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
import { InlineConfirm } from "./InlineConfirm";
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
import { GlassSelect } from "./liquid-glass/glass-select";
import { MarkdownAnswer } from "./MarkdownAnswer";
import { NotePreview } from "./NotePreview";
import { ReviewDateField } from "./ReviewDateField";
import { TextDiff } from "./TextDiff";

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

function CaptureReviewCard({ inboxItemId }: { inboxItemId: string }) {
  const [item, setItem] = useState<NoteInboxItem | null>(null);
  const [title, setTitle] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "moved" | "discarded" | "gone">(
    "loading",
  );
  const [busy, setBusy] = useState<"move" | "discard" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    let alive = true;
    getNoteInboxItem(inboxItemId)
      .then((full) => {
        if (!alive) return;
        setItem(full);
        setTitle(full.title);
        setTagsInput(full.tags.join(", "));
        setState("ready");
      })
      .catch(() => {
        if (alive) setState("gone");
      });
    return () => {
      alive = false;
    };
  }, [inboxItemId]);

  async function move() {
    if (!item || busy) return;
    const normalizedTitle = title.trim().replace(/\s+/g, " ");
    if (!normalizedTitle) {
      setError("Enter a note title.");
      return;
    }
    const tags = parseNoteTags(tagsInput);
    if (tags.length > 20) {
      setError("Use 20 tags or fewer.");
      return;
    }
    setBusy("move");
    setError(null);
    try {
      await promoteNoteInboxItem(inboxItemId, {
        title: normalizedTitle,
        body: item.body,
        tags,
        epistemic: item.epistemic ?? null,
      });
      setState("moved");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not move this capture to a note.");
      setBusy(null);
    }
  }

  async function discard() {
    if (busy) return;
    setBusy("discard");
    setError(null);
    try {
      await discardNoteInboxItem(inboxItemId);
      setState("discarded");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not discard this capture.");
      setBusy(null);
    }
  }

  if (state === "gone") return null;
  if (state === "moved") {
    return (
      <div
        className="memory-proposal memory-proposal--auto capture-review"
        data-capture-id={inboxItemId}
      >
        <p className="memory-proposal__label">Capture moved to notes.</p>
        <Link className="proposal-review-link" to="/notes">
          Open notes
        </Link>
      </div>
    );
  }
  if (state === "discarded") {
    return (
      <div
        className="memory-proposal memory-proposal--auto capture-review"
        data-capture-id={inboxItemId}
      >
        <p className="memory-proposal__label">Capture discarded.</p>
      </div>
    );
  }
  return (
    <div
      className="memory-proposal memory-proposal--auto capture-review"
      data-capture-id={inboxItemId}
    >
      <p className="memory-proposal__label">Review this capture</p>
      {item?.sourceUrl ? (
        <p className="memory-proposal__reason">
          <a href={item.sourceUrl} target="_blank" rel="noreferrer noopener">
            {item.sourceUrl}
          </a>
        </p>
      ) : null}
      {state === "ready" && item ? (
        <>
          <input
            className="memory-proposal__input"
            aria-label="Capture title"
            value={title}
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
            disabled={busy !== null}
          />
          <input
            className="memory-proposal__input"
            aria-label="Capture tags"
            value={tagsInput}
            placeholder="Tags (comma separated)"
            onChange={(event) => setTagsInput(event.target.value)}
            disabled={busy !== null}
          />
          <div className="capture-review__preview">
            <NotePreview content={item.body} />
          </div>
        </>
      ) : (
        <p className="memory-proposal__reason">Loading capture…</p>
      )}
      {error ? (
        <p className="memory-proposal__error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}
      <div className="memory-proposal__actions">
        {confirmDiscard ? (
          <InlineConfirm
            message="Discard this capture? This cannot be undone."
            confirmLabel="Discard capture"
            slideInstruction="Slide to discard capture"
            busy={busy !== null}
            onConfirm={() => void discard()}
            onCancel={() => setConfirmDiscard(false)}
          />
        ) : (
          <button
            type="button"
            className="button button--compact"
            onClick={() => setConfirmDiscard(true)}
            disabled={busy !== null || state !== "ready"}
          >
            Discard capture
          </button>
        )}
        <Link className="button button--compact" to="/notes">
          Open in Notes
        </Link>
        <button
          type="button"
          className="button button--primary button--compact"
          onClick={() => void move()}
          disabled={busy !== null || state !== "ready" || title.trim().length === 0}
        >
          {busy === "move" ? "Moving…" : "Move to note"}
        </button>
      </div>
    </div>
  );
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

  const isDelete = proposal.action === "delete";
  const isUpdate = proposal.action === "update";
  const isMerge = proposal.action === "merge";
  const actionLabel = isDelete
    ? "Delete this memory?"
    : isMerge
      ? "Merge these memories?"
      : isUpdate
        ? "Update this memory?"
        : "Save this as a memory?";
  return (
    <div className="memory-proposal memory-proposal--auto" data-proposal-id={proposal.id}>
      <p className="memory-proposal__label">{actionLabel}</p>
      {proposal.reason ? <p className="memory-proposal__reason">{proposal.reason}</p> : null}
      <Link className="proposal-review-link" to={proposalReviewPath("memory", proposal.id)}>
        Review in Proposals
      </Link>
      {(isUpdate || isMerge) && proposal.previousText ? (
        proposal.previousText.trim() === text.trim() ? (
          <p className="memory-proposal__reason">No changes yet.</p>
        ) : (
          <div className="proposal-diff">
            <span className="memory-proposal__label">{isMerge ? "Merged result" : "Changes"}</span>
            <TextDiff
              before={proposal.previousText}
              after={text.trim()}
              label={isMerge ? "Merged memory changes" : "Memory changes"}
              mode="words"
            />
          </div>
        )
      ) : null}
      {isDelete ? (
        <p className="memory-proposal__reason">{proposal.text}</p>
      ) : (
        <textarea
          className="memory-proposal__input"
          aria-label="Proposed memory text"
          value={text}
          rows={2}
          maxLength={500}
          onChange={(event) => setText(event.target.value)}
          disabled={busy !== null}
        />
      )}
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
          className={`button ${isDelete ? "button--danger" : "button--primary"} button--compact`}
          onClick={() => void save()}
          disabled={busy !== null || (!isDelete && text.trim().length === 0)}
        >
          {busy === "save"
            ? isDelete
              ? "Deleting…"
              : isMerge
                ? "Merging…"
                : "Saving…"
            : isDelete
              ? "Delete memory"
              : isMerge
                ? "Merge memories"
                : isUpdate
                  ? "Update memory"
                  : "Save memory"}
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
  onAccept: (input: NoteProposalAcceptInput) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<NoteProposalDraft>(() => initialNoteProposalDraft(proposal));
  const [bodyOpen, setBodyOpen] = useState(false);
  const [previousNote, setPreviousNote] = useState<Note | null>(null);
  const [previousLoading, setPreviousLoading] = useState(false);
  const [previousError, setPreviousError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (proposal.action !== "update" || !proposal.targetNoteId) return undefined;
    const controller = new AbortController();
    setPreviousLoading(true);
    setPreviousError(null);
    getNote(proposal.targetNoteId, controller.signal)
      .then((note) => {
        if (controller.signal.aborted) return;
        setPreviousNote(note);
        setDraft((current) => withLiveNoteDefaults(proposal, current, note));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setPreviousError("Could not load the current note for comparison.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviousLoading(false);
      });
    return () => controller.abort();
  }, [proposal.action, proposal.targetNoteId, proposal]);

  async function save() {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      await onAccept(buildNoteProposalAcceptInput(proposal, draft));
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

  function updateDraft(patch: Partial<NoteProposalDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function touchMetadata(
    patch: Partial<NoteProposalDraft>,
    key: keyof NoteProposalDraft["touched"],
  ) {
    setDraft((current) => ({
      ...current,
      ...patch,
      touched: { ...current.touched, [key]: true },
    }));
  }

  const isDelete = proposal.action === "delete";
  const isUpdate = proposal.action === "update";
  const showTitle = noteProposalContentChanged(proposal, "title");
  const showBody = noteProposalContentChanged(proposal, "body");
  const showTags = noteProposalContentChanged(proposal, "tags");
  const titleRequired = noteProposalRequiresTitle(proposal);
  const bodyRequired = noteProposalRequiresBody(proposal);
  const actionLabel = isDelete
    ? "Delete this note?"
    : isUpdate
      ? "Update this note?"
      : "Save this as a note?";
  const draftTitle = draft.title.trim().replace(/\s+/g, " ");
  const parsedTags = parseNoteTags(draft.tags);
  const parsedTagsText = parsedTags.join(", ");
  const previousTagsText = previousNote?.tags.join(", ") ?? "";
  const hasTitleDiff = showTitle && previousNote !== null && previousNote.title !== draftTitle;
  const hasTagsDiff = showTags && previousNote !== null && previousTagsText !== parsedTagsText;
  const hasBodyDiff = showBody && previousNote !== null && previousNote.body !== draft.body;
  const canSave =
    isDelete ||
    ((!titleRequired || draftTitle.length > 0) && (!bodyRequired || draft.body.trim().length > 0));
  return (
    <div
      className="memory-proposal memory-proposal--auto note-capture"
      data-proposal-id={proposal.id}
    >
      <p className="memory-proposal__label">{actionLabel}</p>
      {proposal.reason ? <p className="memory-proposal__reason">{proposal.reason}</p> : null}
      <Link className="proposal-review-link" to={proposalReviewPath("note", proposal.id)}>
        Review in Proposals
      </Link>
      {isDelete ? (
        <>
          <p className="memory-proposal__reason">{proposal.title}</p>
          {proposal.body.trim().length > 0 ? <NotePreview content={proposal.body} /> : null}
        </>
      ) : (
        <>
          {isUpdate ? (
            <div className="proposal-diff">
              <span className="memory-proposal__label">Changes</span>
              {previousLoading ? (
                <p className="memory-proposal__reason">Loading current note…</p>
              ) : previousNote ? (
                hasTitleDiff || hasTagsDiff || hasBodyDiff ? (
                  <>
                    {hasTitleDiff ? (
                      <div className="proposal-diff__row">
                        <span className="proposal-diff__label">Title</span>
                        <TextDiff
                          before={previousNote.title}
                          after={draftTitle}
                          label="Title changes"
                          mode="words"
                        />
                      </div>
                    ) : null}
                    {hasTagsDiff ? (
                      <div className="proposal-diff__row">
                        <span className="proposal-diff__label">Tags</span>
                        <TextDiff
                          before={previousTagsText}
                          after={parsedTagsText}
                          label="Tag changes"
                          mode="words"
                        />
                      </div>
                    ) : null}
                    {hasBodyDiff ? (
                      <div className="proposal-diff__row">
                        <span className="proposal-diff__label">Body</span>
                        <TextDiff
                          before={previousNote.body}
                          after={draft.body}
                          label="Body changes"
                          mode="lines"
                        />
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="memory-proposal__reason">No content changes.</p>
                )
              ) : previousError ? (
                <p className="memory-proposal__reason">{previousError}</p>
              ) : null}
            </div>
          ) : null}
          {showTitle ? (
            <div className="note-field">
              <label
                className="memory-proposal__label"
                htmlFor={`note-proposal-title-${proposal.id}`}
              >
                Note title
              </label>
              <input
                id={`note-proposal-title-${proposal.id}`}
                className="note-field__input"
                aria-label="Proposed note title"
                value={draft.title}
                onChange={(event) => updateDraft({ title: event.target.value })}
                maxLength={200}
                disabled={busy !== null}
              />
            </div>
          ) : null}
          {showTags ? (
            <div className="note-field">
              <label
                className="memory-proposal__label"
                htmlFor={`note-proposal-tags-${proposal.id}`}
              >
                Tags
              </label>
              <input
                id={`note-proposal-tags-${proposal.id}`}
                className="note-field__input"
                aria-label="Proposed note tags"
                value={draft.tags}
                onChange={(event) => updateDraft({ tags: event.target.value })}
                placeholder="garden, home"
                disabled={busy !== null}
              />
            </div>
          ) : null}
          {!isUpdate && showBody && draft.body.trim().length > 0 ? (
            <div className="note-field">
              <span className="memory-proposal__label">Preview</span>
              <NotePreview content={draft.body} />
            </div>
          ) : null}
          {showBody ? (
            <div className="note-field">
              <details
                className="note-disclosure note-body-disclosure"
                open={bodyOpen}
                onToggle={(event) => setBodyOpen(event.currentTarget.open)}
              >
                <summary className="note-disclosure__summary">
                  <span className="memory-proposal__label">Note body</span>
                  <ChevronIcon className="note-disclosure__chevron" />
                </summary>
                <div className="note-disclosure__body">
                  <label className="sr-only" htmlFor={`note-proposal-body-${proposal.id}`}>
                    Proposed note body
                  </label>
                  <textarea
                    id={`note-proposal-body-${proposal.id}`}
                    className="note-field__textarea note-capture__textarea"
                    aria-label="Proposed note body"
                    value={draft.body}
                    onChange={(event) => updateDraft({ body: event.target.value })}
                    maxLength={20_000}
                    rows={6}
                    disabled={busy !== null}
                  />
                </div>
              </details>
            </div>
          ) : null}
          <GlassSelect
            className="w-full"
            tempo="quick"
            disabled={busy !== null}
            label="Status"
            onValueChange={(value) => {
              if (value) touchMetadata({ status: value as NoteStatus }, "status");
            }}
            options={noteStatusValues.map((value) => ({ value, label: noteStatusLabels[value] }))}
            value={draft.status}
          />
          <GlassSelect
            className="w-full"
            tempo="quick"
            disabled={busy !== null}
            label="Evidence"
            onValueChange={(value) =>
              touchMetadata(
                { epistemic: value && value !== "none" ? (value as NoteEpistemic) : null },
                "epistemic",
              )
            }
            options={[
              { value: "none", label: "Not specified" },
              ...noteEpistemicValues.map((value) => ({
                value,
                label: noteEpistemicLabels[value],
              })),
            ]}
            value={draft.epistemic ?? "none"}
          />
          <div className="note-field">
            <span
              className="note-field__label"
              id={`note-proposal-review-date-label-${proposal.id}`}
            >
              Review by
            </span>
            <ReviewDateField
              labelledBy={`note-proposal-review-date-label-${proposal.id}`}
              disabled={busy !== null}
              onChange={(value) =>
                touchMetadata({ reviewBy: reviewByFromDateInput(value) }, "reviewBy")
              }
              value={reviewDateInputValue(draft.reviewBy)}
            />
          </div>
        </>
      )}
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
          className={`button ${isDelete ? "button--danger" : "button--primary"} button--compact`}
          onClick={() => void save()}
          disabled={busy !== null || !canSave}
        >
          {busy === "save"
            ? isDelete
              ? "Deleting…"
              : "Saving…"
            : isDelete
              ? "Delete note"
              : isUpdate
                ? "Update note"
                : "Save note"}
        </button>
      </div>
    </div>
  );
}

export function AssistantTurn({
  message,
  timeZone,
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
  const runningTool = message.tools.find((tool) => tool.status === "running") ?? null;
  const [activeCitationId, setActiveCitationId] = useState<string | null>(null);
  const [citationScroll, setCitationScroll] = useState<{
    id: string;
    nonce: number;
  } | null>(null);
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
  const visibleCitations = showAllSources
    ? citations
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
    const sync = () => setSourcesOpen(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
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
    const ids = [...message.proposals.map((p) => p.id), ...message.noteProposals.map((p) => p.id)];
    const seen = seenProposalIdsRef.current;
    if (seen === null) {
      seenProposalIdsRef.current = new Set(ids);
      return undefined;
    }
    const unseen = ids.filter((id) => !seen.has(id));
    for (const id of ids) seen.add(id);
    if (unseen.length === 0) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const id = unseen[0];
      if (!id) return;
      const target = turnRef.current?.querySelector<HTMLElement>(
        `[data-proposal-id="${CSS.escape(id)}"]`,
      );
      requestChatScroll(target);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [message.noteProposals, message.proposals]);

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

      {citations.length > 0 ? (
        <section
          className={`provenance-shelf${sourcesOpen ? "" : " is-collapsed"}${sourcesOpen && activeCitationId !== null ? " is-tracing" : ""}`}
          ref={shelfRef}
          aria-label="Sources used in this answer"
        >
          {ribbonPaths.length > 0 ? (
            <svg className="ribbon-layer" aria-hidden="true">
              {ribbonPaths.map((path) =>
                sourcesOpen && activeCitationId !== null && path.id !== activeCitationId ? null : (
                  <path
                    key={path.id}
                    d={path.d}
                    className={`ribbon ribbon--${path.kind}${path.id === activeCitationId ? " is-active" : ""}`}
                  />
                ),
              )}
            </svg>
          ) : null}

          <div className="shelf-head">
            <h2 className="shelf-title">
              Sources
              <span className="shelf-count" aria-hidden="true">
                {citations.length}
              </span>
            </h2>
            <span className="shelf-hint">Select a number or source</span>
            <button
              type="button"
              className="shelf-toggle"
              aria-expanded={sourcesOpen}
              aria-controls={`source-body-${message.id}`}
              aria-label={sourcesOpen ? "Hide sources" : "Show sources"}
              onClick={() => setSourcesOpen((current) => !current)}
            >
              <span>{sourcesOpen ? "Hide" : "Show"}</span>
              <ChevronIcon className={`shelf-toggle__chevron${sourcesOpen ? " is-open" : ""}`} />
            </button>
          </div>

          <div className="source-body" id={`source-body-${message.id}`} hidden={!sourcesOpen}>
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
                    data-content-hash={citation.contentHash}
                    data-excerpt-hash={citation.excerptHash}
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

                    <div className="source-detail" id={detailId} hidden={!isActive}>
                      {isActive && citation.quote ? (
                        <blockquote>{citation.quote}</blockquote>
                      ) : null}
                      {isActive && citation.snippet ? <p>{citation.snippet}</p> : null}
                      {isActive && sourceUrl ? (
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
          </div>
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

      {onAcceptProposal && onDismissProposal
        ? message.proposals.map((proposal) => (
            <AutoProposalCard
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

      {onAcceptNoteProposal && onDismissNoteProposal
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
          <Link to="/notes">Open notes</Link>
        </p>
      ) : null}
    </div>
  );
}
