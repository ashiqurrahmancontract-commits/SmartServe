# SmartServe — Operations Runbook

This document covers the things an operator needs when SmartServe is running
somewhere other than a developer machine: how the schema is migrated, how the
database is backed up and restored, what happens when the database is
unreachable, and what each configuration variable must contain.

It is the document referenced by the migration comments in
`AuthService/Program.cs` and `InventoryService/Program.cs`:

> *Applied at startup once a reachable database is configured, so schema
> drift is caught immediately rather than on the first request. Gated to
> Development so a production deploy never mutates the schema implicitly —
> in Production migrations are applied deliberately, out of band (see
> docs/OPERATIONS.md).*

---

## 1. Services

| Service | Default URL | Owns |
|---|---|---|
| Auth Service | `http://localhost:5100` | `smartserve_auth` — staff accounts, roles, erasure requests |
| Inventory Service | `http://localhost:5101` | `smartserve_inventory` — ingredients, batches, movements, suppliers, purchase orders, alerts |
| Reporting Service | `http://localhost:5102` | *no database of its own* — read-only over the Inventory and Auth schemas |
| Next.js front end | `http://localhost:3000` | — |

**The Reporting Service is read-only.** It opens the same two databases as
the other services but only ever issues `SELECT`s, and its `DbContext`
refuses writes at the EF Core layer (FR-RPT-5). It therefore has no
migrations of its own and must never be given one.

---

## 2. Configuration

Every variable below is supplied **out of band** — through the hosting
platform's secret store, Kubernetes secrets, environment variables, or
`dotnet user-secrets` locally. None of them may appear in a committed file.

### 2.1 Shared across all three services

| Variable | Required | Notes |
|---|---|---|
| `Jwt__SigningKey` | **yes** | The symmetric HMAC key all three services use to sign and verify tokens. **Must be byte-identical across all three**, or tokens issued by one will be rejected by the others. At least 32 characters of high-entropy random data. The services refuse to start without it — there is deliberately no default. |
| `Jwt__Issuer` | yes | Default `smartserve-auth`. Must match across all three. |
| `Jwt__Audience` | yes | Default `smartserve-internal`. Must match across all three. |
| `Jwt__ExpiryMinutes` | no | Token lifetime. Default 60. |
| `Cors__AllowedOrigins__0` | yes in production | The browser origin of the deployed front end. **Never `*`** — the browser sends an `Authorization` header, and a wildcard origin would let any site make authenticated calls. The JWT and the permission matrix remain the real boundary, but CORS is still configuration, never a wildcard. |

`Jwt__SigningKey` is read from configuration, never from `appsettings.json`.
The comment in each `appsettings.json` says so, and the services throw a
startup error rather than fall back to a default key.

### 2.2 Per service

| Service | Variable | Required | Notes |
|---|---|---|---|
| Auth | `ConnectionStrings__AuthDb` | **yes** | PostgreSQL connection string for `smartserve_auth`. |
| Inventory | `ConnectionStrings__InventoryDb` | **yes** | PostgreSQL connection string for `smartserve_inventory`. |
| Reporting | `ConnectionStrings__ReportingDb` | **yes** | PostgreSQL connection string. Points at the **Inventory** database — the Reporting Service reads the Inventory tables and owns no schema of its own. Use a read-only role — see §6.2. |
| Front end | `NEXT_PUBLIC_DATA_SOURCE` | yes | `live` to talk to the real API, `demo` for the built-in demo data. Any other value falls back to `demo`. |
| Front end | `NEXT_PUBLIC_API_AUTH_URL` | yes | Base URL of the Auth Service. Also build-time. |
| Front end | `NEXT_PUBLIC_API_INVENTORY_URL` | yes | Base URL of the Inventory Service. Also build-time. |
| Front end | `NEXT_PUBLIC_API_REPORTING_URL` | yes | Base URL of the Reporting Service. Also build-time. |

**The `NEXT_PUBLIC_*` variables are build-time.** They are substituted into
the JavaScript bundle at build time, so a container that is started with
different values than it was built with will serve the OLD values. The
Docker image must therefore be built with the correct URLs, or the build
arguments passed at build time — not at run time.

### 2.4 The SMTP transport is not implemented

SRS §4.8 (B4) specifies an inline SMTP transport for alert notifications.
**This build does not implement it.** The `EmailService` records each
outbound message in `EmailRecords` with status `queued` and leaves it for a
transport to pick up; no SMTP connection is opened and no `Smtp__*`
configuration is read.

