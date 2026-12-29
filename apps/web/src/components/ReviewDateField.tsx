import { defaultReviewDateInputValue } from "../lib/reviewDates";
import { GlassDateReel } from "./liquid-glass/glass-date-reel";

/**
 * Review-by date control. An empty value renders a "Set review date" button
 * instead of the reel: the vendored reel rests its year wheel at its minimum
 * (Jan 1, current year − 100) for a null value, which reads as a real date.
 */
export function ReviewDateField({
  labelledBy,
  disabled,
  value,
  onChange,
}: {
  labelledBy: string;
  disabled?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  if (!value) {
    return (
      <button
        type="button"
        className="button button--quiet button--compact"
        disabled={disabled}
        onClick={() => onChange(defaultReviewDateInputValue())}
      >
        <span>Set review date</span>
      </button>
    );
  }
  return (
    <div className="note-review-date-row">
      <GlassDateReel
        aria-labelledby={labelledBy}
        className="note-review-reel"
        disabled={disabled}
        intro={false}
        mode="date"
        onValueChange={(next) => onChange(typeof next === "string" ? next : "")}
        value={value}
      />
      <button
        type="button"
        className="button button--quiet button--compact"
        disabled={disabled}
        onClick={() => onChange("")}
      >
        <span>Clear</span>
      </button>
    </div>
  );
}
