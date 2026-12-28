"use client";

/**
 * Food waste log (FR-MOV-3, FR-RPT-1..3, FR-ALERT-6).
 *
 * A focused view over the movement ledger filtered to `waste` movements,
 * with reason/ingredient/period breakdowns. Cost columns are hidden for roles
 * on FE-6 (SRS §4.1 rows 27–28) — for those roles only quantities and counts
 * are shown, and a waste-trend alert still surfaces so staff can act.
 */

import Link from "next/link";
import { useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";

import { useSession } from "@/lib/session-provider";
import { canViewCosts, WASTE_REASONS, type WasteReason } from "@/lib/types";
import { formatCurrency, formatDate, formatQtyWithUnit, truncate } from "@/lib/format";
import { isLiveMode } from "@/lib/api-client";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  PageHeader,
  SearchInput,
  SelectInput,
  TableSkeleton,
} from "@/components/ui/primitives";
import {
  IconArrowDown,
  IconFlame,
  IconInfo,
  IconWarning,
} from "@/components/ui/icons";

type Period = "7" | "30" | "90" | "all";

const PERIOD_LABELS: Record<Period, string> = {
  "7": "Last 7 days",
  "30": "Last 30 days",
  "90": "Last 90 days",
  all: "All time",
};

export function WasteView() {
  const { role, movements, ingredients, batches, users, settings } = useSession();

  const mounted = useMounted();

  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<Period>("30");
  const [reasonFilter, setReasonFilter] = useState<"all" | WasteReason>("all");

  /** All waste movements, enriched with lookup names, newest first. */
  const allWaste = useMemo(() => {
    if (!mounted) return [];
    const ingredientById = new Map(ingredients.map((i) => [i.id, i]));
    const batchById = new Map(batches.map((b) => [b.id, b]));
    const userById = new Map(users.map((u) => [u.id, u]));

    return movements
      .filter((m) => m.movementType === "waste")
      .map((m) => ({
        ...m,
        ingredientName: ingredientById.get(m.ingredientId)?.name ?? "Unknown",
        uom: ingredientById.get(m.ingredientId)?.uom ?? m.uom,
        batchReference: m.batchId ? (batchById.get(m.batchId)?.reference ?? null) : null,
        performedByName: userById.get(m.performedByUserId)?.name ?? "Unknown",
      }))
      .sort((a, b) => b.performedAt.localeCompare(a.performedAt));
  }, [mounted, movements, ingredients, batches, users]);

  /** Period-scoped subset. */
  const waste = useMemo(() => {
    if (period === "all") return allWaste;
    const days = Number(period);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const cutoffIso = cutoff.toISOString();
    return allWaste.filter((m) => m.performedAt >= cutoffIso);
  }, [allWaste, period]);

  const totals = useMemo(
    () => ({
      events: waste.length,
      cost: waste.reduce((s, m) => s + m.costImpact, 0),
      threshold: settings.wasteTrendThresholdEur ?? 0,
    }),
    [waste, settings],
  );

  const overThreshold = totals.threshold > 0 && totals.cost > totals.threshold;

  /** Per-reason cost split, for the breakdown bars. */
  const byReason = useMemo(() => {
    const map = new Map<WasteReason, { events: number; cost: number }>();
    for (const m of waste) {
      const reason = (m.reason ?? "unspecified") as WasteReason;
      const entry = map.get(reason) ?? { events: 0, cost: 0 };
      entry.events += 1;
      entry.cost += m.costImpact;
      map.set(reason, entry);
    }
    return [...map.entries()]
      .map(([reason, v]) => ({ reason, ...v }))
      .sort((a, b) => b.cost - a.cost);
  }, [waste]);

  /** Per-ingredient cost split. */
  const byIngredient = useMemo(() => {
    const map = new Map<string, { events: number; cost: number }>();
    for (const m of waste) {
      const entry = map.get(m.ingredientName) ?? { events: 0, cost: 0 };
      entry.events += 1;
      entry.cost += m.costImpact;
      map.set(m.ingredientName, entry);
    }
    return [...map.entries()]
      .map(([name, v]) => ({ name, ...v }))
      .sort((a, b) => b.cost - a.cost);
  }, [waste]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let result = waste;
    if (reasonFilter !== "all") {
      result = result.filter((m) => m.reason === reasonFilter);
    }
    if (needle) {
      result = result.filter(
        (m) =>
          m.ingredientName.toLowerCase().includes(needle) ||
          m.performedByName.toLowerCase().includes(needle) ||
          (m.batchReference?.toLowerCase().includes(needle) ?? false) ||
          (m.notes?.toLowerCase().includes(needle) ?? false),
      );
    }
    return result;
  }, [waste, reasonFilter, query]);

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={7} cols={5} />
      </Card>
    );
  }

  const showCosts = canViewCosts(role);
  const maxReasonCost = Math.max(...byReason.map((r) => r.cost), 0.0001);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Waste log"
        description="Every recorded food-waste event with reason, quantity, and cost impact."
        meta={
          <p className="text-[13px] text-ink-muted">
            <span className="font-medium text-ink-soft">{PERIOD_LABELS[period]}</span> ·{" "}
            {totals.events} event{totals.events === 1 ? "" : "s"} recorded
          </p>
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {/* Summary tiles */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="kpi-tile">
          <p className="text-label">Events</p>
          <p className="tabular mt-1 text-2xl leading-tight font-semibold text-ink">
            {totals.events}
          </p>
          <p className="mt-0.5 text-xs text-ink-muted">{PERIOD_LABELS[period]}</p>
        </div>

        {showCosts ? (
          <div
            className="kpi-tile"
            style={{
              ["--kpi-accent" as string]: overThreshold
                ? "var(--color-danger-500)"
                : "var(--color-brand-500)",
            }}
          >
            <p className="text-label">Cost impact</p>
            <p className="tabular mt-1 text-2xl leading-tight font-semibold text-ink">
              {formatCurrency(totals.cost)}
            </p>
            <p className="mt-0.5 text-xs text-ink-muted">
              Alert threshold {formatCurrency(totals.threshold)}
            </p>
          </div>
        ) : (
          <div className="kpi-tile">
            <p className="text-label">Cost impact</p>
            <p className="mt-1 flex items-center gap-1.5 text-2xl leading-tight font-semibold text-ink-muted">
              <span aria-hidden="true">
                <IconInfo className="h-5 w-5" />
              </span>
              Hidden
            </p>
            <p className="mt-0.5 text-xs text-ink-muted">Cost data is hidden for your role</p>
          </div>
        )}

        <div className="kpi-tile">
          <p className="text-label">Top reason</p>
          {byReason.length > 0 ? (
            <>
              <p className="mt-1 truncate text-2xl leading-tight font-semibold text-ink">
                {byReason[0].reason}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                {byReason[0].events} event{byReason[0].events === 1 ? "" : "s"}
              </p>
            </>
          ) : (
            <p className="mt-1 text-2xl leading-tight font-semibold text-ink-muted">—</p>
          )}
        </div>
      </div>

      {overThreshold ? (
        <div className="flex items-center gap-2.5 rounded-lg bg-danger-50 px-4 py-3 text-[13px] text-danger-700 ring-1 ring-inset ring-danger-100">
          <IconWarning className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
          Waste cost in this period exceeds the {formatCurrency(totals.threshold)} alert
          threshold. Consider reviewing prep quantities and storage practice.
        </div>
      ) : null}

      {/* Filters */}
      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            label="Search waste events"
            placeholder="Search by ingredient, batch, staff member, or note…"
            className="lg:max-w-sm"
          />
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center lg:justify-end">
            <SelectInput
              value={period}
              onChange={(e) => setPeriod(e.target.value as Period)}
              aria-label="Filter by period"
              className="sm:w-44"
            >
              {(Object.keys(PERIOD_LABELS) as Period[]).map((p) => (
                <option key={p} value={p}>
                  {PERIOD_LABELS[p]}
                </option>
              ))}
            </SelectInput>
            <SelectInput
              value={reasonFilter}
              onChange={(e) => setReasonFilter(e.target.value as "all" | WasteReason)}
              aria-label="Filter by waste reason"
              className="sm:w-52"
            >
              <option value="all">All reasons</option>
              {WASTE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </SelectInput>
          </div>
        </div>
      </Card>

      {/* Breakdowns */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="By reason" description={showCosts ? "Cost share of recorded waste." : "Event counts by reason."} />
          {byReason.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-ink-muted sm:px-5">
              No waste recorded in this period.
            </div>
          ) : (
            <ul className="space-y-3 px-4 py-4 sm:px-5">
              {byReason.map((r) => (
                <li key={r.reason}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-[13px] text-ink">{r.reason}</span>
                    <span className="tabular shrink-0 text-[13px] font-medium text-ink-soft">
                      {showCosts ? formatCurrency(r.cost) : `${r.events} events`}
                    </span>
                  </div>
                  <div className="meter mt-1.5">
                    <div
                      className="meter-fill meter-danger"
                      style={{
                        width: `${showCosts ? Math.max((r.cost / maxReasonCost) * 100, 3) : 100}%`,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title="By ingredient"
            description={showCosts ? "Highest-cost ingredients wasted." : "Most frequently wasted ingredients."}
          />
          {byIngredient.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-ink-muted sm:px-5">
              No waste recorded in this period.
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {byIngredient.slice(0, 8).map((r) => (
                <li key={r.name} className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
                  <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{r.name}</span>
                  <span className="shrink-0 text-xs text-ink-muted">
                    {r.events} event{r.events === 1 ? "" : "s"}
                  </span>
                  {showCosts ? (
                    <span className="tabular w-24 shrink-0 text-right text-[13px] font-medium text-ink">
                      {formatCurrency(r.cost)}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Event ledger */}
      <Card>
        <CardHeader
          title="Waste events"
          description="Newest first. Each entry is immutable once written."
          icon={<IconFlame className="h-5 w-5" />}
        />

        {filtered.length === 0 ? (
          <EmptyState
            title="No waste events match these filters"
            description="Try a wider period, a different reason, or clear the search."
            icon={<IconFlame className="h-6 w-6" />}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  onClick={() => {
                    setQuery("");
                    setReasonFilter("all");
                    setPeriod("all");
                  }}
                >
                  Clear filters
                </Button>
                <Link
                  href="/movements?action=waste"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white shadow-raised transition-colors hover:bg-brand-800"
                >
                  <span aria-hidden="true">
                    <IconArrowDown className="h-4 w-4" />
                  </span>
                  Record waste
                </Link>
              </div>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[50rem]">
              <caption className="sr-only">Food waste events</caption>
              <thead>
                <tr>
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Ingredient
                  </th>
                  <th scope="col">
                    Quantity
                  </th>
                  <th scope="col">
                    Reason
                  </th>
                  {showCosts ? (
                    <th scope="col">
                      Cost
                    </th>
                  ) : null}
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    By · when
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, 50).map((m) => (
                  <tr key={m.id} className="row-interactive align-middle">
                    <td className="!pl-4 sm:!pl-5">
                      <p className="font-medium text-ink">{m.ingredientName}</p>
                      {m.batchReference ? (
                        <p className="mt-0.5 font-mono text-xs text-ink-muted">{m.batchReference}</p>
                      ) : (
                        <p className="mt-0.5 text-xs text-ink-muted">Unbatched</p>
                      )}
                    </td>
                    <td className="tabular text-ink-soft">
                      {formatQtyWithUnit(m.quantity, m.uom)}
                    </td>
                    <td >
                      {m.reason ? (
                        <Badge tone="danger">{m.reason}</Badge>
                      ) : (
                        <span className="text-xs text-ink-muted">—</span>
                      )}
                      {m.notes ? (
                        <p className="mt-1 max-w-52 truncate text-xs text-ink-muted" title={truncate(m.notes, 120)}>
                          {m.notes}
                        </p>
                      ) : null}
                    </td>
                    {showCosts ? (
                      <td className="tabular font-medium text-ink">
                        {formatCurrency(m.costImpact)}
                      </td>
                    ) : null}
                    <td className="!pl-4 sm:!pl-5">
                      <p className="text-ink-soft">{m.performedByName}</p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {formatDate(m.performedAt.slice(0, 10))}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="table-foot">
          <span>
            Showing {Math.min(filtered.length, 50)} of {filtered.length} waste event
            {filtered.length === 1 ? "" : "s"}
          </span>
          {filtered.length > 50 ? <span>Showing the 50 most recent</span> : null}
        </div>
      </Card>
    </div>
  );
}