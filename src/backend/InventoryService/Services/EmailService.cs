using InventoryService.Data;
using InventoryService.Models;

namespace InventoryService.Services;

/// <summary>
/// Records outbound email intent and outcome (FR-ALERT-8).
///
/// The Inline SMTP transport (SRS §4.8, B4) is not implemented in this build,
/// so every send is recorded as <c>queued</c> and left for the transport to pick
/// up. The record is written and committed <em>before</em> any transport is
/// invoked, so a crash between the two still leaves an auditable trace and the
/// retry loop has something to work from.
/// </summary>
public class EmailService
{
    private readonly InventoryDbContext _db;
    private readonly TimeProvider _clock;

    public EmailService(InventoryDbContext db, TimeProvider clock)
    {
        _db = db;
        _clock = clock;
    }

    /// <summary>Maximum delivery attempts before a send is considered failed (FR-ALERT-8).</summary>
    public const int MaxAttempts = 3;

    /// <summary>
    /// Queues an email and returns its record. The caller is responsible for
    /// committing; this never throws on a delivery problem because it does not
    /// attempt delivery.
    /// </summary>
    public Task<EmailRecord> QueueAsync(
        string toAddress,
        string subject,
        string? body,
        Guid? alertId = null,
        CancellationToken ct = default)
    {
        var record = new EmailRecord
        {
            Status = EmailStatuses.Queued,
            ToAddress = toAddress,
            Subject = subject,
            Body = body,
            AlertId = alertId,
            AttemptCount = 0,
            CreatedAt = _clock.GetUtcNow().UtcDateTime,
        };

        _db.EmailRecords.Add(record);
        return Task.FromResult(record);
    }

    /// <summary>
    /// Records the outcome of an attempt. Exposed so the future SMTP transport
    /// has a single place to report through.
    /// </summary>
    public async Task RecordAttemptAsync(
        EmailRecord record,
        bool succeeded,
        string? providerResponse,
        CancellationToken ct = default)
    {
        record.AttemptCount++;
        record.ProviderResponse = providerResponse;

        if (succeeded)
        {
            record.Status = EmailStatuses.Sent;
            record.SentAt = _clock.GetUtcNow().UtcDateTime;
        }
        else
        {
            // Terminal once the retry budget is spent; the record stays for the
            // observability dashboard rather than being silently dropped.
            record.Status = record.AttemptCount >= MaxAttempts
                ? EmailStatuses.Failed
                : EmailStatuses.Queued;
        }

        await _db.SaveChangesAsync(ct);
    }

    /// <summary>
    /// FR-PO-5 email body: PO number, supplier, expected delivery date and a
    /// line-item table.
    /// </summary>
    public static string BuildPurchaseOrderBody(PurchaseOrder po) =>
        $"Purchase Order {po.PoNumber}{Environment.NewLine}{Environment.NewLine}" +
        $"Supplier: {po.Supplier?.Name ?? "(unknown)"}{Environment.NewLine}" +
        $"Expected delivery date: {po.ExpectedDeliveryDate:yyyy-MM-dd}{Environment.NewLine}{Environment.NewLine}" +
        string.Join(Environment.NewLine, po.Lines.Select(l =>
            $"- {l.Ingredient?.Name ?? l.IngredientId.ToString()} | {l.Quantity} {l.Uom} | " +
            $"{l.UnitPrice:F4} per {l.Uom} | {l.Quantity * l.UnitPrice:F2} total")) +
        Environment.NewLine;
}