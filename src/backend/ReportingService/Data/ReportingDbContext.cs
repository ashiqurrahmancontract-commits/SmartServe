using Microsoft.EntityFrameworkCore;

namespace ReportingService.Data;

/// <summary>
/// Read-only EF Core context over the Inventory database (FR-RPT-5).
///
/// Three independent mechanisms make "this service never writes" true:
///
///  1. Every DbSet in <see cref="ReportingEntities"/> is a [Keyless] entity type.
///     EF Core cannot track or persist keyless entities, so there is nothing
///     here for a SaveChanges to write even if one were called.
///  2. <see cref="SaveChangesAsync"/> and <see cref="SaveChanges"/> are
///     overridden to throw. The one API that could write is not merely unused —
///     calling it fails loudly in any environment, including Development.
///  3. No migration is ever created or applied by this service; it connects to
///     the schema the Inventory Service owns.
///
/// Note the deliberate absence of the AuthService Development-only
/// <c>Database.MigrateAsync()</c> startup call — running migrations here
/// would be a write.
/// </summary>
public sealed class ReportingDbContext : DbContext
{
    public ReportingDbContext(DbContextOptions<ReportingDbContext> options)
        : base(options)
    {
    }

    // Keyless (query-only) views of the Inventory tables.
    public DbSet<IngredientRow> Ingredients => Set<IngredientRow>();
    public DbSet<BatchRow> Batches => Set<BatchRow>();
    public DbSet<StockMovementRow> StockMovements => Set<StockMovementRow>();
    public DbSet<StorageLocationRow> StorageLocations => Set<StorageLocationRow>();
    public DbSet<PurchaseOrderRow> PurchaseOrders => Set<PurchaseOrderRow>();
    public DbSet<PurchaseOrderLineRow> PurchaseOrderLines => Set<PurchaseOrderLineRow>();

    /// <summary>
    /// FR-RPT-5: the Reporting Service is read-only. Any attempt to persist is a
    /// programming error and must not degrade into a silent no-op.
    /// </summary>
    public override int SaveChanges() =>
        throw new NotSupportedException(
            "FR-RPT-5: the Reporting Service is read-only and must not write to the " +
            "Inventory or Auth schemas. SaveChanges is disabled.");

    /// <inheritdoc cref="SaveChanges"/>
    public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) =>
        throw new NotSupportedException(
            "FR-RPT-5: the Reporting Service is read-only and must not write to the " +
            "Inventory or Auth schemas. SaveChangesAsync is disabled.");
}