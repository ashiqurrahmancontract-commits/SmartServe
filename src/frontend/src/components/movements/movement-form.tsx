"use client";

/**
 * Record-a-stock-movement form for all five movement types.
 *
 * Type-specific validation mirrors the API contract:
 *  - Receive  (FR-MOV-1): supplier mandatory (US-S2), creates a batch,
 *    expiry must not precede the received date (FR-BATCH-5).
 *  - Consume  (FR-MOV-2): quantity must not exceed the batch remaining (FR-MOV-6).
 *  - Waste    (FR-MOV-3): reason required; batch optional — when omitted the
 *    quantity is spread across open batches in FEFO order (FR-MOV-3a).
 *  - Adjust   (FR-MOV-4): signed delta plus a reason of at least 5 characters.
 *  - Transfer (FR-MOV-5): from/to locations must differ.
 */

import { useMemo, useState } from "react";

import { useSession } from "@/lib/session-provider";
import { allocateAcrossBatchesFefo, nextId } from "@/lib/session-store";
import { ApiError, inventoryApi, isLiveMode } from "@/lib/api-client";
import { requestLiveRefresh } from "@/lib/use-live-hydration";
import {
  MOVEMENT_LABELS,
  WASTE_REASONS,
  type Batch,
  type Ingredient,
  type MovementType,
  type StockMovement,
  type StorageLocation,
  type Supplier,
  type WasteReason,
} from "@/lib/types";
import { formatCurrency, formatQty, formatQtyWithUnit } from "@/lib/format";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorBanner,
  Field,
  SelectInput,
  TextArea,
  TextInput,
  cx,
} from "@/components/ui/primitives";
import {
  IconArrowLeftRight,
  IconArrowDown,
  IconFlame,
  IconLayers,
  IconScale,
  IconTruck,
  IconWarning,
} from "@/components/ui/icons";

type Errors = Record<string, string>;

const TYPE_ICONS: Record<MovementType, React.ReactNode> = {
  receive: <IconTruck className="h-5 w-5" />,
  consume: <IconArrowDown className="h-5 w-5" />,
  waste: <IconFlame className="h-5 w-5" />,
  adjust: <IconScale className="h-5 w-5" />,
  transfer: <IconArrowLeftRight className="h-5 w-5" />,
};

