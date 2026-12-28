-- =====================================================================
-- SmartServe — database role provisioning (psql driver)
-- =====================================================================
--
-- Run this ONCE, as the database OWNER (the `postgres` superuser, or
-- whichever role owns the `smartserve_auth` and `smartserve_inventory`
-- schemas), BEFORE deploying the services.
--
--   psql -U postgres -d postgres -f db/provision-roles.sql
--
-- It creates four roles:
--
--   smartserve_app         DML on the auth + inventory tables.
--                          No CREATE, no DROP, no DDL.
--   smartserve_reporting   SELECT only, across both databases.
--                          Cannot write at all (FR-RPT-5).
--   smartserve_migrator    Owns the schema. Used by
--                          tools/SmartServe.DbMigrator to apply
--                          migrations. NOT used by any service.
--   smartserve_app_runtime The login the service containers actually
--                          use. It is a member of smartserve_app, so
--                          revoking it is a single operation.
--
-- The passwords below are PLACEHOLDERS and MUST be replaced. Pass
-- them on the command line:
--
--   psql -v app_password='...' -v reporting_password='...' \
--         -v migrator_password='...' \
--         -U postgres -d postgres -f db/provision-roles.sql
--
-- The script is IDEMPOTENT: running it twice does not error and does
-- not reset a password that has already been changed — if the role
-- already exists, the CREATE ROLE is skipped and the password is
-- left alone. To change a password deliberately, run the ALTER ROLE
-- statement by hand.
--
-- It creates NO databases and drops NO tables. It never touches
-- application data.
--
-- After running it, set the service connection strings to:
--
--   AuthService      ConnectionStrings__AuthDb      -> smartserve_app
--   InventoryService ConnectionStrings__InventoryDb -> smartserve_app
--   ReportingService ConnectionStrings__ReportingDb -> smartserve_reporting
--   DbMigrator       ConnectionStrings__AuthDb      -> smartserve_migrator
--                    ConnectionStrings__InventoryDb -> smartserve_migrator
--
-- See docs/OPERATIONS.md §6 for the rationale, and db/README.md for
-- the full procedure.

\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------
-- Placeholder passwords. Override with -v <name>=<value> on the psql
-- command line.
-- ---------------------------------------------------------------------
\if :{?app_password}
\else
\set app_password 'CHANGE_ME_app_password'
\endif

\if :{?reporting_password}
\else
\set reporting_password 'CHANGE_ME_reporting_password'
\endif

\if :{?migrator_password}
\else
\set migrator_password 'CHANGE_ME_migrator_password'
\endif

-- ---------------------------------------------------------------------
-- Sanity check: the databases must already exist. This script grants
-- privileges on them; it does not create them.
-- ---------------------------------------------------------------------
SELECT datname FROM pg_database WHERE datname IN ('smartserve_auth', 'smartserve_inventory') ORDER BY datname;

\echo 'Run: \i db/roles.sql   \i db/grants-auth.sql   \i db/grants-inventory.sql'
\echo '(or let this script drive them — see the next block)'

-- =====================================================================
-- The authoritative statements live in plain-SQL files so they can be
-- executed and VERIFIED by anything, not only psql.
-- =====================================================================

\echo '--- roles ---'
\i db/roles.sql

\echo '--- grants: smartserve_auth ---'
\connect smartserve_auth
\i db/grants-auth.sql

\echo '--- grants: smartserve_inventory ---'
\connect smartserve_inventory
\i db/grants-inventory.sql

\connect postgres

-- =====================================================================
-- Verification
-- =====================================================================
\echo ''
\echo '=== roles ==='
SELECT rolname,
       rolcanlogin  AS "login",
       rolsuper     AS superuser,
       rolcreatedb  AS createdb,
       rolcreaterole AS createrole
  FROM pg_roles
 WHERE rolname LIKE 'smartserve%'
 ORDER BY rolname;

\echo ''
\echo '=== role memberships ==='
SELECT r.rolname AS "member",
       g.rolname AS "member of"
  FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.member
  JOIN pg_roles g ON g.oid = m.roleid
 WHERE r.rolname LIKE 'smartserve%'
 ORDER BY 1, 2;

\echo ''
\echo 'Done. Set the connection strings as described in db/README.md.'
