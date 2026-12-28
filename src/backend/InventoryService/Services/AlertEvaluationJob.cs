using Microsoft.EntityFrameworkCore;
using InventoryService.Data;
using InventoryService.Models;

namespace InventoryService.Services;

/// <summary>
/// Periodic alert and batch-expiry evaluation.
///
/// SRS schedules two cadences: alerts every 15 minutes (FR-ALERT-1) and batch
/// expiry once a day (FR-BATCH-4). A single loop ticks every minute and fires
/// whichever job is due, so one timer covers both and the schedule is data
/// rather than a second hosted service.
///
/// Failures are logged and swallowed: an exception that escapes a BackgroundService
/// stops the host and takes the API down with it.
/// </summary>
public class AlertEvaluationJob : BackgroundService
{
    private static readonly TimeSpan Tick = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan AlertInterval = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan ExpiryInterval = TimeSpan.FromDays(1);

    private readonly IServiceProvider _services;
    private readonly ILogger<AlertEvaluationJob> _logger;
    private readonly TimeProvider _clock;

    private DateTimeOffset _lastAlertRun = DateTimeOffset.MinValue;
    private DateTimeOffset _lastExpiryRun = DateTimeOffset.MinValue;

    public AlertEvaluationJob(
        IServiceProvider services,
        ILogger<AlertEvaluationJob> logger,
        TimeProvider clock)
    {
        _services = services;
        _logger = logger;
        _clock = clock;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Start clean rather than firing immediately on boot; a restart should not
        // double-raise alerts that were just evaluated.
        _lastAlertRun = _clock.GetUtcNow();
        _lastExpiryRun = _clock.GetUtcNow();

        using var timer = new PeriodicTimer(Tick, _clock);

        while (await SafeWaitAsync(timer, stoppingToken))
        {
            var now = _clock.GetUtcNow();

            if (now - _lastAlertRun >= AlertInterval)
            {
                _lastAlertRun = now;
                await RunAlertEvaluationAsync(stoppingToken);
            }

            if (now - _lastExpiryRun >= ExpiryInterval)
            {
                _lastExpiryRun = now;
                await RunExpirySweepAsync(stoppingToken);
            }
        }
    }

    /// <summary>Waits for the next tick, treating cancellation as a normal exit.</summary>
    private static async Task<bool> SafeWaitAsync(PeriodicTimer timer, CancellationToken ct)
    {
        try
        {
            return await timer.WaitForNextTickAsync(ct);
        }
        catch (OperationCanceledException)
        {
            return false;
        }
    }

    private async Task RunAlertEvaluationAsync(CancellationToken ct)
    {
        try
        {
            using var scope = _services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();
            var alerts = scope.ServiceProvider.GetRequiredService<AlertService>();

            var raised = 0;
            raised += await alerts.EvaluateAllLowStockAsync(ct);
            raised += await alerts.EvaluateBatchExpiryAsync(ct);
            raised += await alerts.EvaluatePendingPurchaseOrdersAsync(ct);
            await alerts.EvaluateWasteTrendAsync(100m, ct);

            await db.SaveChangesAsync(ct);

            _logger.LogInformation("Alert evaluation complete; {Raised} new alerts.", raised);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Alert evaluation failed; will retry on the next tick.");
        }
    }

    /// <summary>
    /// FR-BATCH-4 — persist the recomputed status for every batch so the stored
    /// column agrees with the read-time calculation.
    /// </summary>
    private async Task RunExpirySweepAsync(CancellationToken ct)
    {
        try
        {
            using var scope = _services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();

            var today = DateOnly.FromDateTime(_clock.GetUtcNow().UtcDateTime);
            var batches = await db.Batches.ToListAsync(ct);

            var changed = 0;

            foreach (var batch in batches)
            {
                var status = BatchStatusRules.Recompute(batch, today);

                if (batch.Status != status)
                {
                    batch.Status = status;
                    changed++;
                }
            }

            if (changed > 0)
            {
                await db.SaveChangesAsync(ct);
            }

            _logger.LogInformation("Expiry sweep updated {Changed} batch statuses.", changed);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Expiry sweep failed; will retry on the next tick.");
        }
    }
}