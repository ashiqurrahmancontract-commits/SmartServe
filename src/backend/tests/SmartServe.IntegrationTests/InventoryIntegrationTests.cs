using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace SmartServe.IntegrationTests;

/// <summary>
/// End-to-end tests for the Inventory Service: the permission matrix and the
/// cost-privacy rule as they are actually enforced over HTTP.
///
/// These run against an isolated PostgreSQL test database
/// (<c>smartserve_inventory_test</c>), so the live inventory data is never
/// read or written.
/// </summary>
public class InventoryIntegrationTests : IClassFixture<InventoryServiceFactory>
{
    private readonly InventoryServiceFactory _factory;

    public InventoryIntegrationTests(InventoryServiceFactory factory)
    {
        _factory = factory;
    }

    private HttpClient ClientForRole(string role) =>
        TestTokens.ClientForRole(_factory, role);

    private async Task SeedAsync() => await _factory.SeedAsync();

    /// <summary>Receives stock so later tests have a batch to work against.</summary>
    private async Task<Guid> ReceiveAsync(HttpClient client, decimal quantity = 10m)
    {
        var response = await client.PostAsJsonAsync("/api/movements/receive", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            supplierId = _factory.Seeded.SupplierId,
            locationId = _factory.Seeded.LocationId,
            quantity,
            uom = "kg",
            receivedDate = DateOnly.FromDateTime(DateTime.UtcNow),
            expiryDate = (DateOnly?)null,
            supplierLotNumber = (string?)null,
            costPerUnit = (decimal?)2.5m,
            purchaseOrderId = (Guid?)null,
            purchaseOrderLineId = (Guid?)null,
            notes = (string?)null,
        });

