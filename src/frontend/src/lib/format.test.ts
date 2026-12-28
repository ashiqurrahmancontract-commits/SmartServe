import { describe, expect, it } from "vitest";

import {
  batchStatusClasses,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatPercent,
  formatQty,
  formatQtyWithUnit,
  formatRelativeDays,
  formatTime,
  initialsOf,
  poStatusClasses,
  roleMonogram,
  severityClasses,
  truncate,
} from "./format";

/**
 * Formatting helpers.
 *
 * These decide what the user actually reads on every screen, so the
 * edge cases (null, empty, malformed) are pinned rather than left to
 * whichever branch happens to run first.
 */
describe("date formatting", () => {
  it("renders a date-only value as a day-month-year", () => {
    expect(formatDate("2026-10-22")).toBe("22 Oct 2026");
  });

  it("renders a full timestamp as a day-month-year with a time", () => {
    expect(formatDate("2026-10-22T14:30:00Z")).toContain("22 Oct 2026");
  });

  it("renders an absent date as an em dash", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
    expect(formatDate("")).toBe("—");
  });

  it("renders a malformed date as an em dash rather than 'Invalid Date'", () => {
    expect(formatDate("not-a-date")).toBe("—");
    expect(formatDateTime("not-a-date")).toBe("—");
    expect(formatTime("not-a-date")).toBe("—");
  });

  it("renders the time as 24-hour HH:mm", () => {
    expect(formatTime("2026-10-22T14:30:00Z")).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe("relative day counts", () => {
  it("names today and tomorrow", () => {
    expect(formatRelativeDays(0)).toBe("Today");
    expect(formatRelativeDays(1)).toBe("Tomorrow");
    expect(formatRelativeDays(-1)).toBe("Yesterday");
  });

  it("counts forward and backward for other values", () => {
    expect(formatRelativeDays(5)).toBe("in 5 days");
    expect(formatRelativeDays(-3)).toBe("3 days ago");
  });

  it("renders an absent count as an em dash", () => {
    expect(formatRelativeDays(null)).toBe("—");
  });
});

describe("quantity formatting", () => {
  it("keeps up to three decimals for small quantities", () => {
    expect(formatQty(0.032)).toBe("0.032");
  });

  it("trims trailing zeros for larger quantities", () => {
    expect(formatQty(4.5)).toBe("4.5");
    expect(formatQty(90)).toBe("90");
  });

  it("renders zero plainly", () => {
    expect(formatQty(0)).toBe("0");
  });

  it("appends the unit", () => {
    expect(formatQtyWithUnit(4.8, "kg")).toBe("4.8 kg");
  });
});

describe("currency formatting", () => {
  it("formats a value as EUR", () => {
    expect(formatCurrency(1234.5)).toContain("1,234.50");
  });

  it("renders an absent cost as an em dash", () => {
    // Cost-blind views show an em dash rather than a misleading zero.
    expect(formatCurrency(null)).toBe("—");
    expect(formatCurrency(undefined)).toBe("—");
  });

  it("renders zero as a currency amount, not a dash", () => {
    expect(formatCurrency(0)).toContain("0.00");
  });
});

describe("percent formatting", () => {
  it("renders a ratio as a whole percentage", () => {
    expect(formatPercent(0.42)).toBe("42%");
    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(1)).toBe("100%");
  });

  it("falls back to 0% for a non-finite ratio", () => {
    expect(formatPercent(Number.NaN)).toBe("0%");
  });
});

describe("label helpers", () => {
  it("takes the first two initials of a name", () => {
    expect(initialsOf("Ada Lovelace")).toBe("AL");
    expect(initialsOf("Ada")).toBe("A");
    expect(initialsOf("  Ada   Byron  ")).toBe("AB");
  });

  it("truncates long text with an ellipsis", () => {
    expect(truncate("abcdefghij", 5)).toBe("abcd…");
  });

  it("leaves short text untouched", () => {
    expect(truncate("abc", 5)).toBe("abc");
  });
});

describe("status classes", () => {
  it("maps every PO status to a pill class", () => {
    for (const status of [
      "draft",
      "approved",
      "submitted",
      "partially_received",
      "received",
      "cancelled",
    ] as const) {
      expect(poStatusClasses(status)).toMatch(/^pill-/);
    }
  });

  it("maps every batch status to a pill class", () => {
    for (const status of ["open", "depleted", "expired"] as const) {
      expect(batchStatusClasses(status)).toMatch(/^pill-/);
    }
  });

  it("maps every severity to a pill class", () => {
    for (const severity of ["info", "warning", "critical"] as const) {
      expect(severityClasses(severity)).toMatch(/^pill-/);
    }
  });

  it("gives each role a distinct monogram", () => {
    const monograms = (["owner", "manager", "kitchen_staff", "storekeeper"] as const).map(
      roleMonogram,
    );

    expect(new Set(monograms).size).toBe(4);
  });
});
