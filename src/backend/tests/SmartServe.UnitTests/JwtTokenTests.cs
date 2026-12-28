using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using AuthService.Security;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace SmartServe.UnitTests;

/// <summary>
/// JWT issue and validation (FR-AUTH-1, FR-AUTH-2, FR-AUTH-3).
///
/// The token is the only thing the Inventory and Reporting services trust, so
/// these tests pin what is actually inside it (identity, role, permissions)
/// and what happens when it is malformed, mis-signed, expired, or issued for
/// the wrong audience.
/// </summary>
public class JwtTokenTests
{
    // A 48-character key: comfortably over the 32-character minimum, and the
    // same length all three services are configured with.
    private const string SigningKey = "test-signing-key-that-is-at-least-32-characters-long";

    private static TokenService Service(
        string issuer = "smartserve-auth",
        string audience = "smartserve-internal",
        int expiryMinutes = 60) =>
        new(Options.Create(new JwtOptions
        {
            Issuer = issuer,
            Audience = audience,
            SigningKey = SigningKey,
            ExpiryMinutes = expiryMinutes,
        }));

    private static TokenValidationParameters Validation(
        string issuer = "smartserve-auth",
        string audience = "smartserve-internal",
        string key = SigningKey) => new()
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = issuer,
            ValidAudience = audience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(key)),
            ClockSkew = TimeSpan.Zero,
        };

    // ------------------------------------------------------------------
    // What the token contains
    // ------------------------------------------------------------------

    [Fact]
    public void A_token_carries_the_identity_role_and_permissions()
    {
        var (token, _) = Service().CreateToken("u-1", "owner@smartserve.local", "Ada", "owner");

        var claims = new JwtSecurityTokenHandler().ReadJwtToken(token);

        Assert.Equal("u-1", claims.Claims.First(c => c.Type == JwtRegisteredClaimNames.Sub).Value);
        Assert.Equal("owner@smartserve.local", claims.Claims.First(c => c.Type == JwtRegisteredClaimNames.Email).Value);
        Assert.Equal("owner", claims.Claims.First(c => c.Type == ClaimTypes.Role).Value);
        Assert.Equal("Ada", claims.Claims.First(c => c.Type == ClaimTypes.Name).Value);
    }

    [Fact]
    public void A_token_carries_one_permission_claim_per_granted_permission()
    {
        var (token, _) = Service().CreateToken("u-1", "kitchen@smartserve.local", "Kit", "kitchen_staff");

        var permissions = new JwtSecurityTokenHandler()
            .ReadJwtToken(token)
            .Claims
            .Where(c => c.Type == "permission")
            .Select(c => c.Value)
            .ToHashSet(StringComparer.Ordinal);

        // Exactly the Kitchen Staff set — nothing more, nothing less.
        Assert.Equal(
            AuthService.Models.Permissions.ForRole("kitchen_staff").OrderBy(p => p, StringComparer.Ordinal),
            permissions.OrderBy(p => p, StringComparer.Ordinal));
    }

    [Fact]
    public void An_unknown_role_gets_a_token_with_no_permission_claims()
    {
        var (token, _) = Service().CreateToken("u-1", "x@smartserve.local", "X", "not_a_role");

        var permissions = new JwtSecurityTokenHandler()
            .ReadJwtToken(token)
            .Claims
            .Where(c => c.Type == "permission")
            .ToList();

        Assert.Empty(permissions);
    }

    [Fact]
    public void A_token_is_signed_with_the_configured_key_and_issuer_and_audience()
    {
        var (token, _) = Service("my-issuer", "my-audience")
            .CreateToken("u-1", "a@b.c", "A", "owner");

        var handler = new JwtSecurityTokenHandler();

        // Throws if the signature, issuer, audience or lifetime do not validate.
        var principal = handler.ValidateToken(token, Validation("my-issuer", "my-audience"), out _);

        Assert.Equal("a@b.c", principal.FindFirst(ClaimTypes.Email)?.Value);
    }

    [Fact]
    public void The_expiry_is_the_configured_lifetime_from_now()
    {
        var before = DateTime.UtcNow;
        var (_, expiresAt) = Service(expiryMinutes: 30).CreateToken("u-1", "a@b.c", "A", "owner");
        var after = DateTime.UtcNow;

        Assert.InRange(expiresAt, before.AddMinutes(30), after.AddMinutes(30));
    }

    [Fact]
    public void Every_token_gets_a_distinct_jti()
    {
        var service = Service();

        var (first, _) = service.CreateToken("u-1", "a@b.c", "A", "owner");
        var (second, _) = service.CreateToken("u-1", "a@b.c", "A", "owner");

        var handler = new JwtSecurityTokenHandler();
        var firstJti = handler.ReadJwtToken(first).Claims.First(c => c.Type == JwtRegisteredClaimNames.Jti).Value;
        var secondJti = handler.ReadJwtToken(second).Claims.First(c => c.Type == JwtRegisteredClaimNames.Jti).Value;

        Assert.NotEqual(firstJti, secondJti);
    }

    // ------------------------------------------------------------------
    // Validation failures — each must be rejected
    // ------------------------------------------------------------------

    [Fact]
    public void A_token_signed_with_a_different_key_is_rejected()
    {
        var (token, _) = Service().CreateToken("u-1", "a@b.c", "A", "owner");

        var handler = new JwtSecurityTokenHandler();

        Assert.ThrowsAny<SecurityTokenException>(() =>
            handler.ValidateToken(token, Validation(key: "a-completely-different-signing-key-32-chars!!"), out _));
    }

    [Fact]
    public void A_token_from_another_issuer_is_rejected()
    {
        var (token, _) = Service(issuer: "someone-else").CreateToken("u-1", "a@b.c", "A", "owner");

        var handler = new JwtSecurityTokenHandler();

        Assert.ThrowsAny<SecurityTokenException>(() =>
            handler.ValidateToken(token, Validation(), out _));
    }

    [Fact]
    public void A_token_for_another_audience_is_rejected()
    {
        var (token, _) = Service(audience: "another-audience").CreateToken("u-1", "a@b.c", "A", "owner");

        var handler = new JwtSecurityTokenHandler();

        Assert.ThrowsAny<SecurityTokenException>(() =>
            handler.ValidateToken(token, Validation(), out _));
    }

    [Fact]
    public void An_expired_token_is_rejected()
    {
        // A token whose lifetime is already over. ClockSkew is zero in these
        // parameters so the test is deterministic.
        var expired = new JwtSecurityToken(
            issuer: "smartserve-auth",
            audience: "smartserve-internal",
            claims: new[] { new Claim(JwtRegisteredClaimNames.Sub, "u-1"), new Claim(ClaimTypes.Role, "owner") },
            notBefore: DateTime.UtcNow.AddHours(-2),
            expires: DateTime.UtcNow.AddHours(-1),
            signingCredentials: new SigningCredentials(
                new SymmetricSecurityKey(Encoding.UTF8.GetBytes(SigningKey)),
                SecurityAlgorithms.HmacSha256));

        var token = new JwtSecurityTokenHandler().WriteToken(expired);

        var handler = new JwtSecurityTokenHandler();

        Assert.ThrowsAny<SecurityTokenException>(() =>
            handler.ValidateToken(token, Validation(), out _));
    }

    [Fact]
    public void A_token_without_a_signature_is_rejected()
    {
        var unsigned = new JwtSecurityToken(
            issuer: "smartserve-auth",
            audience: "smartserve-internal",
            claims: new[] { new Claim(ClaimTypes.Role, "owner") },
            notBefore: DateTime.UtcNow.AddMinutes(-1),
            expires: DateTime.UtcNow.AddMinutes(60));

        var token = new JwtSecurityTokenHandler().WriteToken(unsigned);

        var handler = new JwtSecurityTokenHandler();

        Assert.ThrowsAny<SecurityTokenException>(() =>
            handler.ValidateToken(token, Validation(), out _));
    }

    [Theory]
    [InlineData("")]
    [InlineData("not-a-jwt")]
    [InlineData("a.b.c")]
    public void A_malformed_token_is_rejected(string malformed)
    {
        var handler = new JwtSecurityTokenHandler();

        Assert.ThrowsAny<Exception>(() =>
            handler.ValidateToken(malformed, Validation(), out _));
    }

    // ------------------------------------------------------------------
    // The signing key must never be a committed default
    // ------------------------------------------------------------------

    [Fact]
    public void The_signing_key_must_be_at_least_32_characters()
    {
        var options = new JwtOptions { SigningKey = "too-short" };

        var results = new List<System.ComponentModel.DataAnnotations.ValidationResult>();
        var valid = System.ComponentModel.DataAnnotations.Validator.TryValidateObject(
            options,
            new System.ComponentModel.DataAnnotations.ValidationContext(options),
            results,
            validateAllProperties: true);

        Assert.False(valid);
        Assert.Contains(results, r => r.ErrorMessage!.Contains("32"));
    }

    [Fact]
    public void The_signing_key_is_required()
    {
        var options = new JwtOptions { SigningKey = string.Empty };

        var results = new List<System.ComponentModel.DataAnnotations.ValidationResult>();
        var valid = System.ComponentModel.DataAnnotations.Validator.TryValidateObject(
            options,
            new System.ComponentModel.DataAnnotations.ValidationContext(options),
            results,
            validateAllProperties: true);

        Assert.False(valid);
    }
}
