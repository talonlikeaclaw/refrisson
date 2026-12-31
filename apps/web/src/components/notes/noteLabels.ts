import type { NoteEpistemicFilter, NoteStatus } from "@refrisson/shared";
import {
  noteEpistemicLabels,
  noteEpistemicValues,
  noteStatusLabels,
  noteStatusValues,
} from "../../lib/noteProposal";

export function captureSourceLabel(sourceUrl: string): string {
  try {
    return new URL(sourceUrl).hostname;
  } catch {
    return sourceUrl;
  }
}

export const epistemicLabels = noteEpistemicLabels;
export const epistemicValues = noteEpistemicValues;
export const statusLabels = noteStatusLabels;
export const statusValues = noteStatusValues;

export const statusTabs: Array<{ value: NoteStatus | "all"; label: string }> = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "stale", label: "Stale" },
  { value: "archived", label: "Archived" },
];

export const evidenceFilterTabs: Array<{ value: NoteEpistemicFilter; label: string }> = [
  { value: "verified", label: "Verified" },
  { value: "assumption", label: "Assumption" },
  { value: "opinion", label: "Opinion" },
  { value: "none", label: "No evidence set" },
];

export function listTitle(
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
