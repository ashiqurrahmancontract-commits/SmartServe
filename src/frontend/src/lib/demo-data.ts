/**
 * Demo data for the SmartServe UI.
 *
 * ============================ IMPORTANT ============================
 * This module contains IN-MEMORY DEMO DATA ONLY. It is not connected
 * to PostgreSQL or to any backend service. Nothing here is persisted:
 * a page refresh resets all mutations.
 *
 * It exists so the interface can be developed and reviewed before the
 * backend services and database credentials are available. When the
 * Auth / Inventory / Reporting services are live, `src/lib/api.ts`
 * replaces these reads with real HTTP calls and this file is deleted.
 * ==================================================================
 *
 * Dates are generated relative to "today" so the dashboard always shows a
 * realistic mix of expired, expiring-soon, and healthy stock.
 */

import type {
  Alert,
  Batch,
  BatchView,
  DashboardData,
  ErasureRequest,
  Ingredient,
  MovementView,
  PoView,
  PurchaseOrder,
  StockMovement,
  StockSummary,
  StorageLocation,
  Supplier,
  SystemSettings,
  User,
} from "./types";

/* -------------------------------------------------------------- utils */

const DAY_MS = 86_400_000;

/** ISO date (YYYY-MM-DD) offset from today. */
function isoDay(offsetDays: number, from = new Date()): string {
  return new Date(from.getTime() + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** ISO timestamp offset from now. */
function isoTime(offsetHours: number, from = new Date()): string {
  return new Date(from.getTime() + offsetHours * 3_600_000).toISOString();
}

const daysUntil = (isoDate: string | null): number | null => {
  if (!isoDate) return null;
  const target = new Date(`${isoDate}T00:00:00`).getTime();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target - today.getTime()) / DAY_MS);
};

/* --------------------------------------------------- System settings */

export const DEMO_SETTINGS: SystemSettings = {
  restaurantName: "Trattoria Demo",
  wasteTrendThresholdEur: 100,
};

/* ------------------------------------------------------------- Users */

export const DEMO_USERS: User[] = [
  {
    id: "usr-owner",
    name: "Giulia Bianchi",
    email: "giulia.bianchi@smartserve.local",
    role: "owner",
    isActive: true,
    mustResetPassword: false,
    lastLoginAt: isoTime(-5),
  },
  {
    id: "usr-manager",
    name: "Marco Rossi",
    email: "marco.rossi@smartserve.local",
    role: "manager",
    isActive: true,
    mustResetPassword: false,
    lastLoginAt: isoTime(-2),
  },
  {
    id: "usr-kitchen",
    name: "Anna Ferri",
    email: "anna.ferri@smartserve.local",
    role: "kitchen_staff",
    isActive: true,
    mustResetPassword: false,
    lastLoginAt: isoTime(-1),
  },
  {
    id: "usr-kitchen2",
    name: "Luca Conti",
    email: "luca.conti@smartserve.local",
    role: "kitchen_staff",
    isActive: true,
    mustResetPassword: false,
    lastLoginAt: isoTime(-26),
  },
  {
    id: "usr-store",
    name: "Paolo Greco",
    email: "paolo.greco@smartserve.local",
    role: "storekeeper",
    isActive: true,
    mustResetPassword: false,
    lastLoginAt: isoTime(-3),
  },
  {
    id: "usr-store2",
    name: "Sara Bruno",
    email: "sara.bruno@smartserve.local",
    role: "storekeeper",
    isActive: true,
    mustResetPassword: true,
    lastLoginAt: null,
  },
  {
    id: "usr-former",
    name: "Davide Costa",
    email: "davide.costa@smartserve.local",
    role: "kitchen_staff",
    isActive: false,
    mustResetPassword: false,
    lastLoginAt: isoTime(-24 * 40),
  },
];

export const DEMO_ERASURE_REQUESTS: ErasureRequest[] = [
  {
    id: "ers-1",
    subjectUserId: "usr-former",
    requestedAt: isoTime(-24 * 12),
    processedAt: isoTime(-24 * 10),
    status: "processed",
    processedByUserId: "usr-owner",
  },
];

/* --------------------------------------------------------- Locations */

export const DEMO_LOCATIONS: StorageLocation[] = [
  { id: "loc-dry", name: "Dry Store", type: "dry", isActive: true },
  { id: "loc-cold", name: "Cold Store", type: "cold", isActive: true },
  { id: "loc-freezer", name: "Freezer", type: "frozen", isActive: true },
  { id: "loc-bar", name: "Bar", type: "bar", isActive: true },
  { id: "loc-bakery", name: "Bakery Section", type: "dry", isActive: true },
  { id: "loc-walkin", name: "Walk-in Fridge", type: "cold", isActive: false },
];

/* ---------------------------------------------------------- Suppliers */

