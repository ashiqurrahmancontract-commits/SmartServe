"use client";

/**
 * Expiry status badge.
 *
 * Renders a batch's remaining shelf life relative to today, with a severity
 * that matches how the alert engine treats it (FR-ALERT-2 / FR-ALERT-3):
 *   expired → danger, within lead time → warning, otherwise neutral.
 */

import { formatDate } from "@/lib/format";
import { Badge, cx } from "@/components/ui/primitives";
import { IconClock, IconWarning } from "@/components/ui/icons";

export interface ExpiryBadgeProps {
  expiryDate: string | null;
  receivedDate?: string;
  /** Overrides the automatic severity when the caller already computed it. */
  leadDays?: number;
  className?: string;
  showDate?: boolean;
}

export function daysUntilDate(isoDate: string | null): number | null {
  if (!isoDate) return null;
  const target = new Date(`${isoDate}T00:00:00`).getTime();
  if (Number.isNaN(target)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target - today.getTime()) / 86_400_000);
}

export function relativeDays(days: number | null): string {
  if (days === null) return "—";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "1 day ago";
  if (days > 1) return `${days} days`;
  return `${Math.abs(days)} days ago`;
}

export function ExpiryBadge({
  expiryDate,
  leadDays = 0,
  className,
  showDate = true,
}: ExpiryBadgeProps) {
  if (!expiryDate) {
    return (
      <Badge tone="neutral" className={className}>
        No expiry
      </Badge>
    );
  }

  const days = daysUntilDate(expiryDate);

  if (days === null) {
    return (
      <Badge tone="neutral" className={className}>
        {formatDate(expiryDate)}
      </Badge>
    );
  }

  if (days < 0) {
    return (
      <Badge
        tone="danger"
        icon={<IconWarning className="h-3 w-3" />}
        className={className}
      >
        Expired {relativeDays(days)}
        {showDate ? ` · ${formatDate(expiryDate)}` : ""}
      </Badge>
    );
  }

  if (days <= leadDays) {
    return (
      <Badge
        tone={days === 0 ? "danger" : "warning"}
        icon={<IconWarning className="h-3 w-3" />}
        className={className}
      >
        {relativeDays(days)}
        {showDate ? ` · ${formatDate(expiryDate)}` : ""}
      </Badge>
    );
  }

  return (
    <Badge
      tone={days <= leadDays + 3 ? "neutral" : "neutral"}
      icon={<IconClock className="h-3 w-3" />}
      className={cx(className)}
    >
      {formatDate(expiryDate)}
    </Badge>
  );
}