This is a **known gap, not a misconfiguration** — there is no environment
variable to set, because there is nothing to configure yet. The alert
notification path is complete up to the point of delivery: alerts are
evaluated, acknowledged, and their email intent is recorded durably, but
nothing is actually sent. `configure_smtp` is a permission in the matrix
with no endpoint behind it in this build.

### 2.3 Missing configuration

Each service fails fast with an explicit message rather than starting
misconfigured:

```
Connection string 'AuthDb' is not configured. Set it via user-secrets; do not commit it.
Jwt:SigningKey is not configured. Provide it via user-secrets
(dotnet user-secrets set "Jwt:SigningKey" "<32+ char random value>").
The service will not start with a default key.
```

A configuration problem therefore shows up as a **startup crash with a
readable message**, not as a 500 on the first request.

---

## 3. Migrations

### 3.1 The policy

**The schema is never changed implicitly by a running container.**

`AuthService` and `InventoryService` apply migrations at startup **only when
`ASPNETCORE_ENVIRONMENT=Development`**. In every other environment the
migrations are an explicit, out-of-band step performed by an operator or by
a deployment job.

This is deliberate. Two replicas starting at the same moment would race each
other through the same migration, and a migration that fails halfway would
leave the container crash-looping against a half-migrated database with no
one in the loop. The Reporting Service applies **no** migrations at all, in
any environment, because it owns no schema (FR-RPT-5).

### 3.2 The tool

Migrations are applied by `tools/SmartServe.DbMigrator`.

```bash
# From src/backend

# What is applied, what is pending. Changes nothing.
dotnet run --project tools/SmartServe.DbMigrator -- status

# Print the plan and stop.
dotnet run --project tools/SmartServe.DbMigrator -- apply

# Apply, after the plan has been reviewed.
dotnet run --project tools/SmartServe.DbMigrator -- apply --yes
```

The tool:

- **is read-only by default** — `status` never writes;
- **takes a PostgreSQL advisory lock** (`4812003517`) for the duration of an
  apply, so two runners started by mistake cannot apply the same migration
  concurrently;
- **refuses to touch a database whose name does not look like a deployment
  database**. Any database named `*_test` is refused outright, and a name
  that does not start with `smartserve` is refused unless
  `--allow-any-database` is passed explicitly. This is a NAME check, so it
  protects against a copy-pasted connection string pointing at the wrong
  database — which is the mistake that actually happens.

Configuration is read the same way the services read it:

```bash
export ConnectionStrings__AuthDb="Host=…;Database=smartserve_auth;…"
export ConnectionStrings__InventoryDb="Host=…;Database=smartserve_inventory;…"
```

### 3.3 Production deploy procedure

1. **Back up** both databases (§4).
2. Run `status` and record what is pending.
3. Run `apply` (without `--yes`) and **read the plan**. If the plan does not
   match what you expect, stop.
4. Run `apply --yes`.
5. Run `status` again and confirm `Pending: []`.
6. Deploy the new service images.
7. Check `/health/ready` on each service.

A migration that fails leaves the database untouched — EF Core wraps each
migration in a transaction, and the failed migration is not recorded in
`__EFMigrationsHistory`. The tool exits non-zero and the operator can fix
the cause and re-run.

### 3.4 Current migration inventory

| Migration | Database | What it does |
|---|---|---|
| `20240101000000_InitialAuth` | auth | ASP.NET Identity tables, the `Name`/`Role` columns on `AspNetUsers`, and `ErasureRequests`. |
| `20241001000000_AddIdentityColumns` | auth | Attaches the missing PostgreSQL identity to the `Id` column of `AspNetUserClaims`, `AspNetRoleClaims` and `ErasureRequests`. See §3.5. |
| `20240101000000_InitialInventory` | inventory | Ingredients, suppliers, storage locations, batches, stock movements, purchase orders and their lines, alerts and email records. |
| `20241101000000_PerYearPoNumberSequences` | inventory | Creates the per-year purchase-order number sequences and seeds them above the highest number already in use. See §3.6. |

### 3.5 A note on the `AddIdentityColumns` migration

The original `InitialAuth` migration declared the integer primary keys with
`.Annotation("Npgsql:ValueGenerationStrategy", "IdentityAlways")`. That
annotation only tells EF Core how to *build a model* — it does not make the
migration emit PostgreSQL's `GENERATED BY DEFAULT AS IDENTITY` clause. The
columns were therefore created as plain `integer NOT NULL` with no sequence
behind them, and **every insert that relied on the database generating the
key failed** with:

```
23502: null value in column "Id" of relation "ErasureRequests" violates not-null constraint
```

In practice this meant the erasure-request feature (FR-ERS-1/2) returned
HTTP 500 on every call, against any database created from the migration.

