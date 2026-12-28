using InventoryService.Models;

namespace SmartServe.UnitTests;

/// <summary>
/// Business rules that live in pure functions and therefore can be pinned
/// exactly (FR-BATCH-3/4, FR-MOV-3/4/7, FR-PO-3).
///
/// These are the rules the API depends on and the ones a refactor is most
/// likely to break silently.
/// </summary>
public class BusinessRuleTests
{
    // ------------------------------------------------------------------
    // Batch status (FR-BATCH-3, FR-BATCH-4)
    // ------------------------------------------------------------------

    [Fact]
    public void A_batch_with_stock_and_no_expiry_is_open()
    {
        Assert.Equal(BatchStatuses.Open, BatchStatusRules.Recompute(10m, null, new DateOnly(2026, 10, 30)));
    }

    [Fact]
    public void A_fully_consumed_batch_is_depleted()
    {
        Assert.Equal(BatchStatuses.Depleted, BatchStatusRules.Recompute(0m, null, new DateOnly(2026, 10, 30)));
    }

    [Fact]
    public void A_batch_driven_below_zero_is_depleted()
    {
        Assert.Equal(BatchStatuses.Depleted, BatchStatusRules.Recompute(-1m, null, new DateOnly(2026, 10, 30)));
    }

    [Fact]
    public void A_batch_past_its_expiry_is_expired()
    {
        Assert.Equal(
            BatchStatuses.Expired,
            BatchStatusRules.Recompute(5m, new DateOnly(2026, 10, 29), new DateOnly(2026, 10, 30)));
    }

    [Fact]
    public void A_batch_expiring_today_is_still_open()
    {
        // "expiry_date < today" — a batch expiring today is usable today.
        Assert.Equal(
            BatchStatuses.Open,
            BatchStatusRules.Recompute(5m, new DateOnly(2026, 10, 30), new DateOnly(2026, 10, 30)));
    }

    [Fact]
    public void A_batch_expiring_tomorrow_is_open()
    {
        Assert.Equal(
            BatchStatuses.Open,
            BatchStatusRules.Recompute(5m, new DateOnly(2026, 10, 31), new DateOnly(2026, 10, 30)));
    }

    [Fact]
    public void Consumption_wins_over_expiry_for_a_depleted_batch()
    {
        // There is nothing left to waste, so the batch is depleted, not expired.
        Assert.Equal(
            BatchStatuses.Depleted,
            BatchStatusRules.Recompute(0m, new DateOnly(2020, 1, 1), new DateOnly(2026, 10, 30)));
    }

    [Fact]
    public void The_entity_overload_agrees_with_the_primitive_overload()
    {
        var today = new DateOnly(2026, 10, 30);
        var batch = new Batch
        {
            QuantityRemaining = 3m,
            ExpiryDate = new DateOnly(2026, 10, 29),
        };

        Assert.Equal(BatchStatuses.Expired, BatchStatusRules.Recompute(batch, today));
        Assert.False(BatchStatusRules.IsOpen(batch, today));
    }

    [Fact]
    public void An_open_batch_reports_itself_as_open()
    {
        var today = new DateOnly(2026, 10, 30);
        var batch = new Batch { QuantityRemaining = 3m, ExpiryDate = null };

        Assert.True(BatchStatusRules.IsOpen(batch, today));
    }

    [Fact]
    public void The_three_batch_statuses_are_the_ones_the_frontend_knows()
    {
        Assert.Equal(
            new[] { "open", "depleted", "expired" }.OrderBy(s => s),
            BatchStatuses.All.OrderBy(s => s));
    }

    // ------------------------------------------------------------------
    // Waste reasons (FR-MOV-3, FR-MOV-4) — a closed list
    // ------------------------------------------------------------------

    [Theory]
    [InlineData("Expired", "Expired")]
    [InlineData("expired", "Expired")]
    [InlineData("EXPIRED", "Expired")]
    [InlineData("  expired  ", "Expired")]
    [InlineData("Spoiled", "Spoiled")]
    [InlineData("preparation waste", "Preparation waste")]
    [InlineData("PREPARATION WASTE", "Preparation waste")]
    [InlineData("Accidental loss", "Accidental loss")]
    public void A_known_waste_reason_normalises_to_its_canonical_form(string input, string expected)
    {
        Assert.True(WasteReasons.TryNormalize(input, out var canonical));
        Assert.Equal(expected, canonical);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("melted")]
    [InlineData("Expired because I said so")]
    public void An_unknown_waste_reason_is_rejected(string? input)
    {
        Assert.False(WasteReasons.TryNormalize(input, out var canonical));
        Assert.Equal(string.Empty, canonical);
    }

    [Fact]
    public void Every_canonical_waste_reason_normalises_to_itself()
    {
        foreach (var reason in WasteReasons.All)
        {
            Assert.True(WasteReasons.TryNormalize(reason, out var canonical));
            Assert.Equal(reason, canonical);
        }
    }

    [Fact]
    public void The_waste_reason_list_is_closed_and_has_seven_entries()
    {
        Assert.Equal(7, WasteReasons.All.Count);
        Assert.Equal(WasteReasons.All.Distinct(StringComparer.OrdinalIgnoreCase).Count(), WasteReasons.All.Count);
    }

