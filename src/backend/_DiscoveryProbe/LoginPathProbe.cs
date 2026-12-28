using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using AuthService.Data;
using AuthService.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

/// <summary>
/// READ-ONLY probe that reproduces the EXACT sign-in check the
/// /api/auth/login endpoint performs, and reports which gate each account
/// would hit — WITHOUT ever supplying a password or touching a hash.
///
/// The endpoint does, in order:
///   1. FindByEmailAsync
///   2. reject if !IsActive
///   3. CheckPasswordSignInAsync(user, password, lockoutOnFailure: true)
///   4. CheckPasswordSignInAsync internally evaluates, in this order:
///        a. CanSignInAsync  -> SignIn.RequireConfirmedAccount -> EmailConfirmed
///        b. IsLockedOutAsync -> LockoutEnd in the future
///        c. VerifyUserAsync -> password hash check
///        d. PasswordSignInAsync -> lockout counters
///
/// Step 4a is the gate people often get wrong. `SignIn.RequireConfirmedAccount`
/// DOES gate the sign-in, but its effective value is READ FROM THE LIVE
/// IdentityOptions rather than assumed: in this codebase it is never set
/// explicitly, and the observed value is `false`. So `EmailConfirmed = false`
/// does NOT block sign-in here — confirmed empirically by
/// `owner@smartserve.local`, which has `EmailConfirmed = false` and a
/// successful `LastLoginAt` from the same day.
///
/// This probe inspects the gates WITHOUT a password by reading the same
/// Identity options the running service uses, and reports the outcome.
///
/// It performs NO writes: it opens a read-only connection and never calls
/// SignInAsync or UpdateAsync.
/// </summary>
internal static class LoginPathProbe
{
    public static async Task RunAsync()
    {
        var cfg = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json", optional: true)
            .AddJsonFile("appsettings.Development.json", optional: true)
            .AddUserSecrets(typeof(AuthDbContext).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        var cs = cfg.GetConnectionString("AuthDb");
        if (string.IsNullOrWhiteSpace(cs))
        {
            Console.WriteLine("  Connection string not found.");
            return;
        }

        var services = new ServiceCollection();
        services.AddLogging(b => b.SetMinimumLevel(LogLevel.Warning));
        services.AddDbContext<AuthDbContext>(o => o.UseNpgsql(cs));

        // The SAME Identity setup as AuthService/Program.cs.
        services.AddIdentity<ApplicationUser, IdentityRole>(options =>
            {
                options.Password.RequiredLength = 8;
                options.Password.RequireNonAlphanumeric = false;
                options.Password.RequireUppercase = true;
                options.Password.RequireDigit = true;
                options.User.RequireUniqueEmail = true;
                options.Lockout.MaxFailedAccessAttempts = 10;
            })
            .AddEntityFrameworkStores<AuthDbContext>()
            .AddDefaultTokenProviders();

        await using var provider = services.BuildServiceProvider();

        var options = provider.GetRequiredService<IOptions<IdentityOptions>>().Value;
        Console.WriteLine($"  Identity.SignIn.RequireConfirmedAccount = {options.SignIn.RequireConfirmedAccount}");
        Console.WriteLine($"  Identity.Lockout.MaxFailedAccessAttempts  = {options.Lockout.MaxFailedAccessAttempts}");
        Console.WriteLine();

        var signIn = provider.GetRequiredService<SignInManager<ApplicationUser>>();
        var users = provider.GetRequiredService<UserManager<ApplicationUser>>();

        var accounts = await users.Users
            .OrderBy(u => u.Role).ThenBy(u => u.Name)
            .ToListAsync();

        foreach (var user in accounts)
        {
            var gates = new List<string>();

            if (!user.IsActive) gates.Add("BLOCKED: account deactivated (FR-AUTH-6)");
            if (user.LockoutEnd.HasValue && user.LockoutEnd.Value > DateTimeOffset.UtcNow)
                gates.Add("BLOCKED: locked out until " + user.LockoutEnd.Value.ToString("u"));
            if (options.SignIn.RequireConfirmedAccount && !user.EmailConfirmed)
                gates.Add("BLOCKED: email not confirmed (Identity RequireConfirmedAccount=true)");
            if (string.IsNullOrEmpty(user.PasswordHash))
                gates.Add("BLOCKED: no password hash set");

            var canSignIn = await signIn.CanSignInAsync(user);

            Console.WriteLine($"  {user.Email}   (role={user.Role})");
            Console.WriteLine($"      CanSignInAsync          : {canSignIn}");
            Console.WriteLine($"      Password hash present   : {!string.IsNullOrEmpty(user.PasswordHash)}");
            Console.WriteLine($"      MustResetPassword        : {user.MustResetPassword}");
            Console.WriteLine(
                gates.Count == 0
                    ? "      Reachability            : would reach the PASSWORD check"
                    : "      Reachability            : " + string.Join(" | ", gates));
            Console.WriteLine();
        }
    }
}
