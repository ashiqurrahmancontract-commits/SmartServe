/**
 * SmartServe domain types.
 *
 * These mirror the entities defined in SRS v2 §7.1. Field names match the
 * API contracts so the demo layer can be swapped for real HTTP calls without
 * touching UI components.
 */

/* ---------------------------------------------------------------- Roles */

export const ROLES = ["owner", "manager", "kitchen_staff", "storekeeper"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  manager: "Manager",
  kitchen_staff: "Kitchen Staff",
  storekeeper: "Storekeeper",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Full access including user management and system settings",
  manager: "Approves purchase orders and manages the catalog",
  kitchen_staff: "Records consumption and waste, read-only elsewhere",
  storekeeper: "Receiving, stock accuracy, and purchase orders",
};

/**
 * Roles that must never see unit cost or cost-impact figures.
 * SRS v2 §4.1 rows 27–28; FE-6 requires the frontend to filter these
 * even if the API response includes them.
 */
export const COST_BLIND_ROLES: readonly Role[] = ["kitchen_staff", "storekeeper"];

export function canViewCosts(role: Role): boolean {
  return !COST_BLIND_ROLES.includes(role);
}

/* ------------------------------------------------------------- UoM ---- */

export const UNITS_OF_MEASURE = ["kg", "g", "l", "ml", "pcs", "box"] as const;
export type UnitOfMeasure = (typeof UNITS_OF_MEASURE)[number];

/* -------------------------------------------------- Reference entities */

export interface StorageLocation {
  id: string;
  name: string;
  /** e.g. "dry" | "cold" | "frozen" | "bar" */
  type: string;
  isActive: boolean;
}

export interface Supplier {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  paymentTerms: string;
  notes: string;
  isActive: boolean;
  /** Denormalised for list display (derived from PO/receive history) */
  ingredientCount?: number;
}

/* ----------------------------------------------------------- Catalog -- */

export interface Ingredient {
  id: string;
  name: string;
  category: string;
  uom: UnitOfMeasure;
  costPerUnit: number;
  lowStockThreshold: number;
  expiryAlertLeadDays: number;
  preferredSupplierId: string | null;
  isActive: boolean;
}

/* ----------------------------------------------------------- Batches -- */

export const BATCH_STATUSES = ["open", "depleted", "expired"] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export interface Batch {
  id: string;
  /** Short human-readable reference shown in the UI, e.g. "B-8F21" */
  reference: string;
  ingredientId: string;
  supplierId: string | null;
  supplierLotNumber: string | null;
  purchaseOrderId: string | null;
  locationId: string;
  quantityReceived: number;
  quantityRemaining: number;
  uom: UnitOfMeasure;
  costPerUnit: number;
  /** ISO date (YYYY-MM-DD) */
  receivedDate: string;
  /** ISO date (YYYY-MM-DD), null when the product has no expiry */
  expiryDate: string | null;
  status: BatchStatus;
}

/* ----------------------------------------------------- Stock movements */

export const MOVEMENT_TYPES = [
  "receive",
  "consume",
  "waste",
  "adjust",
  "transfer",
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  receive: "Receive",
  consume: "Consume",
  waste: "Waste",
  adjust: "Adjust",
  transfer: "Transfer",
};

export const WASTE_REASONS = [
  "Expired",
  "Spoiled",
  "Damaged",
  "Preparation waste",
  "Overproduction",
  "Accidental loss",
  "Other",
] as const;
export type WasteReason = (typeof WASTE_REASONS)[number];

export interface StockMovement {
  id: string;
  movementType: MovementType;
  batchId: string | null;
  ingredientId: string;
  quantity: number;
  uom: UnitOfMeasure;
  fromLocationId: string | null;
  toLocationId: string | null;
  reason: string | null;
  /** Links the "out" and "in" legs of a transfer (FR-MOV-5) */
  transferGroupId: string | null;
  performedByUserId: string;
  /** ISO timestamp */
  performedAt: string;
  notes: string | null;
  /** Cost snapshot at time of event; frontend hides it for cost-blind roles */
  costImpact: number;
  purchaseOrderId: string | null;
  supplierId: string | null;
}

/* ----------------------------------------------------- Purchase orders */

export const PO_STATUSES = [
  "draft",
  "approved",
  "submitted",
  "partially_received",
  "received",
  "cancelled",
] as const;
export type PoStatus = (typeof PO_STATUSES)[number];

export const PO_STATUS_LABELS: Record<PoStatus, string> = {
  draft: "Draft",
  approved: "Approved",
  submitted: "Submitted",
  partially_received: "Partially received",
  received: "Received",
  cancelled: "Cancelled",
};

