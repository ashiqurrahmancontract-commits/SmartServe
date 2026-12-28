using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using AuthService.Data;

namespace DiscoveryProbe;

/// <summary>
/// Removes the throwaway accounts the probes created.
///
/// ONLY accounts whose email matches the probe patterns are removed:
///   - probe-owner-*@smartserve.local
///   - erasure-probe-*@smartserve.local
///   - e2e-*@smartserve.local        (the live end-to-end integration run)
///
/// Every real account (owner@…, probe<timestamp>@…, kitchen-smoke-…@…) is
/// left exactly as it was. The guard is the email pattern, so a mistake in
/// this file cannot delete a real staff account.
/// </summary>
internal static class ProbeAccountCleanup
{
    private static readonly string[] ProbeEmailPrefixes =
    {
        "probe-owner-",
        "erasure-probe-",
        "e2e-",
    };

    public static async Task RunAsync()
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
            Console.WriteLine("  Cleanup          : connection string not found");
            return;
        }

        var options = new DbContextOptionsBuilder<AuthDbContext>().UseNpgsql(cs).Options;
        await using var db = new AuthDbContext(options);

        var probeUsers = await db.Users
            .Where(u => ProbeEmailPrefixes.Any(p => u.Email!.StartsWith(p)))
            .ToListAsync();

        foreach (var user in probeUsers)
        {
            Console.WriteLine($"  Cleanup          : removing {user.Email}");
            db.Users.Remove(user);
        }

        // The erasure requests the probes created belong to those accounts.
        // `SubjectUserId` holds the user's ID (not their email), so the match
        // has to be made against the IDs collected above — comparing it with
        // the email list would find nothing and leave the probe rows behind.
        var probeUserIds = probeUsers.Select(u => u.Id).ToList();
        var requests = await db.ErasureRequests
            .Where(r => probeUserIds.Contains(r.SubjectUserId))
            .ToListAsync();

        foreach (var request in requests)
        {
            Console.WriteLine($"  Cleanup          : removing erasure request #{request.Id}");
            db.ErasureRequests.Remove(request);
        }

        await db.SaveChangesAsync();

        Console.WriteLine(
            $"  Cleanup          : removed {probeUsers.Count} account(s), {requests.Count} erasure request(s)");
    }
}
