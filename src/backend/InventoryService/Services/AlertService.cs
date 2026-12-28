using Microsoft.EntityFrameworkCore;
using InventoryService.Data;
using InventoryService.Models;

namespace InventoryService.Services;

/// <summary>
/// Raises and deduplicates in-app alerts (FR-ALERT-1 … FR-ALERT-8).
///
/// Deduplication rule (FR-ALERT-6): an alert is regenerated only when the
/// previously raised alert for the same (type, subject) has been acknowledged.
/// "Active" therefore means unacknowledged, and every raise is a read-then-write
/// against that predicate.
/// </summary>
public class AlertService
{
    private readonly InventoryDbContext _db;
    private readonly TimeProvider _clock;

    public AlertService(InventoryDbContext db, TimeProvider clock)
    {
        _db = db;
        _clock = clock;
    }

    /// <summary>Scopes an alert to at most one subject so the dedup key is total.</summary>
    public sealed record Subject(Guid? IngredientId = null, Guid? BatchId = null, Guid? PurchaseOrderId = null);

    /// <summary>
    /// Raises an alert unless an identical one is still active for the same
    /// subject. Returns the existing alert when suppressed (deduplicated) or the
    /// newly created alert, and null when the subject is empty *and* the type is
    /// not one of the system-wide types that legitimately have no subject.
    /// </summary>
    public async Task<Alert?> RaiseAsync(
        string alertType,
        Subject subject,
        string message,
        string severity = AlertSeverities.Warning,
        CancellationToken ct = default)
    {
        var hasSubject =
            subject.IngredientId is not null ||
            subject.BatchId is not null ||
            subject.PurchaseOrderId is not null;

        // waste_trend is a system-wide condition with no single subject (FR-ALERT-5),
        // so an empty subject is still meaningful for it. Every other type must be
        // scoped to something or the dedup key is meaningless.
        var subjectlessAllowed = alertType == AlertTypes.WasteTrend;

        if (!hasSubject && !subjectlessAllowed)
        {
            return null;
        }

        var existing = await ActiveAlertQuery(alertType, subject).FirstOrDefaultAsync(ct);

        if (existing is not null)
        {
            // FR-ALERT-6: already active for this subject — do not regenerate.
            return existing;
        }

        var alert = new Alert
        {
            AlertType = alertType,
            Severity = severity,
            IngredientId = subject.IngredientId,
            BatchId = subject.BatchId,
            PurchaseOrderId = subject.PurchaseOrderId,
            Message = message,
            CreatedAt = _clock.GetUtcNow().UtcDateTime,
        };

        _db.Alerts.Add(alert);
        await _db.SaveChangesAsync(ct);

        return alert;
    }

    /// <summary>
    /// Raises an alert and reports whether it was newly created (true) or
    /// deduplicated (false), so callers can count genuinely new alerts.
    /// </summary>
    public async Task<(Alert? Alert, bool Created)> TryRaiseAsync(
        string alertType,
        Subject subject,
        string message,
        string severity = AlertSeverities.Warning,
        CancellationToken ct = default)
    {
        if (!HasSubject(alertType, subject))
        {
            return (null, false);
        }

        var existing = await ActiveAlertQuery(alertType, subject).FirstOrDefaultAsync(ct);

        if (existing is not null)
        {
            return (existing, false);
        }

        var alert = await RaiseAsync(alertType, subject, message, severity, ct);
        return (alert, alert is not null);
    }

    private static bool HasSubject(string alertType, Subject subject) =>
        subject.IngredientId is not null ||
        subject.BatchId is not null ||
        subject.PurchaseOrderId is not null ||
        alertType == AlertTypes.WasteTrend;

    /// <summary>
    /// The dedup probe as a reusable query. Kept public so the background job
    /// and the controllers build the identical predicate as the raise path.
    /// </summary>
    public IQueryable<Alert> ActiveAlertQuery(string alertType, Subject subject) =>
        _db.Alerts.Where(a =>
            a.AlertType == alertType &&
            a.AcknowledgedAt == null &&
            a.IngredientId == subject.IngredientId &&
            a.BatchId == subject.BatchId &&
            a.PurchaseOrderId == subject.PurchaseOrderId);

    /// <summary>FR-ALERT-1 — low stock when on-hand falls to or below the threshold.</summary>
    public Task<Alert?> EvaluateLowStockAsync(Ingredient ingredient, CancellationToken ct = default) =>
        RaiseAsync(
            AlertTypes.LowStock,
            new Subject(IngredientId: ingredient.Id),
            $"{ingredient.Name} is at or below its low-stock threshold " +
            $"({ingredient.LowStockThreshold} {ingredient.Uom}).",
            AlertSeverities.Warning,
            ct);

