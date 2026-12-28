/**
 * HTTP client for the SmartServe backend services.
 *
 * IMPORTANT — data source
 * -----------------------
 * The frontend talks to three .NET services:
 *   - AuthService       (auth)      issues the JWT and owns users
 *   - InventoryService  (inventory) ingredients, batches, movements, POs, alerts
 *   - ReportingService  (reporting) dashboard and read-only reports
 *
 * These calls are only used when the app is configured for live mode
 * (`NEXT_PUBLIC_DATA_SOURCE=live`). With no database reachable the services
 * refuse to start, so the default `demo` source keeps the UI usable and clearly
 * labelled as demo data. Nothing here fabricates a successful response for a
 * live call: a failure is surfaced as `ApiError` so callers can fall back
 * explicitly rather than silently showing stale numbers as if they were real.
 *
 * FE-3: the JWT obtained at login is attached to every subsequent call.
 *
 * The response shapes below mirror the .NET contracts exactly (default
 * System.Text.Json camelCases the wire names). Cost fields are `number | null`
 * because the services shape them out for cost-blind roles (FE-6, SRS §4.1
 * rows 27–28) — for Kitchen Staff and Storekeeper the field is OMITTED from the
 * JSON, not merely null, so it arrives as `undefined` and is treated the same.
 */

export type DataSource = "demo" | "live";

/**
 * Alert severity, as emitted by `AlertSeverities` on the Inventory Service:
 * "info" | "warning" | "critical". The values are identical to the frontend
 * `AlertSeverity` union, so no translation is needed.
 */
export type AlertSeverity = "info" | "warning" | "critical";

export const API_BASE_URLS = {
  auth: process.env.NEXT_PUBLIC_API_AUTH_URL ?? "http://localhost:5100",
  inventory: process.env.NEXT_PUBLIC_API_INVENTORY_URL ?? "http://localhost:5101",
  reporting: process.env.NEXT_PUBLIC_API_REPORTING_URL ?? "http://localhost:5102",
} as const;

export const DATA_SOURCE: DataSource =
  process.env.NEXT_PUBLIC_DATA_SOURCE === "live" ? "live" : "demo";

/** True when the app is configured to use the real services. */
export const isLiveMode = DATA_SOURCE === "live";

/** Thrown for any non-2xx response or transport failure. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }

  /** True when the caller lacks the permission (SRS §4.1 / US-K4). */
  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }
}

type ServiceName = keyof typeof API_BASE_URLS;

function buildUrl(service: ServiceName, path: string, query?: Record<string, unknown>): string {
  const base = API_BASE_URLS[service].replace(/\/$/, "");
  const url = new URL(`${base}${path.startsWith("/") ? path : `/${path}`}`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === "") continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

async function request<T>(
  service: ServiceName,
  path: string,
  init: RequestInit & {
    token?: string | null;
    timeoutMs?: number;
    query?: Record<string, unknown>;
  } = {},
): Promise<T> {
  const { token, timeoutMs = 15_000, query, ...rest } = init;

  const controller = new AbortController();
  const timer =
    typeof window === "undefined"
      ? null
      : window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(buildUrl(service, path, query), {
      ...rest,
      signal: controller.signal,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(rest.headers ?? {}),
      },
    });

    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
    const payload: unknown = text ? safeParse(text) : null;

    if (!response.ok) {
      const problem = payload as { code?: string; message?: string; title?: string } | null;
      throw new ApiError(
        response.status,
        problem?.code ?? "http_error",
        problem?.message ?? problem?.title ?? `Request failed with status ${response.status}`,
      );
    }

    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // Abort / network failure — the caller decides whether to fall back to demo.
    throw new ApiError(0, "network_error", describeTransportError(error));
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function describeTransportError(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError") {
    return "The request timed out.";
  }
  if (error instanceof TypeError) {
    return "The service is unreachable. It may not be running, or the database is not configured.";
  }
  return error instanceof Error ? error.message : "Unknown network error.";
}

/* ------------------------------------------------------------------ auth */

/** Mirrors `LoginResponse` on the AuthService. */
export interface LoginApiResponse {
  token: string;
  expiresAt: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    isActive: boolean;
    mustResetPassword: boolean;
    lastLoginAt: string | null;
    grantedPermissions: string[];
    canViewCosts: boolean;
  };
}

