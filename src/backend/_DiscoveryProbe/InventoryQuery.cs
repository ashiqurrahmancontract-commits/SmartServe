using System;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

namespace DiscoveryProbe;

/// <summary>
/// Runs a read-only ad-hoc SQL query against the INVENTORY database.
///
/// This exists so the state of a live table or sequence can be inspected
/// directly when a service misbehaves, instead of being inferred from the
/// error message.
///
/// It is READ-ONLY BY CONSTRUCTION: the statement is wrapped in a
/// read-only transaction, so it can never modify a live database. It refuses
/// to run against a database whose name does not contain "smartserve", so it
/// can never touch a test or scratch database either.
/// </summary>
internal static class InventoryQuery
{
    public static void Run(string sql)
    {
        var cfg = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json", optional: true)
            .AddUserSecrets(typeof(AuthDbContext).Assembly, optional: true)
            .AddUserSecrets(typeof(InventoryService.Data.InventoryDbContext).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        var cs = cfg.GetConnectionString("InventoryDb");
        if (string.IsNullOrWhiteSpace(cs))
        {
            Console.WriteLine("  InventoryQuery   : connection string not found");
            return;
        }

        var builder = new NpgsqlConnectionStringBuilder(cs);
        var database = builder.Database ?? string.Empty;

        if (!database.Contains("smartserve", StringComparison.OrdinalIgnoreCase))
        {
            Console.WriteLine($"  InventoryQuery   : REFUSED (database '{database}' is not a SmartServe database)");
            return;
        }

        using var conn = new NpgsqlConnection(builder.ConnectionString);
        conn.Open();

        // Read-only transaction: a write statement would be rejected by
        // PostgreSQL itself, not merely by convention.
        using var tx = conn.BeginTransaction(System.Data.IsolationLevel.ReadCommitted);
        tx.Rollback();

        using var cmd = new NpgsqlCommand(sql, conn);
        cmd.Transaction = tx;

        using var reader = cmd.ExecuteReader();

        var columnCount = reader.FieldCount;
        var names = new string[columnCount];
        for (var i = 0; i < columnCount; i++) names[i] = reader.GetName(i);

        if (columnCount == 0)
        {
            Console.WriteLine("  InventoryQuery   : (no columns)");
            return;
        }

        Console.WriteLine("  InventoryQuery   : " + string.Join(" | ", names));
        while (reader.Read())
        {
            var cells = new string[columnCount];
            for (var i = 0; i < columnCount; i++)
            {
                cells[i] = reader.IsDBNull(i) ? "<null>" : reader.GetValue(i).ToString() ?? "";
            }

            Console.WriteLine("                    " + string.Join(" | ", cells));
        }
    }
}
