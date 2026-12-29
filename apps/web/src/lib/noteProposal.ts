import type {
  Note,
  NoteEpistemic,
  NoteProposal,
  NoteProposalAcceptInput,
  NoteStatus,
} from "@refrisson/shared";
import { parseNoteTags } from "./chat";

export const noteStatusValues: NoteStatus[] = ["active", "stale", "archived"];
export const noteStatusLabels: Record<NoteStatus, string> = {
  active: "Active",
  stale: "Stale",
  archived: "Archived",
};
export const noteEpistemicValues: NoteEpistemic[] = ["verified", "assumption", "opinion"];
export const noteEpistemicLabels: Record<NoteEpistemic, string> = {
  verified: "Verified",
  assumption: "Assumption",
  opinion: "Opinion",
};

export interface NoteProposalDraft {
  title: string;
  body: string;
  tags: string;
  status: NoteStatus;
  epistemic: NoteEpistemic | null;
  reviewBy: string | null;
  touched: {
    status: boolean;
    epistemic: boolean;
    reviewBy: boolean;
  };
}

export function initialNoteProposalDraft(proposal: NoteProposal): NoteProposalDraft {
  return {
    title: proposal.title,
    body: proposal.body,
    tags: proposal.tags.join(", "),
    status: proposal.noteStatus ?? "active",
    epistemic: proposal.epistemic === undefined ? null : proposal.epistemic,
    reviewBy: proposal.reviewBy === undefined ? null : proposal.reviewBy,
    touched: { status: false, epistemic: false, reviewBy: false },
  };
}

export function withLiveNoteDefaults(
  proposal: NoteProposal,
  draft: NoteProposalDraft,
  note: Note,
): NoteProposalDraft {
  if (proposal.action !== "update") return draft;
  return {
    ...draft,
    status: !draft.touched.status && proposal.noteStatus === undefined ? note.status : draft.status,
    epistemic:
      !draft.touched.epistemic && proposal.epistemic === undefined
        ? note.epistemic
        : draft.epistemic,
    reviewBy:
      !draft.touched.reviewBy && proposal.reviewBy === undefined ? note.reviewBy : draft.reviewBy,
  };
}

export function noteProposalContentChanged(
  proposal: NoteProposal,
  field: "title" | "body" | "tags",
): boolean {
  if (proposal.action === "create") return true;
  if (proposal.action !== "update") return false;
  if (proposal.changedFields === undefined) return true;
  return proposal.changedFields.includes(field);
}

export function noteProposalRequiresTitle(proposal: NoteProposal): boolean {
  return proposal.action === "create" || noteProposalContentChanged(proposal, "title");
}

export function noteProposalRequiresBody(proposal: NoteProposal): boolean {
  return proposal.action === "create" || noteProposalContentChanged(proposal, "body");
}

function normalizedTitle(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function buildNoteProposalAcceptInput(
  proposal: NoteProposal,
  draft: NoteProposalDraft,
): NoteProposalAcceptInput {
  const input: NoteProposalAcceptInput = {};
  if (proposal.action === "create") {
    input.title = normalizedTitle(draft.title);
    input.body = draft.body.trim();
    input.tags = parseNoteTags(draft.tags);
  } else if (proposal.action === "update") {
    if (noteProposalContentChanged(proposal, "title")) {
      input.title = normalizedTitle(draft.title);
    }
    if (noteProposalContentChanged(proposal, "body")) {
      input.body = draft.body.trim();
    }
    if (noteProposalContentChanged(proposal, "tags")) {
      input.tags = parseNoteTags(draft.tags);
    }
  }
  if (proposal.action !== "delete") {
    if (proposal.noteStatus !== undefined || draft.touched.status) {
      input.status = draft.status;
    }
    if (proposal.epistemic !== undefined || draft.touched.epistemic) {
      input.epistemic = draft.epistemic;
    }
    if (proposal.reviewBy !== undefined || draft.touched.reviewBy) {
      input.reviewBy = draft.reviewBy;
    }
  }
  return input;
}

export function reviewDateInputValue(reviewBy: string | null): string {
  return reviewBy ? reviewBy.slice(0, 10) : "";
}

export function reviewByFromDateInput(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? `${trimmed}T00:00:00.000Z` : null;
}
