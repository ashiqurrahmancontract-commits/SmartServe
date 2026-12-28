using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using AuthService.Data;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace SmartServe.IntegrationTests;

/// <summary>
/// Hosts the Auth Service in-process against an ISOLATED PostgreSQL test
/// database (<c>smartserve_auth_test</c>).
///
/// Isolation is the point of this class. The live database
/// (<c>smartserve_auth</c>) holds real staff accounts and is never opened by
/// any test: the connection string is rewritten to point at the <c>_test</c>
/// database before the host starts, and the schema in that database is dropped
/// and recreated at the start of each test class.
/// </summary>
public class AuthServiceFactory : WebApplicationFactory<AuthProgram>
{
    /// <summary>The test signing key. Never the production one.</summary>
    public const string SigningKey = "integration-test-signing-key-at-least-32-chars";

    /// <summary>The issuer/audience the test host issues and accepts.</summary>
    public const string Issuer = "smartserve-auth";

    /// <summary>The audience the test host issues and accepts.</summary>
    public const string Audience = "smartserve-internal";

    /// <summary>The connection string pointing at the isolated test database.</summary>
    private readonly string _connectionString;

    /// <summary>Guards the one-time seed so concurrent tests do not race.</summary>
    private int _seeded;

    /// <summary>Completes once the seed has finished.</summary>
    private readonly TaskCompletionSource _seedCompletion =
        new(TaskCreationOptions.RunContinuationsAsynchronously);

    public AuthServiceFactory()
    {
        var baseConnectionString = PostgresTestDatabase.ReadBaseConnectionString();

        if (string.IsNullOrWhiteSpace(baseConnectionString))
        {
            throw new InvalidOperationException(
                "The integration tests need a PostgreSQL connection string. Set the " +
                "SMARTSERVE_TEST_POSTGRES environment variable, or configure " +
                "ConnectionStrings:AuthDb in the AuthService's user secrets.");
        }

        _connectionString = PostgresTestDatabase.ForDatabase(
            baseConnectionString, PostgresTestDatabase.AuthDatabaseName);
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");

        // `UseSetting` writes into the HOST configuration, which is built
        // before `Program.cs` reads `builder.Configuration`. That ordering
        // matters: the service reads the connection string and the JWT
        // settings while its own builder is still being constructed, so a
        // `ConfigureAppConfiguration` callback (which runs later) would be
        // too late and the service would fail to start.
        builder.UseSetting("Jwt:Issuer", Issuer);
        builder.UseSetting("Jwt:Audience", Audience);
        builder.UseSetting("Jwt:SigningKey", SigningKey);
        builder.UseSetting("Jwt:ExpiryMinutes", "60");
        builder.UseSetting("ConnectionStrings:AuthDb", _connectionString);
        builder.UseSetting("Cors:AllowedOrigins:0", "http://localhost:3000");

        builder.ConfigureLogging(logging =>
        {
            logging.SetMinimumLevel(LogLevel.Warning);

            // Capturing the server log to a file makes a failing test
            // diagnosable: the API returns a generic 500 by design, so the
            // underlying exception only exists in the server's log.
            logging.AddProvider(new FileLoggerProvider(
                Path.Combine(Path.GetTempPath(), "smartserve-auth-test.log")));
        });
    }

    /// <summary>
    /// Resets the test database schema and seeds one account per role so the
    /// permission matrix can be exercised end to end.
    ///
    /// The reset drops and recreates the schema in the <c>_test</c> database
    /// only. The live database is never contacted.
    /// </summary>
    public async Task SeedAsync()
    {
        if (Interlocked.Exchange(ref _seeded, 1) == 1)
        {
            // Another caller is seeding (or has already finished). Wait for
            // the in-flight seed to complete rather than racing it.
            await _seedCompletion.Task;
            return;
        }

        try
        {
            await SeedCoreAsync();
        }
        finally
        {
            _seedCompletion.SetResult();
        }
    }

    private async Task SeedCoreAsync()
    {
        using var scope = Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();

        // A clean schema per test class keeps the tests independent. This
        // only ever touches the *_test database.
        //
        // The schema is built by RUNNING THE MIGRATIONS, not by
        // EnsureCreatedAsync(). EnsureCreatedAsync builds the schema from the
        // current EF model, which can drift from the migrations that
        // production actually runs — so the tests would validate a schema
        // that no deployment has. Applying the real migrations keeps the
        // test schema identical to the production schema.
        await db.Database.EnsureDeletedAsync();
        await db.Database.MigrateAsync();

        var users = scope.ServiceProvider.GetRequiredService<
            Microsoft.AspNetCore.Identity.UserManager<AuthService.Models.ApplicationUser>>();

        foreach (var (email, role) in TestUsers.All)
        {
            var user = new AuthService.Models.ApplicationUser
            {
                UserName = email,
                Email = email,
                Name = role,
                Role = role,
                IsActive = true,
                MustResetPassword = false,
            };

            var result = await users.CreateAsync(user, TestUsers.Password);

            if (!result.Succeeded)
            {
                throw new InvalidOperationException(
                    $"Could not seed {role}: {string.Join("; ", result.Errors.Select(e => e.Description))}");
            }
        }
    }
}

/// <summary>The seeded accounts and their shared password.</summary>
public static class TestUsers
{
    /// <summary>
    /// A password that satisfies the configured Identity policy (8 chars, one
    /// uppercase, one digit).
    /// </summary>
    public const string Password = "TestPass1!";

    public const string OwnerEmail = "owner@test.smartserve.local";
    public const string ManagerEmail = "manager@test.smartserve.local";
    public const string KitchenStaffEmail = "kitchen@test.smartserve.local";
    public const string StorekeeperEmail = "storekeeper@test.smartserve.local";

    public static readonly IReadOnlyList<(string Email, string Role)> All = new[]
    {
        (OwnerEmail, AuthService.Models.Roles.Owner),
        (ManagerEmail, AuthService.Models.Roles.Manager),
        (KitchenStaffEmail, AuthService.Models.Roles.KitchenStaff),
        (StorekeeperEmail, AuthService.Models.Roles.Storekeeper),
    };
}
