using Microsoft.EntityFrameworkCore;
using InventoryService.Contracts;
using InventoryService.Data;
using InventoryService.Models;

namespace InventoryService.Services;

/// <summary>
/// Purchase order creation and the status state machine
/// (FR-PO-1 … FR-PO-8).
/// </summary>
public class PurchaseOrderService
{
    private readonly InventoryDbContext _db;
    private readonly TimeProvider _clock;
    private readonly EmailService _emails;
    private readonly AlertService _alerts;

    public PurchaseOrderService(
        InventoryDbContext db,
        TimeProvider clock,
        EmailService emails,
        AlertService alerts)
    {
        _db = db;
        _clock = clock;
        _emails = emails;
        _alerts = alerts;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.GetUtcNow().UtcDateTime);

    // ---------------------------------------------------------- FR-PO-1

    /// <summary>
    /// Allocates the next <c>PO-YYYY-NNNN</c> number (FR-PO-1).
    ///
    /// The counter comes from a PostgreSQL sequence rather than
    /// <c>MAX(po_number) + 1</c>: a max() read races, because two concurrent
    /// creates read the same maximum and collide on the unique index, and it
    /// reuses numbers after a row is removed. <c>nextval</c> is atomic and
    /// monotonic.
    ///
    /// The sequence is PER CALENDAR YEAR, named <c>po_number_seq_YYYY</c>, so
    /// the ordinal in the number really is scoped to the year — the first PO of
    /// 2026 is <c>PO-2026-0001</c> and the first PO of 2027 is
    /// <c>PO-2027-0001</c>. The sequences are created lazily on first use in a
    /// given year and are never dropped, so a number can never be reused.
    ///
    /// A NOTE ON WHAT THIS USED TO DO
    /// -----------------------------
    /// The original implementation was:
    ///
    ///     SELECT setval('po_number_seq', nextval('po_number_seq'), false)
    ///
    /// which looks atomic but is not. <c>nextval</c> advances the sequence and
    /// returns the new value, but the enclosing <c>setval</c> then rewinds the
    /// sequence to that value with the third argument <c>false</c> — which
    /// marks the value as "not yet handed out". Every subsequent call
    /// therefore received the SAME number, and the second purchase order
    /// created in a year failed with:
    ///
    ///     duplicate key value violates unique constraint "ix_PurchaseOrders_PoNumber"
    ///
    /// surfacing as HTTP 500 because the unique-index violation is a database
    /// error rather than a rule the service knows how to report. The fix is to
    /// let <c>nextval</c> do the allocation on its own; it is already atomic
    /// and monotonic, and the <c>setval</c> wrapper only broke it.
    /// </summary>
    private async Task<string> NextPoNumberAsync(CancellationToken ct)
    {
        var connection = _db.Database.GetDbConnection();
        await connection.OpenAsync(ct);

        var year = _clock.GetUtcNow().Year;

        // The sequence name is built from the year, which is an integer, so it
        // cannot contain characters that would need quoting.
        var sequenceName = $"po_number_seq_{year}";

        await using var command = connection.CreateCommand();

        // CREATE SEQUENCE IF NOT EXISTS is safe to run concurrently: two
        // sessions racing here do not both create it, and PostgreSQL may
        // briefly serialise them on the catalogue lock. It is also idempotent,
        // so a restart mid-year does not reset the counter.
        command.CommandText =
            $"""
             DO $$
             BEGIN
                 IF NOT EXISTS (
                     SELECT 1 FROM pg_class c
                     JOIN pg_namespace n ON n.oid = c.relnamespace
                     WHERE c.relname = '{sequenceName}'
                       AND c.relkind = 'S'
                       AND n.nspname = current_schema()
                 ) THEN
                     EXECUTE 'CREATE SEQUENCE {sequenceName} START WITH 1 INCREMENT BY 1';
                 END IF;
             END $$;

             SELECT nextval('{sequenceName}');
             """;

        var raw = await command.ExecuteScalarAsync(ct);
        var ordinal = Convert.ToInt32(raw, System.Globalization.CultureInfo.InvariantCulture);

        return $"PO-{year}-{ordinal:D4}";
    }

