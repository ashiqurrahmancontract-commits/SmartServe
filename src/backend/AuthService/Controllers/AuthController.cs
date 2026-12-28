using System.IdentityModel.Tokens.Jwt;
using AuthService.Contracts;
using AuthService.Models;
using AuthService.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using AuthService.Data;

namespace AuthService.Controllers;

/// <summary>
/// Authentication and user administration (FR-AUTH-1..10, FR-ERS-1..4).
///
/// Authorization follows SRS §4.1 via <see cref="RequirePermissionAttribute"/>.
/// </summary>
[ApiController]
[Route("api/auth")]
public class AuthController : ControllerBase
{
    private readonly UserManager<ApplicationUser> _users;
    private readonly SignInManager<ApplicationUser> _signIn;
    private readonly ITokenService _tokens;
    private readonly AuthDbContext _db;

    public AuthController(
        UserManager<ApplicationUser> users,
        SignInManager<ApplicationUser> signIn,
        ITokenService tokens,
        AuthDbContext db)
    {
        _users = users;
        _signIn = signIn;
        _tokens = tokens;
        _db = db;
    }

    // ------------------------------------------------------------ Login

    /// <summary>FR-AUTH-1: exchange credentials for a signed JWT.</summary>
    [HttpPost("login")]
    [AllowAnonymous]
    public async Task<ActionResult<LoginResponse>> Login(LoginRequest request)
    {
        var user = await _users.FindByEmailAsync(request.Email);

        // Deliberately generic message: do not reveal whether the account exists.
        if (user is null)
        {
            return Unauthorized(new ProblemResponse("invalid_credentials", "Invalid email or password."));
        }

        // FR-AUTH-6: deactivated accounts cannot sign in, even with a valid password.
        if (!user.IsActive)
        {
            return Unauthorized(new ProblemResponse(
                "account_deactivated",
                "This account has been deactivated. Contact an owner."));
        }

        var result = await _signIn.CheckPasswordSignInAsync(user, request.Password, lockoutOnFailure: true);
        if (!result.Succeeded)
        {
            return Unauthorized(new ProblemResponse("invalid_credentials", "Invalid email or password."));
        }

        user.LastLoginAt = DateTime.UtcNow;
        await _users.UpdateAsync(user);

        var (token, expires) = _tokens.CreateToken(user.Id, user.Email!, user.Name, user.Role);

        return Ok(new LoginResponse(token, expires, UserResponse.From(user)));
    }

    /// <summary>FR-AUTH-7: the caller's own profile.</summary>
    [HttpGet("me")]
    [Authorize]
    public async Task<ActionResult<UserResponse>> Me()
    {
        var id = User.UserId();
        var user = await _users.FindByIdAsync(id!);
        if (user is null)
        {
            return Unauthorized(new ProblemResponse("unknown_user", "The account no longer exists."));
        }

        return Ok(UserResponse.From(user));
    }

    /// <summary>FR-AUTH-8: change own password.</summary>
    [HttpPost("me/password")]
    [Authorize]
    [RequirePermission(Permissions.EditOwnProfile)]
    public async Task<IActionResult> ChangePassword(ChangePasswordRequest request)
    {
        var user = await _users.FindByIdAsync(User.UserId()!);
        if (user is null)
        {
            return Unauthorized(new ProblemResponse("unknown_user", "The account no longer exists."));
        }

        var change = await _users.ChangePasswordAsync(user, request.CurrentPassword, request.NewPassword);
        if (!change.Succeeded)
        {
            return BadRequest(new ProblemResponse("password_change_failed",
                string.Join("; ", change.Errors.Select(e => e.Description))));
        }

        user.MustResetPassword = false;
        await _users.UpdateAsync(user);

        return NoContent();
    }

