using AuthService.Data;
using InventoryService.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;

namespace SmartServe.DbMigrator;

/**
 * Production schema migration runner.
 *
 * WHY THIS EXISTS
 * ---------------
 * The services apply migrations on startup ONLY in Development. In Production
 * a container must never mutate the schema implicitly: two replicas starting
 * at the same moment would race each other through the same migration, and a
 * failed migration would leave the container crash-looping against a
 * half-migrated database with no operator in the loop.
 *
 * So Production migrations are an EXPLICIT, OUT-OF-BAND step. This tool is
 * that step. It:
 *
 *   - reports what is applied and what is pending, without changing anything
 *     (the default command);
 *   - applies pending migrations only when explicitly asked to;
 *   - takes an advisory lock, so two runners started by mistake cannot apply
 *     the same migration concurrently;
 *   - refuses to run against a database whose name does not look like a
 *     production or staging database unless the caller opts in explicitly,
 *     so a typo in a connection string cannot rewrite the wrong schema.
 *
 * It works in every environment. There is no Development-only branch here:
 * the same binary and the same command sequence is used locally, in CI and
 * in production. That is what makes the production run rehearsable.
 *
 * USAGE
 * -----
 *   dotnet run --project tools/SmartServe.DbMigrator -- status
 *   dotnet run --project tools/SmartServe.DbMigrator -- apply
 *   dotnet run --project tools/SmartServe.DbMigrator -- apply --yes
 *
 * CONNECTION STRINGS
 * ------------------
 *   ConnectionStrings__AuthDb       — AuthService database
 *   ConnectionStrings__InventoryDb  — InventoryService database
 *
 * Both may also be supplied through user-secrets for local runs.
 */
public static class Program
{
    private const long AdvisoryLockKey = 4_812_003_517L;

