using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using InventoryService.Contracts;
using InventoryService.Data;
using InventoryService.Models;
using InventoryService.Security;
using InventoryService.Services;

namespace InventoryService.Controllers;

/// <summary>Purchase orders (SRS §4.6, FR-PO-1 … FR-PO-8).</summary>
[Route("api/purchase-orders")]
public sealed class PurchaseOrdersController : ApiControllerBase
{
    private readonly PurchaseOrderService _purchaseOrders;
    private readonly InventoryDbContext _db;

    public PurchaseOrdersController(PurchaseOrderService purchaseOrders, InventoryDbContext db)
    {
        _purchaseOrders = purchaseOrders;
        _db = db;
    }

    private static IQueryable<PurchaseOrder> WithJoins(IQueryable<PurchaseOrder> query) =>
        query.Include(p => p.Supplier).Include(p => p.Lines).ThenInclude(l => l.Ingredient);

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<PoResponse>>> List(
        [FromQuery] string? status,
        [FromQuery] Guid? supplierId,
        CancellationToken ct = default)
    {
        var query = WithJoins(_db.PurchaseOrders.AsNoTracking());

        if (!string.IsNullOrWhiteSpace(status))
        {
            var normalized = status.Trim().ToLowerInvariant();
            query = query.Where(p => p.Status == normalized);
        }

        if (supplierId is { } supplier)
        {
            query = query.Where(p => p.SupplierId == supplier);
        }

        var orders = await query
            .OrderByDescending(p => p.CreatedAt)
            .ToListAsync(ct);

        // Line totals are shaped per role, so the projection happens here rather
        // than being left to the client (FE-6).
        return Ok(orders.Select(p => PoResponse.From(p, CanViewCosts)).ToList());
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<PoResponse>> GetById(Guid id, CancellationToken ct = default)
    {
        var po = await WithJoins(_db.PurchaseOrders.AsNoTracking())
            .FirstOrDefaultAsync(p => p.Id == id, ct);

        return po is null
            ? NotFound(new ProblemResponse("not_found", "Purchase order not found."))
            : Ok(PoResponse.From(po, CanViewCosts));
    }

    /// <summary>Creates a draft PO; the number is allocated server-side (FR-PO-1).</summary>
    [HttpPost]
    [RequirePermission(Permissions.CreatePo)]
    public async Task<ActionResult<PoResponse>> Create(
        [FromBody] CreatePoRequest request,
        CancellationToken ct = default)
    {
        var result = await _purchaseOrders.CreateAsync(request, ActorUserId, ct);

        if (!result.IsSuccess)
        {
            return Problem(result.Error!);
        }

        var created = await WithJoins(_db.PurchaseOrders.AsNoTracking())
            .FirstAsync(p => p.Id == result.Value!.Id, ct);

        return CreatedAtAction(nameof(GetById), new { id = created.Id }, PoResponse.From(created, CanViewCosts));
    }

    /// <summary>
    /// Advances the status machine (FR-PO-3). An invalid transition is 409.
    /// </summary>
    [HttpPost("{id:guid}/transition")]
    public async Task<ActionResult<PoResponse>> Transition(
        Guid id,
        [FromBody] TransitionPoRequest request,
        CancellationToken ct = default)
    {
        var result = await _purchaseOrders.TransitionAsync(id, request, ActorUserId, ActorRole, ct);

        if (!result.IsSuccess)
        {
            return Problem(result.Error!);
        }

        var updated = await WithJoins(_db.PurchaseOrders.AsNoTracking())
            .FirstAsync(p => p.Id == id, ct);

        return Ok(PoResponse.From(updated, CanViewCosts));
    }

    /// <summary>
    /// FR-PO-8 — drafts cannot be deleted, only cancelled. This endpoint therefore
    /// refuses every status; the 409-shaped error tells the caller what to do.
    /// </summary>
    [HttpDelete("{id:guid}")]
    public async Task<ActionResult> Delete(Guid id, CancellationToken ct = default)
    {
        var result = await _purchaseOrders.DeleteAsync(id, ct);
        return FromVoid(result);
    }
}