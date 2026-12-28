"use client";

/**
 * Stock movements (FR-MOV-1..9).
 *
 * One screen handles all five movement types with type-specific validation:
 *   Receive  — creates a batch (FR-MOV-1)
 *   Consume  — picks a batch, FEFO suggested (FR-MOV-2)
 *   Waste    — reason required, optional batch, cost impact (FR-MOV-3/3a)
 *   Adjust   — signed delta with a reason of 5+ characters (FR-MOV-4)
 *   Transfer — two legs sharing a transfer_group_id (FR-MOV-5)
 *
 * The list below the form is the append-only movement ledger, filterable by
 * ingredient, batch, movement type, actor, and date range (FR-MOV-9).
 */

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";
import { useUrlSeed } from "@/lib/use-url-seed";

import { useSession } from "@/lib/session-provider";
import { can, type Permission } from "@/lib/permissions";
import {
  MOVEMENT_LABELS,
  MOVEMENT_TYPES,
  canViewCosts,
  type MovementType,
} from "@/lib/types";
import { formatCurrency, formatDateTime, formatQty, formatQtyWithUnit } from "@/lib/format";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  FilterChipGroup,
  PageHeader,
  SearchInput,
  SelectInput,
  SuccessBanner,
  TableSkeleton,
  cx,
} from "@/components/ui/primitives";
import {
  IconArrowLeftRight,
  IconArrowDown,
  IconFlame,
  IconLayers,
  IconScale,
  IconTruck,
} from "@/components/ui/icons";

import { MovementForm } from "./movement-form";
import { isLiveMode } from "@/lib/api-client";

type LedgerFilter = "all" | MovementType;

export function MovementsView() {
  return (
    <Suspense
      fallback={
        <Card>
          <TableSkeleton rows={8} cols={6} />
        </Card>
      }
    >
      <MovementsContent />
    </Suspense>
  );
}

