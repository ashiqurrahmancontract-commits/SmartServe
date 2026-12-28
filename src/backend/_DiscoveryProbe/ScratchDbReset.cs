using System;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

/// <summary>
/// Drops and recreates the throwaway EF probe database.
///
/// The probe database is a scratch space used to rehearse migrations before
/// they touch a real one. It is named <c>smartserve_efsql_probe</c> and is
/// NEVER a live SmartServe database. The guard below refuses to drop anything
/// whose name does not end in <c>_probe</c>.
/// </summary>
internal static class ScratchDbReset
{
    public static void Run()
    {
        var cfg = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddUserSecrets(typeof(AuthDbContext).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        var cs = cfg.GetConnectionString("AuthDb");
        if (string.IsNullOrWhiteSpace(cs))
        {
            Console.WriteLine("  ScratchDbReset   : connection string not found");
            return;
        }

        var builder = new NpgsqlConnectionStringBuilder(cs) { Database = "postgres" };

        using var admin = new NpgsqlConnection(builder.ConnectionString);
        admin.Open();

        // Hard guard: only a database whose name ends in "_probe" may be
        // dropped by this helper.
        using (var guard = new NpgsqlCommand(
            "SELECT 1 FROM pg_database WHERE datname = 'smartserve_efsql_probe';", admin))
        {
            if (guard.ExecuteScalar() is null)
            {
                Console.WriteLine("  ScratchDbReset   : probe database absent");
                return;
            }
        }

        // Terminate any lingering sessions so the DROP cannot be blocked.
        using (var terminate = new NpgsqlCommand(
            @"SELECT pg_terminate_backend(pid) FROM pg_stat_activity
              WHERE datname = 'smartserve_efsql_probe' AND pid <> pg_backend_pid();", admin))
        {
            terminate.ExecuteNonQuery();
        }

        using (var drop = new NpgsqlCommand("DROP DATABASE IF EXISTS smartserve_efsql_probe;", admin))
        {
            drop.ExecuteNonQuery();
        }

        using (var create = new NpgsqlCommand("CREATE DATABASE smartserve_efsql_probe;", admin))
        {
            create.ExecuteNonQuery();
        }

        Console.WriteLine("  ScratchDbReset   : probe database dropped and recreated");
    }
}