export const DEMO_SUPPLIERS: Supplier[] = [
  {
    id: "sup-fresh",
    name: "Verde Fresco",
    contactPerson: "Elena Moretti",
    phone: "+39 055 234 1188",
    email: "ordini@verdefresco.example",
    address: "Via delle Ortive 14, Firenze",
    paymentTerms: "Net 15",
    notes: "Daily delivery before 06:30. Organic certified.",
    isActive: true,
    ingredientCount: 12,
  },
  {
    id: "sup-butcher",
    name: "Macelleria San Marco",
    contactPerson: "Marco Rinaldi",
    phone: "+39 055 987 4420",
    email: "vendite@macELLERiasanmarco.example",
    address: "Via San Marco 3, Firenze",
    paymentTerms: "Net 7",
    notes: "Butcher requests 24h notice for large cuts.",
    isActive: true,
    ingredientCount: 8,
  },
  {
    id: "sup-dairy",
    name: "Latticini Toscana",
    contactPerson: "Sara Bellini",
    phone: "+39 055 456 7731",
    email: "ordini@latticinitoscana.example",
    address: "Via dell'Artigianato 22, Scandicci",
    paymentTerms: "Net 30",
    notes: "Dairy and cheese specialist.",
    isActive: true,
    ingredientCount: 9,
  },
  {
    id: "sup-dry",
    name: "Dispensa Milano",
    contactPerson: "Pietro Gallo",
    phone: "+39 02 8811 9045",
    email: "commerciale@dispensamilano.example",
    address: "Via Quaranta 8, Milano",
    paymentTerms: "Net 30",
    notes: "Dry goods, flour, sugar, pulses. Ships twice weekly.",
    isActive: true,
    ingredientCount: 21,
  },
  {
    id: "sup-beverage",
    name: "Vini & Bevande Sud",
    contactPerson: "Chiara Leone",
    phone: "+39 080 332 6654",
    email: "ordini@viniebevandesud.example",
    address: "Corso Italia 44, Bari",
    paymentTerms: "Net 15",
    notes: "Wine, spirits, and soft drinks.",
    isActive: true,
    ingredientCount: 15,
  },
  {
    id: "sup-seafood",
    name: "Mare Vivo",
    contactPerson: "Giuseppe Arena",
    phone: "+39 055 210 5580",
    email: "ordini@marevivo.example",
    address: "Via dei Portici 6, Livorno",
    paymentTerms: "Net 7",
    notes: "Fish delivery Tue/Fri. Currently inactive during summer pause.",
    isActive: false,
    ingredientCount: 4,
  },
];

/* -------------------------------------------------------- Ingredients */

export const DEMO_INGREDIENTS: Ingredient[] = [
  // Produce
  { id: "ing-tomato", name: "San Marzano Tomatoes", category: "Produce", uom: "kg", costPerUnit: 4.8, lowStockThreshold: 5, expiryAlertLeadDays: 5, preferredSupplierId: "sup-fresh", isActive: true },
  { id: "ing-basil", name: "Fresh Basil", category: "Produce", uom: "g", costPerUnit: 0.032, lowStockThreshold: 200, expiryAlertLeadDays: 3, preferredSupplierId: "sup-fresh", isActive: true },
  { id: "ing-mozzarella", name: "Mozzarella Fior di Latte", category: "Dairy", uom: "kg", costPerUnit: 11.5, lowStockThreshold: 3, expiryAlertLeadDays: 4, preferredSupplierId: "sup-dairy", isActive: true },
  { id: "ing-parmigiano", name: "Parmigiano Reggiano 24m", category: "Dairy", uom: "kg", costPerUnit: 24.0, lowStockThreshold: 2, expiryAlertLeadDays: 30, preferredSupplierId: "sup-dairy", isActive: true },
  { id: "ing-burrata", name: "Burrata Pugliese", category: "Dairy", uom: "pcs", costPerUnit: 3.2, lowStockThreshold: 10, expiryAlertLeadDays: 3, preferredSupplierId: "sup-dairy", isActive: true },
  { id: "ing-oliveoil", name: "Extra Virgin Olive Oil", category: "Pantry", uom: "l", costPerUnit: 9.9, lowStockThreshold: 8, expiryAlertLeadDays: 60, preferredSupplierId: "sup-dry", isActive: true },
  { id: "ing-flour", name: "Type 00 Flour", category: "Pantry", uom: "kg", costPerUnit: 1.35, lowStockThreshold: 20, expiryAlertLeadDays: 60, preferredSupplierId: "sup-dry", isActive: true },
  { id: "ing-semolina", name: "Semolina Rimacinata", category: "Pantry", uom: "kg", costPerUnit: 1.1, lowStockThreshold: 15, expiryAlertLeadDays: 60, preferredSupplierId: "sup-dry", isActive: true },
  { id: "ing-sugar", name: "Caster Sugar", category: "Pantry", uom: "kg", costPerUnit: 1.15, lowStockThreshold: 10, expiryAlertLeadDays: 90, preferredSupplierId: "sup-dry", isActive: true },
  { id: "ing-butter", name: "Unsalted Butter", category: "Dairy", uom: "kg", costPerUnit: 8.4, lowStockThreshold: 5, expiryAlertLeadDays: 21, preferredSupplierId: "sup-dairy", isActive: true },
  { id: "ing-egg", name: "Free-Range Eggs", category: "Dairy", uom: "pcs", costPerUnit: 0.42, lowStockThreshold: 60, expiryAlertLeadDays: 14, preferredSupplierId: "sup-fresh", isActive: true },
  { id: "ing-beef", name: "Beef Brisket", category: "Meat", uom: "kg", costPerUnit: 22.5, lowStockThreshold: 6, expiryAlertLeadDays: 4, preferredSupplierId: "sup-butcher", isActive: true },
  { id: "ing-pork", name: "Pork Shoulder", category: "Meat", uom: "kg", costPerUnit: 12.8, lowStockThreshold: 8, expiryAlertLeadDays: 4, preferredSupplierId: "sup-butcher", isActive: true },
  { id: "ing-chicken", name: "Chicken Thigh (boneless)", category: "Meat", uom: "kg", costPerUnit: 9.6, lowStockThreshold: 10, expiryAlertLeadDays: 4, preferredSupplierId: "sup-butcher", isActive: true },
  { id: "ing-salmon", name: "Atlantic Salmon Fillet", category: "Seafood", uom: "kg", costPerUnit: 18.9, lowStockThreshold: 4, expiryAlertLeadDays: 3, preferredSupplierId: "sup-seafood", isActive: true },
  { id: "ing-wine-red", name: "Chianti Classico Riserva", category: "Beverage", uom: "l", costPerUnit: 32.0, lowStockThreshold: 12, expiryAlertLeadDays: 365, preferredSupplierId: "sup-beverage", isActive: true },
  { id: "ing-wine-white", name: "Vermentino di Sardegna", category: "Beverage", uom: "l", costPerUnit: 14.5, lowStockThreshold: 12, expiryAlertLeadDays: 365, preferredSupplierId: "sup-beverage", isActive: true },
  { id: "ing-gin", name: "London Dry Gin", category: "Beverage", uom: "l", costPerUnit: 28.0, lowStockThreshold: 6, expiryAlertLeadDays: 365, preferredSupplierId: "sup-beverage", isActive: true },
  { id: "ing-cola", name: "Cola Syrup", category: "Beverage", uom: "l", costPerUnit: 4.2, lowStockThreshold: 10, expiryAlertLeadDays: 90, preferredSupplierId: "sup-beverage", isActive: true },
  { id: "ing-onion", name: "Yellow Onions", category: "Produce", uom: "kg", costPerUnit: 1.8, lowStockThreshold: 15, expiryAlertLeadDays: 21, preferredSupplierId: "sup-fresh", isActive: true },
  { id: "ing-garlic", name: "Garlic", category: "Produce", uom: "kg", costPerUnit: 6.4, lowStockThreshold: 2, expiryAlertLeadDays: 30, preferredSupplierId: "sup-fresh", isActive: true },
  { id: "ing-mushroom", name: "Champignons", category: "Produce", uom: "kg", costPerUnit: 7.2, lowStockThreshold: 3, expiryAlertLeadDays: 4, preferredSupplierId: "sup-fresh", isActive: true },
  { id: "ing-potato", name: "Floury Potatoes", category: "Produce", uom: "kg", costPerUnit: 1.6, lowStockThreshold: 25, expiryAlertLeadDays: 21, preferredSupplierId: "sup-fresh", isActive: true },
  { id: "ing-lemon", name: "Unwaxed Lemons", category: "Produce", uom: "pcs", costPerUnit: 0.55, lowStockThreshold: 40, expiryAlertLeadDays: 14, preferredSupplierId: "sup-fresh", isActive: true },
];

