using System;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

/// <summary>
/// READ-ONLY inspection of the identity sequences attached to the Auth
/// Service's integer-keyed tables.
///
/// Used to confirm that the `AddIdentityColumns` migration produced the same
/// shape EF Core itself would produce: one identity column per integer key,
/// each backed by a sequence whose name PostgreSQL derived from the table
/// and column.
/// </summary>
internal static class IdentitySequenceProbe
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
            Console.WriteLine("  Identity sequences: connection string not found");
            return;
        }

        using var conn = new NpgsqlConnection(cs);
        conn.Open();

        Console.WriteLine("  Sequences and the identity column each backs:");

        using (var cmd = new NpgsqlCommand(
            """
            SELECT tbl.relname AS table_name,
                   att.attname AS column_name,
                   seq.relname AS sequence_name,
                   pg_get_expr(def.adbin, def.adrelid) AS default_expr
            FROM pg_depend dep
            JOIN pg_class seq ON seq.oid = dep.objid AND seq.relkind = 'S'
            JOIN pg_class tbl ON tbl.oid = dep.refobjid
            JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = dep.refobjsubid
            LEFT JOIN pg_attrdef def
                   ON def.adrelid = tbl.oid AND def.adnum = att.attnum
            JOIN pg_namespace n ON n.oid = tbl.relnamespace
            WHERE n.nspname = 'public'
              AND dep.deptype = 'i'
            ORDER BY tbl.relname, att.attname;
            """, conn))
        using (var r = cmd.ExecuteReader())
        {
            if (!r.Read())
            {
                Console.WriteLine("     (none found)");
            }

            while (r.Read())
            {
                Console.WriteLine(
                    $"     {r.GetString(0),-20}.{r.GetString(1),-4} -> seq {r.GetString(2),-32} " +
                    $"default={r.GetValue(3) ?? "<null>"}");
            }
        }

        using (var cmd = new NpgsqlCommand(
            """
            SELECT c.table_name, c.column_name, COALESCE(c.is_identity, 'NO'),
                   c.column_default
            FROM information_schema.columns c
            WHERE c.table_schema = 'public'
              AND c.table_name IN ('AspNetUserClaims','AspNetRoleClaims','ErasureRequests')
              AND c.column_name = 'Id'
            ORDER BY c.table_name;
            """, conn))
        using (var r = cmd.ExecuteReader())
        {
            Console.WriteLine("  Id column identity state:");
            while (r.Read())
            {
                Console.WriteLine(
                    $"     {r.GetString(0),-20}.{r.GetString(1),-4} identity={r.GetString(2),-4} " +
                    $"default={r.GetValue(3) ?? "<null>"}");
            }
        }
    }
}
