import type {
  Note,
  NoteContradiction,
  NoteEpistemic,
  NoteEpistemicFilter,
  NoteInboxItem,
  NoteInboxSummary,
  NoteReviewResponse,
  NoteStatus,
  NoteSummary,
} from "@refrisson/shared";
import { NOTE_BODY_MAX_CHARS } from "@refrisson/shared";
import { toast } from "@ui-sdk/react/toast";
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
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
import { ReviewDateField } from "../components/ReviewDateField";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { formatMemoryDate, formatReviewWeek, parseNoteTags } from "../lib/chat";
import { ApiError } from "../lib/conversationApi";
import {
  createNote,
  deleteNote,
  discardNoteInboxItem,
  getNote,
  getNoteInboxItem,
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
import { type NotesPane, notesPaneFromState } from "../lib/notesNavigation";
import { readNoteReviewOpen, saveNoteReviewOpen } from "../lib/preferences";
import {
  formatReviewDate,
  reviewByFromDateInput,
  reviewDateInputValue,
  sameReviewDate,
} from "../lib/reviewDates";
import { useUnsavedChanges } from "../lib/unsavedChanges";
import { usePendingProposalCount } from "../lib/usePendingProposalCount";

function redirectIfUnauthorized(cause: unknown): boolean {
  if (cause instanceof ApiError && cause.status === 401) {
    window.location.assign("/sign-in");
    return true;
  }
  return false;
}

function collectTags(notes: readonly NoteSummary[]): string[] {
  return [...new Set(notes.flatMap((note) => note.tags))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function captureSourceLabel(sourceUrl: string): string {
  try {
    return new URL(sourceUrl).hostname;
  } catch {
    return sourceUrl;
  }
}

type CaptureKind = "url" | "text";

const epistemicLabels: Record<NoteEpistemic, string> = {
  verified: "Verified",
  assumption: "Assumption",
  opinion: "Opinion",
};

const epistemicValues: NoteEpistemic[] = ["verified", "assumption", "opinion"];

const statusLabels: Record<NoteStatus, string> = {
  active: "Active",
  stale: "Stale",
  archived: "Archived",
};

const statusValues: NoteStatus[] = ["active", "stale", "archived"];

const statusTabs: Array<{ value: NoteStatus | "all"; label: string }> = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "stale", label: "Stale" },
  { value: "archived", label: "Archived" },
];

const evidenceFilterTabs: Array<{ value: NoteEpistemicFilter; label: string }> = [
  { value: "verified", label: "Verified" },
  { value: "assumption", label: "Assumption" },
  { value: "opinion", label: "Opinion" },
  { value: "none", label: "No evidence set" },
];

const reviewKindLabels = {
  stale: "Review due",
  duplicate: "Duplicate",
  conflict: "Conflict",
} as const;

function listTitle(
  query: string,
  tag: string | null,
  status: NoteStatus | null,
  epistemic: NoteEpistemicFilter | null,
): string {
  if (query.trim()) return "Search results";
  if (tag) return `Notes tagged ${tag}`;
  const statusPart = status ? statusLabels[status] : null;
  if (epistemic === "none") {
    return statusPart ? `${statusPart} notes with no evidence set` : "Notes with no evidence set";
  }
  const evidencePart = epistemic ? epistemicLabels[epistemic] : null;
  if (statusPart && evidencePart) return `${statusPart} ${evidencePart.toLowerCase()} notes`;
  if (statusPart) return `${statusPart} notes`;
  if (evidencePart) return `${evidencePart} notes`;
  return "All notes";
}

export function NotesPage() {
  const refreshSignal = useAppRefreshSignal("notes");
  const pendingProposalCount = usePendingProposalCount("note");
  const location = useLocation();
  const navigate = useNavigate();
  const paneFromState = notesPaneFromState(location.state);
  const committedLocationRef = useRef({
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
    pane: paneFromState,
    navigationKey: location.key,
  });
  const committed = committedLocationRef.current;
  const isHashOnlyChange =
    committed.pathname === location.pathname &&
    committed.search === location.search &&
    committed.hash !== location.hash &&
    location.hash !== "" &&
    paneFromState === null;
  const pane = paneFromState ?? (isHashOnlyChange ? committed.pane : null);
  const navigationKey = isHashOnlyChange ? committed.navigationKey : location.key;
  useLayoutEffect(() => {
    if (isHashOnlyChange) return;
    committedLocationRef.current = {
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      pane,
      navigationKey,
    };
  }, [location.pathname, location.search, location.hash, pane, navigationKey, isHashOnlyChange]);
  const creating = pane?.kind === "new";
  const captureOpen = pane?.kind === "capture";
  const editingId = pane?.kind === "note" ? pane.id : null;
  const inboxEditingId = pane?.kind === "inbox" ? pane.id : null;
  const inboxOpen = inboxEditingId !== null;
  const noteEditing = creating || editingId !== null;
  const editorOpen = pane !== null;
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [appliedQuery, setAppliedQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [searchResetKey, setSearchResetKey] = useState(0);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<NoteStatus | null>("active");
  const [evidenceFilter, setEvidenceFilter] = useState<NoteEpistemicFilter | null>(null);
  const [reviewData, setReviewData] = useState<NoteReviewResponse | null>(null);
  const [reviewOpen, setReviewOpen] = useState(readNoteReviewOpen);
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
  const bypassSameUrlRef = useRef<string | null>(null);
  const prevEditorOpenRef = useRef<boolean | null>(null);
  const editorPaneRef = useRef<HTMLElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: navigationKey identifies each route entry; pane derives from it.
  useLayoutEffect(() => {
    const wasEditor = prevEditorOpenRef.current;
    if (editorPaneRef.current) editorPaneRef.current.scrollTop = 0;
    prevEditorOpenRef.current = pane !== null;
    bypassSameUrlRef.current = null;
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
    setBodyOpen(pane?.kind === "new");
    setNoteLoading(pane?.kind === "note" && !hydratedMatches);
    setNoteError(null);
    setConfirmDelete(false);
    setNoteActionError(null);
    if (wasEditor && pane === null) restoreFocus();
  }, [navigationKey]);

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
      });
    return () => controller.abort();
  }, [reviewsReloadKey, refreshSignal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: inboxReloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setInboxListError(null);
    listNoteInbox(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setInboxItems(response.items);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (redirectIfUnauthorized(cause)) return;
        setInboxListError(cause instanceof Error ? cause.message : "Could not load the inbox.");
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

  function handleSearchChange(next: string) {
    setAppliedQuery(next.trim());
    setConfirmDelete(false);
  }

  function clearFilters() {
    setAppliedQuery("");
    setDebouncedQuery("");
    setSearchResetKey((current) => current + 1);
    setTagFilter(null);
    setStatusFilter("active");
    setEvidenceFilter(null);
    setConfirmDelete(false);
  }

  function selectTag(tag: string | null) {
    setTagFilter(tag);
    setConfirmDelete(false);
  }

  function selectStatusFilter(value: NoteStatus | null) {
    setStatusFilter(value);
    setConfirmDelete(false);
  }

  function selectEvidenceFilter(value: NoteEpistemicFilter | null) {
    setEvidenceFilter(value);
    setConfirmDelete(false);
  }

  function resetCaptureFields() {
    setCaptureKind("url");
    setCaptureUrl("");
    setCaptureText("");
    setCaptureTitle("");
    setCaptureTags("");
  }

  function openPane(next: NotesPane, replace = pane !== null) {
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      state: { notesPane: next },
      replace,
    });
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
    navigate(-1);
  }

  function confirmPendingSwitch() {
    const action = pendingSwitch;
    setPendingSwitch(null);
    if (!action) return;
    openPane(action);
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
        openPane({ kind: "note", id: saved.id }, true);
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
      openPane({ kind: "inbox", id: item.id }, true);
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
      openPane({ kind: "note", id: saved.id }, true);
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
      bypassSameUrlRef.current = location.key;
      navigate(-1);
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
    setReviewOpen((current) => {
      const next = !current;
      saveNoteReviewOpen(next);
      return next;
    });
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
      bypassSameUrlRef.current = location.key;
      navigate(-1);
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

  const busy = saving || deleting || capturing || inboxSaving;
  const unsavedGuard = useUnsavedChanges(
    noteDirty || captureDirty || inboxDirty,
    (nextLocation) => {
      if (bypassSameUrlRef.current === location.key) return false;
      if (
        nextLocation.pathname === location.pathname &&
        nextLocation.search === location.search &&
        nextLocation.hash !== location.hash &&
        nextLocation.hash !== ""
      )
        return false;
      if (!editorOpen) return false;
      if (notesPaneFromState(nextLocation.state) !== null) return false;
      return busy || hasUnsavedDraft();
    },
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: cancelNavigation is stable enough for this one-shot reset.
  useEffect(() => {
    if (unsavedGuard.pendingSameUrlPop && busy) unsavedGuard.cancelNavigation();
  }, [unsavedGuard.pendingSameUrlPop, busy]);
  const filtered =
    appliedQuery.trim().length > 0 ||
    tagFilter !== null ||
    (statusFilter !== null && statusFilter !== "active") ||
    evidenceFilter !== null;
  const emptyTitle = filtered ? "No matching notes" : "No notes yet";
  const emptyBody = filtered
    ? "Try a different search or clear the filters."
    : "Use New note to save plans, references, and details. The assistant can use active notes to answer you. It does not use archived notes.";

  return (
    <>
      <div className="page-scroll page-scroll--wide">
        <div className="page-column page-column--wide">
          <div className={`notes-top${editorOpen ? "" : " notes-top--single"}`}>
            <p className="page-intro">
              Save Markdown notes here. The assistant can use active notes to answer you. It does
              not use archived notes or captures that you have not reviewed.
            </p>
          </div>

          <div
            className={`notes-layout${editorOpen ? " notes-layout--editing" : " notes-layout--single"}`}
          >
            <section className="notes-list-pane" aria-label="Notes list">
              <div className="notes-toolbar">
                <GlassSearch
                  key={searchResetKey}
                  className="notes-search-glass w-full"
                  empty="No notes match this search."
                  label="Search notes"
                  layers={[
                    {
                      value: "notes",
                      label: "Notes",
                      icon: <NotesIcon />,
                      items: notes.map((note) => ({
                        value: note.id,
                        label: note.title,
                        description: note.excerpt ?? undefined,
                      })),
                    },
                  ]}
                  blur={8}
                  onAction={(item) => {
                    const note = notes.find((entry) => entry.id === item.value);
                    if (note) requestOpenNote(note);
                  }}
                  onQueryChange={handleSearchChange}
                  placeholder="Search notes"
                />
                <LiquidTabs
                  aria-label="Note status"
                  className="notes-status-filters tabs-equal"
                  onValueChange={(value) => selectStatusFilter(value === "all" ? null : value)}
                  options={statusTabs}
                  size="lg"
                  value={statusFilter ?? "all"}
                />
                <div className="notes-filter-menus">
                  <GlassMenu tempo="quick">
                    <GlassMenuTrigger className="notes-tag-filter notes-filter-menu-trigger">
                      Evidence:{" "}
                      {evidenceFilter === null
                        ? "All"
                        : evidenceFilter === "none"
                          ? "None"
                          : epistemicLabels[evidenceFilter]}
                    </GlassMenuTrigger>
                    <GlassMenuContent align="start" className="max-h-72 overflow-y-auto">
                      <GlassMenuRadioGroup
                        onValueChange={(value) =>
                          selectEvidenceFilter(
                            value === "__all__" ? null : (value as NoteEpistemicFilter),
                          )
                        }
                        value={evidenceFilter ?? "__all__"}
                      >
                        <GlassMenuLabel>Filter by evidence</GlassMenuLabel>
                        <GlassMenuRadioItem value="__all__">All evidence</GlassMenuRadioItem>
                        {evidenceFilterTabs.map(({ value, label }) => (
                          <GlassMenuRadioItem key={value} value={value}>
                            {label}
                          </GlassMenuRadioItem>
                        ))}
                      </GlassMenuRadioGroup>
                    </GlassMenuContent>
                  </GlassMenu>
                  {allTags.length > 0 ? (
                    <GlassMenu tempo="quick">
                      <GlassMenuTrigger className="notes-tag-filter notes-filter-menu-trigger">
                        Tags: {tagFilter ?? "All"}
                      </GlassMenuTrigger>
                      <GlassMenuContent align="start" className="max-h-72 overflow-y-auto">
                        <GlassMenuRadioGroup
                          onValueChange={(value) => selectTag(value === "__all__" ? null : value)}
                          value={tagFilter ?? "__all__"}
                        >
                          <GlassMenuLabel>Filter by tag</GlassMenuLabel>
                          <GlassMenuRadioItem value="__all__">All tags</GlassMenuRadioItem>
                          {allTags.map((tag) => (
                            <GlassMenuRadioItem key={tag} value={tag}>
                              {tag}
                            </GlassMenuRadioItem>
                          ))}
                        </GlassMenuRadioGroup>
                      </GlassMenuContent>
                    </GlassMenu>
                  ) : null}
                </div>
                {inboxItems.length > 0 || inboxListError ? (
                  <div className="memory-actions">
                    <button
                      type="button"
                      className="button button--quiet button--compact"
                      onClick={() => jumpToHeading(inboxSectionHeadingRef.current)}
                    >
                      Captures to review
                      {inboxListError ? "" : ` (${inboxItems.length})`}
                    </button>
                  </div>
                ) : null}
                <div className="notes-toolbar__row">
                  <LiquidButton
                    id="notes-new-button"
                    className="notes-new-button"
                    icon={<PlusIcon />}
                    onClick={() => requestStartCreate()}
                    size="lg"
                  >
                    New note
                  </LiquidButton>
                  <LiquidButton
                    id="notes-capture-button"
                    className="notes-capture-button"
                    icon={<NotesIcon />}
                    onClick={() => requestStartCapture()}
                    size="lg"
                    variant="quiet"
                  >
                    Capture
                  </LiquidButton>
                </div>
              </div>
              <h2 id="notes-list-title" className="memory-list-title">
                {listTitle(appliedQuery, tagFilter, statusFilter, evidenceFilter)}
              </h2>
              {reviewsError || (reviewData && reviewData.reviews.length > 0) ? (
                <section className="panel memory-review" aria-labelledby="note-review-title">
                  <div className="panel__head memory-review__head">
                    <span className="panel__icon" aria-hidden="true">
                      <HistoryIcon />
                    </span>
                    <div className="memory-review__heading">
                      <h2 id="note-review-title">Notes to review</h2>
                      {reviewData ? (
                        <p className="memory-review__digest">
                          <span>
                            Week of{" "}
                            <time dateTime={reviewData.weekOf}>
                              {formatReviewWeek(reviewData.weekOf)}
                            </time>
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
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="memory-review__toggle"
                      aria-expanded={reviewOpen}
                      aria-controls="note-review-body"
                      aria-label={
                        reviewOpen ? "Collapse notes to review" : "Expand notes to review"
                      }
                      onClick={toggleReviewOpen}
                    >
                      <ChevronIcon
                        className={`memory-review__chevron${reviewOpen ? " is-open" : ""}`}
                      />
                    </button>
                  </div>
                  {reviewsError || reviewOpen ? (
                    <div id="note-review-body" className="memory-review__body">
                      {reviewsError ? (
                        <div className="memory-review__error" role="alert">
                          <p>
                            <AlertIcon />
                            <span>{reviewsError}</span>
                          </p>
                          <button
                            type="button"
                            className="button button--quiet button--compact"
                            onClick={refreshReviews}
                          >
                            Try again
                          </button>
                        </div>
                      ) : reviewData ? (
                        <ul className="memory-review-list">
                          {reviewData.reviews.map((review) => {
                            const staleNote = review.kind === "stale" ? review.notes[0] : undefined;
                            return (
                              <li
                                key={review.id}
                                className={`memory-review-item memory-review-item--${review.kind}`}
                              >
                                <span className="memory-review-kind">
                                  {reviewKindLabels[review.kind]}
                                </span>
                                <p className="memory-review-item__summary">{review.summary}</p>
                                {review.reason ? (
                                  <p className="memory-review-item__reason">
                                    Why it was flagged: {review.reason}
                                  </p>
                                ) : null}
                                <div className="memory-review-item__memories">
                                  {review.notes.map((note) => (
                                    <div key={note.id} className="memory-review-item__memories">
                                      <p className="memory-review-item__text">{note.title}</p>
                                      <p className="memory-review-item__summary">
                                        {note.excerpt || "Empty note"}
                                      </p>
                                      <div className="memory-actions">
                                        <button
                                          type="button"
                                          className="button button--quiet button--compact"
                                          aria-label={`Open note "${note.title}"`}
                                          onClick={(event) =>
                                            requestOpenNote(note, event.currentTarget)
                                          }
                                        >
                                          Open note
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                                {staleNote ? (
                                  <div className="memory-actions">
                                    <button
                                      type="button"
                                      className="button button--primary button--compact"
                                      aria-label={`Mark note reviewed "${staleNote.title}"`}
                                      onClick={() => void handleReview(staleNote, review.id)}
                                      disabled={reviewWorkingId === staleNote.id}
                                    >
                                      <CheckIcon />
                                      <span>
                                        {reviewWorkingId === staleNote.id
                                          ? "Saving…"
                                          : "Mark reviewed"}
                                      </span>
                                    </button>
                                  </div>
                                ) : null}
                                {reviewActionError?.id === review.id ? (
                                  <p className="note-feedback note-feedback--error" role="alert">
                                    <AlertIcon />
                                    <span>{reviewActionError.message}</span>
                                  </p>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {contradictions.length > 0 ? (
                <section
                  className="panel memory-review note-contradictions"
                  aria-labelledby="note-contradictions-title"
                >
                  <div className="panel__head memory-review__head">
                    <span className="panel__icon" aria-hidden="true">
                      <AlertIcon />
                    </span>
                    <div className="memory-review__heading">
                      <h2 id="note-contradictions-title">Conflicting notes</h2>
                    </div>
                    <button
                      type="button"
                      className="memory-review__toggle"
                      aria-expanded={reviewOpen}
                      aria-controls="note-contradictions-body"
                      aria-label={
                        reviewOpen ? "Collapse conflicting notes" : "Expand conflicting notes"
                      }
                      onClick={toggleReviewOpen}
                    >
                      <ChevronIcon
                        className={`memory-review__chevron${reviewOpen ? " is-open" : ""}`}
                      />
                    </button>
                  </div>
                  {reviewOpen ? (
                    <div id="note-contradictions-body" className="memory-review__body">
                      <ul className="memory-review-list">
                        {contradictions.map((item) => (
                          <li
                            key={item.id}
                            className="memory-review-item memory-review-item--conflict"
                          >
                            <span className="memory-review-kind">Conflict</span>
                            <p className="memory-review-item__summary">{item.summary}</p>
                            <p className="memory-review-item__summary">
                              Archive one note to resolve the conflict, or keep both notes. The
                              assistant does not use archived notes in answers or saved-note search.
                            </p>
                            <div className="memory-review-item__memories">
                              {[item.left, item.right].map((side) => (
                                <div key={side.id} className="memory-review-item__memories">
                                  <p className="memory-review-item__text">{side.title}</p>
                                  <p className="memory-review-item__summary">
                                    {side.excerpt || "Empty note"}
                                  </p>
                                  <div className="memory-actions">
                                    <button
                                      type="button"
                                      className="button button--quiet button--compact"
                                      aria-label={`Open note "${side.title}"`}
                                      onClick={(event) =>
                                        requestOpenNote(side, event.currentTarget)
                                      }
                                    >
                                      Open note
                                    </button>
                                    {archiveConfirm?.itemId === item.id &&
                                    archiveConfirm.noteId === side.id ? (
                                      <InlineConfirm
                                        message={`Archive "${side.title}"? The assistant does not use archived notes in answers or saved-note search. Change the status to active to restore the note.`}
                                        confirmLabel="Archive note"
                                        busy={reviewWorkingId === item.id}
                                        onConfirm={() => handleResolveContradiction(item, side.id)}
                                        onCancel={() => setArchiveConfirm(null)}
                                      />
                                    ) : (
                                      <button
                                        type="button"
                                        className="button button--quiet button--compact"
                                        aria-label={`Archive note "${side.title}"`}
                                        onClick={() => {
                                          setReviewActionError(null);
                                          setArchiveConfirm({ itemId: item.id, noteId: side.id });
                                        }}
                                        disabled={reviewWorkingId === item.id}
                                      >
                                        Archive note
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                            <div className="memory-actions">
                              <button
                                type="button"
                                className="button button--quiet button--compact"
                                onClick={() => {
                                  void handleResolveContradiction(item).catch(() => undefined);
                                }}
                                disabled={reviewWorkingId === item.id}
                              >
                                <span>Keep both</span>
                              </button>
                            </div>
                            {reviewActionError?.id === item.id ? (
                              <p className="note-feedback note-feedback--error" role="alert">
                                <AlertIcon />
                                <span>{reviewActionError.message}</span>
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </section>
              ) : null}
              {pendingProposalCount > 0 ? (
                <Link
                  className="button button--quiet button--compact"
                  state={{ from: "/notes" }}
                  to="/proposals?kind=note"
                >
                  <span>Review pending proposals</span>
                </Link>
              ) : null}

              {error ? (
                <section className="panel" role="alert">
                  <div className="panel__head">
                    <span className="panel__icon" aria-hidden="true">
                      <AlertIcon />
                    </span>
                    <h2>Notes could not load</h2>
                  </div>
                  <p>{error}</p>
                  <div className="panel__actions">
                    <button
                      type="button"
                      className="button button--primary button--compact"
                      onClick={() => setReloadKey((current) => current + 1)}
                    >
                      Try again
                    </button>
                  </div>
                </section>
              ) : loading && notes.length === 0 ? (
                <section className="panel" role="status" aria-label="Loading notes">
                  <span className="skeleton skeleton--short" />
                  <span className="skeleton skeleton--bubble" />
                </section>
              ) : notes.length === 0 ? (
                <section className="panel empty-feature" aria-labelledby="notes-empty-title">
                  <span className="empty-feature__icon" aria-hidden="true">
                    <NotesIcon />
                  </span>
                  <h2 id="notes-empty-title">{emptyTitle}</h2>
                  <p>{emptyBody}</p>
                  <div className="empty-feature__action">
                    {filtered ? (
                      <button
                        type="button"
                        className="button button--primary"
                        onClick={clearFilters}
                      >
                        Clear filters
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="button button--primary"
                        onClick={() => requestStartCreate()}
                      >
                        <PlusIcon />
                        <span>Create a note</span>
                      </button>
                    )}
                  </div>
                </section>
              ) : (
                <section aria-labelledby="notes-list-title" aria-busy={loading}>
                  <ul className="notes-list">
                    {notes.map((note) => (
                      <li key={note.id}>
                        <button
                          type="button"
                          className="note-card"
                          aria-pressed={!creating && editingId === note.id}
                          onClick={(event) => requestOpenNote(note, event.currentTarget)}
                        >
                          <span className="note-card__title">{note.title}</span>
                          <span
                            className={`note-card__excerpt${note.excerpt ? "" : " note-card__excerpt--empty"}`}
                          >
                            {note.excerpt || "Empty note"}
                          </span>
                          <span className="note-card__badges">
                            <span className={`note-status note-status--${note.status}`}>
                              {statusLabels[note.status]}
                            </span>
                            {note.epistemic ? (
                              <span className={`note-epistemic note-epistemic--${note.epistemic}`}>
                                {epistemicLabels[note.epistemic]}
                              </span>
                            ) : null}
                          </span>
                          {note.tags.length > 0 ? (
                            <span className="note-card__submeta">
                              <span className="note-card__tags">
                                {note.tags.map((tag) => (
                                  <span key={tag} className="note-tag">
                                    {tag}
                                  </span>
                                ))}
                              </span>
                            </span>
                          ) : null}
                          <span className="note-card__meta">
                            <span className="note-card__date">
                              Updated{" "}
                              <time dateTime={note.updatedAt}>
                                {formatMemoryDate(note.updatedAt)}
                              </time>
                            </span>
                            {note.reviewBy ? (
                              <span className="note-review-date">
                                Review by{" "}
                                <time dateTime={note.reviewBy}>
                                  {formatReviewDate(note.reviewBy)}
                                </time>
                              </span>
                            ) : null}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {inboxListError || inboxItems.length > 0 ? (
                <section className="panel note-inbox" aria-labelledby="note-inbox-title">
                  <div className="panel__head">
                    <span className="panel__icon" aria-hidden="true">
                      <NotesIcon />
                    </span>
                    <h2 id="note-inbox-title" ref={inboxSectionHeadingRef} tabIndex={-1}>
                      Captures to review
                    </h2>
                  </div>
                  {inboxListError ? (
                    <div className="memory-review__error" role="alert">
                      <p>
                        <AlertIcon />
                        <span>{inboxListError}</span>
                      </p>
                      <button
                        type="button"
                        className="button button--quiet button--compact"
                        onClick={refreshInbox}
                      >
                        Try again
                      </button>
                    </div>
                  ) : (
                    <ul className="notes-list">
                      {inboxItems.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            className="note-card"
                            aria-pressed={inboxEditingId === item.id}
                            onClick={(event) => requestOpenInbox(item, event.currentTarget)}
                          >
                            <span className="note-card__title">{item.title}</span>
                            <span
                              className={`note-card__excerpt${item.excerpt ? "" : " note-card__excerpt--empty"}`}
                            >
                              {item.excerpt || "Empty capture"}
                            </span>
                            <span className="note-card__meta">
                              <span className="note-status note-status--quarantined">
                                Needs review
                              </span>
                              {item.sourceUrl ? (
                                <span className="note-card__date">
                                  {captureSourceLabel(item.sourceUrl)}
                                </span>
                              ) : null}
                              <span className="note-card__date">
                                Captured{" "}
                                <time dateTime={item.createdAt}>
                                  {formatMemoryDate(item.createdAt)}
                                </time>
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ) : null}
            </section>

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
                <form
                  id="note-capture-form"
                  className="note-editor__form"
                  onSubmit={(event) => void handleCapture(event)}
                >
                  <fieldset className="note-field note-capture-modes">
                    <legend className="note-field__label">Source</legend>
                    <div className="choice-row">
                      <label className="choice">
                        <input
                          type="radio"
                          name="note-capture-kind"
                          checked={captureKind === "url"}
                          onChange={() => setCaptureKind("url")}
                          disabled={capturing}
                        />
                        <span>URL</span>
                      </label>
                      <label className="choice">
                        <input
                          type="radio"
                          name="note-capture-kind"
                          checked={captureKind === "text"}
                          onChange={() => setCaptureKind("text")}
                          disabled={capturing}
                        />
                        <span>Text</span>
                      </label>
                    </div>
                  </fieldset>
                  {captureKind === "url" ? (
                    <div className="note-field">
                      <label className="note-field__label" htmlFor="note-capture-url">
                        Page URL
                      </label>
                      <LiquidInput
                        clearLabel="Clear capture URL"
                        disabled={capturing}
                        id="note-capture-url"
                        inputMode="url"
                        onValueChange={setCaptureUrl}
                        placeholder="https://example.com/article"
                        required
                        type="url"
                        value={captureUrl}
                      />
                      <p className="note-field__hint">
                        This saves the main article as Markdown. Your configured model cleans the
                        text. New captures wait for your review. Move a capture to a note to use it.
                      </p>
                    </div>
                  ) : (
                    <div className="note-field">
                      <label className="note-field__label" htmlFor="note-capture-text">
                        Captured text
                      </label>
                      <textarea
                        id="note-capture-text"
                        className="note-field__textarea note-capture__textarea"
                        value={captureText}
                        onChange={(event) => setCaptureText(event.target.value)}
                        placeholder="Paste text to save as a note..."
                        maxLength={NOTE_BODY_MAX_CHARS}
                        rows={8}
                        required
                        disabled={capturing}
                      />
                    </div>
                  )}
                  <div className="note-field">
                    <label className="note-field__label" htmlFor="note-capture-title-input">
                      Title (optional)
                    </label>
                    <LiquidInput
                      clearLabel="Clear capture title"
                      disabled={capturing}
                      id="note-capture-title-input"
                      maxLength={200}
                      onValueChange={setCaptureTitle}
                      placeholder="Derived automatically"
                      type="text"
                      value={captureTitle}
                    />
                  </div>
                  <div className="note-field">
                    <label className="note-field__label" htmlFor="note-capture-tags">
                      Tags
                    </label>
                    <LiquidInput
                      clearLabel="Clear capture tags"
                      disabled={capturing}
                      id="note-capture-tags"
                      onValueChange={setCaptureTags}
                      placeholder="garden, home"
                      type="text"
                      value={captureTags}
                    />
                    <p className="note-field__hint">Separate tags with commas.</p>
                  </div>
                  {captureError ? (
                    <p className="note-feedback note-feedback--error" role="alert">
                      <AlertIcon />
                      <span>{captureError}</span>
                    </p>
                  ) : null}
                </form>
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
              <section
                ref={editorPaneRef}
                className="panel note-editor-pane"
                aria-labelledby="note-editor-title"
              >
                <div className="note-editor__head">
                  <div className="note-editor__heading">
                    <span className="panel__icon" aria-hidden="true">
                      <NotesIcon />
                    </span>
                    <div>
                      <h2 id="note-editor-title" ref={editorHeadingRef} tabIndex={-1}>
                        {creating ? "New note" : "Edit note"}
                      </h2>
                      {!creating && activeNote ? (
                        <p className="note-editor__meta">
                          Updated{" "}
                          <time dateTime={activeNote.updatedAt}>
                            {formatMemoryDate(activeNote.updatedAt)}
                          </time>
                        </p>
                      ) : null}
                      {!creating && activeNote?.sourceUrl ? (
                        <p className="note-editor__source">
                          <ExternalLinkIcon />
                          <a href={activeNote.sourceUrl} target="_blank" rel="noreferrer noopener">
                            {captureSourceLabel(activeNote.sourceUrl)}
                          </a>
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>

                {noteLoading ? (
                  <div className="note-editor__loading" role="status" aria-label="Loading note">
                    <span className="skeleton skeleton--short" />
                    <span className="skeleton skeleton--bubble" />
                  </div>
                ) : noteError ? (
                  <div className="settings-inline-error" role="alert">
                    <p className="form-error">
                      <AlertIcon />
                      <span>{noteError}</span>
                    </p>
                    <div className="panel__actions">
                      <button
                        type="button"
                        className="button button--primary button--compact"
                        onClick={() => setNoteReloadKey((current) => current + 1)}
                      >
                        Try again
                      </button>
                    </div>
                  </div>
                ) : (
                  <form
                    id="note-editor-form"
                    className="note-editor__form"
                    onSubmit={(event) => void handleSave(event)}
                  >
                    <div className="note-field">
                      <label className="note-field__label" htmlFor="note-title-input">
                        Note title
                      </label>
                      <LiquidInput
                        clearLabel="Clear note title"
                        disabled={saving || deleting}
                        id="note-title-input"
                        maxLength={200}
                        onValueChange={setTitle}
                        required
                        type="text"
                        value={title}
                      />
                    </div>
                    <div className="note-field">
                      <label className="note-field__label" htmlFor="note-tags-input">
                        Tags
                      </label>
                      <LiquidInput
                        aria-describedby="note-tags-hint"
                        clearLabel="Clear note tags"
                        disabled={saving || deleting}
                        id="note-tags-input"
                        onValueChange={setTagsInput}
                        placeholder="garden, home"
                        type="text"
                        value={tagsInput}
                      />
                      <p id="note-tags-hint" className="note-field__hint">
                        Separate tags with commas.
                      </p>
                    </div>
                    {body.trim().length > 0 ? (
                      <section className="note-field" aria-label="Note preview">
                        <span className="note-field__label">Preview</span>
                        <NotePreview content={body} />
                      </section>
                    ) : null}
                    <div className="note-field">
                      <details
                        className="note-disclosure note-body-disclosure"
                        open={bodyOpen}
                        onToggle={(event) => setBodyOpen(event.currentTarget.open)}
                      >
                        <summary className="note-disclosure__summary">
                          <span className="note-field__label">Note body</span>
                          <ChevronIcon className="note-disclosure__chevron" />
                        </summary>
                        <div className="note-disclosure__body">
                          <label className="sr-only" htmlFor="note-body-input">
                            Note body
                          </label>
                          <textarea
                            id="note-body-input"
                            className="note-field__textarea"
                            value={body}
                            onChange={(event) => setBody(event.target.value)}
                            placeholder="Write Markdown..."
                            maxLength={NOTE_BODY_MAX_CHARS}
                            rows={12}
                            disabled={saving || deleting}
                          />
                        </div>
                      </details>
                    </div>
                    <GlassSelect
                      className="w-full"
                      tempo="quick"
                      disabled={saving || deleting}
                      label="Status"
                      onValueChange={(value) => {
                        if (value) setStatus(value as NoteStatus);
                      }}
                      options={statusValues.map((value) => ({ value, label: statusLabels[value] }))}
                      value={status}
                    />
                    <p className="note-field__hint">
                      The assistant can use active notes to answer you. It does not use archived
                      notes.
                    </p>
                    <GlassSelect
                      className="w-full"
                      tempo="quick"
                      disabled={saving || deleting}
                      label="Evidence"
                      onValueChange={(value) =>
                        setEpistemic(value && value !== "none" ? (value as NoteEpistemic) : "")
                      }
                      options={[
                        { value: "none", label: "Not specified" },
                        ...epistemicValues.map((value) => ({
                          value,
                          label: epistemicLabels[value],
                        })),
                      ]}
                      value={epistemic || "none"}
                    />
                    <div className="note-field">
                      <span className="note-field__label" id="note-review-date-label">
                        Review by
                      </span>
                      <ReviewDateField
                        labelledBy="note-review-date-label"
                        disabled={saving || deleting}
                        onChange={setReviewDate}
                        value={reviewDate}
                      />
                      <p className="note-field__hint">
                        Optional. Leave empty to skip scheduling a review.
                      </p>
                    </div>
                    {noteActionError ? (
                      <p className="note-feedback note-feedback--error" role="alert">
                        <AlertIcon />
                        <span>{noteActionError}</span>
                      </p>
                    ) : null}
                  </form>
                )}
              </section>
            ) : null}
          </div>
        </div>
      </div>
      {editorOpen ? (
        <div className="notes-editor-nav">
          <button
            type="button"
            className="button button--compact"
            onClick={() => navigate(-1)}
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
              <button
                type="submit"
                form={
                  unsavedContext === "note"
                    ? "note-editor-form"
                    : unsavedContext === "capture"
                      ? "note-capture-form"
                      : "note-inbox-form"
                }
                className="button button--primary button--compact note-unsaved-bar__submit"
                disabled={
                  unsavedContext === "note"
                    ? saving || deleting || title.trim().length === 0
                    : unsavedContext === "capture"
                      ? capturing ||
                        (captureKind === "url"
                          ? captureUrl.trim().length === 0
                          : captureText.trim().length === 0)
                      : inboxSaving || inboxTitle.trim().length === 0
                }
              >
                {unsavedContext === "note"
                  ? saving
                    ? "Saving…"
                    : "Save changes"
                  : unsavedContext === "capture"
                    ? capturing
                      ? "Capturing…"
                      : "Capture for review"
                    : inboxSaving
                      ? "Saving…"
                      : "Move to note"}
              </button>
            </div>
          </div>
        </section>
      ) : null}
      {unsavedGuard.pendingNavigation ? (
        <InlineConfirm
          message={
            unsavedGuard.pendingSameUrlPop
              ? discardMessage
              : "Leave this page? Your unsaved changes will be lost."
          }
          confirmLabel={unsavedGuard.pendingSameUrlPop ? "Discard changes" : "Leave page"}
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