/* ------------------------------------------------------------- Batches */

interface SeedBatch {
  ref: string;
  ingredientId: string;
  supplierId: string | null;
  locationId: string;
  received: number;
  remaining: number;
  expiryOffset: number | null;
  cost: number;
  lot?: string;
  status?: Batch["status"];
}

const BATCH_SEEDS: SeedBatch[] = [
  // Tomatoes — one batch expiring today (critical), one fresh
  { ref: "B-8F21", ingredientId: "ing-tomato", supplierId: "sup-fresh", locationId: "loc-cold", received: 8, remaining: 1.2, expiryOffset: 0, cost: 4.8, lot: "VF-4412" },
  { ref: "B-8F34", ingredientId: "ing-tomato", supplierId: "sup-fresh", locationId: "loc-cold", received: 12, remaining: 9.5, expiryOffset: 6, cost: 4.6, lot: "VF-4478" },
  // Basil — low stock, expiring
  { ref: "B-7A09", ingredientId: "ing-basil", supplierId: "sup-fresh", locationId: "loc-cold", received: 500, remaining: 90, expiryOffset: 1, cost: 0.032, lot: "VF-4390" },
  // Mozzarella
  { ref: "B-6D77", ingredientId: "ing-mozzarella", supplierId: "sup-dairy", locationId: "loc-cold", received: 6, remaining: 1.4, expiryOffset: 2, cost: 11.5, lot: "LT-2201" },
  { ref: "B-6D80", ingredientId: "ing-mozzarella", supplierId: "sup-dairy", locationId: "loc-cold", received: 5, remaining: 5, expiryOffset: 9, cost: 11.2, lot: "LT-2255" },
  // Burrata — low stock
  { ref: "B-5B12", ingredientId: "ing-burrata", supplierId: "sup-dairy", locationId: "loc-cold", received: 14, remaining: 4, expiryOffset: 3, cost: 3.2, lot: "LT-2210" },
  // Parmigiano
  { ref: "B-4P63", ingredientId: "ing-parmigiano", supplierId: "sup-dairy", locationId: "loc-cold", received: 4, remaining: 2.6, expiryOffset: 120, cost: 24.0, lot: "LT-1980" },
  // Butter
  { ref: "B-9T41", ingredientId: "ing-butter", supplierId: "sup-dairy", locationId: "loc-cold", received: 10, remaining: 7.2, expiryOffset: 25, cost: 8.4, lot: "LT-2260" },
  // Eggs
  { ref: "B-3E55", ingredientId: "ing-egg", supplierId: "sup-fresh", locationId: "loc-cold", received: 90, remaining: 34, expiryOffset: 11, cost: 0.42, lot: "VF-4455" },
  // Meat
  { ref: "B-2K88", ingredientId: "ing-beef", supplierId: "sup-butcher", locationId: "loc-cold", received: 10, remaining: 3.1, expiryOffset: 2, cost: 22.5, lot: "SM-9910" },
  { ref: "B-2K91", ingredientId: "ing-chicken", supplierId: "sup-butcher", locationId: "loc-cold", received: 14, remaining: 11.5, expiryOffset: 3, cost: 9.6, lot: "SM-9922" },
  { ref: "B-2K95", ingredientId: "ing-pork", supplierId: "sup-butcher", locationId: "loc-cold", received: 12, remaining: 6.8, expiryOffset: 3, cost: 12.8, lot: "SM-9931" },
  // Salmon — expired but still in stock (drives an "expired" alert)
  { ref: "B-1S03", ingredientId: "ing-salmon", supplierId: "sup-seafood", locationId: "loc-cold", received: 6, remaining: 2.4, expiryOffset: -2, cost: 18.9, lot: "MV-5501", status: "expired" },
  // Mushrooms — low stock, expiring soon
  { ref: "B-7M18", ingredientId: "ing-mushroom", supplierId: "sup-fresh", locationId: "loc-cold", received: 5, remaining: 0.8, expiryOffset: 1, cost: 7.2, lot: "VF-4402" },
  // Pantry (long shelf life)
  { ref: "B-5F22", ingredientId: "ing-flour", supplierId: "sup-dry", locationId: "loc-dry", received: 50, remaining: 32, expiryOffset: null, cost: 1.35 },
  { ref: "B-5F25", ingredientId: "ing-semolina", supplierId: "sup-dry", locationId: "loc-dry", received: 40, remaining: 28, expiryOffset: null, cost: 1.1 },
  { ref: "B-5O31", ingredientId: "ing-oliveoil", supplierId: "sup-dry", locationId: "loc-dry", received: 12, remaining: 3.2, expiryOffset: 300, cost: 9.9 },
  { ref: "B-5S44", ingredientId: "ing-sugar", supplierId: "sup-dry", locationId: "loc-dry", received: 25, remaining: 19, expiryOffset: null, cost: 1.15 },
  // Produce
  { ref: "B-8O12", ingredientId: "ing-onion", supplierId: "sup-fresh", locationId: "loc-dry", received: 30, remaining: 22, expiryOffset: 28, cost: 1.8 },
  { ref: "B-8O15", ingredientId: "ing-onion", supplierId: "sup-fresh", locationId: "loc-dry", received: 20, remaining: 0, expiryOffset: null, cost: 1.75, status: "depleted" },
  { ref: "B-8G20", ingredientId: "ing-garlic", supplierId: "sup-fresh", locationId: "loc-dry", received: 4, remaining: 2.4, expiryOffset: 45, cost: 6.4 },
  { ref: "B-8P33", ingredientId: "ing-potato", supplierId: "sup-fresh", locationId: "loc-dry", received: 40, remaining: 31, expiryOffset: 26, cost: 1.6 },
  { ref: "B-8L41", ingredientId: "ing-lemon", supplierId: "sup-fresh", locationId: "loc-cold", received: 60, remaining: 44, expiryOffset: 12, cost: 0.55 },
  // Beverage
  { ref: "B-6W22", ingredientId: "ing-wine-red", supplierId: "sup-beverage", locationId: "loc-bar", received: 24, remaining: 9, expiryOffset: 730, cost: 32.0 },
  { ref: "B-6W25", ingredientId: "ing-wine-white", supplierId: "sup-beverage", locationId: "loc-bar", received: 24, remaining: 16, expiryOffset: 730, cost: 14.5 },
  { ref: "B-6G31", ingredientId: "ing-gin", supplierId: "sup-beverage", locationId: "loc-bar", received: 12, remaining: 3.5, expiryOffset: null, cost: 28.0 },
  { ref: "B-6C38", ingredientId: "ing-cola", supplierId: "sup-beverage", locationId: "loc-bar", received: 20, remaining: 6, expiryOffset: 180, cost: 4.2 },
  // Bakery section
  { ref: "B-7K09", ingredientId: "ing-flour", supplierId: "sup-dry", locationId: "loc-bakery", received: 25, remaining: 18, expiryOffset: null, cost: 1.35 },
  { ref: "B-7B14", ingredientId: "ing-butter", supplierId: "sup-dairy", locationId: "loc-bakery", received: 5, remaining: 1.1, expiryOffset: 18, cost: 8.4 },
  { ref: "B-7B16", ingredientId: "ing-egg", supplierId: "sup-fresh", locationId: "loc-bakery", received: 60, remaining: 42, expiryOffset: 10, cost: 0.42 },
];

