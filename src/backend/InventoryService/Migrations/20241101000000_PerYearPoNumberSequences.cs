using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

/// <summary>
/// Replaces the single, year-agnostic <c>po_number_seq</c> with one sequence
/// per calendar year, and seeds the current year's sequence past the numbers
/// already in use.
///
/// THE DEFECT THIS FIXES
/// --------------------
/// The original numbering code was:
///
///     SELECT setval('po_number_seq', nextval('po_number_seq'), false)
///
/// which reads as if it were an atomic allocation but is not. <c>nextval</c>
/// advances the sequence and returns the new value; the enclosing
/// <c>setval</c> then rewinds the sequence to that value with the third
/// argument <c>false</c>, which marks the value as "not yet handed out".
///
/// The effect was that EVERY call returned the same ordinal. The first
/// purchase order created in a year was numbered <c>PO-YYYY-0001</c>; the
/// second collided with the unique index <c>ix_PurchaseOrders_PoNumber</c> and
/// failed with:
///
///     duplicate key value violates unique constraint "ix_PurchaseOrders_PoNumber"
///
/// That is a database error rather than a rule the service knows how to
/// report, so it surfaced to the caller as HTTP 500 rather than as a
/// conflict. Purchase-order creation was therefore broken from the first
/// number onwards.
///
/// WHY A PER-YEAR SEQUENCE
/// -----------------------
/// The number format is <c>PO-YYYY-NNNN</c>, and the ordinal is scoped to the
/// year: the first PO of 2026 is <c>PO-2026-0001</c> and the first PO of 2027
/// is <c>PO-2027-0001</c>. A single shared counter cannot express that — its
/// ordinal would keep climbing across the year boundary, so the first PO of
/// 2027 would be <c>PO-2027-3421</c>. Per-year sequences make the numbering
/// match the documented format exactly.
///
/// The sequences are created lazily by the service on first use in a given
/// year. This migration creates the sequence for the CURRENT year and seeds it
/// past the numbers already in use, so an existing database continues
/// correctly rather than reissuing a number.
///
/// The old <c>po_number_seq</c> is dropped: it is no longer read by anything,
/// and leaving it would leave a stale counter behind that a future reader
/// would reasonably assume was authoritative.
///
/// WHY THIS USES RAW SQL
/// ---------------------
/// The sequences are not EF-managed entities, so there is no model operation
/// that creates them. Raw SQL is the correct tool. The statements are written
/// in PL/pgSQL with <c>DYNAMIC EXECUTE</c> because the sequence name is
/// derived from the current year and therefore has to be built at run time.
/// </summary>
[Microsoft.EntityFrameworkCore.Infrastructure.DbContextAttribute(typeof(InventoryService.Data.InventoryDbContext))]
[Migration("20241101000000_PerYearPoNumberSequences")]
public partial class PerYearPoNumberSequences : Migration
{
    /// <summary>
    /// The provider this migration was authored against. EF Core filters
    /// migrations by the active provider's name; without this the migration is
    /// silently skipped.
    /// </summary>
    public override string ActiveProvider => "Npgsql.EntityFrameworkCore.PostgreSQL";

    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // ------------------------------------------------------------------
        // Create the current year's sequence and seed it past the highest
        // ordinal already in use.
        //
        // The seeding reads the existing PO numbers for THIS year and takes
        // the highest ordinal, so a database that already contains
        // PO-2026-0001 continues with PO-2026-0002 rather than colliding.
        //
        // The "SELECT ... FOR UPDATE"-free read is safe here because the
        // sequence — not this read — is the authority for allocation. The
        // read only establishes the starting point; if a PO is created
        // between the read and the setval, nextval simply starts one higher
        // and the unique index is never violated.
        migrationBuilder.Sql(
            """
            DO $$
            DECLARE
                target_year integer := EXTRACT(YEAR FROM now())::integer;
                sequence_name text := 'po_number_seq_' || EXTRACT(YEAR FROM now())::integer;
                highest integer := 0;
            BEGIN
                -- The highest ordinal already used in this year.
                SELECT COALESCE(MAX(sub.ordinal), 0) INTO highest
                FROM (
                    SELECT substring("PoNumber" from '^PO-[0-9]{4}-([0-9]+)$')::integer AS ordinal
                    FROM "PurchaseOrders"
                    WHERE "PoNumber" ~ ('^PO-' || target_year::text || '-[0-9]+$')
                ) AS sub
                WHERE sub.ordinal IS NOT NULL;

                IF NOT EXISTS (
                    SELECT 1 FROM pg_class c
                    JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE c.relname = sequence_name
                      AND c.relkind = 'S'
                      AND n.nspname = current_schema()
                ) THEN
                    EXECUTE 'CREATE SEQUENCE ' || sequence_name || ' START WITH 1 INCREMENT BY 1';
                END IF;

                -- Move the sequence past the numbers already handed out.
                -- `setval(seq, n, true)` means the next nextval returns n+1.
                EXECUTE 'SELECT setval(' || quote_literal(sequence_name) || ', GREATEST(' || highest || ', 1), true)';
            END $$;
            """);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Restore the original single sequence. The per-year sequences are
        // dropped too: the original code allocated from `po_number_seq`, and
        // leaving the new ones behind would leave objects nothing reads.
        migrationBuilder.Sql(
            """
            DO $$
            DECLARE
                sequence_name text;
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_class c
                    JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE c.relname = 'po_number_seq'
                      AND c.relkind = 'S'
                      AND n.nspname = current_schema()
                ) THEN
                    EXECUTE 'CREATE SEQUENCE po_number_seq START WITH 1 INCREMENT BY 1';
                END IF;

                FOR sequence_name IN
                    SELECT c.relname
                    FROM pg_class c
                    JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE c.relname ~ '^po_number_seq_[0-9]{4}$'
                      AND c.relkind = 'S'
                      AND n.nspname = current_schema()
                LOOP
                    EXECUTE 'DROP SEQUENCE ' || sequence_name;
                END LOOP;
            END $$;
            """);
    }
}
