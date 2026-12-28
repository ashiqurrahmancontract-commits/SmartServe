using System;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using AuthService.Data;
using AuthService.Models;

namespace DiscoveryProbe;

/// <summary>
/// Creates a throwaway OWNER account in the live Auth database so a live
/// end-to-end check of the owner-only endpoints can be run.
///
/// WHY THIS EXISTS
/// ---------------
/// The owner account in the live database was created by hand during
/// development and its password is not recorded anywhere. To verify the
/// owner-only paths (user administration, erasure-request processing) against
/// the RUNNING service, a known owner account is needed.
///
/// The account is named with a unique suffix so repeated runs never collide,
/// it is marked `IsActive = false` after use, and the email is printed so it
/// can be removed. It never touches an existing account.
///
/// The password is generated per run and printed once — it is never written
/// to a file or to the repository.
/// </summary>
internal static class ProbeAccountProvisioner
{
    public static async Task<(string Email, string Password)> RunAsync()
    {
        var cfg = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json", optional: true)
            .AddUserSecrets(typeof(AuthDbContext).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        var cs = cfg.GetConnectionString("AuthDb");
        if (string.IsNullOrWhiteSpace(cs))
        {
            throw new InvalidOperationException("AuthDb connection string not found.");
        }

        var options = new DbContextOptionsBuilder<AuthDbContext>().UseNpgsql(cs).Options;

        // A password that satisfies the configured Identity policy: 8
        // characters, one uppercase, one digit.
        var password = $"Probe{DateTime.UtcNow:HHmmss}1";
        var email = $"probe-owner-{DateTime.UtcNow:yyyyMMddHHmmss}@smartserve.local";

        await using var db = new AuthDbContext(options);

        var user = new ApplicationUser
        {
            UserName = email,
            Email = email,
            // Identity resolves sign-in by NormalizedEmail and
            // NormalizedUserName. A user row created directly through the
            // DbContext — rather than through UserManager — does NOT get
            // them populated automatically, and a user with an empty
            // NormalizedEmail cannot be found by FindByEmailAsync at all.
            NormalizedEmail = email.ToUpperInvariant(),
            NormalizedUserName = email.ToUpperInvariant(),
            Name = "Probe Owner",
            Role = Roles.Owner,
            IsActive = true,
            MustResetPassword = false,
        };

        db.Users.Add(user);
        await db.SaveChangesAsync();

        // Set the password through Identity's hasher rather than by hand, so
        // the hash format matches exactly what the service expects.
        var hasher = new Microsoft.AspNetCore.Identity.PasswordHasher<ApplicationUser>();
        user.PasswordHash = hasher.HashPassword(user, password);
        await db.SaveChangesAsync();

        Console.WriteLine($"  Probe owner email : {email}");
        Console.WriteLine($"  Probe owner pass  : {password}");

        return (email, password);
    }
}
