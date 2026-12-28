using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using InventoryService.Contracts;
using InventoryService.Models;

namespace InventoryService.Security;

/// <summary>
/// Requires the caller's role to hold a given permission per SRS §4.1.
/// Returns 403 (US-K4) when the JWT is valid but the role is not permitted.
///
/// Copied verbatim from <c>AuthService/Security/RequirePermissionAttribute.cs</c>;
/// it evaluates the same <see cref="Permissions"/> matrix so both services reach
/// identical authorization decisions.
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