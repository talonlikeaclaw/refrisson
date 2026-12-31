export type NotesPane =
  | { kind: "new" }
  | { kind: "capture" }
  | { kind: "note"; id: string }
  | { kind: "inbox"; id: string };

const FILTER_PARAMS = ["q", "status", "tag", "evidence", "view"] as const;

export function notesPaneFromSearch(params: URLSearchParams): NotesPane | null {
  const kind = params.get("pane");
  const id = params.get("id");
  if (kind === "new") return { kind: "new" };
  if (kind === "capture") return { kind: "capture" };
  if (kind === "note" && id) return { kind: "note", id };
  if (kind === "inbox" && id) return { kind: "inbox", id };
  return null;
}

export function notesPaneKey(pane: NotesPane | null): string {
  if (!pane) return "library";
  return "id" in pane ? `${pane.kind}:${pane.id}` : pane.kind;
}

/**
 * Path for a Notes pane, preserving list-context parameters
 * (q, status, tag, evidence, view) from the current search string.
 */
export function notesPanePath(pane: NotesPane | null, currentSearch?: string): string {
  const params = new URLSearchParams(currentSearch ?? "");
  params.delete("pane");
  params.delete("id");
  if (pane) {
    params.set("pane", pane.kind);
    if ("id" in pane) params.set("id", pane.id);
  }
  const query = params.toString();
  return query ? `/notes?${query}` : "/notes";
}

export function notesLibraryPath(currentSearch?: string): string {
  return notesPanePath(null, currentSearch);
}

export function notesInboxListPath(currentSearch?: string): string {
  const params = new URLSearchParams(currentSearch ?? "");
  params.delete("pane");
  params.delete("id");
  params.set("view", "inbox");
  return `/notes?${params.toString()}`;
}

export function notesListFilterParams(currentSearch?: string): URLSearchParams {
  const source = new URLSearchParams(currentSearch ?? "");
  const params = new URLSearchParams();
  for (const key of FILTER_PARAMS) {
    const value = source.get(key);
    if (value) params.set(key, value);
  }
  return params;
}
