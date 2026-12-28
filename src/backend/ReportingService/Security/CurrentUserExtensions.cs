using System.Security.Claims;

namespace ReportingService.Security;

/// <summary>
/// Convenience accessors for the claims carried by a validated JWT — copied
/// from <c>AuthService/Security/CurrentUserExtensions.cs</c>.
/// </summary>
public static class CurrentUserExtensions
{
    public static string? UserId(this ClaimsPrincipal user) =>
        user.FindFirst(ClaimTypes.NameIdentifier)?.Value;

    public static string? Role(this ClaimsPrincipal user) =>
        user.FindFirst(ClaimTypes.Role)?.Value;

    public static string? Email(this ClaimsPrincipal user) =>
        user.FindFirst(ClaimTypes.Email)?.Value;
}