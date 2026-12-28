using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using InventoryService.Data;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace SmartServe.IntegrationTests;

/// <summary>
/// Hosts the Inventory Service in-process against an ISOLATED PostgreSQL test
/// database (<c>smartserve_inventory_test</c>).
///
/// PostgreSQL rather than an in-memory provider: the Inventory Service uses
/// <c>SELECT ... FOR UPDATE</c> to lock batches and purchase orders
/// (FR-MOV-6, FR-PO-3), and that row-level locking is a real correctness
/// property which another engine would silently not exercise.
///
/// ONE DATABASE PER TEST CLASS
/// ----------------------------
/// <see cref="SeedAsync"/> drops the schema and rebuilds it, so two test
/// classes sharing one database would destroy each other's schema mid-run —
/// one class's <c>EnsureDeletedAsync</c> lands while the other is querying,
/// and the other fails with "relation \"Ingredients\" does not exist".
///
/// The same hazard already applies to the Reporting tests, which is why they
/// have their own database (see <see cref="PostgresTestDatabase"/>). A second
/// Inventory test class therefore gets its own database too, supplied through
/// the <see cref="InventoryServiceFactory(string)"/> constructor. xUnit's
/// <c>IClassFixture&lt;T&gt;</c> requires a parameterless constructor, so the
/// dedicated-database variant is exposed as a separate factory type.
/// </summary>
public class InventoryServiceFactory : WebApplicationFactory<InventoryProgram>
{
    /// <summary>The connection string pointing at the isolated test database.</summary>
    private readonly string _connectionString;

    /// <summary>Guards the one-time seed so concurrent tests do not race.</summary>
    private int _seeded;

    /// <summary>Completes once the seed has finished.</summary>
    private readonly TaskCompletionSource _seedCompletion =
        new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>
    /// The database this factory uses. Defaults to the shared Inventory test
    /// database.
    /// </summary>
    protected virtual string DatabaseName => PostgresTestDatabase.InventoryDatabaseName;

    public InventoryServiceFactory()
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
            baseConnectionString, DatabaseName);
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");

        // `UseSetting` writes into the HOST configuration, which is built
        // before Program.cs reads builder.Configuration — the ordering the
        // service needs.
        builder.UseSetting("Jwt:Issuer", AuthServiceFactory.Issuer);
        builder.UseSetting("Jwt:Audience", AuthServiceFactory.Audience);
        builder.UseSetting("Jwt:SigningKey", AuthServiceFactory.SigningKey);
        builder.UseSetting("Jwt:ExpiryMinutes", "60");
        builder.UseSetting("ConnectionStrings:InventoryDb", _connectionString);
        builder.UseSetting("Cors:AllowedOrigins:0", "http://localhost:3000");

        builder.ConfigureLogging(logging =>
        {
            logging.SetMinimumLevel(LogLevel.Warning);

            // Capturing the server log to a file makes a failing test
            // diagnosable: the API returns a generic 500 by design, so the
            // underlying exception only exists in the server's log.
            logging.AddProvider(new FileLoggerProvider(
                Path.Combine(Path.GetTempPath(), "smartserve-inventory-test.log")));
        });
    }

    /// <summary>
    /// Resets the test database schema and seeds the master data the movement
    /// tests need: one supplier, one location and one ingredient.
    /// </summary>
    public async Task SeedAsync()
    {
        if (Interlocked.Exchange(ref _seeded, 1) == 1)
        {
            await _seedCompletion.Task;
            return;
        }

        try
        {
            using var scope = Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();

            // A clean schema per test class keeps the tests independent. This
            // only ever touches the *_test database.
            //
            // The schema is built by RUNNING THE MIGRATIONS, not by
            // EnsureCreatedAsync(). EnsureCreatedAsync builds the schema from
            // the current EF model, which can drift from the migrations that
            // production actually runs — so the tests would validate a schema
            // that no deployment has. Applying the real migrations keeps the
            // test schema identical to the production schema.
            await db.Database.EnsureDeletedAsync();
            await db.Database.MigrateAsync();

            var supplier = new InventoryService.Models.Supplier
            {
                Name = "Test Supplier",
                ContactPerson = "Test Contact",
                Phone = "000-000-0000",
                Email = "supplier@test.smartserve.local",
                IsActive = true,
            };

            var location = new InventoryService.Models.StorageLocation
            {
                Name = "Test Location",
                Type = "dry",
                IsActive = true,
            };

            var ingredient = new InventoryService.Models.Ingredient
            {
                Name = "Test Ingredient",
                Category = "Test",
                Uom = "kg",
                CostPerUnit = 2.5000m,
                LowStockThreshold = 5.000m,
                ExpiryAlertLeadDays = 7,
                IsActive = true,
            };

            db.Suppliers.Add(supplier);
            db.StorageLocations.Add(location);
            db.Ingredients.Add(ingredient);
            await db.SaveChangesAsync();

            ingredient.PreferredSupplierId = supplier.Id;
            await db.SaveChangesAsync();

            Seeded.SupplierId = supplier.Id;
            Seeded.LocationId = location.Id;
            Seeded.IngredientId = ingredient.Id;
        }
        finally
        {
            _seedCompletion.SetResult();
        }
    }

    /// <summary>
    /// The ids of the seeded master data.
    ///
    /// These are INSTANCE members, not static. They were static before, which
    /// meant a second test class with its own factory would overwrite the
    /// first class's ids — and the first class would then query a supplier,
    /// location and ingredient belonging to a schema that no longer existed.
    /// </summary>
    public sealed class SeededMasterData
    {
        public Guid SupplierId { get; set; }
        public Guid LocationId { get; set; }
        public Guid IngredientId { get; set; }
    }

    /// <summary>The ids of the master data THIS factory seeded.</summary>
    public SeededMasterData Seeded { get; } = new();
}

/// <summary>
/// Mints tokens for the Inventory host. The host accepts the same signing key
/// as the Auth host, so a token issued by the Auth Service is valid here too —
/// which is exactly how the real deployment works.
/// </summary>
public static class TestTokens
{
    public static HttpClient ClientForRole(
        WebApplicationFactory<InventoryProgram> factory,
        string role,
        string userId = "test-user")
    {
        var options = Microsoft.Extensions.Options.Options.Create(new AuthService.Security.JwtOptions
        {
            Issuer = AuthServiceFactory.Issuer,
            Audience = AuthServiceFactory.Audience,
            SigningKey = AuthServiceFactory.SigningKey,
            ExpiryMinutes = 60,
        });

        var service = new AuthService.Security.TokenService(options);
        var (token, _) = service.CreateToken(userId, $"{role}@test.smartserve.local", role, role);

        var client = factory.CreateClient();
        client.BaseAddress = new Uri("http://localhost");
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }
}

/// <summary>
/// An Inventory Service host with its OWN database, for the purchase-order
/// numbering tests.
///
/// The numbering tests are a second Inventory test class, and each class drops
/// and rebuilds the schema when it seeds. Sharing the Inventory test database
/// would mean one class's reset lands while the other is querying — which is
/// exactly the failure this class avoids by taking a separate database.
///
/// See <see cref="PostgresTestDatabase.PurchaseOrderTestDatabaseName"/>.
/// </summary>
public class PurchaseOrderInventoryServiceFactory : InventoryServiceFactory
{
    /// <inheritdoc />
    protected override string DatabaseName =>
        PostgresTestDatabase.PurchaseOrderTestDatabaseName;
}
