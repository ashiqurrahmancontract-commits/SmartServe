using System.Security.Claims;
using Microsoft.Extensions.Options;
using ReportingService.Contracts;

namespace SmartServe.UnitTests;

/// <summary>
/// Cost privacy (FE-6, FR-RPT-3, SRS §4.1 rows 27–28).
///
/// The rule is that Kitchen Staff and Storekeeper never receive monetary
/// values. Two independent layers enforce it and both are pinned here:
///   - the entitlement decision (<c>Permissions.CanViewCosts</c>), and
///   - the response shaping (<c>CostShaper</c>) that removes the numbers.
///
/// A leak is only possible if BOTH fail, so the tests cover each separately.
/// </summary>
public class CostPrivacyTests
{
    private static ClaimsPrincipal UserWithRole(string? role)
    {
        var claims = new List<Claim>();
        if (role is not null)
        {
            claims.Add(new Claim(ClaimTypes.Role, role));
        }

        return new ClaimsPrincipal(new ClaimsIdentity(claims, "test"));
    }

    // ------------------------------------------------------------------
    // Entitlement
    // ------------------------------------------------------------------

    [Theory]
    [InlineData("owner", true)]
    [InlineData("manager", true)]
    [InlineData("kitchen_staff", false)]
    [InlineData("storekeeper", false)]
    public void The_entitlement_follows_the_role(string role, bool expected) =>
        Assert.Equal(expected, AuthService.Models.Permissions.CanViewCosts(role));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("nobody")]
    [InlineData("Owner")]
    [InlineData("KITCHEN_STAFF")]
    [InlineData("admin")]
    public void An_unrecognised_role_never_gets_cost_access(string? role) =>
        Assert.False(AuthService.Models.Permissions.CanViewCosts(role));

    [Fact]
    public void All_three_service_copies_agree_on_cost_entitlement()
    {
        string?[] roles = { "owner", "manager", "kitchen_staff", "storekeeper", "nobody", "", "Owner" };

        foreach (var role in roles)
        {
            var auth = AuthService.Models.Permissions.CanViewCosts(role);
            var inv = InventoryService.Models.Permissions.CanViewCosts(role);
            var rpt = ReportingService.Models.Permissions.CanViewCosts(role);

            Assert.Equal(auth, inv);
            Assert.Equal(auth, rpt);
        }
    }

    // ------------------------------------------------------------------
    // Claim-based entitlement (the path the controllers actually use)
    // ------------------------------------------------------------------

    [Theory]
    [InlineData("owner", true)]
    [InlineData("manager", true)]
    [InlineData("kitchen_staff", false)]
    [InlineData("storekeeper", false)]
    public void The_claim_based_helper_matches_the_string_helper(string role, bool expected)
    {
        var fromClaim = ReportingService.Security.CostShaper.CanViewCosts(UserWithRole(role));

        Assert.Equal(expected, fromClaim);
        Assert.Equal(expected, ReportingService.Models.Permissions.CanViewCosts(role));
    }

    [Fact]
    public void A_principal_with_no_role_claim_gets_no_cost_access()
    {
        var user = UserWithRole(null);

        Assert.False(ReportingService.Security.CostShaper.CanViewCosts(user));
    }

    [Fact]
    public void A_principal_with_an_unknown_role_claim_gets_no_cost_access()
    {
        var user = UserWithRole("superuser");

        Assert.False(ReportingService.Security.CostShaper.CanViewCosts(user));
    }

    // ------------------------------------------------------------------
    // Response shaping — the numbers must be gone, not merely null
    // ------------------------------------------------------------------

    private static DashboardResponse SampleDashboard() => new(
        TotalIngredients: 12,
        ActiveIngredientCount: 10,
        TotalBatches: 40,
        OpenBatchCount: 30,
        DepletedBatchCount: 5,
        ExpiredBatchCount: 5,
        ExpiringSoonBatchCount: 2,
        AlreadyExpiredBatchCount: 1,
        RecentWasteEventCount: 4,
        RecentWasteQuantity: 8m,
        RecentWasteTotalCostImpact: 123.456m,
        PendingPoCount: 1,
        PendingPoLineCount: 3,
        LowStockAlertCount: 3)
    {
        LastRefreshed = "12:34",
        CanViewCosts = true,
    };

    [Fact]
    public void A_cost_blind_dashboard_has_no_cost_impact()
    {
        var shaped = ReportingService.Security.CostShaper.Shape(SampleDashboard(), canViewCosts: false);

        Assert.Null(shaped.RecentWasteTotalCostImpact);
        Assert.False(shaped.CanViewCosts);
    }

    [Fact]
    public void A_cost_blind_dashboard_still_carries_the_non_monetary_figures()
    {
        // Suppressing costs must not turn a permitted dashboard into an empty
        // one — the caller is authorised for the data, just not the money.
        var shaped = ReportingService.Security.CostShaper.Shape(SampleDashboard(), canViewCosts: false);

        Assert.Equal(12, shaped.TotalIngredients);
        Assert.Equal(30, shaped.OpenBatchCount);
        Assert.Equal(2, shaped.ExpiringSoonBatchCount);
        Assert.Equal(1, shaped.PendingPoCount);
        Assert.Equal(3, shaped.LowStockAlertCount);
        Assert.Equal(4, shaped.RecentWasteEventCount);
        Assert.Equal(8m, shaped.RecentWasteQuantity);
    }

    [Fact]
    public void A_cost_visible_dashboard_keeps_its_cost_impact()
    {
        var shaped = ReportingService.Security.CostShaper.Shape(SampleDashboard(), canViewCosts: true);

        Assert.Equal(123.456m, shaped.RecentWasteTotalCostImpact);
        Assert.True(shaped.CanViewCosts);
    }

    [Fact]
    public void A_cost_blind_expiring_batch_drops_both_money_fields()
    {
        var dto = new ExpiringBatchResponse(
            BatchId: Guid.NewGuid(),
            Reference: "B-001",
            IngredientId: Guid.NewGuid(),
            IngredientName: "Tomatoes",
            LocationId: Guid.NewGuid(),
            LocationName: "Dry store",
            QuantityRemaining: 4m,
            Uom: "kg",
            ReceivedDate: new DateOnly(2026, 10, 1),
            ExpiryDate: new DateOnly(2026, 11, 1),
            DaysUntilExpiry: 2,
            ExpiryAlertLeadDays: 7,
            CostPerUnit: 1.25m,
            TotalCostImpact: 5m);

        var shaped = ReportingService.Security.CostShaper.Shape(dto, canViewCosts: false);

        Assert.Null(shaped.CostPerUnit);
        Assert.Null(shaped.TotalCostImpact);
        Assert.Equal(4m, shaped.QuantityRemaining);
        Assert.Equal("Tomatoes", shaped.IngredientName);
    }

    [Fact]
    public void A_cost_blind_waste_event_drops_its_cost_impact()
    {
        var dto = new WasteEventResponse(
            MovementId: Guid.NewGuid(),
            MovementType: "waste",
            BatchId: Guid.NewGuid(),
            IngredientId: Guid.NewGuid(),
            IngredientName: "Tomatoes",
            Quantity: 2m,
            Uom: "kg",
            Reason: "Spoiled",
            FromLocationId: null,
            ToLocationId: null,
            PerformedByUserId: "user-1",
            PerformedAt: new DateTime(2026, 10, 1, 12, 0, 0, DateTimeKind.Utc),
            Notes: null,
            CostImpact: 3.5m);

        var shaped = ReportingService.Security.CostShaper.Shape(dto, canViewCosts: false);

        Assert.Null(shaped.CostImpact);
        Assert.Equal(2m, shaped.Quantity);
        Assert.Equal("Spoiled", shaped.Reason);
    }

    [Fact]
    public void A_cost_blind_stock_report_drops_both_money_fields()
    {
        var dto = new StockByIngredientResponse(
            IngredientId: Guid.NewGuid(),
            IngredientName: "Flour",
            LocationId: Guid.NewGuid(),
            LocationName: "Dry store",
            QuantityRemaining: 20m,
            Uom: "kg",
            LowStockThreshold: 5m,
            IsLowStock: false,
            OpenBatchCount: 2,
            CostPerUnit: 0.8m,
            TotalValue: 16m);

        var shaped = ReportingService.Security.CostShaper.Shape(dto, canViewCosts: false);

        Assert.Null(shaped.CostPerUnit);
        Assert.Null(shaped.TotalValue);
        Assert.Equal(20m, shaped.QuantityRemaining);
    }

    [Fact]
    public void A_cost_blind_waste_summary_drops_its_total_and_flags_the_response()
    {
        var dto = new WasteSummaryResponse(
            TotalEvents: 9,
            TotalQuantity: 30m,
            TotalCostImpact: 88m,
            From: new DateOnly(2026, 10, 1),
            To: new DateOnly(2026, 10, 30),
            CanViewCosts: true);

        var shaped = ReportingService.Security.CostShaper.Shape(dto, canViewCosts: false);

        Assert.Null(shaped.TotalCostImpact);
        Assert.False(shaped.CanViewCosts);
        Assert.Equal(9, shaped.TotalEvents);
        Assert.Equal(30m, shaped.TotalQuantity);
    }

    [Fact]
    public void Shaping_a_list_shapes_every_element()
    {
        var items = new List<WasteEventResponse>
        {
            new(Guid.NewGuid(), "waste", Guid.NewGuid(), Guid.NewGuid(), "A", 1m, "kg", "Spoiled",
                null, null, "user-1", new DateTime(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc), null, 1m),
            new(Guid.NewGuid(), "waste", Guid.NewGuid(), Guid.NewGuid(), "B", 2m, "kg", "Damaged",
                null, null, "user-1", new DateTime(2026, 10, 2, 0, 0, 0, DateTimeKind.Utc), null, 2m),
        };

        var shaped = ReportingService.Security.CostShaper.ShapeAll(
            items, r => ReportingService.Security.CostShaper.Shape(r, canViewCosts: false));

        Assert.Equal(2, shaped.Count);
        Assert.All(shaped, r => Assert.Null(r.CostImpact));
    }
}