export const DEMO_BATCHES: Batch[] = BATCH_SEEDS.map((seed, index) => {
  const ingredient = DEMO_INGREDIENTS.find((i) => i.id === seed.ingredientId)!;
  const hasStock = seed.remaining > 0;
  const daysToExpiry = seed.expiryOffset;
  // FR-BATCH-4: expired when expiry_date < today and quantity_remaining > 0
  const status: Batch["status"] =
    seed.status ??
    (hasStock && daysToExpiry !== null && daysToExpiry < 0
      ? "expired"
      : hasStock
        ? "open"
        : "depleted");

  return {
    id: `bat-${index + 1}`,
    reference: seed.ref,
    ingredientId: seed.ingredientId,
    supplierId: seed.supplierId,
    supplierLotNumber: seed.lot ?? null,
    purchaseOrderId: null,
    locationId: seed.locationId,
    quantityReceived: seed.received,
    quantityRemaining: seed.remaining,
    uom: ingredient.uom,
    costPerUnit: seed.cost,
    receivedDate: isoDay(seed.expiryOffset === null ? -20 : seed.expiryOffset - 7),
    expiryDate: seed.expiryOffset === null ? null : isoDay(seed.expiryOffset),
    status,
  };
});

/* ------------------------------------------------------ Purchase orders */

