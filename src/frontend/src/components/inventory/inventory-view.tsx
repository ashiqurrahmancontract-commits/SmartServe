"use client";

/**
 * Ingredient catalog and stock status (FR-INV-1, FR-INV-2, FR-RPT-4).
 *
 * Shows per-ingredient stock aggregated across open batches, the low-stock
 * threshold, the expiry alert lead time, cost per unit, and the preferred
 * supplier. Cost columns are hidden for Kitchen Staff and Storekeeper
 * (SRS §4.1 rows 27–28, FE-6).
 */

import Link from "next/link";
import { useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";

import { useSession } from "@/lib/session-provider";
import { can } from "@/lib/permissions";
import { canViewCosts, type Ingredient } from "@/lib/types";
import { formatCurrency, formatQtyWithUnit } from "@/lib/format";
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
  IconBox,
  IconCurrency,
  IconLayers,
  IconPlus,
  IconTruck,
  IconWarning,
} from "@/components/ui/icons";

import { IngredientDialog } from "./ingredient-dialog";
import { ExpiryBadge } from "./expiry-badge";
import { isLiveMode } from "@/lib/api-client";

type StockFilter = "all" | "low-stock" | "expiring" | "healthy";
type SortKey = "name" | "stock" | "threshold" | "expiry";

export function InventoryView() {
  const { role, ingredients, batches, suppliers, locations, addIngredient, updateIngredient } =
    useSession();

  const mounted = useMounted();

  const [query, setQuery] = useState("");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const [category, setCategory] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Ingredient | null>(null);

  const rows = useMemo(() => {
    if (!mounted) return [];

    const supplierById = new Map(suppliers.map((s) => [s.id, s]));
    const locationById = new Map(locations.map((l) => [l.id, l]));

    return ingredients
      .filter((i) => i.isActive)
      .map((ingredient) => {
        const open = batches.filter(
          (b) => b.ingredientId === ingredient.id && b.status !== "depleted",
        );
        const total = Math.round(
          open.reduce((s, b) => s + b.quantityRemaining, 0) * 1000,
        ) / 1000;

        const openWithExpiry = open
          .filter((b) => b.expiryDate !== null)
          .sort((a, b) => (a.expiryDate ?? "").localeCompare(b.expiryDate ?? ""));
        const nearest = openWithExpiry[0];

        const perLocation = locations
          .map((location) => ({
            locationName: location.name,
            quantity: Math.round(
              open
                .filter((b) => b.locationId === location.id)
                .reduce((s, b) => s + b.quantityRemaining, 0) * 1000,
            ) / 1000,
          }))
          .filter((entry) => entry.quantity > 0);

        return {
          ingredient,
          total,
          isLow: total <= ingredient.lowStockThreshold,
          openBatchCount: open.length,
          nearestExpiry: nearest?.expiryDate ?? null,
          nearestBatchRef: nearest?.reference ?? null,
          nearestLocation: nearest ? (locationById.get(nearest.locationId)?.name ?? null) : null,
          isExpiring:
            nearest?.expiryDate !== null &&
            nearest?.expiryDate !== undefined &&
            daysUntil(nearest.expiryDate) <= ingredient.expiryAlertLeadDays,
          preferredSupplierName: ingredient.preferredSupplierId
            ? supplierById.get(ingredient.preferredSupplierId)?.name ?? null
            : null,
          perLocation,
        };
      });
  }, [mounted, ingredients, batches, suppliers, locations]);

  const categories = useMemo(
    () => [...new Set(ingredients.filter((i) => i.isActive).map((i) => i.category))].sort(),
    [ingredients],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();

    let result = rows;
    if (needle) {
      result = result.filter(
        (r) =>
          r.ingredient.name.toLowerCase().includes(needle) ||
          r.ingredient.category.toLowerCase().includes(needle) ||
          (r.preferredSupplierName?.toLowerCase().includes(needle) ?? false),
      );
    }

    switch (stockFilter) {
      case "low-stock":
        result = result.filter((r) => r.isLow);
        break;
      case "expiring":
        result = result.filter((r) => r.isExpiring);
        break;
      case "healthy":
        result = result.filter((r) => !r.isLow && !r.isExpiring);
        break;
    }

    if (category !== "all") {
      result = result.filter((r) => r.ingredient.category === category);
    }

    const sorted = [...result];
    switch (sortKey) {
      case "name":
        sorted.sort((a, b) => a.ingredient.name.localeCompare(b.ingredient.name));
        break;
      case "stock":
        sorted.sort((a, b) => a.total - b.total);
        break;
      case "threshold":
        sorted.sort(
          (a, b) =>
            a.total / (a.ingredient.lowStockThreshold || 1) -
            b.total / (b.ingredient.lowStockThreshold || 1),
        );
        break;
      case "expiry":
        sorted.sort((a, b) => (a.nearestExpiry ?? "9999").localeCompare(b.nearestExpiry ?? "9999"));
        break;
    }
    return sorted;
  }, [rows, query, stockFilter, category, sortKey]);

  const counts = useMemo(
    () => ({
      all: rows.length,
      low: rows.filter((r) => r.isLow).length,
      expiring: rows.filter((r) => r.isExpiring).length,
      healthy: rows.filter((r) => !r.isLow && !r.isExpiring).length,
    }),
    [rows],
  );

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={8} cols={5} />
      </Card>
    );
  }

  const showCosts = canViewCosts(role);
  const canEdit = can(role, "edit_ingredient");
  const canCreate = can(role, "create_ingredient");
  const canSetThresholds = can(role, "edit_ingredient_thresholds");

  function openCreate() {
    setEditing(null);
    setDialogOpen(true);
  }

  function openEdit(ingredient: Ingredient) {
    setEditing(ingredient);
    setDialogOpen(true);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ingredients"
        description="Catalog with live stock levels, low-stock thresholds, and expiry alert windows."
        actions={
          canCreate ? (
            <Button
              variant="primary"
              icon={<IconPlus className="h-4 w-4" />}
              onClick={openCreate}
            >
              New ingredient
            </Button>
          ) : null
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {/* ------------------------------------------------- Summary strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Ingredients"
          value={counts.all}
          caption="Active in the catalog"
        />
        <StatTile
          label="Low stock"
          value={counts.low}
          caption="At or below threshold"
          tone={counts.low > 0 ? "danger" : undefined}
        />
        <StatTile
          label="Expiring soon"
          value={counts.expiring}
          caption="Inside the alert window"
          tone={counts.expiring > 0 ? "warning" : undefined}
        />
        <StatTile
          label="Healthy"
          value={counts.healthy}
          caption="Stocked and in date"
          tone={counts.healthy > 0 ? "success" : undefined}
        />
      </div>

      {/* ------------------------------------------------- Filter toolbar */}
      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            label="Search ingredients"
            placeholder="Search by name, category, or supplier…"
            className="lg:max-w-sm"
          />
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center lg:justify-end">
            <SelectInput
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Filter by category"
              className="sm:w-48"
            >
              <option value="all">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </SelectInput>

            <SelectInput
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              aria-label="Sort ingredients"
              className="sm:w-52"
            >
              <option value="name">Sort: Name</option>
              <option value="stock">Sort: Stock (lowest)</option>
              <option value="threshold">Sort: Below threshold</option>
              <option value="expiry">Sort: Nearest expiry</option>
            </SelectInput>
          </div>
        </div>

        <div className="mt-3">
          <FilterChipGroup
            label="Filter by stock status"
            value={stockFilter}
            onChange={setStockFilter}
            options={[
              { value: "all", label: "All", count: counts.all },
              { value: "low-stock", label: "Low stock", count: counts.low },
              { value: "expiring", label: "Expiring soon", count: counts.expiring },
              { value: "healthy", label: "Healthy", count: counts.healthy },
            ]}
          />
        </div>
      </Card>

      {/* ------------------------------------------------ Inventory table */}
      <Card>
        {filtered.length === 0 ? (
          <EmptyState
            title="No ingredients match these filters"
            description="Try clearing the search box or selecting a different stock status."
            icon={<IconBox className="h-6 w-6" />}
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setStockFilter("all");
                  setCategory("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[52rem]">
              <caption className="sr-only">
                Ingredients with stock levels, thresholds, and expiry status
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Ingredient
                  </th>
                  <th scope="col">
                    In stock
                  </th>
                  <th scope="col">
                    Threshold
                  </th>
                  <th scope="col">
                    Batches
                  </th>
                  <th scope="col">
                    Nearest expiry
                  </th>
                  {showCosts ? (
                    <th scope="col">
                      Cost / unit
                    </th>
                  ) : null}
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Supplier
                  </th>
                  {canEdit || canSetThresholds ? (
                    <th scope="col" className="!pr-4 text-right sm:!pr-5">
                      Actions
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.ingredient.id} className="row-interactive align-middle">
                    <td className="!pl-4 sm:!pl-5">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={cx(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                            row.isLow
                              ? "bg-danger-50 text-danger-600"
                              : row.isExpiring
                                ? "bg-warning-50 text-warning-600"
                                : "bg-brand-50 text-brand-700",
                          )}
                        >
                          <IconBox className="h-4.5 w-4.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink">{row.ingredient.name}</p>
                          <p className="truncate text-xs text-ink-muted">
                            {row.ingredient.category} · per {row.ingredient.uom}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td >
                      <div className="flex items-center gap-2">
                        <span
                          className={cx(
                            "tabular font-semibold",
                            row.isLow ? "text-danger-700" : "text-ink",
                          )}
                        >
                          {formatQtyWithUnit(row.total, row.ingredient.uom)}
                        </span>
                        {row.isLow ? (
                          <Badge tone="danger" icon={<IconWarning className="h-3 w-3" />}>
                            Low
                          </Badge>
                        ) : null}
                      </div>
                      <StockBar
                        total={row.total}
                        threshold={row.ingredient.lowStockThreshold}
                      />
                    </td>

                    <td className="tabular text-ink-soft">
                      {formatQtyWithUnit(
                        row.ingredient.lowStockThreshold,
                        row.ingredient.uom,
                      )}
                      <p className="text-xs text-ink-muted">
                        alert {row.ingredient.expiryAlertLeadDays}d before
                      </p>
                    </td>

                    <td >
                      <Link
                        href={`/batches?ingredient=${row.ingredient.id}`}
                        className="inline-flex items-center gap-1.5 text-ink-soft hover:text-brand-700 hover:underline"
                      >
                        <IconLayers className="h-4 w-4" aria-hidden="true" />
                        <span className="tabular">{row.openBatchCount}</span>
                        <span className="text-xs text-ink-muted">open</span>
                      </Link>
                      {row.perLocation.length > 0 ? (
                        <p className="mt-0.5 truncate text-xs text-ink-muted">
                          {row.perLocation.map((p) => p.locationName).join(", ")}
                        </p>
                      ) : null}
                    </td>

                    <td >
                      {row.nearestExpiry ? (
                        <>
                          <ExpiryBadge
                            expiryDate={row.nearestExpiry}
                            leadDays={row.ingredient.expiryAlertLeadDays}
                          />
                          {row.nearestBatchRef ? (
                            <p className="mt-1 font-mono text-xs text-ink-muted">
                              {row.nearestBatchRef}
                              {row.nearestLocation ? ` · ${row.nearestLocation}` : ""}
                            </p>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-sm text-ink-muted">No expiry</span>
                      )}
                    </td>

                    {showCosts ? (
                      <td className="tabular font-medium text-ink">
                        {formatCurrency(row.ingredient.costPerUnit)}
                        <p className="text-xs font-normal text-ink-muted">per {row.ingredient.uom}</p>
                      </td>
                    ) : null}

                    <td className="!pl-4 sm:!pl-5">
                      {row.preferredSupplierName ? (
                        <span className="flex items-center gap-1.5 text-ink-soft">
                          <IconTruck className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                          <span className="truncate">{row.preferredSupplierName}</span>
                        </span>
                      ) : (
                        <span className="text-sm text-ink-muted">Not set</span>
                      )}
                    </td>

                    {canEdit || canSetThresholds ? (
                      <td className="!pl-4 text-right sm:!pl-5">
                        <div className="flex items-center justify-end gap-1">
                          {canEdit ? (
                            <Button size="sm" variant="ghost" onClick={() => openEdit(row.ingredient)}>
                              Edit
                            </Button>
                          ) : null}
                          {canSetThresholds ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<IconCurrency className="h-3.5 w-3.5" />}
                              onClick={() => openEdit(row.ingredient)}
                            >
                              Thresholds
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="table-foot">
          <span>
            Showing {filtered.length} of {rows.length} active ingredient
            {rows.length === 1 ? "" : "s"}
          </span>
          {showCosts ? null : <span>Cost columns hidden for your role</span>}
        </div>
      </Card>

      <IngredientDialog
        open={dialogOpen}
        ingredient={editing}
        suppliers={suppliers}
        onClose={() => setDialogOpen(false)}
        onSave={(data) => {
          if (editing) updateIngredient(editing.id, data);
          else addIngredient(data as Ingredient);
          setDialogOpen(false);
        }}
        canEditThresholds={canSetThresholds}
      />
    </div>
  );
}

/* ---------------------------------------------------------- sub-parts */

/**
 * A small figure tile: the number leads, the caption explains it.
 *
 * The `tone` argument colours the tile's leading edge only — the number
 * itself always stays in ink, so the row reads as figures first and signal
 * second.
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
  tone?: "danger" | "warning" | "success";
}) {
  const accent = tone
    ? {
        danger: "var(--color-danger-500)",
        warning: "var(--color-warning-500)",
        success: "var(--color-success-500)",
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

function StockBar({ total, threshold }: { total: number; threshold: number }) {
  // Bar is scaled to 2× threshold so "full" reads as comfortably stocked,
  // and the threshold sits at the halfway mark.
  const ceiling = threshold > 0 ? threshold * 2 : 1;
  const ratio = Math.max(0, Math.min(total / ceiling, 1));
  const low = total <= threshold;

  return (
    <div className="meter mt-1.5 max-w-28" role="presentation">
      <div
        className={cx("meter-fill", low ? "meter-danger" : "meter-success")}
        style={{ width: `${Math.max(ratio * 100, total > 0 ? 6 : 0)}%` }}
      />
    </div>
  );
}

function daysUntil(isoDate: string): number {
  const target = new Date(`${isoDate}T00:00:00`).getTime();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target - today.getTime()) / 86_400_000);
}

