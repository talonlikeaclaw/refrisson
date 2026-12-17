interface InlineConfirmProps {
  message: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function InlineConfirm({
  message,
  confirmLabel,
  busy = false,
  onConfirm,
  onCancel,
}: InlineConfirmProps) {
  return (
    <div className="settings-confirm">
      <span className="settings-confirm__message">{message}</span>
      <button
        type="button"
        className="button button--danger button--compact"
        onClick={onConfirm}
        disabled={busy}
      >
        {busy ? "Working…" : confirmLabel}
      </button>
      <button
        type="button"
        className="button button--quiet button--compact"
        onClick={onCancel}
        disabled={busy}
      >
        Cancel
      </button>
    </div>
  );
}
