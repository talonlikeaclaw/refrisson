const DATE_PREFIX_PATTERN = /^(\d{4})-(\d{2})-(\d{2})/;
const DATE_INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidDateParts(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Returns the YYYY-MM-DD part of a review date value, or empty text when it is not a date. */
export function reviewDateInputValue(reviewBy: string | null | undefined): string {
  if (!reviewBy) return "";
  const match = DATE_PREFIX_PATTERN.exec(reviewBy.trim());
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidDateParts(year, month, day)) return "";
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/** Converts a YYYY-MM-DD date input value into the stored UTC date value. */
export function reviewByFromDateInput(value: string): string | null {
  const trimmed = value.trim();
  const match = DATE_INPUT_PATTERN.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidDateParts(year, month, day)) return null;
  return `${trimmed}T00:00:00.000Z`;
}

/** Compares two review dates by calendar day only, ignoring stored time of day. */
export function sameReviewDate(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const leftValue = reviewDateInputValue(left);
  const rightValue = reviewDateInputValue(right);
  if (!leftValue || !rightValue) return leftValue === rightValue;
  return leftValue === rightValue;
}

/** Formats a review date in UTC so a stored UTC midnight never shows the previous day. */
export function formatReviewDate(value: string | null | undefined): string {
  if (!value) return "";
  const key = reviewDateInputValue(value);
  if (!key) return value;
  const [year, month, day] = key.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

/** Default review date offered when the user sets one: 30 UTC days from `now`. */
export function defaultReviewDateInputValue(now: Date = new Date()): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 30));
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
