import type { ReactNode } from "react";
import { AlertIcon, ChevronIcon } from "./Icons";

interface ReviewDisclosureProps {
  bodyId: string;
  titleId: string;
  title: ReactNode;
  /** Lowercase noun phrase used for the toggle's Expand/Collapse label. */
  toggleLabel: string;
  icon?: ReactNode;
  digest?: ReactNode;
  open: boolean;
  onToggle: () => void;
  error?: string | null;
  onRetry?: () => void;
  className?: string;
  children?: ReactNode;
}

export function ReviewDisclosure({
  bodyId,
  titleId,
  title,
  toggleLabel,
  icon,
  digest,
  open,
  onToggle,
  error,
  onRetry,
  className,
  children,
}: ReviewDisclosureProps) {
  const effectiveOpen = open || Boolean(error);
  return (
    <section
      className={`panel memory-review${className ? ` ${className}` : ""}`}
      aria-labelledby={titleId}
    >
      <div className="panel__head memory-review__head">
        {icon ? (
          <span className="panel__icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <div className="memory-review__heading">
          <h2 id={titleId} tabIndex={-1}>
            {title}
          </h2>
          {digest}
        </div>
        <button
          type="button"
          className="memory-review__toggle"
          aria-expanded={effectiveOpen}
          aria-controls={bodyId}
          aria-label={`${effectiveOpen ? "Collapse" : "Expand"} ${toggleLabel}`}
          onClick={onToggle}
        >
          <ChevronIcon className={`memory-review__chevron${effectiveOpen ? " is-open" : ""}`} />
        </button>
      </div>
      <div id={bodyId} className="memory-review__body" hidden={!effectiveOpen}>
        {error ? (
          <div className="memory-review__error" role="alert">
            <p>
              <AlertIcon />
              <span>{error}</span>
            </p>
            {onRetry ? (
              <button
                type="button"
                className="button button--quiet button--compact"
                onClick={onRetry}
              >
                Try again
              </button>
            ) : null}
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}