interface SeedPoLine {
  ingredientId: string;
  quantity: number;
  unitPrice: number;
  receivedQuantity: number;
}

const PO_SEEDS: Array<{
  poNumber: string;
  supplierId: string;
  status: PurchaseOrder["status"];
  createdOffset: number;
  expectedOffset: number;
  createdBy: string;
  approvedBy: string | null;
  submittedOffset: number | null;
  lines: SeedPoLine[];
  notes?: string;
}> = [
  {
    poNumber: `PO-${new Date().getFullYear()}-0001`,
    supplierId: "sup-fresh",
    status: "partially_received",
    createdOffset: -9,
    expectedOffset: -3,
    createdBy: "usr-store",
    approvedBy: "usr-manager",
    submittedOffset: -8,
    notes: "Weekly produce order. Short on tomatoes for the weekend service.",
    lines: [
      { ingredientId: "ing-tomato", quantity: 20, unitPrice: 4.8, receivedQuantity: 12 },
      { ingredientId: "ing-basil", quantity: 500, unitPrice: 0.032, receivedQuantity: 500 },
      { ingredientId: "ing-lemon", quantity: 60, unitPrice: 0.55, receivedQuantity: 0 },
    ],
  },
  {
    poNumber: `PO-${new Date().getFullYear()}-0002`,
    supplierId: "sup-butcher",
    status: "submitted",
    createdOffset: -6,
    expectedOffset: -1,
    createdBy: "usr-manager",
    approvedBy: "usr-manager",
    submittedOffset: -5,
    notes: "Meat delivery for the weekend. Confirm the brisket cut with the butcher.",
    lines: [
      { ingredientId: "ing-beef", quantity: 10, unitPrice: 22.5, receivedQuantity: 0 },
      { ingredientId: "ing-chicken", quantity: 14, unitPrice: 9.6, receivedQuantity: 0 },
      { ingredientId: "ing-pork", quantity: 12, unitPrice: 12.8, receivedQuantity: 0 },
    ],
  },
  {
    poNumber: `PO-${new Date().getFullYear()}-0003`,
    supplierId: "sup-dairy",
    status: "approved",
    createdOffset: -3,
    expectedOffset: 1,
    createdBy: "usr-store",
    approvedBy: "usr-manager",
    submittedOffset: null,
    notes: "Dairy top-up. Ready to send to Latticini Toscana.",
    lines: [
      { ingredientId: "ing-mozzarella", quantity: 11, unitPrice: 11.5, receivedQuantity: 0 },
      { ingredientId: "ing-burrata", quantity: 14, unitPrice: 3.2, receivedQuantity: 0 },
      { ingredientId: "ing-butter", quantity: 10, unitPrice: 8.4, receivedQuantity: 0 },
    ],
  },
  {
    poNumber: `PO-${new Date().getFullYear()}-0004`,
    supplierId: "sup-dry",
    status: "draft",
    createdOffset: -1,
    expectedOffset: 4,
    createdBy: "usr-store",
    approvedBy: null,
    submittedOffset: null,
    notes: "Dry goods restock — flour and oil running low.",
    lines: [
      { ingredientId: "ing-flour", quantity: 50, unitPrice: 1.35, receivedQuantity: 0 },
      { ingredientId: "ing-oliveoil", quantity: 12, unitPrice: 9.9, receivedQuantity: 0 },
    ],
  },
  {
    poNumber: `PO-${new Date().getFullYear()}-0005`,
    supplierId: "sup-beverage",
    status: "received",
    createdOffset: -16,
    expectedOffset: -11,
    createdBy: "usr-store",
    approvedBy: "usr-owner",
    submittedOffset: -15,
    notes: "Monthly beverage delivery.",
    lines: [
      { ingredientId: "ing-wine-red", quantity: 24, unitPrice: 32.0, receivedQuantity: 24 },
      { ingredientId: "ing-wine-white", quantity: 24, unitPrice: 14.5, receivedQuantity: 24 },
      { ingredientId: "ing-gin", quantity: 12, unitPrice: 28.0, receivedQuantity: 12 },
    ],
  },
];

export const DEMO_PURCHASE_ORDERS: PurchaseOrder[] = PO_SEEDS.map((seed, index) => {
  const lines = seed.lines.map((line, lineIndex) => {
    const ingredient = DEMO_INGREDIENTS.find((i) => i.id === line.ingredientId)!;
    return {
      id: `pol-${index + 1}-${lineIndex + 1}`,
      ingredientId: line.ingredientId,
      quantity: line.quantity,
      uom: ingredient.uom,
      unitPrice: line.unitPrice,
      receivedQuantity: line.receivedQuantity,
    };
  });

  const status = seed.status;
  const isReceivedOrBeyond = status === "received" || status === "partially_received";

  return {
    id: `po-${index + 1}`,
    poNumber: seed.poNumber,
    supplierId: seed.supplierId,
    status,
    createdByUserId: seed.createdBy,
    approvedByUserId: seed.approvedBy,
    createdAt: isoTime(seed.createdOffset * 24),
    approvedAt: seed.approvedBy ? isoTime((seed.createdOffset + 0.5) * 24) : null,
    expectedDeliveryDate: isoDay(seed.expectedOffset),
    submittedAt: seed.submittedOffset === null ? null : isoTime(seed.submittedOffset * 24),
    notes: seed.notes ?? "",
    lines: isReceivedOrBeyond ? lines : lines.map((l) => ({ ...l, receivedQuantity: 0 })),
  };
});

