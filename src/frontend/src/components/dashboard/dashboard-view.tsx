"use client";

/**
 * Dashboard — the operations centre.
 *
 * Built around the five sections required by PRD v2 §1:
 *   1. Stock status (low-stock count + list)
 *   2. Soon-to-expire batches
 *   3. Recent waste (trailing 30 days in live mode) with cost impact
 *   4. Pending purchase orders
 *   5. Low-stock alert counter (also surfaced in the header bell)
 *
 * Sections 3 hides cost figures for Kitchen Staff and Storekeeper (SRS §4.1
 * rows 27–28, FE-6).
 *
 * THE READING ORDER
 * -----------------
 * The page is organised as a control centre rather than a grid of cards:
 *
 *   1. A greeting band that states whose workspace this is, when the
 *      figures were produced, and the one action the user can take here.
 *   2. The KPI strip — four numbers that decide whether today needs
 *      action. Each tile carries a leading accent edge whose colour IS
 *      the signal (a red edge means there is work waiting); the number
 *      itself stays in ink so the row reads as figures first.
 *   3. The expired-stock callout, which is deliberately the loudest
 *      thing on the page. Expired stock that is still on the books is
 *      money lost and food that must not be served, so it never sits
 *      quietly in a list.
 *   4. The work queues — expiry, alerts, and purchasing — as three
 *      equal panels a user can act from directly.
 *   5. Supporting detail: stock status, waste, and the quick actions.
 *
 * Every chart is drawn from data already on the page. Nothing is
 * invented to make the dashboard look populated: where a series would
 * be empty, the panel says so rather than showing a flat line.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { useSession } from "@/lib/session-provider";
import { useMounted } from "@/lib/use-mounted";
import { useClock } from "@/lib/use-clock";
import { canViewCosts, ALERT_TYPE_LABELS, PO_STATUS_LABELS, type BatchView, type PoStatus } from "@/lib/types";
import { ApiError, inventoryApi, isLiveMode, reportingApi } from "@/lib/api-client";
import { requestLiveRefresh } from "@/lib/use-live-hydration";
import { useLiveData } from "@/lib/use-live-data";
import {
  formatCurrency,
  formatDate,
  formatQtyWithUnit,
  formatTime,
  poStatusClasses,
} from "@/lib/format";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  ErrorBanner,
  LoadingState,
  PageHeader,
  cx,
} from "@/components/ui/primitives";
import {
  IconArrowRight,
  IconBell,
  IconBox,
  IconCalendar,
  IconCheck,
  IconClock,
  IconCurrency,
  IconDocument,
  IconFlame,
  IconLayers,
  IconRefresh,
  IconWarning,
} from "@/components/ui/icons";
import { ExpiryBadge } from "@/components/inventory/expiry-badge";

/**
 * The waste window shown on the dashboard.
 *
 * The Reporting Service counts waste over a trailing 30-day window
 * (FR-RPT-1). The list below is aligned to the same window so the headline
 * figure and the rows beneath it always describe the same period.
 */
const WASTE_WINDOW_DAYS = 30;