export function MovementForm({
  type,
  ingredients,
  suppliers,
  locations,
  batches,
  initialIngredientId,
  initialBatchId,
  showCosts,
  onCancel,
  onSuccess,
}: {
  type: MovementType;
  ingredients: Ingredient[];
  suppliers: Supplier[];
  locations: StorageLocation[];
  batches: Batch[];
  initialIngredientId: string | null;
  initialBatchId: string | null;
  showCosts: boolean;
  onCancel: () => void;
  onSuccess: (message: string) => void;
}) {
  const { currentUser, recordMovement, receiveBatch, accessToken } = useSession();

  const activeIngredients = useMemo(() => ingredients.filter((i) => i.isActive), [ingredients]);
  const activeLocations = useMemo(() => locations.filter((l) => l.isActive), [locations]);
  const activeSuppliers = useMemo(() => suppliers.filter((s) => s.isActive), [suppliers]);

  /* ------------------------------------------------------ form state */
  const [ingredientId, setIngredientId] = useState(initialIngredientId ?? "");
  const [batchId, setBatchId] = useState(initialBatchId ?? "");
  const [quantity, setQuantity] = useState("");
  const [wasteReason, setWasteReason] = useState<WasteReason>("Spoiled");
  const [adjustDirection, setAdjustDirection] = useState<"increase" | "decrease">("decrease");
  const [adjustReason, setAdjustReason] = useState("");
  const [fromLocationId, setFromLocationId] = useState("");
  const [toLocationId, setToLocationId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [receivedDate, setReceivedDate] = useState(todayIso());
  const [expiryDate, setExpiryDate] = useState("");
  const [lotNumber, setLotNumber] = useState("");
  const [costPerUnit, setCostPerUnit] = useState("");
  const [notes, setNotes] = useState("");

  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectedIngredient = activeIngredients.find((i) => i.id === ingredientId) ?? null;

  /**
   * Changing the ingredient invalidates the chosen batch, so the batch is
   * cleared HERE — in the handler that caused the change — rather than in an
   * effect that watches `ingredientId`. React's guidance is to reset
   * dependent state in the event handler; an effect does it one render too
   * late and forces a cascading render.
   */
  function chooseIngredient(nextIngredientId: string) {
    setIngredientId(nextIngredientId);
    setBatchId("");
  }

  /* ------------------------------------------- FEFO-ordered batch list */
  const openBatches = useMemo(() => {
    if (!ingredientId) return [];
    return batches
      .filter((b) => b.ingredientId === ingredientId && b.quantityRemaining > 0)
      .sort((a, b) => {
        if (a.expiryDate && b.expiryDate) {
          const byExpiry = a.expiryDate.localeCompare(b.expiryDate);
          if (byExpiry !== 0) return byExpiry;
          return a.receivedDate.localeCompare(b.receivedDate);
        }
        if (a.expiryDate) return -1;
        if (b.expiryDate) return 1;
        return a.receivedDate.localeCompare(b.receivedDate);
      });
  }, [batches, ingredientId]);

  const selectedBatch = openBatches.find((b) => b.id === batchId) ?? null;

  /**
   * Transfer source is the batch's current location.
   *
   * The state holds the user's explicit choice; while they have not made
   * one, the batch's location is used. That makes the default a *derived*
   * value rather than copied into state by an effect, so changing the batch
   * updates the source automatically and no cascading render is needed.
   */
  const effectiveFromLocationId = fromLocationId || (selectedBatch?.locationId ?? "");

  /**
   * The receive cost defaults to the ingredient's cost per unit.
   *
   * As above, the state holds only an explicit override; the ingredient's
   * cost is used until the user types something.
   */
  const effectiveCostPerUnit =
    costPerUnit || (selectedIngredient ? String(selectedIngredient.costPerUnit) : "");

  const needsIngredient = type !== "transfer" || true; // all types need an ingredient

  /* ------------------------------------------------------ validation */
  function validate(): Errors {
    const e: Errors = {};

    if (!ingredientId) {
      e.ingredientId = "Select an ingredient.";
    }

    const qty = Number(quantity);
    if (quantity.trim() === "") {
      e.quantity = "Enter a quantity.";
    } else if (Number.isNaN(qty) || qty <= 0) {
      e.quantity = "Quantity must be greater than zero.";
    }

    switch (type) {
      case "consume":
      case "waste":
        if (!batchId && type === "consume") {
          e.batchId = "Select the batch being consumed.";
        }
        if (batchId && selectedBatch && qty > selectedBatch.quantityRemaining) {
          e.quantity = `Only ${formatQtyWithUnit(selectedBatch.quantityRemaining, selectedBatch.uom)} remains in this batch.`;
        }
        // FR-MOV-3: "Other" is only meaningful with a description, otherwise
        // the waste reason in the ledger says nothing about what happened.
        if (type === "waste" && wasteReason === "Other" && !notes.trim()) {
          e.notes = "Describe the waste when the reason is “Other”.";
        }
        break;

      case "adjust":
        if (!batchId) {
          e.batchId = "Select the batch being adjusted.";
        }
        if (adjustReason.trim().length < 5) {
          e.adjustReason = "A reason of at least 5 characters is required.";
        }
        if (batchId && selectedBatch) {
          const delta = adjustDirection === "decrease" ? -qty : qty;
          if (selectedBatch.quantityRemaining + delta < 0) {
            e.quantity = `Only ${formatQtyWithUnit(selectedBatch.quantityRemaining, selectedBatch.uom)} is available to remove.`;
          }
        }
        break;

      case "receive":
        if (!supplierId) {
          e.supplierId = "Supplier is required, even for a manual receive.";
        }
        if (!effectiveFromLocationId) {
          e.fromLocationId = "Select the storage location.";
        }
        if (!receivedDate) {
          e.receivedDate = "Enter the received date.";
        }
        if (expiryDate && receivedDate && expiryDate < receivedDate) {
          e.expiryDate = "Expiry date cannot be earlier than the received date.";
        }
        break;

      case "transfer":
        if (!batchId) {
          e.batchId = "Select the batch being transferred.";
        }
        if (!effectiveFromLocationId) {
          e.fromLocationId = "Select the source location.";
        }
        if (!toLocationId) {
          e.toLocationId = "Select the destination location.";
        }
        if (effectiveFromLocationId && toLocationId && effectiveFromLocationId === toLocationId) {
          e.toLocationId = "Source and destination must be different.";
        }
        if (batchId && selectedBatch && qty > selectedBatch.quantityRemaining) {
          e.quantity = `Only ${formatQtyWithUnit(selectedBatch.quantityRemaining, selectedBatch.uom)} is available to transfer.`;
        }
        break;
    }

    return e;
  }

  /* ---------------------------------------------------------- submit */

  /**
   * Live write path (FR-MOV-1..8).
   *
   * Every movement type is delegated to InventoryService in live mode. The
   * server owns the rules that must be atomic — the FEFO fan-out for waste
   * (FR-MOV-3a), the two-leg transfer (FR-MOV-5), the negative-stock guard
   * (FR-MOV-6) and the UoM check (FR-MOV-7). Re-implementing any of them in
   * the browser would duplicate business rules and race against the real
   * ledger, so live mode writes through the API and reports what came back.
   *
   * Demo mode keeps using the local FEFO allocator.
   */
  async function submitLive(qty: number): Promise<void> {
    if (!accessToken || !selectedIngredient) {
      setSubmitting(false);
      setFormError("Your session has expired. Sign in again to record this movement.");
      return;
    }

    const uom = selectedIngredient.uom;
    const note = notes.trim() || undefined;

    try {
      let affected = 1;
      let message = "";

      switch (type) {
        case "receive": {
          const unitCost = effectiveCostPerUnit.trim() === "" ? undefined : Number(effectiveCostPerUnit);
          const result = await inventoryApi.recordReceive(accessToken, {
            ingredientId,
            supplierId,
            locationId: effectiveFromLocationId,
            quantity: qty,
            uom,
            receivedDate,
            expiryDate: expiryDate || null,
            supplierLotNumber: lotNumber.trim() || null,
            costPerUnit: unitCost ?? null,
            notes: note ?? null,
          });
          affected = result.affectedBatchCount;
          message = `Received ${formatQtyWithUnit(qty, uom)} of ${selectedIngredient.name}.`;
          break;
        }

        case "consume": {
          const result = await inventoryApi.recordConsume(accessToken, {
            ingredientId,
            batchId,
            quantity: qty,
            uom,
            notes: note,
          });
          affected = result.affectedBatchCount;
          message = `Recorded ${formatQtyWithUnit(qty, uom)} of ${selectedIngredient.name} as consumed.`;
          break;
        }

        case "waste": {
          // batchId is optional: omitting it makes the server spread the
          // quantity across open batches in FEFO order (FR-MOV-3a).
          const result = await inventoryApi.recordWaste(accessToken, {
            ingredientId,
            batchId: batchId || null,
            quantity: qty,
            uom,
            reason: wasteReason,
            notes: note,
          });
          affected = result.affectedBatchCount;
          message =
            affected > 1
              ? `Waste recorded across ${affected} batches in FEFO order.`
              : `Waste recorded for ${selectedIngredient.name}.`;
          break;
        }

        case "adjust": {
          // A decrease is a negative delta; an increase is positive.
          const delta = adjustDirection === "decrease" ? -qty : qty;
          const result = await inventoryApi.recordAdjust(accessToken, {
            ingredientId,
            batchId,
            quantityDelta: delta,
            uom,
            reason: adjustReason.trim(),
            notes: note,
          });
          affected = result.affectedBatchCount;
          message = `Adjusted ${selectedIngredient.name} by ${formatQtyWithUnit(Math.abs(delta), uom)}.`;
          break;
        }

        case "transfer": {
          const result = await inventoryApi.recordTransfer(accessToken, {
            batchId,
            fromLocationId: effectiveFromLocationId,
            toLocationId,
            quantity: qty,
            uom,
            notes: note,
          });
          affected = result.affectedBatchCount;
          message = `Transferred ${formatQtyWithUnit(qty, uom)} of ${selectedIngredient.name}.`;
          break;
        }
      }

      setSubmitting(false);
      setFormError(null);
      // The server has updated batch quantities, the movement ledger and (for
      // a transfer) two locations. Re-read them so the rest of the UI shows
      // what the server now holds rather than the pre-write state.
      requestLiveRefresh();
      onSuccess(message);
    } catch (caught) {
      setSubmitting(false);
      if (caught instanceof ApiError) {
        setFormError(
          caught.isForbidden
            ? `Your role is not permitted to record ${type} movements.`
            : caught.isUnauthorized
              ? "Your session has expired. Sign in again."
              : caught.message,
        );
      } else {
        setFormError("The movement could not be recorded. Please try again.");
      }
    }
  }

  function handleSubmit(ev: React.FormEvent) {
    ev.preventDefault();
    if (!currentUser) return;

    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFormError("Please correct the highlighted fields.");
      return;
    }

    setSubmitting(true);
    const qty = Number(quantity);

    // Live mode: every movement type is written through InventoryService so
    // the batch quantity updates and the business rules are atomic in the
    // database.
    if (isLiveMode && accessToken) {
      void submitLive(qty);
      return;
    }

    // Defer so the pending state is observable, mirroring a network write.
    window.setTimeout(() => {
      try {
        commit(qty);
      } catch {
        setSubmitting(false);
        setFormError("The movement could not be recorded. Please try again.");
        return;
      }
      setSubmitting(false);
    }, 250);
  }

  function baseMovement(
    quantity: number,
    overrides: Partial<StockMovement>,
  ): Omit<StockMovement, "id" | "performedAt"> {
    return {
      movementType: type,
      batchId: batchId || null,
      ingredientId,
      quantity,
      uom: selectedIngredient?.uom ?? "kg",
      fromLocationId: null,
      toLocationId: null,
      reason: null,
      transferGroupId: null,
      performedByUserId: currentUser!.id,
      notes: notes.trim() || null,
      costImpact: 0,
      purchaseOrderId: null,
      supplierId: null,
      ...overrides,
    };
  }

  function commit(qty: number) {
    const cost = selectedIngredient?.costPerUnit ?? 0;

    switch (type) {
      /* ------------------------------------------------------ Receive */
      case "receive": {
        const unitCost = effectiveCostPerUnit.trim() === "" ? cost : Number(effectiveCostPerUnit);
        const batch: Batch = {
          id: nextId("bat"),
          reference: generateReference(),
          ingredientId,
          supplierId,
          supplierLotNumber: lotNumber.trim() || null,
          purchaseOrderId: null,
          locationId: effectiveFromLocationId,
          quantityReceived: qty,
          quantityRemaining: qty,
          uom: selectedIngredient?.uom ?? "kg",
          costPerUnit: unitCost,
          receivedDate,
          expiryDate: expiryDate || null,
          status: "open",
        };
        receiveBatch(batch);
        recordMovement(
          baseMovement(qty, {
            batchId: batch.id,
            toLocationId: effectiveFromLocationId,
            supplierId,
            costImpact: Math.round(qty * unitCost * 100) / 100,
          }),
        );
        onSuccess(
          `Received ${formatQtyWithUnit(qty, batch.uom)} of ${selectedIngredient?.name}. Batch ${batch.reference} created.`,
        );
        break;
      }

      /* ------------------------------------------------------ Consume */
      case "consume": {
        recordMovement(
          baseMovement(qty, {
            costImpact: Math.round(qty * cost * 100) / 100,
          }),
        );
        onSuccess(
          `Recorded ${formatQtyWithUnit(qty, selectedIngredient?.uom ?? "kg")} of ${selectedIngredient?.name} as consumed.`,
        );
        break;
      }

      /* -------------------------------------------------------- Waste */
      case "waste": {
        const target = selectedBatch ?? openBatches[0] ?? null;

        if (batchId && target) {
          recordMovement(
            baseMovement(qty, {
              reason: wasteReason,
              costImpact: Math.round(qty * cost * 100) / 100,
            }),
          );
        } else {
          // FR-MOV-3a: spread the quantity across open batches in FEFO order,
          // writing one movement per affected batch.
          const allocations = allocateAcrossBatchesFefo(batches, ingredientId, qty);
          if (allocations.length === 0) {
            setSubmitting(false);
            setFormError("There is no open stock of this ingredient to record waste against.");
            return;
          }
          for (const allocation of allocations) {
            recordMovement(
              baseMovement(qty, {
                batchId: allocation.batch.id,
                quantity: allocation.quantity,
                reason: wasteReason,
                costImpact: Math.round(allocation.quantity * cost * 100) / 100,
              }),
            );
          }
          if (allocations.reduce((s, a) => s + a.quantity, 0) < qty) {
            onSuccess(
              `Recorded waste against ${allocations.length} batch(es). Only ${formatQty(allocations.reduce((s, a) => s + a.quantity, 0))} was available in stock.`,
            );
            break;
          }
        }
        onSuccess(
          `Recorded ${formatQtyWithUnit(qty, selectedIngredient?.uom ?? "kg")} of ${selectedIngredient?.name} as waste — ${wasteReason}.`,
        );
        break;
      }

      /* -------------------------------------------------------- Adjust */
      case "adjust": {
        const delta = adjustDirection === "decrease" ? -qty : qty;
        recordMovement(
          baseMovement(qty, {
            quantity: delta,
            reason: adjustReason.trim(),
            costImpact: Math.round(Math.abs(delta) * cost * 100) / 100,
          }),
        );
        onSuccess(
          `Adjusted ${selectedIngredient?.name} by ${delta > 0 ? "+" : ""}${formatQty(delta)} ${selectedIngredient?.uom} — ${adjustReason.trim()}.`,
        );
        break;
      }

      /* ------------------------------------------------------ Transfer */
      case "transfer": {
        // FR-MOV-5: two movements sharing a transfer_group_id.
        const groupId = nextId("trg");
        recordMovement(
          baseMovement(qty, {
            transferGroupId: groupId,
            fromLocationId: effectiveFromLocationId,
            toLocationId: null,
            reason: notes.trim() || "Stock transfer",
            costImpact: 0,
          }),
        );
        recordMovement(
          baseMovement(qty, {
            transferGroupId: groupId,
            fromLocationId: null,
            toLocationId,
            reason: notes.trim() || "Stock transfer",
            costImpact: 0,
          }),
        );
        onSuccess(
          `Transferred ${formatQtyWithUnit(qty, selectedIngredient?.uom ?? "kg")} of ${selectedIngredient?.name} between locations.`,
        );
        break;
      }
    }
  }

  /* ------------------------------------------------------------ render */
  const showBatchPicker = type === "consume" || type === "adjust" || type === "transfer";
  const batchOptionalForWaste = type === "waste";

  return (
    <Card className="enter-rise">
      <CardHeader
        title={`Record ${MOVEMENT_LABELS[type].toLowerCase()}`}
        description={DESCRIPTIONS[type]}
        icon={TYPE_ICONS[type]}
      />

      <form onSubmit={handleSubmit} className="space-y-5 px-4 py-5 sm:px-5" noValidate>
        {formError ? <ErrorBanner>{formError}</ErrorBanner> : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {needsIngredient ? (
            <SelectInput
              label="Ingredient"
              required
              value={ingredientId}
              onChange={(e) => chooseIngredient(e.target.value)}
              error={errors.ingredientId}
            >
              <option value="">Select an ingredient…</option>
              {activeIngredients.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.uom})
                </option>
              ))}
            </SelectInput>
          ) : null}

          {/* Quantity / adjustment direction */}
          {type === "adjust" ? (
            <Field label="Direction" required>
              <div className="flex gap-2" role="group" aria-label="Adjustment direction">
                <DirectionButton
                  active={adjustDirection === "decrease"}
                  onClick={() => setAdjustDirection("decrease")}
                  label="Decrease"
                />
                <DirectionButton
                  active={adjustDirection === "increase"}
                  onClick={() => setAdjustDirection("increase")}
                  label="Increase"
                />
              </div>
            </Field>
          ) : (
            <TextInput
              label="Quantity"
              required
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              error={errors.quantity}
              hint={
                selectedBatch
                  ? `${formatQtyWithUnit(selectedBatch.quantityRemaining, selectedBatch.uom)} available in the selected batch.`
                  : selectedIngredient
                    ? `Measured in ${selectedIngredient.uom}.`
                    : undefined
              }
            />
          )}

          {type === "adjust" ? (
            <TextInput
              label="Quantity"
              required
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              error={errors.quantity}
              hint={
                selectedBatch
                  ? `${formatQtyWithUnit(selectedBatch.quantityRemaining, selectedBatch.uom)} currently on hand.`
                  : undefined
              }
            />
          ) : null}
        </div>

        {/* Batch picker */}
        {ingredientId && (showBatchPicker || batchOptionalForWaste) ? (
          <BatchPicker
            batches={openBatches}
            selectedId={batchId}
            onSelect={setBatchId}
            error={errors.batchId}
            optional={batchOptionalForWaste}
            type={type}
          />
        ) : null}

        {/* Type-specific fields */}
        {type === "waste" ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectInput
              label="Waste reason"
              required
              value={wasteReason}
              onChange={(e) => setWasteReason(e.target.value as WasteReason)}
              hint="Required for every waste event."
            >
              {WASTE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </SelectInput>
            {showCosts && selectedIngredient ? (
              <Field label="Estimated cost impact">
                <div className="flex h-11 items-center justify-between gap-2 rounded-lg bg-surface-muted px-3.5 text-sm ring-1 ring-inset ring-line">
                  <span className="tabular font-semibold text-ink">
                    {formatCurrency(
                      Math.round(
                        Number(quantity || 0) * selectedIngredient.costPerUnit * 100,
                      ) / 100,
                    )}
                  </span>
                  <span className="text-xs font-normal text-ink-muted">
                    {formatQtyWithUnit(Number(quantity || 0), selectedIngredient.uom)} ×{" "}
                    {formatCurrency(selectedIngredient.costPerUnit)}
                  </span>
                </div>
              </Field>
            ) : null}
          </div>
        ) : null}

        {type === "adjust" ? (
          <TextInput
            label="Reason for adjustment"
            required
            value={adjustReason}
            onChange={(e) => setAdjustReason(e.target.value)}
            error={errors.adjustReason}
            hint="Free text, at least 5 characters. Recorded on the audit log."
            placeholder="e.g. Stock count correction after weekly inventory"
          />
        ) : null}

        {type === "transfer" ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectInput
              label="From location"
              required
              value={effectiveFromLocationId}
              onChange={(e) => setFromLocationId(e.target.value)}
              error={errors.fromLocationId}
            >
              <option value="">Select source…</option>
              {activeLocations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </SelectInput>
            <SelectInput
              label="To location"
              required
              value={toLocationId}
              onChange={(e) => setToLocationId(e.target.value)}
              error={errors.toLocationId}
            >
              <option value="">Select destination…</option>
              {activeLocations
                .filter((l) => l.id !== effectiveFromLocationId)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </SelectInput>
          </div>
        ) : null}

        {type === "receive" ? (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SelectInput
                label="Supplier"
                required
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                error={errors.supplierId}
                hint="Required even when there is no purchase order."
              >
                <option value="">Select a supplier…</option>
                {activeSuppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </SelectInput>
              <SelectInput
                label="Storage location"
                required
                value={effectiveFromLocationId}
                onChange={(e) => setFromLocationId(e.target.value)}
                error={errors.fromLocationId}
              >
                <option value="">Select a location…</option>
                {activeLocations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </SelectInput>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <TextInput
                label="Received date"
                required
                type="date"
                value={receivedDate}
                onChange={(e) => setReceivedDate(e.target.value)}
                error={errors.receivedDate}
              />
              <TextInput
                label="Expiry date"
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                error={errors.expiryDate}
                hint="Optional."
              />
              <TextInput
                label="Supplier lot number"
                value={lotNumber}
                onChange={(e) => setLotNumber(e.target.value)}
                hint="Optional."
              />
            </div>

            {showCosts ? (
              <TextInput
                label="Cost per unit"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={effectiveCostPerUnit}
                onChange={(e) => setCostPerUnit(e.target.value)}
                hint={`EUR per ${selectedIngredient?.uom ?? "unit"}. Defaults to the ingredient cost.`}
                className="sm:max-w-xs"
              />
            ) : null}
          </>
        ) : null}

        {/* Notes */}
        <TextArea
          label="Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          error={errors.notes}
          placeholder="Optional context for the audit trail…"
          hint={
            type === "waste" && wasteReason === "Other"
              ? "Required when the reason is “Other”."
              : "Optional."
          }
        />

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" loading={submitting}>
            Record {MOVEMENT_LABELS[type].toLowerCase()}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/* ---------------------------------------------------------- BatchPicker */

function BatchPicker({
  batches,
  selectedId,
  onSelect,
  error,
  optional,
  type,
}: {
  batches: Batch[];
  selectedId: string;
  onSelect: (id: string) => void;
  error?: string;
  optional: boolean;
  type: MovementType;
}) {
  if (batches.length === 0) {
    return (
      <div className="flex items-start gap-2.5 rounded-lg bg-warning-50 px-3.5 py-3 text-[13px] leading-relaxed text-warning-800 ring-1 ring-inset ring-warning-100">
        <IconWarning className="mt-px h-4 w-4 shrink-0" />
        <p>
          This ingredient has no open batches. Receive stock before recording a{" "}
          {MOVEMENT_LABELS[type].toLowerCase()} against it.
        </p>
      </div>
    );
  }

  return (
    <fieldset>
      <legend className="mb-2 flex items-center gap-1.5 text-sm font-medium text-ink">
        Batch
        {!optional ? <span className="text-danger-600">*</span> : null}
        {optional ? (
          <span className="text-xs font-normal text-ink-muted">(optional)</span>
        ) : null}
      </legend>

      {error ? <ErrorBanner>{error}</ErrorBanner> : null}

      <div className="mt-2 space-y-2" role="radiogroup" aria-label="Batch">
        {optional ? (
          <BatchOption
            batch={{
              reference: "Allocate across batches",
              quantityRemaining: batches.reduce((s, b) => s + b.quantityRemaining, 0),
              uom: batches[0].uom,
              expiryDate: null,
              receivedDate: batches[batches.length - 1].receivedDate,
              id: "",
            }}
            checked={selectedId === ""}
            onSelect={() => onSelect("")}
            hint={`Spreads the quantity across ${batches.length} open batch${batches.length === 1 ? "" : "es"} in FEFO order.`}
            recommended
          />
        ) : null}

        {batches.map((batch, index) => (
          <BatchOption
            key={batch.id}
            batch={batch}
            checked={selectedId === batch.id}
            onSelect={() => onSelect(batch.id)}
            recommended={index === 0}
          />
        ))}
      </div>
    </fieldset>
  );
}

function BatchOption({
  batch,
  checked,
  onSelect,
  hint,
  recommended,
}: {
  batch: Pick<Batch, "id" | "reference" | "quantityRemaining" | "uom" | "expiryDate" | "receivedDate">;
  checked: boolean;
  onSelect: () => void;
  hint?: string;
  recommended?: boolean;
}) {
  // The soonest-to-expire batch carries the strongest signal, so its
  // reference is given the accent rather than the whole row's background.
  const isExpiryUrgent = useMemo(() => {
    if (!batch.expiryDate) return false;
    const days = Math.round(
      (new Date(`${batch.expiryDate}T00:00:00`).getTime() -
        new Date(new Date().toDateString()).getTime()) /
        86_400_000,
    );
    return days <= 3;
  }, [batch.expiryDate]);

  return (
    <label
      className={cx(
        "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 ring-1 transition-colors",
        checked
          ? "bg-brand-50 ring-brand-300"
          : "bg-surface ring-line-strong hover:bg-surface-muted",
      )}
    >
      <input
        type="radio"
        name="batch"
        checked={checked}
        onChange={onSelect}
        className="h-4 w-4 shrink-0 accent-brand-700"
      />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-ink">
          <span className="font-mono text-[13px]">{batch.reference}</span>
          {recommended ? (
            <Badge tone="brand" icon={<IconLayers className="h-3 w-3" />}>
              {hint ? "FEFO — use first" : "Recommended"}
            </Badge>
          ) : null}
          {isExpiryUrgent && !recommended ? (
            <Badge tone="danger">Expires in ≤ 3 days</Badge>
          ) : null}
        </p>
        <p className="mt-0.5 text-xs text-ink-muted">
          {hint ?? (
            <>
              {formatQtyWithUnit(batch.quantityRemaining, batch.uom)} remaining ·{" "}
              {batch.expiryDate
                ? `expires ${batch.expiryDate}`
                : `received ${batch.receivedDate}`}
            </>
          )}
        </p>
      </div>
    </label>
  );
}

function DirectionButton({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        "h-11 flex-1 rounded-lg px-4 text-sm font-medium transition-colors",
        active
          ? "bg-brand-700 text-white shadow-raised"
          : "bg-surface text-ink-soft ring-1 ring-inset ring-line-strong hover:bg-surface-muted",
      )}
    >
      {label}
    </button>
  );
}

/* ---------------------------------------------------------- helpers */

const DESCRIPTIONS: Record<MovementType, string> = {
  receive: "Log stock arriving from a supplier. Creates a new batch you can track and expire.",
  consume: "Record kitchen usage. The batch with the nearest expiry is suggested first.",
  waste: "Log food waste with a reason. The cost impact is calculated automatically.",
  adjust: "Correct a discrepancy. A reason of at least 5 characters is required and audited.",
  transfer: "Move stock between storage locations. Two entries are written, linked together.",
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

let referenceCounter = 0;
function generateReference(): string {
  referenceCounter += 1;
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `B-${suffix}${referenceCounter}`;
}