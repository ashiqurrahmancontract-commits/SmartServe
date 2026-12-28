-- =====================================================================
-- SmartServe — role definitions and grants (database-independent)
-- =====================================================================
--
-- This file is the AUTHORITATIVE statement set. It contains only
-- plain SQL: no psql meta-commands, no `:'variable'` substitutions.
-- That means it can be executed by psql, by Npgsql, by any migration
-- tool, or by a test harness — and it is what the verification
-- harness in src/backend/_DiscoveryProbe asserts against.
--
-- Do not run this file directly. Run db/provision-roles.sql, which
-- creates the databases/roles and connects to each database before
-- applying the per-database half of the grants.
--
-- The password placeholders below are substituted by provision-roles.sql
-- before execution. If you execute this file directly, the roles are
-- created with a password that must be changed immediately.

-- ---------------------------------------------------------------------
-- 1. Roles
-- ---------------------------------------------------------------------
-- Idempotent: CREATE ROLE is skipped if the role already exists, so
-- re-running never resets a password that an operator changed.

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartserve_app') THEN
        CREATE ROLE smartserve_app LOGIN PASSWORD 'CHANGE_ME_app_password';
        RAISE NOTICE 'created role smartserve_app';
    ELSE
        RAISE NOTICE 'role smartserve_app already exists';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartserve_app_runtime') THEN
        CREATE ROLE smartserve_app_runtime LOGIN PASSWORD 'CHANGE_ME_app_password';
        RAISE NOTICE 'created role smartserve_app_runtime';
    ELSE
        RAISE NOTICE 'role smartserve_app_runtime already exists';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartserve_reporting') THEN
        CREATE ROLE smartserve_reporting LOGIN PASSWORD 'CHANGE_ME_reporting_password';
        RAISE NOTICE 'created role smartserve_reporting';
    ELSE
        RAISE NOTICE 'role smartserve_reporting already exists';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartserve_migrator') THEN
        CREATE ROLE smartserve_migrator LOGIN PASSWORD 'CHANGE_ME_migrator_password';
        RAISE NOTICE 'created role smartserve_migrator';
    ELSE
        RAISE NOTICE 'role smartserve_migrator already exists';
    END IF;
END
$$;

-- The runtime login inherits the application's privileges, so revoking
-- access from the service containers is one statement:
--   REVOKE smartserve_app FROM smartserve_app_runtime;
GRANT smartserve_app TO smartserve_app_runtime;

-- smartserve_reporting is deliberately NOT a member of smartserve_app:
-- membership would grant it INSERT/UPDATE/DELETE and defeat FR-RPT-5.

-- ---------------------------------------------------------------------
-- 2. Connection rights
-- ---------------------------------------------------------------------
-- CONNECT is granted to PUBLIC by default in PostgreSQL. Revoking it
-- from PUBLIC and granting it explicitly means a role created later
-- does not silently inherit database access.
--
-- Run this from the `postgres` database, before \connect-ing away.

REVOKE ALL ON DATABASE smartserve_auth      FROM PUBLIC;
REVOKE ALL ON DATABASE smartserve_inventory FROM PUBLIC;

GRANT CONNECT ON DATABASE smartserve_auth      TO smartserve_app, smartserve_app_runtime, smartserve_reporting, smartserve_migrator;
GRANT CONNECT ON DATABASE smartserve_inventory TO smartserve_app, smartserve_app_runtime, smartserve_reporting, smartserve_migrator;