    /// <summary>
    /// FR-ERS-2: request erasure of the caller's own account. The account is
    /// disabled from signing in immediately; an owner actions the request.
    /// </summary>
    [HttpPost("me/erasure")]
    [Authorize]
    [RequirePermission(Permissions.RequestOwnErasure)]
    public async Task<IActionResult> RequestOwnErasure(CancellationToken ct)
    {
        var user = await _users.FindByIdAsync(User.UserId()!);
        if (user is null)
        {
            return Unauthorized(new ProblemResponse("unknown_user", "The account no longer exists."));
        }

        // FR-AUTH-9: the owner role must never be erasable — there is no other
        // owner to action the request, so it is refused outright.
        if (user.Role == Roles.Owner)
        {
            return BadRequest(new ProblemResponse(
                "owner_not_erasable",
                "The owner account cannot be erased. Transfer ownership to another account first."));
        }

        // One open request per user.
        var alreadyOpen = await _db.ErasureRequests
            .AnyAsync(r => r.SubjectUserId == user.Id && r.Status == "Pending", ct);
        if (alreadyOpen)
        {
            return Conflict(new ProblemResponse(
                "erasure_already_pending", "An erasure request is already pending for this account."));
        }

        _db.ErasureRequests.Add(new ErasureRequest
        {
            SubjectUserId = user.Id,
            RequestedAt = DateTime.UtcNow,
            Status = "Pending",
        });
        await _db.SaveChangesAsync(ct);

        // FR-ERS-2: sign-in stops immediately.
        user.IsActive = false;
        await _users.UpdateAsync(user);

        return Accepted(new ProblemResponse(
            "erasure_requested",
            "Your erasure request has been recorded and your sign-in is now disabled."));
    }

    // ------------------------------------------------- User administration

    /// <summary>FR-AUTH-5: list staff accounts (owners only).</summary>
    [HttpGet("users")]
    [Authorize]
    [RequirePermission(Permissions.InviteUser)]
    public async Task<ActionResult<IReadOnlyCollection<UserResponse>>> ListUsers()
    {
        var users = await _users.Users
            .OrderBy(u => u.Name)
            .Select(u => new UserResponse(
                u.Id, u.Name, u.Email ?? "", u.Role, u.IsActive, u.MustResetPassword,
                u.LastLoginAt, Permissions.ForRole(u.Role), Permissions.CanViewCosts(u.Role)))
            .ToListAsync();

        return Ok(users);
    }

    /// <summary>FR-AUTH-4: invite a staff account (owners only).</summary>
    [HttpPost("users")]
    [Authorize]
    [RequirePermission(Permissions.InviteUser)]
    public async Task<ActionResult<UserResponse>> CreateUser(CreateUserRequest request)
    {
        if (!Roles.All.Contains(request.Role))
        {
            return BadRequest(new ProblemResponse("invalid_role", $"'{request.Role}' is not a valid role."));
        }

        var user = new ApplicationUser
        {
            UserName = request.Email,
            Email = request.Email,
            Name = request.Name,
            Role = request.Role,
            IsActive = true,
            MustResetPassword = true,
        };

        var created = await _users.CreateAsync(user, request.TemporaryPassword);
        if (!created.Succeeded)
        {
            return BadRequest(new ProblemResponse("user_create_failed",
                string.Join("; ", created.Errors.Select(e => e.Description))));
        }

        return CreatedAtAction(nameof(ListUsers), new { id = user.Id }, UserResponse.From(user));
    }

