using System.ComponentModel.DataAnnotations;
using InventoryService.Models;

namespace InventoryService.Contracts;

/// <summary>Shape returned when a rule is violated (US-K4 / SRS integrity rows).</summary>
public record ProblemResponse(string Code, string Message);

/// <summary>
/// Payload-less success marker, used by write endpoints that return 204 with no
/// body (acknowledgements, status transitions, deletes).
/// </summary>
public readonly record struct Unit;

/// <summary>Envelope for a paginated list (FR-MOV-9).</summary>
public record PagedResult<T>(IReadOnlyList<T> Items, int Page, int PageSize, int TotalCount)
{
    public int TotalPages => PageSize <= 0 ? 0 : (int)Math.Ceiling(TotalCount / (double)PageSize);
}

/// <summary>Query-string filters for the movement list endpoint (FR-MOV-9).</summary>
public record MovementQuery(
    Guid? IngredientId = null,
    Guid? BatchId = null,
    string? MovementType = null,
    string? PerformedByUserId = null,
    DateTime? From = null,
    DateTime? To = null,
    int Page = 1,
    int PageSize = 50);

// ---------------------------------------------------------------- Ingredients

// NOTE on the attribute target: DataAnnotations on a positional record MUST be
// applied with `[param: ...]`, not `[property: ...]`. ASP.NET Core's MVC record
// validation reads validation metadata from the primary constructor parameter;
// when it finds property-targeted metadata on a record it throws
// ("Record type '...' has validation metadata defined on property '...' that
// will be ignored") and every request to that endpoint returns HTTP 500.

public record CreateIngredientRequest(
    [param: Required, MinLength(2), MaxLength(200)] string Name,
    [param: MaxLength(100)] string? Category,
    [param: Required] string Uom,
    [param: Range(0, double.MaxValue)] decimal CostPerUnit,
    [param: Range(0, double.MaxValue)] decimal LowStockThreshold,
    [param: Range(0, 3650)] int ExpiryAlertLeadDays,
    Guid? PreferredSupplierId);

public record UpdateIngredientRequest(
    [param: MinLength(2), MaxLength(200)] string? Name,
    [param: MaxLength(100)] string? Category,
    [param: Range(0, double.MaxValue)] decimal? CostPerUnit,
    [param: Range(0, double.MaxValue)] decimal? LowStockThreshold,
    [param: Range(0, 3650)] int? ExpiryAlertLeadDays);

public record SetPreferredSupplierRequest(
    [param: Required] Guid SupplierId);

/// <summary>
/// Ingredient as returned to a caller.
/// <paramref name="CostPerUnit"/> is null for cost-blind roles (FE-6) — the
/// value is dropped server-side, not merely hidden by the client.
/// </summary>
public record IngredientResponse(
    Guid Id,
    string Name,
    string Category,
    string Uom,
    decimal? CostPerUnit,
    decimal LowStockThreshold,
    int ExpiryAlertLeadDays,
    Guid? PreferredSupplierId,
    bool IsActive)
{
    public static IngredientResponse From(Ingredient i, bool canViewCosts) => new(
        i.Id, i.Name, i.Category, i.Uom,
        canViewCosts ? i.CostPerUnit : null,
        i.LowStockThreshold, i.ExpiryAlertLeadDays, i.PreferredSupplierId, i.IsActive);
}

// ---------------------------------------------------------------- Suppliers

public record CreateSupplierRequest(
    [param: Required, MinLength(2), MaxLength(200)] string Name,
    [param: MaxLength(200)] string? ContactPerson,
    [param: MaxLength(50)] string? Phone,
    [param: EmailAddress, MaxLength(320)] string? Email,
    [param: MaxLength(500)] string? Address,
    [param: MaxLength(100)] string? PaymentTerms,
    [param: MaxLength(2000)] string? Notes);

public record UpdateSupplierRequest(
    [param: MinLength(2), MaxLength(200)] string? Name,
    [param: MaxLength(200)] string? ContactPerson,
    [param: MaxLength(50)] string? Phone,
    [param: EmailAddress, MaxLength(320)] string? Email,
    [param: MaxLength(500)] string? Address,
    [param: MaxLength(100)] string? PaymentTerms,
    [param: MaxLength(2000)] string? Notes);

public record SupplierResponse(
    Guid Id,
    string Name,
    string ContactPerson,
    string Phone,
    string Email,
    string Address,
    string PaymentTerms,
    string Notes,
    bool IsActive)
{
    public static SupplierResponse From(Supplier s) => new(
        s.Id, s.Name, s.ContactPerson, s.Phone, s.Email,
        s.Address, s.PaymentTerms, s.Notes, s.IsActive);
}

// ---------------------------------------------------------------- Locations

