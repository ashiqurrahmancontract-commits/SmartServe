"use client";

/**
 * Reports screen — covers SRS FR-RPT-1..6.
 *
 *  1. Waste summary: total waste cost over a selectable period, per-reason
 *     breakdown, and a hand-rolled horizontal bar chart of cost per reason.
 *  2. Waste by ingredient: top ingredients ranked by cost.
 *  3. Stock valuation: per-ingredient on-hand qty × cost/unit, plus a grand
 *     total. ENTIRE section is gated on canViewCosts(role) — Kitchen Staff
 *     and Storekeeper get a friendly empty state instead of numbers.
 *  4. Expiry outlook: batches grouped into 0–3 / 4–7 / 8–14 / 15+ day
 *     buckets with batch counts and (cost-gated) totals.
 *  5. Consumption vs waste: stat tiles + ratio bar of waste / consumption.
 *
 * All totals derive from live session state via useMemo keyed on the
 * relevant slices. Date-dependent windows are computed inside a
 * `mounted` gate so the build stays prerender-safe under cacheComponents.
 */

import { useMemo, useState } from "react";

import { useSession } from "@/lib/session-provider";
import { useMounted } from "@/lib/use-mounted";
import { useClock } from "@/lib/use-clock";
import {
  canViewCosts,
  WASTE_REASONS,
  type StockMovement,
  type UnitOfMeasure,
  type WasteReason,
} from "@/lib/types";
import {
  formatCurrency,
  formatDate,
  formatPercent,
  formatQtyWithUnit,
} from "@/lib/format";
import {
  Badge,
  Card,
  CardHeader,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  PageHeader,
  SelectInput,
  TableSkeleton,
  cx,
} from "@/components/ui/primitives";
import {
  IconCalendar,
  IconChart,
  IconCurrency,
  IconFlame,
  IconLayers,
  IconTrash,
} from "@/components/ui/icons";
import { ExpiryBadge, daysUntilDate } from "@/components/inventory/expiry-badge";
import { isLiveMode } from "@/lib/api-client";

type ReportTab = "waste" | "by-ingredient" | "valuation" | "expiry" | "consumption";
type PeriodDays = 7 | 30 | 90;

const TABS: Array<{ value: ReportTab; label: string; icon: React.ReactNode }> = [
  { value: "waste", label: "Waste summary", icon: <IconFlame className="h-3.5 w-3.5" /> },
  { value: "by-ingredient", label: "By ingredient", icon: <IconLayers className="h-3.5 w-3.5" /> },
  { value: "valuation", label: "Stock valuation", icon: <IconCurrency className="h-3.5 w-3.5" /> },
  { value: "expiry", label: "Expiry outlook", icon: <IconCalendar className="h-3.5 w-3.5" /> },
  { value: "consumption", label: "Consumption vs waste", icon: <IconChart className="h-3.5 w-3.5" /> },
];

/**
 * The report sections that are computed over a trailing window, and so
 * offer the period control. `valuation` is a point-in-time snapshot of
 * stock on hand and `expiry` looks forward from today, so neither takes a
 * period.
 */
const PERIOD_TABS: ReadonlySet<ReportTab> = new Set<ReportTab>([
  "waste",
  "by-ingredient",
  "consumption",
]);

