import type {
  MemoryProposal,
  Note,
  NoteEpistemic,
  NoteProposal,
  NoteStatus,
  PendingProposalItem,
  PendingProposalKind,
  PendingProposalsResponse,
  ProposalAction,
} from "@refrisson/shared";
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { AlertIcon, BackIcon, CheckIcon } from "../components/Icons";
import { InlineConfirm } from "../components/InlineConfirm";
import { GlassSelect } from "../components/liquid-glass/glass-select";
import { ProposalBulkBar } from "../components/ProposalBulkBar";
import { MemoryProposalRow } from "../components/proposals/MemoryProposalRow";
import { NoteProposalRow } from "../components/proposals/NoteProposalRow";
import { useProposalQueue } from "../components/proposals/useProposalQueue";
import { ReviewDateField } from "../components/ReviewDateField";
import { TextDiff } from "../components/TextDiff";
import { ApiError } from "../lib/apiClient";
import { requestScopedRefresh, useAppRefreshSignal } from "../lib/appRefresh";
import { safeReturnTo } from "../lib/authNavigation";
import { parseNoteTags } from "../lib/chat";
import { acceptMemoryProposal, dismissMemoryProposal } from "../lib/memoryApi";
import {
  buildNoteProposalAcceptInput,
  initialNoteProposalDraft,
  type NoteProposalDraft,
  noteEpistemicLabels,
  noteEpistemicValues,
  noteProposalContentChanged,
  noteProposalRequiresBody,
  noteProposalRequiresTitle,
  noteStatusLabels,
  noteStatusValues,
  reviewByFromDateInput,
  reviewDateInputValue,
  withLiveNoteDefaults,
} from "../lib/noteProposal";
import { acceptNoteProposal, dismissNoteProposal, getNote } from "../lib/notesApi";
import { listPendingProposals } from "../lib/proposalsApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";
import { useUnsavedChanges } from "../lib/unsavedChanges";

const ACTION_ORDER: readonly ProposalAction[] = ["create", "update", "delete", "merge"];

