using System;
using System.Linq;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

/// <summary>
/// READ-ONLY inspection of the live ErasureRequests column definition.
///
/// Purpose: the InitialAuth migration declares the Id column with the
/// "IdentityAlways" value-generation annotation but WITHOUT the matching
/// PostgreSQL identity clause, so a freshly migrated database rejects an
/// insert with "null value in column Id violates not-null constraint".
///
/// The live database was created before the migration existed (via
/// EnsureCreated), so it already carries the identity. This probe confirms
/// what the live table actually looks like so the migration can be corrected
/// to match it exactly — without touching the live database.
/// </summary>
internal static class ErasureSchemaProbe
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
            Console.WriteLine("  ErasureRequests  : connection string not found");
            return;
        }

        using var conn = new NpgsqlConnection(cs);
        conn.Open();

        using (var cmd = new NpgsqlCommand(
            @"SELECT table_name, column_name, data_type, is_nullable, column_default,
                     COALESCE(is_identity, 'NO')
              FROM information_schema.columns
              WHERE table_schema='public'
                AND table_name IN ('ErasureRequests','AspNetUserClaims','AspNetRoleClaims')
                AND column_name = 'Id'
              ORDER BY table_name;", conn))
        using (var r = cmd.ExecuteReader())
        {
            Console.WriteLine("  Id columns on int-keyed tables (live):");
            while (r.Read())
            {
                Console.WriteLine(
                    $"     {r.GetString(0),-20}.{r.GetString(1),-4} {r.GetString(2),-26} null={r.GetString(3),-3} " +
                    $"identity={r.GetString(5),-5} default={r.GetValue(4) ?? "<null>"}");
            }
        }

        using (var cmd = new NpgsqlCommand(
            @"SELECT column_name, data_type, is_nullable, column_default,
                     COALESCE(is_identity, 'NO')
              FROM information_schema.columns
              WHERE table_schema='public' AND table_name='ErasureRequests'
              ORDER BY ordinal_position;", conn))
        using (var r = cmd.ExecuteReader())
        {
            Console.WriteLine("  ErasureRequests columns (live):");
            while (r.Read())
            {
                Console.WriteLine(
                    $"     {r.GetString(0),-20} {r.GetString(1),-26} null={r.GetString(2),-3} " +
                    $"identity={r.GetString(4),-5} default={r.GetValue(3) ?? "<null>"}");
            }
        }

        using (var cmd = new NpgsqlCommand(
            @"SELECT c.relname FROM pg_class c
              JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname='public' AND c.relkind='S' ORDER BY c.relname;", conn))
        using (var r = cmd.ExecuteReader())
        {
            Console.WriteLine("  Sequences:");
            while (r.Read()) Console.WriteLine($"     {r.GetString(0)}");
        }
    }
}