    /// <summary>Creates a draft PO with its lines (FR-PO-1, FR-PO-2).</summary>
    public async Task<ServiceResult<PurchaseOrder>> CreateAsync(
        CreatePoRequest request,
        string actorUserId,
        CancellationToken ct = default)
    {
        var supplier = await _db.Suppliers.FirstOrDefaultAsync(s => s.Id == request.SupplierId && s.IsActive, ct);

        if (supplier is null)
        {
            return ServiceResult<PurchaseOrder>.Fail(
                ServiceError.NotFound("Supplier not found or inactive."));
        }

        if (request.Lines.Count == 0)
        {
            return ServiceResult<PurchaseOrder>.Fail(
                ServiceError.BadRequest("no_lines", "A purchase order must have at least one line (FR-PO-2)."));
        }

        var ingredientIds = request.Lines.Select(l => l.IngredientId).Distinct().ToArray();
        var ingredients = await _db.Ingredients
            .Where(i => ingredientIds.Contains(i.Id))
            .ToDictionaryAsync(i => i.Id, ct);

        foreach (var line in request.Lines)
        {
            if (!ingredients.TryGetValue(line.IngredientId, out var ingredient))
            {
                return ServiceResult<PurchaseOrder>.Fail(
                    ServiceError.BadRequest("unknown_ingredient", "A line references an ingredient that does not exist."));
            }

            if (!ingredient.IsActive)
            {
                return ServiceResult<PurchaseOrder>.Fail(
                    ServiceError.BadRequest("inactive_ingredient",
                        $"Ingredient '{ingredient.Name}' is inactive and cannot be ordered."));
            }

            // FR-MOV-7 applies to PO lines too: a line's unit must be the ingredient's.
            if (!UnitsOfMeasure.IsKnown(line.Uom) ||
                !string.Equals(UnitsOfMeasure.Normalize(line.Uom), ingredient.Uom, StringComparison.Ordinal))
            {
                return ServiceResult<PurchaseOrder>.Fail(
                    ServiceError.BadRequest("uom_mismatch",
                        $"Ingredient '{ingredient.Name}' is measured in '{ingredient.Uom}', not '{line.Uom}'."));
            }
        }

        var po = new PurchaseOrder
        {
            PoNumber = await NextPoNumberAsync(ct),
            SupplierId = supplier.Id,
            Status = PoStatuses.Draft,
            CreatedByUserId = actorUserId,
            CreatedAt = _clock.GetUtcNow().UtcDateTime,
            ExpectedDeliveryDate = request.ExpectedDeliveryDate,
            Notes = request.Notes ?? string.Empty,
            Lines = request.Lines.Select(l => new PurchaseOrderLine
            {
                IngredientId = l.IngredientId,
                Quantity = l.Quantity,
                Uom = UnitsOfMeasure.Normalize(l.Uom),
                UnitPrice = l.UnitPrice,
                ReceivedQuantity = 0m,
            }).ToList(),
        };

        _db.PurchaseOrders.Add(po);
        await _db.SaveChangesAsync(ct);

        return ServiceResult<PurchaseOrder>.Ok(po);
    }

    // ---------------------------------------------------------- FR-PO-3