export function ReportsView() {
  const { role, ingredients, batches, movements } = useSession();

  // mount gate: SRS uses "today" for the period cut-off and for the
  // expiry outlook buckets, so we wait until the client has hydrated.
  const mounted = useMounted();
  // A single clock reading for the whole page. Reading the clock inside a
  // memo body would be impure (the value could change between renders), so
  // it is captured once per page load and threaded down instead.
  const clock = useClock();
  const nowMs = clock ?? 0;

  const [tab, setTab] = useState<ReportTab>("waste");
  const [periodDays, setPeriodDays] = useState<PeriodDays>(30);

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={8} cols={5} />
      </Card>
    );
  }

  const showCosts = canViewCosts(role);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Computed live from your session data. Nothing here is persisted to a backend service."
        meta={
          <p className="text-[13px] text-ink-muted">
            <span className="font-medium text-ink-soft">
              {TABS.find((t) => t.value === tab)?.label}
            </span>
            {PERIOD_TABS.has(tab) ? ` · last ${periodDays} days` : null}
          </p>
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {/* ------------------------------------------- Report section tabs */}
      <div
        role="tablist"
        aria-label="Report section"
        className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5"
      >
        {TABS.map((t) => {
          const active = tab === t.value;
          return (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.value)}
              className={cx(
                "inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-medium transition-colors",
                active
                  ? "bg-brand-700 text-white shadow-raised"
                  : "bg-surface text-ink-soft ring-1 ring-inset ring-line-strong hover:bg-surface-muted hover:text-ink",
              )}
            >
              <span aria-hidden="true">{t.icon}</span>
              {t.label}
            </button>
          );
        })}
      </div>

      {PERIOD_TABS.has(tab) ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-ink">Period</span>
            <span className="text-[13px] text-ink-muted">
              Which window the figures below cover.
            </span>
          </div>
          <div className="w-full sm:w-48">
            <SelectInput
              aria-label="Period"
              value={String(periodDays)}
              onChange={(e) => setPeriodDays(Number(e.target.value) as PeriodDays)}
            >
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </SelectInput>
          </div>
        </Card>
      ) : null}

      {tab === "waste" ? (
        <WasteSummary
          movements={movements}
          periodDays={periodDays}
          nowMs={nowMs}
          showCosts={showCosts}
        />
      ) : null}

      {tab === "by-ingredient" ? (
        <WasteByIngredient
          movements={movements}
          ingredients={ingredients}
          periodDays={periodDays}
          nowMs={nowMs}
          showCosts={showCosts}
        />
      ) : null}

      {tab === "valuation" ? (
        <StockValuation
          ingredients={ingredients}
          batches={batches}
          showCosts={showCosts}
        />
      ) : null}

      {tab === "expiry" ? (
        <ExpiryOutlook
          batches={batches}
          showCosts={showCosts}
        />
      ) : null}

      {tab === "consumption" ? (
        <ConsumptionVsWaste
          movements={movements}
          periodDays={periodDays}
          nowMs={nowMs}
          showCosts={showCosts}
        />
      ) : null}
    </div>
  );
}

/* ============================================================== Waste summary */

type ReasonAgg = { reason: WasteReason; events: number; cost: number };

