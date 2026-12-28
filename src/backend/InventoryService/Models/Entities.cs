using System.ComponentModel.DataAnnotations;

namespace InventoryService.Models;

/// <summary>
/// Master-data record for a purchasable item (FR-INV-1, FR-INV-2).
/// One UoM per ingredient in v1 (FR-MOV-7), so <see cref="Uom"/> is the single
/// allowed unit for every movement and batch against this ingredient.
/// </summary>
public class Ingredient
{
    public Guid Id { get; set; } = Guid.NewGuid();

    [Required, MaxLength(200)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(100)]
    public string Category { get; set; } = string.Empty;

    /// <summary>Single allowed unit of measure (kg|g|l|ml|pcs|box).</summary>
    [Required, MaxLength(10)]
    public string Uom { get; set; } = string.Empty;

    /// <summary>Money — numeric(18,4), never a float.</summary>
    public decimal CostPerUnit { get; set; }

    public decimal LowStockThreshold { get; set; }

    public int ExpiryAlertLeadDays { get; set; }

    public Guid? PreferredSupplierId { get; set; }

    public Supplier? PreferredSupplier { get; set; }

    public bool IsActive { get; set; } = true;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Where stock physically sits (FR-INV-3).</summary>
public class StorageLocation
{
    public Guid Id { get; set; } = Guid.NewGuid();

    [Required, MaxLength(100)]
    public string Name { get; set; } = string.Empty;

    /// <summary>e.g. "dry" | "cold" | "frozen" | "bar".</summary>
    [Required, MaxLength(50)]
    public string Type { get; set; } = string.Empty;

    public bool IsActive { get; set; } = true;
}

/// <summary>Vendor master data (FR-INV-4).</summary>
public class Supplier
{
    public Guid Id { get; set; } = Guid.NewGuid();

    [Required, MaxLength(200)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(200)]
    public string ContactPerson { get; set; } = string.Empty;

    [MaxLength(50)]
    public string Phone { get; set; } = string.Empty;

    [MaxLength(320)]
    public string Email { get; set; } = string.Empty;

    [MaxLength(500)]
    public string Address { get; set; } = string.Empty;

    [MaxLength(100)]
    public string PaymentTerms { get; set; } = string.Empty;

    [MaxLength(2000)]
    public string Notes { get; set; } = string.Empty;

    public bool IsActive { get; set; } = true;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// A lot of stock for one ingredient (FR-BATCH-1, FR-BATCH-2).
///
/// <see cref="Status"/> is stored but recomputed by
/// <see cref="BatchStatusRules.Recompute"/> on every read and write that touches
/// quantity or dates (FR-BATCH-3, FR-BATCH-4) — it is never trusted as-is.
/// </summary>
public class Batch
{
    public Guid Id { get; set; } = Guid.NewGuid();

    /// <summary>Short human reference shown in the UI, e.g. "B-8F21".</summary>
    [Required, MaxLength(20)]
    public string Reference { get; set; } = string.Empty;

    public Guid IngredientId { get; set; }
    public Ingredient? Ingredient { get; set; }

    public Guid? SupplierId { get; set; }
    public Supplier? Supplier { get; set; }

    [MaxLength(100)]
    public string? SupplierLotNumber { get; set; }

    public Guid? PurchaseOrderId { get; set; }
    public PurchaseOrder? PurchaseOrder { get; set; }

    public Guid LocationId { get; set; }
    public StorageLocation? Location { get; set; }

    /// <summary>quantities — numeric(18,3).</summary>
    public decimal QuantityReceived { get; set; }

    public decimal QuantityRemaining { get; set; }

    [Required, MaxLength(10)]
    public string Uom { get; set; } = string.Empty;

    /// <summary>Money — numeric(18,4).</summary>
    public decimal CostPerUnit { get; set; }

    /// <summary>DateOnly so PostgreSQL keeps it a true date (no time component).</summary>
    public DateOnly ReceivedDate { get; set; }

