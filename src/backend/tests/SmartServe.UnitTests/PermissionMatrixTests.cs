using AuthService.Models;

// Both AuthService and InventoryService define their own Roles class with the
// same literals (they are separate deployables). The tests assert against the
// AuthService copy and separately assert the copies agree, so alias the
// ambiguous type rather than relying on import order.
using Roles = AuthService.Models.Roles;

namespace SmartServe.UnitTests;

/// <summary>
/// The permission matrix is the single enforcement point for SRS §4.1.
///
/// These tests pin the behaviour the API depends on:
///   - the four roles hold exactly the permissions the SRS table says they do;
///   - an action nobody holds is denied to everyone (the "defaults to denied"
///     rule);
///   - cost visibility is a property of the role, not of the client.
///
/// The AuthService and InventoryService each carry a verbatim copy of the
/// matrix (they are separate deployables and cannot share an assembly). The
/// first test in this file therefore also asserts that the two copies agree —
/// a divergence between them is an authorization bug, not a cosmetic one.
/// </summary>
public class PermissionMatrixTests
{
    private static readonly string[] AllRoles =
    {
        Roles.Owner, Roles.Manager, Roles.KitchenStaff, Roles.Storekeeper
    };

    /// <summary>
    /// Every permission the frontend knows about, transcribed from
    /// <c>src/frontend/src/lib/permissions.ts</c>.
    /// </summary>
    private static readonly string[] AllPermissions =
    {
        "invite_user",
        "deactivate_user",
        "reset_user_password",
        "edit_own_profile",
        "request_own_erasure",
        "create_ingredient",
        "edit_ingredient",
        "deactivate_ingredient",
        "edit_ingredient_thresholds",
        "create_supplier",
        "edit_supplier",
        "deactivate_supplier",
        "set_preferred_supplier",
        "create_location",
        "edit_location",
        "deactivate_location",
        "receive_against_po",
        "receive_manual",
        "record_consumption",
        "record_waste",
        "manual_adjustment",
        "transfer_stock",
        "create_po",
        "approve_po",
        "submit_po",
        "cancel_po",
        "view_dashboard",
        "view_waste_costs",
        "view_audit_log",
        "export_reports",
        "acknowledge_alert",
        "configure_smtp",
    };

    // ------------------------------------------------------------------
    // The two service copies must agree
    // ------------------------------------------------------------------

    [Fact]
    public void AuthService_and_InventoryService_matrices_are_identical()
    {
        foreach (var role in AllRoles)
        {
            var auth = AuthService.Models.Permissions.ForRole(role).OrderBy(p => p).ToArray();
            var inv = InventoryService.Models.Permissions.ForRole(role).OrderBy(p => p).ToArray();

            Assert.Equal(auth, inv);
        }
    }

    [Fact]
    public void ReportingService_matrix_matches_AuthService()
    {
        foreach (var role in AllRoles)
        {
            var auth = AuthService.Models.Permissions.ForRole(role).OrderBy(p => p).ToArray();
            var rpt = ReportingService.Models.Permissions.ForRole(role).OrderBy(p => p).ToArray();

            Assert.Equal(auth, rpt);
        }
    }

    // ------------------------------------------------------------------
    // Owner
    // ------------------------------------------------------------------

    [Theory]
    [InlineData("invite_user")]
    [InlineData("deactivate_user")]
    [InlineData("reset_user_password")]
    [InlineData("create_ingredient")]
    [InlineData("edit_ingredient_thresholds")]
    [InlineData("approve_po")]
    [InlineData("view_waste_costs")]
    [InlineData("view_audit_log")]
    [InlineData("configure_smtp")]
    public void Owner_holds_every_administrative_permission(string permission) =>
        Assert.True(AuthService.Models.Permissions.Can(Roles.Owner, permission));

    [Fact]
    public void Owner_is_denied_export_reports_the_v2_parking_lot_item()
    {
        // SRS §4.1 row 30 is granted to NO role in v1.
        foreach (var role in AllRoles)
        {
            Assert.False(AuthService.Models.Permissions.Can(role, "export_reports"));
        }
    }

    // ------------------------------------------------------------------
    // Manager
    // ------------------------------------------------------------------

    [Theory]
    [InlineData("invite_user")]
    [InlineData("deactivate_user")]
    [InlineData("reset_user_password")]
    [InlineData("edit_ingredient_thresholds")]
    [InlineData("configure_smtp")]
    public void Manager_is_denied_owner_only_permissions(string permission) =>
        Assert.False(AuthService.Models.Permissions.Can(Roles.Manager, permission));

    [Theory]
    [InlineData("create_ingredient")]
    [InlineData("approve_po")]
    [InlineData("view_waste_costs")]
    [InlineData("record_waste")]
    public void Manager_holds_operational_permissions(string permission) =>
        Assert.True(AuthService.Models.Permissions.Can(Roles.Manager, permission));

    // ------------------------------------------------------------------
    // Kitchen Staff
    // ------------------------------------------------------------------

    [Theory]
    [InlineData("record_consumption")]
    [InlineData("record_waste")]
    [InlineData("view_dashboard")]
    [InlineData("acknowledge_alert")]
    [InlineData("edit_own_profile")]
    public void Kitchen_staff_holds_its_permitted_actions(string permission) =>
        Assert.True(AuthService.Models.Permissions.Can(Roles.KitchenStaff, permission));

