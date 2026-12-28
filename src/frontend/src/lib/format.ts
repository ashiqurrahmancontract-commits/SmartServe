import type { AlertSeverity, BatchStatus, PoStatus, Role } from "./types";

/* ------------------------------------------------------------- dates */

const DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const DATE_TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** "22 Oct 2026" */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? "—" : DATE_FMT.format(d);
}

/** "22 Oct 14:30" */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : DATE_TIME_FMT.format(d);
}

/** "14:30" — used for the dashboard "Last refreshed" stamp (FR-RPT-6). */
export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : TIME_FMT.format(d);
}

/**
 * Human relative day count used for expiry badges.
 * `null` expiry renders as "No expiry" upstream, never reaches here.
 */
export function formatRelativeDays(days: number | null): string {
  if (days === null) return "—";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days > 0) return `in ${days} days`;
  return `${Math.abs(days)} days ago`;
}

/* ----------------------------------------------------------- numbers */

const NUM_FMT = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const NUM_FMT_3 = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 });

/** Trims trailing zeros: 4.50 → "4.5", 90 → "90", 0.032 → "0.032" */
export function formatQty(value: number): string {
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs < 1) return NUM_FMT_3.format(value);
  return NUM_FMT.format(value);
}

/** Quantity with its unit, e.g. "4.8 kg". */
export function formatQtyWithUnit(value: number, unit: string): string {
  return `${formatQty(value)} ${unit}`;
}

/**
 * EUR currency (single currency in v1 — PRD §1.5).
 * `value == null` renders an em dash so cost-blind views stay visually aligned.
 */
export function formatCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return "0%";
  return `${Math.round(ratio * 100)}%`;
}

/* ------------------------------------------------------------ labels */

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/* --------------------------------------------------- status semantics */

/**
 * Tailwind class set for a PO status pill.
 *
 * These return the shared `.pill-*` component classes from globals.css
 * rather than raw colours, so a status pill looks identical everywhere it
 * appears — in tables, on the dashboard, and on the PO detail screen — and
 * follows the active theme automatically.
 */
export function poStatusClasses(status: PoStatus): string {
  switch (status) {
    case "draft":
      return "pill-neutral";
    case "approved":
      return "pill-info";
    case "submitted":
      return "pill-brand";
    case "partially_received":
      return "pill-warning";
    case "received":
      return "pill-success";
    case "cancelled":
      return "pill-danger";
  }
}

export function batchStatusClasses(status: BatchStatus): string {
  switch (status) {
    case "open":
      return "pill-success";
    case "depleted":
      return "pill-neutral";
    case "expired":
      return "pill-danger";
  }
}

export function severityClasses(severity: AlertSeverity): string {
  switch (severity) {
    case "critical":
      return "pill-danger";
    case "warning":
      return "pill-warning";
    case "info":
      return "pill-info";
  }
}

/** Two-letter monogram used as the nav/avatar badge, e.g. "OW", "KS". */
export function roleMonogram(role: Role): string {
  switch (role) {
    case "owner":
      return "OW";
    case "manager":
      return "MG";
    case "kitchen_staff":
      return "KS";
    case "storekeeper":
      return "SK";
  }
}