public record CreateLocationRequest(
    [param: Required, MinLength(2), MaxLength(100)] string Name,
    [param: Required, MaxLength(50)] string Type);

public record UpdateLocationRequest(
    [param: MinLength(2), MaxLength(100)] string? Name,
    [param: MaxLength(50)] string? Type);

public record LocationResponse(Guid Id, string Name, string Type, bool IsActive)
{
    public static LocationResponse From(StorageLocation l) => new(l.Id, l.Name, l.Type, l.IsActive);
}

// ---------------------------------------------------------------- Batches

/// <summary>
/// Batch plus the display joins the UI expects. <paramref name="CostPerUnit"/>
/// is null for cost-blind roles (FE-6).
/// </summary>
public record BatchViewResponse(
    Guid Id,
    string Reference,
    Guid IngredientId,
    string IngredientName,
    Guid? SupplierId,
    string? SupplierName,
    string? SupplierLotNumber,
    Guid? PurchaseOrderId,
    Guid LocationId,
    string LocationName,
    decimal QuantityReceived,
    decimal QuantityRemaining,
    string Uom,
    decimal? CostPerUnit,
    DateOnly ReceivedDate,
    DateOnly? ExpiryDate,
    string Status)
{
    public static BatchViewResponse From(Batch b, bool canViewCosts) => new(
        b.Id, b.Reference, b.IngredientId, b.Ingredient?.Name ?? string.Empty,
        b.SupplierId, b.Supplier?.Name, b.SupplierLotNumber,
        b.PurchaseOrderId, b.LocationId, b.Location?.Name ?? string.Empty,
        b.QuantityReceived, b.QuantityRemaining, b.Uom,
        canViewCosts ? b.CostPerUnit : null,
        b.ReceivedDate, b.ExpiryDate, b.Status);
}

// ---------------------------------------------------------------- Movements

public record ReceiveMovementRequest(
    [param: Required] Guid IngredientId,
    [param: Required] Guid SupplierId,
    [param: Required] Guid LocationId,
    [param: Required, Range(0.001, double.MaxValue)] decimal Quantity,
    [param: Required] string Uom,
    [param: Required] DateOnly ReceivedDate,
    DateOnly? ExpiryDate,
    [param: MaxLength(100)] string? SupplierLotNumber,
    [param: Range(0, double.MaxValue)] decimal? CostPerUnit,
    Guid? PurchaseOrderId,
    Guid? PurchaseOrderLineId,
    [param: MaxLength(2000)] string? Notes);

public record ConsumeMovementRequest(
    [param: Required] Guid IngredientId,
    [param: Required] Guid BatchId,
    [param: Required, Range(0.001, double.MaxValue)] decimal Quantity,
    [param: Required] string Uom,
    [param: MaxLength(2000)] string? Notes);

/// <summary>
/// Waste. <see cref="BatchId"/> is optional: omit it and the quantity is spread
/// across open batches in FEFO order, one movement per affected batch (FR-MOV-3a).
/// </summary>
public record WasteMovementRequest(
    [param: Required] Guid IngredientId,
    Guid? BatchId,
    [param: Required, Range(0.001, double.MaxValue)] decimal Quantity,
    [param: Required] string Uom,
    [param: Required] string Reason,
    DateTime? DateTimeOccurred,
    [param: MaxLength(2000)] string? Notes);

public record AdjustMovementRequest(
    [param: Required] Guid IngredientId,
    [param: Required] Guid BatchId,
    [param: Required] decimal QuantityDelta,
    [param: Required] string Uom,
    [param: Required, MinLength(5, ErrorMessage = "An adjustment reason of at least 5 characters is required.")] string Reason,
    [param: MaxLength(2000)] string? Notes);

public record TransferMovementRequest(
    [param: Required] Guid BatchId,
    [param: Required] Guid FromLocationId,
    [param: Required] Guid ToLocationId,
    [param: Required, Range(0.001, double.MaxValue)] decimal Quantity,
    [param: Required] string Uom,
    [param: MaxLength(500)] string? Reason,
    [param: MaxLength(2000)] string? Notes);

/// <summary>
/// Result of a movement that may have fanned out across batches (FR-MOV-3a) or
/// across locations (FR-MOV-5).
/// </summary>
public record MovementResultResponse(
    IReadOnlyList<MovementViewResponse> Movements,
    int AffectedBatchCount)
{
    public static MovementResultResponse Single(MovementViewResponse m) => new(new[] { m }, 1);
}