    /// <summary>Null when the product has no expiry date (FR-BATCH-2).</summary>
    public DateOnly? ExpiryDate { get; set; }

    /// <summary>open | depleted | expired.</summary>
    [Required, MaxLength(20)]
    public string Status { get; set; } = BatchStatuses.Open;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// Append-only stock ledger (FR-MOV-8).
///
/// There is deliberately no update or delete path for this entity anywhere in
/// the service: movements are the audit trail. Corrections are made by posting a
/// reversing <c>adjust</c> movement.
/// </summary>
public class StockMovement
{
    public Guid Id { get; set; } = Guid.NewGuid();

    /// <summary>receive | consume | waste | adjust | transfer.</summary>
    [Required, MaxLength(20)]
    public string MovementType { get; set; } = string.Empty;

    /// <summary>Null only for movements not yet tied to a batch (none in v1).</summary>
    public Guid? BatchId { get; set; }
    public Batch? Batch { get; set; }

    public Guid IngredientId { get; set; }
    public Ingredient? Ingredient { get; set; }

    /// <summary>Quantity — numeric(18,3). Always positive; direction is in the locations.</summary>
    public decimal Quantity { get; set; }

    [Required, MaxLength(10)]
    public string Uom { get; set; } = string.Empty;

    /// <summary>Set on the outgoing leg of a transfer (FR-MOV-5).</summary>
    public Guid? FromLocationId { get; set; }
    public StorageLocation? FromLocation { get; set; }

    /// <summary>Set on receipt and on the incoming leg of a transfer.</summary>
    public Guid? ToLocationId { get; set; }
    public StorageLocation? ToLocation { get; set; }

    /// <summary>Waste reason or adjustment rationale. Null otherwise.</summary>
    [MaxLength(500)]
    public string? Reason { get; set; }

    /// <summary>
    /// Shared by the two legs of a transfer (FR-MOV-5); null for every other type.
    /// </summary>
    public Guid? TransferGroupId { get; set; }

    [Required, MaxLength(100)]
    public string PerformedByUserId { get; set; } = string.Empty;

    /// <summary>Server clock (FR-MOV-8) — never taken from the request body.</summary>
    public DateTime PerformedAt { get; set; } = DateTime.UtcNow;

    [MaxLength(2000)]
    public string? Notes { get; set; }

    /// <summary>
    /// Cost snapshot at the time of the event — numeric(18,4). Never serialised
    /// to a cost-blind role (FE-6); see the movement DTO factory.
    /// </summary>
    public decimal CostImpact { get; set; }

    public Guid? PurchaseOrderId { get; set; }
    public PurchaseOrder? PurchaseOrder { get; set; }

    public Guid? SupplierId { get; set; }
    public Supplier? Supplier { get; set; }

    /// <summary>
    /// Optional back-reference to the PO line this receipt settled (FR-PO-6).
    /// The FK to the line is intentionally omitted so a deleted line can never
    /// cascade into the immutable ledger.
    /// </summary>
    public Guid? PurchaseOrderLineId { get; set; }
}

/// <summary>Purchase order header (FR-PO-1).</summary>
public class PurchaseOrder
{
    public Guid Id { get; set; } = Guid.NewGuid();

    /// <summary>Server-generated PO-YYYY-NNNN, allocated from a DB sequence (FR-PO-1).</summary>
    [Required, MaxLength(20)]
    public string PoNumber { get; set; } = string.Empty;

    public Guid SupplierId { get; set; }
    public Supplier? Supplier { get; set; }

    /// <summary>draft | approved | submitted | partially_received | received | cancelled.</summary>
    [Required, MaxLength(30)]
    public string Status { get; set; } = PoStatuses.Draft;

    /// <summary>
    /// EF concurrency token. Guards the status state machine (FR-PO-3): the value
    /// is part of the UPDATE predicate, so a second approver who read the same row
    /// affects zero rows and receives 409 instead of double-advancing the PO.
    /// </summary>
    public uint Version { get; set; }

