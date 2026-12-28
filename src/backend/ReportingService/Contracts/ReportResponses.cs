namespace ReportingService.Contracts;

// =============================================================================
// RESPONSE SHAPES
//
// Property names are camelCase on the wire (default ASP.NET Core JSON
// policy) and line up with the frontend's `src/lib/types.ts` field names:
// quantityRemaining, costImpact, expiryDate, movementType, performedAt.
//
// COST PRIVACY (FR-RPT-3, FE-6, SRS rows 27–28): every DTO below exposes cost
// as a NULLABLE property that is populated ONLY when
// Permissions.CanViewCosts(role) is true. For Kitchen Staff and Storekeeper the
// serializer is configured to OMIT nulls entirely, so the money is not merely
// null in the payload — the property is absent from the JSON. That satisfies
// FE-6's requirement that the frontend never receives the field, without
// relying on the client to hide a column it was already sent.
// =============================================================================

/// <summary>Dashboard response — the five PRD §1 sections plus FR-RPT-6.</summary>
public record DashboardResponse(
    // --- Section 1: stock status count
    int TotalIngredients,
    int ActiveIngredientCount,
    int TotalBatches,
    int OpenBatchCount,
    int DepletedBatchCount,
    int ExpiredBatchCount,

    // --- Section 2: soon-to-expire batches (count only; detail via /expiring-soon)
    int ExpiringSoonBatchCount,
    int AlreadyExpiredBatchCount,

    // --- Section 3: recent waste summary (30-day window). TotalCostImpact is
    //     null for cost-blind roles and omitted from the JSON.
    int RecentWasteEventCount,
    decimal? RecentWasteQuantity,
    decimal? RecentWasteTotalCostImpact,

    // --- Section 4: pending POs
    int PendingPoCount,
    int PendingPoLineCount,

    // --- Section 5: low-stock alerts
    int LowStockAlertCount)
{
    /// <summary>FR-RPT-6: "Last refreshed: HH:mm". Local wall-clock, 24-hour.</summary>
    public string LastRefreshed { get; init; } = string.Empty;

    /// <summary>
    /// Echoed so a client can tell whether its cost columns were populated.
    /// Mirrors LoginResponse.CanViewCosts in AuthService.
    /// </summary>
    public bool CanViewCosts { get; init; }
}

/// <summary>One soon-to-expire batch row (FR-RPT-2).</summary>
public record ExpiringBatchResponse(
    Guid BatchId,
    string Reference,
    Guid IngredientId,
    string IngredientName,
    Guid LocationId,
    string LocationName,
    decimal QuantityRemaining,
    string Uom,
    DateOnly ReceivedDate,
    DateOnly ExpiryDate,
    int DaysUntilExpiry,
    /// <summary>Days before expiry this ingredient raises its alert (per-ingredient lead window).</summary>
    int ExpiryAlertLeadDays,
    /// <summary>COST — null/omitted for cost-blind roles.</summary>
    decimal? CostPerUnit,
    /// <summary>COST — null/omitted for cost-blind roles.</summary>
    decimal? TotalCostImpact);

/// <summary>One waste event with computed cost impact (FR-RPT-3).</summary>
public record WasteEventResponse(
    Guid MovementId,
    string MovementType,
    Guid? BatchId,
    Guid IngredientId,
    string IngredientName,
    decimal Quantity,
    string Uom,
    string? Reason,
    Guid? FromLocationId,
    Guid? ToLocationId,
    /// <summary>The Auth Service's user id (a string), matching the column type.</summary>
    string PerformedByUserId,
    DateTime PerformedAt,
    string? Notes,
    /// <summary>COST — quantity × ingredient.cost_per_unit at event time. Null/omitted for cost-blind roles.</summary>
    decimal? CostImpact);

/// <summary>Waste totals over the requested window (FR-RPT-3).</summary>
public record WasteSummaryResponse(
    int TotalEvents,
    decimal TotalQuantity,
    /// <summary>COST — null/omitted for cost-blind roles.</summary>
    decimal? TotalCostImpact,
    DateOnly? From,
    DateOnly? To,
    bool CanViewCosts);

/// <summary>Paged waste list: the summary totals plus the event rows.</summary>
public record WasteReportResponse(
    WasteSummaryResponse Summary,
    PagedResponse<WasteEventResponse> Events);

/// <summary>One ingredient-per-location stock row with the low-stock flag (FR-RPT-4).</summary>
public record StockByIngredientResponse(
    Guid IngredientId,
    string IngredientName,
    Guid LocationId,
    string LocationName,
    decimal QuantityRemaining,
    string Uom,
    decimal LowStockThreshold,
    /// <summary>FR-RPT-4: true when on-hand is at or below the ingredient threshold.</summary>
    bool IsLowStock,
    int OpenBatchCount,
    /// <summary>COST — null/omitted for cost-blind roles.</summary>
    decimal? CostPerUnit,
    /// <summary>COST — null/omitted for cost-blind roles.</summary>
    decimal? TotalValue);

/// <summary>Paged stock-by-ingredient list (FR-RPT-4).</summary>
public record StockByIngredientReportResponse(
    PagedResponse<StockByIngredientResponse> Items,
    int LowStockCount,
    bool CanViewCosts);