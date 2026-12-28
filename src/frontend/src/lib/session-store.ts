/**
 * Demo session store — types, initial state, and pure helpers.
 *
 * ============================ IMPORTANT ============================
 * This is a DEMO-ONLY in-memory store backed by `localStorage`. It is not
 * connected to PostgreSQL or any backend service, and "sign in" performs no
 * real authentication — any seeded account can be selected.
 *
 * When the Auth Service is live, `SessionProvider` is replaced by one that
 * reads the JWT issued by `/auth/login` (FE-3) and this module is deleted.
 * ==================================================================
 */

import type {
  Alert,
  Batch,
  ErasureRequest,
  Ingredient,
  MovementType,
  PoStatus,
  PurchaseOrder,
  Role,
  StockMovement,
  StorageLocation,
  Supplier,
  SystemSettings,
  User,
} from "./types";
import type { LoginApiResponse } from "./api-client";
import {
  DEMO_ALERTS,
  DEMO_BATCHES,
  DEMO_ERASURE_REQUESTS,
  DEMO_INGREDIENTS,
  DEMO_LOCATIONS,
  DEMO_MOVEMENTS,
  DEMO_PURCHASE_ORDERS,
  DEMO_SETTINGS,
  DEMO_SUPPLIERS,
  DEMO_USERS,
} from "./demo-data";

export const STORAGE_KEY = "smartserve.demo.session.v1";

export interface DemoState {
  currentUserId: string | null;
  users: User[];
  ingredients: Ingredient[];
  locations: StorageLocation[];
  suppliers: Supplier[];
  batches: Batch[];
  movements: StockMovement[];
  purchaseOrders: PurchaseOrder[];
  alerts: Alert[];
  erasureRequests: ErasureRequest[];
  settings: SystemSettings;
}

export const INITIAL_STATE: DemoState = {
  currentUserId: null,
  users: DEMO_USERS,
  ingredients: DEMO_INGREDIENTS,
  locations: DEMO_LOCATIONS,
  suppliers: DEMO_SUPPLIERS,
  batches: DEMO_BATCHES,
  movements: DEMO_MOVEMENTS,
  purchaseOrders: DEMO_PURCHASE_ORDERS,
  alerts: DEMO_ALERTS,
  erasureRequests: DEMO_ERASURE_REQUESTS,
  settings: DEMO_SETTINGS,
};

/** Shape exposed to consumers by `useSession()`. */
export interface SessionApi extends DemoState {
  currentUser: User | null;
  role: Role | null;
  isAuthenticated: boolean;
  /**
   * Live-mode bearer token (FE-3). Null in demo mode and after sign-out.
   * Held in memory only — never persisted to localStorage.
   */
  accessToken: string | null;
  /** Demo-only: switches the active user so role gating can be inspected. */
  signIn: (userId: string) => void;
  /** Live: adopts the identity + JWT returned by AuthService `/api/auth/login`. */
  signInLive: (result: LoginApiResponse) => void;
  signOut: () => void;

  addIngredient: (ingredient: Ingredient) => void;
  updateIngredient: (id: string, patch: Partial<Ingredient>) => void;
  addSupplier: (supplier: Supplier) => void;
  updateSupplier: (id: string, patch: Partial<Supplier>) => void;
  addLocation: (location: StorageLocation) => void;
  updateLocation: (id: string, patch: Partial<StorageLocation>) => void;

  /** Movement type prefill for the record-a-movement form. */
  defaultMovementType: MovementType;
  recordMovement: (movement: Omit<StockMovement, "id" | "performedAt">) => void;
  receiveBatch: (batch: Batch) => void;

  addPurchaseOrder: (po: PurchaseOrder) => void;
  updatePurchaseOrder: (id: string, patch: Partial<PurchaseOrder>) => void;
  transitionPurchaseOrder: (id: string, next: PoStatus, actorId: string) => void;

  acknowledgeAlert: (id: string, userId: string) => void;

  addUser: (user: User) => void;
  updateUser: (id: string, patch: Partial<User>) => void;
  requestErasure: (subjectUserId: string) => void;

  updateSettings: (patch: Partial<SystemSettings>) => void;
  resetDemo: () => void;

  /**
   * Live mode only: replaces the data collections with what the services
   * reported. The collections are replaced wholesale, so the seeded demo rows
   * never survive into a live session (see `useLiveHydration`).
   */
  replaceLiveState: (live: Partial<DemoState>) => void;
}

/* ------------------------------------------------------------ helpers */

let idCounter = 0;

/** Unique-enough id for locally created demo records. */
export function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Applies a quantity delta to a batch and recomputes its status.
 * FR-BATCH-3: `depleted` when quantity_remaining reaches 0.
 * FR-BATCH-4: `expired` when expiry_date has passed with stock remaining.
 */
export function applyBatchDelta(batch: Batch, delta: number): Batch {
  const next = Math.max(0, Math.round((batch.quantityRemaining + delta) * 1000) / 1000);
  const depleted = next <= 0;
  const expired = !depleted && batch.expiryDate !== null && batch.expiryDate < todayIso();
  return {
    ...batch,
    quantityRemaining: next,
    status: depleted ? "depleted" : expired ? "expired" : "open",
  };
}

export function advanceBatchInList(
  batches: Batch[],
  batchId: string,
  delta: number,
): Batch[] {
  return batches.map((b) => (b.id === batchId ? applyBatchDelta(b, delta) : b));
}

/**
 * Consumes/wastes without a batch spread the quantity across the ingredient's
 * open batches in FEFO order until satisfied, producing one movement per
 * affected batch (FR-MOV-3a).
 */
export function allocateAcrossBatchesFefo(
  batches: Batch[],
  ingredientId: string,
  quantity: number,
): Array<{ batch: Batch; quantity: number }> {
  const open = batches
    .filter((b) => b.ingredientId === ingredientId && b.quantityRemaining > 0)
    // FR-BATCH-6: expiry ASC NULLS LAST, then received_date ASC (FIFO fallback)
    .sort((a, b) => {
      if (a.expiryDate && b.expiryDate) return a.expiryDate.localeCompare(b.expiryDate);
      if (a.expiryDate) return -1;
      if (b.expiryDate) return 1;
      return a.receivedDate.localeCompare(b.receivedDate);
    });

  const allocations: Array<{ batch: Batch; quantity: number }> = [];
  let remaining = quantity;

  for (const batch of open) {
    if (remaining <= 0) break;
    const take = Math.min(batch.quantityRemaining, remaining);
    if (take <= 0) continue;
    allocations.push({ batch, quantity: take });
    remaining -= take;
  }

  return allocations;
}