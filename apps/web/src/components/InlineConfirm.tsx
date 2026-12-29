import { useState } from "react";
import { userErrorMessage } from "../lib/userError";
import { AlertIcon } from "./Icons";
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from "./liquid-glass/glass-dialog";
import { GlassSlideToConfirm } from "./liquid-glass/glass-slide-to-confirm";

interface InlineConfirmProps {
  message: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  /** When set, confirm with a slide gesture instead of a button. Use for irreversible actions. */
  slideInstruction?: string;
}

function splitMessage(message: string): { title: string; description?: string } {
  const separator = message.indexOf("? ");
  if (separator === -1) return { title: message };
  return {
    title: message.slice(0, separator + 1),
    description: message.slice(separator + 2),
  };
}

export function InlineConfirm({
  message,
  confirmLabel,
  busy = false,
  onConfirm,
  onCancel,
  slideInstruction,
}: InlineConfirmProps) {
  const { title, description } = splitMessage(message);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = busy || working;

  async function handleConfirm() {
    if (pending) return;
    setWorking(true);
    setError(null);
    try {
      await onConfirm();
      onCancel();
    } catch (cause) {
      setError(userErrorMessage(cause, "That action failed. Try again."));
      throw cause;
    } finally {
      setWorking(false);
    }
  }

  function confirmFromButton() {
    void handleConfirm().catch(() => undefined);
  }

  return (
    <GlassDialog
      alert
      open
      onOpenChange={(open) => {
        if (!open && !pending) onCancel();
      }}
    >
      <GlassDialogContent className="inline-confirm-dialog">
        <GlassDialogTitle>{title}</GlassDialogTitle>
        {description ? <GlassDialogDescription>{description}</GlassDialogDescription> : null}
        {slideInstruction ? (
          <GlassSlideToConfirm
            className="w-full"
            disabled={pending}
            errorLabel="Try again"
            onConfirm={handleConfirm}
            pendingLabel="Working…"
            size="sm"
          >
            {slideInstruction}
          </GlassSlideToConfirm>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            <AlertIcon />
            <span>{error}</span>
          </p>
        ) : null}
        <GlassDialogFooter stack={Boolean(slideInstruction)}>
          <GlassDialogClose disabled={pending}>Cancel</GlassDialogClose>
          {slideInstruction ? null : (
            <button
              type="button"
              className="button button--primary button--compact"
              disabled={pending}
              onClick={confirmFromButton}
            >
              {pending ? "Working…" : confirmLabel}
            </button>
          )}
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
