using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using ReportingService.Contracts;
using ReportingService.Models;

namespace ReportingService.Security;

/// <summary>
/// Requires the caller's role to hold a given permission per SRS §4.1.
/// Copied from <c>AuthService/Security/RequirePermissionAttribute.cs</c> so both
/// services answer a denial identically.
/// Returns 403 (US-K4) when the JWT is valid but the role is not permitted.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = true)]
public sealed class RequirePermissionAttribute : Attribute, IAuthorizationFilter
{
    private readonly string _permission;

    public RequirePermissionAttribute(string permission)
    {
        _permission = permission;
    }

    public void OnAuthorization(AuthorizationFilterContext context)
    {
        // An unauthenticated caller is 401, handled by the JWT bearer middleware.
        if (context.HttpContext.User.Identity?.IsAuthenticated != true)
        {
            return;
        }

        var role = context.HttpContext.User.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value;

        if (!Permissions.Can(role, _permission))
        {
            context.Result = new ObjectResult(new ProblemResponse(
                "forbidden",
                $"Your role is not permitted to perform '{_permission}'."))
            {
                StatusCode = StatusCodes.Status403Forbidden,
            };
        }
    }
}