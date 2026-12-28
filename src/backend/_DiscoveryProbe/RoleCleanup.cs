using System;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

namespace DiscoveryProbe;

/// <summary>
/// One-off cleanup for the roles a previous RoleProvisioningCheck run left
/// behind on the server.
///
/// The check creates the REAL production role names
/// (<c>smartserve_app</c>, <c>smartserve_reporting</c>,
/// <c>smartserve_migrator</c>, <c>smartserve_app_runtime</c>) so that it
/// tests the actual names that will be used in production. If it cannot
/// drop them afterwards, they linger — and a later run would see them and
/// skip, silently losing the verification.
///
/// This removes them. It refuses to touch anything else: only roles
/// matching those four exact names are dropped, and only after every
/// grant they hold has been revoked.
///
/// It is opt-in, because it DROPs server roles.
/// </summary>
internal static class RoleCleanup
{
    private static readonly string[] ManagedRoles =
    {
        "smartserve_app_runtime",
        "smartserve_reporting",
        "smartserve_migrator",
        "smartserve_app"
    };

    public static void Run()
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
            Console.WriteLine("    RoleCleanup: connection string not found");
            return;
        }

        var adminCs = new NpgsqlConnectionStringBuilder(cs) { Database = "postgres" }.ConnectionString;

        using var admin = new NpgsqlConnection(adminCs);
        admin.Open();

        // Which of the managed roles exist?
        var present = new System.Collections.Generic.List<string>();

        using (var cmd = new NpgsqlCommand(
            "SELECT rolname FROM pg_roles WHERE rolname = ANY(@names) ORDER BY rolname;",
            admin))
        {
            cmd.Parameters.AddWithValue("names", ManagedRoles);
            using var r = cmd.ExecuteReader();
            while (r.Read()) present.Add(r.GetString(0));
        }

        if (present.Count == 0)
        {
            Console.WriteLine("    RoleCleanup: no roles to remove");
            RestorePublicConnect(admin);
            return;
        }

        Console.WriteLine($"    RoleCleanup: removing {string.Join(", ", present)}");

        foreach (var role in present)
        {
            using (var revoke = new NpgsqlCommand($"REVOKE smartserve_app FROM {role};", admin))
            {
                try { revoke.ExecuteNonQuery(); } catch { /* not a member */ }
            }

            foreach (var database in new[] { "smartserve_auth", "smartserve_inventory" })
            {
                RevokeInDatabase(admin, adminCs, database, role);
            }

            using var drop = new NpgsqlCommand($"DROP ROLE IF EXISTS {role};", admin);
            try
            {
                drop.ExecuteNonQuery();
                Console.WriteLine($"      dropped {role}");
            }
            catch (PostgresException ex)
            {
                Console.WriteLine($"      (could not drop {role}: {ex.SqlState} {ex.Message})");
            }
        }

        // db/roles.sql revokes CONNECT from PUBLIC. On a developer machine
        // the databases are shared with other tools, so PUBLIC is restored
        // to the PostgreSQL default. A production deployment should NOT do
        // this — there the revoked CONNECT is the point.
        RestorePublicConnect(admin);
    }

    /// <summary>
    /// Restores PUBLIC's default CONNECT on the databases. Opt-in, because
    /// in production the revoked CONNECT is deliberate.
    /// </summary>
    private static void RestorePublicConnect(NpgsqlConnection admin)
    {
        if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_RESTORE_PUBLIC_CONNECT") != "1")
            return;

        foreach (var database in new[] { "smartserve_auth", "smartserve_inventory" })
        {
            using var grant = new NpgsqlCommand(
                $"GRANT CONNECT, TEMPORARY ON DATABASE \"{database}\" TO PUBLIC;", admin);
            try { grant.ExecuteNonQuery(); } catch { }
        }

        Console.WriteLine("    restored PUBLIC CONNECT on the databases (development default)");
    }

    private static void RevokeInDatabase(
        NpgsqlConnection admin, string adminCs, string database, string role)
    {
        using (var revoke = new NpgsqlCommand(
            $"REVOKE ALL ON DATABASE \"{database}\" FROM {role};", admin))
        {
            try { revoke.ExecuteNonQuery(); } catch { }
        }

        var cs = new NpgsqlConnectionStringBuilder(adminCs)
        {
            Database = database
        }.ConnectionString;

        using var conn = new NpgsqlConnection(cs);
        conn.Open();

        foreach (var stmt in new[]
                 {
                     $"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {role};",
                     $"REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM {role};",
                     $"REVOKE ALL ON SCHEMA public FROM {role};",
                     $"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM {role};",
                     $"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM {role};"
                 })
        {
            using var cmd = new NpgsqlCommand(stmt, conn);
            try { cmd.ExecuteNonQuery(); } catch { }
        }
    }
}
