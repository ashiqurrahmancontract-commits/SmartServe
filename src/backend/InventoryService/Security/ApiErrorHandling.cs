using InventoryService.Contracts;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace InventoryService.Security;

/// <summary>
/// The single JSON error shape every failure returns: <c>{ code, message }</c>.
///
/// The frontend's <c>api-client.ts</c> reads <c>code</c> and <c>message</c> off
/// any non-2xx body, so 401/403/500 must use the same shape as the controller
/// errors — otherwise the browser shows a generic "Request failed" instead of
/// the server's explanation.
/// </summary>
public static class ApiErrorHandling
{
    /// <summary>
    /// Configures the unhandled-exception handler.
    ///
    /// The exception itself is logged in full but never echoed to the client:
    /// a stack trace or an EF Core message can disclose table names, column
    /// names and the shape of the database, which is exactly what an attacker
    /// probes for. In Development the detail is included so a developer can
    /// debug locally; in Production the body stays generic.
    /// </summary>
    public static ExceptionHandlerOptions ConfigureExceptionHandler(
        this ExceptionHandlerOptions options,
        IHostEnvironment environment,
        ILogger logger)
    {
        options.ExceptionHandler = async context =>
        {
            var exception = context.Features.Get<IExceptionHandlerFeature>()?.Error;

            if (exception is not null)
            {
                logger.LogError(
                    exception,
                    "Unhandled exception while processing {Method} {Path}.",
                    context.Request.Method,
                    context.Request.Path);
            }

            var message = environment.IsDevelopment() && exception is not null
                ? exception.Message
                : "An unexpected error occurred. Please try again.";

            context.Response.StatusCode = StatusCodes.Status500InternalServerError;
            context.Response.ContentType = "application/json";

            await context.Response.WriteAsJsonAsync(
                new ProblemResponse("internal_error", message),
                context.RequestAborted);
        };

        return options;
    }
}

/// <summary>
/// Writes the 401/403 responses as the same <c>{ code, message }</c> shape the
/// controllers use.
///
/// Without this the JWT bearer middleware answers a challenge with an empty
/// body, and the frontend falls back to its generic message. With it, an
/// expired token says <c>unauthorized</c> and a permission refusal says
/// <c>forbidden</c> — which is also what the frontend's <c>ApiError</c>
/// helpers (<c>isUnauthorized</c> / <c>isForbidden</c>) key off.
/// </summary>
public static class JwtStatusCodeResult
{
    /// <summary>
    /// Builds the 401 handler: "no valid credential was presented".
    /// </summary>
    public static Task WriteUnauthorized(HttpContext context) =>
        Write(context, StatusCodes.Status401Unauthorized, "unauthorized",
            "A valid access token is required for this endpoint.");

    /// <summary>
    /// Builds the 403 handler: "the credential was valid, but this role may not
    /// do this".
    /// </summary>
    public static Task WriteForbidden(HttpContext context) =>
        Write(context, StatusCodes.Status403Forbidden, "forbidden",
            "Your role is not permitted to perform this action.");

    private static async Task Write(HttpContext context, int statusCode, string code, string message)
    {
        if (context.Response.HasStarted)
        {
            // The response is already on the wire; it cannot be rewritten.
            return;
        }

        context.Response.StatusCode = statusCode;
        context.Response.ContentType = "application/json";

        await context.Response.WriteAsJsonAsync(new ProblemResponse(code, message));
    }
}

/// <summary>
/// A readiness check that verifies the database is actually reachable.
///
/// Written against EF Core directly rather than pulled in from
/// <c>Microsoft.Extensions.Diagnostics.HealthChecks.EntityFrameworkCore</c>:
/// the check is a single <c>CanConnectAsync</c> call, and adding a package to
/// all three services for it would widen the dependency surface for no gain.
/// </summary>
public static class DbContextHealthCheck
{
    /// <summary>
    /// Registers a readiness check for <typeparamref name="TContext"/>.
    /// </summary>
    /// <param name="builder">The health-check builder.</param>
    /// <param name="name">The check's name, as it appears in the report.</param>
    /// <param name="tags">Tags the check carries. The readiness probe filters on
    /// the "ready" tag so the liveness probe stays cheap.</param>
    public static IHealthChecksBuilder AddDatabaseCheck<TContext>(
        this IHealthChecksBuilder builder,
        string name,
        string[]? tags = null)
        where TContext : DbContext
    {
        return builder.Add(new HealthCheckRegistration(
            name,
            sp => new DatabaseCheck<TContext>(sp),
            failureStatus: HealthStatus.Unhealthy,
            tags: tags ?? Array.Empty<string>()));
    }

    /// <summary>
    /// The check itself. Holds the service provider so the DbContext is
    /// resolved from a fresh scope on each run.
    /// </summary>
    private sealed class DatabaseCheck<TContext> : IHealthCheck
        where TContext : DbContext
    {
        private readonly IServiceProvider _services;

        public DatabaseCheck(IServiceProvider services) => _services = services;

        public async Task<HealthCheckResult> CheckHealthAsync(
            HealthCheckContext context,
            CancellationToken cancellationToken = default)
        {
            try
            {
                // Resolve from a fresh scope so the check uses the same
                // DbContext configuration (and therefore the same connection
                // string) the application uses.
                using var scope = _services.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<TContext>();

                var reachable = await db.Database.CanConnectAsync(cancellationToken);

                return reachable
                    ? HealthCheckResult.Healthy("The database is reachable.")
                    : HealthCheckResult.Unhealthy("The database did not respond.");
            }
            catch (Exception ex)
            {
                // The failure detail is logged by the health-check middleware;
                // the readiness probe is an operational endpoint, not a public
                // API, so the reason is safe to record here.
                return HealthCheckResult.Unhealthy(
                    "The database is unreachable.",
                    new Exception("The database connection failed.", ex));
            }
        }
    }
}