    /// <summary>FR-AUTH-4: edit a staff account.</summary>
    [HttpPut("users/{id}")]
    [Authorize]
    [RequirePermission(Permissions.InviteUser)]
    public async Task<ActionResult<UserResponse>> UpdateUser(string id, UpdateUserRequest request)
    {
        var user = await _users.FindByIdAsync(id);
        if (user is null)
        {
            return NotFound(new ProblemResponse("not_found", "User not found."));
        }

        if (request.Role is not null)
        {
            if (!Roles.All.Contains(request.Role))
            {
                return BadRequest(new ProblemResponse("invalid_role", $"'{request.Role}' is not a valid role."));
            }

            // SRS §4.1 row 2 — the owner must not be able to lock themselves out.
            if (user.Role == Roles.Owner && request.Role != Roles.Owner)
            {
                return BadRequest(new ProblemResponse(
                    "owner_role_locked", "The owner role cannot be changed away from the last owner."));
            }

            user.Role = request.Role;
        }

        if (request.Name is not null)
        {
            user.Name = request.Name.Trim();
        }

        if (request.Email is not null)
        {
            var emailResult = await _users.SetEmailAsync(user, request.Email);
            if (!emailResult.Succeeded)
            {
                return BadRequest(new ProblemResponse("email_update_failed",
                    string.Join("; ", emailResult.Errors.Select(e => e.Description))));
            }
            await _users.SetUserNameAsync(user, request.Email);
        }

        if (request.IsActive is bool isActive && isActive != user.IsActive)
        {
            // FR-AUTH-6 / SRS row 2 — never allow deactivating your own account.
            if (!isActive && user.Id == User.UserId())
            {
                return BadRequest(new ProblemResponse(
                    "cannot_deactivate_self", "You cannot deactivate your own account."));
            }

            // SRS §4.1 row 2 — the owner account must stay usable.
            if (!isActive && user.Role == Roles.Owner)
            {
                return BadRequest(new ProblemResponse(
                    "owner_not_deactivatable", "The owner account cannot be deactivated."));
            }

            user.IsActive = isActive;
        }

        var result = await _users.UpdateAsync(user);
        if (!result.Succeeded)
        {
            return BadRequest(new ProblemResponse("user_update_failed",
                string.Join("; ", result.Errors.Select(e => e.Description))));
        }

        return Ok(UserResponse.From(user));
    }

    /// <summary>FR-AUTH-3: reset another user's password (owners only).</summary>
    [HttpPost("users/{id}/reset-password")]
    [Authorize]
    [RequirePermission(Permissions.ResetUserPassword)]
    public async Task<IActionResult> ResetPassword(string id, ResetPasswordRequest request)
    {
        var user = await _users.FindByIdAsync(id);
        if (user is null)
        {
            return NotFound(new ProblemResponse("not_found", "User not found."));
        }

        var token = await _users.GeneratePasswordResetTokenAsync(user);
        var result = await _users.ResetPasswordAsync(user, token, request.NewPassword);
        if (!result.Succeeded)
        {
            return BadRequest(new ProblemResponse("password_reset_failed",
                string.Join("; ", result.Errors.Select(e => e.Description))));
        }

        user.MustResetPassword = true;
        await _users.UpdateAsync(user);

        return NoContent();
    }

    // --------------------------------------------------- Erasure requests

    /// <summary>FR-ERS-3: list pending erasure requests (owners only).</summary>
    [HttpGet("erasure-requests")]
    [Authorize]
    [RequirePermission(Permissions.InviteUser)]
    public async Task<ActionResult<IReadOnlyCollection<ErasureRequestResponse>>> ListErasureRequests()
    {
        // Materialise the name lookup first: a TryGetValue with an inline `out`
        // cannot be translated into a SQL expression tree.
        var names = await _users.Users
            .Select(u => new { u.Id, u.Name })
            .ToDictionaryAsync(u => u.Id, u => u.Name);

        var requests = await _db.ErasureRequests
            .OrderByDescending(r => r.RequestedAt)
            .Select(r => new ErasureRequestResponse(
                r.Id,
                r.SubjectUserId,
                r.SubjectUserId,
                r.RequestedAt,
                r.ProcessedAt,
                r.Status,
                r.ProcessedByUserId))
            .ToListAsync();

        var shaped = requests
            .Select(r => r with
            {
                SubjectName = names.TryGetValue(r.SubjectUserId, out var n) ? n : "Unknown",
            })
            .ToList();

        return Ok(shaped);
    }
}