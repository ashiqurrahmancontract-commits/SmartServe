"use client";

/**
 * Batch and expiry tracking (FR-BATCH-1..6).
 *
 * Batches are listed in FEFO order — expiry date ascending with NULLs last,
 * falling back to received-date ascending (FIFO) for items with no expiry
 * (FR-BATCH-6). FEFO is exposed here rather than enforced at write time;
 * enforcement is a v2 parking-lot item.
 */

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";
import { useUrlSeed } from "@/lib/use-url-seed";

import { useSession } from "@/lib/session-provider";
import { can } from "@/lib/permissions";
import { canViewCosts, type BatchView } from "@/lib/types";
import {
  batchStatusClasses,
  formatCurrency,
  formatDate,
  formatQty,
  formatQtyWithUnit,
} from "@/lib/format";
import {
  Badge,
  Button,
  Card,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  FilterChipGroup,
  PageHeader,
  SearchInput,
  SelectInput,
  TableSkeleton,
  cx,
} from "@/components/ui/primitives";
import {
  IconArrowLeftRight,
  IconBox,
  IconFlame,
  IconLayers,
  IconMapPin,
  IconWarning,
} from "@/components/ui/icons";

import { ExpiryBadge, daysUntilDate } from "./expiry-badge";
import { isLiveMode } from "@/lib/api-client";

type StatusFilter = "all" | "open" | "expiring" | "expired" | "depleted";

export function BatchesView() {
  return (
    <Suspense fallback={<Card><TableSkeleton rows={8} cols={6} /></Card>}>
      <BatchesContent />
    </Suspense>
  );
}

