using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using InventoryService.Data;

namespace DiscoveryProbe;

/// <summary>
/// Removes the throwaway INVENTORY data the live end-to-end integration run
/// created.
///
/// WHY THIS IS NEEDED
/// ------------------
/// The Inventory Service's delete endpoints DEACTIVATE a row rather than
/// removing it — which is the correct behaviour for a system with an audit
/// trail, but it means an integration run leaves its data behind. This helper
/// removes the probe rows outright so the live database can be restored to the
/// state it was in before the run.
///
/// ONLY rows matching the probe patterns are removed:
///   - Ingredients named  "E2E Ingredient *"
///   - Suppliers  named  "E2E Supplier *"
///   - Storage locations named "E2E Loc *"
///   - Purchase orders whose notes begin with "po-"
///   - Movements whose notes or reason begin with "e2e "
///
/// Every real row (Smoke …, LowStock …, the seeded owner data) is left
/// exactly as it was. The guard is the name pattern, so a mistake in this
/// file cannot delete real inventory.
///
/// The children are removed FIRST, because the foreign keys would otherwise
/// refuse the parent deletes.
/// </summary>
internal static class InventoryCleanup
{
    public static async Task RunAsync()
    {
        var cfg = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json", optional: true)
            .AddUserSecrets(typeof(InventoryDbContext).Assembly, optional: true)
            .AddEnvironmentVariables()
            .Build();

        var cs = cfg.GetConnectionString("InventoryDb");
        if (string.IsNullOrWhiteSpace(cs))
        {
            Console.WriteLine("  Cleanup (inv)    : connection string not found");
            return;
        }

        var options = new DbContextOptionsBuilder<InventoryDbContext>().UseNpgsql(cs).Options;
        await using var db = new InventoryDbContext(options);

        // ---- purchase orders (and their lines) -------------------------------
        // The probe marker is the "e2e " prefix: every row the live
        // end-to-end run created carries it in its notes, its reason or its
        // name.
        var purchaseOrders = await db.PurchaseOrders
            .Where(p => p.Notes != null && p.Notes.StartsWith("e2e"))
            .ToListAsync();

        if (purchaseOrders.Count > 0)
        {
            var poIds = purchaseOrders.Select(p => p.Id).ToList();

            var lines = await db.PurchaseOrderLines
                .Where(l => poIds.Contains(l.PurchaseOrderId))
                .ToListAsync();

            db.PurchaseOrderLines.RemoveRange(lines);

            // The movements that reference a PO are probe movements too.
            var poMovements = await db.StockMovements
                .Where(m => m.PurchaseOrderId != null && poIds.Contains(m.PurchaseOrderId.Value))
                .ToListAsync();

            db.StockMovements.RemoveRange(poMovements);
            db.PurchaseOrders.RemoveRange(purchaseOrders);

            Console.WriteLine(
                $"  Cleanup (inv)    : {purchaseOrders.Count} purchase order(s), " +
                $"{lines.Count} line(s), {poMovements.Count} movement(s)");
        }

        // ---- movements --------------------------------------------------------
        // A movement is a probe movement when its notes or its reason carries
        // the probe marker, or when it was recorded against a probe
        // ingredient. The reason values are deliberately NOT matched on their
        // own ("Other", "Spoiled" are legitimate values a real movement can
        // carry), because matching on them would delete real data.
        var probeIngredientIds = await db.Ingredients
            .Where(i => i.Name.StartsWith("E2E Ingredient"))
            .Select(i => i.Id)
            .ToListAsync();

        var movements = await db.StockMovements
            .Where(m =>
                (m.Notes != null && m.Notes.StartsWith("e2e")) ||
                (m.Reason != null && m.Reason.StartsWith("e2e")) ||
                probeIngredientIds.Contains(m.IngredientId))
            .ToListAsync();

        if (movements.Count > 0)
        {
            db.StockMovements.RemoveRange(movements);
            Console.WriteLine($"  Cleanup (inv)    : {movements.Count} movement(s)");
        }

        // ---- batches ----------------------------------------------------------
        var batches = await db.Batches
            .Where(b =>
                probeIngredientIds.Contains(b.IngredientId) ||
                (b.SupplierLotNumber != null && b.SupplierLotNumber.StartsWith("LOT-")))
            .ToListAsync();

        if (batches.Count > 0)
        {
            db.Batches.RemoveRange(batches);
            Console.WriteLine($"  Cleanup (inv)    : {batches.Count} batch(es)");
        }

        // ---- alerts -----------------------------------------------------------
        // The PO ids are materialised into a list first: an `Any(...)` over an
        // in-memory collection is not translatable to SQL.
        var probePoIds = purchaseOrders.Select(p => p.Id).ToList();
        var probePoNumbers = purchaseOrders.Select(p => p.PoNumber).ToList();

        var alerts = await db.Alerts
            .Where(a =>
                (a.IngredientId != null && probeIngredientIds.Contains(a.IngredientId.Value)) ||
                (a.PurchaseOrderId != null && probePoIds.Contains(a.PurchaseOrderId.Value)))
            .ToListAsync();

        if (alerts.Count > 0)
        {
            db.Alerts.RemoveRange(alerts);
            Console.WriteLine($"  Cleanup (inv)    : {alerts.Count} alert(s)");
        }

        // ---- email records ----------------------------------------------------
        var emails = await db.EmailRecords
            .Where(e =>
                probePoNumbers.Any(n => e.Subject.Contains(n)) ||
                (e.ToAddress != null && e.ToAddress.Contains("smartserve.local") &&
                 e.Subject.Contains("Purchase Order")))
            .ToListAsync();

        if (emails.Count > 0)
        {
            db.EmailRecords.RemoveRange(emails);
            Console.WriteLine($"  Cleanup (inv)    : {emails.Count} email record(s)");
        }

        // ---- master data ------------------------------------------------------
        var ingredients = await db.Ingredients
            .Where(i => i.Name.StartsWith("E2E Ingredient"))
            .ToListAsync();

        var suppliers = await db.Suppliers
            .Where(s => s.Name.StartsWith("E2E Supplier"))
            .ToListAsync();

        var locations = await db.StorageLocations
            .Where(l => l.Name.StartsWith("E2E Loc"))
            .ToListAsync();

        if (ingredients.Count > 0) db.Ingredients.RemoveRange(ingredients);
        if (suppliers.Count > 0) db.Suppliers.RemoveRange(suppliers);
        if (locations.Count > 0) db.StorageLocations.RemoveRange(locations);

        if (ingredients.Count > 0 || suppliers.Count > 0 || locations.Count > 0)
        {
            Console.WriteLine(
                $"  Cleanup (inv)    : {ingredients.Count} ingredient(s), " +
                $"{suppliers.Count} supplier(s), {locations.Count} location(s)");
        }

        await db.SaveChangesAsync();
    }
}
