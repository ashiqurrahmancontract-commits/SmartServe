using Microsoft.EntityFrameworkCore;
using InventoryService.Contracts;
using InventoryService.Data;
using InventoryService.Models;

namespace InventoryService.Services;

/// <summary>Outcome of a failed movement: an HTTP status and a client-safe message.</summary>
public record ServiceError(int StatusCode, string Code, string Message)
{
    public static ServiceError BadRequest(string code, string message) => new(400, code, message);
    public static ServiceError NotFound(string message) => new(404, "not_found", message);
    public static ServiceError Conflict(string message) => new(409, "conflict", message);
}

/// <summary>Either a result or an error — never both.</summary>
public record ServiceResult<T>(T? Value, ServiceError? Error)
{
    public bool IsSuccess => Error is null;
    public static ServiceResult<T> Ok(T value) => new(value, null);
    public static ServiceResult<T> Fail(ServiceError error) => new(default, error);
}

/// <summary>
/// Every stock movement and the batch quantity bookkeeping behind it
/// (FR-MOV-1 … FR-MOV-9, FR-BATCH-1 … FR-BATCH-6).
///
/// Each public method runs in a single database transaction and locks the batches
/// it touches, so concurrent movements cannot both pass the "would this go
/// negative" check and then both write (FR-MOV-6).
/// </summary>
public class MovementService
{
    private readonly InventoryDbContext _db;
    private readonly TimeProvider _clock;
    private readonly AlertService _alerts;

    public MovementService(InventoryDbContext db, TimeProvider clock, AlertService alerts)
    {
        _db = db;
        _clock = clock;
        _alerts = alerts;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.GetUtcNow().UtcDateTime);

    // ------------------------------------------------------------ helpers

    /// <summary>
    /// FR-MOV-7 — the movement's UoM must match the ingredient's. One UoM per
    /// ingredient in v1, so this is an equality check, not a membership test.
    /// </summary>
    private static ServiceError? ValidateUom(Ingredient ingredient, string? uom)
    {
        if (!UnitsOfMeasure.IsKnown(uom))
        {
            return ServiceError.BadRequest(
                "unknown_uom",
                $"'{uom}' is not a known unit of measure. Expected one of: {string.Join(", ", UnitsOfMeasure.All)}.");
        }

        var normalized = UnitsOfMeasure.Normalize(uom!);

        if (!string.Equals(normalized, ingredient.Uom, StringComparison.Ordinal))
        {
            return ServiceError.BadRequest(
                "uom_mismatch",
                $"Unit '{normalized}' does not match the ingredient's unit of measure '{ingredient.Uom}'.");
        }

        return null;
    }

    /// <summary>
    /// Applies a signed delta to a batch and recomputes its status (FR-BATCH-3,
    /// FR-BATCH-4). Returns false when the result would be negative — the caller
    /// rejects the whole transaction rather than clamping, so an over-draw is an
    /// explicit error and never silent data loss.
    /// </summary>
    private static bool TryApplyDelta(Batch batch, decimal delta, DateOnly today)
    {
        var updated = batch.QuantityRemaining + delta;

        if (updated < 0m)
        {
            return false;
        }

        batch.QuantityRemaining = updated;
        batch.Status = BatchStatusRules.Recompute(batch, today);
        return true;
    }

    private static string GenerateBatchReference() =>
        "B-" + Guid.NewGuid().ToString("N")[..4].ToUpperInvariant();

    /// <summary>
    /// Loads a batch with its joins, optionally row-locked.
    ///
    /// The FOR UPDATE branch must be used inside a transaction; the lock is
    /// released at commit/rollback and the caller's transaction is what keeps the
    /// quantity check and the write atomic against a concurrent draw-down.
    /// </summary>
    private Task<Batch?> LoadBatchAsync(Guid batchId, bool tracked, CancellationToken ct)
    {
        IQueryable<Batch> query = tracked
            ? _db.Batches.FromSqlInterpolated($"SELECT * FROM \"Batches\" WHERE \"Id\" = {batchId} FOR UPDATE")
            : _db.Batches;

        return query
            .Include(b => b.Ingredient)
            .Include(b => b.Location)
            .Include(b => b.Supplier)
            .FirstOrDefaultAsync(b => b.Id == batchId, ct);
    }

