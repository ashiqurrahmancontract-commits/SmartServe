-- =====================================================================
-- SmartServe — grants within the smartserve_inventory database
-- =====================================================================
--
-- Plain SQL only. Applied by db/provision-roles.sql after
-- \connect smartserve_inventory.
--
-- Same three-role split as the auth database. See
-- db/grants-auth.sql for the commentary; this file differs only in
-- the tables it covers.

GRANT USAGE ON SCHEMA public TO smartserve_app, smartserve_app_runtime, smartserve_reporting;

-- --- the application role -------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE
  ON ALL TABLES IN SCHEMA public
  TO smartserve_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO smartserve_app;

REVOKE CREATE ON SCHEMA public FROM smartserve_app;
REVOKE CREATE ON SCHEMA public FROM smartserve_app_runtime;

-- The purchase-order number sequences are nextval()-ed here.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO smartserve_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO smartserve_app;

-- --- the reporting role ----------------------------------------------
GRANT SELECT ON ALL TABLES IN SCHEMA public TO smartserve_reporting;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO smartserve_reporting;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO smartserve_reporting;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO smartserve_reporting;

-- --- the migrator role -----------------------------------------------
GRANT USAGE, CREATE ON SCHEMA public TO smartserve_migrator;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO smartserve_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON TABLES TO smartserve_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON SEQUENCES TO smartserve_migrator;
