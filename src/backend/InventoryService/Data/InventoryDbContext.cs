using Microsoft.EntityFrameworkCore;
using InventoryService.Models;

namespace InventoryService.Data;

/// <summary>
/// Inventory database context.
///
/// Money is <c>numeric(18,4)</c> and quantities <c>numeric(18,3)</c> throughout —
/// no float or double ever touches a stored amount.
/// </summary>
public class InventoryDbContext : DbContext
{
    public InventoryDbContext(DbContextOptions<InventoryDbContext> options) : base(options)
    {
    }

    public DbSet<Ingredient> Ingredients => Set<Ingredient>();
    public DbSet<Batch> Batches => Set<Batch>();
    public DbSet<StockMovement> StockMovements => Set<StockMovement>();
    public DbSet<Supplier> Suppliers => Set<Supplier>();
    public DbSet<StorageLocation> StorageLocations => Set<StorageLocation>();
    public DbSet<PurchaseOrder> PurchaseOrders => Set<PurchaseOrder>();
    public DbSet<PurchaseOrderLine> PurchaseOrderLines => Set<PurchaseOrderLine>();
    public DbSet<Alert> Alerts => Set<Alert>();
    public DbSet<EmailRecord> EmailRecords => Set<EmailRecord>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        // Decimal precision applied by convention so a new entity cannot
        // accidentally introduce a float-backed column.
        foreach (var property in builder.Model.GetEntityTypes()
                     .SelectMany(t => t.GetProperties())
                     .Where(p => p.ClrType == typeof(decimal) || p.ClrType == typeof(decimal?)))
        {
            property.SetPrecision(18);
            property.SetScale(property.Name.Contains("Cost", StringComparison.Ordinal)
                || property.Name.Contains("Price", StringComparison.Ordinal)
                || property.Name.Contains("Impact", StringComparison.Ordinal)
                ? 4
                : 3);
        }

