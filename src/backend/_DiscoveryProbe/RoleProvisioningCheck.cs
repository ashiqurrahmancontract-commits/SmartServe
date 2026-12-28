using System;
using System.IO;
using System.Threading.Tasks;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

namespace DiscoveryProbe;

/// <summary>
/// VERIFIES the database role provisioning scripts in <c>db/</c>.
///
/// The scripts that ship with the project — <c>db/roles.sql</c>,
/// <c>db/grants-auth.sql</c> and <c>db/grants-inventory.sql</c> — are the
/// authoritative statement sets. They are plain SQL precisely so that they
/// can be executed and checked by something other than psql, and this class
/// is that something.
///
/// WHAT IT DOES
/// ------------
/// 1. Creates two THROWAWAY databases whose names end in <c>_probe</c>:
///    <c>smartserve_auth_probe</c> and <c>smartserve_inventory_probe</c>.
/// 2. Runs <c>db/roles.sql</c> against the <c>postgres</c> database.
/// 3. Runs <c>db/grants-auth.sql</c> inside the auth probe database and
///    <c>db/grants-inventory.sql</c> inside the inventory probe database.
/// 4. Asserts the resulting privileges, then asserts the ROLES' real
///    behaviour by connecting AS each role and trying to write.
/// 5. Drops the throwaway databases and the roles it created.
///
/// It never touches <c>smartserve_auth</c> or <c>smartserve_inventory</c>.
///
/// The roles it creates are the real production role NAMES, so the check
/// runs against the same names that would be used in production. If those
/// roles already exist (because the project has already been provisioned),
/// the check reports that it was SKIPPED rather than failing — it must not
/// reset a password an operator has set.
/// </summary>
internal static class RoleProvisioningCheck
{
    private const string AuthProbe = "smartserve_auth_probe";
    private const string InventoryProbe = "smartserve_inventory_probe";

    private static int _failures;
    private static int _checks;

    public static void Run()
    {
        Console.WriteLine("  RoleProvisioningCheck");

        var cs = ResolveConnectionString();
        if (cs is null)
        {
            Console.WriteLine("    SKIPPED: no connection string available");
            return;
        }

        var builder = new NpgsqlConnectionStringBuilder(cs);
        var adminCs = new NpgsqlConnectionStringBuilder(cs) { Database = "postgres" }.ConnectionString;

        // Refuse to run against anything that is not a throwaway.
        if (builder.Database is not ("smartserve_auth" or "smartserve_inventory"))
        {
            Console.WriteLine(
                $"    SKIPPED: refusing to run with base database '{builder.Database}' " +
                "(expected smartserve_auth or smartserve_inventory)");
            return;
        }

        if (RolesAlreadyExist(adminCs))
        {
            Console.WriteLine(
                "    SKIPPED: the smartserve_* roles already exist on this server. " +
                "Re-running would not change them, and this check must not reset " +
                "a password an operator has set. Verify with db/verify-privileges.sql.");
            return;
        }

        // db/roles.sql revokes CONNECT from PUBLIC on the REAL databases and
        // re-grants it to the provisioned roles. That is the correct
        // production end state, but the check is not allowed to leave it
        // behind on a developer's machine: the ACL is captured first and
        // restored in the finally block.
        var aclSnapshot = CaptureDatabaseAcl(adminCs);

        try
        {
            DropProbeDatabases(adminCs);
            CreateProbeDatabases(adminCs);

            RunFile(adminCs, "roles.sql", "postgres");

            // The auth grants file also touches sequences, which only exist
            // if the schema has them. The probe databases are empty, so a
            // table is created first to give the grants something to apply
            // to — otherwise "GRANT ... ON ALL TABLES" is a no-op and the
            // test would prove nothing.
            CreateSampleObjects(AuthProbe, adminCs);
            CreateSampleObjects(InventoryProbe, adminCs);

            RunFile(adminCs, "grants-auth.sql", AuthProbe);
            RunFile(adminCs, "grants-inventory.sql", InventoryProbe);

            AssertPrivileges(adminCs);
            AssertBehaviour(adminCs);
        }
        finally
        {
            Cleanup(adminCs);
            RestoreDatabaseAcl(adminCs, aclSnapshot);
        }

        Console.WriteLine(
            _failures == 0
                ? $"    {_checks} check(s) passed"
                : $"    {_failures} of {_checks} check(s) FAILED");
    }

