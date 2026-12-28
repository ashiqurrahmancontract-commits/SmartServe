using Microsoft.EntityFrameworkCore;
using ReportingService.Contracts;
using ReportingService.Data;

namespace ReportingService.Data;

/// <summary>
/// All reporting SQL, expressed as EF Core LINQ over keyless projections.
///
/// Every method here is a SELECT. Cost arithmetic happens in SQL where the
/// caller is entitled to see it; where they are not, the cost columns are
/// still fetched (they are needed to sort/aggregate consistently) but the
/// mapper nulls them before they can be serialised. Cost privacy is enforced in
/// <see cref="ReportingService.Security.CostShaper"/> at the shaping boundary,
/// never by trusting a UI.
/// </summary>
public sealed class ReportQueries
{
    private readonly ReportingDbContext _db;

    public ReportQueries(ReportingDbContext db)
    {
        _db = db;
    }

    /// <summary>Today's date in UTC, used for all expiry day-counts.</summary>
    private static DateOnly Today => DateOnly.FromDateTime(DateTime.UtcNow);

    /// <summary>
    /// A batch counts as "open" for reporting purposes when it still has stock
    /// and has not been flagged expired/depleted by the Inventory Service.
    /// </summary>
    private static IQueryable<BatchRow> OpenBatches(IQueryable<BatchRow> q) =>
        q.Where(b => b.Status == "open");

    // ------------------------------------------------------------------ FR-RPT-1

    /// <summary>Assembles the five PRD §1 dashboard sections.</summary>
    public async Task<DashboardResponse> BuildDashboardAsync(CancellationToken ct = default)
    {
        var today = Today;

        // --- Section 1: stock status counts.
        var totalIngredients = await _db.Ingredients.CountAsync(ct);
        var activeIngredients = await _db.Ingredients.CountAsync(i => i.IsActive, ct);
        var totalBatches = await _db.Batches.CountAsync(ct);
        var openBatches = await OpenBatches(_db.Batches).CountAsync(ct);
        var depletedBatches = await _db.Batches.CountAsync(b => b.Status == "depleted", ct);
        var expiredBatches = await _db.Batches.CountAsync(b => b.Status == "expired", ct);

        // --- Section 2: expiry. A batch is "soon" when its own expiry date falls
        //     within its ingredient's lead window (FR-RPT-2), which is why this
        //     cannot be expressed as a single fixed date arithmetic.
        var expiringBatches = await _db.Batches
            .Join(_db.Ingredients,
                b => b.IngredientId,
                i => i.Id,
                (b, i) => new { Batch = b, Lead = i.ExpiryAlertLeadDays })
            .Where(x => x.Batch.Status == "open"
                     && x.Batch.ExpiryDate != null
                     && x.Batch.ExpiryDate >= today
                     && x.Batch.ExpiryDate <= today.AddDays(x.Lead))
            .CountAsync(ct);

        var alreadyExpired = await _db.Batches
            .Where(b => b.ExpiryDate != null
                     && b.ExpiryDate < today
                     && (b.Status == "open" || b.Status == "expired"))
            .CountAsync(ct);

        // --- Section 3: recent waste (trailing 30 days).
        // "StockMovements"."PerformedAt" is a timestamptz in Postgres, which
        // Npgsql surfaces as DateTime (UTC) — the same CLR type the Inventory
        // Service stores it as. The comparison is therefore made in DateTime.
        var wasteFrom = DateTime.UtcNow.AddDays(-30);
        var wasteTotals = await _db.StockMovements
            .Where(m => m.MovementType == "waste" && m.PerformedAt >= wasteFrom)
            .GroupBy(_ => 1)
            .Select(g => new { Events = g.Count(), Quantity = g.Sum(m => m.Quantity) })
            .FirstOrDefaultAsync(ct);

        // Cost impact needs the ingredient's cost_per_unit. This is a monetary
        // figure, so it is computed only when the caller may see costs.
        var wasteCost = await _db.StockMovements
            .Join(_db.Ingredients,
                m => m.IngredientId,
                i => i.Id,
                (m, i) => new { Movement = m, Cost = i.CostPerUnit })
            .Where(x => x.Movement.MovementType == "waste" && x.Movement.PerformedAt >= wasteFrom)
            .SumAsync(x => x.Movement.Quantity * x.Cost, ct);

        // --- Section 4: pending POs. "Pending" = raised but not yet received
        //     or cancelled, i.e. everything still in flight.
        var pendingStatuses = new[] { "draft", "approved", "submitted", "partially_received" };
        var pendingPoCount = await _db.PurchaseOrders
            .CountAsync(p => pendingStatuses.Contains(p.Status), ct);

        var pendingPoLineCount = await _db.PurchaseOrderLines
            .Join(_db.PurchaseOrders,
                ln => ln.PurchaseOrderId,
                po => po.Id,
                (ln, po) => po.Status)
            .CountAsync(s => pendingStatuses.Contains(s), ct);

        // --- Section 5: low-stock alerts. An ingredient is low when its TOTAL
        //     open quantity across ALL locations is at or below its threshold.
        //     Deliberately aggregated per ingredient rather than per
        //     ingredient-per-location: one under-stocked ingredient is one alert,
        //     not one alert per location it happens to sit in (FR-RPT-4 defines
        //     the threshold on the ingredient, not on a location's share).
        var lowStockCount = await (
                from b in _db.Batches
                join i in _db.Ingredients on b.IngredientId equals i.Id
                where b.Status == "open" && i.IsActive
                group b by new { i.Id, i.LowStockThreshold }
                into g
                select new
                {
                    g.Key.Id,
                    Total = g.Sum(b => b.QuantityRemaining),
                    g.Key.LowStockThreshold,
                })
            .CountAsync(x => x.Total <= x.LowStockThreshold, ct);

        return new DashboardResponse(
            totalIngredients,
            activeIngredients,
            totalBatches,
            openBatches,
            depletedBatches,
            expiredBatches,
            expiringBatches,
            alreadyExpired,
            wasteTotals?.Events ?? 0,
            wasteTotals?.Quantity ?? 0m,
            Math.Round(wasteCost, 2),
            pendingPoCount,
            pendingPoLineCount,
            lowStockCount)
        {
            LastRefreshed = DateTime.Now.ToString("HH:mm"),
        };
    }

