"use client";

/**
 * Supplier records (FR-INV-7).
 *
 * Lists suppliers with contact details, payment terms, and a derived view of
 * how much of the catalog they are preferred for. Editing is gated on
 * `create_supplier` / `edit_supplier` per SRS §4.1.
 */

import { useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";

import { useSession } from "@/lib/session-provider";
import { can } from "@/lib/permissions";
import { type Supplier } from "@/lib/types";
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
  SuccessBanner,
  TableSkeleton,
  cx,
} from "@/components/ui/primitives";
import {
  IconBuilding,
  IconCurrency,
  IconMail,
  IconMapPin,
  IconPhone,
  IconPlus,
  IconUsers,
} from "@/components/ui/icons";

import { SupplierDialog } from "./supplier-dialog";
import { isLiveMode } from "@/lib/api-client";

type StatusFilter = "all" | "active" | "inactive";

export function SuppliersView() {
  const { role, suppliers, ingredients, addSupplier, updateSupplier } = useSession();

  const mounted = useMounted();

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Preferred-supplier counts give each row a meaningful "used by" signal.
  const rows = useMemo(() => {
    if (!mounted) return [];
    return suppliers.map((supplier) => {
      const preferred = ingredients.filter(
        (i) => i.isActive && i.preferredSupplierId === supplier.id,
      );
      return {
        supplier,
        preferredCount: preferred.length,
        preferredNames: preferred.slice(0, 3).map((i) => i.name),
        hasMorePreferred: preferred.length > 3,
      };
    });
  }, [mounted, suppliers, ingredients]);

  const counts = useMemo(
    () => ({
      all: rows.length,
      active: rows.filter((r) => r.supplier.isActive).length,
      inactive: rows.filter((r) => !r.supplier.isActive).length,
    }),
    [rows],
  );

  /** How many ingredients point at a preferred supplier at all. */
  const preferredIngredientCount = useMemo(
    () => rows.reduce((sum, r) => sum + r.preferredCount, 0),
    [rows],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let result = rows;

    if (statusFilter === "active") result = result.filter((r) => r.supplier.isActive);
    if (statusFilter === "inactive") result = result.filter((r) => !r.supplier.isActive);

    if (needle) {
      result = result.filter(
        (r) =>
          r.supplier.name.toLowerCase().includes(needle) ||
          r.supplier.contactPerson.toLowerCase().includes(needle) ||
          r.supplier.email.toLowerCase().includes(needle) ||
          r.supplier.address.toLowerCase().includes(needle),
      );
    }
    return result;
  }, [rows, query, statusFilter]);

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={6} cols={5} />
      </Card>
    );
  }

  const canCreate = can(role, "create_supplier");
  const canEdit = can(role, "edit_supplier");

  function openCreate() {
    setEditing(null);
    setSuccess(null);
    setDialogOpen(true);
  }

  function openEdit(supplier: Supplier) {
    setEditing(supplier);
    setSuccess(null);
    setDialogOpen(true);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Suppliers"
        description="Supplier contacts and payment terms. Ingredients can be linked as preferred source."
        meta={
          <p className="text-[13px] text-ink-muted">
            <span className="font-medium text-ink-soft">{counts.active} active</span> of{" "}
            {counts.all} supplier{counts.all === 1 ? "" : "s"} ·{" "}
            {preferredIngredientCount} ingredient{preferredIngredientCount === 1 ? "" : "s"}{" "}
            linked as preferred
          </p>
        }
        actions={
          canCreate ? (
            <Button variant="primary" icon={<IconPlus className="h-4 w-4" />} onClick={openCreate}>
              New supplier
            </Button>
          ) : null
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}
      {success ? <SuccessBanner>{success}</SuccessBanner> : null}

      {/* ------------------------------------------------- Summary strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile label="Suppliers" value={counts.all} caption="In the directory" />
        <StatTile
          label="Active"
          value={counts.active}
          caption="Available for new orders"
          tone={counts.active > 0 ? "success" : undefined}
        />
        <StatTile
          label="Preferred links"
          value={preferredIngredientCount}
          caption="Ingredients with a preferred source"
        />
      </div>

      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            label="Search suppliers"
            placeholder="Search by name, contact, email, or address…"
            className="lg:max-w-sm"
          />
          <div className="flex flex-1 lg:justify-end">
            <FilterChipGroup
              label="Filter by status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: "all", label: "All", count: counts.all },
                { value: "active", label: "Active", count: counts.active },
                { value: "inactive", label: "Inactive", count: counts.inactive },
              ]}
            />
          </div>
        </div>
      </Card>

      <Card>
        {filtered.length === 0 ? (
          <EmptyState
            title="No suppliers match these filters"
            description="Try a different search term or status filter."
            icon={<IconBuilding className="h-6 w-6" />}
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setStatusFilter("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[54rem]">
              <caption className="sr-only">Suppliers with contact details and payment terms</caption>
              <thead>
                <tr>
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Supplier
                  </th>
                  <th scope="col">
                    Contact
                  </th>
                  <th scope="col">
                    Address
                  </th>
                  <th scope="col">
                    Payment terms
                  </th>
                  <th scope="col">
                    Preferred for
                  </th>
                  {canEdit ? (
                    <th scope="col" className="!pr-4 text-right sm:!pr-5">
                      Actions
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {filtered.map(({ supplier, preferredCount, preferredNames, hasMorePreferred }) => (
                  <tr key={supplier.id} className="row-interactive align-middle">
                    <td className="!pl-4 sm:!pl-5">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={cx(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                            supplier.isActive
                              ? "bg-brand-50 text-brand-700"
                              : "bg-surface-sunken text-ink-muted",
                          )}
                        >
                          <IconBuilding className="h-4.5 w-4.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink">{supplier.name}</p>
                          <p className="mt-0.5">
                            {supplier.isActive ? (
                              <Badge tone="success">Active</Badge>
                            ) : (
                              <Badge tone="neutral">Inactive</Badge>
                            )}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td >
                      {supplier.contactPerson ? (
                        <>
                          <p className="text-ink-soft">{supplier.contactPerson}</p>
                          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-muted">
                            <IconMail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{supplier.email}</span>
                          </p>
                          {supplier.phone ? (
                            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-muted">
                              <IconPhone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span className="tabular">{supplier.phone}</span>
                            </p>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-sm text-ink-muted">Not set</span>
                      )}
                    </td>

                    <td >
                      {supplier.address ? (
                        <span className="flex items-start gap-1.5 text-ink-soft">
                          <IconMapPin
                            className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted"
                            aria-hidden="true"
                          />
                          <span className="text-[13px]">{supplier.address}</span>
                        </span>
                      ) : (
                        <span className="text-sm text-ink-muted">—</span>
                      )}
                    </td>

                    <td >
                      {supplier.paymentTerms ? (
                        <span className="inline-flex items-center gap-1.5 text-ink-soft">
                          <IconCurrency
                            className="h-4 w-4 shrink-0 text-ink-muted"
                            aria-hidden="true"
                          />
                          {supplier.paymentTerms}
                        </span>
                      ) : (
                        <span className="text-sm text-ink-muted">—</span>
                      )}
                    </td>

                    <td >
                      {preferredCount > 0 ? (
                        <>
                          <p className="inline-flex items-center gap-1.5 text-ink-soft">
                            <IconUsers className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                            <span className="tabular font-medium">{preferredCount}</span>
                            <span className="text-xs text-ink-muted">
                              ingredient{preferredCount === 1 ? "" : "s"}
                            </span>
                          </p>
                          <p className="mt-0.5 truncate text-xs text-ink-muted">
                            {preferredNames.join(", ")}
                            {hasMorePreferred ? "…" : ""}
                          </p>
                        </>
                      ) : (
                        <span className="text-sm text-ink-muted">Not preferred</span>
                      )}
                    </td>

                    {canEdit ? (
                      <td className="!pl-4 text-right sm:!pl-5">
                        <Button size="sm" variant="ghost" onClick={() => openEdit(supplier)}>
                          Edit
                        </Button>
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
            Showing {filtered.length} of {rows.length} supplier{rows.length === 1 ? "" : "s"}
          </span>
          <span>{counts.inactive} inactive</span>
        </div>
      </Card>

      <SupplierDialog
        open={dialogOpen}
        supplier={editing}
        onClose={() => setDialogOpen(false)}
        onSave={(data) => {
          if (editing) {
            updateSupplier(editing.id, data);
            setSuccess(`${data.name} updated.`);
          } else {
            addSupplier({ ...data, isActive: true } as Supplier);
            setSuccess(`${data.name} added.`);
          }
          setDialogOpen(false);
        }}
      />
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
  tone?: "success";
}) {
  const accent = tone
    ? { success: "var(--color-success-500)" }[tone]
    : "var(--color-brand-500)";

  return (
    <div className="kpi-tile" style={{ ["--kpi-accent" as string]: accent }}>
      <p className="text-label">{label}</p>
      <p className="tabular mt-1 text-2xl leading-tight font-semibold text-ink">{value}</p>
      <p className="mt-0.5 text-xs text-ink-muted">{caption}</p>
    </div>
  );
}