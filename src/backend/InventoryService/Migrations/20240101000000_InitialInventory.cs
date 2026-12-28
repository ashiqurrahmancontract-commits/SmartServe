using System;
using InventoryService.Data;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

/// <summary>
/// Initial inventory schema.
///
/// Hand-authored to match <see cref="InventoryDbContext"/>; regenerate with
/// <c>dotnet ef migrations add</c> if the model changes.
/// </summary>
[Microsoft.EntityFrameworkCore.Infrastructure.DbContextAttribute(typeof(InventoryDbContext))]
[Migration("20240101000000_InitialInventory")]
public partial class InitialInventory : Migration
{
    /// <summary>
    /// The provider this migration was authored against. EF Core filters migrations
    /// by the active provider's name; without this the migration is silently skipped
    /// and MigrateAsync() reports "No migrations were applied".
    /// </summary>
    public override string ActiveProvider => "Npgsql.EntityFrameworkCore.PostgreSQL";

    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // FR-PO-1: the PO number counter. A sequence, not max()+1 — nextval is
        // atomic under concurrency and never reuses a number after a row is
        // removed. START 1 so the first number of each year is PO-YYYY-0001.
        migrationBuilder.Sql("CREATE SEQUENCE IF NOT EXISTS po_number_seq START WITH 1 INCREMENT BY 1");

