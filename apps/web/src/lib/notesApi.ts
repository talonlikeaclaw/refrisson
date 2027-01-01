import {
  type Note,
  type NoteBacklinksResponse,
  type NoteContradictionListResponse,
  type NoteContradictionResolveInput,
  type NoteContradictionResolveResponse,
  type NoteCreateInput,
  type NoteDraftResponse,
  type NoteEpistemicFilter,
  type NoteInboxItem,
  type NoteInboxListResponse,
  type NoteInboxPromoteInput,
  type NoteIngestInput,
  type NoteListResponse,
  type NoteProposalAcceptInput,
  type NoteProposalAcceptResponse,
  type NoteProposalDismissResponse,
  type NoteProposalListResponse,
  type NoteRelatedInput,
  type NoteRelatedResponse,
  type NoteReviewResponse,
  type NoteStatus,
  type NoteUpdateInput,
  noteBacklinksResponseSchema,
  noteContradictionListResponseSchema,
  noteContradictionResolveInputSchema,
  noteContradictionResolveResponseSchema,
  noteCreateInputSchema,
  noteDeleteResponseSchema,
  noteDraftRequestSchema,
  noteDraftResponseSchema,
  noteInboxDeleteResponseSchema,
  noteInboxItemSchema,
  noteInboxListResponseSchema,
  noteInboxPromoteInputSchema,
  noteInboxPromoteResponseSchema,
  noteIngestInputSchema,
  noteListResponseSchema,
  noteProposalAcceptInputSchema,
  noteProposalAcceptResponseSchema,
  noteProposalDismissResponseSchema,
  noteProposalListResponseSchema,
  noteRelatedInputSchema,
  noteRelatedResponseSchema,
  noteReviewResponseSchema,
  noteSchema,
  noteUpdateInputSchema,
} from "@refrisson/shared";
import { fetchJson } from "./apiClient";
import { parseRequest } from "./requestValidation";

function notePath(id: string): string {
  return `/api/notes/${encodeURIComponent(id)}`;
}

export async function listNotes(
  query = "",
  tag?: string | null,
  status?: NoteStatus | null,
  epistemic?: NoteEpistemicFilter | null,
  signal?: AbortSignal,
): Promise<NoteListResponse> {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set("q", trimmed);
  if (tag) params.set("tag", tag);
  if (epistemic) params.set("epistemic", epistemic);
  if (status) params.set("status", status);
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const json = await fetchJson(`/api/notes${suffix}`, { signal });
  return noteListResponseSchema.parse(json);
}

export async function getNote(id: string, signal?: AbortSignal): Promise<Note> {
  const json = await fetchJson(notePath(id), { signal });
  return noteSchema.parse(json);
}

export async function createNote(input: NoteCreateInput): Promise<Note> {
  const body = parseRequest(noteCreateInputSchema, input, "Enter a valid note.");
  const json = await fetchJson("/api/notes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return noteSchema.parse(json);
}

export async function ingestNote(input: NoteIngestInput): Promise<NoteInboxItem> {
  const body = parseRequest(noteIngestInputSchema, input, "Enter a valid capture.");
  const json = await fetchJson("/api/notes/ingest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return noteInboxItemSchema.parse(json);
}

export async function draftNote(text: string): Promise<NoteDraftResponse> {
  const body = parseRequest(noteDraftRequestSchema, { text }, "Enter a reply to save.");
  const json = await fetchJson("/api/notes/draft", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return noteDraftResponseSchema.parse(json);
}

export async function updateNote(id: string, input: NoteUpdateInput): Promise<Note> {
  const body = parseRequest(noteUpdateInputSchema, input, "Enter a valid note.");
  const json = await fetchJson(notePath(id), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return noteSchema.parse(json);
}

export async function deleteNote(id: string): Promise<void> {
  const json = await fetchJson(notePath(id), { method: "DELETE" });
  noteDeleteResponseSchema.parse(json);
}

export async function getNoteBacklinks(
  id: string,
  signal?: AbortSignal,
): Promise<NoteBacklinksResponse> {
  const json = await fetchJson(`${notePath(id)}/backlinks`, { signal });
  return noteBacklinksResponseSchema.parse(json);
}

export async function getRelatedNotes(
  input: NoteRelatedInput,
  signal?: AbortSignal,
): Promise<NoteRelatedResponse> {
  const body = parseRequest(noteRelatedInputSchema, input, "Enter a note draft.");
  const json = await fetchJson("/api/notes/related", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  return noteRelatedResponseSchema.parse(json);
}

export async function listPendingNoteProposals(
  signal?: AbortSignal,
): Promise<NoteProposalListResponse> {
  const json = await fetchJson("/api/note-proposals", { signal });
  return noteProposalListResponseSchema.parse(json);
}

export async function acceptNoteProposal(
  id: string,
  input: NoteProposalAcceptInput,
): Promise<NoteProposalAcceptResponse> {
  const body = parseRequest(noteProposalAcceptInputSchema, input, "Enter a valid note.");
  const json = await fetchJson(`/api/note-proposals/${encodeURIComponent(id)}/accept`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return noteProposalAcceptResponseSchema.parse(json);
}

export async function dismissNoteProposal(id: string): Promise<NoteProposalDismissResponse> {
  const json = await fetchJson(`/api/note-proposals/${encodeURIComponent(id)}/dismiss`, {
    method: "POST",
  });
  return noteProposalDismissResponseSchema.parse(json);
}

export async function reviewNote(id: string): Promise<Note> {
  const json = await fetchJson(`${notePath(id)}/review`, { method: "POST" });
  return noteSchema.parse(json);
}

export async function listNoteReviews(signal?: AbortSignal): Promise<NoteReviewResponse> {
  const json = await fetchJson("/api/note-reviews", { signal });
  return noteReviewResponseSchema.parse(json);
}

export async function listNoteContradictions(
  signal?: AbortSignal,
): Promise<NoteContradictionListResponse> {
  const json = await fetchJson("/api/note-contradictions", { signal });
  return noteContradictionListResponseSchema.parse(json);
}

export async function resolveNoteContradiction(
  id: string,
  input: NoteContradictionResolveInput = {},
): Promise<NoteContradictionResolveResponse> {
  const body = parseRequest(
    noteContradictionResolveInputSchema,
    input,
    "Enter a valid contradiction resolution.",
  );
  const json = await fetchJson(`/api/note-contradictions/${encodeURIComponent(id)}/resolve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return noteContradictionResolveResponseSchema.parse(json);
}

export async function listNoteInbox(signal?: AbortSignal): Promise<NoteInboxListResponse> {
  const json = await fetchJson("/api/note-inbox", { signal });
  return noteInboxListResponseSchema.parse(json);
}

export async function getNoteInboxItem(id: string, signal?: AbortSignal): Promise<NoteInboxItem> {
  const json = await fetchJson(`/api/note-inbox/${encodeURIComponent(id)}`, { signal });
  return noteInboxItemSchema.parse(json);
}

export async function promoteNoteInboxItem(
  id: string,
  input: NoteInboxPromoteInput,
): Promise<Note> {
  const body = parseRequest(noteInboxPromoteInputSchema, input, "Enter a valid note.");
  const json = await fetchJson(`/api/note-inbox/${encodeURIComponent(id)}/promote`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return noteInboxPromoteResponseSchema.parse(json).note;
}

export async function discardNoteInboxItem(id: string): Promise<void> {
  const json = await fetchJson(`/api/note-inbox/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  noteInboxDeleteResponseSchema.parse(json);
}
