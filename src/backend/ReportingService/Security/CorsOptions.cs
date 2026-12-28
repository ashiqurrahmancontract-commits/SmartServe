using System.ComponentModel.DataAnnotations;

namespace ReportingService.Security;

/// <summary>
/// Browser origins allowed to call this service directly (FE-3).
///
/// The Next.js app runs on its own origin (localhost:3000 in development) and
/// calls the services from the browser, so the services must answer the
/// browser's CORS preflight. The JWT is the real security boundary — CORS only
/// decides which browser origins may *send* a request, it never widens what a
/// caller may do (every endpoint still enforces the SRS §4.1 permission matrix).
///
/// Configured via the "Cors:AllowedOrigins" section, e.g.
///   "Cors": { "AllowedOrigins": [ "http://localhost:3000" ] }
/// Origins are never wildcarded: the API sends an Authorization header, and a
/// wildcard origin cannot be used with credentials.
/// </summary>
public class CorsOptions
{
    public const string SectionName = "Cors";

    /// <summary>
    /// Explicit browser origins permitted to call this service. An empty list
    /// means no cross-origin browser access is granted — the default, which is
    /// correct for a deployment that terminates CORS at a gateway.
    /// </summary>
    public string[] AllowedOrigins { get; set; } = Array.Empty<string>();
}
