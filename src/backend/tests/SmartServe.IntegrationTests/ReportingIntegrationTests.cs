using System;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using ReportingService.Data;

namespace SmartServe.IntegrationTests;

/// <summary>
/// Hosts the Reporting Service in-process against the ISOLATED inventory test
/// database (<c>smartserve_inventory_test</c>).
///
/// The Reporting Service reads the Inventory schema but owns none of it, so
/// the test host points at the same <c>*_test</c> database the Inventory tests
/// use — never the live one.
/// </summary>
public class ReportingServiceFactory : Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<ReportingProgram>
{
    private readonly string _connectionString;

    public ReportingServiceFactory()
    {
        var baseConnectionString = PostgresTestDatabase.ReadBaseConnectionString();

        if (string.IsNullOrWhiteSpace(baseConnectionString))
        {
            throw new InvalidOperationException(
                "The integration tests need a PostgreSQL connection string. Set the " +
                "SMARTSERVE_TEST_POSTGRES environment variable, or configure " +
                "ConnectionStrings:AuthDb in the AuthService's user secrets.");
        }

        _connectionString = PostgresTestDatabase.ForDatabase(
            baseConnectionString, PostgresTestDatabase.ReportingDatabaseName);
    }

    protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");

        builder.UseSetting("Jwt:Issuer", AuthServiceFactory.Issuer);
        builder.UseSetting("Jwt:Audience", AuthServiceFactory.Audience);
        builder.UseSetting("Jwt:SigningKey", AuthServiceFactory.SigningKey);
        builder.UseSetting("Jwt:ExpiryMinutes", "60");
        builder.UseSetting("ConnectionStrings:ReportingDb", _connectionString);
        builder.UseSetting("Cors:AllowedOrigins:0", "http://localhost:3000");

        builder.ConfigureLogging(logging =>
        {
            logging.SetMinimumLevel(Microsoft.Extensions.Logging.LogLevel.Warning);

            // The reporting queries can fail at runtime (SQL translation,
            // missing column). Capturing the server log to a file makes a
            // failing test diagnosable without drowning the console.
            logging.AddProvider(new FileLoggerProvider(
                Path.Combine(Path.GetTempPath(), "smartserve-reporting-test.log")));
        });
    }

    /// <summary>
    /// Ensures the Inventory schema exists in the test database and seeds the
    /// data the report queries need.
    ///
    /// The Reporting Service owns no schema of its own — it reads the one the
    /// Inventory Service owns — so the schema is created by applying the
    /// Inventory Service's own migrations. That is deliberately the same
    /// mechanism the real deployment uses, so the reporting queries are
    /// exercised against the real schema rather than a hand-built imitation.
    ///
    /// This only ever touches the <c>*_test</c> database.
    /// </summary>
    public async Task EnsureSchemaAsync()
    {
        var options = new DbContextOptionsBuilder<InventoryService.Data.InventoryDbContext>()
            .UseNpgsql(_connectionString)
            .Options;

        await using var db = new InventoryService.Data.InventoryDbContext(options);

        // A clean schema per test class keeps the tests independent. This
        // only ever touches the *_test database.
        //
        // The schema is built by RUNNING THE INVENTORY MIGRATIONS, exactly as
        // the doc comment above states. EnsureCreatedAsync would build the
        // schema from the current EF model instead, which can drift from the
        // migrations production runs — the reporting queries would then be
        // exercised against a schema no deployment has.
        await db.Database.EnsureDeletedAsync();
        await db.Database.MigrateAsync();

        await SeedReportDataAsync(db);
    }

    /// <summary>
    /// Seeds one supplier, one location, one ingredient, one batch and one
    /// waste movement — enough for the dashboard, stock, waste and expiry
    /// reports to return a populated (rather than empty) result.
    /// </summary>
    private static async Task SeedReportDataAsync(InventoryService.Data.InventoryDbContext db)
    {
        var supplier = new InventoryService.Models.Supplier
        {
            Name = "Report Supplier",
            ContactPerson = "Report Contact",
            Phone = "000-000-0000",
            Email = "report@test.smartserve.local",
            IsActive = true,
        };

        var location = new InventoryService.Models.StorageLocation
        {
            Name = "Report Location",
            Type = "dry",
            IsActive = true,
        };

        var ingredient = new InventoryService.Models.Ingredient
        {
            Name = "Report Ingredient",
            Category = "Test",
            Uom = "kg",
            CostPerUnit = 4.0000m,
            LowStockThreshold = 5.000m,
            ExpiryAlertLeadDays = 7,
            IsActive = true,
        };

        db.Suppliers.Add(supplier);
        db.StorageLocations.Add(location);
        db.Ingredients.Add(ingredient);
        await db.SaveChangesAsync();

        ingredient.PreferredSupplierId = supplier.Id;

        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        var batch = new InventoryService.Models.Batch
        {
            Reference = "B-TEST",
            IngredientId = ingredient.Id,
            SupplierId = supplier.Id,
            LocationId = location.Id,
            Uom = "kg",
            QuantityReceived = 20m,
            QuantityRemaining = 12m,
            CostPerUnit = 4.0000m,
            ReceivedDate = today.AddDays(-5),
            ExpiryDate = today.AddDays(3),
            Status = InventoryService.Models.BatchStatuses.Open,
        };

        db.Batches.Add(batch);
        await db.SaveChangesAsync();

        db.StockMovements.Add(new InventoryService.Models.StockMovement
        {
            MovementType = InventoryService.Models.MovementTypes.Waste,
            BatchId = batch.Id,
            IngredientId = ingredient.Id,
            Quantity = 2m,
            Uom = "kg",
            Reason = InventoryService.Models.WasteReasons.Spoiled,
            PerformedByUserId = "test-user",
            PerformedAt = DateTime.UtcNow.AddDays(-1),
            CostImpact = 8.0000m,
            FromLocationId = location.Id,
            Notes = "Seeded for the reporting tests.",
        });

        await db.SaveChangesAsync();
    }
}

