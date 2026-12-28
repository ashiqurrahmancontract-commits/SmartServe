# SmartServe

SmartServe is a staff-facing inventory management system for a food-service
operation. It tracks ingredients, batches, stock movements, waste, suppliers,
purchase orders, storage locations and low-stock alerts, and reports on all of
it through a role-aware dashboard.

The system is a three-service .NET 8 backend behind a Next.js front end, with
PostgreSQL for persistence.

---

## 1. Architecture

| Component | Technology | Default URL | Purpose |
|---|---|---|---|
| Auth Service | ASP.NET Core 8 Web API | `http://localhost:5100` | Staff accounts, roles, sign-in, erasure requests |
| Inventory Service | ASP.NET Core 8 Web API | `http://localhost:5101` | Ingredients, batches, movements, suppliers, purchase orders, alerts |
| Reporting Service | ASP.NET Core 8 Web API | `http://localhost:5102` | Read-only aggregations over the Inventory and Auth schemas |
| Front end | Next.js 16 (App Router), React 19, TypeScript | `http://localhost:3000` | The operator UI |
| Databases | PostgreSQL | `localhost:5432` | `smartserve_auth`, `smartserve_inventory` |

**The Reporting Service owns no schema and never writes.** It opens the same
two databases as the other services but issues `SELECT`s only, and its
`DbContext` throws on `SaveChanges` as a second, independent layer of
protection (FR-RPT-5). See `docs/OPERATIONS.md` §6.2.

### Repository layout

```
SmartServe/
├── db/                       database role provisioning (plain SQL + psql driver)
├── docs/                     PRD, SRS and the operations runbook
├── src/
│   ├── backend/
│   │   ├── AuthService/      ASP.NET Core Identity + JWT issuance
│   │   ├── InventoryService/ EF Core inventory domain
│   │   ├── ReportingService/ read-only reporting
│   │   ├── tools/
│   │   │   └── SmartServe.DbMigrator/   out-of-band migration runner
│   │   ├── tests/
│   │   │   ├── SmartServe.UnitTests/        business rules, JWT, RBAC matrix
│   │   │   └── SmartServe.IntegrationTests/  live HTTP against real PostgreSQL
│   │   ├── _DiscoveryProbe/  schema inspection / backup tooling (not in the solution)
│   │   └── .env.example
│   └── frontend/
│       ├── src/app/          App Router pages
│       ├── src/components/   UI components
│       └── .env.example
└── .gitignore
```

---

## 2. Roles and permissions

Four roles, defined by the SRS §4.1 permission matrix:

| Role | Summary |
|---|---|
| `owner` | Full administrative control, including user management and permissions |
| `manager` | Operational control over inventory, purchasing and reports |
| `kitchen_staff` | Day-to-day movement and waste recording; no cost visibility |
| `storekeeper` | Stock, batch and receiving control; no cost visibility |

The permission matrix is enforced **server-side** on every endpoint. The UI
hides what a role cannot do, but hiding is a courtesy, not a control.

**Cost privacy (FE-6).** Cost fields are omitted from responses entirely —
not zeroed, not hidden in the UI — for roles that are not permitted to see
them. The omission is enforced by the API contract, not by the client.

---

## 3. Prerequisites

- **.NET SDK 8.0** (developed against 8.0.426)
- **Node.js 20+** and npm
- **PostgreSQL 14+**
- **OpenSSL** (optional — used only to generate a signing key)

---

## 4. Getting started

### 4.1 Create the databases

```sql
CREATE DATABASE smartserve_auth;
CREATE DATABASE smartserve_inventory;
```

Then provision the database roles:

```bash
psql -v app_password='…' -v reporting_password='…' -v migrator_password='…' \
      -U postgres -d postgres -f db/provision-roles.sql
```

This gives the services a role that can read and write data but **not** change
the schema, gives the Reporting Service a `SELECT`-only role, and keeps the
migration runner on a separate role entirely. See `db/README.md` for the
details and `docs/OPERATIONS.md` §6 for the rationale.

> For a quick local start you can skip this and connect as `postgres`. That is
> convenient but over-privileged — see the note in `db/README.md`.

### 4.2 Configure the backend

Use ASP.NET Core user-secrets. They live outside the repository, so nothing
sensitive ever touches the working tree.

```bash
cd src/backend/AuthService
dotnet user-secrets set "Jwt:SigningKey" "$(openssl rand -base64 48)"
dotnet user-secrets set "ConnectionStrings:AuthDb" "Host=localhost;Port=5432;Database=smartserve_auth;Username=…;Password=…"

cd ../InventoryService
dotnet user-secrets set "Jwt:SigningKey" "<<THE SAME VALUE>>"
dotnet user-secrets set "ConnectionStrings:InventoryDb" "Host=localhost;Port=5432;Database=smartserve_inventory;Username=…;Password=…"

cd ../ReportingService
dotnet user-secrets set "Jwt:SigningKey" "<<THE SAME VALUE>>"
dotnet user-secrets set "ConnectionStrings:ReportingDb" "Host=localhost;Port=5432;Database=smartserve_inventory;Username=…;Password=…"
```

