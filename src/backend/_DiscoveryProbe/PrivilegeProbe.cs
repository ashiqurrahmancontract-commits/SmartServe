using System;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

/// <summary>
/// READ-ONLY inspection of the privileges the current database role holds.
///
/// This is what the Phase 4 "database permissions" review is based on. It
/// reports, for each database, which privileges the connecting role has on
/// the tables — so an over-broad grant (for example an application role that
/// can DROP tables) is visible before it becomes a problem.
///
/// It never writes and never reads application data.
/// </summary>
internal static class PrivilegeProbe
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
            Console.WriteLine("  Privileges       : connection string not found");
            return;
        }

        var builder = new NpgsqlConnectionStringBuilder(cs);

        Console.WriteLine($"  Connecting role  : {builder.Username}");
        Console.WriteLine($"  Server           : {builder.Host}:{builder.Port}");

        foreach (var database in new[] { "smartserve_auth", "smartserve_inventory" })
        {
            Console.WriteLine();
            Console.WriteLine($"  --- {database} ---");

            var target = new NpgsqlConnectionStringBuilder(cs) { Database = database }.ConnectionString;

            try
            {
                using var conn = new NpgsqlConnection(target);
                conn.Open();

                using (var cmd = new NpgsqlCommand(
                    """
                    SELECT table_name,
                           privilege_type,
                           grantee
                    FROM information_schema.table_privileges
                    WHERE table_schema = 'public'
                      AND grantee = current_user
                    ORDER BY table_name, privilege_type;
                    """, conn))
                using (var r = cmd.ExecuteReader())
                {
                    var byTable = new System.Collections.Generic.List<string>();
                    string current = null;

                    while (r.Read())
                    {
                        var table = r.GetString(0);
                        var privilege = r.GetString(1);

                        if (table != current)
                        {
                            if (current is not null) byTable.Add($"{current}: {string.Join(", ", granted)}");
                            current = table;
                            granted.Clear();
                        }

                        granted.Add(privilege);
                    }

                    if (current is not null) byTable.Add($"{current}: {string.Join(", ", granted)}");

                    foreach (var line in byTable) Console.WriteLine($"     {line}");

                    if (byTable.Count == 0)
                    {
                        Console.WriteLine("     (no table-level privileges for the current role)");
                    }
                }

                // Schema-level privileges: can the role create or drop objects?
                using (var cmd = new NpgsqlCommand(
                    """
                    SELECT privilege_type
                    FROM information_schema.usage_privileges
                    WHERE object_schema = 'public' AND grantee = current_user
                    ORDER BY privilege_type;
                    """, conn))
                using (var r = cmd.ExecuteReader())
                {
                    var schemaPrivileges = new System.Collections.Generic.List<string>();
                    while (r.Read()) schemaPrivileges.Add(r.GetString(0));

                    Console.WriteLine(
                        $"     schema usage   : {(schemaPrivileges.Count == 0 ? "none" : string.Join(", ", schemaPrivileges))}");
                }

                // Whether the role owns the tables — an owner can drop them
                // regardless of the grants above.
                using (var cmd = new NpgsqlCommand(
                    """
                    SELECT count(*)
                    FROM pg_class c
                    JOIN pg_namespace n ON n.oid = c.relnamespace
                    JOIN pg_roles r ON r.oid = c.relowner
                    WHERE n.nspname = 'public' AND c.relkind = 'r' AND r.rolname = current_user;
                    """, conn))
                {
                    Console.WriteLine($"     owned tables    : {cmd.ExecuteScalar()}");
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"     <could not inspect: {ex.Message}>");
            }
        }
    }

    private static readonly System.Collections.Generic.List<string> granted = new();
}
