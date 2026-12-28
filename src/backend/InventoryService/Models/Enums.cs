namespace InventoryService.Models;

// ---------------------------------------------------------------- Enums
//
// String values are pinned to `src/frontend/src/lib/types.ts`. The UI switches
// on these literals, so a rename here is a breaking change, not a refactor.

public static class BatchStatuses
{
    public const string Open = "open";
    public const string Depleted = "depleted";
    public const string Expired = "expired";

    public static readonly IReadOnlyList<string> All = new[] { Open, Depleted, Expired };
}

public static class MovementTypes
{
    public const string Receive = "receive";
    public const string Consume = "consume";
    public const string Waste = "waste";
    public const string Adjust = "adjust";
    public const string Transfer = "transfer";

    public static readonly IReadOnlyList<string> All = new[]
    {
        Receive, Consume, Waste, Adjust, Transfer
    };
}

/// <summary>FR-MOV-3 / FR-MOV-4. Permissive, case-insensitive on input.</summary>
public static class WasteReasons
{
    public const string Expired = "Expired";
    public const string Spoiled = "Spoiled";
    public const string Damaged = "Damaged";
    public const string PreparationWaste = "Preparation waste";
    public const string Overproduction = "Overproduction";
    public const string AccidentalLoss = "Accidental loss";
    public const string Other = "Other";

    public static readonly IReadOnlyList<string> All = new[]
    {
        Expired, Spoiled, Damaged, PreparationWaste, Overproduction, AccidentalLoss, Other
    };

    /// <summary>
    /// Resolves user input to a canonical reason, ignoring case and surrounding
    /// whitespace. Returns false for anything outside the closed list, so the
    /// caller can answer 400 instead of persisting an unknown value.
    /// </summary>
    public static bool TryNormalize(string? reason, out string canonical)
    {
        canonical = string.Empty;

        if (string.IsNullOrWhiteSpace(reason))
        {
            return false;
        }

        var trimmed = reason.Trim();

        foreach (var candidate in All)
        {
            if (string.Equals(candidate, trimmed, StringComparison.OrdinalIgnoreCase))
            {
                canonical = candidate;
                return true;
            }
        }

        return false;
    }
}

/// <summary>FR-MOV-7 — one UoM per ingredient in v1.</summary>
public static class UnitsOfMeasure
{
    public const string Kg = "kg";
    public const string G = "g";
    public const string L = "l";
    public const string Ml = "ml";
    public const string Pcs = "pcs";
    public const string Box = "box";

    public static readonly IReadOnlyList<string> All = new[] { Kg, G, L, Ml, Pcs, Box };

    public static bool IsKnown(string? uom) =>
        uom is not null && All.Contains(uom.Trim().ToLowerInvariant(), StringComparer.Ordinal);

    public static string Normalize(string uom) => uom.Trim().ToLowerInvariant();
}

public static class AlertTypes
{
    public const string LowStock = "low_stock";
    public const string ExpirySoon = "expiry_soon";
    public const string Expired = "expired";
    public const string PendingPo = "pending_po";
    public const string WasteTrend = "waste_trend";

    public static readonly IReadOnlyList<string> All = new[]
    {
        LowStock, ExpirySoon, Expired, PendingPo, WasteTrend
    };
}

public static class AlertSeverities
{
    public const string Info = "info";
    public const string Warning = "warning";
    public const string Critical = "critical";
}

public static class EmailStatuses
{
    public const string Queued = "queued";
    public const string Sent = "sent";
    public const string Failed = "failed";

    public static readonly IReadOnlyList<string> All = new[] { Queued, Sent, Failed };
}

/// <summary>
/// PO status + the transition map, copied verbatim from
/// <c>PO_STATUSES</c> / <c>PO_TRANSITIONS</c> in <c>src/lib/types.ts</c> (FR-PO-3).
/// </summary>
public static class PoStatuses
{
    public const string Draft = "draft";
    public const string Approved = "approved";
    public const string Submitted = "submitted";
    public const string PartiallyReceived = "partially_received";
    public const string Received = "received";
    public const string Cancelled = "cancelled";

    public static readonly IReadOnlyList<string> All = new[]
    {
        Draft, Approved, Submitted, PartiallyReceived, Received, Cancelled
    };

    private static readonly Dictionary<string, IReadOnlyList<string>> TransitionMap =
        new(StringComparer.Ordinal)
        {
            [Draft] = new[] { Approved, Cancelled },
            [Approved] = new[] { Submitted, Cancelled },
            [Submitted] = new[] { PartiallyReceived, Received, Cancelled },
            [PartiallyReceived] = new[] { Received },
            [Received] = Array.Empty<string>(),
            [Cancelled] = Array.Empty<string>(),
        };

    /// <summary>The statuses reachable from <paramref name="status"/>.</summary>
    public static IReadOnlyList<string> TransitionsFrom(string status) =>
        TransitionMap.TryGetValue(status, out var next) ? next : Array.Empty<string>();

    /// <summary>False for transitions the state machine forbids (answered with 409).</summary>
    public static bool CanTransition(string from, string to) =>
        TransitionsFrom(from).Contains(to, StringComparer.Ordinal);
}