"use client";

/**
 * Purchase order detail (FR-PO-2, FR-PO-5..8).
 *
 * Line-level view with received progress per line, expected delivery, and the
 * approval trail (created by / approved by / submitted at).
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
} from "@/lib/types";
import { formatCurrency, formatDate, formatDateTime, formatQtyWithUnit, poStatusClasses } from "@/lib/format";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  ErrorBanner,
  PageHeader,
  SuccessBanner,
  cx,
} from "@/components/ui/primitives";
import {
  IconArrowLeft,
  IconCheck,
  IconDocument,
  IconTruck,
  IconWarning,
} from "@/components/ui/icons";

export function PoDetailView({ poId }: { poId: string }) {
  const { role, purchaseOrders, suppliers, ingredients, users, transitionPurchaseOrder, currentUser } =
    useSession();
  const { accessToken } = useSession();

  const mounted = useMounted();
  const router = useRouter();

  const [success, setSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const po = useMemo(
    () => purchaseOrders.find((p) => p.id === poId),
    [purchaseOrders, poId],
  );

  const supplier = useMemo(
    () => (po ? suppliers.find((s) => s.id === po.supplierId) : undefined),
    [po, suppliers],
  );

  const userName = useMemo(
    () => (id: string | null | undefined) => (id ? (users.find((u) => u.id === id)?.name ?? "—") : "—"),
    [users],
  );

  if (!mounted) {
    return (
      <Card>
        <div className="px-5 py-6 text-sm text-ink-muted">Loading purchase order…</div>
      </Card>
    );
  }

  if (!role || !po) {
    return (
      <EmptyState
        title="Purchase order not found"
        description="This order may have been removed, or the link is out of date."
        icon={<IconDocument className="h-6 w-6" />}
        action={<Button onClick={() => router.push("/purchase-orders")}>Back to purchase orders</Button>}
      />
    );
  }

  const showCosts = canViewCosts(role);
  const canApprove = can(role, "approve_po");
  const canSubmit = can(role, "submit_po");
  const canCancel = can(role, "cancel_po");
  const canReceive = can(role, "receive_manual");

  const actions = PO_TRANSITIONS[po.status].filter((next) => {
    if (next === "approved") return canApprove;
    if (next === "submitted") return canSubmit;
    if (next === "cancelled") return canCancel;
    if (next === "partially_received" || next === "received") return canReceive;
    return false;
  });

  const total = po.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  const isOpen = po.status !== "received" && po.status !== "cancelled";
  const isOverdue = isOpen && po.expectedDeliveryDate < new Date().toISOString().slice(0, 10);

  /** Receipt progress across all lines — the same figure the list view shows. */
  const receivedUnits = po.lines.reduce((s, l) => s + l.receivedQuantity, 0);
  const orderedUnits = po.lines.reduce((s, l) => s + l.quantity, 0);
  const receivedPct = orderedUnits > 0 ? receivedUnits / orderedUnits : 0;

  /**
   * Status transitions (FR-PO-3).
   *
   * In live mode the server owns the workflow: it re-reads the PO under a row
   * lock, checks the version and the target state, and rejects a transition
   * the role is not allowed to make. So the call goes through the API and the
   * local store is not updated optimistically. Demo mode keeps the local
   * mutation.
   */
  async function applyTransition(next: PoStatus) {
    if (!currentUser || !po) return;

    if (isLiveMode && accessToken) {
      try {
        await inventoryApi.transitionPurchaseOrder(accessToken, po.id, next);
        // Re-read the POs so the detail view shows the state the server recorded.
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
        title={po.poNumber}
        description={`Purchase order for ${supplier?.name ?? "Unknown supplier"}.`}
        meta={
          <div className="flex flex-wrap items-center gap-2">
            <span className={cx("pill", poStatusClasses(po.status))}>
              {PO_STATUS_LABELS[po.status]}
            </span>
            <span className="text-[13px] text-ink-muted">
              Expected {formatDate(po.expectedDeliveryDate)}
            </span>
            {isOverdue ? (
              <span className="inline-flex items-center gap-1 text-[13px] font-medium text-danger-700">
                <IconWarning className="h-3.5 w-3.5" aria-hidden="true" />
                Overdue
              </span>
            ) : null}
          </div>
        }
        actions={
          <Button
            variant="secondary"
            icon={<IconArrowLeft className="h-4 w-4" />}
            onClick={() => router.push("/purchase-orders")}
          >
            Back
          </Button>
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}
      {success ? <SuccessBanner>{success}</SuccessBanner> : null}
      {actionError ? <ErrorBanner>{actionError}</ErrorBanner> : null}

      {isOverdue ? (
        <div className="flex items-center gap-2.5 rounded-lg bg-danger-50 px-4 py-3 text-[13px] text-danger-800 ring-1 ring-inset ring-danger-100">
          <IconWarning className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
          This order is past its expected delivery date and is still open. Chase the supplier or
          update the expected date before it is received.
        </div>
      ) : null}

      {/* --------------------------------------------- Order summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Status"
          value={PO_STATUS_LABELS[po.status]}
          caption={`${po.lines.length} line item${po.lines.length === 1 ? "" : "s"}`}
          tone={isOverdue ? "danger" : "brand"}
        />
        <StatTile
          label="Supplier"
          value={supplier?.name ?? "—"}
          caption={supplier?.paymentTerms ?? "No payment terms"}
        />
        <StatTile
          label="Order total"
          value={showCosts ? formatCurrency(total) : "Hidden"}
          caption={showCosts ? "Excluding tax" : "Hidden for your role"}
        />
        <StatTile
          label="Received"
          value={`${Math.round(receivedPct * 100)}%`}
          caption={`${receivedUnits} of ${orderedUnits} units`}
          tone={receivedPct >= 1 ? "success" : undefined}
        />
      </div>

      {/* Status + summary */}
      <Card>
        <CardHeader
          title="Order summary"
          icon={<IconDocument className="h-5 w-5" />}
          description={`Expected ${formatDate(po.expectedDeliveryDate)}`}
        />
        <div className="grid grid-cols-2 gap-4 px-4 py-4 sm:grid-cols-4 sm:px-5">
          <div>
            <p className="text-label">Status</p>
            <p className="mt-1">
              <span className={cx("pill", poStatusClasses(po.status))}>
                {PO_STATUS_LABELS[po.status]}
              </span>
            </p>
          </div>
          <div>
            <p className="text-label">Supplier</p>
            <p className="mt-1 truncate text-sm font-medium text-ink">
              {supplier?.name ?? "—"}
            </p>
          </div>
          <div>
            <p className="text-label">Created by</p>
            <p className="mt-1 truncate text-sm font-medium text-ink">{userName(po.createdByUserId)}</p>
          </div>
          <div>
            <p className="text-label">
              {showCosts ? "Order total" : "Total"}
            </p>
            <p className="tabular mt-1 text-sm font-medium text-ink">
              {showCosts ? formatCurrency(total) : "Hidden"}
            </p>
          </div>
        </div>

        {po.notes ? (
          <div className="border-t border-line px-4 py-4 sm:px-5">
            <p className="text-label">Notes</p>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{po.notes}</p>
          </div>
        ) : null}

        {actions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface-muted px-4 py-3.5 sm:px-5">
            {actions.map((next) => (
              <Button
                key={next}
                variant={next === "cancelled" ? "ghost" : "primary"}
                icon={
                  next === "received" || next === "partially_received" ? (
                    <IconTruck className="h-4 w-4" />
                  ) : next === "approved" ? (
                    <IconCheck className="h-4 w-4" />
                  ) : undefined
                }
                onClick={() => void applyTransition(next)}
              >
                {next === "partially_received"
                  ? "Mark partially received"
                  : next === "received"
                    ? "Mark received"
                    : PO_STATUS_LABELS[next]}
              </Button>
            ))}
          </div>
        ) : null}
      </Card>

      {/* Line items */}
      <Card>
        <CardHeader title="Line items" description={`${po.lines.length} item${po.lines.length === 1 ? "" : "s"} on this order.`} />
        <div className="overflow-x-auto">
          <table className="data-table min-w-[42rem]">
            <caption className="sr-only">Purchase order line items with received progress</caption>
            <thead>
              <tr>
                <th scope="col" className="!pr-4 sm:!pr-5">
                  Ingredient
                </th>
                <th scope="col">
                  Ordered
                </th>
                <th scope="col">
                  Received
                </th>
                {showCosts ? (
                  <>
                    <th scope="col">
                      Unit price
                    </th>
                    <th scope="col">
                      Line total
                    </th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {po.lines.map((line) => {
                const ingredient = ingredients.find((i) => i.id === line.ingredientId);
                const fullyReceived = line.receivedQuantity >= line.quantity;
                const pct = line.quantity > 0 ? line.receivedQuantity / line.quantity : 0;
                return (
                  <tr key={line.id} className="align-middle">
                    <td className="!pl-4 sm:!pl-5">
                      <p className="font-medium text-ink">{ingredient?.name ?? "Unknown"}</p>
                      <p className="mt-0.5 text-xs text-ink-muted">{ingredient?.category ?? "—"}</p>
                    </td>
                    <td className="tabular text-ink-soft">
                      {formatQtyWithUnit(line.quantity, line.uom)}
                    </td>
                    <td >
                      <div className="flex items-center gap-2">
                        <span className="tabular text-ink-soft">
                          {formatQtyWithUnit(line.receivedQuantity, line.uom)}
                        </span>
                        {fullyReceived ? (
                          <Badge tone="success">Complete</Badge>
                        ) : line.receivedQuantity > 0 ? (
                          <Badge tone="info">Partial</Badge>
                        ) : null}
                      </div>
                      <div className="meter mt-1.5 w-24">
                        <div
                          className={cx(
                            "meter-fill",
                            fullyReceived ? "meter-success" : "meter-brand",
                          )}
                          style={{ width: `${Math.max(Math.round(pct * 100), 3)}%` }}
                        />
                      </div>
                    </td>
                    {showCosts ? (
                      <>
                        <td className="tabular text-ink-soft">
                          {formatCurrency(line.unitPrice)}
                        </td>
                        <td className="tabular font-medium text-ink">
                          {formatCurrency(line.quantity * line.unitPrice)}
                        </td>
                      </>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
            {showCosts ? (
              <tfoot>
                <tr className="border-t border-line bg-surface-muted">
                  <td className="font-semibold text-ink sm:px-5" colSpan={3}>
                    Order total
                  </td>
                  <td  />
                  <td className="tabular text-sm font-bold text-ink">
                    {formatCurrency(total)}
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </Card>

      {/* Approval trail */}
      <Card>
        <CardHeader title="Approval trail" description="Who did what, and when." />
        <ol className="space-y-4 px-4 py-4 sm:px-5">
          <li className="flex items-start gap-3">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700">
              <IconDocument className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm text-ink">
                <span className="font-medium">Drafted</span> by {userName(po.createdByUserId)}
              </p>
              <p className="text-xs text-ink-muted">{formatDateTime(po.createdAt)}</p>
            </div>
          </li>
          {po.approvedAt ? (
            <li className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-success-50 text-success-700">
                <IconCheck className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm text-ink">
                  <span className="font-medium">Approved</span> by {userName(po.approvedByUserId)}
                </p>
                <p className="text-xs text-ink-muted">{formatDateTime(po.approvedAt)}</p>
              </div>
            </li>
          ) : null}
          {po.submittedAt ? (
            <li className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-info-50 text-info-700">
                <IconTruck className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm text-ink">
                  <span className="font-medium">Sent to supplier</span>
                </p>
                <p className="text-xs text-ink-muted">{formatDateTime(po.submittedAt)}</p>
              </div>
            </li>
          ) : null}
        </ol>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------- sub-parts */

/**
 * A summary tile.
 *
 * Unlike the numeric tiles on the list screens, this one carries text as
 * well as figures (a status name, a supplier name), so the value is
 * rendered as a clamped line rather than a bare numeral. The `tone`
 * colours the tile's leading edge only.
 */
function StatTile({
  label,
  value,
  caption,
  tone,
}: {
  label: string;
  value: string;
  caption: string;
  tone?: "brand" | "danger" | "success";
}) {
  const accent = tone
    ? {
        brand: "var(--color-brand-600)",
        danger: "var(--color-danger-500)",
        success: "var(--color-success-500)",
      }[tone]
    : "var(--color-brand-500)";

  return (
    <div className="kpi-tile" style={{ ["--kpi-accent" as string]: accent }}>
      <p className="text-label">{label}</p>
      <p className="mt-1 truncate text-lg leading-tight font-semibold text-ink">{value}</p>
      <p className="mt-0.5 truncate text-xs text-ink-muted">{caption}</p>
    </div>
  );
}