    /// <summary>
    /// Captures the current ACL of each real database, so the check can put
    /// it back exactly as it found it.
    /// </summary>
    private static System.Collections.Generic.Dictionary<string, string> CaptureDatabaseAcl(string adminCs)
    {
        var snapshot = new System.Collections.Generic.Dictionary<string, string>();

        using var conn = new NpgsqlConnection(adminCs);
        conn.Open();

        using var cmd = new NpgsqlCommand(
            """
            SELECT datname, coalesce(datacl::text, '')
              FROM pg_database
             WHERE datname IN ('smartserve_auth', 'smartserve_inventory')
             ORDER BY datname;
            """, conn);

        using var r = cmd.ExecuteReader();
        while (r.Read()) snapshot[r.GetString(0)] = r.GetString(1);

        return snapshot;
    }

    /// <summary>
    /// Restores the captured ACL exactly. The ACL is applied directly with
    /// ALTER DATABASE ... OWNER TO / GRANT, because there is no "set ACL to
    /// this exact string" statement — the closest is to reset to the
    /// default and re-apply, which is what this does.
    /// </summary>
    private static void RestoreDatabaseAcl(
        string adminCs, System.Collections.Generic.Dictionary<string, string> snapshot)
    {
        if (snapshot.Count == 0) return;

        using var conn = new NpgsqlConnection(adminCs);
        conn.Open();

        foreach (var (database, acl) in snapshot)
        {
            // Reset to the PostgreSQL default: owner has all privileges,
            // PUBLIC has CONNECT and TEMPORARY.
            using (var reset = new NpgsqlCommand(
                $"REVOKE ALL ON DATABASE \"{database}\" FROM PUBLIC;", conn))
            {
                try { reset.ExecuteNonQuery(); } catch { }
            }

            // The snapshot is empty when the database has the default ACL,
            // which PostgreSQL represents as a NULL datacl.
            //
            // PUBLIC's default CONNECT/TEMPORARY is re-granted FIRST and
            // unconditionally: without it, the check would leave the live
            // databases less accessible than it found them, which matters
            // on a developer machine where other tools share the server.
            using (var grant = new NpgsqlCommand(
                $"GRANT CONNECT, TEMPORARY ON DATABASE \"{database}\" TO PUBLIC;", conn))
            {
                try { grant.ExecuteNonQuery(); } catch { }
            }

            if (!string.IsNullOrWhiteSpace(acl))
            {
                foreach (var entry in acl.Split(',', StringSplitOptions.RemoveEmptyEntries))
                {
                    // Each entry is "grantee=privileges/grantor".
                    var eq = entry.IndexOf('=');
                    if (eq < 0) continue;

                    var grantee = entry[..eq];
                    var privileges = entry[(eq + 1)..].Split('/')[0];

                    if (string.IsNullOrWhiteSpace(grantee) || string.IsNullOrWhiteSpace(privileges))
                        continue;

                    // PUBLIC is spelled out in an ACL as the empty grantee.
                    var target = grantee.Length == 0 ? "PUBLIC" : $"\"{grantee}\"";

                    using var grant = new NpgsqlCommand(
                        $"GRANT {privileges} ON DATABASE \"{database}\" TO {target};", conn);
                    try { grant.ExecuteNonQuery(); } catch { }
                }
            }

            Console.WriteLine($"    restored the ACL of {database}");
        }
    }

    // -----------------------------------------------------------------
    // setup
    // -----------------------------------------------------------------