function MovementsContent() {
  const {
    role,
    ingredients,
    suppliers,
    locations,
    batches,
    movements,
    users,
    purchaseOrders,
  } = useSession();

  const mounted = useMounted();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [query, setQuery] = useState("");
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>("all");
  const [actorFilter, setActorFilter] = useState("all");
  const [success, setSuccess] = useState<string | null>(null);

  // Deep link: /movements?action=waste&ingredient=<id>&batch=<id>
  // The action is validated against the known movement types — an unknown
  // value in the query string must not open a form.
  const urlAction = searchParams.get("action");
  const [formAction, setFormAction] = useUrlSeed<MovementType | null>(
    urlAction && (MOVEMENT_TYPES as readonly string[]).includes(urlAction)
      ? (urlAction as MovementType)
      : null,
    null,
  );

  const ledger = useMemo(() => {
    if (!mounted) return [];
    const ingredientById = new Map(ingredients.map((i) => [i.id, i]));
    const locationById = new Map(locations.map((l) => [l.id, l]));
    const supplierById = new Map(suppliers.map((s) => [s.id, s]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const batchById = new Map(batches.map((b) => [b.id, b]));
    const poById = new Map(purchaseOrders.map((p) => [p.id, p]));

    return movements.map((movement) => {
      const batch = movement.batchId ? batchById.get(movement.batchId) : undefined;
      const po = movement.purchaseOrderId ? poById.get(movement.purchaseOrderId) : undefined;
      return {
        ...movement,
        ingredientName: ingredientById.get(movement.ingredientId)?.name ?? "Unknown",
        batchReference: batch?.reference ?? null,
        performedByName: userById.get(movement.performedByUserId)?.name ?? "Unknown",
        fromLocationName: movement.fromLocationId
          ? locationById.get(movement.fromLocationId)?.name ?? null
          : null,
        toLocationName: movement.toLocationId
          ? locationById.get(movement.toLocationId)?.name ?? null
          : null,
        supplierName: movement.supplierId ? supplierById.get(movement.supplierId)?.name ?? null : null,
        poNumber: po?.poNumber ?? null,
      };
    });
  }, [mounted, movements, ingredients, locations, suppliers, users, batches, purchaseOrders]);

  const counts = useMemo(() => {
    const result: Record<LedgerFilter, number> = { all: ledger.length, receive: 0, consume: 0, waste: 0, adjust: 0, transfer: 0 };
    for (const m of ledger) result[m.movementType] += 1;
    return result;
  }, [ledger]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let result = ledger;

    if (ledgerFilter !== "all") {
      result = result.filter((m) => m.movementType === ledgerFilter);
    }
    if (actorFilter !== "all") {
      result = result.filter((m) => m.performedByUserId === actorFilter);
    }
    if (needle) {
      result = result.filter(
        (m) =>
          m.ingredientName.toLowerCase().includes(needle) ||
          (m.batchReference?.toLowerCase().includes(needle) ?? false) ||
          (m.notes?.toLowerCase().includes(needle) ?? false) ||
          (m.reason?.toLowerCase().includes(needle) ?? false),
      );
    }
    return result;
  }, [ledger, ledgerFilter, actorFilter, query]);

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={8} cols={6} />
      </Card>
    );
  }

  const showCosts = canViewCosts(role);

  /** Which movement types the current role may record (SRS §4.1 rows 19–22). */
  const allActions: Array<{
    type: MovementType;
    label: string;
    permission: Permission;
    icon: React.ReactNode;
  }> = [
    { type: "consume", label: "Consume", permission: "record_consumption", icon: <IconArrowDown className="h-4 w-4" /> },
    { type: "waste", label: "Waste", permission: "record_waste", icon: <IconFlame className="h-4 w-4" /> },
    { type: "receive", label: "Receive", permission: "receive_manual", icon: <IconTruck className="h-4 w-4" /> },
    { type: "adjust", label: "Adjust", permission: "manual_adjustment", icon: <IconScale className="h-4 w-4" /> },
    { type: "transfer", label: "Transfer", permission: "transfer_stock", icon: <IconArrowLeftRight className="h-4 w-4" /> },
  ];
  const availableActions = allActions.filter((a) => can(role, a.permission));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stock movements"
        description="Record receives, consumption, waste, adjustments, and transfers. Every entry is written to an append-only ledger."
        meta={
          <p className="text-[13px] text-ink-muted">
            <span className="font-medium text-ink-soft">{ledger.length} movement
              {ledger.length === 1 ? "" : "s"}</span> recorded · {filtered.length} shown below
          </p>
        }
        actions={
          availableActions.length > 0 ? (
            <Button
              variant="primary"
              icon={<IconArrowDown className="h-4 w-4" />}
              onClick={() => setFormAction(formAction ? null : (availableActions[0].type))}
            >
              Record movement
            </Button>
          ) : null
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {/* ------------------------------------------- Movement type tabs */}
      {availableActions.length > 0 ? (
        <div
          role="group"
          aria-label="Record a stock movement"
          className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5"
        >
          {availableActions.map((action) => {
            const active = formAction === action.type;
            return (
              <button
                key={action.type}
                type="button"
                onClick={() => setFormAction(active ? null : action.type)}
                aria-pressed={active}
                className={cx(
                  "inline-flex h-12 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-medium transition-colors",
                  active
                    ? "bg-brand-700 text-white shadow-raised"
                    : "bg-surface text-ink-soft ring-1 ring-inset ring-line-strong hover:bg-surface-muted hover:text-ink",
                )}
              >
                <span aria-hidden="true">{action.icon}</span>
                {action.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {success ? <SuccessBanner>{success}</SuccessBanner> : null}

      {/* --------------------------------------------------- Record form */}
      {formAction ? (
        <MovementForm
          type={formAction}
          ingredients={ingredients}
          suppliers={suppliers}
          locations={locations}
          batches={batches}
          initialIngredientId={searchParams.get("ingredient")}
          initialBatchId={searchParams.get("batch")}
          showCosts={showCosts}
          onCancel={() => {
            setFormAction(null);
            setSuccess(null);
            if (searchParams.get("action")) {
              router.replace("/movements");
            }
          }}
          onSuccess={(message) => {
            setSuccess(message);
            setFormAction(null);
            if (searchParams.get("action")) {
              router.replace("/movements");
            }
          }}
        />
      ) : null}

      {/* ---------------------------------------------- Ledger (history) */}
      <Card>
        <CardHeader
          title="Movement ledger"
          description="Append-only history. Entries cannot be edited or deleted."
          icon={<IconLayers className="h-5 w-5" />}
        />

        <div className="space-y-3 border-b border-line px-4 py-3.5 sm:px-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <SearchInput
              value={query}
              onValueChange={setQuery}
              label="Search movements"
              placeholder="Search by ingredient, batch, reason, or note…"
              className="lg:max-w-sm"
            />
            <div className="flex flex-1 items-center lg:justify-end">
              <SelectInput
                value={actorFilter}
                onChange={(e) => setActorFilter(e.target.value)}
                aria-label="Filter by staff member"
                className="sm:w-56"
              >
                <option value="all">All staff</option>
                {users
                  .filter((u) => u.isActive)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </SelectInput>
            </div>
          </div>

          <FilterChipGroup
            label="Filter by movement type"
            value={ledgerFilter}
            onChange={setLedgerFilter}
            options={[
              { value: "all", label: "All", count: counts.all },
              { value: "receive", label: "Receive", count: counts.receive },
              { value: "consume", label: "Consume", count: counts.consume },
              { value: "waste", label: "Waste", count: counts.waste },
              { value: "adjust", label: "Adjust", count: counts.adjust },
              { value: "transfer", label: "Transfer", count: counts.transfer },
            ]}
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title="No movements match these filters"
            description="Try a different movement type, staff member, or search term."
            icon={<IconLayers className="h-6 w-6" />}
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setLedgerFilter("all");
                  setActorFilter("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[54rem]">
              <caption className="sr-only">Stock movement ledger</caption>
              <thead>
                <tr>
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Type
                  </th>
                  <th scope="col">
                    Ingredient / batch
                  </th>
                  <th scope="col">
                    Quantity
                  </th>
                  <th scope="col">
                    Route
                  </th>
                  <th scope="col">
                    Reason
                  </th>
                  {showCosts ? (
                    <th scope="col">
                      Cost impact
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
                      <MovementBadge type={m.movementType} />
                    </td>
                    <td >
                      <p className="font-medium text-ink">{m.ingredientName}</p>
                      {m.batchReference ? (
                        <p className="mt-0.5 font-mono text-xs text-ink-muted">
                          {m.batchReference}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-xs text-ink-muted">No batch</p>
                      )}
                    </td>
                    <td className="tabular font-medium text-ink">
                      {m.movementType === "adjust"
                        ? `${m.quantity > 0 ? "+" : ""}${formatQty(m.quantity)}`
                        : formatQtyWithUnit(m.quantity, m.uom)}
                    </td>
                    <td className="text-ink-soft">
                      {m.movementType === "transfer" ? (
                        <span className="flex items-center gap-1.5 text-xs">
                          <span className="truncate">{m.fromLocationName ?? "—"}</span>
                          <IconArrowLeftRight
                            className="h-3.5 w-3.5 shrink-0 text-ink-muted"
                            aria-hidden="true"
                          />
                          <span className="truncate">{m.toLocationName ?? "—"}</span>
                        </span>
                      ) : m.movementType === "receive" && m.supplierName ? (
                        <span className="truncate text-xs">{m.supplierName}</span>
                      ) : (
                        <span className="text-xs text-ink-muted">—</span>
                      )}
                    </td>
                    <td >
                      {m.reason ? (
                        <Badge tone={m.movementType === "waste" ? "danger" : "neutral"}>
                          {m.reason}
                        </Badge>
                      ) : (
                        <span className="text-xs text-ink-muted">—</span>
                      )}
                      {m.notes ? (
                        <p className="mt-1 max-w-56 truncate text-xs text-ink-muted" title={m.notes}>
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
                        {formatDateTime(m.performedAt)}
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
            Showing {Math.min(filtered.length, 50)} of {filtered.length} movement
            {filtered.length === 1 ? "" : "s"}
          </span>
          {filtered.length > 50 ? (
            <span>Showing the 50 most recent — refine your filters to narrow the list</span>
          ) : null}
        </div>
      </Card>
    </div>
  );
}

/* --------------------------------------------------------- MovementBadge */

const MOVEMENT_TONES: Record<MovementType, { tone: "success" | "info" | "danger" | "warning" | "brand"; icon: React.ReactNode }> = {
  receive: { tone: "success", icon: <IconTruck className="h-3 w-3" /> },
  consume: { tone: "info", icon: <IconArrowDown className="h-3 w-3" /> },
  waste: { tone: "danger", icon: <IconFlame className="h-3 w-3" /> },
  adjust: { tone: "warning", icon: <IconScale className="h-3 w-3" /> },
  transfer: { tone: "brand", icon: <IconArrowLeftRight className="h-3 w-3" /> },
};

export function MovementBadge({ type }: { type: MovementType }) {
  const config = MOVEMENT_TONES[type];
  return (
    <Badge tone={config.tone} icon={config.icon}>
      {MOVEMENT_LABELS[type]}
    </Badge>
  );
}