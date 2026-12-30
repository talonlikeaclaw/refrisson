export type NotesPane =
  | { kind: "new" }
  | { kind: "capture" }
  | { kind: "note"; id: string }
  | { kind: "inbox"; id: string };

export function notesPaneFromState(state: unknown): NotesPane | null {
  if (state === null || typeof state !== "object" || !("notesPane" in state)) return null;
  const pane: unknown = state.notesPane;
  if (pane === null || typeof pane !== "object" || !("kind" in pane)) return null;
  const kind: unknown = pane.kind;
  const id: unknown = "id" in pane ? pane.id : undefined;
  if (kind === "new") return { kind: "new" };
  if (kind === "capture") return { kind: "capture" };
  if (kind === "note" && typeof id === "string" && id.length > 0) return { kind: "note", id };
  if (kind === "inbox" && typeof id === "string" && id.length > 0) return { kind: "inbox", id };
  return null;
}
