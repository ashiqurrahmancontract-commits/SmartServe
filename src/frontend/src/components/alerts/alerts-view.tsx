"use client";

/**
 * Alerts screen — the full alert history (FR-ALERT-1..5) with acknowledgement.
 *
 * Alerts are severity-sorted (critical → warning → info) and, within a
 * severity, newest first. Acknowledgement calls `acknowledgeAlert(id)` from
 * the session store, which stamps `acknowledgedAt` and mutates in-memory
 * demo state only. The button is gated on can(role, "acknowledge_alert").
 *
 * FR-SMTP-1 note: in production the alert service also emails expiry
 * notices. No email is sent in this build — the notice below says so.
 *
 * THE READING ORDER
 * -----------------
 * The screen answers three questions in order:
 *
 *   1. Is anything on fire right now? — the triage strip. Three severity
 *      tiles carry the unacknowledged counts, and the critical tile is the
 *      loudest thing on the page because a critical alert means stock is
 *      unusable until someone looks at it.
 *   2. What am I looking at? — the filter toolbar. Type chips carry their
 *      own counts, so the user can see where the volume is before clicking.
 *   3. What exactly happened? — the list. Every row states its severity in
 *      words, not only in colour, so the list survives greyscale printing
 *      and screen readers.
 *
 * Acknowledged rows are dimmed and moved out of the way but never deleted:
 * the history is the audit trail.
 */

import { useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";

import { useSession } from "@/lib/session-provider";
import { ApiError, inventoryApi, isLiveMode } from "@/lib/api-client";
import { requestLiveRefresh } from "@/lib/use-live-hydration";
import { can } from "@/lib/permissions";
import {
  ALERT_TYPES,
  ALERT_TYPE_LABELS,
  type Alert,
  type AlertSeverity,
  type AlertType,
} from "@/lib/types";
import { formatDateTime, severityClasses } from "@/lib/format";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  ErrorBanner,
  FilterChipGroup,
  PageHeader,
  SearchInput,
  TableSkeleton,
  cx,
} from "@/components/ui/primitives";
import {
  IconBell,
  IconCheck,
  IconCheckCircle,
  IconInfo,
  IconWarning,
} from "@/components/ui/icons";

type AlertFilter = "all" | AlertType;

const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

const SEVERITY_LABELS: Record<AlertSeverity, string> = {
  critical: "Critical",
  warning: "Warning",
  info: "Info",
};

/**
 * Visual treatment per severity.
 *
 * `accent` is the leading-edge colour of the triage tile; `iconBg`/`iconFg`
 * tint the icon chip; `wash`/`washRing` colour the tile's own background.
 * These are the EXISTING semantic ramps (danger / warning / info) — the
 * redesign changes hierarchy, never the palette.
 */
const SEVERITY_STYLE: Record<
  AlertSeverity,
  { accent: string; wash: string; washRing: string; iconBg: string; iconFg: string }
> = {
  critical: {
    accent: "var(--color-danger-500)",
    wash: "bg-danger-50",
    washRing: "ring-danger-100",
    iconBg: "bg-danger-100",
    iconFg: "text-danger-700",
  },
  warning: {
    accent: "var(--color-warning-500)",
    wash: "bg-warning-50",
    washRing: "ring-warning-100",
    iconBg: "bg-warning-100",
    iconFg: "text-warning-700",
  },
  info: {
    accent: "var(--color-info-500)",
    wash: "bg-info-50",
    washRing: "ring-info-100",
    iconBg: "bg-info-100",
    iconFg: "text-info-700",
  },
};