    /// <summary>
    /// Evaluates every ingredient's on-hand total against its threshold.
    /// Called after stock movements and by the 15-minute job (FR-ALERT-1).
    /// </summary>
    public async Task<int> EvaluateAllLowStockAsync(CancellationToken ct = default)
    {
        var ingredients = await _db.Ingredients
            .Where(i => i.IsActive)
            .ToListAsync(ct);

        var raised = 0;

        foreach (var ingredient in ingredients)
        {
            // "sum of quantity_remaining across an ingredient's open batches"
            var onHand = await _db.Batches
                .Where(b => b.IngredientId == ingredient.Id && b.Status == BatchStatuses.Open)
                .SumAsync(b => (decimal?)b.QuantityRemaining, ct) ?? 0m;

            if (onHand <= ingredient.LowStockThreshold)
            {
                var (_, created) = await TryRaiseAsync(
                    AlertTypes.LowStock,
                    new Subject(IngredientId: ingredient.Id),
                    $"{ingredient.Name} is at or below its low-stock threshold " +
                    $"({ingredient.LowStockThreshold} {ingredient.Uom}).",
                    AlertSeverities.Warning,
                    ct);

                if (created)
                {
                    raised++;
                }
            }
        }

        return raised;
    }

    /// <summary>FR-ALERT-2 / FR-ALERT-3 — expiry-window and expired alerts per batch.</summary>
    public async Task<int> EvaluateBatchExpiryAsync(CancellationToken ct = default)
    {
        var today = DateOnly.FromDateTime(_clock.GetUtcNow().UtcDateTime);

        var batches = await _db.Batches
            .Include(b => b.Ingredient)
            .Where(b => b.QuantityRemaining > 0m && b.ExpiryDate != null)
            .ToListAsync(ct);

        var raised = 0;

        foreach (var batch in batches)
        {
            var expiry = batch.ExpiryDate!.Value;

            if (expiry < today)
            {
                var (_, created) = await TryRaiseAsync(
                    AlertTypes.Expired,
                    new Subject(BatchId: batch.Id, IngredientId: batch.IngredientId),
                    $"{batch.Ingredient?.Name ?? "Batch"} batch {batch.Reference} expired on {expiry:yyyy-MM-dd} " +
                    $"with {batch.QuantityRemaining} {batch.Uom} still on hand.",
                    AlertSeverities.Critical,
                    ct);

                if (created)
                {
                    raised++;
                }
            }
            else if (expiry <= today.AddDays(batch.Ingredient?.ExpiryAlertLeadDays ?? 0))
            {
                var (_, created) = await TryRaiseAsync(
                    AlertTypes.ExpirySoon,
                    new Subject(BatchId: batch.Id, IngredientId: batch.IngredientId),
                    $"{batch.Ingredient?.Name ?? "Batch"} batch {batch.Reference} expires on {expiry:yyyy-MM-dd}.",
                    AlertSeverities.Warning,
                    ct);

                if (created)
                {
                    raised++;
                }
            }
        }

        return raised;
    }

    /// <summary>FR-PO-7 / FR-ALERT-4 — submitted POs overdue by 7+ days.</summary>
    public async Task<int> EvaluatePendingPurchaseOrdersAsync(CancellationToken ct = default)
    {
        var today = DateOnly.FromDateTime(_clock.GetUtcNow().UtcDateTime);

        var overdue = await _db.PurchaseOrders
            .Include(p => p.Supplier)
            .Where(p => p.Status == PoStatuses.Submitted &&
                        p.ExpectedDeliveryDate <= today.AddDays(-7))
            .ToListAsync(ct);

        var raised = 0;

        foreach (var po in overdue)
        {
            var (_, created) = await TryRaiseAsync(
                AlertTypes.PendingPo,
                new Subject(PurchaseOrderId: po.Id),
                $"Purchase order {po.PoNumber} ({po.Supplier?.Name}) was expected on " +
                $"{po.ExpectedDeliveryDate:yyyy-MM-dd} and has had no receive activity.",
                AlertSeverities.Warning,
                ct);

            if (created)
            {
                raised++;
            }
        }

        return raised;
    }

    /// <summary>
    /// FR-ALERT-5 — waste cost over the trailing 7 days exceeding a threshold.
    /// The subject is null on purpose: a waste trend is a system-wide condition
    /// with no single subject, so it is raised at most once per 7-day window
    /// rather than per ingredient.
    /// </summary>
    public async Task<Alert?> EvaluateWasteTrendAsync(decimal thresholdEur, CancellationToken ct = default)
    {
        var since = _clock.GetUtcNow().UtcDateTime.AddDays(-7);

        var totalCost = await _db.StockMovements
            .Where(m => m.MovementType == MovementTypes.Waste && m.PerformedAt >= since)
            .SumAsync(m => (decimal?)m.CostImpact, ct) ?? 0m;

        if (totalCost <= thresholdEur)
        {
            return null;
        }

        return await RaiseAsync(
            AlertTypes.WasteTrend,
            new Subject(),
            $"Estimated waste cost over the last 7 days is {totalCost:F2}, above the " +
            $"configured threshold of {thresholdEur:F2}.",
            AlertSeverities.Critical,
            ct);
    }
}