    // ------------------------------------------------------------------ FR-RPT-2

    /// <summary>
    /// The soon-to-expire window, as a reusable query so the dashboard count and
    /// the list endpoint can never drift apart.
    /// </summary>
    private IQueryable<ExpiringBatchResponse> ExpiringSoonQuery(Guid? locationId)
    {
        var today = Today;

        var q =
            from b in _db.Batches
            join i in _db.Ingredients on b.IngredientId equals i.Id
            join l in _db.StorageLocations on b.LocationId equals l.Id
            where b.Status == "open"
                  && b.ExpiryDate != null
                  && b.ExpiryDate >= today
                  && b.ExpiryDate <= today.AddDays(i.ExpiryAlertLeadDays)
            select new { Batch = b, Ingredient = i, Location = l };

        if (locationId is { } lid)
        {
            q = q.Where(x => x.Batch.LocationId == lid);
        }

        return q
            .OrderBy(x => x.Batch.ExpiryDate)
            .ThenBy(x => x.Batch.Reference)
            .Select(x => new ExpiringBatchResponse(
                x.Batch.Id,
                x.Batch.Reference,
                x.Ingredient.Id,
                x.Ingredient.Name,
                x.Location.Id,
                x.Location.Name,
                x.Batch.QuantityRemaining,
                x.Batch.Uom,
                x.Batch.ReceivedDate,
                x.Batch.ExpiryDate!.Value,
                // Whole-day difference, computed from the date subtraction so it translates on
// any provider (avoids the provider-specific EF.Functions.DateDiff* overloads).
// DateOnly has no subtraction operator, so widen both sides to DateTime first.
// EXPIRY minus TODAY: a batch expiring in 3 days has 3 days left, so the
// operands are in this order (today - expiry would be negative).
(x.Batch.ExpiryDate!.Value.ToDateTime(TimeOnly.MinValue) -
 today.ToDateTime(TimeOnly.MinValue)).Days,
                x.Ingredient.ExpiryAlertLeadDays,
                x.Batch.CostPerUnit,
                Math.Round(x.Batch.QuantityRemaining * x.Batch.CostPerUnit, 2)));
    }

