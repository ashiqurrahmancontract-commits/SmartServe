using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;

namespace ReportingService.Data;

// =============================================================================
// READ-ONLY VIEWS OF THE INVENTORY SCHEMA (FR-RPT-5)
//
// FR-RPT-5: "The Reporting Service shall be read-only; it does not write to any
// table in the Inventory or Auth schemas."
//
// These types are local, deliberately minimal projections of tables owned by
// the Inventory Service. They are NOT a shared entity library: the services are
// independently deployable, so ReportingService maps the columns it reads and
// nothing else. If InventoryService's schema changes, this mapping is the one
// place that needs to be revisited.
//
// Every type below is a KEYLESS entity ([Keyless]) registered on
// ReportingDbContext. Keyless types cannot be tracked or persisted by EF Core,
// which is what makes "this service cannot write" structural rather than a
// convention we merely promise in a comment: there is no SaveChanges path that
// has anything to save.
//
// COLUMN NAMING: the Inventory schema uses QUOTED PascalCase table and column
// names ("Ingredients"."CostPerUnit", "Batches"."QuantityRemaining", ...),
// because EF Core's default Npgsql naming convention preserves the CLR names.
// Every table and column is therefore mapped explicitly — these attributes ARE
// the mapping, and getting one wrong surfaces as SQLSTATE 42P01 ("relation
// ... does not exist") or "column ... does not exist" at query time.
//
// Do not "simplify" these to snake_case: the schema is PascalCase.
// =============================================================================

/// <summary>Ingredients — catalog reference data (rows 6–9 of SRS §4.3).</summary>
[Keyless]
[Table("Ingredients")]
public class IngredientRow
{
    [Column("Id")]
    public Guid Id { get; set; }

    [Column("Name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>One of: kg, g, l, ml, pcs, box (matches frontend UNITS_OF_MEASURE).</summary>
    [Column("Uom")]
    public string Uom { get; set; } = string.Empty;

    /// <summary>COST — never serialised to a cost-blind role (FR-RPT-3, FE-6).</summary>
    [Column("CostPerUnit")]
    public decimal CostPerUnit { get; set; }

    /// <summary>FR-RPT-4: the at-or-below threshold for the low-stock flag.</summary>
    [Column("LowStockThreshold")]
    public decimal LowStockThreshold { get; set; }

    /// <summary>FR-RPT-2: how far ahead this ingredient raises an expiry alert.</summary>
    [Column("ExpiryAlertLeadDays")]
    public int ExpiryAlertLeadDays { get; set; }

    [Column("IsActive")]
    public bool IsActive { get; set; }
}

/// <summary>StorageLocations — physical storage points (rows 14–16).</summary>
[Keyless]
[Table("StorageLocations")]
public class StorageLocationRow
{
    [Column("Id")]
    public Guid Id { get; set; }

    [Column("Name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>e.g. dry | cold | frozen | bar.</summary>
    [Column("Type")]
    public string Type { get; set; } = string.Empty;

    [Column("IsActive")]
    public bool IsActive { get; set; }
}

/// <summary>
/// Batches — received stock lots. <c>Status</c> is one of
/// open | depleted | expired (frontend BATCH_STATUSES).
/// </summary>
[Keyless]
[Table("Batches")]
public class BatchRow
{
    [Column("Id")]
    public Guid Id { get; set; }

    /// <summary>Human-readable lot reference, e.g. "B-8F21".</summary>
    [Column("Reference")]
    public string Reference { get; set; } = string.Empty;

    [Column("IngredientId")]
    public Guid IngredientId { get; set; }

    [Column("LocationId")]
    public Guid LocationId { get; set; }

    [Column("QuantityRemaining")]
    public decimal QuantityRemaining { get; set; }

    [Column("Uom")]
    public string Uom { get; set; } = string.Empty;

    /// <summary>COST — snapshot at time of receipt; cost-blind roles never see it.</summary>
    [Column("CostPerUnit")]
    public decimal CostPerUnit { get; set; }

    [Column("ReceivedDate")]
    public DateOnly ReceivedDate { get; set; }

    /// <summary>Null when the product has no expiry date.</summary>
    [Column("ExpiryDate")]
    public DateOnly? ExpiryDate { get; set; }

    /// <summary>open | depleted | expired.</summary>
    [Column("Status")]
    public string Status { get; set; } = string.Empty;
}

/// <summary>
/// StockMovements — the immutable event log (rows 17–22). <c>MovementType</c>
/// is one of receive | consume | waste | adjust | transfer; <c>Reason</c> for
/// a waste row is one of the frontend's WASTE_REASONS values.
/// </summary>
[Keyless]
[Table("StockMovements")]
public class StockMovementRow
{
    [Column("Id")]
    public Guid Id { get; set; }

    /// <summary>receive | consume | waste | adjust | transfer.</summary>
    [Column("MovementType")]
    public string MovementType { get; set; } = string.Empty;

    [Column("BatchId")]
    public Guid? BatchId { get; set; }

    [Column("IngredientId")]
    public Guid IngredientId { get; set; }

    [Column("Quantity")]
    public decimal Quantity { get; set; }

    [Column("Uom")]
    public string Uom { get; set; } = string.Empty;

    [Column("FromLocationId")]
    public Guid? FromLocationId { get; set; }

    [Column("ToLocationId")]
    public Guid? ToLocationId { get; set; }

    /// <summary>Waste reason, e.g. "Expired" | "Spoiled" | ... | null.</summary>
    [Column("Reason")]
    public string? Reason { get; set; }

    /// <summary>The Auth Service's user id (a string), not a Guid.</summary>
    [Column("PerformedByUserId")]
    public string PerformedByUserId { get; set; } = string.Empty;

    [Column("PerformedAt")]
    public DateTime PerformedAt { get; set; }

    [Column("Notes")]
    public string? Notes { get; set; }

    [Column("PurchaseOrderId")]
    public Guid? PurchaseOrderId { get; set; }

    [Column("SupplierId")]
    public Guid? SupplierId { get; set; }
}

/// <summary>
/// PurchaseOrders — only the columns the dashboard's "pending POs" tile needs
/// (rows 23–26). <c>Status</c> is one of the frontend's PO_STATUSES.
/// </summary>
[Keyless]
[Table("PurchaseOrders")]
public class PurchaseOrderRow
{
    [Column("Id")]
    public Guid Id { get; set; }

    /// <summary>Format PO-YYYY-NNNN (FR-PO-1).</summary>
    [Column("PoNumber")]
    public string PoNumber { get; set; } = string.Empty;

    [Column("SupplierId")]
    public Guid SupplierId { get; set; }

    /// <summary>draft | approved | submitted | partially_received | received | cancelled.</summary>
    [Column("Status")]
    public string Status { get; set; } = string.Empty;

    [Column("ExpectedDeliveryDate")]
    public DateOnly ExpectedDeliveryDate { get; set; }
}

/// <summary>
/// PurchaseOrderLines — read only to count the lines behind a pending PO
/// (dashboard section 4). Cost columns are deliberately NOT mapped: the
/// dashboard only needs a count, so unit price / line total never enter this
/// process at all.
/// </summary>
[Keyless]
[Table("PurchaseOrderLines")]
public class PurchaseOrderLineRow
{
    [Column("Id")]
    public Guid Id { get; set; }

    [Column("PurchaseOrderId")]
    public Guid PurchaseOrderId { get; set; }

    [Column("IngredientId")]
    public Guid IngredientId { get; set; }
}