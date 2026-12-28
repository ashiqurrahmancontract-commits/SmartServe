"use client";

/**
 * Storage locations administration (SRS §4.1 rows 14–16, FR-LOC-1).
 *
 * Shows how many non-depleted batches live at each location and the total
 * remaining quantity. Cost columns are not relevant here; the "type" column
 * is the short label that downstream movement flows expect.
 */

import { useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";

import { useSession } from "@/lib/session-provider";
import { can } from "@/lib/permissions";
import { nextId } from "@/lib/session-store";
import type { StorageLocation } from "@/lib/types";
import { formatQtyWithUnit } from "@/lib/format";
import {
  Badge,
  Button,
  Card,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  PageHeader,
  SearchInput,
  TableSkeleton,
} from "@/components/ui/primitives";
import {
  IconCheck,
  IconEdit,
  IconLock,
  IconMapPin,
  IconPlus,
} from "@/components/ui/icons";

import { LocationDialog } from "./location-dialog";
import { isLiveMode } from "@/lib/api-client";

type StatusFilter = "all" | "active" | "inactive";

interface LocationRow {
  location: StorageLocation;
  openBatchCount: number;
  totalQuantity: number;
  /** First uom we encounter for the "X held" cell; mixed uoms render as "mixed". */
  uom: string | null;
  mixedUom: boolean;
}

export function LocationsView() {
  const { role, locations, batches, addLocation, updateLocation } = useSession();

  const mounted = useMounted();

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<StorageLocation | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = useMemo<LocationRow[]>(() => {
    if (!mounted) return [];

    return locations.map((location) => {
      const open = batches.filter(
        (b) => b.locationId === location.id && b.status !== "depleted",
      );
      const total = Math.round(open.reduce((s, b) => s + b.quantityRemaining, 0) * 1000) / 1000;

      const uomSet = new Set(open.map((b) => b.uom));
      return {
        location,
        openBatchCount: open.length,
        totalQuantity: total,
        uom: open[0]?.uom ?? null,
        mixedUom: uomSet.size > 1,
      };
    });
  }, [mounted, locations, batches]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return rows.filter((row) => {
      if (needle) {
        const haystack = `${row.location.name} ${row.location.type}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      if (status === "active" && !row.location.isActive) return false;
      if (status === "inactive" && row.location.isActive) return false;
      return true;
    });
  }, [rows, query, status]);

  const stats = useMemo(
    () => ({
      active: rows.filter((r) => r.location.isActive).length,
      holding: rows.filter((r) => r.openBatchCount > 0).length,
      openBatches: rows.reduce((s, r) => s + r.openBatchCount, 0),
    }),
    [rows],
  );

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={6} cols={4} />
      </Card>
    );
  }

  const canCreate = can(role, "create_location");
  const canEdit = can(role, "edit_location");
  const canDeactivate = can(role, "deactivate_location");

  function openCreate() {
    setEditing(null);
    setNotice(null);
    setDialogOpen(true);
  }

  function openEdit(location: StorageLocation) {
    setEditing(location);
    setNotice(null);
    setDialogOpen(true);
  }

  function toggleActive(location: StorageLocation) {
    if (!canDeactivate) return;
    updateLocation(location.id, { isActive: !location.isActive });
    setNotice(
      location.isActive
        ? `${location.name} is now inactive and cannot receive new stock.`
        : `${location.name} is active again.`,
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Storage locations"
        description="Where stock lives. Inactive locations stay in history but cannot receive new batches."
        meta={
          <p className="text-[13px] text-ink-muted">
            <span className="font-medium text-ink-soft">{stats.active} active</span> of {rows.length}{" "}
            location{rows.length === 1 ? "" : "s"} · {stats.holding} currently holding stock
          </p>
        }
        actions={
          canCreate ? (
            <Button
              variant="primary"
              icon={<IconPlus className="h-4 w-4" />}
              onClick={openCreate}
            >
              New location
            </Button>
          ) : null
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {/* ------------------------------------------------- Summary strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile
          label="Locations"
          value={rows.length}
          caption={stats.active ? `${stats.active} active` : "None active"}
        />
        <StatTile
          label="Holding stock"
          value={stats.holding}
          caption={`${stats.openBatches} open batches`}
        />
        <StatTile
          label="Inactive"
          value={rows.length - stats.active}
          caption="Cannot receive new stock"
        />
      </div>

      {/* ------------------------------------------------- Filter toolbar */}
      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            label="Search locations"
            placeholder="Search by name or type…"
            className="lg:max-w-sm"
          />
          <div className="flex flex-1 justify-end">
            <label className="sr-only" htmlFor="locations-status">
              Filter by status
            </label>
            <select
              id="locations-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as StatusFilter)}
              className="h-11 cursor-pointer rounded-lg bg-surface px-3 text-sm text-ink ring-1 ring-inset ring-line-strong hover:bg-surface-muted focus:ring-2 focus:ring-brand-600 focus:outline-none"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>
      </Card>

      <Card>
        {filtered.length === 0 ? (
          <EmptyState
            title="No locations match these filters"
            description="Try a different search term or status."
            icon={<IconMapPin className="h-6 w-6" />}
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setStatus("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[44rem]">
              <caption className="sr-only">
                Storage locations with type, active status, and currently held stock
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Name
                  </th>
                  <th scope="col">
                    Type
                  </th>
                  <th scope="col">
                    Status
                  </th>
                  <th scope="col">
                    Batches
                  </th>
                  <th scope="col">
                    Quantity held
                  </th>
                  {canEdit || canDeactivate ? (
                    <th scope="col" className="!pr-4 text-right sm:!pr-5">
                      Actions
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.location.id} className="row-interactive align-middle">
                    <td className="!pl-4 sm:!pl-5">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700"
                        >
                          <IconMapPin className="h-4 w-4" />
                        </span>
                        <p className="font-medium text-ink">{row.location.name}</p>
                      </div>
                    </td>

                    <td className="text-ink-soft">
                      <span className="capitalize">{row.location.type || "—"}</span>
                    </td>

                    <td>
                      {row.location.isActive ? (
                        <Badge
                          tone="success"
                          icon={<IconCheck className="h-3 w-3" />}
                        >
                          Active
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Inactive</Badge>
                      )}
                    </td>

                    <td className="tabular text-ink-soft">
                      {row.openBatchCount}
                      <span className="ml-1 text-xs text-ink-muted">open</span>
                    </td>

                    <td className="tabular font-medium text-ink">
                      {row.totalQuantity > 0 && row.uom ? (
                        <>
                          {row.mixedUom ? "mixed" : formatQtyWithUnit(row.totalQuantity, row.uom)}
                        </>
                      ) : (
                        <span className="font-normal text-ink-muted">None</span>
                      )}
                    </td>

                    {canEdit || canDeactivate ? (
                      <td className="!pl-4 text-right sm:!pl-5">
                        <div className="flex items-center justify-end gap-1">
                          {canEdit ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<IconEdit className="h-3.5 w-3.5" />}
                              onClick={() => openEdit(row.location)}
                            >
                              Edit
                            </Button>
                          ) : null}
                          {canDeactivate ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={
                                row.location.isActive ? (
                                  <IconLock className="h-3.5 w-3.5" />
                                ) : (
                                  <IconCheck className="h-3.5 w-3.5" />
                                )
                              }
                              onClick={() => toggleActive(row.location)}
                            >
                              {row.location.isActive ? "Deactivate" : "Reactivate"}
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
            Showing {filtered.length} of {rows.length} location{rows.length === 1 ? "" : "s"}
          </span>
          <span>{stats.holding} currently hold stock</span>
        </div>
      </Card>

      {notice ? (
        <p
          role="status"
          className="rounded-lg bg-success-50 px-3.5 py-2.5 text-[13px] text-success-800 ring-1 ring-inset ring-success-100"
        >
          {notice}
        </p>
      ) : null}

      <LocationDialog
        open={dialogOpen}
        location={editing}
        onClose={() => setDialogOpen(false)}
        onSave={(data) => {
          if (data.id) {
            updateLocation(data.id, {
              name: data.name,
              type: data.type,
              isActive: data.isActive,
            });
            setNotice(`${data.name} has been updated.`);
          } else {
            addLocation({
              id: nextId("loc"),
              name: data.name,
              type: data.type,
              isActive: data.isActive,
            });
            setNotice(`${data.name} has been added.`);
          }
          setDialogOpen(false);
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------ sub-parts */

/** A small figure tile: the number leads, the caption explains it. */
function StatTile({
  label,
  value,
  caption,
}: {
  label: string;
  value: number;
  caption: string;
}) {
  return (
    <div className="kpi-tile">
      <p className="text-label">{label}</p>
      <p className="tabular mt-1 text-2xl leading-tight font-semibold text-ink">{value}</p>
      <p className="mt-0.5 text-xs text-ink-muted">{caption}</p>
    </div>
  );
}
