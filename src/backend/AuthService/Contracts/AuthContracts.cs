using System.ComponentModel.DataAnnotations;
using AuthService.Models;

namespace AuthService.Contracts;

// ---------------------------------------------------------------- Requests

// NOTE on the attribute target: DataAnnotations on a positional record MUST be
// applied with `[param: ...]`, not `[property: ...]`. ASP.NET Core's MVC record
// validation reads validation metadata from the primary constructor parameter;
// when it finds property-targeted metadata on a record it throws
// ("Record type '...' has validation metadata defined on property '...' that
// will be ignored") and every request to that endpoint returns HTTP 500.

public record LoginRequest(
    [param: Required, EmailAddress] string Email,
    [param: Required, MinLength(8)] string Password);

public record CreateUserRequest(
    [param: Required, MinLength(2), MaxLength(100)] string Name,
    [param: Required, EmailAddress] string Email,
    [param: Required] string Role,
    [param: Required, MinLength(8)] string TemporaryPassword);

public record UpdateUserRequest(
    [param: MinLength(2), MaxLength(100)] string? Name,
    [param: EmailAddress] string? Email,
    string? Role,
    bool? IsActive);

public record ChangePasswordRequest(
    [param: Required] string CurrentPassword,
    [param: Required, MinLength(8)] string NewPassword);

public record ResetPasswordRequest(
    [param: Required, MinLength(8)] string NewPassword);

// ---------------------------------------------------------------- Responses

/// <summary>
/// Login result. The permission list is included so the frontend can render an
/// accurate access summary without duplicating the matrix client-side.
/// </summary>
public record LoginResponse(
    string Token,
    DateTime ExpiresAt,
    UserResponse User);

public record UserResponse(
    string Id,
    string Name,
    string Email,
    string Role,
    bool IsActive,
    bool MustResetPassword,
    DateTime? LastLoginAt,
    IReadOnlyCollection<string> GrantedPermissions,
    bool CanViewCosts)
{
    public static UserResponse From(ApplicationUser user) => new(
        user.Id,
        user.Name,
        user.Email ?? string.Empty,
        user.Role,
        user.IsActive,
        user.MustResetPassword,
        user.LastLoginAt,
        Models.Permissions.ForRole(user.Role),
        Models.Permissions.CanViewCosts(user.Role));
}

public record ErasureRequestResponse(
    int Id,
    string SubjectUserId,
    string SubjectName,
    DateTime RequestedAt,
    DateTime? ProcessedAt,
    string Status,
    string? ProcessedByUserId);

/// <summary>Shape returned when the caller's role lacks a permission (US-K4).</summary>
public record ProblemResponse(string Code, string Message);