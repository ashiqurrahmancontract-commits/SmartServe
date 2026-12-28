namespace ReportingService.Models;

/// <summary>
/// Server-side authorization — copied verbatim from AuthService's
/// <c>AuthService/Models/Permissions.cs</c> (SRS v2 §4.1).
///
/// The matrix CONTENT must stay identical to the Auth Service copy: AuthService
/// issues the JWT role claim and ReportingService is the enforcement point for
/// this service's endpoints, so any divergence between the two would either
/// grant access that AuthService never intended or 403 a legitimate caller.
/// This file deliberately duplicates rather than references AuthService — the
/// services must stay independently deployable and the services must not take a
/// project dependency on one another.
///
/// Any action not listed in §4.1 defaults to denied.
/// </summary>
public static class Permissions
{
    public const string InviteUser = "invite_user";                          // row 1
    public const string DeactivateUser = "deactivate_user";                  // row 2
    public const string ResetUserPassword = "reset_user_password";            // row 3
    public const string EditOwnProfile = "edit_own_profile";                  // row 4
    public const string RequestOwnErasure = "request_own_erasure";           // row 5
    public const string CreateIngredient = "create_ingredient";               // row 6
    public const string EditIngredient = "edit_ingredient";                   // row 7
    public const string DeactivateIngredient = "deactivate_ingredient";       // row 8
    public const string EditIngredientThresholds = "edit_ingredient_thresholds"; // row 9
    public const string CreateSupplier = "create_supplier";                  // row 10
    public const string EditSupplier = "edit_supplier";                      // row 11
    public const string DeactivateSupplier = "deactivate_supplier";          // row 12
    public const string SetPreferredSupplier = "set_preferred_supplier";     // row 13
    public const string CreateLocation = "create_location";                  // row 14
    public const string EditLocation = "edit_location";                      // row 15
    public const string DeactivateLocation = "deactivate_location";          // row 16
    public const string ReceiveAgainstPo = "receive_against_po";             // row 17
    public const string ReceiveManual = "receive_manual";                    // row 18
    public const string RecordConsumption = "record_consumption";            // row 19
    public const string RecordWaste = "record_waste";                        // row 20
    public const string ManualAdjustment = "manual_adjustment";              // row 21
    public const string TransferStock = "transfer_stock";                    // row 22
    public const string CreatePo = "create_po";                              // row 23
    public const string ApprovePo = "approve_po";                           // row 24
    public const string SubmitPo = "submit_po";                              // row 25
    public const string CancelPo = "cancel_po";                              // row 26
    public const string ViewDashboard = "view_dashboard";                    // row 27
    public const string ViewWasteCosts = "view_waste_costs";                 // row 28
    public const string ViewAuditLog = "view_audit_log";                     // row 29
    public const string ExportReports = "export_reports";                    // row 30
    public const string AcknowledgeAlert = "acknowledge_alert";              // row 31
    public const string ConfigureSmtp = "configure_smtp";                    // row 32

    // ---- Owner: every row is ✓ except row 30 (export reports, v2 parking lot).
    private static readonly HashSet<string> OwnerSet = new(StringComparer.Ordinal)
    {
        InviteUser, DeactivateUser, ResetUserPassword, EditOwnProfile,
        RequestOwnErasure, CreateIngredient, EditIngredient, DeactivateIngredient,
        EditIngredientThresholds, CreateSupplier, EditSupplier, DeactivateSupplier,
        SetPreferredSupplier, CreateLocation, EditLocation, DeactivateLocation,
        ReceiveAgainstPo, ReceiveManual, RecordConsumption, RecordWaste,
        ManualAdjustment, TransferStock, CreatePo, ApprovePo, SubmitPo, CancelPo,
        ViewDashboard, ViewWasteCosts, ViewAuditLog, AcknowledgeAlert, ConfigureSmtp,
    };

    // ---- Manager: everything except rows 1–3 (user admin), 9 (thresholds/cost),
    //      30 (export) and 32 (SMTP).
    private static readonly HashSet<string> ManagerSet = new(StringComparer.Ordinal)
    {
        EditOwnProfile, RequestOwnErasure, CreateIngredient, EditIngredient,
        DeactivateIngredient, CreateSupplier, EditSupplier, DeactivateSupplier,
        SetPreferredSupplier, CreateLocation, EditLocation, DeactivateLocation,
        ReceiveAgainstPo, ReceiveManual, RecordConsumption, RecordWaste,
        ManualAdjustment, TransferStock, CreatePo, ApprovePo, SubmitPo, CancelPo,
        ViewDashboard, ViewWasteCosts, ViewAuditLog, AcknowledgeAlert,
    };

    // ---- Kitchen Staff: consumption, waste, dashboard (no costs), audit log is
    //      row 29 = —, alerts.
    private static readonly HashSet<string> KitchenStaffSet = new(StringComparer.Ordinal)
    {
        EditOwnProfile, RequestOwnErasure, RecordConsumption, RecordWaste,
        ViewDashboard, AcknowledgeAlert,
    };

    // ---- Storekeeper: no consumption (row 19 = —), but adjusts and transfers.
    private static readonly HashSet<string> StorekeeperSet = new(StringComparer.Ordinal)
    {
        EditOwnProfile, RequestOwnErasure, CreateSupplier, EditSupplier,
        DeactivateSupplier, ReceiveAgainstPo, ReceiveManual, RecordWaste,
        ManualAdjustment, TransferStock, CreatePo, SubmitPo, ViewDashboard,
        AcknowledgeAlert,
    };

    private static readonly Dictionary<string, HashSet<string>> Matrix = new(StringComparer.Ordinal)
    {
        [Roles.Owner] = OwnerSet,
        [Roles.Manager] = ManagerSet,
        [Roles.KitchenStaff] = KitchenStaffSet,
        [Roles.Storekeeper] = StorekeeperSet,
    };

    /// <summary>True when <paramref name="role"/> holds <paramref name="permission"/>.</summary>
    public static bool Can(string? role, string permission)
    {
        if (string.IsNullOrWhiteSpace(role))
        {
            return false;
        }

        return Matrix.TryGetValue(role, out var set) && set.Contains(permission);
    }

    /// <summary>
    /// True when the role may see cost figures. SRS rows 27–28 mark Kitchen Staff
    /// and Storekeeper "no cost figures"; this drives response shaping so the
    /// numbers never leave the server (FE-6).
    ///
    /// This is an ALLOW-list: only a role that is actually in the matrix and
    /// holds <see cref="ViewWasteCosts"/> may see costs. Deriving it from the
    /// matrix (rather than from a "cost blind" denylist) means an unknown,
    /// mis-cased or tampered role string denies costs instead of granting them.
    /// </summary>
    public static bool CanViewCosts(string? role) => Can(role, ViewWasteCosts);

    /// <summary>All permissions granted to a role, used to build the JWT claim set.</summary>
    public static IReadOnlyCollection<string> ForRole(string? role) =>
        role is not null && Matrix.TryGetValue(role, out var set)
            ? set.OrderBy(p => p, StringComparer.Ordinal).ToArray()
            : Array.Empty<string>();
}