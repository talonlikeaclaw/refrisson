import type {
  Note,
  NoteContradiction,
  NoteEpistemic,
  NoteEpistemicFilter,
  NoteInboxItem,
  NoteInboxSummary,
  NoteLinkOccurrence,
  NoteLinkTarget,
  NoteRelatedSuggestion,
  NoteReviewResponse,
  NoteStatus,
  NoteSummary,
} from "@refrisson/shared";
import { NOTE_BODY_MAX_CHARS } from "@refrisson/shared";
import { toast } from "@ui-sdk/react/toast";
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useOutletContext } from "react-router-dom";
import type { ShellContext } from "../components/AppShell";
import {
  AlertIcon,
  BackIcon,
  CheckIcon,
  ChevronIcon,
  ExternalLinkIcon,
  HistoryIcon,
  NotesIcon,
  PlusIcon,
  TrashIcon,
} from "../components/Icons";
import { InlineConfirm } from "../components/InlineConfirm";
import { LiquidButton, LiquidInput, LiquidTabs } from "../components/LiquidControls";
import { GlassCounter } from "../components/liquid-glass/glass-counter";
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuLabel,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuTrigger,
} from "../components/liquid-glass/glass-menu";
import { GlassSearch } from "../components/liquid-glass/glass-search";
import { GlassSelect } from "../components/liquid-glass/glass-select";
import { NotePreview } from "../components/NotePreview";
import { CaptureForm, type CaptureKind } from "../components/notes/CaptureForm";
import { NoteEditor } from "../components/notes/NoteEditor";
import { NotesLibrary } from "../components/notes/NotesLibrary";
import {
  captureSourceLabel,
  epistemicLabels,
  epistemicValues,
  statusLabels,
  statusValues,
} from "../components/notes/noteLabels";
import { ReviewDateField } from "../components/ReviewDateField";
import { ReviewDisclosure } from "../components/ReviewDisclosure";
import { ApiError } from "../lib/apiClient";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { formatMemoryDate, formatReviewWeek, parseNoteTags } from "../lib/chat";
import {
  createNote,
  deleteNote,
  discardNoteInboxItem,
  getNote,
  getNoteBacklinks,
  getNoteInboxItem,
  getRelatedNotes,
  ingestNote,
  listNoteContradictions,
  listNoteInbox,
  listNoteReviews,
  listNotes,
  promoteNoteInboxItem,
  resolveNoteContradiction,
  reviewNote,
  updateNote,
} from "../lib/notesApi";
import {
  type NotesPane,
  notesInboxListPath,
  notesLibraryPath,
  notesPaneFromSearch,
  notesPaneKey,
  notesPanePath,
} from "../lib/notesNavigation";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import {
  formatReviewDate,
  reviewByFromDateInput,
  reviewDateInputValue,
  sameReviewDate,
} from "../lib/reviewDates";
import { useUnsavedChanges } from "../lib/unsavedChanges";
import { usePendingProposalCount } from "../lib/usePendingProposalCount";