        migrationBuilder.CreateTable(
            name: "Ingredients",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                Category = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                Uom = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                CostPerUnit = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: false),
                LowStockThreshold = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                ExpiryAlertLeadDays = table.Column<int>(type: "integer", nullable: false),
                PreferredSupplierId = table.Column<Guid>(type: "uuid", nullable: true),
                IsActive = table.Column<bool>(type: "boolean", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Ingredients", x => x.Id);
                // FK_Ingredients_Suppliers_PreferredSupplierId is attached later with
                // AddForeignKey, once "Suppliers" exists. Declaring it inline here
                // emits a REFERENCES clause against a table that has not been
                // created yet, and PostgreSQL rejects that (SQLSTATE 42P01).
            });

        migrationBuilder.CreateTable(
            name: "Suppliers",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                ContactPerson = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                Phone = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true),
                Email = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: true),
                Address = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                PaymentTerms = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                Notes = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                IsActive = table.Column<bool>(type: "boolean", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
            },
            constraints: table => table.PrimaryKey("PK_Suppliers", x => x.Id));

        // Deferred from the "Ingredients" CreateTable above: the principal table
        // must exist before the referencing constraint can be created.
        migrationBuilder.AddForeignKey(
            name: "FK_Ingredients_Suppliers_PreferredSupplierId",
            table: "Ingredients",
            column: "PreferredSupplierId",
            principalTable: "Suppliers",
            principalColumn: "Id",
            onDelete: ReferentialAction.SetNull);

        migrationBuilder.CreateTable(
            name: "StorageLocations",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                Name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                Type = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                IsActive = table.Column<bool>(type: "boolean", nullable: false),
            },
            constraints: table => table.PrimaryKey("PK_StorageLocations", x => x.Id));

        migrationBuilder.CreateTable(
            name: "PurchaseOrders",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                PoNumber = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                SupplierId = table.Column<Guid>(type: "uuid", nullable: false),
                Status = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                Version = table.Column<uint>(type: "integer", nullable: false),
                CreatedByUserId = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                ApprovedByUserId = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                ApprovedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                ExpectedDeliveryDate = table.Column<DateOnly>(type: "date", nullable: false),
                SubmittedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                Notes = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_PurchaseOrders", x => x.Id);
                table.ForeignKey(
                    name: "FK_PurchaseOrders_Suppliers_SupplierId",
                    column: x => x.SupplierId,
                    principalTable: "Suppliers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "Batches",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                Reference = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                IngredientId = table.Column<Guid>(type: "uuid", nullable: false),
                SupplierId = table.Column<Guid>(type: "uuid", nullable: true),
                SupplierLotNumber = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                PurchaseOrderId = table.Column<Guid>(type: "uuid", nullable: true),
                LocationId = table.Column<Guid>(type: "uuid", nullable: false),
                QuantityReceived = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                QuantityRemaining = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                Uom = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                CostPerUnit = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: false),
                ReceivedDate = table.Column<DateOnly>(type: "date", nullable: false),
                ExpiryDate = table.Column<DateOnly>(type: "date", nullable: true),
                Status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Batches", x => x.Id);
                table.ForeignKey(
                    name: "FK_Batches_Ingredients_IngredientId",
                    column: x => x.IngredientId,
                    principalTable: "Ingredients",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_Batches_Locations_LocationId",
                    column: x => x.LocationId,
                    principalTable: "StorageLocations",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_Batches_PurchaseOrders_PurchaseOrderId",
                    column: x => x.PurchaseOrderId,
                    principalTable: "PurchaseOrders",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_Batches_Suppliers_SupplierId",
                    column: x => x.SupplierId,
                    principalTable: "Suppliers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
            });

        migrationBuilder.CreateTable(
            name: "PurchaseOrderLines",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                PurchaseOrderId = table.Column<Guid>(type: "uuid", nullable: false),
                IngredientId = table.Column<Guid>(type: "uuid", nullable: false),
                Quantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                Uom = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                UnitPrice = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: false),
                ReceivedQuantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_PurchaseOrderLines", x => x.Id);
                table.ForeignKey(
                    name: "FK_PurchaseOrderLines_Ingredients_IngredientId",
                    column: x => x.IngredientId,
                    principalTable: "Ingredients",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_PurchaseOrderLines_PurchaseOrders_PurchaseOrderId",
                    column: x => x.PurchaseOrderId,
                    principalTable: "PurchaseOrders",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "StockMovements",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                MovementType = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                BatchId = table.Column<Guid>(type: "uuid", nullable: true),
                IngredientId = table.Column<Guid>(type: "uuid", nullable: false),
                Quantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                Uom = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                FromLocationId = table.Column<Guid>(type: "uuid", nullable: true),
                ToLocationId = table.Column<Guid>(type: "uuid", nullable: true),
                Reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                TransferGroupId = table.Column<Guid>(type: "uuid", nullable: true),
                PerformedByUserId = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                PerformedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                Notes = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                CostImpact = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: false),
                PurchaseOrderId = table.Column<Guid>(type: "uuid", nullable: true),
                SupplierId = table.Column<Guid>(type: "uuid", nullable: true),
                // No FK: the ledger must survive deletion of the line it referenced.
                PurchaseOrderLineId = table.Column<Guid>(type: "uuid", nullable: true),
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_StockMovements", x => x.Id);
                table.ForeignKey(
                    name: "FK_StockMovements_Batches_BatchId",
                    column: x => x.BatchId,
                    principalTable: "Batches",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_StockMovements_Ingredients_IngredientId",
                    column: x => x.IngredientId,
                    principalTable: "Ingredients",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_StockMovements_Locations_FromLocationId",
                    column: x => x.FromLocationId,
                    principalTable: "StorageLocations",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_StockMovements_Locations_ToLocationId",
                    column: x => x.ToLocationId,
                    principalTable: "StorageLocations",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_StockMovements_PurchaseOrders_PurchaseOrderId",
                    column: x => x.PurchaseOrderId,
                    principalTable: "PurchaseOrders",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_StockMovements_Suppliers_SupplierId",
                    column: x => x.SupplierId,
                    principalTable: "Suppliers",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
            });

        migrationBuilder.CreateTable(
            name: "Alerts",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                AlertType = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                Severity = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                IngredientId = table.Column<Guid>(type: "uuid", nullable: true),
                BatchId = table.Column<Guid>(type: "uuid", nullable: true),
                PurchaseOrderId = table.Column<Guid>(type: "uuid", nullable: true),
                Message = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                AcknowledgedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                AcknowledgedByUserId = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Alerts", x => x.Id);
                table.ForeignKey(
                    name: "FK_Alerts_Batches_BatchId",
                    column: x => x.BatchId,
                    principalTable: "Batches",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_Alerts_Ingredients_IngredientId",
                    column: x => x.IngredientId,
                    principalTable: "Ingredients",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_Alerts_PurchaseOrders_PurchaseOrderId",
                    column: x => x.PurchaseOrderId,
                    principalTable: "PurchaseOrders",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "EmailRecords",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                Status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                ToAddress = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: false),
                Subject = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                Body = table.Column<string>(type: "character varying(20000)", maxLength: 20000, nullable: true),
                ProviderResponse = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                AttemptCount = table.Column<int>(type: "integer", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                SentAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                AlertId = table.Column<Guid>(type: "uuid", nullable: true),
            },
            constraints: table => table.PrimaryKey("PK_EmailRecords", x => x.Id));

        // ---------------------------------------------------------------- indexes
        migrationBuilder.CreateIndex(name: "ix_Ingredients_Name", table: "Ingredients", column: "Name");
        migrationBuilder.CreateIndex(name: "ix_Suppliers_Name", table: "Suppliers", column: "Name");

        migrationBuilder.CreateIndex(
            name: "ix_batches_fefo",
            table: "Batches",
            columns: new[] { "IngredientId", "ExpiryDate", "ReceivedDate" });

        migrationBuilder.CreateIndex(name: "ix_Batches_IngredientId", table: "Batches", column: "IngredientId");
        migrationBuilder.CreateIndex(name: "ix_Batches_Status", table: "Batches", column: "Status");

        migrationBuilder.CreateIndex(name: "ix_StockMovements_PerformedAt", table: "StockMovements", column: "PerformedAt");
        migrationBuilder.CreateIndex(name: "ix_StockMovements_IngredientId", table: "StockMovements", column: "IngredientId");
        migrationBuilder.CreateIndex(name: "ix_StockMovements_MovementType", table: "StockMovements", column: "MovementType");
        migrationBuilder.CreateIndex(name: "ix_StockMovements_PerformedByUserId", table: "StockMovements", column: "PerformedByUserId");
        migrationBuilder.CreateIndex(name: "ix_StockMovements_TransferGroupId", table: "StockMovements", column: "TransferGroupId");

        migrationBuilder.CreateIndex(
            name: "ix_PurchaseOrders_PoNumber", table: "PurchaseOrders", column: "PoNumber", unique: true);
        migrationBuilder.CreateIndex(name: "ix_PurchaseOrders_Status", table: "PurchaseOrders", column: "Status");

        // FR-ALERT-6: backs the "is there an active alert for this subject?" probe.
        migrationBuilder.CreateIndex(
            name: "ix_alerts_dedup",
            table: "Alerts",
            columns: new[] { "AlertType", "IngredientId", "BatchId", "PurchaseOrderId", "AcknowledgedAt" });

        migrationBuilder.CreateIndex(name: "ix_Alerts_AcknowledgedAt", table: "Alerts", column: "AcknowledgedAt");
        migrationBuilder.CreateIndex(name: "ix_Alerts_AlertType", table: "Alerts", column: "AlertType");

        migrationBuilder.CreateIndex(name: "ix_EmailRecords_Status", table: "EmailRecords", column: "Status");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(name: "Ingredients");
        migrationBuilder.DropTable(name: "Suppliers");
        migrationBuilder.DropTable(name: "StorageLocations");
        migrationBuilder.DropTable(name: "PurchaseOrders");
        migrationBuilder.DropTable(name: "Batches");
        migrationBuilder.DropTable(name: "PurchaseOrderLines");
        migrationBuilder.DropTable(name: "StockMovements");
        migrationBuilder.DropTable(name: "Alerts");
        migrationBuilder.DropTable(name: "EmailRecords");

        migrationBuilder.Sql("DROP SEQUENCE IF EXISTS po_number_seq");
    }
}