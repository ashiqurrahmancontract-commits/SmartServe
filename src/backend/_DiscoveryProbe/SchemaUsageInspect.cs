using System;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

namespace DiscoveryProbe;

/// <summary>
/// READ-ONLY inspection of who holds USAGE on the public schema, and who
/// may CONNECT to each database.
///
/// This exists because the role-provisioning check revokes and re-grants
/// privileges on the real databases, and the residue of that has to be
/// visible rather than assumed away.
/// </summary>
internal static class SchemaUsageInspect
{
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
            Console.WriteLine("    SchemaUsageInspect: connection string not found");
            return;
        }

        var adminCs = new NpgsqlConnectionStringBuilder(cs) { Database = "postgres" }.ConnectionString;

        foreach (var database in new[] { "smartserve_auth", "smartserve_inventory" })
        {
            var target = new NpgsqlConnectionStringBuilder(adminCs) { Database = database }.ConnectionString;

            Console.WriteLine($"    --- {database} ---");

            using var conn = new NpgsqlConnection(target);
            conn.Open();

            using (var cmd = new NpgsqlCommand(
                """
                SELECT grantee,
                       string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
                  FROM information_schema.usage_privileges
                 WHERE object_schema = 'public'
                 GROUP BY grantee
                 ORDER BY grantee;
                """, conn))
            using (var r = cmd.ExecuteReader())
            {
                while (r.Read())
                    Console.WriteLine($"      schema USAGE -> {r.GetString(0)}: {r.GetString(1)}");
            }

            using (var cmd = new NpgsqlCommand(
                """
                SELECT datname,
                       datacl::text
                  FROM pg_database
                 WHERE datname IN ('smartserve_auth', 'smartserve_inventory')
                 ORDER BY datname;
                """, conn))
            using (var r = cmd.ExecuteReader())
            {
                while (r.Read())
                    Console.WriteLine($"      datacl {r.GetString(0)}: {r.GetString(1)}");
            }
        }
    }
}