/* ----------------------------------------------------- Stock movements */

interface SeedMovement {
  type: StockMovement["movementType"];
  batchRef: string | null;
  ingredientId: string;
  quantity: number;
  hoursAgo: number;
  by: string;
  reason?: string;
  notes?: string;
  fromLocationId?: string | null;
  toLocationId?: string | null;
}

const MOVEMENT_SEEDS: SeedMovement[] = [
  // Recent waste (last 7 days) — drives the dashboard waste section
  { type: "waste", batchRef: "B-8F21", ingredientId: "ing-tomato", quantity: 1.2, hoursAgo: 20, by: "usr-kitchen", reason: "Expired", notes: "Found soft and mouldy during prep." },
  { type: "waste", batchRef: "B-7A09", ingredientId: "ing-basil", quantity: 90, hoursAgo: 28, by: "usr-kitchen", reason: "Spoiled", notes: "Wilted after the weekend service." },
  { type: "waste", batchRef: "B-7M18", ingredientId: "ing-mushroom", quantity: 0.8, hoursAgo: 44, by: "usr-kitchen", reason: "Spoiled" },
  { type: "waste", batchRef: "B-2K88", ingredientId: "ing-beef", quantity: 0.6, hoursAgo: 52, by: "usr-manager", reason: "Preparation waste", notes: "Trim loss on the brisket." },
  { type: "waste", batchRef: "B-5O31", ingredientId: "ing-oliveoil", quantity: 0.4, hoursAgo: 70, by: "usr-kitchen", reason: "Accidental loss", notes: "Bottle knocked over in the walk-in." },
  { type: "waste", batchRef: "B-6D77", ingredientId: "ing-mozzarella", quantity: 0.7, hoursAgo: 96, by: "usr-kitchen", reason: "Overproduction" },
  { type: "waste", batchRef: "B-7B14", ingredientId: "ing-butter", quantity: 0.5, hoursAgo: 120, by: "usr-kitchen", reason: "Damaged", notes: "Dropped and split." },
  { type: "waste", batchRef: "B-8L41", ingredientId: "ing-lemon", quantity: 6, hoursAgo: 150, by: "usr-kitchen", reason: "Other", notes: "Juice extraction leftovers." },

  // Consumption
  { type: "consume", batchRef: "B-8F34", ingredientId: "ing-tomato", quantity: 3.5, hoursAgo: 6, by: "usr-kitchen" },
  { type: "consume", batchRef: "B-8O12", ingredientId: "ing-onion", quantity: 4, hoursAgo: 10, by: "usr-kitchen2" },
  { type: "consume", batchRef: "B-8P33", ingredientId: "ing-potato", quantity: 8, hoursAgo: 12, by: "usr-kitchen2" },
  { type: "consume", batchRef: "B-5F22", ingredientId: "ing-flour", quantity: 6, hoursAgo: 30, by: "usr-kitchen" },
  { type: "consume", batchRef: "B-2K91", ingredientId: "ing-chicken", quantity: 2.5, hoursAgo: 34, by: "usr-kitchen" },

  // Receives
  { type: "receive", batchRef: "B-8F34", ingredientId: "ing-tomato", quantity: 12, hoursAgo: 144, by: "usr-store", notes: "Against PO, partial receipt." },
  { type: "receive", batchRef: "B-5S44", ingredientId: "ing-sugar", quantity: 25, hoursAgo: 200, by: "usr-store" },
  { type: "receive", batchRef: "B-6C38", ingredientId: "ing-cola", quantity: 20, hoursAgo: 210, by: "usr-store2", notes: "Walk-in purchase, no PO." },

  // Adjustment
  { type: "adjust", batchRef: "B-8O15", ingredientId: "ing-onion", quantity: -2, hoursAgo: 60, by: "usr-store", reason: "Stock count correction after weekly inventory", notes: "Recount found 2 kg unaccounted for." },

  // Transfers
  { type: "transfer", batchRef: "B-5F22", ingredientId: "ing-flour", quantity: 10, hoursAgo: 40, by: "usr-store", fromLocationId: "loc-dry", toLocationId: "loc-bakery", reason: "Top up bakery section" },
  { type: "transfer", batchRef: "B-7B14", ingredientId: "ing-butter", quantity: 2, hoursAgo: 38, by: "usr-store", fromLocationId: "loc-cold", toLocationId: "loc-bakery", reason: "Pastry prep" },
];

const batchByRef = new Map(DEMO_BATCHES.map((b) => [b.reference, b]));
const ingredientById = new Map(DEMO_INGREDIENTS.map((i) => [i.id, i]));

