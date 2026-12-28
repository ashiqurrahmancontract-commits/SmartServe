using Microsoft.AspNetCore.Mvc;
using InventoryService.Contracts;
using InventoryService.Models;
using InventoryService.Security;
using InventoryService.Services;

namespace InventoryService.Controllers;

/// <summary>
/// Stock movements (SRS §4.5, FR-MOV-1 … FR-MOV-9).
///
/// Every write carries the permission for its own movement type from the SRS
/// §4.1 matrix; reads need only a valid token. There is deliberately no PUT, PATCH
/// or DELETE here — the ledger is append-only (FR-MOV-8), and corrections are made
/// by posting a reversing <c>adjust</c>.
/// </summary>
[Route("api/movements")]
public sealed class StockMovementsController : ApiControllerBase
{
    private readonly MovementService _movements;

    public StockMovementsController(MovementService movements)
    {
        _movements = movements;
    }

    /// <summary>Filtered, paginated movement list (FR-MOV-9).</summary>
    [HttpGet]
    public async Task<ActionResult<PagedResult<MovementViewResponse>>> List(
        [FromQuery] Guid? ingredientId,
        [FromQuery] Guid? batchId,
        [FromQuery] string? movementType,
        [FromQuery] string? performedByUserId,
        [FromQuery] DateTime? from,
        [FromQuery] DateTime? to,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        CancellationToken ct = default)
    {
        var result = await _movements.ListAsync(
            new MovementQuery(ingredientId, batchId, movementType, performedByUserId, from, to, page, pageSize),
            CanViewCosts,
            ct);

        return Ok(result);
    }

    /// <summary>
    /// Receive stock. Auto-creates the batch (FR-BATCH-1) and, when a PO line is
    /// referenced, credits that line (FR-PO-6).
    /// </summary>
    [HttpPost("receive")]
    [RequirePermission(Permissions.ReceiveManual)]
    public async Task<ActionResult<MovementViewResponse>> Receive(
        [FromBody] ReceiveMovementRequest request,
        CancellationToken ct = default) =>
        FromResult(await _movements.ReceiveAsync(request, ActorUserId, CanViewCosts, ct));

    /// <summary>
    /// Receive stock against a purchase order. A distinct permission from manual
    /// receive (SRS §4.1 row 17).
    /// </summary>
    [HttpPost("receive-against-po")]
    [RequirePermission(Permissions.ReceiveAgainstPo)]
    public async Task<ActionResult<MovementViewResponse>> ReceiveAgainstPo(
        [FromBody] ReceiveMovementRequest request,
        CancellationToken ct = default)
    {
        // The caller must have named a PO line; otherwise the request belongs on
        // the manual endpoint and its permission is the wrong one.
        if (request.PurchaseOrderId is null && request.PurchaseOrderLineId is null)
        {
            return Problem(new ServiceError(
                400, "po_required",
                "receive-against-po requires purchaseOrderId or purchaseOrderLineId."));
        }

        return FromResult(await _movements.ReceiveAsync(request, ActorUserId, CanViewCosts, ct));
    }

    /// <summary>Consume from a specific batch (FR-MOV-2).</summary>
    [HttpPost("consume")]
    [RequirePermission(Permissions.RecordConsumption)]
    public async Task<ActionResult<MovementViewResponse>> Consume(
        [FromBody] ConsumeMovementRequest request,
        CancellationToken ct = default) =>
        FromResult(await _movements.ConsumeAsync(request, ActorUserId, CanViewCosts, ct));

    /// <summary>
    /// Record waste. Omitting the batch spreads the quantity across open batches
    /// in FEFO order, one movement per batch (FR-MOV-3a).
    /// </summary>
    [HttpPost("waste")]
    [RequirePermission(Permissions.RecordWaste)]
    public async Task<ActionResult<MovementResultResponse>> Waste(
        [FromBody] WasteMovementRequest request,
        CancellationToken ct = default) =>
        FromResult(await _movements.WasteAsync(request, ActorUserId, CanViewCosts, ct));

    /// <summary>
    /// Manual adjustment. A negative delta is allowed but requires a reason of at
    /// least five characters (FR-MOV-6).
    /// </summary>
    [HttpPost("adjust")]
    [RequirePermission(Permissions.ManualAdjustment)]
    public async Task<ActionResult<MovementViewResponse>> Adjust(
        [FromBody] AdjustMovementRequest request,
        CancellationToken ct = default) =>
        FromResult(await _movements.AdjustAsync(request, ActorUserId, CanViewCosts, ct));

    /// <summary>
    /// Transfer between locations. Writes two movements sharing a
    /// transfer_group_id (FR-MOV-5); from == to is rejected with 400.
    /// </summary>
    [HttpPost("transfer")]
    [RequirePermission(Permissions.TransferStock)]
    public async Task<ActionResult<MovementResultResponse>> Transfer(
        [FromBody] TransferMovementRequest request,
        CancellationToken ct = default) =>
        FromResult(await _movements.TransferAsync(request, ActorUserId, CanViewCosts, ct));
}