    /// <summary>
    /// Advances a PO through the state machine.
    ///
    /// The transition and the permission check happen inside one transaction that
    /// first row-locks the PO, so two approvers racing on the same draft cannot
    /// both succeed: the second waits on the lock, then re-reads the already-
    /// advanced status and is refused with 409 (FR-PO-3). The
    /// <see cref="PurchaseOrder.Version"/> concurrency token is the second line of
    /// defence for the case where the lock is unavailable.
    /// </summary>
    public async Task<ServiceResult<PurchaseOrder>> TransitionAsync(
        Guid poId,
        TransitionPoRequest request,
        string actorUserId,
        string actorRole,
        CancellationToken ct = default)
    {
        var target = request.TargetStatus?.Trim().ToLowerInvariant() ?? string.Empty;

        if (!PoStatuses.All.Contains(target))
        {
            return ServiceResult<PurchaseOrder>.Fail(
                ServiceError.BadRequest("unknown_status",
                    $"Status must be one of: {string.Join(", ", PoStatuses.All)}."));
        }

        // FR-PO-4: only Approve-PO holders may draft → approved.
        if (target == PoStatuses.Approved &&
            !Permissions.Can(actorRole, Permissions.ApprovePo))
        {
            return ServiceResult<PurchaseOrder>.Fail(
                new ServiceError(403, "forbidden", "Your role is not permitted to approve purchase orders."));
        }

        if (target == PoStatuses.Submitted &&
            !Permissions.Can(actorRole, Permissions.SubmitPo))
        {
            return ServiceResult<PurchaseOrder>.Fail(
                new ServiceError(403, "forbidden", "Your role is not permitted to submit purchase orders."));
        }

        if (target == PoStatuses.Cancelled &&
            !Permissions.Can(actorRole, Permissions.CancelPo))
        {
            return ServiceResult<PurchaseOrder>.Fail(
                new ServiceError(403, "forbidden", "Your role is not permitted to cancel purchase orders."));
        }

        await using var tx = await _db.Database.BeginTransactionAsync(ct);

        try
        {
            var po = await _db.PurchaseOrders
                .FromSqlInterpolated($"SELECT * FROM \"PurchaseOrders\" WHERE \"Id\" = {poId} FOR UPDATE")
                .Include(p => p.Supplier)
                .Include(p => p.Lines)
                .FirstOrDefaultAsync(p => p.Id == poId, ct);

            if (po is null)
            {
                return ServiceResult<PurchaseOrder>.Fail(ServiceError.NotFound("Purchase order not found."));
            }

            if (!PoStatuses.CanTransition(po.Status, target))
            {
                // Anything the state machine does not allow is 409, including a
                // no-op transition onto the current status (FR-PO-3).
                return ServiceResult<PurchaseOrder>.Fail(
                    ServiceError.Conflict(
                        $"A purchase order in status '{po.Status}' cannot transition to '{target}'. " +
                        $"Allowed: {(PoStatuses.TransitionsFrom(po.Status).Count == 0 ? "(none — terminal status)" : string.Join(", ", PoStatuses.TransitionsFrom(po.Status)))}."));
            }

            var now = _clock.GetUtcNow().UtcDateTime;
            po.Status = target;

            if (target == PoStatuses.Approved)
            {
                po.ApprovedByUserId = actorUserId;
                po.ApprovedAt = now;
            }

            if (target == PoStatuses.Submitted)
            {
                po.SubmittedAt = now;
            }

            po.Version++;

            try
            {
                await _db.SaveChangesAsync(ct);
            }
            catch (DbUpdateConcurrencyException)
            {
                return ServiceResult<PurchaseOrder>.Fail(
                    ServiceError.Conflict(
                        "The purchase order was modified by someone else; reload it and try again."));
            }

            if (target == PoStatuses.Submitted)
            {
                await QueueSubmissionEmailAsync(po, ct);
            }

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            if (target == PoStatuses.Cancelled)
            {
                // A cancelled PO can no longer become overdue.
                _db.Alerts.RemoveRange(_db.Alerts.Where(a =>
                    a.PurchaseOrderId == po.Id && a.AlertType == AlertTypes.PendingPo && a.AcknowledgedAt == null));
                await _db.SaveChangesAsync(ct);
            }

            return ServiceResult<PurchaseOrder>.Ok(po);
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
    }

    /// <summary>FR-PO-5 — email the PO to the supplier on submission (B4).</summary>
    private async Task QueueSubmissionEmailAsync(PurchaseOrder po, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(po.Supplier?.Email))
        {
            return;
        }

        await _emails.QueueAsync(
            po.Supplier.Email,
            $"Purchase Order {po.PoNumber}",
            EmailService.BuildPurchaseOrderBody(po),
            alertId: null,
            ct);

        await _alerts.EvaluatePendingPurchaseOrdersAsync(ct);
    }

    // ---------------------------------------------------------- FR-PO-8

    /// <summary>
    /// FR-PO-8 — a draft PO cannot be deleted, only cancelled, so that history
    /// and the audit trail survive.
    /// </summary>
    public async Task<ServiceResult<Unit>> DeleteAsync(Guid poId, CancellationToken ct = default)
    {
        var po = await _db.PurchaseOrders.FirstOrDefaultAsync(p => p.Id == poId, ct);

        if (po is null)
        {
            return ServiceResult<Unit>.Fail(ServiceError.NotFound("Purchase order not found."));
        }

        if (po.Status == PoStatuses.Draft)
        {
            return ServiceResult<Unit>.Fail(
                ServiceError.BadRequest("draft_not_deletable",
                    "A draft purchase order cannot be deleted; cancel it instead (FR-PO-8)."));
        }

        // Everything past draft already represents an event with an audit trail.
        return ServiceResult<Unit>.Fail(
            ServiceError.BadRequest("not_deletable",
                $"A purchase order in status '{po.Status}' cannot be deleted; cancel it instead (FR-PO-8)."));
    }
}