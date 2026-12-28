using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using InventoryService.Contracts;
using InventoryService.Models;
using InventoryService.Security;
using InventoryService.Services;

namespace InventoryService.Controllers;

/// <summary>
/// Shared plumbing for the inventory controllers: cost-privacy shaping (FE-6)
/// and the ServiceError → HTTP status mapping.
/// </summary>
[Authorize]
[ApiController]
[Produces("application/json")]
public abstract class ApiControllerBase : ControllerBase
{
    /// <summary>
    /// Whether the caller may receive cost figures. Derived from the JWT role via
    /// the same matrix AuthService uses, so Kitchen Staff and Storekeeper never
    /// receive cost fields — the values are nulled during shaping rather than
    /// hidden by the client (FE-6, SRS rows 27–28).
    /// </summary>
    protected bool CanViewCosts => Permissions.CanViewCosts(User.Role());

    /// <summary>Actor id stamped onto every movement (FR-MOV-8).</summary>
    protected string ActorUserId =>
        User.UserId() ?? throw new InvalidOperationException("Authenticated principal has no name identifier claim.");

    protected string ActorRole => User.Role() ?? string.Empty;

    /// <summary>
    /// Translates a service result into an <see cref="ActionResult"/>, mapping the
    /// error's status code. 400 covers every validation/integrity rule, 403 a
    /// permission refusal (US-K4), 404 a missing subject, 409 a state conflict.
    /// </summary>
    protected ActionResult<T> FromResult<T>(ServiceResult<T> result) =>
        result.IsSuccess ? Ok(result.Value) : Problem(result.Error!);

    /// <summary>Non-generic variant, for results carrying no payload.</summary>
    protected ActionResult FromVoid(ServiceResult<Unit> result) =>
        result.IsSuccess ? NoContent() : Problem(result.Error!);

    protected ObjectResult Problem(ServiceError error) =>
        new ObjectResult(new ProblemResponse(error.Code, error.Message))
        {
            StatusCode = error.StatusCode,
        };
}