export const authApi = {
  login: (email: string, password: string) =>
    request<LoginApiResponse>("auth", "/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  me: (token: string) => request<LoginApiResponse["user"]>("auth", "/api/auth/me", { token }),

  changePassword: (token: string, body: { currentPassword: string; newPassword: string }) =>
    request<void>("auth", "/api/auth/me/password", {
      token,
      method: "POST",
      body: JSON.stringify(body),
    }),

  requestOwnErasure: (token: string) =>
    request<void>("auth", "/api/auth/me/erasure", { token, method: "POST" }),

  /** FR-AUTH-5: list staff accounts (owners only). */
  users: (token: string) => request<UserDto[]>("auth", "/api/auth/users", { token }),

  /** FR-AUTH-4: invite a staff account (owners only). */
  createUser: (
    token: string,
    body: { name: string; email: string; role: string; temporaryPassword: string },
  ) =>
    request<UserDto>("auth", "/api/auth/users", {
      token,
      method: "POST",
      body: JSON.stringify(body),
    }),

  /** FR-AUTH-4: edit a staff account (owners only). */
  updateUser: (
    token: string,
    id: string,
    body: { name?: string | null; email?: string | null; role?: string | null; isActive?: boolean | null },
  ) =>
    request<UserDto>("auth", `/api/auth/users/${id}`, {
      token,
      method: "PUT",
      body: JSON.stringify(body),
    }),

  /** FR-AUTH-3: reset another user's password (owners only). */
  resetUserPassword: (token: string, id: string, newPassword: string) =>
    request<void>("auth", `/api/auth/users/${id}/reset-password`, {
      token,
      method: "POST",
      body: JSON.stringify({ newPassword }),
    }),

  /** FR-ERS-3: list erasure requests (owners only). */
  erasureRequests: (token: string) =>
    request<ErasureRequestDto[]>("auth", "/api/auth/erasure-requests", { token }),
};

/** Mirrors `UserResponse`. */
export interface UserDto {
  id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  mustResetPassword: boolean;
  lastLoginAt: string | null;
  grantedPermissions: string[];
  canViewCosts: boolean;
}

/** Mirrors `ErasureRequestResponse`. */
export interface ErasureRequestDto {
  id: number;
  subjectUserId: string;
  subjectName: string;
  requestedAt: string;
  processedAt: string | null;
  status: string;
  processedByUserId: string | null;
}

/* ------------------------------------------------------------- inventory */

/** Envelope matching `PagedResult<T>` on the Inventory Service (FR-MOV-9). */
export interface PagedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

const auth = (token: string) => ({ token });

/** Mirrors `IngredientResponse`. Cost fields null/omitted for cost-blind roles. */
export interface IngredientDto {
  id: string;
  name: string;
  category: string;
  uom: string;
  costPerUnit: number | null;
  lowStockThreshold: number;
  expiryAlertLeadDays: number;
  preferredSupplierId: string | null;
  isActive: boolean;
}

/** Mirrors `CreateIngredientRequest`. */
export interface CreateIngredientBody {
  name: string;
  category?: string | null;
  uom: string;
  costPerUnit: number;
  lowStockThreshold: number;
  expiryAlertLeadDays: number;
  preferredSupplierId?: string | null;
}

/** Mirrors `UpdateIngredientRequest` — every field is optional. */
export interface UpdateIngredientBody {
  name?: string | null;
  category?: string | null;
  costPerUnit?: number | null;
  lowStockThreshold?: number | null;
  expiryAlertLeadDays?: number | null;
}

/** Mirrors `SupplierResponse`. */
export interface SupplierDto {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  paymentTerms: string;
  notes: string;
  isActive: boolean;
}

/** Mirrors `CreateSupplierRequest`. */
export interface CreateSupplierBody {
  name: string;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  paymentTerms?: string | null;
  notes?: string | null;
}

/** Mirrors `UpdateSupplierRequest` — every field is optional. */
export interface UpdateSupplierBody {
  name?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  paymentTerms?: string | null;
  notes?: string | null;
}

/** Mirrors `LocationResponse`. */
export interface LocationDto {
  id: string;
  name: string;
  type: string;
  isActive: boolean;
}

/** Mirrors `CreateLocationRequest`. */
export interface CreateLocationBody {
  name: string;
  type: string;
}

/** Mirrors `UpdateLocationRequest`. */
export interface UpdateLocationBody {
  name?: string | null;
  type?: string | null;
}

/** Mirrors `PoResponse`. */
export interface PoDto {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  status: string;
  createdByUserId: string;
  approvedByUserId: string | null;
  createdAt: string;
  approvedAt: string | null;
  expectedDeliveryDate: string;
  submittedAt: string | null;
  notes: string;
  lineCount: number;
  totalAmount: number | null;
  lines: Array<{
    id: string;
    ingredientId: string;
    quantity: number;
    uom: string;
    unitPrice: number | null;
    receivedQuantity: number;
  }>;
}

/** Mirrors `BatchViewResponse`. */
export interface BatchDto {
  id: string;
  reference: string;
  ingredientId: string;
  ingredientName: string;
  supplierId: string | null;
  supplierName: string | null;
  supplierLotNumber: string | null;
  purchaseOrderId: string | null;
  locationId: string;
  locationName: string;
  quantityReceived: number;
  quantityRemaining: number;
  uom: string;
  costPerUnit: number | null;
  receivedDate: string;
  expiryDate: string | null;
  status: string;
}

/** Mirrors `MovementViewResponse`. */
export interface MovementDto {
  id: string;
  movementType: string;
  batchId: string | null;
  batchReference: string | null;
  ingredientId: string;
  ingredientName: string;
  quantity: number;
  uom: string;
  fromLocationId: string | null;
  fromLocationName: string | null;
  toLocationId: string | null;
  toLocationName: string | null;
  reason: string | null;
  transferGroupId: string | null;
  performedByUserId: string;
  performedAt: string;
  notes: string | null;
  costImpact: number | null;
  purchaseOrderId: string | null;
  poNumber: string | null;
  supplierId: string | null;
  supplierName: string | null;
}

/** Mirrors `MovementResultResponse` — a write may fan out across batches. */
export interface MovementResultDto {
  movements: MovementDto[];
  affectedBatchCount: number;
}

/** Mirrors `AlertResponse`. Severity values match `AlertSeverities` on the server. */
export interface AlertDto {
  id: string;
  alertType: string;
  severity: AlertSeverity;
  ingredientId: string | null;
  batchId: string | null;
  purchaseOrderId: string | null;
  message: string;
  createdAt: string;
  acknowledgedAt: string | null;
  acknowledgedByUserId: string | null;
}

export const inventoryApi = {
  ingredients: (token: string) =>
    request<IngredientDto[]>("inventory", "/api/ingredients", auth(token)),

  createIngredient: (token: string, body: CreateIngredientBody) =>
    request<IngredientDto>("inventory", "/api/ingredients", {
      ...auth(token),
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateIngredient: (token: string, id: string, body: UpdateIngredientBody) =>
    request<IngredientDto>("inventory", `/api/ingredients/${id}`, {
      ...auth(token),
      method: "PUT",
      body: JSON.stringify(body),
    }),

  /**
   * FR-BATCH-4/6: the backend lists the batches of ONE ingredient in FEFO
   * order and returns a plain array (not a paged envelope), so `ingredientId`
   * is required here.
   */
  batches: (token: string, ingredientId: string, options?: { openOnly?: boolean }) =>
    request<BatchDto[]>("inventory", "/api/batches", {
      ...auth(token),
      query: { ingredientId, openOnly: options?.openOnly ?? false },
    }),

  batch: (token: string, id: string) =>
    request<BatchDto>("inventory", `/api/batches/${id}`, auth(token)),

  suppliers: (token: string) =>
    request<SupplierDto[]>("inventory", "/api/suppliers", auth(token)),

  createSupplier: (token: string, body: CreateSupplierBody) =>
    request<SupplierDto>("inventory", "/api/suppliers", {
      ...auth(token),
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateSupplier: (token: string, id: string, body: UpdateSupplierBody) =>
    request<SupplierDto>("inventory", `/api/suppliers/${id}`, {
      ...auth(token),
      method: "PUT",
      body: JSON.stringify(body),
    }),

  locations: (token: string) =>
    request<LocationDto[]>("inventory", "/api/locations", auth(token)),

  createLocation: (token: string, body: CreateLocationBody) =>
    request<LocationDto>("inventory", "/api/locations", {
      ...auth(token),
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateLocation: (token: string, id: string, body: UpdateLocationBody) =>
    request<LocationDto>("inventory", `/api/locations/${id}`, {
      ...auth(token),
      method: "PUT",
      body: JSON.stringify(body),
    }),

  /** FR-MOV-9: filterable, paginated movement ledger. */
  movements: (
    token: string,
    query?: {
      ingredientId?: string;
      batchId?: string;
      movementType?: string;
      performedByUserId?: string;
      from?: string;
      to?: string;
      page?: number;
      pageSize?: number;
    },
  ) =>
    request<PagedResult<MovementDto>>("inventory", "/api/movements", {
      ...auth(token),
      query: { page: 1, pageSize: 50, ...query },
    }),

  /**
   * FR-MOV-3a: `batchId` is optional. Omit it and the quantity is spread across
   * open batches in FEFO order, producing one movement per affected batch.
   */
  recordWaste: (
    token: string,
    body: { ingredientId: string; batchId?: string | null; quantity: number; uom: string; reason: string; notes?: string },
  ) =>
    request<MovementResultDto>("inventory", "/api/movements/waste", {
      ...auth(token),
      method: "POST",
      body: JSON.stringify(body),
    }),

  recordConsume: (
    token: string,
    body: { ingredientId: string; batchId: string; quantity: number; uom: string; notes?: string },
  ) =>
    request<MovementResultDto>("inventory", "/api/movements/consume", {
      ...auth(token),
      method: "POST",
      body: JSON.stringify(body),
    }),

  recordAdjust: (
    token: string,
    body: { ingredientId: string; batchId: string; quantityDelta: number; uom: string; reason: string; notes?: string },
  ) =>
    request<MovementResultDto>("inventory", "/api/movements/adjust", {
      ...auth(token),
      method: "POST",
      body: JSON.stringify(body),
    }),

  recordReceive: (
    token: string,
    body: {
      ingredientId: string;
      supplierId: string;
      locationId: string;
      quantity: number;
      uom: string;
      receivedDate: string;
      expiryDate?: string | null;
      supplierLotNumber?: string | null;
      costPerUnit?: number | null;
      notes?: string | null;
    },
  ) =>
    request<MovementResultDto>("inventory", "/api/movements/receive", {
      ...auth(token),
      method: "POST",
      body: JSON.stringify(body),
    }),

  recordTransfer: (
    token: string,
    body: { batchId: string; fromLocationId: string; toLocationId: string; quantity: number; uom: string; reason?: string; notes?: string },
  ) =>
    request<MovementResultDto>("inventory", "/api/movements/transfer", {
      ...auth(token),
      method: "POST",
      body: JSON.stringify(body),
    }),

  alerts: (token: string) => request<AlertDto[]>("inventory", "/api/alerts", auth(token)),

  acknowledgeAlert: (token: string, alertId: string) =>
    request<void>("inventory", `/api/alerts/${alertId}/acknowledge`, { ...auth(token), method: "POST" }),

  /**
   * The Inventory Service lists purchase orders as a PLAIN ARRAY — its
   * `GET /api/purchase-orders` action returns `ActionResult<IReadOnlyList<PoResponse>>`
   * and is not paginated (it filters by `status` / `supplierId` only). So this
   * must NOT be typed as `PagedResult<PoDto>`: reading `.items` off it yields
   * `undefined` and `.map` throws.
   */
  purchaseOrders: (token: string, query?: { status?: string; supplierId?: string }) =>
    request<PoDto[]>("inventory", "/api/purchase-orders", {
      ...auth(token),
      query,
    }),

  purchaseOrder: (token: string, id: string) =>
    request<PoDto>("inventory", `/api/purchase-orders/${id}`, auth(token)),

  transitionPurchaseOrder: (token: string, id: string, targetStatus: string, reason?: string) =>
    request<PoDto>("inventory", `/api/purchase-orders/${id}/transition`, {
      ...auth(token),
      method: "POST",
      body: JSON.stringify({ targetStatus, reason }),
    }),
};

/* ------------------------------------------------------------- reporting */

/**
 * Mirrors `DashboardResponse` on the Reporting Service (FR-RPT-1).
 * Cost totals (`recentWasteTotalCostImpact`) are null/omitted for cost-blind
 * roles. `lastRefreshed` is "HH:mm" local wall-clock per FR-RPT-6.
 */
export interface DashboardDto {
  lastRefreshed: string;
  canViewCosts: boolean;
  // Section 1 — stock status
  totalIngredients: number;
  activeIngredientCount: number;
  totalBatches: number;
  openBatchCount: number;
  depletedBatchCount: number;
  expiredBatchCount: number;
  // Section 2 — expiry watch
  expiringSoonBatchCount: number;
  alreadyExpiredBatchCount: number;
  // Section 3 — recent waste (30-day window)
  recentWasteEventCount: number;
  recentWasteQuantity: number | null;
  recentWasteTotalCostImpact: number | null;
  // Section 4 — pending purchase orders
  pendingPoCount: number;
  pendingPoLineCount: number;
  // Section 5 — low-stock alerts
  lowStockAlertCount: number;
}

/** Mirrors `ExpiringBatchResponse` (FR-RPT-2). */
export interface ExpiringBatchDto {
  batchId: string;
  reference: string;
  ingredientId: string;
  ingredientName: string;
  locationId: string;
  locationName: string;
  quantityRemaining: number;
  uom: string;
  receivedDate: string;
  expiryDate: string;
  daysUntilExpiry: number;
  expiryAlertLeadDays: number;
  costPerUnit: number | null;
  totalCostImpact: number | null;
}

/** Mirrors `WasteEventResponse` (FR-RPT-3). */
export interface WasteEventDto {
  movementId: string;
  movementType: string;
  batchId: string | null;
  ingredientId: string;
  ingredientName: string;
  quantity: number;
  uom: string;
  reason: string | null;
  fromLocationId: string | null;
  toLocationId: string | null;
  performedByUserId: string | null;
  performedAt: string;
  notes: string | null;
  costImpact: number | null;
}

/** Mirrors `WasteSummaryResponse`. */
export interface WasteSummaryDto {
  totalEvents: number;
  totalQuantity: number;
  totalCostImpact: number | null;
  from: string | null;
  to: string | null;
  canViewCosts: boolean;
}

/** Mirrors `StockByIngredientResponse` (FR-RPT-4). */
export interface StockByIngredientDto {
  ingredientId: string;
  ingredientName: string;
  locationId: string;
  locationName: string;
  quantityRemaining: number;
  uom: string;
  lowStockThreshold: number;
  isLowStock: boolean;
  openBatchCount: number;
  costPerUnit: number | null;
  totalValue: number | null;
}

/** Mirrors `StockByIngredientReportResponse` — note the nested paged envelope. */
export interface StockByIngredientReportDto {
  items: PagedResult<StockByIngredientDto>;
  lowStockCount: number;
  canViewCosts: boolean;
}

/** Mirrors `WasteReportResponse`. */
export interface WasteReportDto {
  summary: WasteSummaryDto;
  events: PagedResult<WasteEventDto>;
}

export const reportingApi = {
  dashboard: (token: string) =>
    request<DashboardDto>("reporting", "/api/reports/dashboard", auth(token)),

  expiringSoon: (token: string, query?: { locationId?: string; page?: number; pageSize?: number }) =>
    request<PagedResult<ExpiringBatchDto>>("reporting", "/api/reports/expiring-soon", {
      ...auth(token),
      query: { page: 1, pageSize: 50, ...query },
    }),

  waste: (token: string, query?: { from?: string; to?: string; page?: number; pageSize?: number }) =>
    request<WasteReportDto>("reporting", "/api/reports/waste", {
      ...auth(token),
      query: { page: 1, pageSize: 50, ...query },
    }),

  stockByIngredient: (token: string, query?: { locationId?: string; page?: number; pageSize?: number }) =>
    request<StockByIngredientReportDto>(
      "reporting",
      "/api/reports/stock-by-ingredient",
      { ...auth(token), query: { page: 1, pageSize: 50, ...query } },
    ),
};