    public static async Task<int> Main(string[] args)
    {
        var command = args.Length > 0 ? args[0].ToLowerInvariant() : "status";
        var assumeYes = args.Contains("--yes", StringComparer.OrdinalIgnoreCase);
        var allowNonProduction = args.Contains("--allow-any-database", StringComparer.OrdinalIgnoreCase);

        if (command is not ("status" or "apply"))
        {
            Console.Error.WriteLine($"Unknown command '{command}'.");
            Console.Error.WriteLine("Usage: SmartServe.DbMigrator [status|apply] [--yes] [--allow-any-database]");
            return 2;
        }

        var configuration = new ConfigurationBuilder()
            .AddUserSecrets(typeof(AuthDbContext).Assembly, optional: true)
            .AddUserSecrets(typeof(InventoryDbContext).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        var authConnectionString = configuration.GetConnectionString("AuthDb");
        var inventoryConnectionString = configuration.GetConnectionString("InventoryDb");

        if (string.IsNullOrWhiteSpace(authConnectionString))
        {
            Console.Error.WriteLine(
                "ConnectionStrings:AuthDb is not configured. Set it as an environment variable " +
                "('ConnectionStrings__AuthDb') or via user-secrets. The runner will not guess it.");
            return 2;
        }

        if (string.IsNullOrWhiteSpace(inventoryConnectionString))
        {
            Console.Error.WriteLine(
                "ConnectionStrings:InventoryDb is not configured. Set it as an environment variable " +
                "('ConnectionStrings__InventoryDb') or via user-secrets. The runner will not guess it.");
            return 2;
        }

        var targets = new[]
        {
            new MigrationTarget("auth", "AuthService", authConnectionString, cs =>
                new AuthDbContext(new DbContextOptionsBuilder<AuthDbContext>().UseNpgsql(cs).Options)),
            new MigrationTarget("inventory", "InventoryService", inventoryConnectionString, cs =>
                new InventoryDbContext(new DbContextOptionsBuilder<InventoryDbContext>().UseNpgsql(cs).Options)),
        };

        // The safety guard runs BEFORE anything touches the database, so a
        // mistyped connection string cannot even take a lock.
        foreach (var target in targets)
        {
            if (!LooksLikeAProductionDatabase(target.ConnectionString) && !allowNonProduction)
            {
                Console.Error.WriteLine(
                    $"Refusing to run against '{target.ConnectionString}' because the database name does " +
                    "not look like a production or staging database. A production migration must not be " +
                    "pointed at an ad-hoc database by accident.");
                Console.Error.WriteLine(
                    "If this is genuinely intended, re-run with --allow-any-database.");
                return 3;
            }
        }

        if (command == "status")
        {
            foreach (var target in targets)
            {
                await ReportStatusAsync(target);
            }

            return 0;
        }

        // "apply" without --yes prints the plan and stops, so an operator has
        // to acknowledge the change. This is the default in every automated
        // context too, which means a mis-configured pipeline cannot rewrite a
        // schema by surprise.
        if (!assumeYes)
        {
            Console.WriteLine("Plan:");

            foreach (var target in targets)
            {
                var pending = await PendingAsync(target);
                Console.WriteLine($"  {target.Label,-10}: {(pending.Count == 0 ? "nothing pending" : string.Join(", ", pending))}");
            }

            Console.WriteLine();
            Console.WriteLine("Re-run with --yes to apply the migrations above.");
            return 0;
        }

        foreach (var target in targets)
        {
            await ApplyAsync(target);
        }

        Console.WriteLine();
        Console.WriteLine("All migrations applied.");
        return 0;
    }

    private static async Task ReportStatusAsync(MigrationTarget target)
    {
        Console.WriteLine($"===== {target.Label} =====");

        await using var connection = new Npgsql.NpgsqlConnection(target.ConnectionString);
        await connection.OpenAsync();

        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT current_database();";
        var database = (string?)await command.ExecuteScalarAsync();

        Console.WriteLine($"  Database : {database}");
        Console.WriteLine($"  Applied  : [{string.Join(", ", await AppliedAsync(target))}]");

        var pending = await PendingAsync(target);
        Console.WriteLine($"  Pending  : [{string.Join(", ", pending)}]");
        Console.WriteLine();
    }

    private static async Task ApplyAsync(MigrationTarget target)
    {
        Console.WriteLine($"===== {target.Label} =====");

        await using var connection = new Npgsql.NpgsqlConnection(target.ConnectionString);
        await connection.OpenAsync();

        // The advisory lock serialises runners. Without it, two instances
        // started at the same moment (a rolling deploy, or an operator
        // running it twice) could both try to apply the same migration and
        // one would fail with a duplicate-object error, leaving the schema
        // half-applied.
        await using (var lockCommand = connection.CreateCommand())
        {
            lockCommand.CommandText = "SELECT pg_advisory_lock(@key);";
            lockCommand.Parameters.AddWithValue("key", AdvisoryLockKey);
            await lockCommand.ExecuteNonQueryAsync();
        }

        try
        {
            await using var context = target.ContextFactory(target.ConnectionString);

            var pending = context.Database.GetPendingMigrations().ToList();

            if (pending.Count == 0)
            {
                Console.WriteLine("  Nothing pending — schema is up to date.");
                return;
            }

            Console.WriteLine($"  Applying {pending.Count} migration(s): {string.Join(", ", pending)}");

            // Each migration runs in its own transaction by default, so a
            // failure leaves the database at the last successfully applied
            // migration rather than half way through one.
            await context.Database.MigrateAsync();

            Console.WriteLine("  Done.");
        }
        finally
        {
            await using var unlockCommand = connection.CreateCommand();
            unlockCommand.CommandText = "SELECT pg_advisory_unlock(@key);";
            unlockCommand.Parameters.AddWithValue("key", AdvisoryLockKey);
            await unlockCommand.ExecuteNonQueryAsync();
        }
    }

    private static async Task<List<string>> AppliedAsync(MigrationTarget target)
    {
        await using var connection = new Npgsql.NpgsqlConnection(target.ConnectionString);
        await connection.OpenAsync();

        await using var command = connection.CreateCommand();

        // EF Core creates the history table and its column with mixed case,
        // which PostgreSQL folds to lower case unless the identifier is
        // quoted. Both are therefore referenced quoted, exactly as EF creates
        // them.
        //
        // The table's ABSENCE is the normal state of a brand-new database, and
        // it must not be an error: the very first thing an operator does
        // against a fresh Production database is run `status`, and that has
        // to answer "nothing applied yet" rather than crash with a raw
        // PostgreSQL 42P01.
        //
        // The lookup goes through a PL/pgSQL DO block with a DYNAMIC EXECUTE,
        // because PostgreSQL parses a statement in full BEFORE it evaluates
        // it. A plain `SELECT ... FROM "__EFMigrationsHistory"` guarded by a
        // WHERE clause would still fail at PARSE time with 42P01 on a
        // database where the table does not exist yet — the guard never gets
        // a chance to run. DYNAMIC EXECUTE defers the parse until after the
        // existence check has passed.
        command.CommandText =
            """
            DO $$
            DECLARE
                joined text;
            BEGIN
                IF EXISTS (
                    SELECT 1
                    FROM information_schema.tables
                    WHERE table_schema = current_schema()
                      AND table_name = '__EFMigrationsHistory'
                ) THEN
                    EXECUTE 'SELECT string_agg("MigrationId"::text, '','' ORDER BY "MigrationId"::text) FROM "__EFMigrationsHistory"'
                        INTO joined;
                END IF;

                -- A single row is always returned, even when the history
                -- table is absent (joined stays NULL).
                CREATE TEMP TABLE IF NOT EXISTS "__ef_migrator_applied" ("Ids" text);
                DELETE FROM "__ef_migrator_applied";
                INSERT INTO "__ef_migrator_applied" ("Ids") VALUES (COALESCE(joined, ''));
            END $$;

            SELECT "Ids" FROM "__ef_migrator_applied";
            """;

        var raw = await command.ExecuteScalarAsync();
        var joined = raw as string ?? string.Empty;

        return joined.Length == 0
            ? new List<string>()
            : joined.Split(',', StringSplitOptions.RemoveEmptyEntries).ToList();
    }

    private static async Task<List<string>> PendingAsync(MigrationTarget target)
    {
        await using var context = target.ContextFactory(target.ConnectionString);

        return context.Database.GetPendingMigrations().ToList();
    }

    /// <summary>
    /// Whether the database name looks like a real deployment database.
    ///
    /// The guard is a NAME check, not a connection check: it runs before the
    /// tool connects, so it cannot protect against a wrong host, only against
    /// a wrong database on the right host. That is the mistake that actually
    /// happens — a copy-pasted connection string pointing at a scratch
    /// database.
    /// </summary>
    private static bool LooksLikeAProductionDatabase(string connectionString)
    {
        var database = new Npgsql.NpgsqlConnectionStringBuilder(connectionString).Database;

        if (string.IsNullOrWhiteSpace(database))
        {
            return false;
        }

        var normalised = database.ToLowerInvariant();

        // Anything ending in "_test" is a test database and must never be
        // migrated by this tool.
        if (normalised.EndsWith("_test", StringComparison.Ordinal))
        {
            return false;
        }

        return normalised.StartsWith("smartserve", StringComparison.Ordinal);
    }

    private sealed record MigrationTarget(
        string Label,
        string ServiceName,
        string ConnectionString,
        Func<string, DbContext> ContextFactory);
}