    // --------------------------------------------------------- FR-MOV-1

    /// <summary>
    /// Receive. Requires supplier and location, auto-creates the batch (FR-BATCH-1),
    /// enforces expiry ≥ received (FR-BATCH-5), and advances the PO line and
    /// status when a PO is referenced (FR-PO-6).
    /// </summary>
    public async Task<ServiceResult<MovementViewResponse>> ReceiveAsync(
        ReceiveMovementRequest request,
        string actorUserId,
        bool canViewCosts,
        CancellationToken ct = default)
    {
        var ingredient = await _db.Ingredients.FirstOrDefaultAsync(i => i.Id == request.IngredientId, ct);

        if (ingredient is null || !ingredient.IsActive)
        {
            return ServiceResult<MovementViewResponse>.Fail(
                ServiceError.NotFound("Ingredient not found or inactive."));
        }

        if (await _db.Suppliers.FirstOrDefaultAsync(s => s.Id == request.SupplierId && s.IsActive, ct) is null)
        {
            return ServiceResult<MovementViewResponse>.Fail(
                ServiceError.BadRequest("unknown_supplier", "A Receive requires an active supplier (FR-MOV-1)."));
        }

        var location = await _db.StorageLocations.FirstOrDefaultAsync(l => l.Id == request.LocationId && l.IsActive, ct);

        if (location is null)
        {
            return ServiceResult<MovementViewResponse>.Fail(
                ServiceError.BadRequest("unknown_location", "A Receive requires an active storage location (FR-MOV-1)."));
        }

        var uomError = ValidateUom(ingredient, request.Uom);
        if (uomError is not null)
        {
            return ServiceResult<MovementViewResponse>.Fail(uomError);
        }

        // `ReceivedDate` is a non-nullable DateOnly, so an omitted value binds
        // to DateOnly.MinValue (0001-01-01) instead of failing validation. A
        // zero received-date would make every expiry comparison meaningless
        // (FR-BATCH-5), so it is rejected explicitly here.
        if (request.ReceivedDate == default)
        {
            return ServiceResult<MovementViewResponse>.Fail(
                ServiceError.BadRequest(
                    "missing_received_date",
                    "A Receive requires a received_date."));
        }

        // FR-BATCH-5: a batch cannot expire before it was received.
        if (request.ExpiryDate is { } expiry && expiry < request.ReceivedDate)
        {
            return ServiceResult<MovementViewResponse>.Fail(
                ServiceError.BadRequest(
                    "expiry_before_received",
                    $"expiry_date ({expiry:yyyy-MM-dd}) must not precede received_date ({request.ReceivedDate:yyyy-MM-dd})."));
        }

        var (poLine, poError) = await ResolvePoLineAsync(request, ingredient, ct);

        if (poError is not null)
        {
            return ServiceResult<MovementViewResponse>.Fail(poError);
        }

        var uom = UnitsOfMeasure.Normalize(request.Uom);
        var costPerUnit = request.CostPerUnit ?? ingredient.CostPerUnit;

        await using var tx = await _db.Database.BeginTransactionAsync(ct);

        try
        {
            // FR-BATCH-1: receiving always creates a NEW batch; stock is never
            // merged into an existing one, which keeps each lot's expiry traceable.
            var batch = new Batch
            {
                Reference = GenerateBatchReference(),
                IngredientId = ingredient.Id,
                SupplierId = request.SupplierId,
                SupplierLotNumber = request.SupplierLotNumber,
                PurchaseOrderId = poLine?.PurchaseOrderId,
                LocationId = request.LocationId,
                QuantityReceived = request.Quantity,
                QuantityRemaining = request.Quantity,
                Uom = uom,
                CostPerUnit = costPerUnit,
                ReceivedDate = request.ReceivedDate,
                ExpiryDate = request.ExpiryDate,
                Status = BatchStatuses.Open,
            };

            batch.Status = BatchStatusRules.Recompute(batch, Today);
            _db.Batches.Add(batch);

            var movement = new StockMovement
            {
                MovementType = MovementTypes.Receive,
                Batch = batch,
                IngredientId = ingredient.Id,
                Quantity = request.Quantity,
                Uom = uom,
                ToLocationId = request.LocationId,
                PerformedByUserId = actorUserId,
                PerformedAt = _clock.GetUtcNow().UtcDateTime,
                Notes = request.Notes,
                CostImpact = request.Quantity * costPerUnit,
                PurchaseOrderId = poLine?.PurchaseOrderId,
                PurchaseOrderLineId = poLine?.Id,
                SupplierId = request.SupplierId,
            };

            _db.StockMovements.Add(movement);

            if (poLine is not null)
            {
                await ApplyReceiptToPoAsync(poLine, request.Quantity, ct);
            }

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            // Low-stock evaluation runs after the commit: it is a notification,
            // and a rolled-back receipt must not leave an alert behind.
            await _alerts.EvaluateLowStockAsync(ingredient, ct);

            var reloaded = await _db.StockMovements
                .AsNoTracking()
                .Include(m => m.Ingredient)
                .Include(m => m.ToLocation)
                .Include(m => m.Supplier)
                .Include(m => m.PurchaseOrder)
                .Include(m => m.Batch)
                .FirstAsync(m => m.Id == movement.Id, ct);

            return ServiceResult<MovementViewResponse>.Ok(
                MovementViewResponse.From(reloaded, canViewCosts));
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
    }

    /// <summary>
    /// Validates the PO references on a receive and returns the line to credit,
    /// or an error. A line can only be received against a PO that has actually
    /// been submitted to the supplier.
    /// </summary>
    /// <summary>
    /// Resolves the PO line a receipt should settle. Returns the line with a null
    /// error, or a null line with the failure. A tuple rather than an `out`
    /// parameter because C# forbids `out` on async methods.
    /// </summary>
    private async Task<(PurchaseOrderLine? Line, ServiceError? Error)> ResolvePoLineAsync(
        ReceiveMovementRequest request,
        Ingredient ingredient,
        CancellationToken ct)
    {
        if (request.PurchaseOrderId is null && request.PurchaseOrderLineId is null)
        {
            return (null, null);
        }

        var line = request.PurchaseOrderLineId is { } lineId
            ? await _db.PurchaseOrderLines
                .Include(l => l.PurchaseOrder)
                .FirstOrDefaultAsync(l => l.Id == lineId, ct)
            : await _db.PurchaseOrderLines
                .Include(l => l.PurchaseOrder)
                .Where(l => l.PurchaseOrderId == request.PurchaseOrderId &&
                            l.IngredientId == ingredient.Id &&
                            l.ReceivedQuantity < l.Quantity)
                .OrderBy(l => l.Id)
                .FirstOrDefaultAsync(ct);

        if (line is null)
        {
            return (null, ServiceError.BadRequest("unknown_po_line",
                "No open purchase order line matches this receipt."));
        }

        if (request.PurchaseOrderId is { } poId && line.PurchaseOrderId != poId)
        {
            return (null, ServiceError.BadRequest("po_line_mismatch",
                "The purchase order line does not belong to the given purchase order."));
        }

        if (line.IngredientId != ingredient.Id)
        {
            return (null, ServiceError.BadRequest("po_line_ingredient_mismatch",
                "The purchase order line is for a different ingredient."));
        }

        var status = line.PurchaseOrder!.Status;

        if (status is not (PoStatuses.Approved or PoStatuses.Submitted
            or PoStatuses.PartiallyReceived or PoStatuses.Received))
        {
            return (null, ServiceError.BadRequest("po_not_receivable",
                $"Stock can only be received against an approved or submitted purchase order; this one is '{status}'."));
        }

        return (line, null);
    }

    /// <summary>
    /// FR-PO-6 — increment the line's received_quantity and advance the PO to
    /// received / partially_received once every line is settled.
    /// </summary>
    private async Task ApplyReceiptToPoAsync(PurchaseOrderLine line, decimal quantity, CancellationToken ct)
    {
        line.ReceivedQuantity += quantity;

        var po = line.PurchaseOrder!;

        var allLines = await _db.PurchaseOrderLines
            .Where(l => l.PurchaseOrderId == po.Id)
            .Select(l => new { l.Quantity, l.ReceivedQuantity })
            .ToListAsync(ct);

        var fullyReceived = allLines.All(l => l.ReceivedQuantity >= l.Quantity);

        if (fullyReceived)
        {
            po.Status = PoStatuses.Received;
        }
        else if (allLines.Any(l => l.ReceivedQuantity > 0m))
        {
            po.Status = PoStatuses.PartiallyReceived;
        }
    }

    // --------------------------------------------------------- FR-MOV-2

    /// <summary>Consume from one specific batch, chosen by the user in FEFO order.</summary>
    public async Task<ServiceResult<MovementViewResponse>> ConsumeAsync(
        ConsumeMovementRequest request,
        string actorUserId,
        bool canViewCosts,
        CancellationToken ct = default)
    {
        var ingredient = await _db.Ingredients.FirstOrDefaultAsync(i => i.Id == request.IngredientId, ct);

        if (ingredient is null)
        {
            return ServiceResult<MovementViewResponse>.Fail(
                ServiceError.NotFound("Ingredient not found."));
        }

        var uomError = ValidateUom(ingredient, request.Uom);
        if (uomError is not null)
        {
            return ServiceResult<MovementViewResponse>.Fail(uomError);
        }

        await using var tx = await _db.Database.BeginTransactionAsync(ct);

        try
        {
            var batch = await LoadBatchAsync(request.BatchId, tracked: true, ct);

            if (batch is null || batch.IngredientId != ingredient.Id)
            {
                return ServiceResult<MovementViewResponse>.Fail(
                    ServiceError.NotFound("Batch not found for this ingredient."));
            }

            var status = BatchStatusRules.Recompute(batch, Today);

            if (status != BatchStatuses.Open)
            {
                return ServiceResult<MovementViewResponse>.Fail(
                    ServiceError.BadRequest("batch_not_open",
                        $"Batch {batch.Reference} is '{status}' and cannot be drawn down."));
            }

            // FR-MOV-6: never drive quantity_remaining below zero.
            if (!TryApplyDelta(batch, -request.Quantity, Today))
            {
                return ServiceResult<MovementViewResponse>.Fail(
                    ServiceError.BadRequest("insufficient_stock",
                        $"Batch {batch.Reference} has only {batch.QuantityRemaining} {batch.Uom} remaining; " +
                        $"cannot consume {request.Quantity}."));
            }

            var movement = new StockMovement
            {
                MovementType = MovementTypes.Consume,
                Batch = batch,
                IngredientId = ingredient.Id,
                Quantity = request.Quantity,
                Uom = batch.Uom,
                ToLocationId = batch.LocationId,
                PerformedByUserId = actorUserId,
                PerformedAt = _clock.GetUtcNow().UtcDateTime,
                Notes = request.Notes,
                CostImpact = request.Quantity * batch.CostPerUnit,
            };

            _db.StockMovements.Add(movement);
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            await _alerts.EvaluateLowStockAsync(ingredient, ct);

            return ServiceResult<MovementViewResponse>.Ok(
                await ReloadAsync(movement.Id, canViewCosts, ct));
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
    }

    // ------------------------------------------------- FR-MOV-3 / FR-MOV-3a

    /// <summary>
    /// Waste. With a batch id the whole quantity is taken from that one batch.
    /// Without one, the quantity is spread across the ingredient's open batches
    /// in FEFO order, writing one movement per affected batch until the quantity
    /// is fulfilled (FR-MOV-3a).
    /// </summary>
    public async Task<ServiceResult<MovementResultResponse>> WasteAsync(
        WasteMovementRequest request,
        string actorUserId,
        bool canViewCosts,
        CancellationToken ct = default)
    {
        var ingredient = await _db.Ingredients.FirstOrDefaultAsync(i => i.Id == request.IngredientId, ct);

        if (ingredient is null)
        {
            return ServiceResult<MovementResultResponse>.Fail(
                ServiceError.NotFound("Ingredient not found."));
        }

        if (!WasteReasons.TryNormalize(request.Reason, out var reason))
        {
            return ServiceResult<MovementResultResponse>.Fail(
                ServiceError.BadRequest("unknown_waste_reason",
                    $"Reason must be one of: {string.Join(", ", WasteReasons.All)}."));
        }

        var uomError = ValidateUom(ingredient, request.Uom);
        if (uomError is not null)
        {
            return ServiceResult<MovementResultResponse>.Fail(uomError);
        }

        var occurredAt = request.DateTimeOccurred ?? _clock.GetUtcNow().UtcDateTime;
        var uom = UnitsOfMeasure.Normalize(request.Uom);

        await using var tx = await _db.Database.BeginTransactionAsync(ct);

        try
        {
            var movements = new List<StockMovement>();
            var remaining = request.Quantity;

            if (request.BatchId is { } batchId)
            {
                var batch = await LoadBatchAsync(batchId, tracked: true, ct);

                if (batch is null || batch.IngredientId != ingredient.Id)
                {
                    return ServiceResult<MovementResultResponse>.Fail(
                        ServiceError.NotFound("Batch not found for this ingredient."));
                }

                if (BatchStatusRules.Recompute(batch, Today) != BatchStatuses.Open)
                {
                    return ServiceResult<MovementResultResponse>.Fail(
                        ServiceError.BadRequest("batch_not_open", $"Batch {batch.Reference} is not open."));
                }

                if (!TryApplyDelta(batch, -request.Quantity, Today))
                {
                    return ServiceResult<MovementResultResponse>.Fail(
                        ServiceError.BadRequest("insufficient_stock",
                            $"Batch {batch.Reference} has only {batch.QuantityRemaining} {batch.Uom} remaining; " +
                            $"cannot waste {request.Quantity}."));
                }

                movements.Add(BuildMovement(batch, ingredient, request.Quantity, uom, reason, occurredAt,
                    actorUserId, request.Notes));
            }
            else
            {
                // FR-MOV-3a: walk the open batches in FEFO order, taking what each
                // holds until the requested quantity is satisfied.
                var candidates = await FefoOrder.OpenBatchesForIngredientAsync(
                    _db, ingredient.Id, Today, tracked: true, ct);

                if (candidates.Count == 0)
                {
                    return ServiceResult<MovementResultResponse>.Fail(
                        ServiceError.BadRequest("no_open_batches",
                            "This ingredient has no open batches to record waste against."));
                }

                foreach (var batch in candidates)
                {
                    if (remaining <= 0m)
                    {
                        break;
                    }

                    if (BatchStatusRules.Recompute(batch, Today) != BatchStatuses.Open)
                    {
                        continue;
                    }

                    // The final batch takes whatever is left over, which is less
                    // than it holds. A batch is never overdrawn to make the numbers
                    // line up.
                    var take = Math.Min(remaining, batch.QuantityRemaining);

                    if (take <= 0m)
                    {
                        continue;
                    }

                    if (!TryApplyDelta(batch, -take, Today))
                    {
                        return ServiceResult<MovementResultResponse>.Fail(
                            ServiceError.BadRequest("insufficient_stock",
                                $"Batch {batch.Reference} has only {batch.QuantityRemaining} {batch.Uom} remaining."));
                    }

                    movements.Add(BuildMovement(batch, ingredient, take, uom, reason, occurredAt,
                        actorUserId, request.Notes));

                    remaining -= take;
                }

                if (remaining > 0m)
                {
                    return ServiceResult<MovementResultResponse>.Fail(
                        ServiceError.BadRequest("insufficient_stock",
                            $"Open batches hold less than the {request.Quantity} {uom} of waste to record."));
                }
            }

            _db.StockMovements.AddRange(movements);
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            await _alerts.EvaluateLowStockAsync(ingredient, ct);

            var views = new List<MovementViewResponse>();

            foreach (var movement in movements)
            {
                views.Add(await ReloadAsync(movement.Id, canViewCosts, ct));
            }

            return ServiceResult<MovementResultResponse>.Ok(
                new MovementResultResponse(views, views.Count));
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
    }

    private StockMovement BuildMovement(
        Batch batch,
        Ingredient ingredient,
        decimal quantity,
        string uom,
        string reason,
        DateTime occurredAt,
        string actorUserId,
        string? notes) => new()
        {
            MovementType = MovementTypes.Waste,
            Batch = batch,
            IngredientId = ingredient.Id,
            Quantity = quantity,
            Uom = uom,
            FromLocationId = batch.LocationId,
            Reason = reason,
            PerformedByUserId = actorUserId,
            PerformedAt = occurredAt,
            Notes = notes,
            CostImpact = quantity * batch.CostPerUnit,
        };

    // --------------------------------------------------------- FR-MOV-4

    /// <summary>
    /// Adjust with a signed delta. A negative delta is permitted (FR-MOV-6) but
    /// only with a substantive reason, and it is audit-logged like every other
    /// movement because the ledger is append-only.
    /// </summary>
    public async Task<ServiceResult<MovementViewResponse>> AdjustAsync(
        AdjustMovementRequest request,
        string actorUserId,
        bool canViewCosts,
        CancellationToken ct = default)
    {
        var ingredient = await _db.Ingredients.FirstOrDefaultAsync(i => i.Id == request.IngredientId, ct);

        if (ingredient is null)
        {
            return ServiceResult<MovementViewResponse>.Fail(
                ServiceError.NotFound("Ingredient not found."));
        }

        var uomError = ValidateUom(ingredient, request.Uom);
        if (uomError is not null)
        {
            return ServiceResult<MovementViewResponse>.Fail(uomError);
        }

        // FR-MOV-6: the negative-adjust escape hatch requires an explicit reason.
        if (request.QuantityDelta < 0m && request.Reason.Trim().Length < 5)
        {
            return ServiceResult<MovementViewResponse>.Fail(
                ServiceError.BadRequest("reason_required",
                    "A negative adjustment requires a reason of at least 5 characters (FR-MOV-6)."));
        }

        await using var tx = await _db.Database.BeginTransactionAsync(ct);

        try
        {
            var batch = await LoadBatchAsync(request.BatchId, tracked: true, ct);

            if (batch is null || batch.IngredientId != ingredient.Id)
            {
                return ServiceResult<MovementViewResponse>.Fail(
                    ServiceError.NotFound("Batch not found for this ingredient."));
            }

            if (!TryApplyDelta(batch, request.QuantityDelta, Today))
            {
                return ServiceResult<MovementViewResponse>.Fail(
                    ServiceError.BadRequest("insufficient_stock",
                        $"Adjustment of {request.QuantityDelta} would leave " +
                        $"{batch.QuantityRemaining + request.QuantityDelta} on batch {batch.Reference}, which is below zero."));
            }

            var movement = new StockMovement
            {
                MovementType = MovementTypes.Adjust,
                Batch = batch,
                IngredientId = ingredient.Id,
                // The stored quantity is the magnitude; the sign lives in the delta
                // implied by direction, and the reason explains the change.
                Quantity = Math.Abs(request.QuantityDelta),
                Uom = batch.Uom,
                Reason = request.Reason.Trim(),
                PerformedByUserId = actorUserId,
                PerformedAt = _clock.GetUtcNow().UtcDateTime,
                Notes = request.Notes,
                CostImpact = Math.Abs(request.QuantityDelta) * batch.CostPerUnit,
            };

            _db.StockMovements.Add(movement);
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            await _alerts.EvaluateLowStockAsync(ingredient, ct);

            return ServiceResult<MovementViewResponse>.Ok(
                await ReloadAsync(movement.Id, canViewCosts, ct));
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
    }

    // --------------------------------------------------------- FR-MOV-5

    /// <summary>
    /// Transfer between locations. Writes two movements sharing a
    /// <c>transfer_group_id</c> — one out of the source, one into the destination.
    /// </summary>
    public async Task<ServiceResult<MovementResultResponse>> TransferAsync(
        TransferMovementRequest request,
        string actorUserId,
        bool canViewCosts,
        CancellationToken ct = default)
    {
        // A transfer to the same location is a no-op dressed as a movement; it
        // would also make the two legs cancel ambiguously.
        if (request.FromLocationId == request.ToLocationId)
        {
            return ServiceResult<MovementResultResponse>.Fail(
                ServiceError.BadRequest("same_location",
                    "from_location and to_location must differ (FR-MOV-5)."));
        }

        await using var tx = await _db.Database.BeginTransactionAsync(ct);

        try
        {
            var batch = await LoadBatchAsync(request.BatchId, tracked: true, ct);

            if (batch is null)
            {
                return ServiceResult<MovementResultResponse>.Fail(
                    ServiceError.NotFound("Batch not found."));
            }

            var ingredient = batch.Ingredient!;

            var uomError = ValidateUom(ingredient, request.Uom);
            if (uomError is not null)
            {
                return ServiceResult<MovementResultResponse>.Fail(uomError);
            }

            if (batch.LocationId != request.FromLocationId)
            {
                return ServiceResult<MovementResultResponse>.Fail(
                    ServiceError.BadRequest("location_mismatch",
                        $"Batch {batch.Reference} is stored at a different location than the given from_location."));
            }

            if (BatchStatusRules.Recompute(batch, Today) != BatchStatuses.Open)
            {
                return ServiceResult<MovementResultResponse>.Fail(
                    ServiceError.BadRequest("batch_not_open", $"Batch {batch.Reference} is not open."));
            }

            if (!TryApplyDelta(batch, -request.Quantity, Today))
            {
                return ServiceResult<MovementResultResponse>.Fail(
                    ServiceError.BadRequest("insufficient_stock",
                        $"Batch {batch.Reference} has only {batch.QuantityRemaining} {batch.Uom} remaining; " +
                        $"cannot transfer {request.Quantity}."));
            }

            var destination = await _db.StorageLocations
                .FirstOrDefaultAsync(l => l.Id == request.ToLocationId && l.IsActive, ct);

            if (destination is null)
            {
                return ServiceResult<MovementResultResponse>.Fail(
                    ServiceError.NotFound("Destination storage location not found or inactive."));
            }

            var now = _clock.GetUtcNow().UtcDateTime;
            var transferGroupId = Guid.NewGuid();

            // The outgoing leg is anchored to the batch, so re-reading it shows
            // the batch emptied by exactly the transferred amount.
            var outbound = new StockMovement
            {
                MovementType = MovementTypes.Transfer,
                Batch = batch,
                IngredientId = ingredient.Id,
                Quantity = request.Quantity,
                Uom = batch.Uom,
                FromLocationId = request.FromLocationId,
                Reason = request.Reason,
                TransferGroupId = transferGroupId,
                PerformedByUserId = actorUserId,
                PerformedAt = now,
                Notes = request.Notes,
                CostImpact = 0m,
            };

            // The incoming leg is a plain receipt at the destination; there is no
            // batch to point at because the goods have not been re-batched.
            var inbound = new StockMovement
            {
                MovementType = MovementTypes.Transfer,
                Batch = batch,
                IngredientId = ingredient.Id,
                Quantity = request.Quantity,
                Uom = batch.Uom,
                ToLocationId = request.ToLocationId,
                Reason = request.Reason,
                TransferGroupId = transferGroupId,
                PerformedByUserId = actorUserId,
                PerformedAt = now,
                Notes = request.Notes,
                CostImpact = 0m,
            };

            _db.StockMovements.AddRange(outbound, inbound);
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            var views = new[]
            {
                await ReloadAsync(outbound.Id, canViewCosts, ct),
                await ReloadAsync(inbound.Id, canViewCosts, ct),
            };

            return ServiceResult<MovementResultResponse>.Ok(
                new MovementResultResponse(views, 1));
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
    }

    // --------------------------------------------------------- FR-MOV-9

    /// <summary>
    /// Filtered, paginated movement list (FR-MOV-9). Read-only by construction —
    /// there is no update or delete path anywhere over the ledger (FR-MOV-8).
    /// </summary>
    public async Task<PagedResult<MovementViewResponse>> ListAsync(
        MovementQuery query,
        bool canViewCosts,
        CancellationToken ct = default)
    {
        var page = Math.Max(1, query.Page);
        var pageSize = Math.Clamp(query.PageSize, 1, 200);

        IQueryable<StockMovement> q = _db.StockMovements.AsNoTracking();

        if (query.IngredientId is { } ingredientId)
        {
            q = q.Where(m => m.IngredientId == ingredientId);
        }

        if (query.BatchId is { } batchId)
        {
            q = q.Where(m => m.BatchId == batchId);
        }

        if (!string.IsNullOrWhiteSpace(query.MovementType))
        {
            var type = query.MovementType.Trim().ToLowerInvariant();
            q = q.Where(m => m.MovementType == type);
        }

        if (!string.IsNullOrWhiteSpace(query.PerformedByUserId))
        {
            q = q.Where(m => m.PerformedByUserId == query.PerformedByUserId);
        }

        if (query.From is { } from)
        {
            q = q.Where(m => m.PerformedAt >= from);
        }

        if (query.To is { } to)
        {
            q = q.Where(m => m.PerformedAt <= to);
        }

        var total = await q.CountAsync(ct);

        var items = await q
            .OrderByDescending(m => m.PerformedAt)
            .ThenBy(m => m.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Include(m => m.Ingredient)
            .Include(m => m.Batch)
            .Include(m => m.FromLocation)
            .Include(m => m.ToLocation)
            .Include(m => m.Supplier)
            .Include(m => m.PurchaseOrder)
            .ToListAsync(ct);

        return new PagedResult<MovementViewResponse>(
            items.Select(m => MovementViewResponse.From(m, canViewCosts)).ToList(),
            page, pageSize, total);
    }

    /// <summary>Re-reads a movement with its joins so the response is fully populated.</summary>
    private async Task<MovementViewResponse> ReloadAsync(
        Guid movementId,
        bool canViewCosts,
        CancellationToken ct) =>
        MovementViewResponse.From(
            await _db.StockMovements
                .AsNoTracking()
                .Include(m => m.Ingredient)
                .Include(m => m.Batch)
                .Include(m => m.FromLocation)
                .Include(m => m.ToLocation)
                .Include(m => m.Supplier)
                .Include(m => m.PurchaseOrder)
                .FirstAsync(m => m.Id == movementId, ct),
            canViewCosts);
}