export function AlertsView() {
  const { role, currentUser, alerts, acknowledgeAlert, ingredients, batches, purchaseOrders } =
    useSession();
  const { accessToken } = useSession();

  const mounted = useMounted();

  // Render gate: sorting/ack timestamps depend on "now", so defer until mount.

  const [filter, setFilter] = useState<AlertFilter>("all");
  const [onlyUnack, setOnlyUnack] = useState(false);
  const [query, setQuery] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  // Resolve the "related" entity name for each alert row.
  const resolved = useMemo(() => {
    const ingById = new Map(ingredients.map((i) => [i.id, i]));
    const batchById = new Map(batches.map((b) => [b.id, b]));
    const poById = new Map(purchaseOrders.map((p) => [p.id, p]));
    return alerts.map((alert) => {
      const ingredient = alert.ingredientId ? ingById.get(alert.ingredientId) : undefined;
      const batch = alert.batchId ? batchById.get(alert.batchId) : undefined;
      const po = alert.purchaseOrderId ? poById.get(alert.purchaseOrderId) : undefined;
      return {
        ...alert,
        related: ingredient?.name ?? batch?.reference ?? po?.poNumber ?? null,
      };
    });
  }, [alerts, ingredients, batches, purchaseOrders]);

  if (!mounted || !role || !currentUser) {
    return (
      <Card>
        <TableSkeleton rows={8} cols={5} />
      </Card>
    );
  }

  const canAck = can(role, "acknowledge_alert");

  const counts = {
    total: alerts.length,
    unackCritical: resolved.filter((a) => a.severity === "critical" && a.acknowledgedAt === null).length,
    unackWarning: resolved.filter((a) => a.severity === "warning" && a.acknowledgedAt === null).length,
    unackInfo: resolved.filter((a) => a.severity === "info" && a.acknowledgedAt === null).length,
  };
  const unackTotal = counts.unackCritical + counts.unackWarning + counts.unackInfo;

  // Apply search + type filter + unacknowledged toggle.
  const filtered = resolved
    .filter((a) => (filter === "all" ? true : a.alertType === filter))
    .filter((a) => (onlyUnack ? a.acknowledgedAt === null : true))
    .filter((a) =>
      query.trim() === "" ? true : a.message.toLowerCase().includes(query.trim().toLowerCase()),
    )
    // Severity, then newest first.
    .sort((a, b) => {
      const s = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (s !== 0) return s;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  const chipOptions: Array<{ value: AlertFilter; label: string; count: number }> = [
    { value: "all", label: "All", count: alerts.length },
    ...ALERT_TYPES.map((type) => ({
      value: type as AlertFilter,
      label: ALERT_TYPE_LABELS[type],
      count: resolved.filter((a) => a.alertType === type).length,
    })),
  ];

  const filtersActive = filter !== "all" || onlyUnack || query.trim() !== "";

  /**
   * Acknowledgement (FR-ALERT-4).
   *
   * In live mode the server owns the acknowledgement: it stamps
   * `acknowledged_at` and `acknowledged_by_user_id` on the row, so the
   * change must go through the API rather than the local store. Demo mode
   * keeps using the in-memory mutation.
   */
  async function handleAcknowledge(alert: Alert): Promise<void> {
    if (!currentUser) return;

    if (isLiveMode && accessToken) {
      setPendingId(alert.id);
      setActionError(null);
      try {
        await inventoryApi.acknowledgeAlert(accessToken, alert.id);
        // Re-read the alerts so the badge and the list agree with the server.
        requestLiveRefresh();
      } catch (caught) {
        if (caught instanceof ApiError) {
          setActionError(
            caught.isForbidden
              ? "Your role is not permitted to acknowledge alerts."
              : caught.isUnauthorized
                ? "Your session has expired. Sign in again."
                : caught.message,
          );
        } else {
          setActionError("The alert could not be acknowledged. Please try again.");
        }
      } finally {
        setPendingId(null);
      }
      return;
    }

    acknowledgeAlert(alert.id, currentUser.id);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alerts"
        description="Every stock, expiry, purchase-order, and waste alert raised for this restaurant."
        meta={
          <p className="text-[13px] text-ink-muted">
            {unackTotal === 0 ? (
              <>
                <span className="font-medium text-success-700">Nothing open.</span> Every alert has
                been acknowledged.
              </>
            ) : (
              <>
                <span className="font-medium text-ink-soft">{unackTotal} unacknowledged</span> of{" "}
                {counts.total} alert{counts.total === 1 ? "" : "s"} raised.
              </>
            )}
          </p>
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {actionError ? <ErrorBanner>{actionError}</ErrorBanner> : null}

      {/* ------------------------------------- Unacknowledged severity summary */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryTile
          label="Critical"
          count={counts.unackCritical}
          severity="critical"
          icon={<IconWarning className="h-4.5 w-4.5" />}
        />
        <SummaryTile
          label="Warning"
          count={counts.unackWarning}
          severity="warning"
          icon={<IconWarning className="h-4.5 w-4.5" />}
        />
        <SummaryTile
          label="Info"
          count={counts.unackInfo}
          severity="info"
          icon={<IconInfo className="h-4.5 w-4.5" />}
        />
      </div>

      {/* ------------------------------------------------- Filter toolbar */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <FilterChipGroup
            label="Filter by alert type"
            options={chipOptions}
            value={filter}
            onChange={(v) => setFilter(v as AlertFilter)}
          />
          <button
            type="button"
            onClick={() => setOnlyUnack((v) => !v)}
            aria-pressed={onlyUnack}
            className={cx(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors",
              onlyUnack
                ? "bg-brand-700 text-white shadow-raised"
                : "bg-surface text-ink-soft ring-1 ring-inset ring-line-strong hover:bg-surface-muted hover:text-ink",
            )}
          >
            {onlyUnack ? <IconCheck className="h-3.5 w-3.5" aria-hidden="true" /> : null}
            Unacknowledged only
          </button>
          <div className="min-w-[14rem] flex-1">
            <SearchInput
              value={query}
              onValueChange={setQuery}
              placeholder="Search alert messages…"
              label="Search alert messages"
            />
          </div>
        </div>
        {filtersActive ? (
          <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">
            <p className="text-xs text-ink-muted">
              Showing {filtered.length} of {counts.total} alert
              {counts.total === 1 ? "" : "s"}.
            </p>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setFilter("all");
                setOnlyUnack(false);
                setQuery("");
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : null}
      </Card>

      {/* ------------------------------------------------------- Alert list */}
      {counts.total === 0 ? (
        <Card>
          <EmptyState
            title="No alerts"
            description="Nothing has triggered an alert. Stock levels and expiry windows are all within their thresholds."
            icon={<IconCheckCircle className="h-6 w-6" />}
          />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            title="No alerts match these filters"
            description="Try widening your search or selecting a different alert type."
            icon={<IconBell className="h-6 w-6" />}
            action={
              filtersActive ? (
                <Button
                  onClick={() => {
                    setFilter("all");
                    setOnlyUnack(false);
                    setQuery("");
                  }}
                >
                  Clear filters
                </Button>
              ) : null
            }
          />
        </Card>
      ) : (
        <Card>
          <CardHeader
            title="Alert history"
            description="Sorted by severity, then most recent first. Acknowledging hides an alert from the dashboard counter."
            icon={<IconBell className="h-5 w-5" />}
          />
          <div className="overflow-x-auto">
            <table className="data-table min-w-[52rem]">
              <caption className="sr-only">Alert history with acknowledgement status</caption>
              <thead>
                <tr>
                  <th scope="col" className="sm:px-5">Severity</th>
                  <th scope="col">Type</th>
                  <th scope="col">Message</th>
                  <th scope="col">Related</th>
                  <th scope="col">Created</th>
                  <th scope="col" className="text-right sm:px-5">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((alert) => (
                  <AlertRow
                    key={alert.id}
                    alert={alert}
                    canAcknowledge={canAck}
                    pending={pendingId === alert.id}
                    onAcknowledge={() => void handleAcknowledge(alert)}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <div className="table-foot">
            <span>
              Showing {filtered.length} of {counts.total} alert{counts.total === 1 ? "" : "s"}
            </span>
            <span>
              {unackTotal === 0
                ? "All acknowledged"
                : `${unackTotal} still unacknowledged`}
            </span>
          </div>
        </Card>
      )}

      {/* FR-SMTP-1 note */}
      <p className="flex items-start gap-2 rounded-lg bg-surface-muted px-3.5 py-3 text-xs leading-relaxed text-ink-muted ring-1 ring-inset ring-line">
        <IconInfo className="mt-px h-4 w-4 shrink-0" />
        <span>
          In production, expiry and waste-trend alerts are also emailed to the restaurant owner
          (FR-SMTP-1). No email is sent in this build — notifications are in-app only.
        </span>
      </p>
    </div>
  );
}

/* ------------------------------------------------------------ sub-parts */

/**
 * One triage tile.
 *
 * The count is the number that matters, so it is the largest element; the
 * severity is carried by a coloured leading edge AND by the label text, so
 * the meaning never depends on colour alone.
 */
function SummaryTile({
  label,
  count,
  severity,
  icon,
}: {
  label: string;
  count: number;
  severity: AlertSeverity;
  icon: React.ReactNode;
}) {
  const style = SEVERITY_STYLE[severity];

  return (
    <div
      style={{ ["--kpi-accent" as string]: style.accent }}
      className={cx(
        "kpi-tile flex items-center gap-3.5 ring-1 ring-inset",
        style.wash,
        style.washRing,
      )}
    >
      <span
        className={cx(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
          style.iconBg,
          style.iconFg,
        )}
        aria-hidden="true"
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-label">{label}</p>
        <p className="tabular text-2xl leading-tight font-semibold text-ink">{count}</p>
        <p className="text-xs text-ink-muted">
          {count === 1 ? "alert unacknowledged" : "alerts unacknowledged"}
        </p>
      </div>
    </div>
  );
}

function AlertRow({
  alert,
  canAcknowledge,
  pending,
  onAcknowledge,
}: {
  alert: Alert & { related: string | null };
  canAcknowledge: boolean;
  pending: boolean;
  onAcknowledge: () => void;
}) {
  const acked = alert.acknowledgedAt !== null;

  return (
    <tr className={cx("row-interactive align-middle", acked && "opacity-60")}>
      <td className="!pl-4 sm:!pl-5">
        <span className={cx("pill", severityClasses(alert.severity))}>
          {SEVERITY_LABELS[alert.severity]}
        </span>
      </td>
      <td>
        <Badge tone={alert.severity === "critical" ? "danger" : alert.severity === "warning" ? "warning" : "info"}>
          {ALERT_TYPE_LABELS[alert.alertType]}
        </Badge>
      </td>
      <td className="max-w-md text-ink">{alert.message}</td>
      <td className="text-ink-soft">
        {alert.related ?? <span className="text-ink-muted">—</span>}
      </td>
      <td className="tabular text-ink-soft">{formatDateTime(alert.createdAt)}</td>
      <td className="!pl-4 text-right sm:!pl-5">
        {acked ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
            <IconCheckCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Acknowledged {formatDateTime(alert.acknowledgedAt)}
          </span>
        ) : canAcknowledge ? (
          <Button
            size="sm"
            variant="secondary"
            loading={pending}
            icon={<IconCheck className="h-4 w-4" />}
            onClick={onAcknowledge}
          >
            Acknowledge
          </Button>
        ) : (
          <span className="text-xs text-ink-muted">Open</span>
        )}
      </td>
    </tr>
  );
}