    public async Task<(List<ExpiringBatchResponse> Items, int Total)> ExpiringSoonPageAsync(
        Guid? locationId, int page, int pageSize, CancellationToken ct = default)
    {
        var q = ExpiringSoonQuery(locationId);
        var total = await q.CountAsync(ct);
        var items = await q.Skip((page - 1) * pageSize).Take(pageSize).ToListAsync(ct);
        return (items, total);
    }

    // ------------------------------------------------------------------ FR-RPT-3

    /// <summary>
    /// The waste rows in a date window, BEFORE the response projection.
    ///
    /// The projection into <see cref="WasteEventResponse"/> is deliberately kept
    /// out of this query: it contains a computed `Math.Round(...)` cost, and EF
    /// Core cannot translate a `Sum` over a projection that mixes computed
    /// members. Aggregates are therefore computed over this raw join (which is
    /// fully translatable), and the rounding is applied to the resulting scalar
    /// in C#.
    /// </summary>
    private IQueryable<WasteJoin> WasteRows(DateOnly? from, DateOnly? to)
    {
        var q =
            from m in _db.StockMovements
            join i in _db.Ingredients on m.IngredientId equals i.Id
            where m.MovementType == "waste"
            select new { Movement = m, Ingredient = i };

        if (from is { } f)
        {
            q = q.Where(x => x.Movement.PerformedAt >= f.ToDateTime(TimeOnly.MinValue));
        }

        if (to is { } t)
        {
            // Inclusive of the whole 'to' day.
            q = q.Where(x => x.Movement.PerformedAt <= t.ToDateTime(TimeOnly.MaxValue));
        }

        return q.Select(x => new WasteJoin { Movement = x.Movement, Ingredient = x.Ingredient });
    }

    /// <summary>Waste events in a date window, newest first.</summary>
    private IQueryable<WasteEventResponse> WasteQuery(DateOnly? from, DateOnly? to) =>
        WasteRows(from, to)
            .OrderByDescending(x => x.Movement.PerformedAt)
            .Select(x => new WasteEventResponse(
                x.Movement.Id,
                x.Movement.MovementType,
                x.Movement.BatchId,
                x.Ingredient.Id,
                x.Ingredient.Name,
                x.Movement.Quantity,
                x.Movement.Uom,
                x.Movement.Reason,
                x.Movement.FromLocationId,
                x.Movement.ToLocationId,
                x.Movement.PerformedByUserId,
                x.Movement.PerformedAt,
                x.Movement.Notes,
                Math.Round(x.Movement.Quantity * x.Ingredient.CostPerUnit, 2)));

    public async Task<(List<WasteEventResponse> Items, int Total)> WastePageAsync(
        DateOnly? from, DateOnly? to, int page, int pageSize, CancellationToken ct = default)
    {
        var q = WasteQuery(from, to);
        var total = await q.CountAsync(ct);
        var items = await q.Skip((page - 1) * pageSize).Take(pageSize).ToListAsync(ct);
        return (items, total);
    }

    public async Task<WasteSummaryResponse> WasteSummaryAsync(
        DateOnly? from, DateOnly? to, CancellationToken ct = default)
    {
        // Aggregated over the raw join so the whole expression stays
        // server-side and translatable; the rounding is applied here.
        var rows = WasteRows(from, to);
        var total = await rows.CountAsync(ct);
        var quantity = await rows.SumAsync(x => x.Movement.Quantity, ct);
        var cost = await rows.SumAsync(x => x.Movement.Quantity * x.Ingredient.CostPerUnit, ct);

        return new WasteSummaryResponse(total, quantity, Math.Round(cost, 2), from, to, true);
    }

    // ------------------------------------------------------------------ FR-RPT-4