function WasteSummary({
  movements,
  periodDays,
  nowMs,
  showCosts,
}: {
  movements: StockMovement[];
  periodDays: number;
  nowMs: number;
  showCosts: boolean;
}) {
  const data = useMemo(() => {
    const cutoff = nowMs - periodDays * 86_400_000;
    const waste = movements.filter(
      (m) =>
        m.movementType === "waste" && new Date(m.performedAt).getTime() >= cutoff,
    );
    const byReason = new Map<WasteReason, ReasonAgg>();
    let totalCost = 0;
    for (const m of waste) {
      const reason = (m.reason as WasteReason | null) ?? "Other";
      const entry = byReason.get(reason) ?? { reason, events: 0, cost: 0 };
      entry.events += 1;
      entry.cost += m.costImpact;
      byReason.set(reason, entry);
      totalCost += m.costImpact;
    }
    const rows = WASTE_REASONS.map((r) =>
      byReason.get(r) ?? { reason: r, events: 0, cost: 0 },
    )
      .map((r) => ({ ...r, cost: Math.round(r.cost * 100) / 100 }))
      .sort((a, b) => b.cost - a.cost);
    return {
      totalCost: Math.round(totalCost * 100) / 100,
      events: waste.length,
      rows,
    };
  }, [movements, periodDays, nowMs]);

  const maxCost = data.rows.reduce((m, r) => Math.max(m, r.cost), 0);

  return (
    <Card>
      <CardHeader
        title="Waste summary"
        description={`Total waste over the last ${periodDays} days, broken down by reason.`}
        icon={<IconFlame className="h-5 w-5" />}
      />
      {data.events === 0 ? (
        <EmptyState
          title="No waste recorded"
          description={`No waste events have been logged in the last ${periodDays} days.`}
          icon={<IconTrash className="h-6 w-6" />}
        />
      ) : (
        <div className="space-y-5 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-baseline gap-3">
            <span className="tabular text-2xl font-semibold tracking-tight text-ink">
              {showCosts ? formatCurrency(data.totalCost) : "—"}
            </span>
            <span className="text-sm text-ink-muted">
              {data.events} event{data.events === 1 ? "" : "s"} · {periodDays}-day window
            </span>
            {!showCosts ? (
              <Badge tone="neutral" icon={<IconCurrency className="h-3 w-3" />}>
                Cost hidden for your role
              </Badge>
            ) : null}
          </div>

          {/* Hand-rolled horizontal bar chart: one row per reason */}
          <div className="space-y-3" role="presentation">
            {data.rows.map((row) => {
              const pct = maxCost > 0 ? (row.cost / maxCost) * 100 : 0;
              return (
                <div key={row.reason} className="grid grid-cols-12 items-center gap-3 text-sm">
                  <span className="col-span-3 truncate text-ink-soft sm:col-span-2">
                    {row.reason}
                  </span>
                  <div className="col-span-6 sm:col-span-7">
                    <div className="meter">
                      <div
                        className="meter-fill meter-danger"
                        style={{ width: `${Math.max(pct, row.cost > 0 ? 3 : 0)}%` }}
                      />
                    </div>
                  </div>
                  <span className="tabular col-span-2 text-right text-xs text-ink-muted sm:col-span-1">
                    {row.events} evt
                  </span>
                  <span className="tabular col-span-1 text-right text-sm font-medium text-ink">
                    {showCosts ? formatCurrency(row.cost) : "—"}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="overflow-x-auto">
            <table className="data-table min-w-[28rem]">
              <caption className="sr-only">Waste events by reason</caption>
              <thead>
                <tr>
                  <th scope="col">Reason</th>
                  <th scope="col" className="text-right">Events</th>
                  <th scope="col" className="text-right">Total cost</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.reason} className="row-interactive align-middle">
                    <td className="font-medium text-ink sm:px-0">{row.reason}</td>
                    <td className="tabular text-right text-ink-soft">{row.events}</td>
                    <td className="tabular text-right font-medium text-ink">
                      {showCosts ? formatCurrency(row.cost) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}

/* ====================================================== Waste by ingredient */

type IngredientAgg = {
  ingredientId: string;
  ingredientName: string;
  uom: UnitOfMeasure;
  events: number;
  quantity: number;
  cost: number;
};

function WasteByIngredient({
  movements,
  ingredients,
  periodDays,
  nowMs,
  showCosts,
}: {
  movements: StockMovement[];
  ingredients: Array<{ id: string; name: string; uom: UnitOfMeasure }>;
  periodDays: number;
  nowMs: number;
  showCosts: boolean;
}) {
  const data = useMemo(() => {
    const cutoff = nowMs - periodDays * 86_400_000;
    const byIng = new Map<string, IngredientAgg>();
    for (const m of movements) {
      if (m.movementType !== "waste") continue;
      if (new Date(m.performedAt).getTime() < cutoff) continue;
      const ing = ingredients.find((i) => i.id === m.ingredientId);
      const entry =
        byIng.get(m.ingredientId) ??
        ({
          ingredientId: m.ingredientId,
          ingredientName: ing?.name ?? "Unknown",
          uom: m.uom,
          events: 0,
          quantity: 0,
          cost: 0,
        } as IngredientAgg);
      entry.events += 1;
      entry.quantity += m.quantity;
      entry.cost += m.costImpact;
      byIng.set(m.ingredientId, entry);
    }
    return [...byIng.values()]
      .map((r) => ({
        ...r,
        quantity: Math.round(r.quantity * 1000) / 1000,
        cost: Math.round(r.cost * 100) / 100,
      }))
      .sort((a, b) => b.cost - a.cost);
  }, [movements, ingredients, periodDays, nowMs]);

  return (
    <Card>
      <CardHeader
        title="Waste by ingredient"
        description={`Ranked by cost over the last ${periodDays} days.`}
        icon={<IconLayers className="h-5 w-5" />}
      />
      {data.length === 0 ? (
        <EmptyState
          title="No waste recorded"
          description={`No waste events in the last ${periodDays} days.`}
          icon={<IconTrash className="h-6 w-6" />}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-[36rem]">
            <caption className="sr-only">Waste by ingredient</caption>
            <thead>
              <tr>
                <th scope="col">Ingredient</th>
                <th scope="col" className="text-right">Events</th>
                <th scope="col" className="text-right">Total qty</th>
                <th scope="col" className="text-right sm:px-5">Total cost</th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.ingredientId} className="row-interactive align-middle">
                  <td className="font-medium text-ink sm:px-5">{row.ingredientName}</td>
                  <td className="tabular text-right text-ink-soft">{row.events}</td>
                  <td className="tabular text-right text-ink-soft">
                    {formatQtyWithUnit(row.quantity, row.uom)}
                  </td>
                  <td className="tabular text-right font-medium text-ink sm:px-5">
                    {showCosts ? formatCurrency(row.cost) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/* =========================================================== Stock valuation */

function StockValuation({
  ingredients,
  batches,
  showCosts,
}: {
  ingredients: Array<{
    id: string;
    name: string;
    uom: UnitOfMeasure;
    costPerUnit: number;
  }>;
  batches: Array<{
    id: string;
    ingredientId: string;
    quantityRemaining: number;
    status: string;
  }>;
  showCosts: boolean;
}) {
  const data = useMemo(() => {
    const rows = ingredients
      .map((ing) => {
        const open = batches.filter(
          (b) => b.ingredientId === ing.id && b.status !== "depleted",
        );
        const qty = open.reduce((s, b) => s + b.quantityRemaining, 0);
        const value = qty * ing.costPerUnit;
        return {
          id: ing.id,
          name: ing.name,
          uom: ing.uom,
          costPerUnit: ing.costPerUnit,
          qty: Math.round(qty * 1000) / 1000,
          value: Math.round(value * 100) / 100,
          batchCount: open.length,
        };
      })
      .sort((a, b) => b.value - a.value);
    const totalValue = rows.reduce((s, r) => s + r.value, 0);
    return { rows, totalValue: Math.round(totalValue * 100) / 100 };
  }, [ingredients, batches]);

  // Gate the entire section behind canViewCosts(role). Show a friendly
  // empty state instead of any numbers.
  if (!showCosts) {
    return (
      <Card>
        <CardHeader
          title="Stock valuation"
          description="Per-ingredient on-hand value at today's cost."
          icon={<IconCurrency className="h-5 w-5" />}
        />
        <EmptyState
          title="Cost data is hidden for your role"
          description="Your role does not include unit-cost visibility. Ask an Owner or Manager for a stock-valuation report if you need one."
          icon={<IconCurrency className="h-6 w-6" />}
        />
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader
        title="Stock valuation"
        description="Per-ingredient on-hand value computed from open batches × current cost/unit."
        icon={<IconCurrency className="h-5 w-5" />}
        actions={
          <div className="flex items-baseline gap-2 text-right">
            <span className="tabular text-xl font-semibold tracking-tight text-ink">
              {formatCurrency(data.totalValue)}
            </span>
            <span className="text-xs text-ink-muted">grand total</span>
          </div>
        }
      />
      <div className="overflow-x-auto">
        <table className="data-table min-w-[40rem]">
          <caption className="sr-only">Stock valuation per ingredient</caption>
          <thead>
            <tr>
              <th scope="col">Ingredient</th>
              <th scope="col" className="text-right">On-hand qty</th>
              <th scope="col" className="text-right">Cost / unit</th>
              <th scope="col" className="text-right sm:px-5">Total value</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id} className="row-interactive align-middle">
                <td className="font-medium text-ink sm:px-5">{row.name}</td>
                <td className="tabular text-right text-ink-soft">
                  {formatQtyWithUnit(row.qty, row.uom)}
                </td>
                <td className="tabular text-right text-ink-soft">
                  {formatCurrency(row.costPerUnit)}
                </td>
                <td className="tabular text-right font-medium text-ink sm:px-5">
                  {formatCurrency(row.value)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-line-strong bg-surface-muted">
              <td className="text-sm font-semibold text-ink sm:px-5">Grand total</td>
              <td  />
              <td  />
              <td className="tabular text-right text-sm font-semibold text-ink sm:px-5">
                {formatCurrency(data.totalValue)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

/* ============================================================== Expiry outlook */

type Bucket = {
  key: string;
  label: string;
  batchCount: number;
  totalQty: number;
  totalCost: number;
  batches: Array<{
    id: string;
    reference: string;
    ingredientName: string;
    quantityRemaining: number;
    uom: UnitOfMeasure;
    expiryDate: string;
    locationName: string;
  }>;
};

function ExpiryOutlook({
  batches,
  showCosts,
}: {
  batches: Array<{
    id: string;
    reference: string;
    ingredientId: string;
    locationId: string;
    quantityRemaining: number;
    uom: UnitOfMeasure;
    costPerUnit: number;
    receivedDate: string;
    expiryDate: string | null;
    status: string;
  }>;
  showCosts: boolean;
}) {
  // We can't import a join map from session — render minimal labels
  // directly from the data we have. For a richer view we'd need
  // ingredient/location maps; for this report we surface reference +
  // expiry + quantity, which is sufficient.
  const data = useMemo<{ buckets: Bucket[]; total: number }>(() => {
    const buckets: Record<string, Bucket> = {
      b1: { key: "0-3", label: "0–3 days", batchCount: 0, totalQty: 0, totalCost: 0, batches: [] },
      b2: { key: "4-7", label: "4–7 days", batchCount: 0, totalQty: 0, totalCost: 0, batches: [] },
      b3: { key: "8-14", label: "8–14 days", batchCount: 0, totalQty: 0, totalCost: 0, batches: [] },
      b4: { key: "15+", label: "15+ days", batchCount: 0, totalQty: 0, totalCost: 0, batches: [] },
    };
    let total = 0;
    for (const b of batches) {
      if (b.status === "depleted" || !b.expiryDate) continue;
      const days = daysUntilDate(b.expiryDate);
      if (days === null) continue;
      let key: string;
      if (days < 0) key = "0-3"; // already expired → flag in the urgent bucket
      else if (days <= 3) key = "0-3";
      else if (days <= 7) key = "4-7";
      else if (days <= 14) key = "8-14";
      else key = "15+";
      const bucket = buckets[key];
      bucket.batchCount += 1;
      bucket.totalQty += b.quantityRemaining;
      bucket.totalCost += b.quantityRemaining * b.costPerUnit;
      total += 1;
      bucket.batches.push({
        id: b.id,
        reference: b.reference,
        ingredientName: b.ingredientId,
        quantityRemaining: b.quantityRemaining,
        uom: b.uom,
        expiryDate: b.expiryDate,
        locationName: b.locationId,
      });
    }
    return {
      buckets: Object.values(buckets).map((b) => ({
        ...b,
        totalQty: Math.round(b.totalQty * 1000) / 1000,
        totalCost: Math.round(b.totalCost * 100) / 100,
      })),
      total,
    };
  }, [batches]);

  const maxBatches = data.buckets.reduce((m, b) => Math.max(m, b.batchCount), 0);

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader
          title="Expiry outlook"
          description="Open batches grouped by days until expiry. Use the list below to triage."
          icon={<IconCalendar className="h-5 w-5" />}
        />
        {data.total === 0 ? (
          <EmptyState
            title="No open batches with expiry"
            description="Either nothing has an expiry date, or every batch has been depleted."
            icon={<IconCalendar className="h-6 w-6" />}
          />
        ) : (
          <div className="space-y-4 px-4 py-4 sm:px-5">
            {/* Stacked bar of bucket share */}
            <div
              className="flex h-3 w-full overflow-hidden rounded-full bg-surface-sunken"
              role="presentation"
              aria-label="Open batches by expiry bucket"
            >
              {data.buckets.map((b) => {
                const share = data.total > 0 ? b.batchCount / data.total : 0;
                if (share === 0) return null;
                return (
                  <div
                    key={b.key}
                    className={cx(
                      "h-full",
                      b.key === "0-3" && "bg-danger-500",
                      b.key === "4-7" && "bg-warning-500",
                      b.key === "8-14" && "bg-info-500",
                      b.key === "15+" && "bg-success-500",
                    )}
                    style={{ width: `${share * 100}%` }}
                    title={`${b.label}: ${b.batchCount} batch${b.batchCount === 1 ? "" : "es"}`}
                  />
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {data.buckets.map((b) => {
                const barPct = maxBatches > 0 ? (b.batchCount / maxBatches) * 100 : 0;
                const accent =
                  b.key === "0-3"
                    ? "var(--color-danger-500)"
                    : b.key === "4-7"
                      ? "var(--color-warning-500)"
                      : b.key === "8-14"
                        ? "var(--color-brand-500)"
                        : "var(--color-success-500)";
                return (
                  <div
                    key={b.key}
                    className="kpi-tile"
                    style={{ ["--kpi-accent" as string]: accent }}
                  >
                    <p className="text-label">{b.label}</p>
                    <p className="tabular mt-1 text-xl leading-tight font-semibold text-ink">
                      {b.batchCount} batch{b.batchCount === 1 ? "" : "es"}
                    </p>
                    <div className="meter mt-2">
                      <div
                        className={cx(
                          "meter-fill",
                          b.key === "0-3" && "meter-danger",
                          b.key === "4-7" && "meter-warning",
                          b.key === "8-14" && "meter-brand",
                          b.key === "15+" && "meter-success",
                        )}
                        style={{ width: `${Math.max(barPct, b.batchCount > 0 ? 6 : 0)}%` }}
                      />
                    </div>
                    <p className="mt-2 text-xs text-ink-muted">
                      {showCosts ? (
                        <>
                          {formatCurrency(b.totalCost)} value
                        </>
                      ) : (
                        <>Cost hidden for your role</>
                      )}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {/* Per-batch listing, grouped by bucket. Uses ExpiryBadge. */}
      {data.buckets.map((bucket) =>
        bucket.batches.length > 0 ? (
          <Card key={bucket.key}>
            <CardHeader
              title={`Expiring in ${bucket.label}`}
              description={`${bucket.batches.length} open batch${bucket.batches.length === 1 ? "" : "es"}`}
            />
            <div className="overflow-x-auto">
              <table className="data-table min-w-[40rem]">
                <caption className="sr-only">{`Batches expiring in ${bucket.label}`}</caption>
                <thead>
                  <tr>
                    <th scope="col">Batch</th>
                    <th scope="col">Remaining</th>
                    <th scope="col">Expiry</th>
                    <th scope="col" className="sm:px-5">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {bucket.batches.map((b) => (
                    <tr key={b.id} className="row-interactive align-middle">
                      <td className="font-mono text-xs text-ink-soft sm:px-5">
                        {b.reference}
                      </td>
                      <td className="tabular text-ink-soft">
                        {formatQtyWithUnit(b.quantityRemaining, b.uom)}
                      </td>
                      <td >
                        <ExpiryBadge expiryDate={b.expiryDate} receivedDate={b.expiryDate} />
                      </td>
                      <td className="text-ink-soft sm:px-5">{formatDate(b.expiryDate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : null,
      )}
    </div>
  );
}

/* ================================================== Consumption vs waste */

function ConsumptionVsWaste({
  movements,
  periodDays,
  nowMs,
  showCosts,
}: {
  movements: StockMovement[];
  periodDays: number;
  nowMs: number;
  showCosts: boolean;
}) {
  const data = useMemo(() => {
    const cutoff = nowMs - periodDays * 86_400_000;
    let consumeCost = 0;
    let wasteCost = 0;
    for (const m of movements) {
      if (new Date(m.performedAt).getTime() < cutoff) continue;
      if (m.movementType === "consume") consumeCost += m.costImpact;
      else if (m.movementType === "waste") wasteCost += m.costImpact;
    }
    const total = consumeCost + wasteCost;
    return {
      consumeCost: Math.round(consumeCost * 100) / 100,
      wasteCost: Math.round(wasteCost * 100) / 100,
      total: Math.round(total * 100) / 100,
      ratio: total > 0 ? wasteCost / total : 0,
    };
  }, [movements, periodDays, nowMs]);

  return (
    <Card>
      <CardHeader
        title="Consumption vs waste"
        description={`Cost of consumed ingredients vs cost of waste, over the last ${periodDays} days.`}
        icon={<IconChart className="h-5 w-5" />}
      />
      <div className="space-y-5 px-4 py-4 sm:px-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ConsumeTile
            label="Consumed"
            cost={showCosts ? formatCurrency(data.consumeCost) : "—"}
            unit="total units consumed"
            tone="success"
            icon={<IconLayers className="h-5 w-5" />}
          />
          <ConsumeTile
            label="Wasted"
            cost={showCosts ? formatCurrency(data.wasteCost) : "—"}
            unit="total units wasted"
            tone="danger"
            icon={<IconFlame className="h-5 w-5" />}
          />
        </div>

        <div className="rounded-lg bg-surface-muted p-4 ring-1 ring-inset ring-line">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <p className="text-sm font-medium text-ink">Waste as % of consumption</p>
            <p className="tabular text-2xl font-semibold tracking-tight text-ink">
              {showCosts ? formatPercent(data.ratio) : "—"}
            </p>
          </div>
          {/* Two-segment ratio bar: consumed (success) + waste (danger) */}
          <div
            className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-surface-sunken"
            role="presentation"
            aria-label="Consumed vs waste share"
          >
            {data.total > 0 ? (
              <>
                <div
                  className="h-full bg-success-500"
                  style={{ width: `${(data.consumeCost / data.total) * 100}%` }}
                  title={`Consumed: ${formatCurrency(data.consumeCost)}`}
                />
                <div
                  className="h-full bg-danger-500"
                  style={{ width: `${(data.wasteCost / data.total) * 100}%` }}
                  title={`Wasted: ${formatCurrency(data.wasteCost)}`}
                />
              </>
            ) : null}
          </div>
          {!showCosts ? (
            <p className="mt-3 flex items-start gap-1.5 text-xs text-ink-muted">
              <IconCurrency className="mt-px h-3.5 w-3.5 shrink-0" />
              Cost figures are hidden for your role.
            </p>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function ConsumeTile({
  label,
  cost,
  unit,
  tone,
  icon,
}: {
  label: string;
  cost: string;
  unit: string;
  tone: "success" | "danger";
  icon: React.ReactNode;
}) {
  const accent =
    tone === "success" ? "var(--color-success-500)" : "var(--color-danger-500)";

  return (
    <div className="kpi-tile" style={{ ["--kpi-accent" as string]: accent }}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-label">{label}</p>
          <p className="tabular mt-1 text-2xl leading-tight font-semibold text-ink">{cost}</p>
          <p className="mt-0.5 text-xs text-ink-muted">{unit}</p>
        </div>
        <span
          className={cx(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
            tone === "success" ? "bg-success-50 text-success-700" : "bg-danger-50 text-danger-700",
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
      </div>
    </div>
  );
}