export const DEMO_MOVEMENTS: StockMovement[] = MOVEMENT_SEEDS.map((seed, index) => {
  const batch = seed.batchRef ? batchByRef.get(seed.batchRef) : null;
  const ingredient = ingredientById.get(seed.ingredientId)!;
  const isTransfer = seed.type === "transfer";

  return {
    id: `mov-${index + 1}`,
    movementType: seed.type,
    batchId: batch?.id ?? null,
    ingredientId: seed.ingredientId,
    quantity: seed.quantity,
    uom: ingredient.uom,
    fromLocationId: isTransfer ? (seed.fromLocationId ?? null) : null,
    toLocationId: isTransfer ? (seed.toLocationId ?? null) : null,
    reason: seed.reason ?? null,
    transferGroupId: isTransfer ? `trg-${index + 1}` : null,
    performedByUserId: seed.by,
    performedAt: isoTime(-seed.hoursAgo),
    notes: seed.notes ?? null,
    costImpact: Math.round(Math.abs(seed.quantity) * ingredient.costPerUnit * 100) / 100,
    purchaseOrderId: null,
    supplierId: batch?.supplierId ?? null,
  };
});

/* -------------------------------------------------------------- Alerts */

export const DEMO_ALERTS: Alert[] = [
  {
    id: "alt-1",
    alertType: "expired",
    severity: "critical",
    ingredientId: "ing-salmon",
    batchId: "bat-14",
    purchaseOrderId: null,
    message: "Atlantic Salmon Fillet expired 2 days ago with 2.4 kg still in stock.",
    createdAt: isoTime(-48),
    acknowledgedAt: null,
    acknowledgedByUserId: null,
  },
  {
    id: "alt-2",
    alertType: "expiry_soon",
    severity: "critical",
    ingredientId: "ing-tomato",
    batchId: "bat-1",
    purchaseOrderId: null,
    message: "San Marzano Tomatoes expire today — batch B-8F21 has 1.2 kg remaining.",
    createdAt: isoTime(-20),
    acknowledgedAt: null,
    acknowledgedByUserId: null,
  },
  {
    id: "alt-3",
    alertType: "expiry_soon",
    severity: "warning",
    ingredientId: "ing-basil",
    batchId: "bat-3",
    purchaseOrderId: null,
    message: "Fresh Basil expires tomorrow — batch B-7A09 has 90 g remaining.",
    createdAt: isoTime(-28),
    acknowledgedAt: null,
    acknowledgedByUserId: null,
  },
  {
    id: "alt-4",
    alertType: "low_stock",
    severity: "warning",
    ingredientId: "ing-beef",
    batchId: null,
    purchaseOrderId: null,
    message: "Beef Brisket is at 3.1 kg, below the 6 kg low-stock threshold.",
    createdAt: isoTime(-52),
    acknowledgedAt: null,
    acknowledgedByUserId: null,
  },
  {
    id: "alt-5",
    alertType: "low_stock",
    severity: "warning",
    ingredientId: "ing-burrata",
    batchId: null,
    purchaseOrderId: null,
    message: "Burrata Pugliese is at 4 pcs, below the 10 pcs low-stock threshold.",
    createdAt: isoTime(-40),
    acknowledgedAt: null,
    acknowledgedByUserId: null,
  },
  {
    id: "alt-6",
    alertType: "low_stock",
    severity: "warning",
    ingredientId: "ing-oliveoil",
    batchId: null,
    purchaseOrderId: null,
    message: "Extra Virgin Olive Oil is at 3.2 l, below the 8 l low-stock threshold.",
    createdAt: isoTime(-30),
    acknowledgedAt: null,
    acknowledgedByUserId: null,
  },
  {
    id: "alt-7",
    alertType: "pending_po",
    severity: "warning",
    ingredientId: null,
    batchId: null,
    purchaseOrderId: "po-2",
    message: "PO-0002 (Macelleria San Marco) was due yesterday and has no receive activity.",
    createdAt: isoTime(-24),
    acknowledgedAt: null,
    acknowledgedByUserId: null,
  },
  {
    id: "alt-8",
    alertType: "waste_trend",
    severity: "info",
    ingredientId: null,
    batchId: null,
    purchaseOrderId: null,
    message: "Food waste cost over the last 7 days exceeds the €100 threshold.",
    createdAt: isoTime(-12),
    acknowledgedAt: null,
    acknowledgedByUserId: null,
  },
  {
    id: "alt-9",
    alertType: "expiry_soon",
    severity: "warning",
    ingredientId: "ing-mushroom",
    batchId: "bat-15",
    purchaseOrderId: null,
    message: "Champignons expire tomorrow — batch B-7M18 has 0.8 kg remaining.",
    createdAt: isoTime(-44),
    acknowledgedAt: "usr-manager",
    acknowledgedByUserId: "usr-manager",
  },
];

/* --------------------------------------------------- Derived view data */

const locationById = new Map(DEMO_LOCATIONS.map((l) => [l.id, l]));
const supplierById = new Map(DEMO_SUPPLIERS.map((s) => [s.id, s]));
const userById = new Map(DEMO_USERS.map((u) => [u.id, u]));

export function toBatchView(batch: Batch): BatchView {
  return {
    ...batch,
    ingredientName: ingredientById.get(batch.ingredientId)?.name ?? "Unknown",
    supplierName: batch.supplierId ? supplierById.get(batch.supplierId)?.name ?? null : null,
    locationName: locationById.get(batch.locationId)?.name ?? "Unknown",
  };
}

export function toMovementView(movement: StockMovement): MovementView {
  const batch = movement.batchId
    ? DEMO_BATCHES.find((b) => b.id === movement.batchId)
    : null;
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
    poNumber: null,
  };
}

export function toPoView(po: PurchaseOrder): PoView {
  return {
    ...po,
    supplierName: supplierById.get(po.supplierId)?.name ?? "Unknown",
    createdByName: userById.get(po.createdByUserId)?.name ?? "Unknown",
    approvedByName: po.approvedByUserId
      ? userById.get(po.approvedByUserId)?.name ?? null
      : null,
    lineCount: po.lines.length,
    totalAmount: Math.round(po.lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0) * 100) / 100,
  };
}