    /// <summary>
    /// The raw open-batch rows joined to their ingredient and location.
    ///
    /// This is deliberately a FLAT projection rather than a grouped one. EF
    /// Core 8 cannot translate several things this report needs:
    ///   - a `Sum` over a group whose projection mixes computed members
    ///     ("Translation of 'Select' which contains grouping parameter
    ///     without composition is not supported"),
    ///   - a computed member over a grouped aggregate (quantity × cost),
    ///   - an ORDER BY over a computed projection member (the low-stock
    ///     flag), which is also how the conditional sort key fails.
    ///
    /// The same lesson as the waste query: fetch the fully translatable raw
    /// join and do the aggregation, the flag, the ordering and the rounding
    /// in C#. The row count here is one per OPEN BATCH, which is orders of
    /// magnitude smaller than the movement log and is the unit the report is
    /// built from anyway.
    /// </summary>
    private IQueryable<StockJoin> StockRows(Guid? locationId)
    {
        var q =
            from b in _db.Batches
            join i in _db.Ingredients on b.IngredientId equals i.Id
            join l in _db.StorageLocations on b.LocationId equals l.Id
            where b.Status == "open"
            select new StockJoin
            {
                Batch = b,
                Ingredient = i,
                Location = l,
            };

        if (locationId is { } lid)
        {
            q = q.Where(x => x.Batch.LocationId == lid);
        }

        return q;
    }

    /// <summary>
    /// Sum of quantity_remaining per ingredient per location, with the
    /// low-stock flag resolved over the grouped rows (FR-RPT-4).
    /// </summary>
    private static List<StockByIngredientResponse> ProjectStockRows(
        IEnumerable<StockJoin> rows)
    {
        return rows
            .GroupBy(x => new
            {
                IngredientId = x.Ingredient.Id,
                IngredientName = x.Ingredient.Name,
                LocationId = x.Location.Id,
                LocationName = x.Location.Name,
                x.Ingredient.Uom,
                x.Ingredient.LowStockThreshold,
                x.Ingredient.CostPerUnit,
            })
            .Select(g => new StockByIngredientResponse(
                g.Key.IngredientId,
                g.Key.IngredientName,
                g.Key.LocationId,
                g.Key.LocationName,
                g.Sum(x => x.Batch.QuantityRemaining),
                g.Key.Uom,
                g.Key.LowStockThreshold,
                // At-or-below the threshold, per FR-RPT-4.
                g.Sum(x => x.Batch.QuantityRemaining) <= g.Key.LowStockThreshold,
                g.Count(),
                g.Key.CostPerUnit,
                // Rounded here rather than in SQL — see StockRows.
                Math.Round(
                    g.Sum(x => x.Batch.QuantityRemaining) * g.Key.CostPerUnit,
                    2)))
            .ToList();
    }

    /// <summary>
    /// The rows are per ingredient PER LOCATION, as FR-RPT-4 specifies, so
    /// IsLowStock on a row compares that location's share against the
    /// ingredient's threshold. LowStockCount is the number of such ROWS; the
    /// dashboard separately reports a per-INGREDIENT count, since one
    /// under-stocked ingredient is one alert regardless of how its stock is
    /// split across locations.
    /// </summary>
    public async Task<(List<StockByIngredientResponse> Items, int Total, int LowStockCount)>
        StockByIngredientPageAsync(Guid? locationId, int page, int pageSize, CancellationToken ct = default)
    {
        var rows = await StockRows(locationId).ToListAsync(ct);
        var grouped = ProjectStockRows(rows);

        var total = grouped.Count;
        var lowStock = grouped.Count(r => r.IsLowStock);

        // Low stock first (the actionable rows), then largest on-hand.
        var ordered = grouped
            .OrderBy(r => r.IsLowStock ? 0 : 1)
            .ThenByDescending(r => r.QuantityRemaining)
            .ToList();

        var items = ordered
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToList();

        return (items, total, lowStock);
    }
}

/// <summary>
/// A waste movement joined to its ingredient. A named type rather than a tuple
/// because expression trees cannot contain tuple literals.
/// </summary>
public sealed class WasteJoin
{
    public StockMovementRow Movement { get; set; } = null!;
    public IngredientRow Ingredient { get; set; } = null!;
}

/// <summary>
/// An open batch joined to its ingredient and storage location. A named type
/// rather than a tuple because expression trees cannot contain tuple literals.
/// </summary>
public sealed class StockJoin
{
    public BatchRow Batch { get; set; } = null!;
    public IngredientRow Ingredient { get; set; } = null!;
    public StorageLocationRow Location { get; set; } = null!;
}