`20241001000000_AddIdentityColumns` fixes it with
`ALTER TABLE … ALTER COLUMN "Id" ADD GENERATED BY DEFAULT AS IDENTITY`,
which is exactly the clause EF Core emits for a
`UseIdentityByDefaultColumn()` key — so a database built by the migration is
identical to one built by EF itself. The migration is idempotent (it skips a
column that already has an identity) and it restarts each sequence above the
highest key already in use, so it is safe to apply to a database that
already holds rows.

### 3.6 A note on the `PerYearPoNumberSequences` migration

Purchase-order numbers are `PO-YYYY-NNNN` (FR-PO-1), with the ordinal
restarting at 1 each calendar year.

The original implementation allocated the number with:

```sql
SELECT setval('po_number_seq', nextval('po_number_seq'), false)
```

which *looks* atomic but is not. `nextval` advances the sequence and
returns the new value, but the enclosing `setval` then rewinds the
sequence to that value with the third argument `false` — which marks the
value as "not yet handed out". Every subsequent call therefore received
the **same** number, and the second purchase order created in a year
failed with:

```
duplicate key value violates unique constraint "ix_PurchaseOrders_PoNumber"
```

which surfaced to the client as an HTTP 500 — a database unique-index
violation dressed up as a server fault, rather than the domain conflict
it really was.

The fix uses a **separate sequence per year**, so a new calendar year
starts at `0001` without touching the previous year's sequence:

```sql
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relname = 'po_number_seq_' || EXTRACT(YEAR FROM now())::integer
          AND c.relkind = 'S'
          AND n.nspname = current_schema()
    ) THEN
        EXECUTE 'CREATE SEQUENCE po_number_seq_' || EXTRACT(YEAR FROM now())::integer
                || ' START WITH 1 INCREMENT BY 1';
    END IF;
END $$;

SELECT nextval('po_number_seq_' || EXTRACT(YEAR FROM now())::integer);
```

The migration creates the current year's sequence and seeds it above the
highest `PO-YYYY-NNNN` already present, so it is safe to apply to a
database that already holds purchase orders. It is idempotent.

---

## 4. Backup and restore

### 4.1 Before a schema change

Always take a logical backup first. The helper writes a plain-text,
restore-able script:

```bash
cd src/backend/_DiscoveryProbe
export ConnectionStrings__AuthDb="Host=…;Database=smartserve_auth;…"
export SMARTSERVE_PROBE_SKIP_MIGRATE=1
export SMARTSERVE_PROBE_SKIP_RESET=1
dotnet run
```

The dump lands in `backups/` at the repository root, named
`smartserve_<database>-<timestamp>.sql`. It contains the schema
documentation and an `INSERT` for every row. **It is not committed** — the
`backups/` directory is in `.gitignore`.

If `pg_dump` is available on the host, prefer it for a full-fidelity
backup:

```bash
pg_dump -h <host> -p 5432 -U <user> -d smartserve_auth -F p -f smartserve_auth-$(date +%Y%m%d-%H%M%S).sql
```

### 4.2 Restoring

```bash
psql -h <host> -p 5432 -U <user> -d smartserve_auth -f backups/smartserve_auth-<timestamp>.sql
```

To restore into a **different** database (to verify a backup, for example),
create it first and restore into it — never restore over a database that is
serving traffic.

```bash
createdb -h <host> -U <user> smartserve_auth_restore_check
psql -h <host> -U <user> -d smartserve_auth_restore_check -f backups/smartserve_auth-<timestamp>.sql
```

The restore script does **not** include the `__EFMigrationsHistory` rows' role
in the schema — it includes the rows themselves, so the restored database
reports the same applied migrations as the source. Verify with:

```bash
dotnet run --project tools/SmartServe.DbMigrator -- status
```

### 4.3 Point-in-time recovery

The logical backup above is the safety net for "a migration went wrong".
For "the server died and we lost the last hour", the answer is the
PostgreSQL server's own WAL archiving and point-in-time recovery, which is a
property of the database server rather than of this application. It must be
configured on the database host before the first production deploy.

---

## 5. Health checks

| Endpoint | Meaning | Authenticated |
|---|---|---|
| `GET /health` | Liveness — the process is running. Does **not** touch the database. | No |
| `GET /health/ready` | Readiness — the database actually answers. Returns 503 when it does not. | No |

Both are deliberately unauthenticated: an orchestrator has no way to
authenticate a probe, and neither endpoint discloses anything sensitive.

**`/health` must never be given a database check.** If the liveness probe
touched the database, a brief database outage would cause the orchestrator to
**restart every container**, which turns a recoverable dependency blip into
an outage. The two probes are split precisely so that the database check can
only affect *readiness* — traffic is withdrawn, but the processes are left
alone.

