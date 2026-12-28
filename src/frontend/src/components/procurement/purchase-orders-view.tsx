"use client";

/**
 * Purchase order list and lifecycle (FR-PO-1..4).
 *
 * Statuses move through the transition table in `PO_TRANSITIONS`; the action
 * buttons offered on each row are driven by that table intersected with the
 * current role's permissions (approve_po / submit_po / cancel_po / receive_manual).
 */

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";

import { useSession } from "@/lib/session-provider";
import { ApiError, inventoryApi, isLiveMode } from "@/lib/api-client";
import { requestLiveRefresh } from "@/lib/use-live-hydration";
import { can } from "@/lib/permissions";
import {
  PO_STATUS_LABELS,
  PO_TRANSITIONS,
  canViewCosts,
  type PoStatus,
  type PurchaseOrder,
} from "@/lib/types";
import { formatCurrency, formatDate, poStatusClasses } from "@/lib/format";
import {
  Button,
  Card,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  ErrorBanner,
  FilterChipGroup,
  PageHeader,
  SearchInput,
  SelectInput,
  SuccessBanner,
  TableSkeleton,
  cx,
} from "@/components/ui/primitives";
import {
  IconArrowRight,
  IconDocument,
  IconPlus,
  IconTruck,
  IconWarning,
} from "@/components/ui/icons";

type StatusFilter = "all" | "open" | PoStatus;

function poTotal(po: PurchaseOrder): number {
  return po.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
}

