using System.Net.Http.Json;
using System.Text.Json;

namespace SmartServe.IntegrationTests;

/// <summary>
/// Regression tests for the purchase-order number allocation (FR-PO-1).
///
/// THE DEFECT THESE PIN
/// --------------------
/// The numbering code used to be:
///
///     SELECT setval('po_number_seq', nextval('po_number_seq'), false)
///
/// which reads as an atomic allocation but is not: <c>nextval</c> advances the
/// sequence and returns the new value, and the enclosing <c>setval</c> then
/// rewinds it to that value with the third argument <c>false</c>, marking the
/// value as "not yet handed out". Every subsequent call therefore received the
/// SAME ordinal, and the second purchase order created in a year collided with
/// the unique index <c>ix_PurchaseOrders_PoNumber</c>:
///
///     duplicate key value violates unique constraint "ix_PurchaseOrders_PoNumber"
///
/// Because a unique-index violation is a database error rather than a rule the
/// service knows how to report, it surfaced as HTTP 500 rather than as a
/// conflict — so creating a second purchase order was broken, and the failure
/// mode was a server error rather than anything a client could interpret.
///
/// The fix allocates through a per-year sequence with <c>nextval</c> alone.
/// These tests make sure the numbers are distinct, so the bug cannot come back
/// unnoticed.
/// </summary>
public class PurchaseOrderNumberingTests : IClassFixture<PurchaseOrderInventoryServiceFactory>
{
    private readonly PurchaseOrderInventoryServiceFactory _factory;

    public PurchaseOrderNumberingTests(PurchaseOrderInventoryServiceFactory factory)
    {
        _factory = factory;
    }

    private HttpClient ClientForRole(string role) =>
        TestTokens.ClientForRole(_factory, role);

    /// <summary>
    /// Creates a purchase order and returns the number it was given.
    /// </summary>
    private async Task<string> CreatePoAsync(HttpClient client, string suffix)
    {
        await _factory.SeedAsync();

        var response = await client.PostAsJsonAsync("/api/purchase-orders", new
        {
            supplierId = _factory.Seeded.SupplierId,
            expectedDeliveryDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(7)),
            notes = suffix,
            lines = new[]
            {
                new
                {
                    ingredientId = _factory.Seeded.IngredientId,
                    quantity = 5m,
                    uom = "kg",
                    unitPrice = 1.5m,
                },
            },
        });

        // A 500 here is exactly the old failure mode: the second PO collided
        // with the unique index and the service returned a server error.
        response.EnsureSuccessStatusCode();

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        return payload.GetProperty("poNumber").GetString()!;
    }

    [Fact]
    public async Task Creating_several_purchase_orders_in_a_row_succeeds_and_each_gets_a_distinct_number()
    {
        var client = ClientForRole("owner");

        var numbers = new List<string>();

        for (var i = 0; i < 3; i++)
        {
            numbers.Add(await CreatePoAsync(client, $"po-numbering-{i}"));
        }

        // Every number handed out is distinct. This is the property the unique
        // index enforces — the thing that used to break.
        Assert.Equal(numbers.Count, numbers.Distinct().Count());

        // And the ordinals are consecutive, which shows the counter advances
        // rather than being rewound after each allocation.
        var ordinals = numbers
            .Select(n => int.Parse(n.Split('-')[2]))
            .OrderBy(n => n)
            .ToArray();

        for (var i = 1; i < ordinals.Length; i++)
        {
            Assert.Equal(ordinals[i - 1] + 1, ordinals[i]);
        }
    }

    [Fact]
    public async Task A_purchase_order_number_is_scoped_to_its_year()
    {
        var client = ClientForRole("owner");
        var number = await CreatePoAsync(client, "po-year-scope");

        var year = DateTime.UtcNow.Year.ToString();
        Assert.StartsWith($"PO-{year}-", number);
    }

    [Fact]
    public async Task A_purchase_order_number_uses_a_four_digit_ordinal()
    {
        var client = ClientForRole("owner");
        var number = await CreatePoAsync(client, "po-ordinal-format");

        var ordinal = number.Split('-')[2];
        Assert.Equal(4, ordinal.Length);
        Assert.True(int.TryParse(ordinal, out _), $"'{ordinal}' is not a number");
    }

    [Fact]
    public async Task Every_purchase_order_in_the_database_has_a_unique_number()
    {
        var client = ClientForRole("owner");
        await CreatePoAsync(client, "po-uniqueness");

        // The list endpoint returns a bare array, not a paged envelope.
        var list = await client.GetFromJsonAsync<JsonElement>("/api/purchase-orders");

        var numbers = list.EnumerateArray()
            .Select(i => i.GetProperty("poNumber").GetString()!)
            .ToArray();

        Assert.Equal(numbers.Length, numbers.Distinct().Count());
    }
}
