using System.ComponentModel.DataAnnotations;

namespace ReportingService.Security;

/// <summary>
/// JWT bearer configuration (FR-AUTH-1, FR-AUTH-2) — copied from
/// <c>AuthService/Security/JwtOptions.cs</c>.
///
/// The signing key is never committed: it is supplied through user-secrets or
/// Key Vault via the <c>Jwt__SigningKey</c> configuration value. If it is
/// missing the service refuses to start rather than falling back to a
/// development default, so a real deployment can never run on a known key.
///
/// Issuer/Audience must match the Auth Service exactly, otherwise every token
/// AuthService issues fails validation here.
/// </summary>
public class JwtOptions
{
    public const string SectionName = "Jwt";

    /// <summary>Token issuer, e.g. "smartserve-auth".</summary>
    [Required]
    public string Issuer { get; set; } = string.Empty;

    /// <summary>Token audience, e.g. "smartserve-internal".</summary>
    [Required]
    public string Audience { get; set; } = string.Empty;

    /// <summary>
    /// HMAC-SHA256 signing key. Supplied out-of-band; never in appsettings.json
    /// committed to source control (FR-AUTH-2).
    /// </summary>
    [Required]
    [MinLength(32, ErrorMessage = "Jwt:SigningKey must be at least 32 characters.")]
    public string SigningKey { get; set; } = string.Empty;

    /// <summary>Access token lifetime in minutes.</summary>
    [Range(1, 1440)]
    public int ExpiryMinutes { get; set; } = 60;
}