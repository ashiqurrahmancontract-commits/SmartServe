using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using InventoryService.Contracts;
using InventoryService.Data;
using InventoryService.Models;
using InventoryService.Services;

namespace InventoryService.Controllers;

/// <summary>
/// Batch reads (SRS §4.4, FR-BATCH-4 … FR-BATCH-6).
///
/// Batches are never created directly — a receipt creates them (FR-BATCH-1) —
/// so this controller is read-only. Status is recomputed on read rather than
/// trusted from the stored column (FR-BATCH-4).
/// </summary>
[Route("api/batches")]
public sealed class BatchesController : ApiControllerBase
{
    private readonly InventoryDbContext _db;
    private readonly TimeProvider _clock;

    public BatchesController(InventoryDbContext db, TimeProvider clock)
    {
        _db = db;
        _clock = clock;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.GetUtcNow().UtcDateTime);

    /// <summary>Single batch with its display joins.</summary>
    [HttpGet("{id:guid}")]
    public async Task<ActionResult<BatchViewResponse>> GetById(Guid id, CancellationToken ct = default)
    {
        var batch = await _db.Batches
            .AsNoTracking()
            .Include(b => b.Ingredient)
            .Include(b => b.Supplier)
            .Include(b => b.Location)
            .FirstOrDefaultAsync(b => b.Id == id, ct);

        if (batch is null)
        {
            return NotFound(new ProblemResponse("not_found", "Batch not found."));
        }

        // FR-BATCH-4: the stored status can lag the dates, so recompute per read.
        batch.Status = BatchStatusRules.Recompute(batch, Today);

        return Ok(BatchViewResponse.From(batch, CanViewCosts));
    }

    /// <summary>
    /// Batches for an ingredient in FEFO order: expiry_date ASC NULLS LAST,
    /// falling back to received_date ASC (FR-BATCH-6).
    /// </summary>
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<BatchViewResponse>>> ListForIngredient(
        [FromQuery] Guid ingredientId,
        [FromQuery] bool openOnly = true,
        CancellationToken ct = default)
    {
        var batches = await FefoOrder.Apply(
                _db.Batches
                    .AsNoTracking()
                    .Include(b => b.Ingredient)
                    .Include(b => b.Supplier)
                    .Include(b => b.Location)
                    .Where(b => b.IngredientId == ingredientId))
            .ToListAsync(ct);

        var views = batches
            .Select(b =>
            {
                // FR-BATCH-4: expiry is evaluated against today at read time.
                b.Status = BatchStatusRules.Recompute(b, Today);
                return BatchViewResponse.From(b, CanViewCosts);
            })
            .Where(v => !openOnly || v.Status == BatchStatuses.Open)
            .ToList();

        return Ok(views);
    }
}