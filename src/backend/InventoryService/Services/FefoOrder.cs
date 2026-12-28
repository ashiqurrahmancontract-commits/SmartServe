using Microsoft.EntityFrameworkCore;
using InventoryService.Data;
using InventoryService.Models;

namespace InventoryService.Services;

/// <summary>
/// First-Expired-First-Out ordering (FR-BATCH-6):
/// <c>expiry_date ASC NULLS LAST, received_date ASC</c>.
///
/// NULLS LAST is deliberate — a product with no expiry date is the *last* thing
/// to be drawn down, not the first. It is stated explicitly rather than left to
/// PostgreSQL's default NULL ordering so the rule survives a driver or index
/// change, and so the intent is greppable.
///
/// This is the one place batch order is defined; the batch list endpoint and the
/// waste fan-out (FR-MOV-3a) both call it so they cannot drift apart.
/// </summary>
public static class FefoOrder
{
    /// <summary>
    /// Applies FEFO to a batch query. The expression mirrors the indexed column
    /// order <c>ix_batches_fefo</c> so PostgreSQL can satisfy the sort from the
    /// index rather than sorting the whole table.
    /// </summary>
    public static IQueryable<Batch> Apply(IQueryable<Batch> query) =>
        query
            .OrderBy(b => b.ExpiryDate.HasValue)
            .ThenBy(b => b.ExpiryDate)
            .ThenBy(b => b.ReceivedDate)
            .ThenBy(b => b.Id);

    /// <summary>
    /// Same ordering for the tracked-collection case, used after batches have
    /// already been materialised (which waste fan-out does, because it must
    /// lock and mutate them).
    /// </summary>
    public static IOrderedEnumerable<Batch> Apply(IEnumerable<Batch> batches) =>
        batches
            .OrderBy(b => b.ExpiryDate.HasValue)
            .ThenBy(b => b.ExpiryDate)
            .ThenBy(b => b.ReceivedDate)
            .ThenBy(b => b.Id);

    /// <summary>
    /// Open batches for an ingredient, FEFO-ordered, ready to draw down.
    ///
    /// When <paramref name="tracked"/> is true the rows come back via a
    /// <c>FOR UPDATE</c> raw query so the quantity check and the subsequent write
    /// are serialised against concurrent draw-downs. The predicate lives inside
    /// the SQL (not in a LINQ Where) because raw SQL composes no further filtering.
    /// The caller's transaction supplies the row locks; without one they expire at
    /// statement end, so this overload is only ever used inside a transaction.
    /// </summary>
    public static Task<List<Batch>> OpenBatchesForIngredientAsync(
        InventoryDbContext db,
        Guid ingredientId,
        DateOnly today,
        bool tracked,
        CancellationToken ct = default)
    {
        if (!tracked)
        {
            var query = db.Batches
                .Where(b => b.IngredientId == ingredientId && b.QuantityRemaining > 0m);
            return Apply(query).ToListAsync(ct);
        }

        // The schema uses QUOTED PascalCase table and column names
        // ("Batches"."IngredientId", "Batches"."QuantityRemaining"), because
        // EF Core's default Npgsql naming convention preserves the CLR names.
        // The interpolation is a SINGLE brace — `{{ingredientId}}` would send
        // the literal text "{ingredientId}" to PostgreSQL and fail with
        // "syntax error at or near '{'".
        var raw = db.Batches.FromSqlInterpolated(
            $"SELECT * FROM \"Batches\" WHERE \"IngredientId\" = {ingredientId} AND \"QuantityRemaining\" > 0 FOR UPDATE");

        return Apply(raw).ToListAsync(ct);
    }
}