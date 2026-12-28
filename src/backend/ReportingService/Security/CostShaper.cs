using ReportingService.Contracts;
using ReportingService.Models;

namespace ReportingService.Security;

/// <summary>
/// Server-side cost suppression (FR-RPT-3, FE-6, SRS §4.1 rows 27–28).
///
/// SRS row 27 marks Kitchen Staff "no cost figures" and row 28 marks
/// Storekeeper "no cost figures". FE-6 additionally requires the frontend to
/// filter the field even if the API includes it — but a frontend filter is only
/// cosmetic, so this service enforces the rule where it actually matters: the
/// numbers are dropped before serialisation and never reach the client at all.
///
/// Note this is deliberately NOT a 403. A cost-blind caller is authorised to
/// see the waste and stock data, just not the money, so the response is 200
/// with the cost properties omitted. Denying the whole request would be a
/// different (and wrong) reading of the requirement.
///
/// Combined with <c>DefaultIgnoreCondition = WhenWritingNull</c> in Program.cs,
/// nulling a cost field removes the property from the JSON entirely — so the
/// field is absent, not present-and-null.
/// </summary>
public static class CostShaper
{
    /// <summary>True when the caller's role is entitled to monetary values.</summary>
    public static bool CanViewCosts(System.Security.Claims.ClaimsPrincipal user) =>
        Permissions.CanViewCosts(user.Role());

    public static DashboardResponse Shape(DashboardResponse dto, bool canViewCosts) =>
        canViewCosts
            ? dto with { CanViewCosts = true }
            : dto with
            {
                RecentWasteTotalCostImpact = null,
                CanViewCosts = false,
            };

    public static ExpiringBatchResponse Shape(ExpiringBatchResponse dto, bool canViewCosts) =>
        canViewCosts ? dto : dto with { CostPerUnit = null, TotalCostImpact = null };

    public static WasteEventResponse Shape(WasteEventResponse dto, bool canViewCosts) =>
        canViewCosts ? dto : dto with { CostImpact = null };

    public static WasteSummaryResponse Shape(WasteSummaryResponse dto, bool canViewCosts) =>
        canViewCosts ? dto with { CanViewCosts = true } : dto with { TotalCostImpact = null, CanViewCosts = false };

    public static StockByIngredientResponse Shape(StockByIngredientResponse dto, bool canViewCosts) =>
        canViewCosts ? dto : dto with { CostPerUnit = null, TotalValue = null };

    public static List<T> ShapeAll<T>(List<T> items, Func<T, T> shape) =>
        items.Select(shape).ToList();
}