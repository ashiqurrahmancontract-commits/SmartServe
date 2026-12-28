namespace InventoryService.Models;

/// <summary>
/// The single definition of batch status (FR-BATCH-3, FR-BATCH-4).
///
/// Depleted and expired are both terminal in the sense that nothing promotes
/// them back to open: stock is never added to an existing batch, a receipt always
/// creates a new one (FR-BATCH-1). This keeps the rules idempotent, which matters
/// because they run on every read as well as on every write.
/// </summary>
public static class BatchStatusRules
{
    /// <summary>
    /// Status implied by the batch's quantity and dates. Callers persist the
    /// result; nothing reads <see cref="Batch.Status"/> without recomputing first.
    /// </summary>
    /// <param name="quantityRemaining">Quantity — numeric(18,3).</param>
    /// <param name="expiryDate">Null when the product has no expiry date.</param>
    /// <param name="today">Injected so the rule is deterministic and testable.</param>
    public static string Recompute(decimal quantityRemaining, DateOnly? expiryDate, DateOnly today)
    {
        // Fully consumed wins over expiry: there is nothing left to waste.
        if (quantityRemaining <= 0m)
        {
            return BatchStatuses.Depleted;
        }

        // "expiry_date < today" — a batch expiring today is still usable today.
        if (expiryDate is { } expiry && expiry < today)
        {
            return BatchStatuses.Expired;
        }

        return BatchStatuses.Open;
    }

    /// <summary>Overload for an entity, returning the status it should carry.</summary>
    public static string Recompute(Batch batch, DateOnly today) =>
        Recompute(batch.QuantityRemaining, batch.ExpiryDate, today);

    /// <summary>True when the batch can still be drawn down.</summary>
    public static bool IsOpen(Batch batch, DateOnly today) =>
        Recompute(batch, today) == BatchStatuses.Open;
}