function BatchesContent() {
  const { role, ingredients, suppliers, locations, batches } = useSession();

  const mounted = useMounted();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [query, setQuery] = useState("");

  // Deep link support: /batches?ingredient=<id> and /batches?filter=expiring
  const [ingredientFilter, setIngredientFilter] = useUrlSeed<string>(
    searchParams.get("ingredient"),
    "all",
  );
  const [statusFilter, setStatusFilter] = useUrlSeed<StatusFilter>(
    searchParams.get("filter") === "expiring" ? "expiring" : null,
    "all",
  );
  const [locationFilter, setLocationFilter] = useState("all");

  const rows = useMemo<BatchView[]>(() => {
    if (!mounted) return [];
    const ingredientById = new Map(ingredients.map((i) => [i.id, i]));
    const supplierById = new Map(suppliers.map((s) => [s.id, s]));
    const locationById = new Map(locations.map((l) => [l.id, l]));

    return batches
      .map((batch) => ({
        ...batch,
        ingredientName: ingredientById.get(batch.ingredientId)?.name ?? "Unknown",
        supplierName: batch.supplierId ? supplierById.get(batch.supplierId)?.name ?? null : null,
        locationName: locationById.get(batch.locationId)?.name ?? "Unknown",
      }))
      // FR-BATCH-6: FEFO with FIFO fallback for items with no expiry.
      .sort((a, b) => {
        if (a.expiryDate && b.expiryDate) {
          const byExpiry = a.expiryDate.localeCompare(b.expiryDate);
          if (byExpiry !== 0) return byExpiry;
          return a.receivedDate.localeCompare(b.receivedDate);
        }
        if (a.expiryDate) return -1; // NULLS LAST
        if (b.expiryDate) return 1;
        return a.receivedDate.localeCompare(b.receivedDate);
      });
  }, [mounted, batches, ingredients, suppliers, locations]);

  const enriched = useMemo(
    () =>
      rows.map((batch) => {
        const ingredient = ingredients.find((i) => i.id === batch.ingredientId);
        const leadDays = ingredient?.expiryAlertLeadDays ?? 0;
        const days = daysUntilDate(batch.expiryDate);
        return {
          ...batch,
          leadDays,
          daysToExpiry: days,
          isExpiring: days !== null && days >= 0 && days <= leadDays,
        };
      }),
    [rows, ingredients],
  );

  const counts = useMemo(
    () => ({
      all: enriched.length,
      open: enriched.filter((r) => r.status === "open").length,
      expiring: enriched.filter((r) => r.isExpiring).length,
      expired: enriched.filter((r) => r.status === "expired").length,
      depleted: enriched.filter((r) => r.status === "depleted").length,
    }),
    [enriched],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let result = enriched;

    if (needle) {
      result = result.filter(
        (r) =>
          r.ingredientName.toLowerCase().includes(needle) ||
          r.reference.toLowerCase().includes(needle) ||
          (r.supplierLotNumber?.toLowerCase().includes(needle) ?? false) ||
          (r.supplierName?.toLowerCase().includes(needle) ?? false),
      );
    }

    switch (statusFilter) {
      case "open":
        result = result.filter((r) => r.status === "open");
        break;
      case "expiring":
        result = result.filter((r) => r.isExpiring);
        break;
      case "expired":
        result = result.filter((r) => r.status === "expired");
        break;
      case "depleted":
        result = result.filter((r) => r.status === "depleted");
        break;
    }

    if (ingredientFilter !== "all") {
      result = result.filter((r) => r.ingredientId === ingredientFilter);
    }
    if (locationFilter !== "all") {
      result = result.filter((r) => r.locationId === locationFilter);
    }

    return result;
  }, [enriched, query, statusFilter, ingredientFilter, locationFilter]);

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={8} cols={6} />
      </Card>
    );
  }

  const showCosts = canViewCosts(role);
  const canWaste = can(role, "record_waste");
  const canConsume = can(role, "record_consumption");
  const canTransfer = can(role, "transfer_stock");
  const canAdjust = can(role, "manual_adjustment");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Batches"
        description="Batch and expiry tracking in FEFO order — first-expiring stock appears first."
        meta={
          <p className="flex items-center gap-1.5 text-xs text-ink-muted">
            <IconLayers className="h-3.5 w-3.5" />
            Batches without an expiry date sort last, oldest received first.
          </p>
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {/* ------------------------------------------------- Summary strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Batches" value={counts.all} caption="Total tracked" />
        <StatTile
          label="Open"
          value={counts.open}
          caption="Stock still available"
          tone={counts.open > 0 ? "brand" : undefined}
        />
        <StatTile
          label="Expiring soon"
          value={counts.expiring}
          caption="Inside the alert window"
          tone={counts.expiring > 0 ? "warning" : undefined}
        />
        <StatTile
          label="Expired"
          value={counts.expired}
          caption="Still holding stock"
          tone={counts.expired > 0 ? "danger" : undefined}
        />
      </div>

      {/* Toolbar */}
      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            label="Search batches"
            placeholder="Search by ingredient, batch ID, or lot number…"
            className="lg:max-w-sm"
          />
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center lg:justify-end">
            <SelectInput
              value={ingredientFilter}
              onChange={(e) => setIngredientFilter(e.target.value)}
              aria-label="Filter by ingredient"
              className="sm:w-52"
            >
              <option value="all">All ingredients</option>
              {ingredients
                .filter((i) => i.isActive)
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
            </SelectInput>
            <SelectInput
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              aria-label="Filter by location"
              className="sm:w-48"
            >
              <option value="all">All locations</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </SelectInput>
          </div>
        </div>

        <div className="mt-3">
          <FilterChipGroup
            label="Filter by batch status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: "All", count: counts.all },
              { value: "open", label: "Open", count: counts.open },
              { value: "expiring", label: "Expiring soon", count: counts.expiring },
              { value: "expired", label: "Expired", count: counts.expired },
              { value: "depleted", label: "Depleted", count: counts.depleted },
            ]}
          />
        </div>
      </Card>

      {/* Table */}
      <Card>
        {filtered.length === 0 ? (
          <EmptyState
            title="No batches match these filters"
            description="Adjust the search or filters, or receive stock to create a new batch."
            icon={<IconLayers className="h-6 w-6" />}
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setStatusFilter("all");
                  setIngredientFilter("all");
                  setLocationFilter("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[56rem]">
              <caption className="sr-only">
                Batches with lot number, location, quantity, and expiry
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Batch
                  </th>
                  <th scope="col">
                    Ingredient
                  </th>
                  <th scope="col">
                    Remaining
                  </th>
                  <th scope="col">
                    Received
                  </th>
                  <th scope="col">
                    Location
                  </th>
                  <th scope="col">
                    Expiry
                  </th>
                  {showCosts ? (
                    <th scope="col">
                      Value
                    </th>
                  ) : null}
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((batch) => {
                  const consumedRatio =
                    batch.quantityReceived > 0
                      ? 1 - batch.quantityRemaining / batch.quantityReceived
                      : 0;

                  return (
                    <tr key={batch.id} className="row-interactive align-middle">
                      <td className="!pl-4 sm:!pl-5">
                        <p className="font-mono text-[13px] font-medium text-ink">
                          {batch.reference}
                        </p>
                        {batch.supplierLotNumber ? (
                          <p className="mt-0.5 font-mono text-xs text-ink-muted">
                            Lot {batch.supplierLotNumber}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-xs text-ink-muted">No lot number</p>
                        )}
                      </td>

                      <td >
                        <p className="font-medium text-ink">{batch.ingredientName}</p>
                        {batch.supplierName ? (
                          <p className="mt-0.5 truncate text-xs text-ink-muted">
                            {batch.supplierName}
                          </p>
                        ) : null}
                      </td>

                      <td >
                        <div className="flex items-center gap-2">
                          <span
                            className={cx(
                              "tabular font-semibold",
                              batch.status === "expired"
                                ? "text-danger-700"
                                : batch.status === "depleted"
                                  ? "text-ink-muted"
                                  : "text-ink",
                            )}
                          >
                            {formatQtyWithUnit(batch.quantityRemaining, batch.uom)}
                          </span>
                          <span className={cx("pill", batchStatusClasses(batch.status))}>
                            {batch.status}
                          </span>
                        </div>
                        <div className="meter mt-1.5 w-24" role="presentation">
                          <div
                            className="meter-fill meter-brand"
                            style={{ width: `${Math.max((1 - consumedRatio) * 100, 3)}%` }}
                          />
                        </div>
                        <p className="mt-1 text-[11px] text-ink-muted">
                          of {formatQty(batch.quantityReceived)} {batch.uom} received
                        </p>
                      </td>

                      <td className="text-ink-soft">
                        {formatDate(batch.receivedDate)}
                      </td>

                      <td >
                        <span className="flex items-center gap-1.5 text-ink-soft">
                          <IconMapPin className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                          {batch.locationName}
                        </span>
                      </td>

                      <td >
                        <ExpiryBadge
                          expiryDate={batch.expiryDate}
                          leadDays={batch.leadDays}
                        />
                      </td>

                      {showCosts ? (
                        <td className="tabular font-medium text-ink">
                          {formatCurrency(
                            Math.round(batch.quantityRemaining * batch.costPerUnit * 100) / 100,
                          )}
                          <p className="text-xs font-normal text-ink-muted">
                            {formatCurrency(batch.costPerUnit)}/{batch.uom}
                          </p>
                        </td>
                      ) : null}

                      <td className="!pl-4 sm:!pl-5">
                        <div className="flex flex-wrap items-center gap-1">
                          {canWaste && batch.quantityRemaining > 0 ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<IconFlame className="h-3.5 w-3.5" />}
                              onClick={() =>
                                router.push(
                                  `/movements?action=waste&ingredient=${batch.ingredientId}&batch=${batch.id}`,
                                )
                              }
                            >
                              Waste
                            </Button>
                          ) : null}
                          {canConsume && batch.quantityRemaining > 0 ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                router.push(
                                  `/movements?action=consume&ingredient=${batch.ingredientId}&batch=${batch.id}`,
                                )
                              }
                            >
                              Consume
                            </Button>
                          ) : null}
                          {canTransfer && batch.quantityRemaining > 0 ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<IconArrowLeftRight className="h-3.5 w-3.5" />}
                              onClick={() =>
                                router.push(
                                  `/movements?action=transfer&ingredient=${batch.ingredientId}&batch=${batch.id}`,
                                )
                              }
                            >
                              Transfer
                            </Button>
                          ) : null}
                          {canAdjust && batch.quantityRemaining > 0 ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                router.push(
                                  `/movements?action=adjust&ingredient=${batch.ingredientId}&batch=${batch.id}`,
                                )
                              }
                            >
                              Adjust
                            </Button>
                          ) : null}
                          {!canWaste && !canConsume && !canTransfer && !canAdjust ? (
                            <span className="text-xs text-ink-muted">Read-only</span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="table-foot">
          <span>
            Showing {filtered.length} of {enriched.length} batch
            {enriched.length === 1 ? "" : "es"}
          </span>
          {counts.expired > 0 ? (
            <Badge tone="danger" icon={<IconWarning className="h-3 w-3" />}>
              {counts.expired} expired batch{counts.expired === 1 ? "" : "es"} still holding stock
            </Badge>
          ) : null}
        </div>
      </Card>

      {/* FEFO explainer */}
      <Card className="p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
            <IconBox className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-sm font-medium text-ink">How FEFO ordering works here</p>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
              Batches are sorted by expiry date ascending, with batches that have no expiry date
              placed last and ordered oldest-received first. Staff choose the batch when recording
              consumption or waste — SmartServe suggests the soonest-to-expire batch first but does
              not force it.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------- sub-parts */

/**
 * A small figure tile: the number leads, the caption explains it.
 *
 * The `tone` colours the tile's leading edge only — the number always stays
 * in ink, so the row reads as figures first and signal second.
 */
function StatTile({
  label,
  value,
  caption,
  tone,
}: {
  label: string;
  value: number;
  caption: string;
  tone?: "brand" | "warning" | "danger";
}) {
  const accent = tone
    ? {
        brand: "var(--color-brand-600)",
        warning: "var(--color-warning-500)",
        danger: "var(--color-danger-500)",
      }[tone]
    : "var(--color-brand-500)";

  return (
    <div className="kpi-tile" style={{ ["--kpi-accent" as string]: accent }}>
      <p className="text-label">{label}</p>
      <p className="tabular mt-1 text-2xl leading-tight font-semibold text-ink">{value}</p>
      <p className="mt-0.5 text-xs text-ink-muted">{caption}</p>
    </div>
  );
}