/** Allowed transitions per FR-PO-3. */
export const PO_TRANSITIONS: Record<PoStatus, PoStatus[]> = {
  draft: ["approved", "cancelled"],
  approved: ["submitted", "cancelled"],
  submitted: ["partially_received", "received", "cancelled"],
  partially_received: ["received"],
  received: [],
  cancelled: [],
};

export interface PurchaseOrderLine {
  id: string;
  ingredientId: string;
  quantity: number;
  uom: UnitOfMeasure;
  unitPrice: number;
  receivedQuantity: number;
}

export interface PurchaseOrder {
  id: string;
  /** Format PO-YYYY-NNNN (FR-PO-1) */
  poNumber: string;
  supplierId: string;
  status: PoStatus;
  createdByUserId: string;
  approvedByUserId: string | null;
  /** ISO timestamps */
  createdAt: string;
  approvedAt: string | null;
  expectedDeliveryDate: string;
  submittedAt: string | null;
  notes: string;
  lines: PurchaseOrderLine[];
}

/* -------------------------------------------------------------- Alerts */

export const ALERT_TYPES = [
  "low_stock",
  "expiry_soon",
  "expired",
  "pending_po",
  "waste_trend",
] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

export const ALERT_TYPE_LABELS: Record<AlertType, string> = {
  low_stock: "Low stock",
  expiry_soon: "Expiring soon",
  expired: "Expired",
  pending_po: "Purchase order overdue",
  waste_trend: "Waste trend",
};

export type AlertSeverity = "info" | "warning" | "critical";

export interface Alert {
  id: string;
  alertType: AlertType;
  severity: AlertSeverity;
  ingredientId: string | null;
  batchId: string | null;
  purchaseOrderId: string | null;
  message: string;
  /** ISO timestamp */
  createdAt: string;
  acknowledgedAt: string | null;
  acknowledgedByUserId: string | null;
}

/* -------------------------------------------------------- Users / auth */

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  mustResetPassword: boolean;
  lastLoginAt: string | null;
}

export type ErasureRequestStatus = "pending" | "processed" | "rejected";

export interface ErasureRequest {
  id: string;
  subjectUserId: string;
  requestedAt: string;
  processedAt: string | null;
  status: ErasureRequestStatus;
  processedByUserId: string | null;
}

/* ------------------------------------------------------------- System */

export interface SystemSettings {
  restaurantName: string;
  /** Configurable weekly waste cost threshold (FR-ALERT-5), default 100 */
  wasteTrendThresholdEur: number;
}

/* -------------------------------------------------- View / join models */

/** Aggregate stock for an ingredient across all its open batches (FR-RPT-4). */
export interface StockSummary {
  ingredientId: string;
  totalQuantity: number;
  uom: UnitOfMeasure;
  lowStockThreshold: number;
  isLowStock: boolean;
  openBatchCount: number;
  /** Soonest expiry among open batches, ISO date or null */
  nearestExpiry: string | null;
}

/** An open batch joined with the display fields the UI needs. */
export interface BatchView extends Batch {
  ingredientName: string;
  supplierName: string | null;
  locationName: string;
}

/** A stock movement joined with display fields. */
export interface MovementView extends StockMovement {
  ingredientName: string;
  batchReference: string | null;
  performedByName: string;
  fromLocationName: string | null;
  toLocationName: string | null;
  supplierName: string | null;
  poNumber: string | null;
}

/** A purchase order joined with display fields and computed totals. */
export interface PoView extends PurchaseOrder {
  supplierName: string;
  createdByName: string;
  approvedByName: string | null;
  lineCount: number;
  totalAmount: number;
}

/** A waste event joined with display fields (FR-RPT-3). */
export interface WasteEventView extends MovementView {
  wasteReason: string;
}

/** Dashboard payload — the five sections from PRD v2 §1. */
export interface DashboardData {
  lastRefreshedAt: string;
  lowStockCount: number;
  lowStockIngredients: StockSummary[];
  expiringSoon: BatchView[];
  expiredWithStock: BatchView[];
  wasteLast7Days: {
    totalCost: number;
    totalQuantity: number;
    eventCount: number;
    topIngredients: Array<{ ingredientName: string; cost: number; quantity: number }>;
  };
  pendingPurchaseOrders: {
    count: number;
    overdueCount: number;
    items: PoView[];
  };
  activeLowStockAlerts: number;
  unacknowledgedAlertCount: number;
}