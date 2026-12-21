import type { Note, NoteEpistemic, NoteSummary } from "@refrisson/shared";
import { NOTE_BODY_MAX_CHARS } from "@refrisson/shared";
import { type FormEvent, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertIcon,
  CheckIcon,
  ChevronIcon,
  ExternalLinkIcon,
  NotesIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from "../components/Icons";
import { InlineConfirm } from "../components/InlineConfirm";
import { formatMemoryDate, parseNoteTags } from "../lib/chat";
import { ApiError } from "../lib/conversationApi";
import { safeMarkdownUrl } from "../lib/markdown";
import {
  createNote,
  deleteNote,
  getNote,
  ingestNote,
  listNotes,
  updateNote,
} from "../lib/notesApi";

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

function NotePreview({ content }: { content: string }) {
  return (
    <div className="assistant-answer note-preview">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={safeMarkdownUrl}
        skipHtml
        components={{
          a: ({ href, children }) =>
            href ? (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          table: ({ children }) => (
            <div className="table-scroll">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function listTitle(query: string, tag: string | null): string {
  if (query.trim()) return "Search results";
  if (tag) return `Notes tagged ${tag}`;
  return "All notes";
}

export function NotesPage() {
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [tagFilter, setTagFilter] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureKind, setCaptureKind] = useState<CaptureKind>("url");
  const [captureUrl, setCaptureUrl] = useState("");
  const [captureText, setCaptureText] = useState("");
  const [captureTitle, setCaptureTitle] = useState("");
  const [captureTags, setCaptureTags] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [title, setTitle] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [epistemic, setEpistemic] = useState<NoteEpistemic | "">("");
  const [body, setBody] = useState("");
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteReloadKey, setNoteReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the fetch.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    listNotes(appliedQuery, tagFilter, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setNotes(response.notes);
        const fetchedTags = collectTags(response.notes);
        setAllTags((current) => {
          if (!appliedQuery && !tagFilter) return fetchedTags;
          return [...new Set([...current, ...fetchedTags])].sort((left, right) =>
            left.localeCompare(right),
          );
        });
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
  }, [reloadKey, appliedQuery, tagFilter]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: noteReloadKey retries the fetch.
  useEffect(() => {
    if (!editingId) return undefined;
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
  }, [editingId, noteReloadKey]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedQuery(query.trim());
    setConfirmDelete(false);
    setActionError(null);
    setActionMessage(null);
  }

  function clearFilters() {
    setQuery("");
    setAppliedQuery("");
    setTagFilter(null);
    setConfirmDelete(false);
    setActionError(null);
    setActionMessage(null);
  }

  function selectTag(tag: string | null) {
    setTagFilter(tag);
    setConfirmDelete(false);
    setActionError(null);
    setActionMessage(null);
  }

  function startCreate() {
    setCreating(true);
    setCaptureOpen(false);
    setCaptureError(null);
    setEditingId(null);
    setActiveNote(null);
    setTitle("");
    setTagsInput("");
    setEpistemic("");
    setBody("");
    setNoteLoading(false);
    setNoteError(null);
    setConfirmDelete(false);
    setActionError(null);
    setActionMessage(null);
  }

  function startCapture() {
    setCaptureOpen(true);
    setCreating(false);
    setEditingId(null);
    setActiveNote(null);
    setCaptureKind("url");
    setCaptureUrl("");
    setCaptureText("");
    setCaptureTitle("");
    setCaptureTags("");
    setEpistemic("");
    setCaptureError(null);
    setNoteLoading(false);
    setNoteError(null);
    setConfirmDelete(false);
    setActionError(null);
    setActionMessage(null);
  }

  function closeCapture() {
    setCaptureOpen(false);
    setCaptureError(null);
  }

  function openNote(note: NoteSummary) {
    setCreating(false);
    setCaptureOpen(false);
    setCaptureError(null);
    setEditingId(note.id);
    setActiveNote(null);
    setNoteError(null);
    setConfirmDelete(false);
    setActionError(null);
    setActionMessage(null);
  }

  function closeEditor() {
    setCreating(false);
    setCaptureOpen(false);
    setCaptureError(null);
    setEditingId(null);
    setActiveNote(null);
    setNoteLoading(false);
    setNoteError(null);
    setConfirmDelete(false);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedTitle = title.trim().replace(/\s+/g, " ");
    if (!normalizedTitle) {
      setActionError("Enter a note title.");
      return;
    }
    const tags = parseNoteTags(tagsInput);
    if (tags.length > 20) {
      setActionError("Use 20 tags or fewer.");
      return;
    }
    setSaving(true);
    setActionError(null);
    setActionMessage(null);
    setConfirmDelete(false);
    try {
      const saved =
        creating || !editingId
          ? await createNote({ title: normalizedTitle, body, tags, epistemic: epistemic || null })
          : await updateNote(editingId, {
              title: normalizedTitle,
              body,
              tags,
              epistemic: epistemic || null,
            });
      setActiveNote(saved);
      setTitle(saved.title);
      setTagsInput(saved.tags.join(", "));
      setEpistemic(saved.epistemic ?? "");
      setBody(saved.body);
      setAllTags((current) =>
        [...new Set([...current, ...saved.tags])].sort((left, right) => left.localeCompare(right)),
      );
      if (creating) {
        setCreating(false);
        setEditingId(saved.id);
      }
      setReloadKey((current) => current + 1);
      setActionMessage("Note saved.");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setActionError(cause instanceof Error ? cause.message : "Could not save this note.");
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
    setActionError(null);
    setActionMessage(null);
    try {
      let saved: Note;
      if (captureKind === "url") {
        saved = await ingestNote({
          kind: "url",
          url: captureUrl.trim(),
          ...(normalizedTitle ? { title: normalizedTitle } : {}),
          tags,
        });
      } else {
        saved = await ingestNote({
          kind: "text",
          text: captureText,
          ...(normalizedTitle ? { title: normalizedTitle } : {}),
          tags,
        });
      }
      setCaptureOpen(false);
      setCreating(false);
      setEditingId(saved.id);
      setActiveNote(saved);
      setTitle(saved.title);
      setTagsInput(saved.tags.join(", "));
      setEpistemic(saved.epistemic ?? "");
      setBody(saved.body);
      setAllTags((current) =>
        [...new Set([...current, ...saved.tags])].sort((left, right) => left.localeCompare(right)),
      );
      setReloadKey((current) => current + 1);
      setActionMessage("Note captured.");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setCaptureError(cause instanceof Error ? cause.message : "Could not capture this note.");
    } finally {
      setCapturing(false);
    }
  }

  async function handleDelete() {
    if (!editingId) return;
    setDeleting(true);
    setActionError(null);
    setActionMessage(null);
    try {
      await deleteNote(editingId);
      setConfirmDelete(false);
      setCreating(false);
      setEditingId(null);
      setActiveNote(null);
      setNoteError(null);
      setReloadKey((current) => current + 1);
      setActionMessage("Note deleted.");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setActionError(cause instanceof Error ? cause.message : "Could not delete this note.");
    } finally {
      setDeleting(false);
    }
  }

  const editorOpen = creating || editingId !== null || captureOpen;
  const filtered = appliedQuery.trim().length > 0 || tagFilter !== null;
  const emptyTitle = filtered ? "No matching notes" : "No notes yet";
  const emptyBody = filtered
    ? "Try a different search or clear the filters."
    : "Create a Markdown note to keep plans, references, and details here.";

  return (
    <div className="page-scroll page-scroll--wide">
      <div className="page-column page-column--wide">
        <div className={`notes-top${editorOpen ? "" : " notes-top--single"}`}>
          <p className="page-intro">Private Markdown notes with tags, search, and capture.</p>

          {actionMessage ? (
            <p className="note-feedback" role="status">
              <CheckIcon />
              <span>{actionMessage}</span>
            </p>
          ) : null}
          {actionError ? (
            <p className="note-feedback note-feedback--error" role="alert">
              <AlertIcon />
              <span>{actionError}</span>
            </p>
          ) : null}
        </div>

        <div
          className={`notes-layout${editorOpen ? " notes-layout--editing" : " notes-layout--single"}`}
        >
          <section className="notes-list-pane" aria-label="Notes list">
            <div className="notes-toolbar">
              <div className="notes-toolbar__row">
                <form className="memory-search notes-search" onSubmit={handleSearch}>
                  <SearchIcon />
                  <label className="sr-only" htmlFor="notes-search-input">
                    Search notes
                  </label>
                  <input
                    id="notes-search-input"
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search notes"
                    maxLength={200}
                  />
                  <button type="submit" className="button button--quiet button--compact">
                    Search
                  </button>
                </form>
                <button
                  type="button"
                  className="button button--quiet button--compact notes-capture-button"
                  onClick={startCapture}
                >
                  <NotesIcon />
                  <span>Capture</span>
                </button>
                <button
                  type="button"
                  className="button button--primary button--compact notes-new-button"
                  onClick={startCreate}
                >
                  <PlusIcon />
                  <span>New note</span>
                </button>
              </div>
              {allTags.length > 0 ? (
                <fieldset className="notes-tag-filters">
                  <legend className="sr-only">Filter by tag</legend>
                  <button
                    type="button"
                    className="notes-tag-filter"
                    aria-pressed={tagFilter === null}
                    onClick={() => selectTag(null)}
                  >
                    All tags
                  </button>
                  {allTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="notes-tag-filter"
                      aria-pressed={tagFilter === tag}
                      onClick={() => selectTag(tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </fieldset>
              ) : null}
            </div>

            {loading ? (
              <section className="panel" role="status" aria-label="Loading notes">
                <span className="skeleton skeleton--short" />
                <span className="skeleton skeleton--bubble" />
              </section>
            ) : error ? (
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
            ) : notes.length === 0 ? (
              <section className="panel empty-feature" aria-labelledby="notes-empty-title">
                <span className="empty-feature__icon" aria-hidden="true">
                  <NotesIcon />
                </span>
                <h2 id="notes-empty-title">{emptyTitle}</h2>
                <p>{emptyBody}</p>
                <div className="empty-feature__action">
                  {filtered ? (
                    <button type="button" className="button button--primary" onClick={clearFilters}>
                      Clear filters
                    </button>
                  ) : (
                    <button type="button" className="button button--primary" onClick={startCreate}>
                      <PlusIcon />
                      <span>Create a note</span>
                    </button>
                  )}
                </div>
              </section>
            ) : (
              <section aria-labelledby="notes-list-title">
                <h2 id="notes-list-title" className="memory-list-title">
                  {listTitle(appliedQuery, tagFilter)}
                </h2>
                <ul className="notes-list">
                  {notes.map((note) => (
                    <li key={note.id}>
                      <button
                        type="button"
                        className="note-card"
                        aria-pressed={!creating && editingId === note.id}
                        onClick={() => openNote(note)}
                      >
                        <span className="note-card__title">{note.title}</span>
                        <span
                          className={`note-card__excerpt${note.excerpt ? "" : " note-card__excerpt--empty"}`}
                        >
                          {note.excerpt || "Empty note"}
                        </span>
                        <span className="note-card__meta">
                          {note.epistemic ? (
                            <span className={`note-epistemic note-epistemic--${note.epistemic}`}>
                              {epistemicLabels[note.epistemic]}
                            </span>
                          ) : null}
                          {note.tags.length > 0 ? (
                            <span className="note-card__tags">
                              {note.tags.map((tag) => (
                                <span key={tag} className="note-tag">
                                  {tag}
                                </span>
                              ))}
                            </span>
                          ) : null}
                          <span className="note-card__date">
                            Updated{" "}
                            <time dateTime={note.updatedAt}>
                              {formatMemoryDate(note.updatedAt)}
                            </time>
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </section>

          {captureOpen ? (
            <section className="panel note-editor-pane" aria-labelledby="note-capture-title">
              <div className="note-editor__head">
                <div className="note-editor__heading">
                  <span className="panel__icon" aria-hidden="true">
                    <NotesIcon />
                  </span>
                  <div>
                    <h2 id="note-capture-title">Capture note</h2>
                  </div>
                </div>
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={closeCapture}
                  disabled={capturing}
                >
                  Close capture
                </button>
              </div>
              <form className="note-editor__form" onSubmit={(event) => void handleCapture(event)}>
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
                    <input
                      id="note-capture-url"
                      className="note-field__input"
                      type="url"
                      inputMode="url"
                      value={captureUrl}
                      onChange={(event) => setCaptureUrl(event.target.value)}
                      placeholder="https://example.com/article"
                      required
                      disabled={capturing}
                    />
                    <p className="note-field__hint">
                      Extracts the main article as Markdown and organizes it with your configured
                      model.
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
                  <input
                    id="note-capture-title-input"
                    className="note-field__input"
                    value={captureTitle}
                    onChange={(event) => setCaptureTitle(event.target.value)}
                    placeholder="Derived automatically"
                    maxLength={200}
                    disabled={capturing}
                  />
                </div>
                <div className="note-field">
                  <label className="note-field__label" htmlFor="note-capture-tags">
                    Tags
                  </label>
                  <input
                    id="note-capture-tags"
                    className="note-field__input"
                    value={captureTags}
                    onChange={(event) => setCaptureTags(event.target.value)}
                    placeholder="garden, home"
                    disabled={capturing}
                  />
                  <p className="note-field__hint">Separate tags with commas.</p>
                </div>
                {captureError ? (
                  <p className="note-feedback note-feedback--error" role="alert">
                    <AlertIcon />
                    <span>{captureError}</span>
                  </p>
                ) : null}
                <div className="note-editor__actions">
                  <button
                    type="submit"
                    className="button button--primary button--compact"
                    disabled={
                      capturing ||
                      (captureKind === "url"
                        ? captureUrl.trim().length === 0
                        : captureText.trim().length === 0)
                    }
                  >
                    {capturing ? "Capturing…" : "Capture note"}
                  </button>
                  <button
                    type="button"
                    className="button button--quiet button--compact"
                    onClick={closeCapture}
                    disabled={capturing}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </section>
          ) : editorOpen ? (
            <section className="panel note-editor-pane" aria-labelledby="note-editor-title">
              <div className="note-editor__head">
                <div className="note-editor__heading">
                  <span className="panel__icon" aria-hidden="true">
                    <NotesIcon />
                  </span>
                  <div>
                    <h2 id="note-editor-title">{creating ? "New note" : "Edit note"}</h2>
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
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={closeEditor}
                  disabled={saving || deleting}
                >
                  Close editor
                </button>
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
                    <button
                      type="button"
                      className="button button--quiet button--compact"
                      onClick={closeEditor}
                    >
                      Close editor
                    </button>
                  </div>
                </div>
              ) : (
                <form className="note-editor__form" onSubmit={(event) => void handleSave(event)}>
                  <div className="note-field">
                    <label className="note-field__label" htmlFor="note-title-input">
                      Note title
                    </label>
                    <input
                      id="note-title-input"
                      className="note-field__input"
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      maxLength={200}
                      required
                      disabled={saving || deleting}
                    />
                  </div>
                  <div className="note-field">
                    <label className="note-field__label" htmlFor="note-tags-input">
                      Tags
                    </label>
                    <input
                      id="note-tags-input"
                      className="note-field__input"
                      value={tagsInput}
                      onChange={(event) => setTagsInput(event.target.value)}
                      placeholder="garden, home"
                      aria-describedby="note-tags-hint"
                      disabled={saving || deleting}
                    />
                    <p id="note-tags-hint" className="note-field__hint">
                      Separate tags with commas.
                    </p>
                  </div>
                  <div className="note-field">
                    <label className="note-field__label" htmlFor="note-epistemic-input">
                      Evidence
                    </label>
                    <select
                      id="note-epistemic-input"
                      className="note-field__input"
                      value={epistemic}
                      onChange={(event) => setEpistemic(event.target.value as NoteEpistemic | "")}
                      disabled={saving || deleting}
                    >
                      <option value="">Not specified</option>
                      {epistemicValues.map((value) => (
                        <option key={value} value={value}>
                          {epistemicLabels[value]}
                        </option>
                      ))}
                    </select>
                    <p className="note-field__hint">
                      What kind of claim this note records: sourced fact, assumption, or opinion.
                    </p>
                  </div>
                  <div className="note-field">
                    <label className="note-field__label" htmlFor="note-body-input">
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
                  {body.trim().length > 0 ? (
                    <details className="note-preview-disclosure">
                      <summary>
                        <span>Preview</span>
                        <ChevronIcon className="note-preview-disclosure__chevron" />
                      </summary>
                      <NotePreview content={body} />
                    </details>
                  ) : null}
                  <div className="note-editor__actions">
                    <button
                      type="submit"
                      className="button button--primary button--compact"
                      disabled={saving || deleting || title.trim().length === 0}
                    >
                      {saving ? "Saving…" : "Save note"}
                    </button>
                    {!creating && activeNote ? (
                      confirmDelete ? (
                        <InlineConfirm
                          message="Delete this note?"
                          confirmLabel="Delete permanently"
                          busy={deleting}
                          onConfirm={() => void handleDelete()}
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
                          <span>Delete note</span>
                        </button>
                      )
                    ) : null}
                  </div>
                </form>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