function collectTags(notes: readonly NoteSummary[]): string[] {
  return [...new Set(notes.flatMap((note) => note.tags))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function parseStatusParam(value: string | null): NoteStatus | null {
  if (value === "all") return null;
  return statusValues.includes(value as NoteStatus) ? (value as NoteStatus) : "active";
}

function parseEvidenceParam(value: string | null): NoteEpistemicFilter | null {
  return value === "verified" || value === "assumption" || value === "opinion" || value === "none"
    ? value
    : null;
}

function listFilterSerial(params: URLSearchParams): string {
  return JSON.stringify({
    q: params.get("q") ?? "",
    status: params.get("status") ?? "active",
    tag: params.get("tag") ?? "",
    evidence: params.get("evidence") ?? "",
  });
}
// Last full tag list for this document, keyed by account so the tags
// selector renders immediately on return visits instead of popping in
// after the notes fetch. Refreshed in the background on every load.
let allTagsCache: { accountId: string; tags: string[] } | null = null;

export function NotesPage() {
  const refreshSignal = useAppRefreshSignal("notes");
  const { accountId } = useOutletContext<ShellContext>();
  const pendingProposalCount = usePendingProposalCount("note");
  const location = useLocation();
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(location.search);
  const pane = notesPaneFromSearch(searchParams);
  const navigationKey = notesPaneKey(pane);
  const creating = pane?.kind === "new";
  const captureOpen = pane?.kind === "capture";
  const editingId = pane?.kind === "note" ? pane.id : null;
  const inboxEditingId = pane?.kind === "inbox" ? pane.id : null;
  const inboxOpen = inboxEditingId !== null;
  const noteEditing = creating || editingId !== null;
  const editorOpen = pane !== null;
  const inboxListView = searchParams.get("view") === "inbox";
  const directEntryPaneRef = useRef(pane !== null);
  const targetedMaintenance = location.hash === "#note-review-title";
  const targetedContradictions = location.hash === "#note-contradictions-title";
  const fromReview = (location.state as { returnTo?: unknown } | null)?.returnTo === "/review";
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [allTags, setAllTags] = useState<string[]>(() =>
    allTagsCache?.accountId === accountId ? allTagsCache.tags : [],
  );
  useEffect(() => {
    if (allTags.length > 0) allTagsCache = { accountId, tags: allTags };
  }, [accountId, allTags]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [appliedQuery, setAppliedQuery] = useState(() => searchParams.get("q") ?? "");
  const [debouncedQuery, setDebouncedQuery] = useState(() => searchParams.get("q") ?? "");
  const [searchResetKey, setSearchResetKey] = useState(0);
  const [tagFilter, setTagFilter] = useState<string | null>(() => searchParams.get("tag"));
  const [statusFilter, setStatusFilter] = useState<NoteStatus | null>(() =>
    parseStatusParam(searchParams.get("status")),
  );
  const [evidenceFilter, setEvidenceFilter] = useState<NoteEpistemicFilter | null>(() =>
    parseEvidenceParam(searchParams.get("evidence")),
  );
  const lastFilterSerialRef = useRef(listFilterSerial(searchParams));
  const [reviewData, setReviewData] = useState<NoteReviewResponse | null>(null);
  const [reviewsLoaded, setReviewsLoaded] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(() => location.hash === "#note-review-title");
  const [contradictionsOpen, setContradictionsOpen] = useState(
    () => location.hash === "#note-contradictions-title",
  );
  const [contradictions, setContradictions] = useState<NoteContradiction[]>([]);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [reviewsReloadKey, setReviewsReloadKey] = useState(0);
  const [reviewWorkingId, setReviewWorkingId] = useState<string | null>(null);
  const [reviewActionError, setReviewActionError] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const [archiveConfirm, setArchiveConfirm] = useState<{
    itemId: string;
    noteId: string;
  } | null>(null);
  const [inboxItems, setInboxItems] = useState<NoteInboxSummary[]>([]);
  const [inboxLoaded, setInboxLoaded] = useState(false);
  const [inboxListError, setInboxListError] = useState<string | null>(null);
  const [inboxReloadKey, setInboxReloadKey] = useState(0);
  const [inboxItem, setInboxItem] = useState<NoteInboxItem | null>(null);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [inboxTitle, setInboxTitle] = useState("");
  const [inboxTagsInput, setInboxTagsInput] = useState("");
  const [inboxEpistemic, setInboxEpistemic] = useState<NoteEpistemic | "">("");
  const [inboxBody, setInboxBody] = useState("");
  const [inboxSaving, setInboxSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const [captureKind, setCaptureKind] = useState<CaptureKind>("url");
  const [captureUrl, setCaptureUrl] = useState("");
  const [captureText, setCaptureText] = useState("");
  const [captureTitle, setCaptureTitle] = useState("");
  const [captureTags, setCaptureTags] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [title, setTitle] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [epistemic, setEpistemic] = useState<NoteEpistemic | "">("");
  const [status, setStatus] = useState<NoteStatus>("active");
  const [reviewDate, setReviewDate] = useState("");
  const [body, setBody] = useState("");
  const [bodyOpen, setBodyOpen] = useState(false);
  const [relatedNotes, setRelatedNotes] = useState<NoteRelatedSuggestion[]>([]);
  const [relatedLinks, setRelatedLinks] = useState<NoteLinkOccurrence[]>([]);
  const [relatedLinksBody, setRelatedLinksBody] = useState("");
  const [relatedError, setRelatedError] = useState<string | null>(null);
  const [backlinks, setBacklinks] = useState<NoteLinkTarget[]>([]);
  const relatedControllerRef = useRef<AbortController | null>(null);
  const relatedRequestRef = useRef(0);
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteReloadKey, setNoteReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [noteActionError, setNoteActionError] = useState<string | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<NotesPane | null>(null);
  const editorHeadingRef = useRef<HTMLHeadingElement>(null);
  const captureHeadingRef = useRef<HTMLHeadingElement>(null);
  const inboxHeadingRef = useRef<HTMLHeadingElement>(null);
  const inboxSectionHeadingRef = useRef<HTMLHeadingElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const hydratedRef = useRef<
    { kind: "note"; note: Note } | { kind: "inbox"; item: NoteInboxItem } | null
  >(null);
  const prevEditorOpenRef = useRef<boolean | null>(null);
  const panePushedRef = useRef(false);
  const editorPaneRef = useRef<HTMLElement>(null);
  const relatedReady =
    (pane?.kind === "note" || pane?.kind === "new") && !noteLoading && !noteError;
  async function refreshRelated(overrides?: { title?: string; tagsInput?: string; body?: string }) {
    if (!relatedReady && overrides === undefined) return;
    relatedControllerRef.current?.abort();
    const controller = new AbortController();
    relatedControllerRef.current = controller;
    const requestId = ++relatedRequestRef.current;
    setRelatedError(null);
    try {
      const input = {
        ...(activeNote ? { noteId: activeNote.id } : {}),
        title: overrides?.title ?? title,
        tags: parseNoteTags(overrides?.tagsInput ?? tagsInput),
        body: overrides?.body ?? body,
      };
      const relatedResult = await getRelatedNotes(input, controller.signal);
      if (requestId !== relatedRequestRef.current) return;
      setRelatedNotes(relatedResult.related);
      setRelatedLinks(relatedResult.links);
      setRelatedLinksBody(input.body);
    } catch (cause) {
      if (controller.signal.aborted || requestId !== relatedRequestRef.current) return;
      setRelatedError(cause instanceof Error ? cause.message : "Could not load related notes.");
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshRelated reads the latest draft state; the listed draft fields are its triggers.
  useEffect(() => {
    if (!relatedReady) return undefined;
    const timer = window.setTimeout(() => void refreshRelated(), 400);
    return () => window.clearTimeout(timer);
  }, [relatedReady, title, tagsInput, activeNote?.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refetch backlinks when the opened note identity changes.
  useEffect(() => {
    const controller = new AbortController();
    if (pane?.kind === "note" && activeNote && !noteLoading) {
      void getNoteBacklinks(activeNote.id, controller.signal)
        .then((result) => setBacklinks(result.backlinks))
        .catch(() => {
          if (!controller.signal.aborted) setBacklinks([]);
        });
    }
    return () => controller.abort();
  }, [pane?.kind, activeNote?.id, noteLoading]);
  useEffect(
    () => () => {
      relatedControllerRef.current?.abort();
    },
    [],
  );
  function escapeLinkTitle(value: string): string {
    return value.replace(/([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "\\$1");
  }
  function insertRelatedLink(suggestion: NoteRelatedSuggestion) {
    const marker = `[[${escapeLinkTitle(suggestion.title)}]]`;
    const nextBody =
      body.trim().length > 0 ? `${body.replace(/\s*$/, "")}\n\n${marker}\n` : `${marker}\n`;
    setBody(nextBody);
    setBodyOpen(true);
    void refreshRelated({ body: nextBody });
    window.requestAnimationFrame(() => {
      document.getElementById("note-body-input")?.focus();
    });
  }
  function openLinkedNote(ref: NoteLinkTarget) {
    const summary =
      notes.find((note) => note.id === ref.id) ??
      ({
        id: ref.id,
        title: ref.title,
        tags: [],
        excerpt: "",
        sourceMessageId: null,
        epistemic: null,
        status: "active",
        reviewBy: null,
        createdAt: "",
        updatedAt: "",
      } satisfies NoteSummary);
    requestOpenNote(summary);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: navigationKey identifies each route entry; pane derives from it.
  useLayoutEffect(() => {
    const wasEditor = prevEditorOpenRef.current;
    if (editorPaneRef.current) editorPaneRef.current.scrollTop = 0;
    prevEditorOpenRef.current = pane !== null;
    const hydrated = hydratedRef.current;
    const hydratedMatches =
      (pane?.kind === "note" && hydrated?.kind === "note" && hydrated.note.id === pane.id) ||
      (pane?.kind === "inbox" && hydrated?.kind === "inbox" && hydrated.item.id === pane.id);
    if (hydrated && !hydratedMatches) hydratedRef.current = null;
    setPendingSwitch(null);
    setCaptureError(null);
    setCaptureKind("url");
    setCaptureUrl("");
    setCaptureText("");
    setCaptureTitle("");
    setCaptureTags("");
    setInboxItem(null);
    setInboxLoading(pane?.kind === "inbox" && !hydratedMatches);
    setInboxError(null);
    setConfirmDiscard(false);
    setActiveNote(null);
    setTitle("");
    setTagsInput("");
    setEpistemic("");
    setStatus("active");
    setReviewDate("");
    setBody("");
    setRelatedNotes([]);
    setRelatedLinks([]);
    setRelatedError(null);
    setBacklinks([]);
    setBodyOpen(pane?.kind === "new");
    setNoteLoading(pane?.kind === "note" && !hydratedMatches);
    setNoteError(null);
    setConfirmDelete(false);
    setNoteActionError(null);
    if (wasEditor && pane === null) {
      panePushedRef.current = false;
      restoreFocus();
    }
  }, [navigationKey]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const serial = listFilterSerial(params);
    if (serial === lastFilterSerialRef.current) return;
    lastFilterSerialRef.current = serial;
    setAppliedQuery(params.get("q") ?? "");
    setTagFilter(params.get("tag"));
    setStatusFilter(parseStatusParam(params.get("status")));
    setEvidenceFilter(parseEvidenceParam(params.get("evidence")));
    setSearchResetKey((current) => current + 1);
  }, [location.search]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(appliedQuery), 250);
    return () => window.clearTimeout(timer);
  }, [appliedQuery]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    listNotes(debouncedQuery, tagFilter, statusFilter, evidenceFilter, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setNotes(response.notes);
        const fetchedTags = collectTags(response.notes);
        const unfilteredByStatus = !debouncedQuery && !tagFilter && !evidenceFilter;
        if (unfilteredByStatus && statusFilter === null) {
          setAllTags(fetchedTags);
        } else {
          setAllTags((current) =>
            [...new Set([...current, ...fetchedTags])].sort((left, right) =>
              left.localeCompare(right),
            ),
          );
          if (unfilteredByStatus) {
            // Default Active view: harvest tags from every status so the tag
            // menu still lists tags that only exist on stale/archived notes.
            void listNotes("", null, null, null, controller.signal)
              .then((all) => {
                if (!controller.signal.aborted) setAllTags(collectTags(all.notes));
              })
              .catch(() => undefined);
          }
        }
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setError(cause instanceof Error ? cause.message : "Could not load notes.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey, debouncedQuery, tagFilter, statusFilter, evidenceFilter, refreshSignal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: noteReloadKey retries the fetch.
  useEffect(() => {
    if (!editingId) return undefined;
    const hydrated = hydratedRef.current;
    if (hydrated?.kind === "note" && hydrated.note.id === editingId) {
      hydratedRef.current = null;
      const note = hydrated.note;
      setActiveNote(note);
      setTitle(note.title);
      setTagsInput(note.tags.join(", "));
      setEpistemic(note.epistemic ?? "");
      setStatus(note.status);
      setReviewDate(reviewDateInputValue(note.reviewBy));
      setBody(note.body);
      setBodyOpen(false);
      setNoteLoading(false);
      setNoteError(null);
      return undefined;
    }
    const controller = new AbortController();
    setNoteLoading(true);
    setNoteError(null);
    setConfirmDelete(false);
    getNote(editingId, controller.signal)
      .then((note) => {
        if (controller.signal.aborted) return;
        setActiveNote(note);
        setTitle(note.title);
        setTagsInput(note.tags.join(", "));
        setEpistemic(note.epistemic ?? "");
        setStatus(note.status);
        setReviewDate(reviewDateInputValue(note.reviewBy));
        setBody(note.body);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setNoteError(cause instanceof Error ? cause.message : "Could not load this note.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setNoteLoading(false);
      });
    return () => controller.abort();
  }, [editingId, noteReloadKey, navigationKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: navigationKey re-enters a pane after replace navigation to the same id.
  useEffect(() => {
    if (!inboxEditingId) return undefined;
    const hydrated = hydratedRef.current;
    if (hydrated?.kind === "inbox" && hydrated.item.id === inboxEditingId) {
      hydratedRef.current = null;
      const item = hydrated.item;
      setInboxItem(item);
      setInboxTitle(item.title);
      setInboxTagsInput(item.tags.join(", "));
      setInboxEpistemic(item.epistemic ?? "");
      setInboxBody(item.body);
      setInboxLoading(false);
      setInboxError(null);
      return undefined;
    }
    const controller = new AbortController();
    setInboxLoading(true);
    setInboxError(null);
    setConfirmDiscard(false);
    getNoteInboxItem(inboxEditingId, controller.signal)
      .then((item) => {
        if (controller.signal.aborted || item.id !== inboxEditingId) return;
        setInboxItem(item);
        setInboxTitle(item.title);
        setInboxTagsInput(item.tags.join(", "));
        setInboxEpistemic(item.epistemic ?? "");
        setInboxBody(item.body);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setInboxError(cause instanceof Error ? cause.message : "Could not load this capture.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setInboxLoading(false);
      });
    return () => controller.abort();
  }, [inboxEditingId, navigationKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reviewsReloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setReviewsError(null);
    Promise.all([listNoteReviews(controller.signal), listNoteContradictions(controller.signal)])
      .then(([reviews, register]) => {
        if (controller.signal.aborted) return;
        setReviewData(reviews);
        setContradictions(register.contradictions);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setReviewsError(cause instanceof Error ? cause.message : "Could not load note reviews.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setReviewsLoaded(true);
      });
    return () => controller.abort();
  }, [reviewsReloadKey, refreshSignal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: inboxReloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setInboxListError(null);
    setInboxLoaded(false);
    listNoteInbox(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setInboxItems(response.items);
        setInboxLoaded(true);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setInboxListError(cause instanceof Error ? cause.message : "Could not load the inbox.");
        setInboxLoaded(true);
      });
    return () => controller.abort();
  }, [inboxReloadKey, refreshSignal]);

  function refreshReviews() {
    setReviewsReloadKey((current) => current + 1);
  }

  function refreshInbox() {
    setInboxReloadKey((current) => current + 1);
  }

  function rememberTrigger(trigger?: HTMLElement | null, fallbackId?: string) {
    if (editorOpen) return;
    const active = trigger ?? document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) {
      returnFocusRef.current = active;
      return;
    }
    if (fallbackId) {
      const fallback = document.getElementById(fallbackId);
      if (fallback instanceof HTMLElement) returnFocusRef.current = fallback;
    }
  }

  function restoreFocus() {
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    window.requestAnimationFrame(() => {
      if (target?.isConnected) target.focus();
      else document.getElementById("notes-new-button")?.focus();
    });
  }

  function jumpToHeading(heading: HTMLElement | null) {
    if (!heading) return;
    heading.scrollIntoView({ block: "start" });
    heading.focus();
  }

  function replaceListParams(mutate: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(location.search);
    mutate(params);
    lastFilterSerialRef.current = listFilterSerial(params);
    const query = params.toString();
    navigate(query ? `/notes?${query}` : "/notes", { replace: true });
  }

  function handleSearchChange(next: string) {
    const trimmed = next.trim();
    setAppliedQuery(trimmed);
    setConfirmDelete(false);
    replaceListParams((params) => {
      if (trimmed) params.set("q", trimmed);
      else params.delete("q");
    });
  }

  function clearFilters() {
    setAppliedQuery("");
    setDebouncedQuery("");
    setSearchResetKey((current) => current + 1);
    setTagFilter(null);
    setStatusFilter("active");
    setEvidenceFilter(null);
    setConfirmDelete(false);
    replaceListParams((params) => {
      params.delete("q");
      params.delete("tag");
      params.delete("evidence");
      params.delete("status");
    });
  }

  function selectTag(tag: string | null) {
    setTagFilter(tag);
    setConfirmDelete(false);
    replaceListParams((params) => {
      if (tag) params.set("tag", tag);
      else params.delete("tag");
    });
  }

  function selectStatusFilter(value: NoteStatus | null) {
    setStatusFilter(value);
    setConfirmDelete(false);
    replaceListParams((params) => {
      if (value === null) params.set("status", "all");
      else if (value === "active") params.delete("status");
      else params.set("status", value);
    });
  }

  function selectEvidenceFilter(value: NoteEpistemicFilter | null) {
    setEvidenceFilter(value);
    setConfirmDelete(false);
    replaceListParams((params) => {
      if (value) params.set("evidence", value);
      else params.delete("evidence");
    });
  }

  function resetCaptureFields() {
    setCaptureKind("url");
    setCaptureUrl("");
    setCaptureText("");
    setCaptureTitle("");
    setCaptureTags("");
  }

  function openPane(next: NotesPane, replace = pane !== null) {
    panePushedRef.current = !replace;
    navigate(notesPanePath(next, location.search), { replace });
  }

  function openPaneAfterCommit(next: NotesPane) {
    unsavedGuard.navigateAfterCommit(notesPanePath(next, location.search), { replace: true });
  }

  function requestOpenNote(note: NoteSummary, trigger?: HTMLElement | null) {
    if (pane?.kind === "note" && pane.id === note.id) return;
    if (hasUnsavedDraft()) {
      rememberTrigger(trigger);
      setPendingSwitch({ kind: "note", id: note.id });
      return;
    }
    rememberTrigger(trigger);
    openPane({ kind: "note", id: note.id });
  }

  function requestStartCreate(trigger?: HTMLElement | null) {
    if (hasUnsavedDraft()) {
      rememberTrigger(trigger, "notes-new-button");
      setPendingSwitch({ kind: "new" });
      return;
    }
    rememberTrigger(trigger, "notes-new-button");
    openPane({ kind: "new" });
  }

  function requestStartCapture(trigger?: HTMLElement | null) {
    if (hasUnsavedDraft()) {
      rememberTrigger(trigger, "notes-capture-button");
      setPendingSwitch({ kind: "capture" });
      return;
    }
    rememberTrigger(trigger, "notes-capture-button");
    openPane({ kind: "capture" });
  }

  function requestOpenInbox(item: NoteInboxSummary, trigger?: HTMLElement | null) {
    if (pane?.kind === "inbox" && pane.id === item.id) return;
    if (hasUnsavedDraft()) {
      rememberTrigger(trigger);
      setPendingSwitch({ kind: "inbox", id: item.id });
      return;
    }
    rememberTrigger(trigger);
    openPane({ kind: "inbox", id: item.id });
  }

  function requestCloseEditor() {
    if (panePushedRef.current || !directEntryPaneRef.current) {
      navigate(-1);
    } else {
      navigate(notesLibraryPath(location.search), { replace: true });
    }
  }

  function confirmPendingSwitch() {
    const action = pendingSwitch;
    setPendingSwitch(null);
    if (!action) return;
    unsavedGuard.navigateAfterCommit(notesPanePath(action, location.search), { replace: true });
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextTitle = title.trim().replace(/\s+/g, " ");
    if (!nextTitle) {
      setNoteActionError("Enter a note title.");
      return;
    }
    const tags = parseNoteTags(tagsInput);
    if (tags.length > 20) {
      setNoteActionError("Use 20 tags or fewer.");
      return;
    }
    setSaving(true);
    setNoteActionError(null);
    setConfirmDelete(false);
    const reviewBy = reviewByFromDateInput(reviewDate);
    try {
      const saved =
        creating || !editingId
          ? await createNote({
              title: nextTitle,
              body,
              tags,
              epistemic: epistemic || null,
              status,
              reviewBy,
            })
          : await updateNote(editingId, {
              title: nextTitle,
              body,
              tags,
              epistemic: epistemic || null,
              status,
              reviewBy,
            });
      setAllTags((current) =>
        [...new Set([...current, ...saved.tags])].sort((left, right) => left.localeCompare(right)),
      );
      if (creating) {
        hydratedRef.current = { kind: "note", note: saved };
        openPaneAfterCommit({ kind: "note", id: saved.id });
      } else {
        setActiveNote(saved);
        setTitle(saved.title);
        setTagsInput(saved.tags.join(", "));
        setEpistemic(saved.epistemic ?? "");
        setStatus(saved.status);
        setReviewDate(reviewDateInputValue(saved.reviewBy));
        setBody(saved.body);
        setBodyOpen(false);
      }
      refreshReviews();
      setReloadKey((current) => current + 1);
      toast.success("Note saved.", { id: "notes-status" });
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setNoteActionError(cause instanceof Error ? cause.message : "Could not save this note.");
    } finally {
      setSaving(false);
    }
  }

  async function handleCapture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedTitle = captureTitle.trim().replace(/\s+/g, " ");
    const tags = parseNoteTags(captureTags);
    if (tags.length > 20) {
      setCaptureError("Use 20 tags or fewer.");
      return;
    }
    if (captureKind === "url" && captureUrl.trim().length === 0) {
      setCaptureError("Enter a page URL.");
      return;
    }
    if (captureKind === "text" && captureText.trim().length === 0) {
      setCaptureError("Enter text to capture.");
      return;
    }
    setCapturing(true);
    setCaptureError(null);
    try {
      let item: NoteInboxItem;
      if (captureKind === "url") {
        item = await ingestNote({
          kind: "url",
          url: captureUrl.trim(),
          ...(normalizedTitle ? { title: normalizedTitle } : {}),
          tags,
        });
      } else {
        item = await ingestNote({
          kind: "text",
          text: captureText,
          ...(normalizedTitle ? { title: normalizedTitle } : {}),
          tags,
        });
      }
      hydratedRef.current = { kind: "inbox", item };
      setAllTags((current) =>
        [...new Set([...current, ...item.tags])].sort((left, right) => left.localeCompare(right)),
      );
      openPaneAfterCommit({ kind: "inbox", id: item.id });
      refreshInbox();
      refreshReviews();
      setReloadKey((current) => current + 1);
      toast.success("Capture saved for review.", { id: "notes-status" });
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setCaptureError(cause instanceof Error ? cause.message : "Could not capture this note.");
    } finally {
      setCapturing(false);
    }
  }

  async function handlePromoteInbox(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inboxEditingId) return;
    const normalizedTitle = inboxTitle.trim().replace(/\s+/g, " ");
    if (!normalizedTitle) {
      setInboxError("Enter a note title.");
      return;
    }
    const tags = parseNoteTags(inboxTagsInput);
    if (tags.length > 20) {
      setInboxError("Use 20 tags or fewer.");
      return;
    }
    setInboxSaving(true);
    setInboxError(null);
    setConfirmDiscard(false);
    try {
      const saved = await promoteNoteInboxItem(inboxEditingId, {
        title: normalizedTitle,
        body: inboxBody,
        tags,
        epistemic: inboxEpistemic || null,
      });
      hydratedRef.current = { kind: "note", note: saved };
      setAllTags((current) =>
        [...new Set([...current, ...saved.tags])].sort((left, right) => left.localeCompare(right)),
      );
      openPaneAfterCommit({ kind: "note", id: saved.id });
      refreshInbox();
      refreshReviews();
      setReloadKey((current) => current + 1);
      toast.success("Capture moved to notes.", { id: "notes-status" });
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setInboxError(cause instanceof Error ? cause.message : "Could not move this capture.");
    } finally {
      setInboxSaving(false);
    }
  }

  async function handleDiscardInbox() {
    if (!inboxEditingId) return;
    setInboxSaving(true);
    setInboxError(null);
    try {
      await discardNoteInboxItem(inboxEditingId);
      unsavedGuard.navigateAfterCommit(notesInboxListPath(location.search), { replace: true });
      refreshInbox();
      toast.success("Capture discarded.", { id: "notes-status" });
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setInboxError(cause instanceof Error ? cause.message : "Could not discard this capture.");
      throw cause;
    } finally {
      setInboxSaving(false);
    }
  }

  function toggleReviewOpen() {
    setReviewOpen((current) => !current);
  }

  async function handleReview(note: NoteSummary, reviewId: string) {
    setReviewWorkingId(note.id);
    setReviewActionError(null);
    try {
      const updated = await reviewNote(note.id);
      if (editingId === note.id) {
        setActiveNote(updated);
        setStatus(updated.status);
        setReviewDate(reviewDateInputValue(updated.reviewBy));
      }
      refreshReviews();
      setReloadKey((current) => current + 1);
      toast.success("Note marked reviewed.", { id: "notes-status" });
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setReviewActionError({
        id: reviewId,
        message: cause instanceof Error ? cause.message : "Could not review this note.",
      });
    } finally {
      setReviewWorkingId(null);
    }
  }

  async function handleResolveContradiction(item: NoteContradiction, archiveNoteId?: string) {
    setReviewWorkingId(item.id);
    setReviewActionError(null);
    try {
      await resolveNoteContradiction(item.id, archiveNoteId ? { archiveNoteId } : {});
      if (archiveNoteId && editingId === archiveNoteId) {
        setActiveNote((current) =>
          current && current.id === archiveNoteId ? { ...current, status: "archived" } : current,
        );
        setStatus("archived");
      }
      setArchiveConfirm(null);
      refreshReviews();
      setReloadKey((current) => current + 1);
      if (archiveNoteId) {
        const archivedTitle = archiveNoteId === item.left.id ? item.left.title : item.right.title;
        toast.success(`Archived "${archivedTitle}" and resolved the conflict.`, {
          id: "notes-status",
        });
      } else {
        toast.success("Conflict resolved. Both notes stay active.", {
          id: "notes-status",
        });
      }
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setReviewActionError({
        id: item.id,
        message: cause instanceof Error ? cause.message : "Could not resolve this conflict.",
      });
      throw cause;
    } finally {
      setReviewWorkingId(null);
    }
  }

  async function handleDelete() {
    if (!editingId) return;
    setDeleting(true);
    setNoteActionError(null);
    try {
      await deleteNote(editingId);
      setConfirmDelete(false);
      unsavedGuard.navigateAfterCommit(notesLibraryPath(location.search), { replace: true });
      refreshReviews();
      setReloadKey((current) => current + 1);
      toast.success("Note deleted.", { id: "notes-status" });
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setNoteActionError(cause instanceof Error ? cause.message : "Could not delete this note.");
      throw cause;
    } finally {
      setDeleting(false);
    }
  }

  function handleUndoEdit() {
    setNoteActionError(null);
    setConfirmDelete(false);
    if (creating) {
      setTitle("");
      setTagsInput("");
      setEpistemic("");
      setStatus("active");
      setReviewDate("");
      setBody("");
      setBodyOpen(true);
      return;
    }
    if (!activeNote) return;
    setTitle(activeNote.title);
    setTagsInput(activeNote.tags.join(", "));
    setEpistemic(activeNote.epistemic ?? "");
    setStatus(activeNote.status);
    setReviewDate(reviewDateInputValue(activeNote.reviewBy));
    setBody(activeNote.body);
    setBodyOpen(false);
  }

  function handleUndoCapture() {
    resetCaptureFields();
    setCaptureError(null);
    setEpistemic("");
  }

  function handleUndoInbox() {
    if (!inboxItem) return;
    setInboxTitle(inboxItem.title);
    setInboxTagsInput(inboxItem.tags.join(", "));
    setInboxEpistemic(inboxItem.epistemic ?? "");
    setInboxBody(inboxItem.body);
    setInboxError(null);
    setConfirmDiscard(false);
  }

  const normalizedTitle = title.trim().replace(/\s+/g, " ");
  const draftTags = parseNoteTags(tagsInput);
  const noteDirty = creating
    ? normalizedTitle.length > 0 ||
      tagsInput.trim().length > 0 ||
      body.trim().length > 0 ||
      epistemic !== "" ||
      status !== "active" ||
      reviewDate.trim().length > 0
    : activeNote !== null &&
      (normalizedTitle !== activeNote.title ||
        draftTags.join(",") !== activeNote.tags.join(",") ||
        body !== activeNote.body ||
        (epistemic || null) !== activeNote.epistemic ||
        status !== activeNote.status ||
        !sameReviewDate(reviewDate, activeNote.reviewBy));
  const captureDirty =
    captureOpen &&
    (captureUrl.trim().length > 0 ||
      captureText.trim().length > 0 ||
      captureTitle.trim().length > 0 ||
      captureTags.trim().length > 0);
  const inboxDirty =
    inboxOpen &&
    inboxItem !== null &&
    (inboxTitle !== inboxItem.title ||
      inboxTagsInput !== inboxItem.tags.join(", ") ||
      (inboxEpistemic || "") !== (inboxItem.epistemic ?? "") ||
      inboxBody !== inboxItem.body);

  function hasUnsavedDraft() {
    return noteDirty || captureDirty || inboxDirty;
  }

  const unsavedContext: "note" | "capture" | "inbox" | null =
    noteEditing && noteDirty && !noteLoading && !noteError
      ? "note"
      : captureOpen && captureDirty && !capturing
        ? "capture"
        : inboxOpen && inboxDirty && !inboxSaving && !inboxLoading
          ? "inbox"
          : null;
  const showUnsavedBar = unsavedContext !== null;
  const discardMessage = noteDirty
    ? "Discard unsaved note changes? Your edits will be lost."
    : captureDirty
      ? "Discard this capture draft? What you entered will be lost."
      : "Discard unsaved capture review changes? Your edits will be lost.";

  const activePane = captureOpen
    ? "capture"
    : inboxOpen
      ? "inbox"
      : noteEditing
        ? creating
          ? "new"
          : `note:${editingId}`
        : null;
  useEffect(() => {
    if (!activePane) return undefined;
    if (
      typeof window.matchMedia !== "function" ||
      !window.matchMedia("(max-width: 899px)").matches
    ) {
      return undefined;
    }
    const heading =
      activePane === "capture"
        ? captureHeadingRef.current
        : activePane === "inbox"
          ? inboxHeadingRef.current
          : editorHeadingRef.current;
    if (!heading) return undefined;
    const frame = window.requestAnimationFrame(() => heading.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [activePane]);

  useEffect(() => {
    if (!inboxListView || !inboxLoaded || editorOpen) return;
    const heading = inboxSectionHeadingRef.current;
    heading?.scrollIntoView({ block: "start" });
    heading?.focus();
  }, [inboxListView, inboxLoaded, editorOpen]);

  useEffect(() => {
    const targetId = targetedMaintenance
      ? "note-review-title"
      : targetedContradictions
        ? "note-contradictions-title"
        : null;
    if (!targetId || !reviewData) return;
    const heading = document.getElementById(targetId);
    heading?.scrollIntoView({ block: "start" });
    heading?.focus();
  }, [targetedMaintenance, targetedContradictions, reviewData]);

  useEffect(() => {
    const paneTitle =
      (inboxOpen ? inboxItem?.title : activeNote?.title) ?? (editorOpen ? null : "Notes");
    document.title = `${paneTitle ?? (creating ? "New note" : inboxOpen ? "Review capture" : "Notes")}: Refrisson`;
  }, [activeNote?.title, inboxItem?.title, inboxOpen, editorOpen, creating]);

  const busy = saving || deleting || capturing || inboxSaving;
  const unsavedGuard = useUnsavedChanges(noteDirty || captureDirty || inboxDirty, () => busy, {
    isSameDraft: (previous, next) =>
      previous.pathname === next.pathname &&
      notesPaneKey(notesPaneFromSearch(new URLSearchParams(previous.search))) ===
        notesPaneKey(notesPaneFromSearch(new URLSearchParams(next.search))),
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: cancelNavigation is stable enough for this one-shot reset.
  useEffect(() => {
    if (unsavedGuard.pendingSameUrlPop && busy) unsavedGuard.cancelNavigation();
  }, [unsavedGuard.pendingSameUrlPop, busy]);
  const noteReviewDigest = reviewData ? (
    <p className="memory-review__digest">
      <span>
        Week of <time dateTime={reviewData.weekOf}>{formatReviewWeek(reviewData.weekOf)}</time>
      </span>
      <span>
        <GlassCounter value={reviewData.counts.total} /> need review
      </span>
      <span>
        <GlassCounter value={reviewData.counts.conflict} /> conflicts
      </span>
      <span>
        <GlassCounter value={reviewData.counts.stale} /> review due
      </span>
      <span>
        <GlassCounter value={reviewData.counts.duplicate} /> duplicates
      </span>
      <span>
        <GlassCounter value={reviewData.counts.brokenLink} /> broken links
      </span>
    </p>
  ) : null;
  const filtered =
    appliedQuery.trim().length > 0 ||
    tagFilter !== null ||
    (statusFilter !== null && statusFilter !== "active") ||
    evidenceFilter !== null;
  const notesFilterParams = new URLSearchParams();
  if (appliedQuery.trim()) notesFilterParams.set("q", appliedQuery.trim());
  if (statusFilter !== "active")
    notesFilterParams.set("status", statusFilter === null ? "all" : statusFilter);
  if (tagFilter) notesFilterParams.set("tag", tagFilter);
  if (evidenceFilter) notesFilterParams.set("evidence", evidenceFilter);
  const notesProposalsReturnTo = `/notes${notesFilterParams.toString() ? `?${notesFilterParams.toString()}` : ""}`;
  const emptyTitle = filtered ? "No matching notes" : "No notes yet";
  const emptyBody = filtered
    ? "Try a different search or clear the filters."
    : "Use New note to save plans, references, and details. The assistant can use active notes to answer you. It does not use archived notes.";

  return (
    <>
      <div className="page-scroll page-scroll--wide">
        <div className="page-column page-column--wide">
          {fromReview ? (
            <p>
              <Link className="button button--quiet button--compact" to="/review">
                Back to Review
              </Link>
            </p>
          ) : null}
          <div className={`notes-top${editorOpen ? "" : " notes-top--single"}`}>
            <p className="page-intro">
              Save Markdown notes here. The assistant can use active notes to answer you. It does
              not use archived notes or captures that you have not reviewed.
            </p>
          </div>

          <div
            className={`notes-layout${editorOpen ? " notes-layout--editing" : " notes-layout--single"}`}
          >
            <NotesLibrary
              notes={notes}
              allTags={allTags}
              searchResetKey={searchResetKey}
              handleSearchChange={handleSearchChange}
              requestOpenNote={requestOpenNote}
              statusFilter={statusFilter}
              selectStatusFilter={selectStatusFilter}
              evidenceFilter={evidenceFilter}
              selectEvidenceFilter={selectEvidenceFilter}
              tagFilter={tagFilter}
              selectTag={selectTag}
              inboxListView={inboxListView}
              jumpToHeading={jumpToHeading}
              inboxSectionHeadingRef={inboxSectionHeadingRef}
              onOpenInboxList={() => navigate(notesInboxListPath(location.search))}
              requestStartCreate={() => requestStartCreate()}
              requestStartCapture={() => requestStartCapture()}
              appliedQuery={appliedQuery}
              targetedMaintenance={targetedMaintenance}
              targetedContradictions={targetedContradictions}
              reviewsError={reviewsError}
              reviewsPending={!reviewsLoaded}
              reviewData={reviewData}
              reviewOpen={reviewOpen}
              toggleReviewOpen={toggleReviewOpen}
              refreshReviews={refreshReviews}
              noteReviewDigest={noteReviewDigest}
              contradictionsOpen={contradictionsOpen}
              setContradictionsOpen={setContradictionsOpen}
              contradictions={contradictions}
              reviewWorkingId={reviewWorkingId}
              reviewActionError={reviewActionError}
              setReviewActionError={setReviewActionError}
              archiveConfirm={archiveConfirm}
              setArchiveConfirm={setArchiveConfirm}
              handleReview={handleReview}
              handleResolveContradiction={handleResolveContradiction}
              pendingProposalCount={pendingProposalCount}
              notesProposalsReturnTo={notesProposalsReturnTo}
              error={error}
              setReloadKey={setReloadKey}
              loading={loading}
              emptyTitle={emptyTitle}
              emptyBody={emptyBody}
              filtered={filtered}
              clearFilters={clearFilters}
              creating={creating}
              editingId={editingId}
              inboxEditingId={inboxEditingId}
              inboxItems={inboxItems}
              inboxListError={inboxListError}
              inboxLoaded={inboxLoaded}
              refreshInbox={refreshInbox}
              requestOpenInbox={requestOpenInbox}
            />

            {captureOpen ? (
              <section
                ref={editorPaneRef}
                className="panel note-editor-pane"
                aria-labelledby="note-capture-title"
              >
                <div className="note-editor__head">
                  <div className="note-editor__heading">
                    <span className="panel__icon" aria-hidden="true">
                      <NotesIcon />
                    </span>
                    <div>
                      <h2 id="note-capture-title" ref={captureHeadingRef} tabIndex={-1}>
                        New capture
                      </h2>
                    </div>
                  </div>
                </div>
                <CaptureForm
                  kind={captureKind}
                  onKindChange={setCaptureKind}
                  url={captureUrl}
                  onUrlChange={setCaptureUrl}
                  text={captureText}
                  onTextChange={setCaptureText}
                  title={captureTitle}
                  onTitleChange={setCaptureTitle}
                  tags={captureTags}
                  onTagsChange={setCaptureTags}
                  error={captureError}
                  capturing={capturing}
                  onSubmit={(event) => void handleCapture(event)}
                />
              </section>
            ) : inboxOpen ? (
              <section
                ref={editorPaneRef}
                className="panel note-editor-pane"
                aria-labelledby="note-inbox-review-title"
              >
                <div className="note-editor__head">
                  <div className="note-editor__heading">
                    <span className="panel__icon" aria-hidden="true">
                      <NotesIcon />
                    </span>
                    <div>
                      <h2 id="note-inbox-review-title" ref={inboxHeadingRef} tabIndex={-1}>
                        Review capture
                      </h2>
                      <p className="note-editor__meta">
                        New captures wait for your review here. Move a capture to a note before the
                        assistant can use it.
                      </p>
                    </div>
                  </div>
                </div>

                {inboxLoading ? (
                  <div className="note-editor__loading" role="status" aria-label="Loading capture">
                    <span className="skeleton skeleton--short" />
                    <span className="skeleton skeleton--bubble" />
                  </div>
                ) : (
                  <form
                    id="note-inbox-form"
                    className="note-editor__form"
                    onSubmit={(event) => void handlePromoteInbox(event)}
                  >
                    {inboxItem?.sourceUrl ? (
                      <p className="note-editor__source">
                        <ExternalLinkIcon />
                        <a href={inboxItem.sourceUrl} target="_blank" rel="noreferrer noopener">
                          {captureSourceLabel(inboxItem.sourceUrl)}
                        </a>
                      </p>
                    ) : null}
                    <div className="note-field">
                      <label className="note-field__label" htmlFor="note-inbox-title-input">
                        Note title
                      </label>
                      <LiquidInput
                        clearLabel="Clear inbox title"
                        disabled={inboxSaving}
                        id="note-inbox-title-input"
                        maxLength={200}
                        onValueChange={setInboxTitle}
                        required
                        type="text"
                        value={inboxTitle}
                      />
                    </div>
                    <div className="note-field">
                      <label className="note-field__label" htmlFor="note-inbox-tags-input">
                        Tags
                      </label>
                      <LiquidInput
                        aria-describedby="note-inbox-tags-hint"
                        clearLabel="Clear inbox tags"
                        disabled={inboxSaving}
                        id="note-inbox-tags-input"
                        onValueChange={setInboxTagsInput}
                        placeholder="garden, home"
                        type="text"
                        value={inboxTagsInput}
                      />
                      <p id="note-inbox-tags-hint" className="note-field__hint">
                        Separate tags with commas.
                      </p>
                    </div>
                    <GlassSelect
                      className="w-full"
                      tempo="quick"
                      disabled={inboxSaving}
                      label="Evidence"
                      onValueChange={(value) =>
                        setInboxEpistemic(value && value !== "none" ? (value as NoteEpistemic) : "")
                      }
                      options={[
                        { value: "none", label: "Not specified" },
                        ...epistemicValues.map((value) => ({
                          value,
                          label: epistemicLabels[value],
                        })),
                      ]}
                      value={inboxEpistemic || "none"}
                    />
                    {inboxBody.trim().length > 0 ? (
                      <section className="note-field" aria-label="Capture preview">
                        <span className="note-field__label">Preview</span>
                        <NotePreview content={inboxBody} />
                      </section>
                    ) : (
                      <p className="note-field__hint">Nothing to preview yet.</p>
                    )}
                    <div className="note-field">
                      <label className="note-field__label" htmlFor="note-inbox-body-input">
                        Note body
                      </label>
                      <textarea
                        id="note-inbox-body-input"
                        className="note-field__textarea"
                        value={inboxBody}
                        onChange={(event) => setInboxBody(event.target.value)}
                        placeholder="Review the captured Markdown..."
                        maxLength={NOTE_BODY_MAX_CHARS}
                        rows={12}
                        disabled={inboxSaving}
                      />
                    </div>
                    {inboxError ? (
                      <p className="note-feedback note-feedback--error" role="alert">
                        <AlertIcon />
                        <span>{inboxError}</span>
                      </p>
                    ) : null}
                  </form>
                )}
              </section>
            ) : editorOpen ? (
              <NoteEditor
                editorPaneRef={editorPaneRef}
                editorHeadingRef={editorHeadingRef}
                creating={creating}
                activeNote={activeNote}
                noteLoading={noteLoading}
                noteError={noteError}
                setNoteReloadKey={setNoteReloadKey}
                handleSave={handleSave}
                title={title}
                setTitle={setTitle}
                tagsInput={tagsInput}
                setTagsInput={setTagsInput}
                body={body}
                setBody={setBody}
                bodyOpen={bodyOpen}
                setBodyOpen={setBodyOpen}
                saving={saving}
                deleting={deleting}
                status={status}
                setStatus={setStatus}
                epistemic={epistemic}
                setEpistemic={setEpistemic}
                reviewDate={reviewDate}
                setReviewDate={setReviewDate}
                noteActionError={noteActionError}
                relatedNotes={relatedNotes}
                relatedLinks={relatedLinksBody === body ? relatedLinks : []}
                relatedError={relatedError}
                backlinks={backlinks}
                onRetryRelated={() => void refreshRelated()}
                onInsertRelatedLink={insertRelatedLink}
                onOpenLinkedNote={openLinkedNote}
                onBodyEditorDone={() => void refreshRelated()}
              />
            ) : null}
          </div>
        </div>
      </div>
      {editorOpen ? (
        <div className="notes-editor-nav">
          <button
            type="button"
            className="button button--compact"
            onClick={requestCloseEditor}
            disabled={busy}
          >
            <BackIcon />
            Back
          </button>
          <div className="notes-editor-nav__actions">
            {captureOpen ? (
              <>
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={requestCloseEditor}
                  disabled={capturing}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="note-capture-form"
                  className="button button--primary button--compact"
                  disabled={
                    capturing ||
                    (captureKind === "url"
                      ? captureUrl.trim().length === 0
                      : captureText.trim().length === 0)
                  }
                >
                  {capturing ? "Capturing…" : "Capture for review"}
                </button>
              </>
            ) : inboxOpen && !inboxLoading ? (
              <>
                {confirmDiscard ? (
                  <InlineConfirm
                    message="Discard this capture? This cannot be undone."
                    confirmLabel="Discard capture"
                    slideInstruction="Slide to discard capture"
                    busy={inboxSaving}
                    onConfirm={() => handleDiscardInbox()}
                    onCancel={() => setConfirmDiscard(false)}
                  />
                ) : (
                  <button
                    type="button"
                    className="button button--danger button--compact"
                    onClick={() => setConfirmDiscard(true)}
                    disabled={inboxSaving}
                  >
                    <TrashIcon />
                    <span>Discard</span>
                  </button>
                )}
                <button
                  type="submit"
                  form="note-inbox-form"
                  className="button button--primary button--compact"
                  disabled={inboxSaving || inboxTitle.trim().length === 0}
                >
                  {inboxSaving ? "Saving…" : "Move to note"}
                </button>
              </>
            ) : noteEditing && !noteLoading && !noteError ? (
              <>
                {!creating && activeNote ? (
                  confirmDelete ? (
                    <InlineConfirm
                      message="Delete this note? This cannot be undone."
                      confirmLabel="Delete permanently"
                      slideInstruction="Slide to delete permanently"
                      busy={deleting}
                      onConfirm={() => handleDelete()}
                      onCancel={() => setConfirmDelete(false)}
                    />
                  ) : (
                    <button
                      type="button"
                      className="button button--danger button--compact"
                      onClick={() => setConfirmDelete(true)}
                      disabled={saving || deleting}
                    >
                      <TrashIcon />
                      <span>Delete</span>
                    </button>
                  )
                ) : null}
                <button
                  type="submit"
                  form="note-editor-form"
                  className="button button--primary button--compact"
                  disabled={saving || deleting || title.trim().length === 0 || !noteDirty}
                >
                  {saving ? "Saving…" : "Save note"}
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      {showUnsavedBar && unsavedContext ? (
        <section
          className="note-unsaved-bar"
          aria-label={
            unsavedContext === "note"
              ? "Unsaved note changes"
              : unsavedContext === "capture"
                ? "Unsaved capture"
                : "Unsaved capture review"
          }
        >
          <div className="note-unsaved-bar__inner">
            <span className="note-unsaved-bar__label">
              <span className="note-unsaved-bar__dot" aria-hidden="true" />
              {unsavedContext === "note"
                ? "Unsaved note changes"
                : unsavedContext === "capture"
                  ? "Unsaved capture"
                  : "Unsaved capture review"}
            </span>
            <div className="note-unsaved-bar__actions">
              <button
                type="button"
                className="button button--quiet button--compact"
                onClick={
                  unsavedContext === "note"
                    ? handleUndoEdit
                    : unsavedContext === "capture"
                      ? handleUndoCapture
                      : handleUndoInbox
                }
                disabled={
                  unsavedContext === "note"
                    ? saving || deleting
                    : unsavedContext === "capture"
                      ? capturing
                      : inboxSaving
                }
              >
                Undo
              </button>
            </div>
          </div>
        </section>
      ) : null}
      {unsavedGuard.pendingNavigation ? (
        <InlineConfirm
          message={
            editorOpen && unsavedGuard.pendingPathname === "/notes"
              ? discardMessage
              : "Leave this page? Your unsaved changes will be lost."
          }
          confirmLabel={
            editorOpen && unsavedGuard.pendingPathname === "/notes"
              ? "Discard changes"
              : "Leave page"
          }
          onConfirm={unsavedGuard.confirmNavigation}
          onCancel={unsavedGuard.cancelNavigation}
        />
      ) : pendingSwitch ? (
        <InlineConfirm
          message={discardMessage}
          confirmLabel="Discard changes"
          onConfirm={confirmPendingSwitch}
          onCancel={() => setPendingSwitch(null)}
        />
      ) : null}
    </>
  );
}
