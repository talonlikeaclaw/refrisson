import {
  apiErrorResponseSchema,
  type Note,
  type NoteCreateInput,
  type NoteDraftResponse,
  type NoteIngestInput,
  type NoteListResponse,
  type NoteProposalAcceptInput,
  type NoteProposalAcceptResponse,
  type NoteProposalDismissResponse,
  type NoteProposalListResponse,
  type NoteUpdateInput,
  noteCreateInputSchema,
  noteDeleteResponseSchema,
  noteDraftRequestSchema,
  noteDraftResponseSchema,
  noteIngestInputSchema,
  noteListResponseSchema,
  noteProposalAcceptInputSchema,
  noteProposalAcceptResponseSchema,
  noteProposalDismissResponseSchema,
  noteProposalListResponseSchema,
  noteSchema,
  noteUpdateInputSchema,
} from "@refrisson/shared";
import { ApiError } from "./conversationApi";
import { parseRequest } from "./requestValidation";

async function toApiError(response: Response): Promise<ApiError> {
  let message = response.status === 401 ? "Sign in to continue." : "The request failed.";
  let code: string | undefined;
  try {
    const body: unknown = await response.json();
    const parsed = apiErrorResponseSchema.safeParse(body);
    if (parsed.success) {
      const bodyMessage = parsed.data.error ?? parsed.data.message;
      if (bodyMessage && bodyMessage.trim().length > 0) {
        message = bodyMessage;
      }
      code = parsed.data.code;
    }
  } catch {
    // Keep the status-based message when the response is not JSON.
  }
  return new ApiError(message, response.status, code);
}

async function fetchJson(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path, { credentials: "same-origin", ...init });
  if (!response.ok) throw await toApiError(response);
  return response.json();
}

function notePath(id: string): string {
  return `/api/notes/${encodeURIComponent(id)}`;
}

export async function listNotes(
  query = "",
  tag?: string | null,
  signal?: AbortSignal,
): Promise<NoteListResponse> {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set("q", trimmed);
  if (tag) params.set("tag", tag);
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

export async function ingestNote(input: NoteIngestInput): Promise<Note> {
  const body = parseRequest(noteIngestInputSchema, input, "Enter a valid capture.");
  const json = await fetchJson("/api/notes/ingest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return noteSchema.parse(json);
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
