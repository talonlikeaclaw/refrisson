import { useEffect, useRef } from "react";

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
  const cancelRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const previous = document.activeElement;
    previousFocusRef.current = previous instanceof HTMLElement ? previous : null;
    cancelRef.current?.focus();
    return () => {
      const target = previousFocusRef.current;
      if (target?.isConnected) target.focus();
    };
  }, []);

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
        ref={cancelRef}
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