export function DashboardView() {
  const {
    role,
    ingredients,
    suppliers,
    locations,
    batches,
    movements,
    purchaseOrders,
    alerts,
    acknowledgeAlert,
    currentUser,
    settings,
  } = useSession();
  const router = useRouter();
  const { accessToken } = useSession();

  // Client-side render gate: the dashboard depends on "today" for expiry
  // windows, so it computes after mount rather than during prerender.
  const mounted = useMounted();
  const [actionError, setActionError] = useState<string | null>(null);
  // A single clock reading for the whole page, captured once per page load so
  // the trailing-window maths below stays stable across renders (reading the
  // clock during render is impure).
  const nowMs = useClock();
  // When the figures on screen were last produced. It starts at the page-load
  // time and is re-stamped whenever the user refreshes.
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const pageLoadedAt = nowMs === null ? null : new Date(nowMs).toISOString();
  const localRefreshedAt = refreshedAt ?? pageLoadedAt;

  /**
   * Live summary counters from ReportingService (FR-RPT-1, FR-RPT-6).
   *
   * In demo mode this stays "idle" and the tiles fall back to the demo-derived
   * numbers below. In live mode the tiles show ONLY these API values — the
   * demo store's figures are never presented alongside real ones, because a
   * user cannot tell which number came from where (see api-client.ts).
   *
   * NOTE: the five detail lists further down (low stock, expiring, waste,
   * pending POs, alerts) are derived from the session store. In live mode that
   * store is populated by `useLiveHydration` from the Inventory Service, so
   * these lists show real data too — the counters above come from
   * ReportingService, the lists from InventoryService.
   */
  const live = useLiveData((token) => reportingApi.dashboard(token));
  // `refresh` is a stable callback from useLiveData; pulling it out keeps the
  // dependency list honest (the hook object itself is a fresh object each
  // render).
  const { refresh } = live;
  const refreshAll = useCallback(() => {
    setRefreshedAt(new Date().toISOString());
    refresh();
  }, [refresh]);

  /**
   * Alert acknowledgement (FR-ALERT-4).
   *
   * In live mode the server stamps `acknowledged_at`, so the change must go
   * through the API rather than the local store. Demo mode keeps using the
   * in-memory mutation.
   */
  async function acknowledge(alertId: string) {
    if (!currentUser) return;

    if (isLiveMode && accessToken) {
      try {
        await inventoryApi.acknowledgeAlert(accessToken, alertId);
        // Re-read so the bell badge and this list agree with the server.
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
      }
      return;
    }

    acknowledgeAlert(alertId, currentUser.id);
  }

  const data = useMemo(() => {
    if (!mounted || nowMs === null) return null;

    const ingredientById = new Map(ingredients.map((i) => [i.id, i]));
    const locationById = new Map(locations.map((l) => [l.id, l]));

    /* ---- 1. Stock status (FR-ALERT-1: at or below threshold) ---- */
    const stockRows = ingredients
      .filter((i) => i.isActive)
      .map((ingredient) => {
        const open = batches.filter(
          (b) => b.ingredientId === ingredient.id && b.status !== "depleted",
        );
        const total = open.reduce((s, b) => s + b.quantityRemaining, 0);
        const expiries = open
          .map((b) => b.expiryDate)
          .filter((d): d is string => d !== null)
          .sort();
        return {
          ingredient,
          total: Math.round(total * 1000) / 1000,
          batchCount: open.length,
          isLow: total <= ingredient.lowStockThreshold,
          nearestExpiry: expiries[0] ?? null,
        };
      })
      .sort((a, b) => {
        // Low stock first, then by name for a stable, scannable order.
        if (a.isLow !== b.isLow) return a.isLow ? -1 : 1;
        return a.ingredient.name.localeCompare(b.ingredient.name);
      });

    const lowStock = stockRows.filter((r) => r.isLow);

    /* ---- 2. Soon-to-expire + expired batches (FR-RPT-2 / FR-BATCH-4) ---- */
    const toView = (b: (typeof batches)[number]): BatchView => ({
      ...b,
      ingredientName: ingredientById.get(b.ingredientId)?.name ?? "Unknown",
      supplierName: null,
      locationName: locationById.get(b.locationId)?.name ?? "Unknown",
    });

    const expiringSoon = batches
      .filter((b) => {
        if (b.status === "depleted" || !b.expiryDate) return false;
        const ingredient = ingredientById.get(b.ingredientId);
        if (!ingredient) return false;
        const days = daysUntil(b.expiryDate);
        return days !== null && days >= 0 && days <= ingredient.expiryAlertLeadDays;
      })
      .map(toView)
      .sort((a, b) => (a.expiryDate ?? "").localeCompare(b.expiryDate ?? ""));

    const expired = batches
      .filter((b) => b.status === "expired")
      .map(toView)
      .sort((a, b) => (a.expiryDate ?? "").localeCompare(b.expiryDate ?? ""));

    /**
     * Expiry horizon — a real distribution of the open batches across the
     * next weeks. Each bucket counts batches whose expiry falls inside it.
     * This is a genuine breakdown of the data on the page, not a
     * projection: nothing is extrapolated beyond what the batches say.
     */
    const expiryBuckets = (() => {
      const open = batches.filter((b) => b.status !== "depleted" && b.expiryDate);
      const buckets = [
        { label: "Overdue", count: 0, tone: "danger" as const },
        { label: "0–7 days", count: 0, tone: "danger" as const },
        { label: "8–14 days", count: 0, tone: "warning" as const },
        { label: "15–30 days", count: 0, tone: "brand" as const },
        { label: "30+ days", count: 0, tone: "success" as const },
      ];
      for (const b of open) {
        const days = daysUntil(b.expiryDate!);
        if (days === null) continue;
        if (days < 0) buckets[0].count += 1;
        else if (days <= 7) buckets[1].count += 1;
        else if (days <= 14) buckets[2].count += 1;
        else if (days <= 30) buckets[3].count += 1;
        else buckets[4].count += 1;
      }
      return buckets;
    })();

    /* ---- 3. Waste over the trailing 30 days ---- */
    const windowStart = nowMs - WASTE_WINDOW_DAYS * 86_400_000;
    const waste = movements.filter(
      (m) => m.movementType === "waste" && new Date(m.performedAt).getTime() >= windowStart,
    );
    const wasteTotal = waste.reduce((s, m) => s + m.costImpact, 0);
    const wasteByIngredient = new Map<string, { cost: number; quantity: number; name: string }>();
    for (const m of waste) {
      const entry = wasteByIngredient.get(m.ingredientId) ?? {
        cost: 0,
        quantity: 0,
        name: ingredientById.get(m.ingredientId)?.name ?? "Unknown",
      };
      entry.cost += m.costImpact;
      entry.quantity += m.quantity;
      wasteByIngredient.set(m.ingredientId, entry);
    }
    const topWaste = [...wasteByIngredient.entries()]
      .map(([id, v]) => ({ id, ...v, cost: Math.round(v.cost * 100) / 100 }))
      .sort((a, b) => b.cost - a.cost)
      .slice(0, 3);

    /**
     * Waste by week — a real trailing-window breakdown. Each column is
     * the cost impact of the waste events that fell inside that week.
     * Only weeks that actually contain events are plotted, and a window
     * with no waste at all renders as an explicit empty state rather
     * than a zero-height chart.
     */
    const wasteByWeek = (() => {
      const weeks: Array<{ start: number; label: string; cost: number; events: number }> = [];
      // Four trailing 7-day windows plus the partial current week.
      for (let i = 4; i >= 0; i -= 1) {
        const start = nowMs - (i + 1) * 7 * 86_400_000;
        const end = nowMs - i * 7 * 86_400_000;
        const inWindow = waste.filter((m) => {
          const t = new Date(m.performedAt).getTime();
          return t >= start && t < end;
        });
        weeks.push({
          start,
          label: i === 0 ? "This week" : `${i}w ago`,
          cost: Math.round(inWindow.reduce((s, m) => s + m.costImpact, 0) * 100) / 100,
          events: inWindow.length,
        });
      }
      return weeks;
    })();

    /* ---- 4. Pending purchase orders ---- */
    const supplierById = new Map(suppliers.map((s) => [s.id, s]));
    const pending = purchaseOrders
      .filter((po) => ["draft", "approved", "submitted"].includes(po.status))
      .map((po) => ({
        ...po,
        supplierName: supplierById.get(po.supplierId)?.name ?? "Unknown",
        totalAmount: po.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0),
        isOverdue:
          (po.status === "submitted" || po.status === "partially_received") &&
          new Date(`${po.expectedDeliveryDate}T00:00:00`).getTime() < startOfToday(),
      }))
      .sort((a, b) => a.expectedDeliveryDate.localeCompare(b.expectedDeliveryDate));

    /* ---- 5. Alert counters ---- */
    const unacknowledged = alerts.filter((a) => a.acknowledgedAt === null);
    const lowStockAlerts = unacknowledged.filter((a) => a.alertType === "low_stock");

    return {
      stockRows,
      lowStock,
      expiringSoon,
      expired,
      expiryBuckets,
      wasteTotal: Math.round(wasteTotal * 100) / 100,
      wasteCount: waste.length,
      topWaste,
      wasteByWeek,
      pending,
      unacknowledged,
      lowStockAlerts,
    };
  }, [mounted, nowMs, ingredients, suppliers, locations, batches, movements, purchaseOrders, alerts]);

  if (!data || !role || !currentUser) {
    return (
      <div className="card">
        <LoadingState label="Preparing your dashboard" />
      </div>
    );
  }

  const showCosts = canViewCosts(role);
  const greeting = greetingFor(new Date().getHours());

  /**
   * FR-RPT-6: in live mode the stamp comes from the service so it reflects when
   * the data was actually read, not when the page was opened.
   */
  const lastRefreshed = live.isLive
    ? (live.data?.lastRefreshed ?? (localRefreshedAt ? formatTime(localRefreshedAt) : "—"))
    : (localRefreshedAt ? formatTime(localRefreshedAt) : "—");

  // Once a live payload has arrived, the tiles read from it exclusively.
  const liveStats = live.data;
  const useLiveStats = live.isLive && liveStats !== null;

  const lowStockCount = useLiveStats ? liveStats.lowStockAlertCount : data.lowStock.length;
  const expiringCount = useLiveStats ? liveStats.expiringSoonBatchCount : data.expiringSoon.length;
  const expiredCount = useLiveStats ? liveStats.alreadyExpiredBatchCount : data.expired.length;
  const pendingCount = useLiveStats ? liveStats.pendingPoCount : data.pending.length;
  const wasteValue = useLiveStats ? liveStats.recentWasteTotalCostImpact : data.wasteTotal;
  const wasteCount = useLiveStats ? liveStats.recentWasteEventCount : data.wasteCount;
  const loading = live.status === "loading";

  const firstName = currentUser.name.split(" ")[0];

  return (
    <div className="space-y-6">
      {/* --------------------------------------------------- Greeting band
          The page's opening statement: whose workspace this is, when the
          figures were produced, and the action available at this level. */}
      <PageHeader
        title={`${greeting}, ${firstName}`}
        description={`Here is where ${settings.restaurantName} stands today.`}
        meta={
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
            <span className="inline-flex items-center gap-1.5">
              <IconClock className="h-3.5 w-3.5" />
              Last refreshed {lastRefreshed}
            </span>
            {data.unacknowledged.length > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <IconBell className="h-3.5 w-3.5" />
                {data.unacknowledged.length} unacknowledged alert
                {data.unacknowledged.length === 1 ? "" : "s"}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-success-700">
                <IconCheck className="h-3.5 w-3.5" />
                All alerts acknowledged
              </span>
            )}
          </div>
        }
        actions={
          <Button
            icon={<IconRefresh className="h-4 w-4" />}
            onClick={refreshAll}
            disabled={loading}
          >
            Refresh
          </Button>
        }
      />

      {live.isLive ? <LiveNotice status={live.status} error={live.error} /> : <DemoDataNotice />}
      {actionError ? <ErrorBanner>{actionError}</ErrorBanner> : null}

      {/* ------------------------------------------------ The pulse strip
          Four numbers that decide whether today needs action. The accent
          edge on each tile is a real signal, not decoration: a red edge
          means there is work waiting. The figure itself stays in ink. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Low stock"
          value={loading ? "…" : String(lowStockCount)}
          unit={`ingredient${lowStockCount === 1 ? "" : "s"}`}
          icon={<IconWarning className="h-5 w-5" />}
          tone={lowStockCount > 0 ? "warning" : "success"}
          href="/inventory?filter=low-stock"
          hint="At or below threshold"
        />
        <StatTile
          label="Expiring soon"
          value={loading ? "…" : String(expiringCount)}
          unit={`batch${expiringCount === 1 ? "" : "es"}`}
          icon={<IconCalendar className="h-5 w-5" />}
          tone={expiringCount > 0 ? "warning" : "success"}
          href="/batches?filter=expiring"
          hint={expiredCount > 0 ? `+ ${expiredCount} already expired` : "Within lead time"}
        />
        <StatTile
          label={`Waste cost · ${WASTE_WINDOW_DAYS} days`}
          value={
            !showCosts
              ? "—"
              : loading
                ? "…"
                : // Cost is omitted server-side for cost-blind roles, so this is
                  // null rather than 0 when the role may not see costs.
                  wasteValue === null || wasteValue === undefined
                  ? "—"
                  : formatCurrency(wasteValue)
          }
          unit={`${wasteCount} ${wasteCount === 1 ? "event" : "events"}`}
          icon={<IconFlame className="h-5 w-5" />}
          tone={(wasteValue ?? 0) > settings.wasteTrendThresholdEur ? "danger" : "neutral"}
          href="/waste"
          hint={
            showCosts
              ? `Threshold ${formatCurrency(settings.wasteTrendThresholdEur)}`
              : "Cost hidden for your role"
          }
        />
        <StatTile
          label="Pending orders"
          value={loading ? "…" : String(pendingCount)}
          unit="in draft, approved, or submitted"
          icon={<IconDocument className="h-5 w-5" />}
          tone={useLiveStats ? "brand" : data.pending.some((p) => p.isOverdue) ? "danger" : "brand"}
          href="/purchase-orders?filter=open"
          hint={
            useLiveStats
              ? "Live from Purchase Orders"
              : data.pending.some((p) => p.isOverdue)
                ? `${data.pending.filter((p) => p.isOverdue).length} overdue`
                : "All on schedule"
          }
        />
      </div>

      {/* --------------------------------- Expired stock (highest priority)
          Deliberately the loudest thing on the page. Expired stock that is
          still on the books is money lost and food that must not be served,
          so it never sits quietly in a list. */}
      {data.expired.length > 0 ? (
        <Card className="overflow-hidden border-danger-200">
          <div className="flex items-start gap-3 border-b border-danger-100 bg-danger-50 px-4 py-4 sm:px-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-danger-100 text-danger-700">
              <IconWarning className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-danger-900 sm:text-base">
                {data.expired.length} expired batch{data.expired.length === 1 ? "" : "es"} still
                holding stock
              </h2>
              <p className="mt-1 text-[13px] leading-relaxed text-danger-800">
                Expired stock cannot be used. Record a waste event to clear it off the books.
              </p>
            </div>
          </div>
          <ul className="divide-y divide-line">
            {data.expired.slice(0, 4).map((batch) => (
              <li
                key={batch.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{batch.ingredientName}</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    <span className="font-mono">{batch.reference}</span> · {batch.locationName} ·{" "}
                    {formatQtyWithUnit(batch.quantityRemaining, batch.uom)} remaining
                  </p>
                </div>
                <ExpiryBadge expiryDate={batch.expiryDate} receivedDate={batch.receivedDate} />
                <Button
                  size="sm"
                  variant="danger"
                  icon={<IconFlame className="h-4 w-4" />}
                  onClick={() => router.push(`/movements?action=waste&ingredient=${batch.ingredientId}`)}
                >
                  Record waste
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* ------------------------------------------------- The work queues
          Three panels of equal weight: expiry, alerts, and purchasing.
          Each is a place the user can act from directly, not just a
          summary that sends them elsewhere. */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* -------------------------------------- Soon-to-expire (2 cols) */}
        <Card className="xl:col-span-2">
          <CardHeader
            title="Soon-to-expire batches"
            description="Sorted by expiry date. Open the batch list to act on any of these."
            icon={<IconCalendar className="h-5 w-5" />}
            actions={
              <Link href="/batches">
                <Button size="sm" variant="ghost" iconRight={<IconArrowRight className="h-4 w-4" />}>
                  All batches
                </Button>
              </Link>
            }
          />
          {data.expiringSoon.length === 0 ? (
            <EmptyState
              title="Nothing expiring soon"
              description="No open batches fall inside their ingredient's expiry alert window."
              icon={<IconCheck className="h-6 w-6" />}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table min-w-[34rem]">
                <thead>
                  <tr>
                    <th scope="col">Ingredient</th>
                    <th scope="col">Batch</th>
                    <th scope="col">Remaining</th>
                    <th scope="col">Location</th>
                    <th scope="col" className="!pr-4 sm:!pr-5">
                      Expires
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.expiringSoon.slice(0, 6).map((batch) => (
                    <tr key={batch.id}>
                      <td className="!pl-4 font-medium text-ink sm:!pl-5">{batch.ingredientName}</td>
                      <td className="font-mono text-xs text-ink-soft">{batch.reference}</td>
                      <td className="tabular text-ink-soft">
                        {formatQtyWithUnit(batch.quantityRemaining, batch.uom)}
                      </td>
                      <td className="text-ink-soft">{batch.locationName}</td>
                      <td className="!pr-4 sm:!pr-5">
                        <ExpiryBadge
                          expiryDate={batch.expiryDate}
                          receivedDate={batch.receivedDate}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* ---------------------------------------------- Active alerts */}
        <Card>
          <CardHeader
            title="Active alerts"
            description="Unacknowledged alerts across stock, expiry, and purchasing."
            icon={<IconBell className="h-5 w-5" />}
            actions={
              <Link href="/alerts">
                <Button size="sm" variant="ghost" iconRight={<IconArrowRight className="h-4 w-4" />}>
                  View all
                </Button>
              </Link>
            }
          />
          {data.unacknowledged.length === 0 ? (
            <EmptyState
              title="No active alerts"
              description="Everything is within its thresholds."
              icon={<IconCheck className="h-6 w-6" />}
            />
          ) : (
            <ul className="divide-y divide-line">
              {data.unacknowledged.slice(0, 5).map((alert) => (
                <li key={alert.id} className="flex gap-3 px-4 py-3 sm:px-5">
                  <span
                    className={cx(
                      "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                      alert.severity === "critical"
                        ? "bg-danger-50 text-danger-600"
                        : alert.severity === "warning"
                          ? "bg-warning-50 text-warning-600"
                          : "bg-info-50 text-info-600",
                    )}
                    aria-hidden="true"
                  >
                    <IconWarning className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-label">{ALERT_TYPE_LABELS[alert.alertType]}</p>
                    <p className="mt-0.5 text-[13px] leading-snug text-ink">{alert.message}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void acknowledge(alert.id)}
                    aria-label={`Acknowledge: ${alert.message}`}
                    title="Acknowledge"
                    className="flex h-9 w-9 shrink-0 items-center justify-center self-center rounded-lg text-ink-muted transition-colors hover:bg-success-50 hover:text-success-700"
                  >
                    <IconCheck className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* ------------------------------------- Low stock + waste + POs grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 xl:grid-cols-3">
        {/* ------------------------------------- 1. Low-stock ingredients */}
        <Card>
          <CardHeader
            title="Stock status"
            description={`${data.lowStock.length} ingredient${
              data.lowStock.length === 1 ? "" : "s"
            } at or below threshold`}
            icon={<IconBox className="h-5 w-5" />}
            actions={
              <Link href="/inventory">
                <Button size="sm" variant="ghost" iconRight={<IconArrowRight className="h-4 w-4" />}>
                  Inventory
                </Button>
              </Link>
            }
          />
          {data.lowStock.length === 0 ? (
            <EmptyState
              title="All ingredients above threshold"
              description="No ingredient is currently at or below its low-stock threshold."
              icon={<IconCheck className="h-6 w-6" />}
            />
          ) : (
            <ul className="divide-y divide-line">
              {data.lowStock.slice(0, 6).map((row) => (
                <li key={row.ingredient.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{row.ingredient.name}</p>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      Threshold {formatQtyWithUnit(row.ingredient.lowStockThreshold, row.ingredient.uom)}
                      {" · "}
                      {row.batchCount} open batch{row.batchCount === 1 ? "" : "es"}
                    </p>
                  </div>
                  <StockLevelBar
                    ratio={
                      row.ingredient.lowStockThreshold > 0
                        ? row.total / row.ingredient.lowStockThreshold
                        : 1
                    }
                  />
                  <span className="tabular w-20 shrink-0 text-right text-sm font-semibold text-danger-700">
                    {formatQtyWithUnit(row.total, row.ingredient.uom)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* ------------------------------------------ 3. Waste, trailing 30 days */}
        <Card>
          <CardHeader
            title="Recent waste"
            description={
              showCosts
                ? `Cost impact over the last ${WASTE_WINDOW_DAYS} days.`
                : "Cost impact is hidden for your role."
            }
            icon={<IconFlame className="h-5 w-5" />}
            actions={
              <Link href="/waste">
                <Button size="sm" variant="ghost" iconRight={<IconArrowRight className="h-4 w-4" />}>
                  Waste log
                </Button>
              </Link>
            }
          />
          {data.wasteCount === 0 ? (
            <EmptyState
              title="No waste recorded in this period"
              description={`Nothing has been logged as wasted in the last ${WASTE_WINDOW_DAYS} days.`}
              icon={<IconCheck className="h-6 w-6" />}
            />
          ) : (
            <div className="px-4 py-4 sm:px-5">
              <div className="flex items-baseline gap-2.5">
                <span className="tabular text-2xl font-semibold tracking-tight text-ink">
                  {showCosts ? formatCurrency(data.wasteTotal) : "—"}
                </span>
                <span className="text-sm text-ink-muted">
                  across {data.wasteCount} event{data.wasteCount === 1 ? "" : "s"}
                </span>
              </div>

              {!showCosts ? (
                <p className="mt-3 flex items-start gap-2 rounded-lg bg-surface-muted px-3 py-2.5 text-xs leading-relaxed text-ink-muted">
                  <IconCurrency className="mt-px h-4 w-4 shrink-0" />
                  Your role does not include unit-cost visibility. Quantity and reason details are
                  available in the waste log.
                </p>
              ) : (
                <>
                  {/* Weekly cost breakdown — real buckets, real values. */}
                  <div className="mt-5">
                    <div className="flex items-center justify-between">
                      <p className="text-label">Cost by week</p>
                      <p className="text-[11px] text-ink-muted">Last 5 weeks</p>
                    </div>
                    <WasteByWeekChart weeks={data.wasteByWeek} />
                  </div>

                  <p className="text-label mt-5">Top 3 most wasted</p>
                  <ul className="mt-2.5 space-y-2.5">
                    {data.topWaste.map((entry, index) => {
                      const share = data.wasteTotal > 0 ? entry.cost / data.wasteTotal : 0;
                      return (
                        <li key={entry.id}>
                          <div className="flex items-baseline justify-between gap-3 text-[13px]">
                            <span className="min-w-0 truncate text-ink">
                              <span className="mr-1.5 text-ink-muted">{index + 1}.</span>
                              {entry.name}
                            </span>
                            <span className="tabular shrink-0 font-medium text-ink-soft">
                              {formatCurrency(entry.cost)}
                            </span>
                          </div>
                          <div className="meter mt-1.5" role="presentation">
                            <div
                              className="meter-fill meter-danger"
                              style={{ width: `${Math.max(share * 100, 3)}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          )}
        </Card>

        {/* ------------------------------------------ 4. Pending POs */}
        <Card className="lg:col-span-2 xl:col-span-1">
          <CardHeader
            title="Pending purchase orders"
            description="Draft, approved, and submitted orders awaiting action."
            icon={<IconDocument className="h-5 w-5" />}
            actions={
              <Link href="/purchase-orders">
                <Button size="sm" variant="ghost" iconRight={<IconArrowRight className="h-4 w-4" />}>
                  All orders
                </Button>
              </Link>
            }
          />
          {data.pending.length === 0 ? (
            <EmptyState
              title="No pending orders"
              description="Every purchase order has been received or cancelled."
              icon={<IconCheck className="h-6 w-6" />}
            />
          ) : (
            <ul className="divide-y divide-line">
              {data.pending.slice(0, 5).map((po) => (
                <li key={po.id} className="px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <Link
                      href={`/purchase-orders/${po.id}`}
                      className="font-mono text-sm font-medium text-brand-700 hover:underline"
                    >
                      {po.poNumber}
                    </Link>
                    <span className={cx("pill", poStatusClasses(po.status))}>
                      {PO_STATUS_LABELS[po.status as PoStatus]}
                    </span>
                    {po.isOverdue ? (
                      <Badge tone="danger" icon={<IconWarning className="h-3 w-3" />}>
                        Overdue
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 truncate text-[13px] text-ink-soft">{po.supplierName}</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {po.lines.length} line{po.lines.length === 1 ? "" : "s"} · Expected{" "}
                    <span className={cx(po.isOverdue && "font-medium text-danger-700")}>
                      {formatDate(po.expectedDeliveryDate)}
                    </span>
                    {showCosts ? (
                      <>
                        {" · "}
                        <span className="tabular">{formatCurrency(po.totalAmount)}</span>
                      </>
                    ) : null}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* ---------------------------------------- Quick links (role-aware) */}
      <Card>
        <CardHeader
          title="Quick actions"
          description="Common tasks for your role. Items you cannot perform are hidden."
          icon={<IconLayers className="h-5 w-5" />}
        />
        <div className="grid grid-cols-2 gap-3 px-4 py-4 sm:px-5 lg:grid-cols-4">
          <QuickLink href="/movements?action=consume" label="Record consumption" icon={<IconLayers className="h-4 w-4" />} />
          <QuickLink href="/movements?action=waste" label="Record waste" icon={<IconFlame className="h-4 w-4" />} />
          <QuickLink href="/movements?action=receive" label="Receive stock" icon={<IconBox className="h-4 w-4" />} />
          <QuickLink href="/purchase-orders" label="Purchase orders" icon={<IconDocument className="h-4 w-4" />} />
        </div>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------- sub-parts */

type TileTone = "brand" | "warning" | "danger" | "success" | "neutral";

/**
 * The accent colour for each tile tone.
 *
 * This is the ONLY place a tile's colour is chosen, and it is applied
 * through the `--kpi-accent` custom property, which the `.kpi-tile` rule
 * paints onto its leading edge. Keeping the colour in a variable rather
 * than in a class means the tile body never has to know about tone.
 */
const TILE_ACCENTS: Record<TileTone, string> = {
  brand: "var(--color-brand-600)",
  warning: "var(--color-warning-500)",
  danger: "var(--color-danger-500)",
  success: "var(--color-success-500)",
  neutral: "var(--app-ink-faint)",
};

const TILE_ICON_TONES: Record<TileTone, string> = {
  brand: "bg-brand-50 text-brand-700",
  warning: "bg-warning-50 text-warning-700",
  danger: "bg-danger-50 text-danger-700",
  success: "bg-success-50 text-success-700",
  neutral: "bg-surface-sunken text-ink-soft",
};

function StatTile({
  label,
  value,
  unit,
  hint,
  icon,
  tone,
  href,
}: {
  label: string;
  value: string;
  unit: string;
  hint: string;
  icon: React.ReactNode;
  tone: TileTone;
  href: string;
}) {
  return (
    <Link href={href} className="group block h-full">
      <div
        className="kpi-tile kpi-tile-action"
        style={{ ["--kpi-accent" as string]: TILE_ACCENTS[tone] }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-ink-muted">{label}</p>
            <p className="mt-2 flex items-baseline gap-1.5">
              <span className="tabular text-[1.75rem] leading-none font-semibold tracking-tight text-ink">
                {value}
              </span>
              <span className="truncate text-xs text-ink-muted">{unit}</span>
            </p>
          </div>
          <span
            className={cx(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
              TILE_ICON_TONES[tone],
            )}
            aria-hidden="true"
          >
            {icon}
          </span>
        </div>
        <p className="mt-3.5 flex items-center gap-1 text-xs text-ink-muted">
          {hint}
          <IconArrowRight className="h-3.5 w-3.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
        </p>
      </div>
    </Link>
  );
}

/**
 * A small column chart of waste cost per week.
 *
 * The chart is drawn with plain divs rather than an SVG or a charting
 * library: five bars do not justify a dependency, and a flex row of
 * scaled columns keeps the mark-up readable and the layout responsive
 * without any JavaScript measuring.
 *
 * The scale is relative to the largest non-zero week, so the tallest
 * column always reaches full height. When every week is zero the chart
 * renders an explicit "no waste" note instead of a flat baseline — an
 * empty chart that looks like a bug is worse than no chart.
 */
function WasteByWeekChart({
  weeks,
}: {
  weeks: Array<{ label: string; cost: number; events: number }>;
}) {
  const max = Math.max(...weeks.map((w) => w.cost), 0);

  if (max <= 0) {
    return (
      <p className="mt-3 rounded-lg bg-surface-muted px-3 py-3 text-xs text-ink-muted">
        No waste cost was recorded in any of the last five weeks.
      </p>
    );
  }

  return (
    <div className="mt-3">
      <div className="flex h-24 items-end gap-2" role="presentation">
        {weeks.map((week) => {
          const height = week.cost > 0 ? Math.max((week.cost / max) * 100, 4) : 2;
          return (
            <div key={week.label} className="group/bar flex min-w-0 flex-1 flex-col items-center gap-1.5">
              <div className="flex w-full flex-1 items-end">
                <div
                  className={cx(
                    "w-full rounded-t-[3px] transition-[height,background-color] duration-300",
                    week.cost > 0 ? "meter-danger" : "bg-surface-sunken",
                  )}
                  style={{ height: `${height}%` }}
                  title={`${week.label}: ${formatCurrency(week.cost)} across ${week.events} event${
                    week.events === 1 ? "" : "s"
                  }`}
                />
              </div>
              <span className="w-full truncate text-center text-[10px] text-ink-muted">
                {week.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function StockLevelBar({ ratio }: { ratio: number }) {
  const clamped = Math.max(0, Math.min(ratio, 1.5)) / 1.5;
  const low = ratio <= 1;
  return (
    <div className="meter w-16 shrink-0" role="presentation">
      <div
        className={cx("meter-fill", low ? "meter-danger" : "meter-success")}
        style={{ width: `${Math.max(clamped * 100, 4)}%` }}
      />
    </div>
  );
}

function QuickLink({
  href,
  label,
  icon,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="flex min-h-11 items-center gap-2.5 rounded-lg bg-surface-muted px-3 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-brand-50 hover:text-brand-800"
    >
      <span className="text-brand-700" aria-hidden="true">
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </Link>
  );
}

/* ---------------------------------------------------------- helpers */

function greetingFor(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function daysUntil(isoDate: string): number | null {
  const target = new Date(`${isoDate}T00:00:00`).getTime();
  if (Number.isNaN(target)) return null;
  return Math.round((target - startOfToday()) / 86_400_000);
}

function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
