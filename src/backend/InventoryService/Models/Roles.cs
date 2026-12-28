namespace InventoryService.Models;

/// <summary>
/// Application roles. These mirror the four roles defined in SRS v2 §3 and must
/// stay in sync with <c>src/lib/permissions.ts</c> on the frontend and with
/// <c>AuthService/Models/Roles.cs</c>.
/// </summary>
public static class Roles
{
    public const string Owner = "owner";
    public const string Manager = "manager";
    public const string KitchenStaff = "kitchen_staff";
    public const string Storekeeper = "storekeeper";

    public static readonly IReadOnlyList<string> All = new[]
    {
        Owner, Manager, KitchenStaff, Storekeeper
    };

    /// <summary>
    /// Roles that must never see cost figures (SRS §4.1 rows 27–28, FE-6).
    /// The API strips cost fields for these roles rather than relying on the
    /// client to hide them.
    /// </summary>
    public static readonly IReadOnlySet<string> CostBlind = new HashSet<string>
    {
        KitchenStaff, Storekeeper
    };
}