using System.Text;
using System.Text.Json.Serialization;
using InventoryService.Data;
using InventoryService.Security;
using InventoryService.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;

var builder = WebApplication.CreateBuilder(args);

// ---------------------------------------------------------------- Options
// The JWT signing key is intentionally NOT read from appsettings.json. It must be
// supplied out-of-band (user-secrets locally, Key Vault in a deployment) so no
// key material is ever committed (FR-AUTH-2).
builder.Services.AddOptions<JwtOptions>()
    .Bind(builder.Configuration.GetSection(JwtOptions.SectionName))
    .ValidateDataAnnotations()
    .ValidateOnStart();

builder.Services.AddSingleton(TimeProvider.System);

// ------------------------------------------------------------------ EF Core
var connectionString = builder.Configuration.GetConnectionString("InventoryDb")
    ?? throw new InvalidOperationException(
        "Connection string 'InventoryDb' is not configured. Set it via user-secrets; do not commit it.");

builder.Services.AddDbContext<InventoryDbContext>(options =>
{
    // A statement that never returns would hold a request thread forever.
    // Twenty seconds is far above the slowest legitimate query (the FEFO
    // batch allocation) and well below any client timeout. The timeout is set
    // on the connection string because that is where Npgsql reads it from.
    //
    // NOTE: Npgsql's EnableRetryOnFailure is deliberately NOT enabled here.
    // This service relies on explicit transactions for its
    // SELECT ... FOR UPDATE row locking (FR-MOV-6, FR-PO-3), and EF Core's
    // retrying execution strategy rejects user-initiated transactions
    // unless every one of them is wrapped in
    // CreateExecutionStrategy().ExecuteAsync(...). Enabling the retry
    // strategy would therefore turn every movement and purchase-order write
    // into a runtime failure. Transient connection loss is handled at the
    // deployment layer instead: the readiness probe reports "not ready" while
    // PostgreSQL is unreachable, and the orchestrator restarts the container.
    var npgsqlConnectionString = new Npgsql.NpgsqlConnectionStringBuilder(connectionString)
    {
        CommandTimeout = 20,
    }.ConnectionString;

    options.UseNpgsql(npgsqlConnectionString);
});

// --------------------------------------------------------------- Services
builder.Services.AddScoped<AlertService>();
builder.Services.AddScoped<MovementService>();
builder.Services.AddScoped<PurchaseOrderService>();
builder.Services.AddScoped<EmailService>();

// SRS schedules periodic alert and expiry evaluation; the job owns its own timer.
builder.Services.AddHostedService<AlertEvaluationJob>();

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

// Cost privacy (FE-6, SRS §4.1 rows 27–28): the response shapers null the
// monetary fields for Kitchen Staff and Storekeeper, and WhenWritingNull drops
// those nulls from the payload entirely — so the property is absent from the
// JSON, not present-and-null. This matches the Reporting Service and the
// contract the frontend's api-client.ts documents.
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
// readiness (the database actually answers). A container that cannot reach
// PostgreSQL must not be reported as ready to receive traffic.
builder.Services.AddHealthChecks()
    .AddDatabaseCheck<InventoryDbContext>("inventory-db", tags: new[] { "ready" });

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
app.MapGet("/health", () => Results.Ok(new { status = "ok", service = "inventory" }))
   .WithTags("health");

// Readiness probe — verifies the database is reachable and the schema is
// present. Returns 503 when it is not, so an orchestrator stops sending
// traffic instead of serving errors.
app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready"),
})
.WithTags("health");

// Applied at startup once a reachable database is configured, so schema drift
// is caught immediately rather than on the first request. Gated to Development
// so a production deploy never mutates the schema implicitly — in Production
// migrations are applied deliberately, out of band (see docs/OPERATIONS.md).
if (app.Environment.IsDevelopment())
{
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();
    await db.Database.MigrateAsync();
}

app.Run();

/// <summary>
/// Exposed so the integration test project can host this service in-process
/// (<c>WebApplicationFactory&lt;Program&gt;</c>). Top-level statements generate
/// an internal Program class in the global namespace, which the test assembly
/// cannot reference and which would collide with the other two services'
/// Program classes. It is therefore given a service-specific namespace.
/// </summary>
namespace InventoryService
{
    public partial class Program
    {
    }
}