    [Required, MaxLength(100)]
    public string CreatedByUserId { get; set; } = string.Empty;

    [MaxLength(100)]
    public string? ApprovedByUserId { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public DateTime? ApprovedAt { get; set; }

    public DateOnly ExpectedDeliveryDate { get; set; }

    public DateTime? SubmittedAt { get; set; }

    [MaxLength(2000)]
    public string Notes { get; set; } = string.Empty;

    public List<PurchaseOrderLine> Lines { get; set; } = new();
}

/// <summary>PO line (FR-PO-2).</summary>
public class PurchaseOrderLine
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid PurchaseOrderId { get; set; }
    public PurchaseOrder? PurchaseOrder { get; set; }

    public Guid IngredientId { get; set; }
    public Ingredient? Ingredient { get; set; }

    /// <summary>Quantity — numeric(18,3).</summary>
    public decimal Quantity { get; set; }

    [Required, MaxLength(10)]
    public string Uom { get; set; } = string.Empty;

    /// <summary>Money — numeric(18,4).</summary>
    public decimal UnitPrice { get; set; }

    /// <summary>Quantity — numeric(18,3). Incremented by receipts (FR-PO-6).</summary>
    public decimal ReceivedQuantity { get; set; }
}

/// <summary>
/// An in-app alert (FR-ALERT-1 … FR-ALERT-7).
///
/// "Active" means unacknowledged, which is the dedup key with the subject
/// (FR-ALERT-6); see <c>AlertService.RaiseAsync</c>.
/// </summary>
public class Alert
{
    public Guid Id { get; set; } = Guid.NewGuid();

    /// <summary>low_stock | expiry_soon | expired | pending_po | waste_trend.</summary>
    [Required, MaxLength(30)]
    public string AlertType { get; set; } = string.Empty;

    /// <summary>info | warning | critical.</summary>
    [Required, MaxLength(20)]
    public string Severity { get; set; } = AlertSeverities.Warning;

    /// <summary>At most one subject is set; the other two are null (FR-ALERT-6).</summary>
    public Guid? IngredientId { get; set; }
    public Ingredient? Ingredient { get; set; }

    public Guid? BatchId { get; set; }
    public Batch? Batch { get; set; }

    public Guid? PurchaseOrderId { get; set; }
    public PurchaseOrder? PurchaseOrder { get; set; }

    [Required, MaxLength(500)]
    public string Message { get; set; } = string.Empty;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public DateTime? AcknowledgedAt { get; set; }

    [MaxLength(100)]
    public string? AcknowledgedByUserId { get; set; }

    /// <summary>
    /// True while the alert is unacknowledged. An alert already active for the
    /// same subject is never regenerated (FR-ALERT-6).
    /// </summary>
    public bool IsActive => AcknowledgedAt is null;
}

/// <summary>
/// One outbound email attempt (FR-ALERT-8). Written before the send so a crash
/// still leaves a queued record, then updated with the provider outcome.
/// </summary>
public class EmailRecord
{
    public Guid Id { get; set; } = Guid.NewGuid();

    /// <summary>queued | sent | failed.</summary>
    [Required, MaxLength(20)]
    public string Status { get; set; } = EmailStatuses.Queued;

    [Required, MaxLength(320)]
    public string ToAddress { get; set; } = string.Empty;

    [Required, MaxLength(300)]
    public string Subject { get; set; } = string.Empty;

    [MaxLength(20000)]
    public string? Body { get; set; }

    /// <summary>Free-form provider response or error text, for support diagnostics.</summary>
    [MaxLength(2000)]
    public string? ProviderResponse { get; set; }

    /// <summary>Retry attempts already made (FR-ALERT-8: 3 attempts over 24h).</summary>
    public int AttemptCount { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public DateTime? SentAt { get; set; }

    /// <summary>Back-reference to the alert that triggered the send, when applicable.</summary>
    public Guid? AlertId { get; set; }
}