    // ------------------------------------------------------------------
    // Units of measure (FR-MOV-7)
    // ------------------------------------------------------------------

    [Theory]
    [InlineData("kg", true)]
    [InlineData("KG", true)]
    [InlineData(" kg ", true)]
    [InlineData("g", true)]
    [InlineData("l", true)]
    [InlineData("ml", true)]
    [InlineData("pcs", true)]
    [InlineData("box", true)]
    [InlineData("tonne", false)]
    [InlineData("kg ", true)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void A_known_unit_of_measure_is_recognised(string? uom, bool expected) =>
        Assert.Equal(expected, UnitsOfMeasure.IsKnown(uom));

    [Theory]
    [InlineData("KG", "kg")]
    [InlineData("  Pcs ", "pcs")]
    [InlineData("ML", "ml")]
    public void A_unit_of_measure_normalises_to_lower_case(string input, string expected) =>
        Assert.Equal(expected, UnitsOfMeasure.Normalize(input));

    [Fact]
    public void The_unit_of_measure_list_is_closed()
    {
        Assert.Equal(6, UnitsOfMeasure.All.Count);
        Assert.Equal(UnitsOfMeasure.All.Distinct(StringComparer.Ordinal).Count(), UnitsOfMeasure.All.Count);
    }

    // ------------------------------------------------------------------
    // Purchase order state machine (FR-PO-3)
    // ------------------------------------------------------------------

    [Theory]
    [InlineData(PoStatuses.Draft, PoStatuses.Approved)]
    [InlineData(PoStatuses.Draft, PoStatuses.Cancelled)]
    [InlineData(PoStatuses.Approved, PoStatuses.Submitted)]
    [InlineData(PoStatuses.Approved, PoStatuses.Cancelled)]
    [InlineData(PoStatuses.Submitted, PoStatuses.PartiallyReceived)]
    [InlineData(PoStatuses.Submitted, PoStatuses.Received)]
    [InlineData(PoStatuses.Submitted, PoStatuses.Cancelled)]
    [InlineData(PoStatuses.PartiallyReceived, PoStatuses.Received)]
    public void A_permitted_po_transition_is_allowed(string from, string to) =>
        Assert.True(PoStatuses.CanTransition(from, to));

    [Theory]
    [InlineData(PoStatuses.Draft, PoStatuses.Submitted)]
    [InlineData(PoStatuses.Draft, PoStatuses.Received)]
    [InlineData(PoStatuses.Approved, PoStatuses.Received)]
    [InlineData(PoStatuses.Approved, PoStatuses.PartiallyReceived)]
    [InlineData(PoStatuses.Received, PoStatuses.Draft)]
    [InlineData(PoStatuses.Cancelled, PoStatuses.Draft)]
    [InlineData(PoStatuses.Cancelled, PoStatuses.Approved)]
    [InlineData(PoStatuses.PartiallyReceived, PoStatuses.Cancelled)]
    public void A_forbidden_po_transition_is_rejected(string from, string to) =>
        Assert.False(PoStatuses.CanTransition(from, to));

    [Fact]
    public void A_received_po_is_terminal()
    {
        Assert.Empty(PoStatuses.TransitionsFrom(PoStatuses.Received));
    }

    [Fact]
    public void A_cancelled_po_is_terminal()
    {
        Assert.Empty(PoStatuses.TransitionsFrom(PoStatuses.Cancelled));
    }

    [Fact]
    public void A_po_cannot_transition_to_itself()
    {
        foreach (var status in PoStatuses.All)
        {
            Assert.False(PoStatuses.CanTransition(status, status));
        }
    }

    [Fact]
    public void An_unknown_po_status_has_no_transitions()
    {
        Assert.Empty(PoStatuses.TransitionsFrom("not_a_status"));
        Assert.False(PoStatuses.CanTransition("not_a_status", PoStatuses.Approved));
    }

    [Fact]
    public void Every_transition_target_is_a_known_status()
    {
        foreach (var from in PoStatuses.All)
        {
            foreach (var to in PoStatuses.TransitionsFrom(from))
            {
                Assert.Contains(to, PoStatuses.All);
            }
        }
    }

    // ------------------------------------------------------------------
    // Movement types
    // ------------------------------------------------------------------

    [Fact]
    public void The_five_movement_types_are_the_ones_the_frontend_knows()
    {
        Assert.Equal(
            new[] { "receive", "consume", "waste", "adjust", "transfer" }.OrderBy(s => s),
            MovementTypes.All.OrderBy(s => s));
    }

    [Fact]
    public void The_three_alert_types_the_api_can_raise_are_stable()
    {
        Assert.Equal(
            new[] { "low_stock", "expiry_soon", "expired", "pending_po", "waste_trend" }.OrderBy(s => s),
            AlertTypes.All.OrderBy(s => s));
    }

    [Fact]
    public void The_three_alert_severities_are_stable()
    {
        Assert.Equal("info", AlertSeverities.Info);
        Assert.Equal("warning", AlertSeverities.Warning);
        Assert.Equal("critical", AlertSeverities.Critical);
    }
}