> **The signing key must be byte-identical across all three services.** The Auth
> Service signs the token; the other two verify it. A mismatch presents as
> *"I can sign in but every screen is empty"*. This is the single most common
> local-setup mistake.

See `src/backend/.env.example` for the full list, including
`Jwt__Issuer`, `Jwt__Audience`, `Jwt__ExpiryMinutes` and
`Cors__AllowedOrigins__0`.

### 4.3 Apply the schema

In `Development`, the two owning services apply their migrations at startup,
so a fresh database initialises itself. To apply them explicitly instead:

```bash
cd src/backend
dotnet run --project tools/SmartServe.DbMigrator -- status
dotnet run --project tools/SmartServe.DbMigrator -- apply
dotnet run --project tools/SmartServe.DbMigrator -- apply --yes
```

The tool takes a PostgreSQL advisory lock, refuses databases whose name does
not look like a deployment database, and is read-only unless `--yes` is
passed.

### 4.4 Configure the front end

```bash
cd src/frontend
cp .env.example .env.local
```

Set:

```
NEXT_PUBLIC_DATA_SOURCE=live
NEXT_PUBLIC_API_AUTH_URL=http://localhost:5100
NEXT_PUBLIC_API_INVENTORY_URL=http://localhost:5101
NEXT_PUBLIC_API_REPORTING_URL=http://localhost:5102
```

`NEXT_PUBLIC_DATA_SOURCE=demo` (the default) serves browser-local demo data
and requires no backend. The app never silently mixes the two: in `live` mode a
failing API surfaces an error rather than quietly displaying demo numbers.

> `NEXT_PUBLIC_*` variables are inlined at **build** time. Changing them
> requires a rebuild, not just a restart.

### 4.5 Run

```bash
# Backend
dotnet run --project src/backend/AuthService      --urls http://localhost:5100
dotnet run --project src/backend/InventoryService --urls http://localhost:5101
dotnet run --project src/backend/ReportingService --urls http://localhost:5102

# Front end
cd src/frontend && npm install && npm run dev
```

---

## 5. Testing

```bash
# Backend
cd src/backend && dotnet build SmartServe.sln
dotnet test SmartServe.sln

# Front end
cd src/frontend && npm run lint && npx tsc --noEmit && npm test
```

The integration tests run against **separate** databases
(`smartserve_auth_test`, `smartserve_inventory_test`,
`smartserve_reporting_test`), provisioned automatically:

```bash
export SMARTSERVE_TEST_POSTGRES="Host=localhost;Port=5432;Username=…;Password=…"
```

> **Never point `SMARTSERVE_TEST_POSTGRES` at a live database.** The test
> fixtures call `EnsureDeletedAsync()` on the database they are given, which
> drops the schema.

---

## 6. Operations

`docs/OPERATIONS.md` is the runbook. It covers configuration, the migration
policy and production deploy procedure, backup and restore, health-check
semantics, database privileges, failure behaviour and local development.

Two points worth reading before deploying:

- **Liveness never touches the database.** `GET /health` must stay green
  during a database outage — restarting every container would turn a
  recoverable blip into an outage. `GET /health/ready` is the one to wire into
  the load balancer; it returns 503 while PostgreSQL is unreachable.
- **Schema changes are never implicit in Production.** Migrations are applied
  out of band by the migrator tool, before the new images are deployed.

---

## 7. Security notes

- No credential, connection string or signing key may enter source control.
  `.env.example` files contain placeholders only.
- All three services refuse to start without a signing key and a connection
  string, with a readable message rather than a default value.
- CORS is never configured with a wildcard: the browser sends an
  `Authorization` header, and `*` would let any site make authenticated calls.
  The production allow-list is **empty by default** and must be set explicitly
  with `Cors__AllowedOrigins__0` — an unconfigured service trusts no origin.
- Unhandled exceptions return a generic 500; the detail goes to the server log
  and is never echoed to the client, because a stack trace would disclose the
  schema.
- The Reporting Service's read-only guarantee is enforced at both the database
  role and the EF Core layer.
- The application role cannot alter the schema; only the separate migration
  role can. A compromised service container cannot rewrite the database.
- Swagger is served in Development only — the endpoint does not exist in
  Production.
- Both dependency ecosystems are clean: `dotnet list package --vulnerable`
  and `npm audit` both report zero.

---

## 8. Known gaps

- **SMTP delivery is not implemented.** Alert notifications are evaluated and
  acknowledged, and each outbound email intent is recorded durably in
  `EmailRecords` with status `queued`, but no SMTP connection is opened. See
  `docs/OPERATIONS.md` §2.4.
- **Docker packaging is not yet implemented.** No `Dockerfile` or
  `docker-compose.yml` exists; the images must be built with the correct
  `NEXT_PUBLIC_*` build arguments. `docs/OPERATIONS.md` §11 records what must
  be kept out of those images.
- **The repository is not yet under version control.** No `git init` has been
  run, so there is no history to audit. `.gitignore` is in place and ready.