`/health/ready` is the one to wire into the load balancer's health check. It
returns 503 while PostgreSQL is unreachable, so traffic stops arriving until
the database is back.

---

## 6. Database privileges

The roles are created by the scripts in [`db/`](../db/README.md). This
section explains what they are for and why.

### 6.1 The owning roles

| Database | Role needs |
|---|---|
| `smartserve_auth` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` on the Identity and `ErasureRequests` tables; `CREATE`/`DROP` on the schema, **only** for the migration runner. |
| `smartserve_inventory` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` on the inventory tables; `CREATE`/`DROP` on the schema, **only** for the migration runner. |

The application role and the migration role should be **different**. The
application role does not need `CREATE`/`DROP` at run time — the schema only
changes when the migration runner applies a migration. Splitting them means a
compromised service container cannot rewrite the schema.

In practice that means four roles:

| Role | Used by |
|---|---|
| `smartserve_app_runtime` | The Auth and Inventory services. Member of `smartserve_app`, so it can be revoked in one statement. |
| `smartserve_app` | Holds the table privileges. Never logged into directly. |
| `smartserve_reporting` | The Reporting service. `SELECT` only. |
| `smartserve_migrator` | `tools/SmartServe.DbMigrator` only. Never a service. |

Provision them with:

```bash
psql -v app_password='…' -v reporting_password='…' -v migrator_password='…' \
      -U postgres -d postgres -f db/provision-roles.sql
```

and check the result with `psql -U postgres -d postgres -f db/verify-privileges.sql`.

### 6.2 The Reporting Service's read-only role

The Reporting Service queries both databases and must never write. Give it a
role with `SELECT` only:

```sql
CREATE ROLE smartserve_reporting LOGIN PASSWORD '…';

GRANT CONNECT ON DATABASE smartserve_auth      TO smartserve_reporting;
GRANT CONNECT ON DATABASE smartserve_inventory TO smartserve_reporting;

GRANT USAGE ON SCHEMA public TO smartserve_reporting;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO smartserve_reporting;

-- Future tables created by a migration are covered too.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO smartserve_reporting;
```

Two layers protect this, not one:

1. The **database role** has no `INSERT`/`UPDATE`/`DELETE` privilege.
2. The `ReportingDbContext` **throws on `SaveChanges`**, so EF Core never
   issues a write even if the privilege were granted by mistake.

The second layer is deliberate defence in depth: the first protects the
database, the second protects the invariant that FR-RPT-5 describes, even
when someone runs the service against a privileged role during debugging.

---

## 7. Failure behaviour

### 7.1 The database is unreachable

- The services **still start**. A database outage must not take down every
  replica at once — that would turn a recoverable dependency failure into a
  total outage.
- `GET /health` keeps returning 200. The process is fine.
- `GET /health/ready` returns **503**. The orchestrator withdraws traffic.
- Requests that need the database fail with a generic 500. The detail is
  **logged, never echoed to the client** — a stack trace would disclose the
  schema.

### 7.2 A query hangs

Each service sets a command timeout on its connection string: 20 seconds for
Auth and Inventory, 30 seconds for Reporting (its aggregates are the slowest
queries in the system). A statement that never returns is therefore cut off
rather than holding a request thread forever.

**Npgsql's `EnableRetryOnFailure` is deliberately NOT enabled.** EF Core's
retrying execution strategy rejects user-initiated transactions unless every
one of them is wrapped in `CreateExecutionStrategy().ExecuteAsync(...)`, and
the Inventory Service relies on explicit transactions for its
`SELECT … FOR UPDATE` row locking (FR-MOV-6, FR-PO-3). Enabling the retry
strategy without restructuring those transactions would turn every movement
and purchase-order write into a runtime failure. Transient connection loss
is handled at the deployment layer instead: `/health/ready` reports "not
ready" while PostgreSQL is unreachable, and the orchestrator restarts the
container.

### 7.3 A migration fails

EF Core wraps each migration in a transaction. A failed migration is rolled
back and is **not** recorded in `__EFMigrationsHistory`, so the database is
left exactly as it was. The tool exits non-zero. Fix the cause and re-run
`apply --yes`; the migration is retried from the start.

### 7.4 The JWT signing key does not match across services

Tokens issued by the Auth Service are rejected by the other two with 401.
The symptom is "I can sign in but every screen is empty". Check that
`Jwt__SigningKey` is byte-identical in all three services.

---

## 8. Logs

Unhandled exceptions are converted to a generic 500 by the exception
handler. **The detail only exists in the server log.** When a request fails
with an unexplained 500, the server log is the only place the cause is
recorded — so it must be collected.

