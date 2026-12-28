using System.Text;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using ReportingService.Data;
using ReportingService.Security;

var builder = WebApplication.CreateBuilder(args);

// ---------------------------------------------------------------- Options
// The JWT signing key is intentionally NOT read from appsettings.json. It must be
// supplied out-of-band (user-secrets locally, Key Vault in a deployment) so no
// key material is ever committed (FR-AUTH-2).
builder.Services.AddOptions<JwtOptions>()
    .Bind(builder.Configuration.GetSection(JwtOptions.SectionName))
    .ValidateDataAnnotations()
    .ValidateOnStart();

// ------------------------------------------------------------------ EF Core
// FR-RPT-5: this service only ever SELECTs. The connection string guard is the
// same fail-fast style as AuthService — the service refuses to start rather
// than surfacing a confusing connection error on the first request.
var connectionString = builder.Configuration.GetConnectionString("ReportingDb")
    ?? throw new InvalidOperationException(
        "Connection string 'ReportingDb' is not configured. Set it via user-secrets; do not commit it.");

builder.Services.AddDbContext<ReportingDbContext>(options =>
{
    // The reporting aggregates are the slowest queries in the system, so the
    // command timeout is set above the default. The timeout is set on the
    // connection string because that is where Npgsql reads it from.
    //
    // NOTE: Npgsql's EnableRetryOnFailure is deliberately NOT enabled here.
    // This service is read-only (FR-RPT-5) and issues no user-initiated
    // transactions, so the retry strategy would be safe to use — but it is
    // left off for consistency with the other two services, and because a
    // retried aggregate query would hold a connection longer than the
    // report is worth. Transient connection loss is handled at the
    // deployment layer: the readiness probe reports "not ready" while
    // PostgreSQL is unreachable.
    var npgsqlConnectionString = new Npgsql.NpgsqlConnectionStringBuilder(connectionString)
    {
        CommandTimeout = 30,
    }.ConnectionString;

    options.UseNpgsql(npgsqlConnectionString);
});

builder.Services.AddScoped<ReportQueries>();

// -------------------------------------------------------------- JWT bearer
var jwtSection = builder.Configuration.GetSection(JwtOptions.SectionName).Get<JwtOptions>()
    ?? throw new InvalidOperationException("Jwt configuration section is missing.");

if (string.IsNullOrWhiteSpace(jwtSection.SigningKey))
{
    throw new InvalidOperationException(
        "Jwt:SigningKey is not configured. Provide it via user-secrets " +
        "(dotnet user-secrets set \"Jwt:SigningKey\" \"<32+ char random value>\"). " +
        "The service will not start with a default key.");
}

builder.Services.AddAuthentication(options =>
    {
        options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
        options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
    })
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = jwtSection.Issuer,
            ValidAudience = jwtSection.Audience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSection.SigningKey)),
            ClockSkew = TimeSpan.FromSeconds(30),
            NameClaimType = System.Security.Claims.ClaimTypes.Name,
            RoleClaimType = System.Security.Claims.ClaimTypes.Role,
        };

        // Answer a failed authentication with the same { code, message } shape
        // the controllers use, instead of the middleware's default empty body.
        options.Events = new JwtBearerEvents
        {
            OnChallenge = async context =>
            {
                // Skip the default handler — it writes an empty 401 body.
                context.HandleResponse();

                if (context.Response.HasStarted)
                {
                    return;
                }

                await JwtStatusCodeResult.WriteUnauthorized(context.HttpContext);
            },
        };
    });

builder.Services.AddAuthorization();

// --------------------------------------------------------------------- CORS
// The Next.js app calls this service from the browser on a different origin,
// so the service must answer its CORS preflight. Allowed origins are
// configuration, never a wildcard: the browser sends an Authorization header,
// and the JWT plus the permission matrix remain the real security boundary.
var corsOrigins = builder.Configuration.GetSection(CorsOptions.SectionName)
    .Get<CorsOptions>()?.AllowedOrigins ?? Array.Empty<string>();

builder.Services.AddCors(options => options.AddDefaultPolicy(policy =>
{
    if (corsOrigins.Length == 0)
    {
        // No configured origin — no cross-origin browser access.
        policy.WithOrigins(Array.Empty<string>());
        return;
    }

    policy.WithOrigins(corsOrigins)
          .AllowAnyHeader()
          .AllowAnyMethod()
          .WithExposedHeaders("Content-Disposition");
}));

// Cost privacy (FR-RPT-3, FE-6): CostShaper nulls the monetary fields for
// Kitchen Staff and Storekeeper, and WhenWritingNull drops those nulls from the
// payload entirely — so the property is absent from the JSON, not present-and-null.
builder.Services.AddControllers()
    .AddJsonOptions(options =>
        options.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull);

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

// ------------------------------------------------- Errors and health checks
// Unhandled exceptions become a generic 500 in Production (the detail is
// logged, never echoed — a stack trace would disclose the schema).
builder.Services.AddExceptionHandler(options =>
{
    options.ConfigureExceptionHandler(
        builder.Environment,
        LoggerFactory.Create(b => b.AddConsole()).CreateLogger("SmartServe.Unhandled"));
});

// Health checks: /health is liveness (process is up), /health/ready is
// readiness (the database actually answers).
builder.Services.AddHealthChecks()
    .AddDatabaseCheck<ReportingDbContext>("reporting-db", tags: new[] { "ready" });

var app = builder.Build();

// ---------------------------------------------------------------- Pipeline
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

// The exception handler must sit first so it wraps everything downstream.
// It turns an unhandled exception into a generic 500 (the detail is logged,
// never echoed to the client).
app.UseExceptionHandler();

app.UseCors();
app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

// Liveness probe — deliberately unauthenticated. Reports only that the
// process is running; it does NOT touch the database.
app.MapGet("/health", () => Results.Ok(new { status = "ok", service = "reporting" }))
   .WithTags("health");

// Readiness probe — verifies the database is reachable. Returns 503 when it is
// not, so an orchestrator stops sending traffic instead of serving errors.
app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready"),
})
.WithTags("health");

// NOTE: unlike AuthService there is deliberately NO Database.MigrateAsync()
// startup call. Applying migrations is a write, and FR-RPT-5 makes this service
// read-only against the Inventory and Auth schemas. Schema ownership stays with
// the Inventory Service.

app.Run();

/// <summary>
/// Exposed so the integration test project can host this service in-process
/// (<c>WebApplicationFactory&lt;Program&gt;</c>). Top-level statements generate
/// an internal Program class in the global namespace, which the test assembly
/// cannot reference and which would collide with the other two services'
/// Program classes. It is therefore given a service-specific namespace.
/// </summary>
namespace ReportingService
{
    public partial class Program
    {
    }
}