import type { MemoryProposal, NoteProposal } from "@refrisson/shared";

export function actionLabel(action: MemoryProposal["action"] | NoteProposal["action"]): string {
  if (action === "delete") return "Delete";
  if (action === "merge") return "Merge";
  if (action === "update") return "Update";
  return "Create";
}

export function shortExcerpt(text: string, max = 60): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length === 0) return "Untitled";
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, max - 1).trimEnd()}…`;
}