The integration test suite writes the same way: `AuthServiceFactory` and
`InventoryServiceFactory` add a `FileLoggerProvider` that writes to
`%TEMP%/smartserve-auth-test.log` and `%TEMP%/smartserve-inventory-test.log`,
because an API that returns a generic 500 by design leaves the underlying
exception only in the log.

---

## 9. Local development

```bash
# 1. One-time, per service. Never commit these.
cd src/backend/AuthService
dotnet user-secrets set "Jwt:SigningKey" "$(openssl rand -base64 48)"
dotnet user-secrets set "ConnectionStrings:AuthDb" "Host=localhost;Port=5432;Database=smartserve_auth;Username=…;Password=…"

cd src/backend/InventoryService
dotnet user-secrets set "Jwt:SigningKey" "$(openssl rand -base64 48)"   # THE SAME VALUE
dotnet user-secrets set "ConnectionStrings:InventoryDb" "…"

cd src/backend/ReportingService
dotnet user-secrets set "Jwt:SigningKey" "$(openssl rand -base64 48)"   # THE SAME VALUE
dotnet user-secrets set "ConnectionStrings:ReportingDb" "…"
```

The **same** signing key must be used in all three. Generating one per
service is the single most common local-setup mistake, and it presents as
"sign-in works but nothing else does".

```bash
# 2. Run the services.
dotnet run --project src/backend/AuthService      --urls http://localhost:5100
dotnet run --project src/backend/InventoryService --urls http://localhost:5101
dotnet run --project src/backend/ReportingService --urls http://localhost:5102

# 3. Run the front end.
cd src/frontend && npm run dev
```

In Development the two owning services apply their migrations at startup,
so a fresh database is initialised automatically. The Reporting Service
applies none.

---

## 10. Test databases

The integration tests run against **separate** databases:

- `smartserve_auth_test`
- `smartserve_inventory_test`
- `smartserve_reporting_test`

They are created by the discovery probe and are rebuilt by the real
migrations at the start of each test class, so the test schema is identical
to the production schema. The live databases are never opened by a test.

```bash
export SMARTSERVE_TEST_POSTGRES="Host=localhost;Port=5432;Username=…;Password=…"
cd src/backend && dotnet test SmartServe.sln
```

**Never point `SMARTSERVE_TEST_POSTGRES` at a live database.** The test
fixtures call `EnsureDeletedAsync()` on the database they are given, which
drops the schema. Pointing that at `smartserve_auth` would destroy the staff
accounts.

---

## 11. What must NOT go into a container image

The Docker phase has not been written yet. When it is, the following must
be kept out of the images, and the reasoning is recorded here so the
decision is not re-litigated later.

### 11.1 `src/backend/_DiscoveryProbe/`

This directory is a **developer scratch tool**, not part of the product.
It is deliberately **not** a project in `SmartServe.sln`, so
`dotnet build SmartServe.sln` and `dotnet publish` cannot produce it.

It contains utilities that are destructive by design — `ScratchDbReset`,
`BackupHelper`, `InventoryCleanup`, `RoleCleanup` — and one that creates
and drops database roles. None of that belongs in a deployed image.

**A `.dockerignore` must exclude it** if the build context is
`src/backend`. Copying only the published output
(`COPY --from=build /app/publish .`) avoids the problem entirely and is
the preferred approach.

Its *source* is kept in the repository deliberately: it documents how the
schema, the identity columns and the privilege model were actually
verified, which is more useful than a summary of it.

### 11.2 Test and development assets

| Path | Why |
|---|---|
| `src/backend/tests/` | Test projects. Not needed at run time. |
| `src/frontend/node_modules/` | Reinstalled by `npm ci` in the image. |
| `src/frontend/.next/` | A build artefact, rebuilt in the image. |
| `src/backend/**/bin/`, `obj/` | Build output. Rebuilt in the image. |
| `backups/` | Logical database dumps. They contain the live data, including password hashes. |
| `.env`, `.env.local`, `secrets.json` | Secrets. Supplied by the platform's secret store, never baked in. |

### 11.3 The secrets themselves

No image may contain a connection string, a password or the JWT signing
key. They are supplied at **run** time as environment variables
(`ConnectionStrings__AuthDb`, `Jwt__SigningKey`, …), which is what the
services already read.

The **front end** holds no secrets at all — its `NEXT_PUBLIC_*` values are
public by definition and are inlined into browser-visible JavaScript at
**build** time. That is a build-time injection, not a run-time one, and
it is the reason the front-end image must be rebuilt when a service URL
changes.
