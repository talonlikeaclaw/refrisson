import type { Note, NoteInboxItem } from "@refrisson/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../lib/apiClient";
import { requestScopedRefresh } from "../../lib/appRefresh";
import { parseNoteTags } from "../../lib/chat";
import { discardNoteInboxItem, getNoteInboxItem, promoteNoteInboxItem } from "../../lib/notesApi";
import { redirectIfUnauthorized } from "../../lib/requestValidation";

export type CaptureReviewStatus =
  "loading" | "ready" | "not-found" | "error" | "promoted" | "discarded";

export interface CaptureReview {
  status: CaptureReviewStatus;
  item: NoteInboxItem | null;
  title: string;
  setTitle: (value: string) => void;
  tagsInput: string;
  setTagsInput: (value: string) => void;
  busy: "move" | "discard" | null;
  error: string | null;
  promotedNote: Note | null;
  retry: () => void;
  move: () => Promise<void>;
  discard: () => Promise<void>;
}

/** Shared guarded load/promote/discard lifecycle for one inbox capture. */
export function useCaptureReview(inboxItemId: string): CaptureReview {
  const [status, setStatus] = useState<CaptureReviewStatus>("loading");
  const [item, setItem] = useState<NoteInboxItem | null>(null);
  const [title, setTitle] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [busy, setBusy] = useState<"move" | "discard" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [promotedNote, setPromotedNote] = useState<Note | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const generationRef = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey retries the capture load.
  useEffect(() => {
    const generation = ++generationRef.current;
    const controller = new AbortController();
    setStatus("loading");
    setError(null);
    getNoteInboxItem(inboxItemId, controller.signal)
      .then((full) => {
        if (controller.signal.aborted || generationRef.current !== generation) return;
        setItem(full);
        setTitle(full.title);
        setTagsInput(full.tags.join(", "));
        setStatus("ready");
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || generationRef.current !== generation) return;
        if (redirectIfUnauthorized(cause)) return;
        if (cause instanceof ApiError && (cause.status === 404 || cause.status === 403)) {
          setStatus("not-found");
        } else {
          setStatus("error");
          setError(cause instanceof Error ? cause.message : "Could not load this capture.");
        }
      });
    return () => controller.abort();
  }, [inboxItemId, reloadKey]);

  const retry = useCallback(() => {
    setReloadKey((current) => current + 1);
  }, []);

  const move = useCallback(async () => {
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
      const saved = await promoteNoteInboxItem(inboxItemId, {
        title: normalizedTitle,
        body: item.body,
        tags,
        epistemic: item.epistemic ?? null,
      });
      setPromotedNote(saved);
      setStatus("promoted");
      requestScopedRefresh("notes");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(cause instanceof Error ? cause.message : "Could not move this capture to a note.");
    } finally {
      setBusy(null);
    }
  }, [busy, inboxItemId, item, tagsInput, title]);

  const discard = useCallback(async () => {
    if (busy) return;
    setBusy("discard");
    setError(null);
    try {
      await discardNoteInboxItem(inboxItemId);
      setStatus("discarded");
      requestScopedRefresh("notes");
    } catch (cause) {
      if (redirectIfUnauthorized(cause)) return;
      setError(cause instanceof Error ? cause.message : "Could not discard this capture.");
    } finally {
      setBusy(null);
    }
  }, [busy, inboxItemId]);

  return {
    status,
    item,
    title,
    setTitle,
    tagsInput,
    setTagsInput,
    busy,
    error,
    promotedNote,
    retry,
    move,
    discard,
  };
}
