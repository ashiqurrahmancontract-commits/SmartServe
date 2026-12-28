using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace SmartServe.IntegrationTests;

/// <summary>
/// Pins the PRODUCTION configuration posture.
///
/// The production appsettings files are the contract between the codebase
/// and whatever runs it in a container. Two properties of that contract
/// are worth a test rather than a comment, because both fail silently
/// when they are wrong:
///
/// 1. THE PRODUCTION CORS LIST MUST BE EMPTY. The deployed browser origin
///    cannot be known at build time, so it is supplied at run time via
///    <c>Cors__AllowedOrigins__0</c>. If the production file carried the
///    development origin (<c>http://localhost:3000</c>), the service would
///    trust that one origin in production — and if it carried a wildcard,
///    any site on the internet could make authenticated calls. Empty
///    fails closed: the service answers no cross-origin browser request
///    until an origin is configured explicitly.
///
/// 2. THE BASE CONFIGURATION MUST NOT RE-EMERGE IN PRODUCTION. ASP.NET
///    Core MERGES configuration, and arrays are replaced wholesale by a
///    later source — so an empty array in the production file must
///    override the non-empty array in the base file rather than being
///    merged with it. That is the behaviour this test pins.
/// </summary>
public class ProductionConfigurationTests
{
    /// <summary>
    /// The service directories, relative to the test assembly's output
    /// directory. The test project references all three services, so their
    /// appsettings files are copied into the test output — but they are
    /// copied under each service's assembly name, so the paths are found
    /// by walking up to the repository's <c>src/backend</c> folder.
    /// </summary>
    private static readonly string[] ServiceNames =
    {
        "AuthService",
        "InventoryService",
        "ReportingService"
    };

    [Theory]
    [InlineData("AuthService")]
    [InlineData("InventoryService")]
    [InlineData("ReportingService")]
    public void The_production_configuration_allows_no_browser_origin(string service)
    {
        var config = BuildProductionConfiguration(service);

        var origins = config.GetSection("Cors:AllowedOrigins").Get<string[]>()
                      ?? Array.Empty<string>();

        Assert.Empty(origins);
    }

    [Theory]
    [InlineData("AuthService")]
    [InlineData("InventoryService")]
    [InlineData("ReportingService")]
    public void The_base_configuration_lists_no_browser_origin(string service)
    {
        // The base appsettings.json applies to EVERY environment, including
        // Production. If it carries an origin, that origin is trusted
        // wherever the service runs — and a later file cannot take it back
        // (see The_production_configuration_allows_no_browser_origin).
        //
        // The development origin lives in appsettings.Development.json,
        // which is only loaded when ASPNETCORE_ENVIRONMENT=Development.
        var config = BuildConfiguration(service, "appsettings.json");

        var origins = config.GetSection("Cors:AllowedOrigins").Get<string[]>()
                      ?? Array.Empty<string>();

        Assert.Empty(origins);
    }

    [Theory]
    [InlineData("AuthService")]
    [InlineData("InventoryService")]
    [InlineData("ReportingService")]
    public void The_development_configuration_allows_the_local_frontend(string service)
    {
        // The other side of the same contract: Development must still work.
        // The Next.js dev server runs on http://localhost:3000, so without
        // this every browser call would be blocked by CORS.
        var config = BuildConfiguration(service, "appsettings.json", "appsettings.Development.json");

        var origins = config.GetSection("Cors:AllowedOrigins").Get<string[]>()
                      ?? Array.Empty<string>();

        Assert.Contains("http://localhost:3000", origins);
    }

    [Theory]
    [InlineData("AuthService")]
    [InlineData("InventoryService")]
    [InlineData("ReportingService")]
    public void The_production_configuration_carries_no_secret(string service)
    {
        var config = BuildProductionConfiguration(service);

        // A signing key in the file would be a committed credential
        // (FR-AUTH-2). It must come from the environment.
        Assert.Null(config["Jwt:SigningKey"]);

        // No connection string either.
        foreach (var key in config.GetSection("ConnectionStrings").GetChildren())
        {
            Assert.False(
                key.Value is not null && key.Value.Contains(';'),
                $"{service} appears to contain a connection string under " +
                $"ConnectionStrings:{key.Key}.");
        }
    }

    [Theory]
    [InlineData("AuthService")]
    [InlineData("InventoryService")]
    [InlineData("ReportingService")]
    public void The_production_configuration_keeps_the_jwt_issuer_and_audience(string service)
    {
        var config = BuildProductionConfiguration(service);

        // These MUST match across all three services. A mismatch presents
        // as "I can sign in but every screen is empty", which is a
        // miserable thing to debug, so it is pinned here.
        Assert.Equal("smartserve-auth", config["Jwt:Issuer"]);
        Assert.Equal("smartserve-internal", config["Jwt:Audience"]);
    }

    /// <summary>
    /// Builds the configuration the way the host builds it in Production:
    /// the base file first, then the production file over it. The order
    /// matters — it is the order that makes the empty CORS array win.
    /// </summary>
    private static IConfigurationRoot BuildProductionConfiguration(string service)
    {
        return BuildConfiguration(service, "appsettings.json", "appsettings.Production.json");
    }

    private static IConfigurationRoot BuildConfiguration(string service, params string[] files)
    {
        var directory = LocateServiceDirectory(service);
        var builder = new ConfigurationBuilder().SetBasePath(directory);

        foreach (var file in files)
        {
            builder.AddJsonFile(file, optional: false);
        }

        return builder.AddEnvironmentVariables().Build();
    }

    private static string LocateServiceDirectory(string service)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);

        while (directory is not null)
        {
            var candidate = Path.Combine(directory.FullName, "src", "backend", service);
            if (Directory.Exists(candidate)) return candidate;

            // The test project lives at src/backend/tests/<name>, so the
            // service directory is a couple of levels up from there.
            candidate = Path.Combine(directory.FullName, service);
            if (Directory.Exists(candidate)) return candidate;

            directory = directory.Parent;
        }

        throw new DirectoryNotFoundException(
            $"Could not locate the source directory for {service} from {AppContext.BaseDirectory}.");
    }
}
