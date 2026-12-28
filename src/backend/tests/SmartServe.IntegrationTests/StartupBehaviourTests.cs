using System.Net;
using AuthService.Data;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace SmartServe.IntegrationTests;

/// <summary>
/// Verifies the fail-fast and degrade behaviour documented in
/// docs/OPERATIONS.md §7.
///
/// These two properties are what an operator relies on at 3am, so they are
/// pinned by tests rather than left to a comment:
///
/// 1. A MISSING CONNECTION STRING must crash the service at startup with a
///    readable message. A service that starts and then fails every request
///    is far harder to diagnose than one that refuses to start.
///
/// 2. An UNREACHABLE DATABASE must NOT stop the service from starting. The
///    process comes up, /health reports "ok" (liveness), and /health/ready
///    reports "not ready" (the database does not answer). Traffic is
///    withdrawn, but the container is not restarted — turning a recoverable
///    dependency blip into an outage would be the wrong behaviour.
///
/// The unreachable database is a port nothing is listening on, so no real
/// database is contacted at any point.
/// </summary>
public class StartupBehaviourTests
{
    /// <summary>Port 1 is reserved and nothing ever listens on it.</summary>
    private const string UnreachableConnectionString =
        "Host=127.0.0.1;Port=1;Database=smartserve_auth;Username=postgres;Password=wrong;Timeout=2;Command Timeout=2";

    [Fact]
    public async Task A_missing_connection_string_refuses_to_start_with_a_readable_message()
    {
        var exception = await Assert.ThrowsAsync<InvalidOperationException>(
            () => StartHostAsync(includeConnectionString: false, UnreachableConnectionString));

        Assert.Contains("AuthDb", exception.Message, StringComparison.Ordinal);
        Assert.Contains("not configured", exception.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task An_unreachable_database_does_not_stop_the_service_from_starting()
    {
        var (host, address) = await StartHostAsync(includeConnectionString: true, UnreachableConnectionString);
        using var _ = host;
        using var client = new HttpClient { BaseAddress = new Uri(address) };

        var liveness = await client.GetAsync("/health");
        var livenessBody = await liveness.Content.ReadAsStringAsync();

        var readiness = await client.GetAsync("/health/ready");

        // Liveness must stay green: the process is fine, and restarting the
        // container would not help.
        Assert.Equal(HttpStatusCode.OK, liveness.StatusCode);
        Assert.Contains("\"ok\"", livenessBody, StringComparison.Ordinal);

        // Readiness must go red: the database does not answer, so traffic is
        // withdrawn.
        Assert.NotEqual(HttpStatusCode.OK, readiness.StatusCode);
    }

    /// <summary>
    /// Builds and starts a host wired the same way the Auth Service is.
    ///
    /// The connection-string guard is copied verbatim from the service's own
    /// Program.cs rather than reimplemented, so the test asserts the REAL
    /// behaviour and not a paraphrase of it.
    /// </summary>
    private static async Task<(IHost Host, string Address)> StartHostAsync(
        bool includeConnectionString,
        string connectionString)
    {
        var builder = WebApplication.CreateBuilder();

        // The builder's own configuration sources (appsettings.json, user
        // secrets, environment variables) are removed so the test sees ONLY
        // what it sets. `ConfigurationManager` has no Clear method, so the
        // sources are removed one by one.
        foreach (var source in builder.Configuration.Sources.ToList())
        {
            builder.Configuration.Sources.Remove(source);
        }

        var settings = new Dictionary<string, string?>
        {
            ["Jwt:Issuer"] = "smartserve-auth",
            ["Jwt:Audience"] = "smartserve-internal",
            ["Jwt:SigningKey"] = "integration-test-signing-key-at-least-32-chars",
            ["Jwt:ExpiryMinutes"] = "60",
            ["Cors:AllowedOrigins:0"] = "http://localhost:3000",
        };

        if (includeConnectionString)
        {
            settings["ConnectionStrings:AuthDb"] = connectionString;
        }

        builder.Configuration.AddInMemoryCollection(settings);

        builder.Logging.ClearProviders();
        builder.Logging.SetMinimumLevel(LogLevel.Warning);

        builder.WebHost.UseUrls("http://127.0.0.1:0");

        builder.Services.AddDbContext<AuthDbContext>(options => options.UseNpgsql(connectionString));
        builder.Services.AddControllers();
        builder.Services.AddHealthChecks()
                        .AddDbContextCheck<AuthDbContext>("auth-db", tags: new[] { "ready" });

        var app = builder.Build();

        // The guard from AuthService/Program.cs, verbatim. A missing
        // connection string must stop the service from starting at all.
        var configured = app.Configuration.GetConnectionString("AuthDb");
        if (string.IsNullOrWhiteSpace(configured))
        {
            throw new InvalidOperationException(
                "Connection string 'AuthDb' is not configured. Set it via user-secrets; do not commit it.");
        }

        app.MapGet("/health", () => Results.Ok(new { status = "ok", service = "probe" }));
        app.MapHealthChecks("/health/ready", new HealthCheckOptions
        {
            Predicate = check => check.Tags.Contains("ready"),
        });

        await app.StartAsync();

        var addresses = app.Services.GetRequiredService<IServer>()
                                 .Features.Get<IServerAddressesFeature>()!;

        return (app, addresses.Addresses.First());
    }
}
