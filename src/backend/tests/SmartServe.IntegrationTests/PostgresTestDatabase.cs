using Microsoft.Extensions.Configuration;
using Npgsql;

namespace SmartServe.IntegrationTests;

/// <summary>
/// Resolves the connection string for the ISOLATED PostgreSQL test databases.
///
/// The integration tests run against real PostgreSQL rather than an in-memory
/// provider for two reasons:
///   - the Inventory Service uses <c>SELECT ... FOR UPDATE</c> to lock batches
///     and purchase orders (FR-MOV-6, FR-PO-3). Row-level locking is a real
///     correctness property and a different engine would silently not exercise
///     it;
///   - numeric precision, <c>dateonly</c> mapping and the deferrable foreign
///     key behave differently on other engines, and the migrations are written
///     for PostgreSQL.
///
/// The tests therefore run against databases whose names end in
/// <c>_test</c>. The live databases (<c>smartserve_auth</c> and
/// <c>smartserve_inventory</c>) are never opened by any test.
///
/// The base connection string is read from user secrets
/// (<c>ConnectionStrings:AuthDb</c>) so no credential is committed, and only
/// the database NAME is swapped. The server, port and credentials are the
/// developer's own.
/// </summary>
public static class PostgresTestDatabase
{
    /// <summary>The Auth test database.</summary>
    public const string AuthDatabaseName = "smartserve_auth_test";

    /// <summary>The Inventory test database.</summary>
    public const string InventoryDatabaseName = "smartserve_inventory_test";

    /// <summary>
    /// The Reporting test database.
    ///
    /// The Reporting Service reads the Inventory schema but owns none of it, so
    /// its tests could share the Inventory test database. They deliberately do
    /// NOT: the Inventory test class drops and recreates its schema while the
    /// Reporting tests run, and two test classes resetting the same database
    /// concurrently is a race. A separate database removes the contention
    /// entirely, and the Reporting tests create the schema they read from the
    /// Inventory Service's own migrations.
    /// </summary>
    public const string ReportingDatabaseName = "smartserve_reporting_test";

    /// <summary>
    /// The Purchase Order numbering test database.
    ///
    /// The purchase-order numbering tests need their own database for the same
    /// reason the Reporting tests do: each test class drops and rebuilds the
    /// schema when it seeds, so two classes sharing a database would destroy
    /// each other's schema mid-run.
    /// </summary>
    public const string PurchaseOrderTestDatabaseName = "smartserve_inventory_po_test";

    /// <summary>
    /// Reads the developer's base connection string and points it at the named
    /// test database.
    /// </summary>
    /// <param name="baseConnectionString">
    /// The live connection string (from user secrets). Only the database name
    /// is replaced.
    /// </param>
    /// <param name="databaseName">The test database to target.</param>
    public static string ForDatabase(string baseConnectionString, string databaseName)
    {
        if (string.IsNullOrWhiteSpace(baseConnectionString))
        {
            throw new InvalidOperationException(
                "No base connection string is available. The integration tests need " +
                "ConnectionStrings:AuthDb (or ConnectionStrings:InventoryDb) from user secrets " +
                "so they can reach the local PostgreSQL server and create the *_test databases.");
        }

        var builder = new NpgsqlConnectionStringBuilder(baseConnectionString)
        {
            Database = databaseName,
        };

        return builder.ConnectionString;
    }

    /// <summary>
    /// Reads a connection string from the AuthService's user secrets, falling
    /// back to the environment so the tests can run in CI.
    /// </summary>
    public static string? ReadBaseConnectionString()
    {
        var fromEnvironment =
            Environment.GetEnvironmentVariable("SMARTSERVE_TEST_POSTGRES") ??
            Environment.GetEnvironmentVariable("ConnectionStrings__AuthDb");

        if (!string.IsNullOrWhiteSpace(fromEnvironment))
        {
            return fromEnvironment;
        }

        // The official user-secrets provider is used rather than reading the
        // secrets file directly: it resolves the per-project UserSecretsId and
        // the per-OS storage location, so no path is hard-coded here.
        var configuration = new Microsoft.Extensions.Configuration.ConfigurationBuilder()
            .AddUserSecrets(typeof(AuthService.Models.ApplicationUser).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        return configuration["ConnectionStrings:AuthDb"];
    }
}
