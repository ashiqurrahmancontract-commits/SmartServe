using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using InventoryService.Contracts;
using InventoryService.Data;
using InventoryService.Models;
using InventoryService.Security;

namespace InventoryService.Controllers;

/// <summary>Ingredient catalog (SRS §4.3, FR-INV-1 … FR-INV-6).</summary>
[Route("api/ingredients")]
public sealed class IngredientsController : ApiControllerBase
{
    private readonly InventoryDbContext _db;

    public IngredientsController(InventoryDbContext db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<IngredientResponse>>> List(
        [FromQuery] bool activeOnly = true,
        CancellationToken ct = default)
    {
        var query = _db.Ingredients.AsNoTracking().AsQueryable();

        if (activeOnly)
        {
            query = query.Where(i => i.IsActive);
        }

        var ingredients = await query.OrderBy(i => i.Name).ToListAsync(ct);
        return Ok(ingredients.Select(i => IngredientResponse.From(i, CanViewCosts)).ToList());
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<IngredientResponse>> GetById(Guid id, CancellationToken ct = default)
    {
        var ingredient = await _db.Ingredients.AsNoTracking().FirstOrDefaultAsync(i => i.Id == id, ct);

        return ingredient is null
            ? NotFound(new ProblemResponse("not_found", "Ingredient not found."))
            : Ok(IngredientResponse.From(ingredient, CanViewCosts));
    }

    [HttpPost]
    [RequirePermission(Permissions.CreateIngredient)]
    public async Task<ActionResult<IngredientResponse>> Create(
        [FromBody] CreateIngredientRequest request,
        CancellationToken ct = default)
    {
        if (!UnitsOfMeasure.IsKnown(request.Uom))
        {
            return BadRequest(new ProblemResponse(
                "unknown_uom",
                $"Uom must be one of: {string.Join(", ", UnitsOfMeasure.All)}."));
        }

        var ingredient = new Ingredient
        {
            Name = request.Name,
            Category = request.Category ?? string.Empty,
            Uom = UnitsOfMeasure.Normalize(request.Uom),
            CostPerUnit = request.CostPerUnit,
            LowStockThreshold = request.LowStockThreshold,
            ExpiryAlertLeadDays = request.ExpiryAlertLeadDays,
            PreferredSupplierId = request.PreferredSupplierId,
        };

        _db.Ingredients.Add(ingredient);
        await _db.SaveChangesAsync(ct);

        return CreatedAtAction(nameof(GetById), new { id = ingredient.Id },
            IngredientResponse.From(ingredient, CanViewCosts));
    }

    /// <summary>
    /// Edits catalog fields. Threshold and cost changes are gated behind their own
    /// permission (SRS §4.1 row 9), so a Manager cannot quietly move them.
    /// </summary>
    [HttpPut("{id:guid}")]
    [RequirePermission(Permissions.EditIngredient)]
    [RequirePermission(Permissions.EditIngredientThresholds)]
    public async Task<ActionResult<IngredientResponse>> Update(
        Guid id,
        [FromBody] UpdateIngredientRequest request,
        CancellationToken ct = default)
    {
        var ingredient = await _db.Ingredients.FirstOrDefaultAsync(i => i.Id == id, ct);

        if (ingredient is null)
        {
            return NotFound(new ProblemResponse("not_found", "Ingredient not found."));
        }

        // FR-INV-6: thresholds must be non-negative.
        if (request.LowStockThreshold is { } threshold && threshold < 0m)
        {
            return BadRequest(new ProblemResponse("invalid_threshold", "low_stock_threshold must be ≥ 0."));
        }

        if (request.ExpiryAlertLeadDays is { } leadDays && leadDays < 0)
        {
            return BadRequest(new ProblemResponse("invalid_lead_days", "expiry_alert_lead_days must be ≥ 0."));
        }

        if (request.Name is not null)
        {
            ingredient.Name = request.Name;
        }

        if (request.Category is not null)
        {
            ingredient.Category = request.Category;
        }

        if (request.CostPerUnit is { } cost)
        {
            ingredient.CostPerUnit = cost;
        }

        if (request.LowStockThreshold is { } newThreshold)
        {
            ingredient.LowStockThreshold = newThreshold;
        }

        if (request.ExpiryAlertLeadDays is { } newLeadDays)
        {
            ingredient.ExpiryAlertLeadDays = newLeadDays;
        }

        await _db.SaveChangesAsync(ct);
        return Ok(IngredientResponse.From(ingredient, CanViewCosts));
    }

    /// <summary>Sets the single preferred supplier (FR-INV-5); the previous one is cleared.</summary>
    [HttpPut("{id:guid}/preferred-supplier")]
    [RequirePermission(Permissions.SetPreferredSupplier)]
    public async Task<ActionResult<IngredientResponse>> SetPreferredSupplier(
        Guid id,
        [FromBody] SetPreferredSupplierRequest request,
        CancellationToken ct = default)
    {
        var ingredient = await _db.Ingredients.FirstOrDefaultAsync(i => i.Id == id, ct);

        if (ingredient is null)
        {
            return NotFound(new ProblemResponse("not_found", "Ingredient not found."));
        }

        if (await _db.Suppliers.FirstOrDefaultAsync(s => s.Id == request.SupplierId && s.IsActive, ct) is null)
        {
            return BadRequest(new ProblemResponse("unknown_supplier", "Supplier not found or inactive."));
        }

        // One preferred supplier per ingredient — assigning a new one replaces the
        // old rather than accumulating (FR-INV-5).
        ingredient.PreferredSupplierId = request.SupplierId;

        await _db.SaveChangesAsync(ct);
        return Ok(IngredientResponse.From(ingredient, CanViewCosts));
    }

    /// <summary>
    /// FR-INV-7 — soft delete only. An ingredient that has movements, batches or
    /// POs keeps its history and is merely marked inactive.
    /// </summary>
    [HttpDelete("{id:guid}")]
    [RequirePermission(Permissions.DeactivateIngredient)]
    public async Task<ActionResult> Deactivate(Guid id, CancellationToken ct = default)
    {
        var ingredient = await _db.Ingredients.FirstOrDefaultAsync(i => i.Id == id, ct);

        if (ingredient is null)
        {
            return NotFound(new ProblemResponse("not_found", "Ingredient not found."));
        }

        ingredient.IsActive = false;
        await _db.SaveChangesAsync(ct);

        return NoContent();
    }
}

/// <summary>Suppliers (SRS §4.3, FR-INV-4, FR-INV-7).</summary>
[Route("api/suppliers")]
public sealed class SuppliersController : ApiControllerBase
{
    private readonly InventoryDbContext _db;

    public SuppliersController(InventoryDbContext db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<SupplierResponse>>> List(
        [FromQuery] bool activeOnly = true,
        CancellationToken ct = default)
    {
        var query = _db.Suppliers.AsNoTracking().AsQueryable();

        if (activeOnly)
        {
            query = query.Where(s => s.IsActive);
        }

        var suppliers = await query.OrderBy(s => s.Name).ToListAsync(ct);
        return Ok(suppliers.Select(SupplierResponse.From).ToList());
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<SupplierResponse>> GetById(Guid id, CancellationToken ct = default)
    {
        var supplier = await _db.Suppliers.AsNoTracking().FirstOrDefaultAsync(s => s.Id == id, ct);

        return supplier is null
            ? NotFound(new ProblemResponse("not_found", "Supplier not found."))
            : Ok(SupplierResponse.From(supplier));
    }

    [HttpPost]
    [RequirePermission(Permissions.CreateSupplier)]
    public async Task<ActionResult<SupplierResponse>> Create(
        [FromBody] CreateSupplierRequest request,
        CancellationToken ct = default)
    {
        var supplier = new Supplier
        {
            Name = request.Name,
            ContactPerson = request.ContactPerson ?? string.Empty,
            Phone = request.Phone ?? string.Empty,
            Email = request.Email ?? string.Empty,
            Address = request.Address ?? string.Empty,
            PaymentTerms = request.PaymentTerms ?? string.Empty,
            Notes = request.Notes ?? string.Empty,
        };

        _db.Suppliers.Add(supplier);
        await _db.SaveChangesAsync(ct);

        return CreatedAtAction(nameof(GetById), new { id = supplier.Id }, SupplierResponse.From(supplier));
    }

    [HttpPut("{id:guid}")]
    [RequirePermission(Permissions.EditSupplier)]
    public async Task<ActionResult<SupplierResponse>> Update(
        Guid id,
        [FromBody] UpdateSupplierRequest request,
        CancellationToken ct = default)
    {
        var supplier = await _db.Suppliers.FirstOrDefaultAsync(s => s.Id == id, ct);

        if (supplier is null)
        {
            return NotFound(new ProblemResponse("not_found", "Supplier not found."));
        }

        if (request.Name is not null)
        {
            supplier.Name = request.Name;
        }

        if (request.ContactPerson is not null)
        {
            supplier.ContactPerson = request.ContactPerson;
        }

        if (request.Phone is not null)
        {
            supplier.Phone = request.Phone;
        }

        if (request.Email is not null)
        {
            supplier.Email = request.Email;
        }

        if (request.Address is not null)
        {
            supplier.Address = request.Address;
        }

        if (request.PaymentTerms is not null)
        {
            supplier.PaymentTerms = request.PaymentTerms;
        }

        if (request.Notes is not null)
        {
            supplier.Notes = request.Notes;
        }

        await _db.SaveChangesAsync(ct);
        return Ok(SupplierResponse.From(supplier));
    }

    /// <summary>FR-INV-7 — soft delete only.</summary>
    [HttpDelete("{id:guid}")]
    [RequirePermission(Permissions.DeactivateSupplier)]
    public async Task<ActionResult> Deactivate(Guid id, CancellationToken ct = default)
    {
        var supplier = await _db.Suppliers.FirstOrDefaultAsync(s => s.Id == id, ct);

        if (supplier is null)
        {
            return NotFound(new ProblemResponse("not_found", "Supplier not found."));
        }

        supplier.IsActive = false;
        await _db.SaveChangesAsync(ct);

        return NoContent();
    }
}

/// <summary>Storage locations (SRS §4.3, FR-INV-3, FR-INV-7).</summary>
[Route("api/locations")]
public sealed class StorageLocationsController : ApiControllerBase
{
    private readonly InventoryDbContext _db;

    public StorageLocationsController(InventoryDbContext db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<LocationResponse>>> List(
        [FromQuery] bool activeOnly = true,
        CancellationToken ct = default)
    {
        var query = _db.StorageLocations.AsNoTracking().AsQueryable();

        if (activeOnly)
        {
            query = query.Where(l => l.IsActive);
        }

        var locations = await query.OrderBy(l => l.Name).ToListAsync(ct);
        return Ok(locations.Select(LocationResponse.From).ToList());
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<LocationResponse>> GetById(Guid id, CancellationToken ct = default)
    {
        var location = await _db.StorageLocations.AsNoTracking().FirstOrDefaultAsync(l => l.Id == id, ct);

        return location is null
            ? NotFound(new ProblemResponse("not_found", "Storage location not found."))
            : Ok(LocationResponse.From(location));
    }

    [HttpPost]
    [RequirePermission(Permissions.CreateLocation)]
    public async Task<ActionResult<LocationResponse>> Create(
        [FromBody] CreateLocationRequest request,
        CancellationToken ct = default)
    {
        var location = new StorageLocation { Name = request.Name, Type = request.Type };

        _db.StorageLocations.Add(location);
        await _db.SaveChangesAsync(ct);

        return CreatedAtAction(nameof(GetById), new { id = location.Id }, LocationResponse.From(location));
    }

    [HttpPut("{id:guid}")]
    [RequirePermission(Permissions.EditLocation)]
    public async Task<ActionResult<LocationResponse>> Update(
        Guid id,
        [FromBody] UpdateLocationRequest request,
        CancellationToken ct = default)
    {
        var location = await _db.StorageLocations.FirstOrDefaultAsync(l => l.Id == id, ct);

        if (location is null)
        {
            return NotFound(new ProblemResponse("not_found", "Storage location not found."));
        }

        if (request.Name is not null)
        {
            location.Name = request.Name;
        }

        if (request.Type is not null)
        {
            location.Type = request.Type;
        }

        await _db.SaveChangesAsync(ct);
        return Ok(LocationResponse.From(location));
    }

    /// <summary>FR-INV-7 — soft delete only.</summary>
    [HttpDelete("{id:guid}")]
    [RequirePermission(Permissions.DeactivateLocation)]
    public async Task<ActionResult> Deactivate(Guid id, CancellationToken ct = default)
    {
        var location = await _db.StorageLocations.FirstOrDefaultAsync(l => l.Id == id, ct);

        if (location is null)
        {
            return NotFound(new ProblemResponse("not_found", "Storage location not found."));
        }

        location.IsActive = false;
        await _db.SaveChangesAsync(ct);

        return NoContent();
    }
}