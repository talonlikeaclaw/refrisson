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
  onConfirm: () => unknown;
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
  const handleConfirm = async () => {
    await onConfirm();
    onCancel();
  };

  return (
    <GlassDialog
      alert
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <GlassDialogContent>
        <GlassDialogTitle>{title}</GlassDialogTitle>
        {description ? <GlassDialogDescription>{description}</GlassDialogDescription> : null}
        {slideInstruction ? (
          <GlassSlideToConfirm
            className="w-full"
            disabled={busy}
            errorLabel="Try again"
            onConfirm={handleConfirm}
            pendingLabel="Working…"
            size="sm"
          >
            {slideInstruction}
          </GlassSlideToConfirm>
        ) : null}
        <GlassDialogFooter stack={Boolean(slideInstruction)}>
          <GlassDialogClose disabled={busy}>Cancel</GlassDialogClose>
          {slideInstruction ? null : (
            <GlassDialogClose disabled={busy} onClick={() => void handleConfirm()} variant="solid">
              {busy ? "Working…" : confirmLabel}
            </GlassDialogClose>
          )}
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
