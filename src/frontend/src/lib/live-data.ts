/**
 * Live-data adapter: maps the .NET API DTOs onto the frontend domain types.
 *
 * The UI components were written against the domain types in `./types`, which
 * mirror SRS v2 §7.1. The API returns its own DTOs (`api-client.ts`), which
 * differ in a few places:
 *
 *   - cost fields are `number | null` (the services shape money out for
 *     cost-blind roles rather than relying on the client to hide it), while
 *     the domain types carry a plain `number`. A null cost is mapped to 0
 *     here; the components already hide those columns for cost-blind roles.
 *   - the API's `uom`/`status`/`movementType` values are strings, while the
 *     domain types use narrow unions. An unrecognised value falls back to the
 *     domain's first member so a new server value can never crash the UI.
 *
 * This module is deliberately pure: no React, no network calls.
 */

import type {
  Alert,
  AlertType,
  Batch,
  BatchStatus,
  Ingredient,
  MovementType,
  PoStatus,
  PurchaseOrder,
  PurchaseOrderLine,
  StockMovement,
  StorageLocation,
  Supplier,
  UnitOfMeasure,
} from "./types";
import { BATCH_STATUSES, MOVEMENT_TYPES } from "./types";
import type {
  AlertDto,
  BatchDto,
  IngredientDto,
  LocationDto,
  MovementDto,
  PoDto,
  SupplierDto,
} from "./api-client";

/** Narrows an arbitrary server string to a domain union, with a safe fallback. */
function narrow<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

const UNIT_FALLBACK: UnitOfMeasure = "kg";

export function toUnitOfMeasure(value: string): UnitOfMeasure {
  const known: readonly UnitOfMeasure[] = ["kg", "g", "l", "ml", "pcs", "box"];
  return narrow(value, known, UNIT_FALLBACK);
}

export function toBatchStatus(value: string): BatchStatus {
  return narrow(value, BATCH_STATUSES, "open");
}

export function toMovementType(value: string): MovementType {
  return narrow(value, MOVEMENT_TYPES, "consume");
}

export function toPoStatus(value: string): PoStatus {
  const known: readonly PoStatus[] = ["draft", "approved", "submitted", "partially_received", "received"];
  return narrow(value, known, "draft");
}

export function toAlertType(value: string): AlertType {
  const known: readonly AlertType[] = [
    "low_stock",
    "expiry_soon",
    "expired",
    "pending_po",
    "waste_trend",
  ];
  return narrow(value, known, "low_stock");
}

/* ------------------------------------------------------------ mapping */

export function toIngredient(dto: IngredientDto): Ingredient {
  return {
    id: dto.id,
    name: dto.name,
    category: dto.category ?? "",
    uom: toUnitOfMeasure(dto.uom),
    costPerUnit: dto.costPerUnit ?? 0,
    lowStockThreshold: dto.lowStockThreshold,
    expiryAlertLeadDays: dto.expiryAlertLeadDays,
    preferredSupplierId: dto.preferredSupplierId,
    isActive: dto.isActive,
  };
}

export function toSupplier(dto: SupplierDto): Supplier {
  return {
    id: dto.id,
    name: dto.name,
    contactPerson: dto.contactPerson ?? "",
    phone: dto.phone ?? "",
    email: dto.email ?? "",
    address: dto.address ?? "",
    paymentTerms: dto.paymentTerms ?? "",
    notes: dto.notes ?? "",
    isActive: dto.isActive,
  };
}

export function toLocation(dto: LocationDto): StorageLocation {
  return {
    id: dto.id,
    name: dto.name,
    type: dto.type ?? "",
    isActive: dto.isActive,
  };
}

export function toBatch(dto: BatchDto): Batch {
  return {
    id: dto.id,
    reference: dto.reference,
    ingredientId: dto.ingredientId,
    supplierId: dto.supplierId,
    supplierLotNumber: dto.supplierLotNumber,
    purchaseOrderId: dto.purchaseOrderId,
    locationId: dto.locationId,
    quantityReceived: dto.quantityReceived,
    quantityRemaining: dto.quantityRemaining,
    uom: toUnitOfMeasure(dto.uom),
    costPerUnit: dto.costPerUnit ?? 0,
    receivedDate: dto.receivedDate,
    expiryDate: dto.expiryDate,
    status: toBatchStatus(dto.status),
  };
}

export function toMovement(dto: MovementDto): StockMovement {
  return {
    id: dto.id,
    movementType: toMovementType(dto.movementType),
    batchId: dto.batchId,
    ingredientId: dto.ingredientId,
    quantity: dto.quantity,
    uom: toUnitOfMeasure(dto.uom),
    fromLocationId: dto.fromLocationId,
    toLocationId: dto.toLocationId,
    reason: dto.reason,
    transferGroupId: dto.transferGroupId,
    performedByUserId: dto.performedByUserId,
    performedAt: dto.performedAt,
    notes: dto.notes,
    costImpact: dto.costImpact ?? 0,
    purchaseOrderId: dto.purchaseOrderId,
    supplierId: dto.supplierId,
  };
}

export function toAlert(dto: AlertDto): Alert {
  return {
    id: dto.id,
    alertType: toAlertType(dto.alertType),
    // The Inventory Service emits "info" | "warning" | "critical"
    // (`AlertSeverities`), which is exactly the frontend's AlertSeverity
    // union — so the value passes straight through.
    severity: dto.severity,
    ingredientId: dto.ingredientId,
    batchId: dto.batchId,
    purchaseOrderId: dto.purchaseOrderId,
    message: dto.message,
    createdAt: dto.createdAt,
    acknowledgedAt: dto.acknowledgedAt,
    acknowledgedByUserId: dto.acknowledgedByUserId,
  };
}

export function toPurchaseOrder(dto: PoDto): PurchaseOrder {
  const lines: PurchaseOrderLine[] = dto.lines.map((l) => ({
    id: l.id,
    ingredientId: l.ingredientId,
    quantity: l.quantity,
    uom: toUnitOfMeasure(l.uom),
    unitPrice: l.unitPrice ?? 0,
    receivedQuantity: l.receivedQuantity,
  }));

  return {
    id: dto.id,
    poNumber: dto.poNumber,
    supplierId: dto.supplierId,
    status: toPoStatus(dto.status),
    createdByUserId: dto.createdByUserId,
    approvedByUserId: dto.approvedByUserId,
    createdAt: dto.createdAt,
    approvedAt: dto.approvedAt,
    expectedDeliveryDate: dto.expectedDeliveryDate,
    submittedAt: dto.submittedAt,
    notes: dto.notes ?? "",
    lines,
  };
}
