using System;
using System.Threading.Tasks;
using Npgsql;

namespace DiscoveryProbe;

/// <summary>
/// Creates the ISOLATED test databases the integration test suite runs against.
///
/// These are deliberately different databases from the live ones
/// (<c>smartserve_auth</c> and <c>smartserve_inventory</c>). Nothing in this
/// file reads, writes, migrates or drops a live database — it only ever
/// connects to the <c>postgres</c> maintenance database and issues
/// <c>CREATE DATABASE</c> for names that end in <c>_test</c>.
///
/// The integration tests are deliberately run against PostgreSQL rather than
/// an in-memory provider, because the Inventory Service uses
/// <c>SELECT ... FOR UPDATE</c> to lock batches and purchase orders
/// (FR-MOV-6, FR-PO-3). That row-level locking is a real correctness
/// property and a different engine would silently not exercise it.
/// </summary>
public static class TestDatabaseProvisioner
{
    /// <summary>The databases the integration tests need.</summary>
    public static readonly string[] TestDatabaseNames =
    {
        "smartserve_auth_test",
        "smartserve_inventory_test",
        "smartserve_reporting_test",
    };

    /// <summary>
    /// Creates any missing test database. Idempotent — an existing test
    /// database is left untouched.
    /// </summary>
    /// <param name="maintenanceConnectionString">
    /// A connection string pointing at the <c>postgres</c> maintenance
    /// database on the same server.
    /// </param>
    public static async Task EnsureCreatedAsync(string maintenanceConnectionString)
    {
        await using var connection = new NpgsqlConnection(maintenanceConnectionString);
        await connection.OpenAsync();

        foreach (var name in TestDatabaseNames)
        {
            // Refuse to touch anything that is not clearly a test database.
            // This guard is the last line of defence against a mistyped name
            // turning into a destructive action against live data.
            if (!name.EndsWith("_test", StringComparison.Ordinal))
            {
                throw new InvalidOperationException(
                    $"Refusing to provision '{name}': only names ending in '_test' are allowed.");
            }

            var exists = await ExistsAsync(connection, name);

            if (exists)
            {
                Console.WriteLine($"  {name,-32}: already present (left untouched)");
                continue;
            }

            await using var command = connection.CreateCommand();
            command.CommandText = $"CREATE DATABASE \"{name}\"";
            await command.ExecuteNonQueryAsync();

            Console.WriteLine($"  {name,-32}: created");
        }
    }

    private static async Task<bool> ExistsAsync(NpgsqlConnection connection, string databaseName)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = @name);";
        command.Parameters.AddWithValue("name", databaseName);

        return (bool)(await command.ExecuteScalarAsync())!;
    }
}
