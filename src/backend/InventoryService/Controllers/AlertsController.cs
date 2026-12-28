using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using InventoryService.Contracts;
using InventoryService.Data;
using InventoryService.Models;
using InventoryService.Security;
using InventoryService.Services;

namespace InventoryService.Controllers;

/// <summary>In-app alerts and the email record (SRS §4.7, FR-ALERT-1 … FR-ALERT-8).</summary>
[Route("api/alerts")]
public sealed class AlertsController : ApiControllerBase
{
    private readonly InventoryDbContext _db;
    private readonly AlertService _alerts;

    public AlertsController(InventoryDbContext db, AlertService alerts)
    {
        _db = db;
        _alerts = alerts;
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<AlertResponse>>> List(
        [FromQuery] string? alertType,
        [FromQuery] bool activeOnly = false,
        CancellationToken ct = default)
    {
        var query = _db.Alerts.AsNoTracking();

        if (!string.IsNullOrWhiteSpace(alertType))
        {
            var normalized = alertType.Trim().ToLowerInvariant();
            query = query.Where(a => a.AlertType == normalized);
        }

        if (activeOnly)
        {
            query = query.Where(a => a.AcknowledgedAt == null);
        }

        var alerts = await query
            .OrderByDescending(a => a.CreatedAt)
            .Take(200)
            .ToListAsync(ct);

        return Ok(alerts.Select(AlertResponse.From).ToList());
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<AlertResponse>> GetById(Guid id, CancellationToken ct = default)
    {
        var alert = await _db.Alerts.AsNoTracking().FirstOrDefaultAsync(a => a.Id == id, ct);

        return alert is null
            ? NotFound(new ProblemResponse("not_found", "Alert not found."))
            : Ok(AlertResponse.From(alert));
    }

    /// <summary>
    /// Acknowledges an alert (FR-ALERT-7). Acknowledging clears it from the dedup
    /// set, so the condition may raise a fresh alert when it recurs (FR-ALERT-6).
    /// </summary>
    [HttpPost("{id:guid}/acknowledge")]
    [RequirePermission(Permissions.AcknowledgeAlert)]
    public async Task<ActionResult<AlertResponse>> Acknowledge(Guid id, CancellationToken ct = default)
    {
        var alert = await _db.Alerts.FirstOrDefaultAsync(a => a.Id == id, ct);

        if (alert is null)
        {
            return NotFound(new ProblemResponse("not_found", "Alert not found."));
        }

        if (alert.AcknowledgedAt is not null)
        {
            // Idempotent: acknowledging twice is not an error, it just has
            // nothing left to do.
            return Ok(AlertResponse.From(alert));
        }

        alert.AcknowledgedAt = DateTime.UtcNow;
        alert.AcknowledgedByUserId = ActorUserId;

        await _db.SaveChangesAsync(ct);

        return Ok(AlertResponse.From(alert));
    }

    /// <summary>
    /// Runs the alert evaluations on demand — the same checks the 15-minute job
    /// performs (FR-ALERT-1). Requires the Owner-only waste-cost permission for
    /// the threshold-sensitive waste-trend evaluation.
    /// </summary>
    [HttpPost("evaluate")]
    [RequirePermission(Permissions.ViewWasteCosts)]
    public async Task<IActionResult> Evaluate(
        [FromQuery] decimal wasteTrendThresholdEur = 100m,
        CancellationToken ct = default)
    {
        var lowStock = await _alerts.EvaluateAllLowStockAsync(ct);
        var expiry = await _alerts.EvaluateBatchExpiryAsync(ct);
        var pendingPos = await _alerts.EvaluatePendingPurchaseOrdersAsync(ct);
        var waste = await _alerts.EvaluateWasteTrendAsync(wasteTrendThresholdEur, ct);

        await _db.SaveChangesAsync(ct);

        return Ok(new
        {
            lowStockRaised = lowStock,
            expiryRaised = expiry,
            pendingPoRaised = pendingPos,
            wasteTrendRaised = waste is not null ? 1 : 0,
        });
    }
}

/// <summary>
/// Outbound email records (FR-ALERT-8). Read-only: records are written by the
/// queueing paths, never edited by hand.
/// </summary>
[Route("api/email-records")]
public sealed class EmailRecordsController : ApiControllerBase
{
    private readonly InventoryDbContext _db;

    public EmailRecordsController(InventoryDbContext db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<EmailRecordResponse>>> List(
        [FromQuery] string? status,
        CancellationToken ct = default)
    {
        var query = _db.EmailRecords.AsNoTracking();

        if (!string.IsNullOrWhiteSpace(status))
        {
            var normalized = status.Trim().ToLowerInvariant();
            query = query.Where(e => e.Status == normalized);
        }

        var records = await query
            .OrderByDescending(e => e.CreatedAt)
            .Take(200)
            .ToListAsync(ct);

        return Ok(records.Select(EmailRecordResponse.From).ToList());
    }
}