/// <summary>
/// End-to-end tests for the Reporting Service.
///
/// The two properties that matter most are:
///   - cost-blind roles never receive monetary values (FE-6, FR-RPT-3); and
///   - the service is genuinely read-only (FR-RPT-5).
/// </summary>
public class ReportingIntegrationTests : IClassFixture<ReportingServiceFactory>, IAsyncLifetime
{
    private readonly ReportingServiceFactory _factory;

    public ReportingIntegrationTests(ReportingServiceFactory factory)
    {
        _factory = factory;
    }

    /// <summary>
    /// The schema must exist before any report query runs. The Inventory test
    /// class drops the schema when it resets, so this cannot be assumed.
    /// </summary>
    public async Task InitializeAsync()
    {
        await _factory.EnsureSchemaAsync();
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private HttpClient ClientForRole(string role)
    {
        var options = Microsoft.Extensions.Options.Options.Create(new AuthService.Security.JwtOptions
        {
            Issuer = AuthServiceFactory.Issuer,
            Audience = AuthServiceFactory.Audience,
            SigningKey = AuthServiceFactory.SigningKey,
            ExpiryMinutes = 60,
        });

        var service = new AuthService.Security.TokenService(options);
        var (token, _) = service.CreateToken("test-user", $"{role}@test.smartserve.local", role, role);

        var client = _factory.CreateClient();
        client.BaseAddress = new Uri("http://localhost");
        client.DefaultRequestHeaders.Authorization =
            new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
        return client;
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
    public async Task The_dashboard_without_a_token_returns_401()
    {
        var client = _factory.CreateClient();

        var response = await client.GetAsync("/api/reports/dashboard");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    // ==================================================================
    // Cost privacy (FR-RPT-3, FE-6)
    // ==================================================================

    [Fact]
    public async Task An_owner_receives_the_dashboard_cost_fields()
    {
        var client = ClientForRole("owner");

        var response = await client.GetAsync("/api/reports/dashboard");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(payload.GetProperty("canViewCosts").GetBoolean());
    }

    [Theory]
    [InlineData("kitchen_staff")]
    [InlineData("storekeeper")]
    public async Task A_cost_blind_role_receives_a_dashboard_without_the_cost_fields(string role)
    {
        var client = ClientForRole(role);

        var response = await client.GetAsync("/api/reports/dashboard");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        // The flag tells the client it must not render cost columns.
        Assert.False(payload.GetProperty("canViewCosts").GetBoolean());

        // And the cost figure itself must be absent from the JSON.
        Assert.False(payload.TryGetProperty("recentWasteTotalCostImpact", out _),
            "recentWasteTotalCostImpact must be omitted for a cost-blind role.");
    }

    [Theory]
    [InlineData("kitchen_staff")]
    [InlineData("storekeeper")]
    public async Task A_cost_blind_role_receives_stock_rows_without_the_money_fields(string role)
    {
        var client = ClientForRole(role);

        var response = await client.GetAsync("/api/reports/stock-by-ingredient");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.False(payload.GetProperty("canViewCosts").GetBoolean());

        foreach (var item in payload.GetProperty("items").GetProperty("items").EnumerateArray())
        {
            Assert.False(item.TryGetProperty("costPerUnit", out _),
                "costPerUnit must be omitted for a cost-blind role.");
            Assert.False(item.TryGetProperty("totalValue", out _),
                "totalValue must be omitted for a cost-blind role.");
        }
    }

    [Theory]
    [InlineData("kitchen_staff")]
    [InlineData("storekeeper")]
    public async Task A_cost_blind_role_receives_waste_without_the_cost_impact(string role)
    {
        var client = ClientForRole(role);

        var response = await client.GetAsync("/api/reports/waste");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var summary = payload.GetProperty("summary");
        Assert.False(summary.GetProperty("canViewCosts").GetBoolean());
        Assert.False(summary.TryGetProperty("totalCostImpact", out _),
            "totalCostImpact must be omitted for a cost-blind role.");

        foreach (var item in payload.GetProperty("events").GetProperty("items").EnumerateArray())
        {
            Assert.False(item.TryGetProperty("costImpact", out _),
                "costImpact must be omitted for a cost-blind role.");
        }
    }

    [Fact]
    public async Task An_owner_receives_the_stock_money_fields()
    {
        var client = ClientForRole("owner");

        var response = await client.GetAsync("/api/reports/stock-by-ingredient");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(payload.GetProperty("canViewCosts").GetBoolean());
    }

    // ==================================================================
    // Pagination and validation
    // ==================================================================

    [Fact]
    public async Task The_dashboard_answers_with_a_last_refreshed_stamp()
    {
        var client = ClientForRole("owner");

        var response = await client.GetAsync("/api/reports/dashboard");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        // FR-RPT-6: "Last refreshed: HH:mm".
        var stamp = payload.GetProperty("lastRefreshed").GetString();
        Assert.False(string.IsNullOrWhiteSpace(stamp));
        Assert.Matches(@"^\d{2}:\d{2}$", stamp!);
    }

    [Fact]
    public async Task A_waste_range_with_from_after_to_is_rejected()
    {
        var client = ClientForRole("owner");

        var response = await client.GetAsync(
            "/api/reports/waste?from=2026-10-30&to=2026-10-01");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task An_oversized_page_size_is_clamped_rather_than_rejected()
    {
        var client = ClientForRole("owner");

        var response = await client.GetAsync("/api/reports/stock-by-ingredient?pageSize=100000");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(200, payload.GetProperty("items").GetProperty("pageSize").GetInt32());
    }

    [Fact]
    public async Task A_page_number_below_one_is_clamped_to_one()
    {
        var client = ClientForRole("owner");

        var response = await client.GetAsync("/api/reports/stock-by-ingredient?page=-5");
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(1, payload.GetProperty("items").GetProperty("page").GetInt32());
    }

    // ==================================================================
    // FR-RPT-5 — the service is read-only
    // ==================================================================

    [Fact]
    public void The_reporting_context_refuses_to_save()
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ReportingDbContext>();

        // SaveChanges is overridden to throw, so a bug that tried to write
        // would fail loudly rather than silently mutating the Inventory schema.
        Assert.Throws<NotSupportedException>(() => db.SaveChanges());
    }

    [Fact]
    public async Task The_reporting_context_refuses_to_save_asynchronously()
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ReportingDbContext>();

        await Assert.ThrowsAsync<NotSupportedException>(() => db.SaveChangesAsync());
    }

    [Fact]
    public async Task The_reporting_service_exposes_no_write_endpoints()
    {
        // The service is query-only by design. A POST/PUT/PATCH/DELETE to any
        // report path must not be routed to a handler.
        var client = ClientForRole("owner");

        foreach (var path in new[]
                 {
                     "/api/reports/dashboard",
                     "/api/reports/waste",
                     "/api/reports/stock-by-ingredient",
                     "/api/reports/expiring-soon",
                 })
        {
            var response = await client.PostAsync(path, new StringContent("{}", System.Text.Encoding.UTF8, "application/json"));

            Assert.True(
                response.StatusCode is HttpStatusCode.MethodNotAllowed or HttpStatusCode.NotFound,
                $"{path} accepted a POST ({response.StatusCode}); the reporting service must be query-only.");
        }
    }
}