function joinList(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

function selectionSummary(
  memoryItems: readonly Extract<PendingProposalItem, { kind: "memory" }>[],
  noteItems: readonly Extract<PendingProposalItem, { kind: "note" }>[],
): string {
  const parts: string[] = [];
  for (const action of ACTION_ORDER) {
    const memoryCount = memoryItems.filter((item) => item.proposal.action === action).length;
    if (memoryCount > 0) {
      if (action === "create") {
        parts.push(`${memoryCount} new ${memoryCount === 1 ? "memory" : "memories"}`);
      } else {
        const noun = action === "update" ? "update" : action === "delete" ? "deletion" : "merge";
        parts.push(`${memoryCount} memory ${noun}${memoryCount === 1 ? "" : "s"}`);
      }
    }
    if (action === "merge") continue;
    const noteCount = noteItems.filter((item) => item.proposal.action === action).length;
    if (noteCount > 0) {
      if (action === "create") {
        parts.push(`${noteCount} new ${noteCount === 1 ? "note" : "notes"}`);
      } else {
        const noun = action === "update" ? "update" : "deletion";
        parts.push(`${noteCount} note ${noun}${noteCount === 1 ? "" : "s"}`);
      }
    }
  }
  return joinList(parts);
}

export function ProposalsPage() {
  const location = useLocation();
  const stateRecord = location.state as { from?: unknown; returnTo?: unknown } | null;
  const validatedReturn =
    typeof stateRecord?.returnTo === "string" ? safeReturnTo(stateRecord.returnTo) : null;
  const fromNotes =
    stateRecord?.from === "/notes" ||
    (validatedReturn !== null && validatedReturn.startsWith("/notes"));
  const [searchParams] = useSearchParams();
  const deepKindParam = searchParams.get("kind");
  const deepIdParam = searchParams.get("id");
  const deepLink: { kind: "memory" | "note"; id: string } | null =
    (deepKindParam === "memory" || deepKindParam === "note") && deepIdParam
      ? { kind: deepKindParam, id: deepIdParam }
      : null;
  const activeKind: PendingProposalKind =
    deepKindParam === "note" || deepKindParam === "memory"
      ? deepKindParam
      : fromNotes
        ? "note"
        : "memory";
  const libraryForKind = activeKind === "note" ? "/notes" : "/memory";
  const honouredReturn =
    validatedReturn !== null &&
    (validatedReturn === "/review" || validatedReturn.startsWith(libraryForKind))
      ? validatedReturn
      : null;
  const backTo = honouredReturn ?? libraryForKind;
  function returnStateForKind(kind: PendingProposalKind): { returnTo: string } {
    if (honouredReturn === "/review") return { returnTo: "/review" };
    const library = kind === "note" ? "/notes" : "/memory";
    if (honouredReturn && honouredReturn.startsWith(library)) return { returnTo: honouredReturn };
    return { returnTo: library };
  }

  const {
    memoryProposalCount,
    noteProposalCount,
    items,
    liveNotes,
    count,
    nextCursor,
    deepLinkNotice,
    memoryDrafts,
    setMemoryDrafts,
    noteDrafts,
    setNoteDrafts,
    rowErrors,
    loading,
    loadingMore,
    error,
    actionError,
    busy,
    confirmState,
    setConfirmState,
    setReloadKey,
    loadMore,
    selectedMemory,
    selectedNotes,
    selectedCount,
    hasDraftEdits,
    confirmOnly,
    runBulkAction,
  } = useProposalQueue({ activeKind, deepLink });

  const unsavedGuard = useUnsavedChanges(hasDraftEdits);

  const selectionText = selectionSummary(selectedMemory, selectedNotes);
  const memoryDeletes = selectedMemory.filter((item) => item.proposal.action === "delete").length;
  const noteDeletes = selectedNotes.filter((item) => item.proposal.action === "delete").length;
  const deleteParts: string[] = [];
  if (memoryDeletes > 0)
    deleteParts.push(`${memoryDeletes} ${memoryDeletes === 1 ? "memory" : "memories"}`);
  if (noteDeletes > 0) deleteParts.push(`${noteDeletes} ${noteDeletes === 1 ? "note" : "notes"}`);
  const deleteSentence = deleteParts.length > 0 ? ` This deletes ${joinList(deleteParts)}.` : "";
  const kindNoun = activeKind === "note" ? "note" : "memory";
  const singleTarget = confirmState?.target ?? null;
  const singleMemory = items.filter(
    (item): item is Extract<PendingProposalItem, { kind: "memory" }> =>
      item.kind === "memory" && item.proposal.id === singleTarget?.id,
  );
  const singleNotes = items.filter(
    (item): item is Extract<PendingProposalItem, { kind: "note" }> =>
      item.kind === "note" && item.proposal.id === singleTarget?.id,
  );
  const singleItem = singleMemory[0] ?? singleNotes[0];
  const singleText = selectionSummary(singleMemory, singleNotes);
  const singleDeleteSentence =
    singleTarget && singleItem?.proposal.action === "delete"
      ? ` This deletes 1 ${singleTarget.kind === "note" ? "note" : "memory"}.`
      : "";
  const confirmMessage = singleTarget
    ? confirmState?.type === "dismiss"
      ? `Dismiss this proposal? This removes ${singleText} from the list. ${singleTarget.kind === "note" ? "Notes do" : "Memory does"} not change.`
      : `Confirm this proposal? This applies ${singleText}.${singleDeleteSentence}`
    : confirmState?.type === "dismiss"
      ? `Dismiss ${selectedCount} selected ${selectedCount === 1 ? "proposal" : "proposals"}? This removes ${selectionText} from the list. ${activeKind === "note" ? "Notes do" : "Memory does"} not change.`
      : `Confirm ${selectedCount} selected ${selectedCount === 1 ? "proposal" : "proposals"}? This applies ${selectionText}.${deleteSentence}`;
  const confirmLabel = confirmState?.type === "dismiss" ? "Dismiss selected" : "Confirm selected";

  return (
    <div className="page-scroll">
      <div className="page-column">
        <div className="proposals-back">
          <Link className="button button--quiet button--compact" to={backTo}>
            <BackIcon />
            <span>
              {backTo === "/review"
                ? "Back to Review"
                : activeKind === "note"
                  ? "Back to Notes"
                  : "Back to Memory"}
            </span>
          </Link>
        </div>
        <nav className="proposals-kind-tabs" aria-label="Proposal types">
          <Link
            className="button button--quiet button--compact"
            to="/proposals?kind=memory"
            state={returnStateForKind("memory")}
            aria-current={activeKind === "memory" ? "page" : undefined}
          >
            <span>Memory proposals ({memoryProposalCount})</span>
          </Link>
          <Link
            className="button button--quiet button--compact"
            to="/proposals?kind=note"
            state={returnStateForKind("note")}
            aria-current={activeKind === "note" ? "page" : undefined}
          >
            <span>Note proposals ({noteProposalCount})</span>
          </Link>
        </nav>
        <p className="page-intro">
          {activeKind === "note"
            ? "Review note proposals here. Edit fields before you confirm a proposal. Dismiss a proposal to leave notes unchanged."
            : "Review memory proposals here. Edit text before you confirm a proposal. Dismiss a proposal to leave memory unchanged."}
        </p>

        {deepLinkNotice ? (
          <p className="memory-feedback" role="status">
            <span>This proposal is no longer pending.</span>
          </p>
        ) : null}

        {actionError ? (
          <p className="memory-feedback memory-feedback--error" role="alert">
            <AlertIcon />
            <span>{actionError}</span>
          </p>
        ) : null}

        {loading && items.length === 0 ? (
          <section className="panel" role="status" aria-label="Loading proposals">
            <span className="skeleton skeleton--short" />
            <span className="skeleton skeleton--bubble" />
          </section>
        ) : error && items.length === 0 ? (
          <section className="panel" role="alert">
            <div className="panel__head">
              <span className="panel__icon" aria-hidden="true">
                <AlertIcon />
              </span>
              <h2>{activeKind === "note" ? "Note" : "Memory"} proposals could not load</h2>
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
        ) : count === 0 && items.length === 0 ? (
          <section className="panel" aria-labelledby="proposals-empty-title">
            <h2 id="proposals-empty-title">No pending {kindNoun} proposals</h2>
            <p>
              {activeKind === "note"
                ? "New note proposals from chat appear here for review."
                : "New memory proposals from chat appear here for review."}
            </p>
          </section>
        ) : (
          <>
            <ProposalBulkBar
              selectedCount={selectedCount}
              count={count}
              busy={busy}
              onConfirmSelected={() => setConfirmState({ type: "accept", target: null })}
              onDismissSelected={() => setConfirmState({ type: "dismiss", target: null })}
            />

            {(() => {
              const memoryItems = items.filter(
                (item): item is Extract<PendingProposalItem, { kind: "memory" }> =>
                  item.kind === "memory",
              );
              const noteItems = items.filter(
                (item): item is Extract<PendingProposalItem, { kind: "note" }> =>
                  item.kind === "note",
              );
              return (
                <>
                  {memoryItems.length > 0 ? (
                    <section className="panel" aria-labelledby="pending-memory-proposals-title">
                      <div className="panel__head">
                        <span className="panel__icon" aria-hidden="true">
                          <CheckIcon />
                        </span>
                        <h2 id="pending-memory-proposals-title">
                          Memory proposals ({memoryItems.length})
                        </h2>
                      </div>
                      <ul className="proposal-review-list">
                        {memoryItems.map((item) => (
                          <MemoryProposalRow
                            key={item.proposal.id}
                            item={item}
                            memoryDrafts={memoryDrafts}
                            setMemoryDrafts={setMemoryDrafts}
                            rowErrors={rowErrors}
                            busy={busy}
                            confirmOnly={confirmOnly}
                          />
                        ))}
                      </ul>
                    </section>
                  ) : null}

                  {noteItems.length > 0 ? (
                    <section className="panel" aria-labelledby="pending-note-proposals-title">
                      <div className="panel__head">
                        <span className="panel__icon" aria-hidden="true">
                          <CheckIcon />
                        </span>
                        <h2 id="pending-note-proposals-title">
                          Note proposals ({noteItems.length})
                        </h2>
                      </div>
                      <ul className="proposal-review-list">
                        {noteItems.map((item) => (
                          <NoteProposalRow
                            key={item.proposal.id}
                            item={item}
                            noteDrafts={noteDrafts}
                            setNoteDrafts={setNoteDrafts}
                            liveNotes={liveNotes}
                            rowErrors={rowErrors}
                            busy={busy}
                            confirmOnly={confirmOnly}
                          />
                        ))}
                      </ul>
                    </section>
                  ) : null}
                </>
              );
            })()}

            {nextCursor ? (
              <div className="memory-actions">
                <button
                  type="button"
                  className="button button--quiet button--compact"
                  onClick={() => void loadMore()}
                  disabled={loadingMore || busy !== null}
                >
                  <span>{loadingMore ? "Loading…" : "Load more"}</span>
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
      {confirmState ? (
        <InlineConfirm
          message={confirmMessage}
          confirmLabel={confirmLabel}
          busy={busy !== null}
          onConfirm={() => runBulkAction(confirmState.type)}
          onCancel={() => {
            if (busy === null) setConfirmState(null);
          }}
        />
      ) : null}
      {unsavedGuard.pendingNavigation ? (
        <InlineConfirm
          message="Leave this page? Your unsaved changes will be lost."
          confirmLabel="Leave page"
          onConfirm={unsavedGuard.confirmNavigation}
          onCancel={unsavedGuard.cancelNavigation}
        />
      ) : null}
    </div>
  );
}
