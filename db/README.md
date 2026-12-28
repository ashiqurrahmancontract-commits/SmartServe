# `db/` — database roles and privileges

The scripts here create the **PostgreSQL roles** the services run as.

They are separate from the **migrations** in
`src/backend/*/Migrations/`. A migration changes the *schema*; a role
decides *who may touch it*. Both are needed before a deployment, and they
are run at different times by different credentials.

| File | What it does | Run as | When |
|---|---|---|---|
| `roles.sql` | Creates the four roles and sets the database-level CONNECT rights. | Database owner (`postgres`). | Once, before first deploy. |
| `grants-auth.sql` | Grants inside `smartserve_auth`. | Database owner. | Once, before first deploy. |
| `grants-inventory.sql` | Grants inside `smartserve_inventory`. | Database owner. | Once, before first deploy. |
| `provision-roles.sql` | The psql driver that runs all three in order. | Database owner. | Once, before first deploy. |
| `verify-privileges.sql` | Read-only report of the effective privileges. | Any role that can read the catalogue. | After provisioning, and after any grant change. |

---

## The four roles

| Role | Can | Used by |
|---|---|---|
| `smartserve_app` | `SELECT`/`INSERT`/`UPDATE`/`DELETE` on the tables. **No** `CREATE`, **no** `DROP`, no DDL. | The Auth and Inventory services. |
| `smartserve_reporting` | `SELECT` only, across both databases. Cannot write at all. | The Reporting service (FR-RPT-5). |
| `smartserve_migrator` | Everything, including DDL. | `tools/SmartServe.DbMigrator` only. **Never** a service. |
| `smartserve_app_runtime` | Exactly what `smartserve_app` can do (it is a member of it). | The service containers. |

### Why there are two application roles

`smartserve_app` holds the privileges; `smartserve_app_runtime` holds the
password. The service logs in as `smartserve_app_runtime`, so revoking the
application's access is a single statement that does not touch the
credential:

```sql
REVOKE smartserve_app FROM smartserve_app_runtime;
```

### Why the reporting role is not a member of `smartserve_app`

If it were, PostgreSQL would honour the membership and the reporting role
could write. It is deliberately a separate role with `SELECT` and nothing
else, so FR-RPT-5 is enforced by the database and not only by application
code. (`ReportingDbContext` additionally throws on `SaveChanges` — that is
the second layer, not the first.)

---

## Running it

The databases must already exist. The scripts grant privileges on them;
they do not create them and they never drop a table.

### 1. Provision

```bash
psql -v app_password='…' \
      -v reporting_password='…' \
      -v migrator_password='…' \
      -U postgres -d postgres -f db/provision-roles.sql
```

The passwords are mandatory: the script refuses to leave a role with the
placeholder value. Generate them with `openssl rand -base64 32`.

The script is **idempotent**. Running it twice does not error and does not
reset a password an operator has changed — an existing role is left alone.
To change a password deliberately:

```sql
ALTER ROLE smartserve_app_runtime PASSWORD '…';
```

### 2. Verify

```bash
psql -U postgres -d postgres -f db/verify-privileges.sql
```

Read the summary at the bottom. The lines that matter:

```
 smartserve_app        can_select=t can_insert=t can_update=t can_delete=t can_create_schema_objects=f
 smartserve_reporting  can_select=t can_insert=f can_update=f can_delete=f can_create_schema_objects=f
```

If `smartserve_reporting` shows any write privilege, **stop** — the
read-only guarantee is gone.

### 3. Point the services at the new roles

```bash
# AuthService
export ConnectionStrings__AuthDb='Host=db;Database=smartserve_auth;Username=smartserve_app_runtime;Password=…'

# InventoryService
export ConnectionStrings__InventoryDb='Host=db;Database=smartserve_inventory;Username=smartserve_app_runtime;Password=…'

# ReportingService — note the different role
export ConnectionStrings__ReportingDb='Host=db;Database=smartserve_inventory;Username=smartserve_reporting;Password=…'

# DbMigrator — note the different role again
export ConnectionStrings__AuthDb='Host=db;Database=smartserve_auth;Username=smartserve_migrator;Password=…'
export ConnectionStrings__InventoryDb='Host=db;Database=smartserve_inventory;Username=smartserve_migrator;Password=…'
```

> The migration runner and the services use **different** connection
> strings, even though they point at the same databases. That is the
> point: a compromised service container cannot rewrite the schema.

---

## Verifying the scripts without deploying them

`src/backend/_DiscoveryProbe` contains a harness that applies these exact
scripts to **throwaway databases** and asserts the resulting privileges —
both by reading the catalogue and by actually attempting the operations as
each role.

```bash
cd src/backend/_DiscoveryProbe
SMARTSERVE_PROBE_CHECK_ROLES=1 dotnet run --no-launch-profile
```

It creates `smartserve_auth_probe` and `smartserve_inventory_probe`,
applies the scripts, asserts 34 expectations, then drops the databases and
the roles again. The live databases are never modified, and the
database-level ACL is captured before and restored afterwards.

If a previous run was interrupted and left the roles behind:

```bash
SMARTSERVE_PROBE_CLEAN_ROLES=1 SMARTSERVE_PROBE_RESTORE_PUBLIC_CONNECT=1 dotnet run --no-launch-profile
```

---

## Development

On a development machine the services typically connect as `postgres`,
which is a superuser and owns every table. That is convenient and it is
**over-privileged**: it means a bug in the application can drop a table,
and the least-privilege model above is not actually being exercised.

Two options:

1. **Use the roles.** Provision them as above and point the development
   connection strings at `smartserve_app_runtime`. The migrations then
   need `smartserve_migrator`, so the development workflow is: apply
   migrations with the migrator role, run the services with the app role.
   This is the closest to production and is what the Docker deployment
   will do.

2. **Keep `postgres` for convenience.** Accept that the development
   environment does not exercise the privilege model. The privilege model
   is still verified by the probe harness above, so it is not untested —
   it is just not what the development services run under.

---

## Why the statements live in plain SQL

`roles.sql`, `grants-auth.sql` and `grants-inventory.sql` contain no
psql meta-commands. That is deliberate: it means they can be executed by
psql, by Npgsql, by any migration tool, or by the verification harness
above — and it means they can be **asserted against** rather than merely
reviewed.

`provision-roles.sql` is the only file that needs psql, because it is the
one that has to switch databases.
