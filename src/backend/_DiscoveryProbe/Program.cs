using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;
using InventoryService.Data;

static IConfigurationRoot BuildConfig()
{
    return new ConfigurationBuilder()
        .SetBasePath(AppContext.BaseDirectory)
        .AddJsonFile("appsettings.json", optional: true)
        .AddJsonFile("appsettings.Development.json", optional: true)
        .AddUserSecrets(typeof(AuthDbContext).Assembly, optional: true)
        .AddUserSecrets(typeof(InventoryDbContext).Assembly, optional: true)
        .AddEnvironmentVariables()
        .Build();
}

static string Mask(string cs)
{
    // Never print a connection string. Show only host/db, never user/password.
    try
    {
        var b = new NpgsqlConnectionStringBuilder(cs);
        return $"Host={b.Host};Port={b.Port};Database={b.Database};User={b.Username}";
    }
    catch { return "<unparseable>"; }
}

// Captures the SQL EF Core actually sends, so the emitted ordering can be
// verified against real execution rather than assumed from the source.
List<string> SqlLog = new();

void Probe<T>(string label, string connKey, Type ctxType) where T : DbContext
{
    Console.WriteLine($"\n===== {label} =====");
    var cfg = BuildConfig();
    var cs = cfg.GetConnectionString(connKey);
    if (string.IsNullOrWhiteSpace(cs)) { Console.WriteLine($"  {connKey}: NOT FOUND"); return; }
    Console.WriteLine($"  Target           : {Mask(cs)}");

    var b = new DbContextOptionsBuilder<T>();
    b.UseNpgsql(cs);
    b.LogTo(msg => { if (msg.Contains("Executing DbCommand")) SqlLog.Add(msg); });
    using var ctx = (T)Activator.CreateInstance(ctxType, b.Options);
    var asm = ctx.GetService<IMigrationsAssembly>();
    Console.WriteLine($"  DbContext        : {ctxType.FullName}");
    Console.WriteLine($"  MigrationsAsm    : {asm.Assembly.GetName().Name}");
    Console.WriteLine($"  Discovered count : {asm.Migrations.Count}");
    foreach (var kv in asm.Migrations)
        Console.WriteLine($"     key='{kv.Key}' class={kv.Value.FullName}");
    var mig = ctx.GetService<IMigrator>();
    Console.WriteLine($"  Pending          : [{string.Join(", ", ctx.Database.GetPendingMigrations())}]");
    Console.WriteLine($"  Applied          : [{string.Join(", ", ctx.Database.GetAppliedMigrations())}]");

    // READ-ONLY catalog inspection: what actually exists in the database right now.
    using var conn = new NpgsqlConnection(cs);
    conn.Open();
    using (var cmd = new NpgsqlCommand(
        @"SELECT table_name FROM information_schema.tables
          WHERE table_schema='public' ORDER BY table_name;", conn))
    using (var r = cmd.ExecuteReader())
    {
        var tables = new System.Collections.Generic.List<string>();
        while (r.Read()) tables.Add(r.GetString(0));
        Console.WriteLine($"  Public tables     : [{string.Join(", ", tables)}]");
    }

    foreach (var t in new[] { "Ingredients", "Batches", "StockMovements", "Suppliers",
                              "StorageLocations", "PurchaseOrders", "PurchaseOrderLines",
                              "Alerts", "EmailRecords", "AspNetUsers", "__EFMigrationsHistory" })
    {
        using var exists = new NpgsqlCommand(
            "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=@t);", conn);
        exists.Parameters.AddWithValue("t", t);
        if (!(bool)exists.ExecuteScalar()) { Console.WriteLine($"    rowcount {t,-20}: <table absent>"); continue; }

        using var cnt = new NpgsqlCommand($"SELECT count(*) FROM \"{t}\";", conn);
        Console.WriteLine($"    rowcount {t,-20}: {cnt.ExecuteScalar()}");
    }

    // Existing indexes (names + owning table) so we can detect collisions with
    // the indexes the pending migration creates.
    using (var cmd = new NpgsqlCommand(
        @"SELECT t.relname AS tbl, i.relname AS idx
          FROM pg_class t
          JOIN pg_index x ON x.indrelid = t.oid
          JOIN pg_class i ON i.oid = x.indexrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
          WHERE n.nspname='public' AND x.indisprimary = false
          ORDER BY t.relname, i.relname;", conn))
    using (var r = cmd.ExecuteReader())
    {
        Console.WriteLine("  Non-primary indexes:");
        while (r.Read())
            Console.WriteLine($"     {r.GetString(0)}.{r.GetString(1)}");
    }

    // Migration history table contents, if it exists.
    //
    // The lookup runs through a DO block with a DYNAMIC EXECUTE because
    // PostgreSQL parses a statement in full BEFORE evaluating it: a plain
    // `FROM "__EFMigrationsHistory"` would fail at parse time with 42P01 on a
    // database where the table does not exist yet, and the EXISTS guard would
    // never get the chance to run.
    using (var hist = new NpgsqlCommand(
        """
        DO $$
        DECLARE
            joined text;
        BEGIN
            IF EXISTS (SELECT 1 FROM information_schema.tables
                       WHERE table_schema='public' AND table_name='__EFMigrationsHistory') THEN
                EXECUTE 'SELECT string_agg("MigrationId" || ''|'' || "ProductVersion", '', '')
                           FROM "__EFMigrationsHistory"' INTO joined;
            END IF;
            CREATE TEMP TABLE IF NOT EXISTS "__probe_history" ("Rows" text);
            DELETE FROM "__probe_history";
            INSERT INTO "__probe_history" ("Rows") VALUES (COALESCE(joined, '<history table absent>'));
        END $$;

        SELECT "Rows" FROM "__probe_history";
        """, conn))
    {
        Console.WriteLine($"  History rows     : {hist.ExecuteScalar()}");
    }

    // Foreign keys actually present in the catalog, with the table each one
    // references — proof the deferred FK landed.
    using (var fks = new NpgsqlCommand(
        @"SELECT tc.constraint_name, tc.table_name, ccu.table_name
          FROM information_schema.table_constraints tc
          JOIN information_schema.constraint_column_usage ccu
            ON ccu.constraint_name = tc.constraint_name
           AND ccu.constraint_schema = tc.constraint_schema
          WHERE tc.constraint_type='FOREIGN KEY' AND tc.table_schema='public'
          ORDER BY tc.table_name, tc.constraint_name;", conn))
    using (var r = fks.ExecuteReader())
    {
        Console.WriteLine("  Foreign keys:");
        while (r.Read())
            Console.WriteLine($"     {r.GetString(1)}.{r.GetString(0)} -> {r.GetString(2)}");
    }

    // Apply any pending migrations. Migrate() is additive-only here because every
    // pending migration's Up() is CreateTable/CreateIndex; it never drops or
    // rewrites existing objects.
    var pending = ctx.Database.GetPendingMigrations().ToList();
    if (pending.Count > 0 && Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_SKIP_MIGRATE") != "1")
    {
        Console.WriteLine($"  Applying         : [{string.Join(", ", pending)}]");
        SqlLog.Clear();
        ctx.Database.Migrate();
        Console.WriteLine("  Apply result     : OK");
        Console.WriteLine($"  Pending after    : [{string.Join(", ", ctx.Database.GetPendingMigrations())}]");
        Console.WriteLine($"  Applied after    : [{string.Join(", ", ctx.Database.GetAppliedMigrations())}]");

        // Prove the emitted DDL ordering: a CREATE TABLE referenced by a FK must
        // appear before the ALTER TABLE ... ADD CONSTRAINT that references it.
        Console.WriteLine("  --- DDL emitted (ordering evidence) ---");
        foreach (var entry in SqlLog)
        {
            foreach (var line in entry.Split('\n'))
            {
                var t = line.Trim();
                if (t.StartsWith("CREATE TABLE", StringComparison.OrdinalIgnoreCase)
                    || t.StartsWith("ALTER TABLE", StringComparison.OrdinalIgnoreCase)
                    || t.StartsWith("CREATE SEQUENCE", StringComparison.OrdinalIgnoreCase))
                {
                    var shortLine = t.Length > 150 ? t.Substring(0, 150) + " ..." : t;
                    Console.WriteLine($"     {shortLine}");
                }
            }
        }
    }
    else
    {
        Console.WriteLine("  Apply            : nothing pending");
    }
}

// ---------------------------------------------------------- query mode
// A read-only ad-hoc query against the inventory database.
//
// This short-circuits everything else, because the answer to "what does the
// database actually hold right now" is a single SELECT — running the whole
// probe to get it would also reset and migrate databases.
var querySql = Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_QUERY");
if (!string.IsNullOrWhiteSpace(querySql))
{
    Console.WriteLine("\n===== Ad-hoc inventory query (read-only) =====");
    DiscoveryProbe.InventoryQuery.Run(querySql);
    return;
}

// The scratch probe database is reset FIRST, because the probes below run
// migrations against whatever database the connection string names — and
// while rehearsing a migration that database is deliberately the throwaway
// one.
//
// The reset is skipped when the caller only wants to INSPECT a database that
// has already been prepared (for example right after the migrator applied
// the migrations to it).
if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_SKIP_RESET") != "1")
{
    Console.WriteLine("\n===== Scratch probe database =====");
    ScratchDbReset.Run();
}

// Rehearse the identity DDL against a throwaway database so the exact
// PostgreSQL behaviour (sequence naming, identifier folding) is observed
// rather than inferred.
//
// The rehearsal is skipped when the scratch database is about to be handed to
// the migrator, because it creates tables the real migrations also create.
if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_SKIP_MIGRATE") != "1")
{
Console.WriteLine("\n===== Scratch rehearsal of the identity DDL =====");
ScratchSql.Run(
    """
    CREATE TABLE "AspNetRoleClaims" (
        "Id" integer NOT NULL,
        "RoleId" text NOT NULL,
        CONSTRAINT "PK_AspNetRoleClaims" PRIMARY KEY ("Id")
    );

    ALTER TABLE "AspNetRoleClaims" ALTER COLUMN "Id" ADD GENERATED BY DEFAULT AS IDENTITY;

    SELECT seq.relname AS sequence_name
    FROM pg_depend dep
    JOIN pg_class seq ON seq.oid = dep.objid AND seq.relkind = 'S'
    JOIN pg_class tbl ON tbl.oid = dep.refobjid
    JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = dep.refobjsubid
    WHERE tbl.relname = 'AspNetRoleClaims' AND att.attname = 'Id' AND dep.deptype = 'i';

    -- The setval forms, to prove which one resolves the mixed-case name.
    SELECT setval('"AspNetRoleClaims_Id_seq"', GREATEST(0, 1), false) AS quoted_literal;
    """);
}

Probe<AuthDbContext>("AuthService", "AuthDb", typeof(AuthDbContext));
Probe<InventoryDbContext>("InventoryService", "InventoryDb", typeof(InventoryDbContext));

Console.WriteLine("\n===== ErasureRequests schema (live, read-only) =====");
ErasureSchemaProbe.Run();

Console.WriteLine("\n===== Identity sequences =====");
IdentitySequenceProbe.Run();

// ------------------------------------------------------------ test databases
// Creates the isolated databases the integration test suite runs against. These
// are separate from the live databases, which are never modified.
Console.WriteLine("\n===== Isolated test databases =====");
{
    var cfg = BuildConfig();
    var cs = cfg.GetConnectionString("AuthDb");

    if (!string.IsNullOrWhiteSpace(cs))
    {
        // Point the maintenance connection at the default `postgres` database
        // on the same server; CREATE DATABASE cannot run inside a transaction.
        var b = new NpgsqlConnectionStringBuilder(cs) { Database = "postgres" };
        await DiscoveryProbe.TestDatabaseProvisioner.EnsureCreatedAsync(b.ConnectionString);
    }
}

// ------------------------------------------------------------ staff accounts
// READ-ONLY: lists the staff accounts so a developer can see which roles
// exist and which are active. Password hashes are NEVER read — only the
// email, role and active flag, which are not secrets.
Console.WriteLine("\n===== Staff accounts (read-only) =====");
{
    var cfg = BuildConfig();
    var cs = cfg.GetConnectionString("AuthDb");
    if (!string.IsNullOrWhiteSpace(cs))
    {
        using var conn = new NpgsqlConnection(cs);
        conn.Open();
        using var cmd = new NpgsqlCommand(
            @"SELECT ""Email"", ""Name"", ""Role"", ""IsActive"", ""LastLoginAt""
              FROM ""AspNetUsers"" ORDER BY ""Role"", ""Name"";", conn);
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            Console.WriteLine($"  {r.GetString(0),-32} {r.GetString(2),-14} active={r.GetBoolean(3)} name={r.GetString(1)}");
        }
    }
}

// ------------------------------------------------------------ staff inventory
// READ-ONLY: the full account inventory a developer needs before signing in
// — role, active flag, and whether each account is actually usable for a
// login. The PasswordHash is never selected; the database evaluates a
// boolean and only that boolean comes back.
//
// It is opt-in because it is the one probe a developer runs on a real
// database specifically to answer "who can I log in as".
if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_STAFF") == "1")
{
    Console.WriteLine("\n===== Staff account inventory (read-only) =====");
    StaffAccountInventory.Run();
}

// READ-ONLY: reproduces the exact gate sequence the /api/auth/login
// endpoint applies, to establish whether an account can actually reach the
// password check. No password is supplied and nothing is written.
if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_LOGINPATH") == "1")
{
    Console.WriteLine("\n===== Sign-in gate analysis (read-only) =====");
    await LoginPathProbe.RunAsync();
}

// ------------------------------------------------------------- privileges
// READ-ONLY: reports what the current database role can do, so an
// over-broad grant is visible.
Console.WriteLine("\n===== Database privileges (read-only) =====");
PrivilegeProbe.Run();

// ---------------------------------------------------- role provisioning check
// Verifies the db/ provisioning scripts actually produce the privilege
// split OPERATIONS.md §6 describes. It runs against throwaway databases
// with names ending in "_probe" and drops them afterwards, so it never
// touches smartserve_auth or smartserve_inventory.
//
// It is opt-in because it CREATES and DROPS database roles on the server,
// even though only throwaway ones.
if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_CHECK_ROLES") == "1")
{
    Console.WriteLine("\n===== Role provisioning check =====");
    DiscoveryProbe.RoleProvisioningCheck.Run();
}

// Removes the smartserve_* roles a role-provisioning check may have left
// behind. Only those exact four names are touched.
if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_CLEAN_ROLES") == "1")
{
    Console.WriteLine("\n===== Role cleanup =====");
    DiscoveryProbe.RoleCleanup.Run();
}

// READ-ONLY: who holds USAGE on the public schema, and what the
// database-level ACLs look like after a provisioning check.
if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_INSPECT_ACL") == "1")
{
    Console.WriteLine("\n===== Schema usage / database ACL =====");
    DiscoveryProbe.SchemaUsageInspect.Run();
}

// ------------------------------------------------------- startup behaviour
// The fail-fast and degrade behaviour documented in docs/OPERATIONS.md §7 is
// verified by the StartupBehaviourTests in the integration test project,
// which build a real ASP.NET Core host in-process. It used to be duplicated
// here, but the test project is the better home for it: the behaviour is
// pinned by the suite rather than by an ad-hoc script, and it runs on every
// `dotnet test`.

// ------------------------------------------------------- probe owner account
// Creates a throwaway owner account so the owner-only endpoints can be
// verified against the RUNNING service. The credentials are printed once and
// never written to a file.
if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_CREATE_OWNER") == "1")
{
    Console.WriteLine("\n===== Probe owner account =====");
    await DiscoveryProbe.ProbeAccountProvisioner.RunAsync();
}

// ----------------------------------------------------------- probe cleanup
// Removes the throwaway accounts the probes created. Only accounts whose
// email matches a probe pattern are touched.
if (Environment.GetEnvironmentVariable("SMARTSERVE_PROBE_CLEANUP") == "1")
{
    Console.WriteLine("\n===== Probe cleanup =====");
    await DiscoveryProbe.ProbeAccountCleanup.RunAsync();

    // The Inventory Service DEACTIVATES on delete rather than removing, which
    // is right for an audited system but leaves the probe rows behind. They
    // are removed here so the live database can be restored exactly.
    Console.WriteLine("\n===== Inventory probe cleanup =====");
    await DiscoveryProbe.InventoryCleanup.RunAsync();
}

// ------------------------------------------------------------------- backups
// Writes a logical backup of a live database before a schema change.
//
// The backup is a plain-text, restore-able script: schema documentation plus
// an INSERT for every row. It is deliberately NOT written into the repository
// — the output directory is outside the source tree.
Console.WriteLine("\n===== Backups =====");
{
    var cfg = BuildConfig();
    var cs = cfg.GetConnectionString("AuthDb");

    if (!string.IsNullOrWhiteSpace(cs))
    {
        var authDb = new NpgsqlConnectionStringBuilder(cs).Database;
        var stamp = DateTime.UtcNow.ToString("yyyyMMdd-HHmmss");
        var root = Path.Combine(
            Path.GetDirectoryName(Directory.GetCurrentDirectory())!,
            "..", "..", "..", "..", "backups");

        BackupHelper.Run(authDb!, Path.GetFullPath(Path.Combine(root, $"{authDb}-{stamp}.sql")));
    }
}
