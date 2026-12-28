using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using AuthService.Models;

namespace AuthService.Security;

/// <summary>Issues signed JWTs for authenticated staff (FR-AUTH-1).</summary>
public interface ITokenService
{
    /// <summary>
    /// Builds a signed access token carrying the subject, role, and the full
    /// permission set for that role. Embedding the permissions lets the other
    /// services authorize without a database round-trip.
    /// </summary>
    (string Token, DateTime ExpiresAt) CreateToken(string userId, string email, string name, string role);
}

public class TokenService : ITokenService
{
    private readonly JwtOptions _options;

    public TokenService(IOptions<JwtOptions> options)
    {
        _options = options.Value;
    }

    public (string Token, DateTime ExpiresAt) CreateToken(
        string userId, string email, string name, string role)
    {
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, userId),
            new(JwtRegisteredClaimNames.Email, email),
            new(JwtRegisteredClaimNames.UniqueName, email),
            new(ClaimTypes.NameIdentifier, userId),
            new(ClaimTypes.Name, name),
            new(ClaimTypes.Role, role),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString()),
        };

        // One claim per permission so downstream services can authorize from the
        // token alone (FR-AUTH-3).
        claims.AddRange(Permissions.ForRole(role).Select(p => new Claim("permission", p)));

        var now = DateTime.UtcNow;
        var expires = now.AddMinutes(_options.ExpiryMinutes);

        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_options.SigningKey));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);

        var token = new JwtSecurityToken(
            issuer: _options.Issuer,
            audience: _options.Audience,
            claims: claims,
            notBefore: now,
            expires: expires,
            signingCredentials: creds);

        return (new JwtSecurityTokenHandler().WriteToken(token), expires);
    }
}