export function PurchaseOrdersView() {
  const { role, purchaseOrders, suppliers, ingredients, transitionPurchaseOrder, currentUser } = useSession();

  const mounted = useMounted();
  const { accessToken } = useSession();
  const router = useRouter();

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [supplierFilter, setSupplierFilter] = useState("all");
  const [success, setSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const supplierById = useMemo(
    () => new Map(suppliers.map((s) => [s.id, s])),
    [suppliers],
  );

  const rows = useMemo(() => {
    if (!mounted) return [];
    const today = new Date().toISOString().slice(0, 10);
    return purchaseOrders.map((po) => {
      const expected = po.expectedDeliveryDate;
      const isOpen = po.status !== "received" && po.status !== "cancelled";
      const isOverdue = isOpen && expected < today;
      const receivedUnits = po.lines.reduce((s, l) => s + l.receivedQuantity, 0);
      const orderedUnits = po.lines.reduce((s, l) => s + l.quantity, 0);
      return {
        po,
        supplierName: supplierById.get(po.supplierId)?.name ?? "Unknown",
        total: poTotal(po),
        isOverdue,
        isOpen,
        progress: orderedUnits > 0 ? receivedUnits / orderedUnits : 0,
      };
    });
  }, [mounted, purchaseOrders, supplierById]);

  const counts = useMemo(
    () => ({
      all: rows.length,
      open: rows.filter((r) => r.isOpen).length,
      draft: rows.filter((r) => r.po.status === "draft").length,
      approved: rows.filter((r) => r.po.status === "approved").length,
      submitted: rows.filter((r) => r.po.status === "submitted").length,
    }),
    [rows],
  );

  const overdueCount = useMemo(() => rows.filter((r) => r.isOverdue).length, [rows]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let result = rows;

    if (statusFilter === "open") result = result.filter((r) => r.isOpen);
    else if (statusFilter !== "all") {
      result = result.filter((r) => r.po.status === statusFilter);
    }
    if (supplierFilter !== "all") {
      result = result.filter((r) => r.po.supplierId === supplierFilter);
    }
    if (needle) {
      result = result.filter(
        (r) =>
          r.po.poNumber.toLowerCase().includes(needle) ||
          r.supplierName.toLowerCase().includes(needle) ||
          r.po.lines.some((l) =>
            (ingredients.find((i) => i.id === l.ingredientId)?.name ?? "")
              .toLowerCase()
              .includes(needle),
          ),
      );
    }
    return result;
  }, [rows, query, statusFilter, supplierFilter, ingredients]);

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={7} cols={6} />
      </Card>
    );
  }

  const showCosts = canViewCosts(role);
  const canCreate = can(role, "create_po");
  const canApprove = can(role, "approve_po");
  const canSubmit = can(role, "submit_po");
  const canCancel = can(role, "cancel_po");
  const canReceive = can(role, "receive_manual");

  /** Transitions this role may perform on this PO (FR-PO-3). */
  function transitionsFor(po: PurchaseOrder): PoStatus[] {
    return PO_TRANSITIONS[po.status].filter((next) => {
      if (next === "approved") return canApprove;
      if (next === "submitted") return canSubmit;
      if (next === "cancelled") return canCancel;
      if (next === "partially_received" || next === "received") return canReceive;
      return false;
    });
  }

  /**
   * Status transitions (FR-PO-3).
   *
   * In live mode the server owns the workflow: it re-reads the PO under a row
   * lock, checks the version and the target state, and rejects a transition
   * that the role is not allowed to make. So the call goes through the API and
   * the local store is not updated optimistically. Demo mode keeps the local
   * mutation.
   */
  async function applyTransition(po: PurchaseOrder, next: PoStatus) {
    if (!currentUser) return;

    if (isLiveMode && accessToken) {
      try {
        await inventoryApi.transitionPurchaseOrder(accessToken, po.id, next);
        // Re-read the POs so the list shows the state the server recorded.
        requestLiveRefresh();
        setSuccess(`${po.poNumber} moved to ${PO_STATUS_LABELS[next]}.`);
      } catch (caught) {
        if (caught instanceof ApiError) {
          setActionError(
            caught.isForbidden
              ? "Your role is not permitted to make this transition."
              : caught.isUnauthorized
                ? "Your session has expired. Sign in again."
                : caught.message,
          );
        } else {
          setActionError("The purchase order could not be updated. Please try again.");
        }
      }
      return;
    }

    transitionPurchaseOrder(po.id, next, currentUser.id);
    setSuccess(`${po.poNumber} moved to ${PO_STATUS_LABELS[next]}.`);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Purchase orders"
        description="Draft, approve, submit, and receive supplier orders. Status changes follow the approval workflow."
        meta={
          <p className="text-[13px] text-ink-muted">
            <span className="font-medium text-ink-soft">{counts.open} open</span> of {counts.all}{" "}
            purchase order{counts.all === 1 ? "" : "s"}
            {overdueCount > 0 ? (
              <>
                {" · "}
                <span className="font-medium text-danger-700">{overdueCount} overdue</span>
              </>
            ) : null}
          </p>
        }
        actions={
          canCreate ? (
            <Button variant="primary" icon={<IconPlus className="h-4 w-4" />} onClick={() => setSuccess("Draft purchase orders are created from a future release.")}>
              New PO
            </Button>
          ) : null
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}
      {success ? <SuccessBanner>{success}</SuccessBanner> : null}
      {actionError ? <ErrorBanner>{actionError}</ErrorBanner> : null}

      {/* ------------------------------------------------- Summary strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Open" value={counts.open} caption="Not yet received" />
        <StatTile
          label="Draft"
          value={counts.draft}
          caption="Awaiting approval"
          tone={counts.draft > 0 ? "brand" : undefined}
        />
        <StatTile
          label="Approved"
          value={counts.approved}
          caption="Ready to submit"
          tone={counts.approved > 0 ? "brand" : undefined}
        />
        <StatTile
          label="Overdue"
          value={overdueCount}
          caption="Past the expected date"
          tone={overdueCount > 0 ? "danger" : undefined}
        />
      </div>

      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            label="Search purchase orders"
            placeholder="Search by PO number, supplier, or ingredient…"
            className="lg:max-w-sm"
          />
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center lg:justify-end">
            <SelectInput
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              aria-label="Filter by supplier"
              className="sm:w-56"
            >
              <option value="all">All suppliers</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectInput>
          </div>
        </div>

        <div className="mt-3">
          <FilterChipGroup
            label="Filter by status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: "All", count: counts.all },
              { value: "open", label: "Open", count: counts.open },
              { value: "draft", label: "Draft", count: counts.draft },
              { value: "approved", label: "Approved", count: counts.approved },
              { value: "submitted", label: "Submitted", count: counts.submitted },
            ]}
          />
        </div>
      </Card>

      <Card>
        {filtered.length === 0 ? (
          <EmptyState
            title="No purchase orders match these filters"
            description="Try a different status, supplier, or search term."
            icon={<IconDocument className="h-6 w-6" />}
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setStatusFilter("all");
                  setSupplierFilter("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[58rem]">
              <caption className="sr-only">Purchase orders with status and totals</caption>
              <thead>
                <tr>
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    PO number
                  </th>
                  <th scope="col">
                    Supplier
                  </th>
                  <th scope="col">
                    Lines
                  </th>
                  <th scope="col">
                    Expected
                  </th>
                  <th scope="col">
                    Status
                  </th>
                  {showCosts ? (
                    <th scope="col">
                      Total
                    </th>
                  ) : null}
                  <th scope="col" className="!pr-4 text-right sm:!pr-5">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(({ po, supplierName, total, isOverdue, progress }) => {
                  const actions = transitionsFor(po);
                  return (
                    <tr key={po.id} className="row-interactive align-middle">
                      <td className="!pl-4 sm:!pl-5">
                        <button
                          type="button"
                          onClick={() => router.push(`/purchase-orders/${po.id}`)}
                          className="font-mono text-[13px] font-medium text-brand-700 hover:underline"
                        >
                          {po.poNumber}
                        </button>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          Created {formatDate(po.createdAt.slice(0, 10))}
                        </p>
                      </td>

                      <td >
                        <p className="truncate font-medium text-ink">{supplierName}</p>
                      </td>

                      <td >
                        <p className="tabular text-ink-soft">
                          {po.lines.length} item{po.lines.length === 1 ? "" : "s"}
                        </p>
                        {progress > 0 && progress < 1 ? (
                          <div className="meter mt-1.5 w-20">
                            <div
                              className="meter-fill meter-success"
                              style={{ width: `${Math.round(progress * 100)}%` }}
                            />
                          </div>
                        ) : null}
                      </td>

                      <td >
                        <p className={cx("text-ink-soft", isOverdue && "font-medium text-danger-700")}>
                          {formatDate(po.expectedDeliveryDate)}
                        </p>
                        {isOverdue ? (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-danger-600">
                            <IconWarning className="h-3.5 w-3.5" aria-hidden="true" />
                            Overdue
                          </p>
                        ) : null}
                      </td>

                      <td>
                        <span className={cx("pill", poStatusClasses(po.status))}>
                          {PO_STATUS_LABELS[po.status]}
                        </span>
                      </td>

                      {showCosts ? (
                        <td className="tabular font-medium text-ink">
                          {formatCurrency(total)}
                        </td>
                      ) : null}

                      <td className="!pl-4 text-right sm:!pl-5">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {actions.map((next) => (
                            <Button
                              key={next}
                              size="sm"
                              variant={next === "cancelled" ? "ghost" : "secondary"}
                              icon={next === "received" ? <IconTruck className="h-3.5 w-3.5" /> : undefined}
                              onClick={() => applyTransition(po, next)}
                            >
                              {next === "partially_received"
                                ? "Partial"
                                : next === "received"
                                  ? "Receive"
                                  : PO_STATUS_LABELS[next]}
                            </Button>
                          ))}
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<IconArrowRight className="h-3.5 w-3.5" />}
                            onClick={() => router.push(`/purchase-orders/${po.id}`)}
                          >
                            Open
                          </Button>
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
            Showing {filtered.length} of {rows.length} purchase order
            {rows.length === 1 ? "" : "s"}
          </span>
          {showCosts ? null : <span>Cost columns hidden for your role</span>}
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
  tone?: "brand" | "danger";
}) {
  const accent = tone
    ? {
        brand: "var(--color-brand-600)",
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