        builder.Entity<Ingredient>(entity =>
        {
            entity.HasKey(i => i.Id);
            entity.Property(i => i.Name).IsRequired().HasMaxLength(200);
            entity.Property(i => i.Category).HasMaxLength(100);
            entity.Property(i => i.Uom).IsRequired().HasMaxLength(10);
            entity.Property(i => i.CostPerUnit).HasPrecision(18, 4);
            entity.Property(i => i.LowStockThreshold).HasPrecision(18, 3);

            entity.HasIndex(i => i.Name);
            entity.HasOne(i => i.PreferredSupplier)
                .WithMany()
                .HasForeignKey(i => i.PreferredSupplierId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<Supplier>(entity =>
        {
            entity.HasKey(s => s.Id);
            entity.Property(s => s.Name).IsRequired().HasMaxLength(200);
            entity.Property(s => s.ContactPerson).HasMaxLength(200);
            entity.Property(s => s.Phone).HasMaxLength(50);
            entity.Property(s => s.Email).HasMaxLength(320);
            entity.Property(s => s.Address).HasMaxLength(500);
            entity.Property(s => s.PaymentTerms).HasMaxLength(100);
            entity.Property(s => s.Notes).HasMaxLength(2000);
            entity.HasIndex(s => s.Name);
        });

        builder.Entity<StorageLocation>(entity =>
        {
            entity.HasKey(l => l.Id);
            entity.Property(l => l.Name).IsRequired().HasMaxLength(100);
            entity.Property(l => l.Type).IsRequired().HasMaxLength(50);
        });

        builder.Entity<Batch>(entity =>
        {
            entity.HasKey(b => b.Id);
            entity.Property(b => b.Reference).IsRequired().HasMaxLength(20);
            entity.Property(b => b.Uom).IsRequired().HasMaxLength(10);
            entity.Property(b => b.Status).IsRequired().HasMaxLength(20);
            entity.Property(b => b.SupplierLotNumber).HasMaxLength(100);
            entity.Property(b => b.QuantityReceived).HasPrecision(18, 3);
            entity.Property(b => b.QuantityRemaining).HasPrecision(18, 3);
            entity.Property(b => b.CostPerUnit).HasPrecision(18, 4);

            entity.HasIndex(b => b.IngredientId);
            entity.HasIndex(b => b.Status);

            // FEFO (FR-BATCH-6): expiry_date ASC NULLS LAST, then received_date ASC.
            // Declared as an index so the ordering the API promises is also the
            // ordering the planner will use, and so nulls-last is explicit rather
            // than left to PostgreSQL's default ASC NULLS LAST for ASC ordering.
            entity.HasIndex(b => new { b.IngredientId, b.ExpiryDate, b.ReceivedDate })
                .HasDatabaseName("ix_batches_fefo");

            entity.HasOne(b => b.Ingredient)
                .WithMany()
                .HasForeignKey(b => b.IngredientId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(b => b.Supplier)
                .WithMany()
                .HasForeignKey(b => b.SupplierId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(b => b.Location)
                .WithMany()
                .HasForeignKey(b => b.LocationId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(b => b.PurchaseOrder)
                .WithMany()
                .HasForeignKey(b => b.PurchaseOrderId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<StockMovement>(entity =>
        {
            entity.HasKey(m => m.Id);
            entity.Property(m => m.MovementType).IsRequired().HasMaxLength(20);
            entity.Property(m => m.Uom).IsRequired().HasMaxLength(10);
            entity.Property(m => m.Reason).HasMaxLength(500);
            entity.Property(m => m.Notes).HasMaxLength(2000);
            entity.Property(m => m.PerformedByUserId).IsRequired().HasMaxLength(100);
            entity.Property(m => m.Quantity).HasPrecision(18, 3);
            entity.Property(m => m.CostImpact).HasPrecision(18, 4);

            entity.HasIndex(m => m.PerformedAt);
            entity.HasIndex(m => m.IngredientId);
            entity.HasIndex(m => m.MovementType);
            entity.HasIndex(m => m.PerformedByUserId);
            entity.HasIndex(m => m.TransferGroupId);

            entity.HasOne(m => m.Batch)
                .WithMany()
                .HasForeignKey(m => m.BatchId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(m => m.Ingredient)
                .WithMany()
                .HasForeignKey(m => m.IngredientId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(m => m.FromLocation)
                .WithMany()
                .HasForeignKey(m => m.FromLocationId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(m => m.ToLocation)
                .WithMany()
                .HasForeignKey(m => m.ToLocationId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(m => m.PurchaseOrder)
                .WithMany()
                .HasForeignKey(m => m.PurchaseOrderId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(m => m.Supplier)
                .WithMany()
                .HasForeignKey(m => m.SupplierId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<PurchaseOrder>(entity =>
        {
            entity.HasKey(p => p.Id);
            entity.Property(p => p.PoNumber).IsRequired().HasMaxLength(20);
            entity.Property(p => p.Status).IsRequired().HasMaxLength(30);
            entity.Property(p => p.CreatedByUserId).IsRequired().HasMaxLength(100);
            entity.Property(p => p.ApprovedByUserId).HasMaxLength(100);
            entity.Property(p => p.Notes).HasMaxLength(2000);

            // FR-PO-3 concurrency guard: the WHERE clause of every status UPDATE
            // includes the version it was read with.
            entity.Property(p => p.Version).IsConcurrencyToken();

            entity.HasIndex(p => p.PoNumber).IsUnique();
            entity.HasIndex(p => p.Status);

            entity.HasOne(p => p.Supplier)
                .WithMany()
                .HasForeignKey(p => p.SupplierId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasMany(p => p.Lines)
                .WithOne(l => l.PurchaseOrder!)
                .HasForeignKey(l => l.PurchaseOrderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<PurchaseOrderLine>(entity =>
        {
            entity.HasKey(l => l.Id);
            entity.Property(l => l.Uom).IsRequired().HasMaxLength(10);
            entity.Property(l => l.Quantity).HasPrecision(18, 3);
            entity.Property(l => l.ReceivedQuantity).HasPrecision(18, 3);
            entity.Property(l => l.UnitPrice).HasPrecision(18, 4);

            entity.HasOne(l => l.Ingredient)
                .WithMany()
                .HasForeignKey(l => l.IngredientId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<Alert>(entity =>
        {
            entity.HasKey(a => a.Id);
            entity.Property(a => a.AlertType).IsRequired().HasMaxLength(30);
            entity.Property(a => a.Severity).IsRequired().HasMaxLength(20);
            entity.Property(a => a.Message).IsRequired().HasMaxLength(500);
            entity.Property(a => a.AcknowledgedByUserId).HasMaxLength(100);

            entity.HasIndex(a => a.AcknowledgedAt);
            entity.HasIndex(a => a.AlertType);

            // Supports the dedup probe: "is there an active alert of this type for
            // this subject?" (FR-ALERT-6).
            entity.HasIndex(a => new { a.AlertType, a.IngredientId, a.BatchId, a.PurchaseOrderId, a.AcknowledgedAt })
                .HasDatabaseName("ix_alerts_dedup");

            entity.HasOne(a => a.Ingredient)
                .WithMany()
                .HasForeignKey(a => a.IngredientId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(a => a.Batch)
                .WithMany()
                .HasForeignKey(a => a.BatchId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(a => a.PurchaseOrder)
                .WithMany()
                .HasForeignKey(a => a.PurchaseOrderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<EmailRecord>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
            entity.Property(e => e.ToAddress).IsRequired().HasMaxLength(320);
            entity.Property(e => e.Subject).IsRequired().HasMaxLength(300);
            entity.Property(e => e.Body).HasMaxLength(20000);
            entity.Property(e => e.ProviderResponse).HasMaxLength(2000);
            entity.HasIndex(e => e.Status);
        });
    }
}