/**
 * Aggregate open-batch quantities per ingredient (FR-RPT-4 / FR-ALERT-1).
 * Depleted batches contribute nothing; expired-but-in-stock batches do,
 * because the goods are physically still there and must be dealt with.
 */
export function computeStockSummaries(ingredients: Ingredient[] = DEMO_INGREDIENTS): StockSummary[] {
  return ingredients.map((ingredient) => {
    const openBatches = DEMO_BATCHES.filter(
      (b) => b.ingredientId === ingredient.id && b.status !== "depleted",
    );
    const totalQuantity = Math.round(
      openBatches.reduce((sum, b) => sum + b.quantityRemaining, 0) * 1000,
    ) / 1000;

    const expiries = openBatches
      .map((b) => b.expiryDate)
      .filter((d): d is string => d !== null)
      .sort();

    return {
      ingredientId: ingredient.id,
      totalQuantity,
      uom: ingredient.uom,
      lowStockThreshold: ingredient.lowStockThreshold,
      // FR-ALERT-1: at or below threshold
      isLowStock: totalQuantity <= ingredient.lowStockThreshold,
      openBatchCount: openBatches.length,
      nearestExpiry: expiries[0] ?? null,
    };
  });
}

/** Batches entering their per-ingredient lead window (FR-RPT-2). */
export function computeExpiringSoon(): BatchView[] {
  return DEMO_BATCHES.filter((b) => {
    if (b.status === "depleted" || !b.expiryDate) return false;
    const ingredient = ingredientById.get(b.ingredientId);
    if (!ingredient) return false;
    const days = daysUntil(b.expiryDate);
    return days !== null && days >= 0 && days <= ingredient.expiryAlertLeadDays;
  })
    .map(toBatchView)
    .sort((a, b) => (a.expiryDate ?? "").localeCompare(b.expiryDate ?? ""));
}

/** Batches past their expiry date that still hold stock (FR-BATCH-4). */
export function computeExpiredWithStock(): BatchView[] {
  return DEMO_BATCHES.filter((b) => b.status === "expired")
    .map(toBatchView)
    .sort((a, b) => (a.expiryDate ?? "").localeCompare(b.expiryDate ?? ""));
}

/** Waste summary over the trailing 7 days (PRD dashboard section 3). */
export function computeWasteLast7Days() {
  const cutoff = Date.now() - 7 * DAY_MS;
  const waste = DEMO_MOVEMENTS.filter(
    (m) => m.movementType === "waste" && new Date(m.performedAt).getTime() >= cutoff,
  );

  const byIngredient = new Map<string, { cost: number; quantity: number }>();
  let totalCost = 0;
  let totalQuantity = 0;

  for (const m of waste) {
    totalCost += m.costImpact;
    totalQuantity += m.quantity;
    const entry = byIngredient.get(m.ingredientId) ?? { cost: 0, quantity: 0 };
    entry.cost += m.costImpact;
    entry.quantity += m.quantity;
    byIngredient.set(m.ingredientId, entry);
  }

  const topIngredients = [...byIngredient.entries()]
    .map(([ingredientId, agg]) => ({
      ingredientName: ingredientById.get(ingredientId)?.name ?? "Unknown",
      cost: Math.round(agg.cost * 100) / 100,
      quantity: Math.round(agg.quantity * 100) / 100,
    }))
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 3);

  return {
    totalCost: Math.round(totalCost * 100) / 100,
    totalQuantity: Math.round(totalQuantity * 100) / 100,
    eventCount: waste.length,
    topIngredients,
  };
}

/** Open POs awaiting approval, submission, or receipt (dashboard section 4). */
export function computePendingPurchaseOrders() {
  const open = DEMO_PURCHASE_ORDERS.filter(
    (po) => po.status === "draft" || po.status === "approved" || po.status === "submitted",
  ).map(toPoView);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayMs = today.getTime();

  return {
    count: open.length,
    overdueCount: open.filter(
      (po) =>
        (po.status === "submitted" || po.status === "partially_received") &&
        new Date(`${po.expectedDeliveryDate}T00:00:00`).getTime() < todayMs,
    ).length,
    items: open.sort((a, b) =>
      a.expectedDeliveryDate.localeCompare(b.expectedDeliveryDate),
    ),
  };
}

/** Assembles the full dashboard payload (FR-RPT-1 / FR-RPT-6). */
export function computeDashboard(): DashboardData {
  const summaries = computeStockSummaries();
  const lowStockIngredients = summaries
    .filter((s) => s.isLowStock)
    .sort((a, b) => a.totalQuantity - b.totalQuantity);

  const alerts = DEMO_ALERTS.filter((a) => a.acknowledgedAt === null);
  const pendingPos = computePendingPurchaseOrders();

  return {
    lastRefreshedAt: new Date().toISOString(),
    lowStockCount: lowStockIngredients.length,
    lowStockIngredients,
    expiringSoon: computeExpiringSoon(),
    expiredWithStock: computeExpiredWithStock(),
    wasteLast7Days: computeWasteLast7Days(),
    pendingPurchaseOrders: pendingPos,
    activeLowStockAlerts: DEMO_ALERTS.filter(
      (a) => a.alertType === "low_stock" && a.acknowledgedAt === null,
    ).length,
    unacknowledgedAlertCount: alerts.length,
  };
}

export { daysUntil };