        response.EnsureSuccessStatusCode();

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        return payload.GetProperty("batchId").GetGuid();
    }

    // ==================================================================
    // Authentication
    // ==================================================================

    [Fact]
    public async Task The_health_endpoint_is_reachable_without_a_token()
    {
        var client = _factory.CreateClient();

        var response = await client.GetAsync("/health");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task Listing_ingredients_without_a_token_returns_401()
    {
        var client = _factory.CreateClient();

        var response = await client.GetAsync("/api/ingredients");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("unauthorized", payload.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Listing_ingredients_with_a_garbage_token_returns_401()
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization =
            new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", "not.a.real.jwt");

        var response = await client.GetAsync("/api/ingredients");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    // ==================================================================
    // Permission matrix — the SRS §4.1 rows for the movement endpoints
    // ==================================================================

    [Fact]
    public async Task A_kitchen_staff_cannot_create_an_ingredient()
    {
        await SeedAsync();
        var client = ClientForRole("kitchen_staff");

        var response = await client.PostAsJsonAsync("/api/ingredients", new
        {
            name = "Forbidden Ingredient",
            category = "Test",
            uom = "kg",
            costPerUnit = 1m,
            lowStockThreshold = 1m,
            expiryAlertLeadDays = 7,
            preferredSupplierId = (Guid?)null,
        });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task A_manager_can_create_an_ingredient()
    {
        await SeedAsync();
        var client = ClientForRole("manager");

        var response = await client.PostAsJsonAsync("/api/ingredients", new
        {
            name = $"Manager Ingredient {Guid.NewGuid():N}",
            category = "Test",
            uom = "kg",
            costPerUnit = 1m,
            lowStockThreshold = 1m,
            expiryAlertLeadDays = 7,
            preferredSupplierId = (Guid?)null,
        });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
    }

    [Fact]
    public async Task A_storekeeper_cannot_create_an_ingredient()
    {
        await SeedAsync();
        var client = ClientForRole("storekeeper");

        var response = await client.PostAsJsonAsync("/api/ingredients", new
        {
            name = "Forbidden Ingredient",
            category = "Test",
            uom = "kg",
            costPerUnit = 1m,
            lowStockThreshold = 1m,
            expiryAlertLeadDays = 7,
            preferredSupplierId = (Guid?)null,
        });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task A_kitchen_staff_cannot_record_a_manual_receipt()
    {
        await SeedAsync();
        var client = ClientForRole("kitchen_staff");

        var response = await client.PostAsJsonAsync("/api/movements/receive", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            supplierId = _factory.Seeded.SupplierId,
            locationId = _factory.Seeded.LocationId,
            quantity = 5m,
            uom = "kg",
            receivedDate = DateOnly.FromDateTime(DateTime.UtcNow),
            expiryDate = (DateOnly?)null,
            supplierLotNumber = (string?)null,
            costPerUnit = (decimal?)null,
            purchaseOrderId = (Guid?)null,
            purchaseOrderLineId = (Guid?)null,
            notes = (string?)null,
        });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task A_storekeeper_can_record_a_manual_receipt()
    {
        await SeedAsync();
        var client = ClientForRole("storekeeper");

        var response = await client.PostAsJsonAsync("/api/movements/receive", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            supplierId = _factory.Seeded.SupplierId,
            locationId = _factory.Seeded.LocationId,
            quantity = 5m,
            uom = "kg",
            receivedDate = DateOnly.FromDateTime(DateTime.UtcNow),
            expiryDate = (DateOnly?)null,
            supplierLotNumber = (string?)null,
            costPerUnit = (decimal?)null,
            purchaseOrderId = (Guid?)null,
            purchaseOrderLineId = (Guid?)null,
            notes = (string?)null,
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_storekeeper_cannot_record_consumption()
    {
        await SeedAsync();
        var client = ClientForRole("storekeeper");
        var batchId = await ReceiveAsync(ClientForRole("owner"));

        var response = await client.PostAsJsonAsync("/api/movements/consume", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            batchId,
            quantity = 1m,
            uom = "kg",
            notes = (string?)null,
        });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task A_kitchen_staff_can_record_consumption()
    {
        await SeedAsync();
        var client = ClientForRole("kitchen_staff");
        var batchId = await ReceiveAsync(ClientForRole("owner"));

        var response = await client.PostAsJsonAsync("/api/movements/consume", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            batchId,
            quantity = 1m,
            uom = "kg",
            notes = (string?)null,
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task Receiving_against_a_po_without_naming_one_is_rejected()
    {
        await SeedAsync();
        var client = ClientForRole("storekeeper");

        var response = await client.PostAsJsonAsync("/api/movements/receive-against-po", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            supplierId = _factory.Seeded.SupplierId,
            locationId = _factory.Seeded.LocationId,
            quantity = 5m,
            uom = "kg",
            receivedDate = DateOnly.FromDateTime(DateTime.UtcNow),
            expiryDate = (DateOnly?)null,
            supplierLotNumber = (string?)null,
            costPerUnit = (decimal?)null,
            purchaseOrderId = (Guid?)null,
            purchaseOrderLineId = (Guid?)null,
            notes = (string?)null,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    // ==================================================================
    // Cost privacy (FE-6) — the numbers must never reach a cost-blind caller
    // ==================================================================

    [Fact]
    public async Task An_owner_sees_the_ingredient_cost()
    {
        await SeedAsync();
        var client = ClientForRole("owner");

        var response = await client.GetAsync("/api/ingredients");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        var ingredient = payload.EnumerateArray()
            .First(i => i.GetProperty("id").GetGuid() == _factory.Seeded.IngredientId);

        Assert.Equal(2.5m, ingredient.GetProperty("costPerUnit").GetDecimal());
    }

    [Theory]
    [InlineData("kitchen_staff")]
    [InlineData("storekeeper")]
    public async Task A_cost_blind_role_does_not_receive_the_ingredient_cost(string role)
    {
        await SeedAsync();
        var client = ClientForRole(role);

        var response = await client.GetAsync("/api/ingredients");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        var ingredient = payload.EnumerateArray()
            .First(i => i.GetProperty("id").GetGuid() == _factory.Seeded.IngredientId);

        // The property must be ABSENT, not present-and-null — the service sets
        // DefaultIgnoreCondition = WhenWritingNull so a nulled cost field is
        // removed from the JSON entirely.
        Assert.False(ingredient.TryGetProperty("costPerUnit", out _),
            "The costPerUnit property must be omitted for a cost-blind role.");
    }

    [Fact]
    public async Task An_owner_receives_the_movement_cost_impact()
    {
        await SeedAsync();
        var client = ClientForRole("owner");

        var response = await client.PostAsJsonAsync("/api/movements/receive", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            supplierId = _factory.Seeded.SupplierId,
            locationId = _factory.Seeded.LocationId,
            quantity = 5m,
            uom = "kg",
            receivedDate = DateOnly.FromDateTime(DateTime.UtcNow),
            expiryDate = (DateOnly?)null,
            supplierLotNumber = (string?)null,
            costPerUnit = (decimal?)2.5m,
            purchaseOrderId = (Guid?)null,
            purchaseOrderLineId = (Guid?)null,
            notes = (string?)null,
        });

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(12.5m, payload.GetProperty("costImpact").GetDecimal());
    }

    [Theory]
    [InlineData("kitchen_staff")]
    [InlineData("storekeeper")]
    public async Task A_cost_blind_role_does_not_receive_the_movement_cost_impact(string role)
    {
        await SeedAsync();

        // The receipt is posted by an owner so the movement genuinely carries a
        // cost; the cost-blind caller then reads it back.
        await ReceiveAsync(ClientForRole("owner"));

        var client = ClientForRole(role);

        var response = await client.GetAsync("/api/movements");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        var movement = payload.GetProperty("items").EnumerateArray().First();

        Assert.False(movement.TryGetProperty("costImpact", out _),
            "The costImpact property must be omitted for a cost-blind role.");
    }

    // ==================================================================
    // Input validation
    // ==================================================================

    [Fact]
    public async Task An_unknown_unit_of_measure_is_rejected()
    {
        await SeedAsync();
        var client = ClientForRole("owner");

        var response = await client.PostAsJsonAsync("/api/ingredients", new
        {
            name = "Bad Uom Ingredient",
            category = "Test",
            uom = "tonne",
            costPerUnit = 1m,
            lowStockThreshold = 1m,
            expiryAlertLeadDays = 7,
            preferredSupplierId = (Guid?)null,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("unknown_uom", payload.GetProperty("code").GetString());
    }

    [Fact]
    public async Task A_negative_cost_is_rejected_by_model_validation()
    {
        await SeedAsync();
        var client = ClientForRole("owner");

        var response = await client.PostAsJsonAsync("/api/ingredients", new
        {
            name = "Negative Cost Ingredient",
            category = "Test",
            uom = "kg",
            costPerUnit = -5m,
            lowStockThreshold = 1m,
            expiryAlertLeadDays = 7,
            preferredSupplierId = (Guid?)null,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task An_empty_ingredient_name_is_rejected_by_model_validation()
    {
        await SeedAsync();
        var client = ClientForRole("owner");

        var response = await client.PostAsJsonAsync("/api/ingredients", new
        {
            name = "",
            category = "Test",
            uom = "kg",
            costPerUnit = 1m,
            lowStockThreshold = 1m,
            expiryAlertLeadDays = 7,
            preferredSupplierId = (Guid?)null,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task A_zero_quantity_receipt_is_rejected()
    {
        await SeedAsync();
        var client = ClientForRole("storekeeper");

        var response = await client.PostAsJsonAsync("/api/movements/receive", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            supplierId = _factory.Seeded.SupplierId,
            locationId = _factory.Seeded.LocationId,
            quantity = 0m,
            uom = "kg",
            receivedDate = DateOnly.FromDateTime(DateTime.UtcNow),
            expiryDate = (DateOnly?)null,
            supplierLotNumber = (string?)null,
            costPerUnit = (decimal?)null,
            purchaseOrderId = (Guid?)null,
            purchaseOrderLineId = (Guid?)null,
            notes = (string?)null,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task An_unknown_waste_reason_is_rejected()
    {
        await SeedAsync();
        var client = ClientForRole("kitchen_staff");
        var batchId = await ReceiveAsync(ClientForRole("owner"));

        var response = await client.PostAsJsonAsync("/api/movements/waste", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            batchId,
            quantity = 1m,
            uom = "kg",
            reason = "Melted",
            dateTimeOccurred = (DateTime?)null,
            notes = (string?)null,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task A_short_adjustment_reason_is_rejected()
    {
        await SeedAsync();
        var client = ClientForRole("storekeeper");
        var batchId = await ReceiveAsync(ClientForRole("owner"));

        var response = await client.PostAsJsonAsync("/api/movements/adjust", new
        {
            ingredientId = _factory.Seeded.IngredientId,
            batchId,
            quantityDelta = -1m,
            uom = "kg",
            reason = "oops",
            notes = (string?)null,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task A_transfer_to_the_same_location_is_rejected()
    {
        await SeedAsync();
        var client = ClientForRole("storekeeper");
        var batchId = await ReceiveAsync(ClientForRole("owner"));

        var response = await client.PostAsJsonAsync("/api/movements/transfer", new
        {
            batchId,
            fromLocationId = _factory.Seeded.LocationId,
            toLocationId = _factory.Seeded.LocationId,
            quantity = 1m,
            uom = "kg",
            reason = (string?)null,
            notes = (string?)null,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    // ==================================================================
    // A missing subject is 404, not 500
    // ==================================================================

    [Fact]
    public async Task An_unknown_ingredient_id_returns_404()
    {
        await SeedAsync();
        var client = ClientForRole("owner");

        var response = await client.GetAsync($"/api/ingredients/{Guid.NewGuid()}");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