/// <summary>
/// Movement plus display joins. <paramref name="CostImpact"/> is null for
/// cost-blind roles (FE-6) — cost data is shaped out server-side.
/// </summary>
public record MovementViewResponse(
    Guid Id,
    string MovementType,
    Guid? BatchId,
    string? BatchReference,
    Guid IngredientId,
    string IngredientName,
    decimal Quantity,
    string Uom,
    Guid? FromLocationId,
    string? FromLocationName,
    Guid? ToLocationId,
    string? ToLocationName,
    string? Reason,
    Guid? TransferGroupId,
    string PerformedByUserId,
    DateTime PerformedAt,
    string? Notes,
    decimal? CostImpact,
    Guid? PurchaseOrderId,
    string? PoNumber,
    Guid? SupplierId,
    string? SupplierName)
{
    public static MovementViewResponse From(StockMovement m, bool canViewCosts) => new(
        m.Id, m.MovementType, m.BatchId, m.Batch?.Reference,
        m.IngredientId, m.Ingredient?.Name ?? string.Empty,
        m.Quantity, m.Uom,
        m.FromLocationId, m.FromLocation?.Name,
        m.ToLocationId, m.ToLocation?.Name,
        m.Reason, m.TransferGroupId, m.PerformedByUserId, m.PerformedAt, m.Notes,
        canViewCosts ? m.CostImpact : null,
        m.PurchaseOrderId, m.PurchaseOrder?.PoNumber,
        m.SupplierId, m.Supplier?.Name);
}

// ---------------------------------------------------------------- PO

public record CreatePoLineRequest(
    [param: Required] Guid IngredientId,
    [param: Required, Range(0.001, double.MaxValue)] decimal Quantity,
    [param: Required] string Uom,
    [param: Required, Range(0, double.MaxValue)] decimal UnitPrice);

public record CreatePoRequest(
    [param: Required] Guid SupplierId,
    [param: Required] DateOnly ExpectedDeliveryDate,
    [param: Required, MinLength(1, ErrorMessage = "A purchase order must have at least one line.")] IReadOnlyList<CreatePoLineRequest> Lines,
    [param: MaxLength(2000)] string? Notes);

public record TransitionPoRequest(
    [param: Required] string TargetStatus,
    [param: MaxLength(2000)] string? Reason);

public record PoLineResponse(
    Guid Id,
    Guid IngredientId,
    decimal Quantity,
    string Uom,
    decimal? UnitPrice,
    decimal ReceivedQuantity)
{
    public static PoLineResponse From(PurchaseOrderLine l, bool canViewCosts) => new(
        l.Id, l.IngredientId, l.Quantity, l.Uom,
        canViewCosts ? l.UnitPrice : null,
        l.ReceivedQuantity);
}

/// <summary>
/// PO header plus lines and total. <paramref name="TotalAmount"/> and each
/// line's <c>UnitPrice</c> are null for cost-blind roles (FE-6).
/// </summary>
public record PoResponse(
    Guid Id,
    string PoNumber,
    Guid SupplierId,
    string SupplierName,
    string Status,
    string CreatedByUserId,
    string? ApprovedByUserId,
    DateTime CreatedAt,
    DateTime? ApprovedAt,
    DateOnly ExpectedDeliveryDate,
    DateTime? SubmittedAt,
    string Notes,
    int LineCount,
    decimal? TotalAmount,
    IReadOnlyList<PoLineResponse> Lines)
{
    public static PoResponse From(PurchaseOrder po, bool canViewCosts) => new(
        po.Id, po.PoNumber, po.SupplierId, po.Supplier?.Name ?? string.Empty,
        po.Status, po.CreatedByUserId, po.ApprovedByUserId, po.CreatedAt, po.ApprovedAt,
        po.ExpectedDeliveryDate, po.SubmittedAt, po.Notes,
        po.Lines.Count,
        canViewCosts ? po.Lines.Sum(l => l.Quantity * l.UnitPrice) : null,
        po.Lines.Select(l => PoLineResponse.From(l, canViewCosts)).ToArray());
}

// ---------------------------------------------------------------- Alerts

public record AlertResponse(
    Guid Id,
    string AlertType,
    string Severity,
    Guid? IngredientId,
    Guid? BatchId,
    Guid? PurchaseOrderId,
    string Message,
    DateTime CreatedAt,
    DateTime? AcknowledgedAt,
    string? AcknowledgedByUserId)
{
    public static AlertResponse From(Alert a) => new(
        a.Id, a.AlertType, a.Severity, a.IngredientId, a.BatchId,
        a.PurchaseOrderId, a.Message, a.CreatedAt,
        a.AcknowledgedAt, a.AcknowledgedByUserId);
}

public record EmailRecordResponse(
    Guid Id,
    string Status,
    string ToAddress,
    string Subject,
    string? ProviderResponse,
    int AttemptCount,
    DateTime CreatedAt,
    DateTime? SentAt)
{
    public static EmailRecordResponse From(EmailRecord e) => new(
        e.Id, e.Status, e.ToAddress, e.Subject, e.ProviderResponse,
        e.AttemptCount, e.CreatedAt, e.SentAt);
}