    [Theory]
    [InlineData("create_ingredient")]
    [InlineData("edit_ingredient")]
    [InlineData("deactivate_ingredient")]
    [InlineData("create_supplier")]
    [InlineData("edit_supplier")]
    [InlineData("deactivate_supplier")]
    [InlineData("create_location")]
    [InlineData("edit_location")]
    [InlineData("deactivate_location")]
    [InlineData("receive_against_po")]
    [InlineData("receive_manual")]
    [InlineData("manual_adjustment")]
    [InlineData("transfer_stock")]
    [InlineData("create_po")]
    [InlineData("approve_po")]
    [InlineData("submit_po")]
    [InlineData("cancel_po")]
    [InlineData("view_waste_costs")]
    [InlineData("view_audit_log")]
    [InlineData("configure_smtp")]
    public void Kitchen_staff_is_denied_every_other_action(string permission) =>
        Assert.False(AuthService.Models.Permissions.Can(Roles.KitchenStaff, permission));

    // ------------------------------------------------------------------
    // Storekeeper
    // ------------------------------------------------------------------

    [Theory]
    [InlineData("receive_against_po")]
    [InlineData("receive_manual")]
    [InlineData("manual_adjustment")]
    [InlineData("transfer_stock")]
    [InlineData("create_po")]
    [InlineData("submit_po")]
    [InlineData("record_waste")]
    public void Storekeeper_holds_stock_management_permissions(string permission) =>
        Assert.True(AuthService.Models.Permissions.Can(Roles.Storekeeper, permission));

    [Theory]
    [InlineData("record_consumption")]
    [InlineData("approve_po")]
    [InlineData("create_location")]
    [InlineData("view_waste_costs")]
    [InlineData("view_audit_log")]
    [InlineData("invite_user")]
    public void Storekeeper_is_denied_the_actions_it_must_not_perform(string permission) =>
        Assert.False(AuthService.Models.Permissions.Can(Roles.Storekeeper, permission));

    // ------------------------------------------------------------------
    // Defaults to denied
    // ------------------------------------------------------------------

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("admin")]
    [InlineData("Owner")]      // case-sensitive: the role is a fixed literal
    [InlineData("kitchenstaff")]
    public void Unknown_or_missing_role_is_denied_everything(string? role)
    {
        foreach (var permission in AllPermissions)
        {
            Assert.False(AuthService.Models.Permissions.Can(role, permission));
        }
    }

    [Fact]
    public void Unknown_permission_is_denied_to_every_role()
    {
        foreach (var role in AllRoles)
        {
            Assert.False(AuthService.Models.Permissions.Can(role, "do_anything_at_all"));
        }
    }

    [Fact]
    public void Every_granted_permission_is_one_the_frontend_knows()
    {
        var known = AllPermissions.ToHashSet(StringComparer.Ordinal);

        foreach (var role in AllRoles)
        {
            foreach (var permission in AuthService.Models.Permissions.ForRole(role))
            {
                Assert.True(known.Contains(permission),
                    $"Role '{role}' holds unknown permission '{permission}'.");
            }
        }
    }

    [Fact]
    public void Every_role_can_edit_its_own_profile_and_request_its_own_erasure()
    {
        // SRS §4.1 rows 4 and 5 are ✓ for all four roles.
        foreach (var role in AllRoles)
        {
            Assert.True(AuthService.Models.Permissions.Can(role, "edit_own_profile"));
            Assert.True(AuthService.Models.Permissions.Can(role, "request_own_erasure"));
        }
    }

    // ------------------------------------------------------------------
    // Cost privacy
    // ------------------------------------------------------------------

    [Theory]
    [InlineData(Roles.Owner, true)]
    [InlineData(Roles.Manager, true)]
    [InlineData(Roles.KitchenStaff, false)]
    [InlineData(Roles.Storekeeper, false)]
    public void Only_owner_and_manager_may_see_costs(string role, bool expected) =>
        Assert.Equal(expected, AuthService.Models.Permissions.CanViewCosts(role));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("nobody")]
    public void An_unrecognised_role_may_never_see_costs(string? role) =>
        Assert.False(AuthService.Models.Permissions.CanViewCosts(role));

    [Fact]
    public void Cost_blind_roles_are_exactly_kitchen_staff_and_storekeeper()
    {
        Assert.Equal(
            new[] { Roles.KitchenStaff, Roles.Storekeeper }.OrderBy(r => r),
            Roles.CostBlind.OrderBy(r => r));
    }

    // ------------------------------------------------------------------
    // ForRole (the JWT claim set)
    // ------------------------------------------------------------------

    [Fact]
    public void ForRole_returns_an_empty_set_for_an_unknown_role()
    {
        Assert.Empty(AuthService.Models.Permissions.ForRole("nobody"));
        Assert.Empty(AuthService.Models.Permissions.ForRole(null));
    }

    [Fact]
    public void ForRole_returns_the_same_set_the_Can_check_consults()
    {
        foreach (var role in AllRoles)
        {
            var granted = AuthService.Models.Permissions.ForRole(role).ToHashSet(StringComparer.Ordinal);

            foreach (var permission in AllPermissions)
            {
                Assert.Equal(
                    granted.Contains(permission),
                    AuthService.Models.Permissions.Can(role, permission));
            }
        }
    }
}