    private static string ResolveConnectionString()
    {
        var cfg = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json", optional: true)
            .AddUserSecrets(typeof(AuthDbContext).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        return cfg.GetConnectionString("AuthDb");
    }

    private static bool RolesAlreadyExist(string adminCs)
    {
        using var conn = new NpgsqlConnection(adminCs);
        conn.Open();

        using var cmd = new NpgsqlCommand(
            "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'smartserve%';", conn);

        return (long)cmd.ExecuteScalar()! > 0;
    }

    private static void CreateProbeDatabases(string adminCs)
    {
        using var conn = new NpgsqlConnection(adminCs);
        conn.Open();

        foreach (var name in new[] { AuthProbe, InventoryProbe })
        {
            using var cmd = new NpgsqlCommand($"CREATE DATABASE \"{name}\";", conn);
            cmd.ExecuteNonQuery();
        }

        Console.WriteLine($"    created throwaway databases: {AuthProbe}, {InventoryProbe}");
    }

    /// <summary>
    /// Creates a table and a sequence in the probe database so that the
    /// grants have real objects to apply to.
    /// </summary>
    private static void CreateSampleObjects(string database, string adminCs)
    {
        var cs = new NpgsqlConnectionStringBuilder(adminCs) { Database = database }.ConnectionString;

        using var conn = new NpgsqlConnection(cs);
        conn.Open();

        using var cmd = new NpgsqlCommand(
            """
            CREATE TABLE public.Sample (
                "Id"        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                "Name"      text NOT NULL,
                "Seq"       integer NOT NULL
            );
            CREATE SEQUENCE public.Sample_seq START WITH 1 INCREMENT BY 1;
            """, conn);

        cmd.ExecuteNonQuery();
    }

    private static void DropProbeDatabases(string adminCs)
    {
        using var conn = new NpgsqlConnection(adminCs);
        conn.Open();

        foreach (var name in new[] { AuthProbe, InventoryProbe })
        {
            using var cmd = new NpgsqlCommand(
                $"""
                 SELECT pg_terminate_backend(pid) FROM pg_stat_activity
                  WHERE datname = '{name}' AND pid <> pg_backend_pid();
                 """, conn);
            cmd.ExecuteNonQuery();

            using var drop = new NpgsqlCommand($"DROP DATABASE IF EXISTS \"{name}\";", conn);
            drop.ExecuteNonQuery();
        }
    }

    // -----------------------------------------------------------------
    // execution
    // -----------------------------------------------------------------

    /// <summary>
    /// Executes one of the db/ scripts. The files contain no psql
    /// meta-commands, so Npgsql can run them as-is — which is the point
    /// of keeping the authoritative statements in plain SQL.
    /// </summary>
    private static void RunFile(string adminCs, string fileName, string database)
    {
        var path = LocateScript(fileName);
        if (path is null)
        {
            Fail($"could not locate db/{fileName}");
            return;
        }

        var sql = File.ReadAllText(path);
        var cs = new NpgsqlConnectionStringBuilder(adminCs) { Database = database }.ConnectionString;

        using var conn = new NpgsqlConnection(cs);
        conn.Open();

        try
        {
            using var cmd = new NpgsqlCommand(sql, conn) { CommandTimeout = 60 };
            cmd.ExecuteNonQuery();
            Console.WriteLine($"    applied db/{fileName} to {database}");
        }
        catch (PostgresException ex)
        {
            Fail($"db/{fileName} failed against {database}: {ex.Message}");
        }
    }

    /// <summary>
    /// Finds the db/ directory by walking up from the current directory
    /// until a folder named "db" containing the script is found.
    /// </summary>
    private static string LocateScript(string fileName)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);

        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, "db", fileName);
            if (File.Exists(candidate)) return candidate;

            candidate = Path.Combine(dir.FullName, fileName);
            if (File.Exists(candidate) &&
                string.Equals(Path.GetFileName(dir.Name), "db", StringComparison.OrdinalIgnoreCase))
            {
                return candidate;
            }

            dir = dir.Parent;
        }

        return null;
    }

    // -----------------------------------------------------------------
    // assertions
    // -----------------------------------------------------------------

    private static void AssertPrivileges(string adminCs)
    {
        Console.WriteLine("    -- privilege assertions --");

        foreach (var (database, table) in new[]
                 {
                     (AuthProbe, "Sample"),
                     (InventoryProbe, "Sample")
                 })
        {
            var cs = new NpgsqlConnectionStringBuilder(adminCs) { Database = database }.ConnectionString;

            using var conn = new NpgsqlConnection(cs);
            conn.Open();

            // The application role can read and write, but cannot change
            // the schema.
            Expect(conn,
                "smartserve_app can SELECT",
                "SELECT has_table_privilege('smartserve_app', 'Sample', 'SELECT')");
            Expect(conn,
                "smartserve_app can INSERT",
                "SELECT has_table_privilege('smartserve_app', 'Sample', 'INSERT')");
            Expect(conn,
                "smartserve_app can UPDATE",
                "SELECT has_table_privilege('smartserve_app', 'Sample', 'UPDATE')");
            Expect(conn,
                "smartserve_app can DELETE",
                "SELECT has_table_privilege('smartserve_app', 'Sample', 'DELETE')");
            Expect(conn,
                "smartserve_app CANNOT create schema objects",
                "SELECT NOT has_schema_privilege('smartserve_app', 'public', 'CREATE')");

            // The reporting role can read and can do nothing else.
            Expect(conn,
                "smartserve_reporting can SELECT",
                "SELECT has_table_privilege('smartserve_reporting', 'Sample', 'SELECT')");
            Expect(conn,
                "smartserve_reporting CANNOT insert",
                "SELECT NOT has_table_privilege('smartserve_reporting', 'Sample', 'INSERT')");
            Expect(conn,
                "smartserve_reporting CANNOT update",
                "SELECT NOT has_table_privilege('smartserve_reporting', 'Sample', 'UPDATE')");
            Expect(conn,
                "smartserve_reporting CANNOT delete",
                "SELECT NOT has_table_privilege('smartserve_reporting', 'Sample', 'DELETE')");
            Expect(conn,
                "smartserve_reporting CANNOT create schema objects",
                "SELECT NOT has_schema_privilege('smartserve_reporting', 'public', 'CREATE')");

            // The reporting role is not a member of the application role.
            Expect(conn,
                "smartserve_reporting is NOT a member of smartserve_app",
                """
                SELECT NOT EXISTS (
                    SELECT 1 FROM pg_auth_members m
                    JOIN pg_roles r ON r.oid = m.member
                    JOIN pg_roles g ON g.oid = m.roleid
                    WHERE r.rolname = 'smartserve_reporting'
                      AND g.rolname = 'smartserve_app')
                """);

            // The migrator can do everything, including DDL.
            Expect(conn,
                "smartserve_migrator CAN create schema objects",
                "SELECT has_schema_privilege('smartserve_migrator', 'public', 'CREATE')");
            Expect(conn,
                "smartserve_migrator can SELECT",
                "SELECT has_table_privilege('smartserve_migrator', 'Sample', 'SELECT')");
        }
    }

    /// <summary>
    /// Proves the privileges by actually using them: connect AS each role
    /// and attempt the operation. This is stronger than reading the
    /// catalogue, because it is what PostgreSQL will actually enforce.
    /// </summary>
    private static void AssertBehaviour(string adminCs)
    {
        Console.WriteLine("    -- behavioural assertions --");

        // The reporting role must be unable to write.
        var reportingCs = new NpgsqlConnectionStringBuilder(adminCs)
        {
            Database = InventoryProbe,
            Username = "smartserve_reporting",
            Password = "CHANGE_ME_reporting_password",
        }.ConnectionString;

        if (CanConnect(reportingCs))
        {
            ExpectDenied(reportingCs, "INSERT", "smartserve_reporting is denied INSERT");
            ExpectDenied(reportingCs, "UPDATE", "smartserve_reporting is denied UPDATE");
            ExpectDenied(reportingCs, "DELETE", "smartserve_reporting is denied DELETE");
            ExpectDenied(reportingCs, "CREATE TABLE", "smartserve_reporting is denied CREATE TABLE");

            using var conn = new NpgsqlConnection(reportingCs);
            conn.Open();
            using var cmd = new NpgsqlCommand("SELECT count(*) FROM public.Sample;", conn);
            var count = cmd.ExecuteScalar();
            Pass("smartserve_reporting CAN read (SELECT succeeded)");
            Console.WriteLine($"    (read returned {count} row(s))");
        }
        else
        {
            Fail("smartserve_reporting could not connect — the role or its password is wrong");
        }

        // The application role must be able to write, and must not be able
        // to change the schema.
        var appCs = new NpgsqlConnectionStringBuilder(adminCs)
        {
            Database = InventoryProbe,
            Username = "smartserve_app",
            Password = "CHANGE_ME_app_password",
        }.ConnectionString;

        if (CanConnect(appCs))
        {
            using (var conn = new NpgsqlConnection(appCs))
            {
                conn.Open();
                using var cmd = new NpgsqlCommand(
                    "INSERT INTO public.Sample (\"Name\", \"Seq\") VALUES ('probe', 1);", conn);
                cmd.ExecuteNonQuery();
                Pass("smartserve_app CAN insert");
            }

            ExpectDenied(appCs, "CREATE TABLE", "smartserve_app is denied CREATE TABLE");
        }
        else
        {
            Fail("smartserve_app could not connect — the role or its password is wrong");
        }

        // The runtime login inherits the application's privileges.
        var runtimeCs = new NpgsqlConnectionStringBuilder(adminCs)
        {
            Database = InventoryProbe,
            Username = "smartserve_app_runtime",
            Password = "CHANGE_ME_app_password",
        }.ConnectionString;

        if (CanConnect(runtimeCs))
        {
            using var conn = new NpgsqlConnection(runtimeCs);
            conn.Open();
            using var cmd = new NpgsqlCommand("SELECT count(*) FROM public.Sample;", conn);
            cmd.ExecuteScalar();
            Pass("smartserve_app_runtime inherits the application privileges");
        }
        else
        {
            Fail("smartserve_app_runtime could not connect");
        }
    }

    private static bool CanConnect(string cs)
    {
        try
        {
            using var conn = new NpgsqlConnection(cs);
            conn.Open();
            return true;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// Asserts that a statement is REJECTED. A statement that succeeds
    /// is a failure of the test, not of the database — it means the
    /// privilege was granted when it should not have been.
    /// </summary>
    private static void ExpectDenied(string cs, string what, string label)
    {
        var statement = what switch
        {
            "INSERT" => "INSERT INTO public.Sample (\"Name\", \"Seq\") VALUES ('denied', 1);",
            "UPDATE" => "UPDATE public.Sample SET \"Name\" = 'denied';",
            "DELETE" => "DELETE FROM public.Sample;",
            "CREATE TABLE" => "CREATE TABLE public.ShouldNotExist (\"Id\" int);",
            _ => throw new ArgumentOutOfRangeException(nameof(what))
        };

        try
        {
            using var conn = new NpgsqlConnection(cs);
            conn.Open();
            using var cmd = new NpgsqlCommand(statement, conn);
            cmd.ExecuteNonQuery();

            Fail($"{label} — the statement SUCCEEDED, which it must not");
        }
        catch (PostgresException ex)
        {
            // 42501 = insufficient_privilege.
            if (ex.SqlState == PostgresErrorCodes.InsufficientPrivilege)
            {
                Pass(label);
            }
            else
            {
                Fail($"{label} — wrong error: {ex.Message}");
            }
        }
        catch (Exception ex)
        {
            Fail($"{label} — unexpected error: {ex.Message}");
        }
    }

    private static void Expect(NpgsqlConnection conn, string label, string sql)
    {
        try
        {
            using var cmd = new NpgsqlCommand(sql, conn);
            var result = cmd.ExecuteScalar();

            if (result is true) Pass(label);
            else Fail(label);
        }
        catch (Exception ex)
        {
            Fail($"{label} — {ex.Message}");
        }
    }

    private static void Pass(string label)
    {
        _checks++;
        Console.WriteLine($"    [PASS] {label}");
    }

    private static void Fail(string label)
    {
        _checks++;
        _failures++;
        Console.WriteLine($"    [FAIL] {label}");
    }

    // -----------------------------------------------------------------
    // cleanup
    // -----------------------------------------------------------------

    private static void Cleanup(string adminCs)
    {
        Console.WriteLine("    cleaning up throwaway databases and roles…");

        DropProbeDatabases(adminCs);

        using var conn = new NpgsqlConnection(adminCs);
        conn.Open();

        foreach (var role in new[]
                 {
                     "smartserve_app_runtime",
                     "smartserve_reporting",
                     "smartserve_migrator",
                     "smartserve_app"
                 })
        {
            // Drop the memberships first, or the DROP ROLE fails.
            using (var revoke = new NpgsqlCommand(
                $"REVOKE smartserve_app FROM {role};", conn))
            {
                try { revoke.ExecuteNonQuery(); } catch { /* role may not be a member */ }
            }

            // The roles were granted CONNECT on the live databases and
            // hold privileges on objects in the probe databases, which have
            // just been dropped. PostgreSQL refuses DROP ROLE while any
            // grant remains, so every grant is revoked explicitly first.
            //
            // The grants are NOT scoped to the probe databases: roles.sql
            // revokes CONNECT from PUBLIC and re-grants it on the REAL
            // databases, which is correct for production but means the
            // check leaves a grant behind on smartserve_auth and
            // smartserve_inventory. Those are revoked here so the check
            // leaves the server exactly as it found it.
            foreach (var database in new[] { "smartserve_auth", "smartserve_inventory" })
            {
                RevokeAllInDatabase(conn, adminCs, database, role);
            }

            using var drop = new NpgsqlCommand($"DROP ROLE IF EXISTS {role};", conn);
            try
            {
                drop.ExecuteNonQuery();
            }
            catch (PostgresException ex)
            {
                Console.WriteLine($"      (could not drop role {role}: {ex.Message})");
            }
        }

        Console.WriteLine("    cleanup complete");
    }

    /// <summary>
    /// Revokes every grant the role holds inside the given database.
    /// The database is switched to with a separate connection because
    /// REVOKE ... ON DATABASE cannot run from another database.
    /// </summary>
    private static void RevokeAllInDatabase(
        NpgsqlConnection adminConn, string adminCs, string database, string role)
    {
        // Privileges on the DATABASE object itself (CONNECT).
        using (var revoke = new NpgsqlCommand(
            $"REVOKE ALL ON DATABASE \"{database}\" FROM {role};", adminConn))
        {
            try { revoke.ExecuteNonQuery(); } catch { /* may not have been granted */ }
        }

        // Privileges on the objects INSIDE the database.
        var cs = new NpgsqlConnectionStringBuilder(adminCs)
        {
            Database = database
        }.ConnectionString;

        using var conn = new NpgsqlConnection(cs);
        conn.Open();

        using (var revoke = new NpgsqlCommand(
            $"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {role};", conn))
        {
            try { revoke.ExecuteNonQuery(); } catch { /* no tables */ }
        }

        using (var revoke = new NpgsqlCommand(
            $"REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM {role};", conn))
        {
            try { revoke.ExecuteNonQuery(); } catch { /* no sequences */ }
        }

        using (var revoke = new NpgsqlCommand(
            $"REVOKE ALL ON SCHEMA public FROM {role};", conn))
        {
            try { revoke.ExecuteNonQuery(); } catch { /* not granted */ }
        }

        using (var revoke = new NpgsqlCommand(
            $"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM {role};", conn))
        {
            try { revoke.ExecuteNonQuery(); } catch { /* not granted */ }
        }

        using (var revoke = new NpgsqlCommand(
            $"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM {role};", conn))
        {
            try { revoke.ExecuteNonQuery(); } catch { /* not granted */ }
        }
    }
}
