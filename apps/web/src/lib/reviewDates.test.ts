import { afterEach, describe, expect, it } from "vitest";
import {
  defaultReviewDateInputValue,
  formatReviewDate,
  reviewByFromDateInput,
  reviewDateInputValue,
  sameReviewDate,
} from "./reviewDates";

const originalTimeZone = process.env.TZ;

afterEach(() => {
  process.env.TZ = originalTimeZone;
});

describe("review date helpers", () => {
  it("extracts the calendar date from date-only and full timestamp values", () => {
    expect(reviewDateInputValue("2026-12-18")).toBe("2026-12-18");
    expect(reviewDateInputValue("2026-12-18T15:42:10.000Z")).toBe("2026-12-18");
    expect(reviewDateInputValue("not-a-date")).toBe("");
    expect(reviewDateInputValue(null)).toBe("");
  });

  it("compares review dates by calendar day so stored times do not mark notes dirty", () => {
    expect(sameReviewDate("2026-12-18", "2026-12-18T00:00:00.000Z")).toBe(true);
    expect(sameReviewDate("2026-12-18", "2026-12-18T14:30:00.000Z")).toBe(true);
    expect(sameReviewDate("2026-12-18", "2026-12-19T00:00:00.000Z")).toBe(false);
    expect(sameReviewDate("", null)).toBe(true);
    expect(sameReviewDate("2026-12-18", null)).toBe(false);
  });

  it("builds stored UTC date values and rejects invalid dates", () => {
    expect(reviewByFromDateInput("2026-12-18")).toBe("2026-12-18T00:00:00.000Z");
    expect(reviewByFromDateInput("")).toBeNull();
    expect(reviewByFromDateInput("2026-02-30")).toBeNull();
    expect(reviewByFromDateInput("18/12/2026")).toBeNull();
  });

  it("shows the intended day in negative time zones", () => {
    process.env.TZ = "America/Los_Angeles";
    const formatted = formatReviewDate("2026-12-18T00:00:00.000Z");
    expect(formatted).toContain("18");
    expect(formatted).toContain("2026");
    expect(formatted).toBe(
      new Intl.DateTimeFormat(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(Date.UTC(2026, 11, 18))),
    );
  });

  it("returns an empty string for missing review dates", () => {
    expect(formatReviewDate(null)).toBe("");
    expect(formatReviewDate("")).toBe("");
  });

  it("defaults a newly set review date to 30 UTC days out", () => {
    expect(defaultReviewDateInputValue(new Date(Date.UTC(2026, 11, 29)))).toBe("2027-01-28");
    expect(defaultReviewDateInputValue(new Date(Date.UTC(2026, 0, 31)))).toBe("2026-03-02");
  });
});
