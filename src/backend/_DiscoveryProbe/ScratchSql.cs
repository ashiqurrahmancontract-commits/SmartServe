using System;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

/// <summary>
/// Runs an ad-hoc SQL statement against the SCRATCH probe database.
///
/// This exists so a migration can be rehearsed statement by statement
/// against a throwaway database while the exact PostgreSQL behaviour (name
/// folding, sequence creation, error codes) is observed directly, instead of
/// being inferred.
///
/// It refuses to run against a database whose name does not end in
/// "_probe", so it can never touch a live SmartServe database.
/// </summary>
internal static class ScratchSql
{
    public static void Run(string sql)
    {
        var cfg = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json", optional: true)
            .AddUserSecrets(typeof(AuthDbContext).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        var cs = cfg.GetConnectionString("AuthDb");
        if (string.IsNullOrWhiteSpace(cs))
        {
            Console.WriteLine("  ScratchSql       : connection string not found");
            return;
        }

        var builder = new NpgsqlConnectionStringBuilder(cs);
        var database = builder.Database ?? string.Empty;

        // Hard guard. The scratch helper only ever touches a database whose
        // name ends in "_probe".
        if (!database.EndsWith("_probe", StringComparison.Ordinal))
        {
            Console.WriteLine($"  ScratchSql       : REFUSED (database '{database}' is not a scratch probe database)");
            return;
        }

        builder.Database = "postgres";
        using var admin = new NpgsqlConnection(builder.ConnectionString);
        admin.Open();

        // The scratch database is created if absent but NOT dropped: the
        // read-only probes above hold open connections to it, and dropping a
        // database that other sessions are using terminates those sessions.
        using (var exists = new NpgsqlCommand(
            $"SELECT 1 FROM pg_database WHERE datname = '{database}';", admin))
        {
            if (exists.ExecuteScalar() is null)
            {
                using var create = new NpgsqlCommand($"CREATE DATABASE \"{database}\";", admin);
                create.ExecuteNonQuery();
            }
        }

        builder.Database = database;
        using var conn = new NpgsqlConnection(builder.ConnectionString);
        conn.Open();

        using var cmd = new NpgsqlCommand(sql, conn);
        using var reader = cmd.ExecuteReader();

        var columnCount = reader.FieldCount;
        var names = new string[columnCount];
        for (var i = 0; i < columnCount; i++) names[i] = reader.GetName(i);

        if (columnCount == 0)
        {
            Console.WriteLine($"  ScratchSql       : {reader.RecordsAffected} row(s) affected");
            return;
        }

        Console.WriteLine("  ScratchSql       : " + string.Join(" | ", names));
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
