import { CheckIcon } from "./Icons";

interface ProposalBulkBarProps {
  selectedCount: number;
  count: number;
  busy: "accept" | "dismiss" | null;
  onConfirmSelected: () => void;
  onDismissSelected: () => void;
}

export function ProposalBulkBar({
  busy,
  count,
  onConfirmSelected,
  onDismissSelected,
  selectedCount,
}: ProposalBulkBarProps) {
  return (
    <section className="panel proposals-bulk-bar" aria-label="Bulk proposal actions">
      <p>
        {selectedCount} of {count} selected
      </p>
      <div className="memory-actions">
        <button
          type="button"
          className="button button--primary button--compact"
          onClick={onConfirmSelected}
          disabled={busy !== null || selectedCount === 0}
        >
          <CheckIcon />
          <span>{busy === "accept" ? "Confirming…" : "Confirm selected"}</span>
        </button>
        <button
          type="button"
          className="button button--danger button--compact"
          onClick={onDismissSelected}
          disabled={busy !== null || selectedCount === 0}
        >
          <span>{busy === "dismiss" ? "Dismissing…" : "Dismiss selected"}</span>
        </button>
      </div>
    </section>
  );
}
