using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using ReportingService.Contracts;
using ReportingService.Data;
using ReportingService.Models;
using ReportingService.Security;

namespace ReportingService.Controllers;

/// <summary>
/// Reporting endpoints — FR-RPT-1..6.
///
/// Every endpoint requires a valid JWT. Dashboard and stock endpoints
/// additionally require Permissions.ViewDashboard (row 27); a valid token whose
/// role lacks it gets 403 from <see cref="RequirePermissionAttribute"/>.
///
/// Cost-bearing values are stripped for cost-blind roles by
/// <see cref="CostShaper"/> before serialisation.
/// </summary>
[ApiController]
[Route("api/reports")]
[Authorize]
public sealed class ReportsController : ControllerBase
{
    private const int DefaultPageSize = 50;
    private const int MaxPageSize = 200;

    private readonly ReportQueries _queries;

    public ReportsController(ReportQueries queries)
    {
        _queries = queries;
    }

    private static (int Page, int PageSize) Normalise(int? page, int? pageSize)
    {
        var p = page is null or < 1 ? 1 : page.Value;
        var s = pageSize switch
        {
            null or < 1 => DefaultPageSize,
            > MaxPageSize => MaxPageSize,
            _ => pageSize.Value,
        };
        return (p, s);
    }

    // ------------------------------------------------------------------ FR-RPT-1

    /// <summary>
    /// GET /api/reports/dashboard — the five PRD §1 sections plus the
    /// FR-RPT-6 "Last refreshed: HH:mm" stamp.
    /// </summary>
    [HttpGet("dashboard")]
    [RequirePermission(Permissions.ViewDashboard)]
    [ProducesResponseType(typeof(DashboardResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<DashboardResponse>> GetDashboard(CancellationToken ct)
    {
        var dashboard = await _queries.BuildDashboardAsync(ct);
        return Ok(CostShaper.Shape(dashboard, CostShaper.CanViewCosts(User)));
    }

    // ------------------------------------------------------------------ FR-RPT-2

    /// <summary>
    /// GET /api/reports/expiring-soon?locationId= — batches inside each
    /// ingredient's own expiry_alert_lead_days window (FR-RPT-2).
    /// </summary>
    [HttpGet("expiring-soon")]
    [RequirePermission(Permissions.ViewDashboard)]
    [ProducesResponseType(typeof(PagedResponse<ExpiringBatchResponse>), StatusCodes.Status200OK)]
    public async Task<ActionResult<PagedResponse<ExpiringBatchResponse>>> GetExpiringSoon(
        [FromQuery] Guid? locationId,
        [FromQuery] int? page,
        [FromQuery] int? pageSize,
        CancellationToken ct)
    {
        var (p, s) = Normalise(page, pageSize);
        var (items, total) = await _queries.ExpiringSoonPageAsync(locationId, p, s, ct);
        var canViewCosts = CostShaper.CanViewCosts(User);

        return Ok(new PagedResponse<ExpiringBatchResponse>(
            CostShaper.ShapeAll(items, d => CostShaper.Shape(d, canViewCosts)),
            p, s, total));
    }

    // ------------------------------------------------------------------ FR-RPT-3

    /// <summary>
    /// GET /api/reports/waste?from=&to= — waste events with computed cost impact
    /// (FR-RPT-3). Cost is omitted entirely for Kitchen Staff and Storekeeper.
    /// </summary>
    [HttpGet("waste")]
    [RequirePermission(Permissions.ViewDashboard)]
    [ProducesResponseType(typeof(WasteReportResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<WasteReportResponse>> GetWaste(
        [FromQuery] DateOnly? from,
        [FromQuery] DateOnly? to,
        [FromQuery] int? page,
        [FromQuery] int? pageSize,
        CancellationToken ct)
    {
        if (from is { } f && to is { } t && f > t)
        {
            ModelState.AddModelError("from", "'from' must not be later than 'to'.");
            return ValidationProblem(ModelState);
        }

        var (p, s) = Normalise(page, pageSize);
        var (items, total) = await _queries.WastePageAsync(from, to, p, s, ct);
        var summary = await _queries.WasteSummaryAsync(from, to, ct);
        var canViewCosts = CostShaper.CanViewCosts(User);

        return Ok(new WasteReportResponse(
            CostShaper.Shape(summary, canViewCosts),
            new PagedResponse<WasteEventResponse>(
                CostShaper.ShapeAll(items, d => CostShaper.Shape(d, canViewCosts)),
                p, s, total)));
    }

    // ------------------------------------------------------------------ FR-RPT-4

    /// <summary>
    /// GET /api/reports/stock-by-ingredient?locationId= — quantity_remaining
    /// summed per ingredient per location with the low-stock flag (FR-RPT-4).
    /// </summary>
    [HttpGet("stock-by-ingredient")]
    [RequirePermission(Permissions.ViewDashboard)]
    [ProducesResponseType(typeof(StockByIngredientReportResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<StockByIngredientReportResponse>> GetStockByIngredient(
        [FromQuery] Guid? locationId,
        [FromQuery] int? page,
        [FromQuery] int? pageSize,
        CancellationToken ct)
    {
        var (p, s) = Normalise(page, pageSize);
        var (items, total, lowStockCount) =
            await _queries.StockByIngredientPageAsync(locationId, p, s, ct);
        var canViewCosts = CostShaper.CanViewCosts(User);

        return Ok(new StockByIngredientReportResponse(
            new PagedResponse<StockByIngredientResponse>(
                CostShaper.ShapeAll(items, d => CostShaper.Shape(d, canViewCosts)),
                p, s, total),
            lowStockCount,
            canViewCosts));
    }
}