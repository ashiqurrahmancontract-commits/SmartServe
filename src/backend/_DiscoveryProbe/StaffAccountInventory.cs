using System;
using Microsoft.Extensions.Configuration;
using Npgsql;
using AuthService.Data;

/// <summary>
/// READ-ONLY inventory of the staff accounts in the local auth database.
///
/// Answers the question a developer actually needs before signing in:
/// which accounts exist, what role each holds, and whether the account can
/// currently be used to log in.
///
/// PASSWORD SAFETY
/// ---------------
/// The `PasswordHash` column is NEVER selected into this process. The query
/// asks the DATABASE for a boolean — `("PasswordHash" IS NOT NULL AND
/// "PasswordHash" <> '')` — and PostgreSQL evaluates it inside the server,
/// so no hash material crosses the wire and nothing is printed or logged.
/// The only password-derived fact reported is that a hash is present, which
/// is what ASP.NET Identity's `SignInManager` needs in order to verify a
/// password at all.
///
/// Nothing here writes, updates, resets, or deletes. It opens a read-only
/// connection and issues a single SELECT.
/// </summary>
internal static class StaffAccountInventory
{
    public static void Run()
    {
        var cfg = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json", optional: true)
            .AddJsonFile("appsettings.Development.json", optional: true)
            .AddUserSecrets(typeof(AuthDbContext).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        var cs = cfg.GetConnectionString("AuthDb");
        if (string.IsNullOrWhiteSpace(cs))
        {
            Console.WriteLine("  Connection string not found.");
            return;
        }

        var builder = new NpgsqlConnectionStringBuilder(cs);
        Console.WriteLine($"  Database         : {builder.Database} @ {builder.Host}:{builder.Port}");
        Console.WriteLine();

        // NOTE: "PasswordHash" is referenced only inside a boolean
        // expression that the server evaluates. Its value never leaves the
        // database and is never bound to a client-side variable.
        const string sql = """
            SELECT "Email",
                   "Name",
                   "Role",
                   "IsActive",
                   "MustResetPassword",
                   "LastLoginAt",
                   "EmailConfirmed",
                   "LockoutEnd",
                   ("PasswordHash" IS NOT NULL AND "PasswordHash" <> '') AS "HasPassword",
                   "LockoutEnabled"
              FROM "AspNetUsers"
             ORDER BY
                   CASE "Role"
                     WHEN 'owner' THEN 0
                     WHEN 'manager' THEN 1
                     WHEN 'kitchen_staff' THEN 2
                     WHEN 'storekeeper' THEN 3
                     ELSE 4
                   END,
                   "Name";
        """;

        try
        {
            using var conn = new NpgsqlConnection(cs);
            conn.Open();

            using var cmd = new NpgsqlCommand(sql, conn);
            using var r = cmd.ExecuteReader();

            var count = 0;
            while (r.Read())
            {
                count++;

                var email = r.GetString(0);
                var name = r.GetString(1);
                var role = r.GetString(2);
                var isActive = r.GetBoolean(3);
                var mustReset = r.GetBoolean(4);
                var lastLogin = r.IsDBNull(5) ? (DateTime?)null : r.GetDateTime(5);
                var emailConfirmed = r.GetBoolean(6);
                var lockoutEnd = r.IsDBNull(7) ? (DateTime?)null : r.GetDateTime(7);
                var hasPassword = r.GetBoolean(8);
                var lockoutEnabled = r.GetBoolean(9);

                Console.WriteLine($"  [{count}] {email}");
                Console.WriteLine($"      Name             : {name}");
                Console.WriteLine($"      Role             : {role}");
                Console.WriteLine($"      IsActive         : {isActive}");
                Console.WriteLine($"      HasPasswordHash  : {hasPassword}");
                Console.WriteLine($"      MustResetPassword: {mustReset}");
                Console.WriteLine($"      EmailConfirmed   : {emailConfirmed}");
                Console.WriteLine($"      LockoutEnabled   : {lockoutEnabled}");
                Console.WriteLine($"      LockoutEnd       : {(lockoutEnd.HasValue ? lockoutEnd.Value.ToString("u") : "—")}");
                Console.WriteLine($"      LastLoginAt      : {(lastLogin.HasValue ? lastLogin.Value.ToString("u") : "never")}");

                // Whether this account could authenticate right now, and why.
                //
                // NOTE: `EmailConfirmed` is deliberately NOT treated as a
                // blocker. `SignIn.RequireConfirmedAccount` is the flag that
                // makes it one, and the effective value in this service is
                // `false` (it is never set explicitly, and
                // `owner@smartserve.local` has signed in successfully with
                // `EmailConfirmed = false`). `LoginPathProbe` reads the
                // live IdentityOptions to confirm this.
                var blockers = new System.Collections.Generic.List<string>();
                if (!isActive) blockers.Add("deactivated");
                if (!hasPassword) blockers.Add("no password hash");
                if (lockoutEnabled && lockoutEnd.HasValue && lockoutEnd.Value > DateTime.UtcNow)
                    blockers.Add("locked out until " + lockoutEnd.Value.ToString("u"));

                Console.WriteLine(
                    blockers.Count == 0
                        ? "      Usable for login : YES (no blocking flags set)"
                        : "      Usable for login : NO — " + string.Join("; ", blockers));
                if (mustReset)
                    Console.WriteLine("      Note             : must reset password on first sign-in");
                if (!emailConfirmed)
                    Console.WriteLine("      Note             : email not confirmed (does NOT block sign-in here)");
                Console.WriteLine();
            }

            Console.WriteLine($"  Total accounts    : {count}");
        }
        catch (Exception ex)
        {
            Console.WriteLine($"  <could not read accounts: {ex.Message}>");
        }
    }
}
