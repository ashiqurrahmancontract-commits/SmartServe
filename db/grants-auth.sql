-- =====================================================================
-- SmartServe — grants within the smartserve_auth database
-- =====================================================================
--
-- Plain SQL only. Applied by db/provision-roles.sql after
-- \connect smartserve_auth.
--
-- The three roles get deliberately different powers:
--
--   smartserve_app         SELECT/INSERT/UPDATE/DELETE on the tables.
--                          No CREATE, no DROP, no DDL.
--   smartserve_reporting   SELECT only. It cannot write.
--   smartserve_migrator    Full privileges: it applies the migrations
--                          and therefore owns the schema.

GRANT USAGE ON SCHEMA public TO smartserve_app, smartserve_app_runtime, smartserve_reporting;

-- --- the application role -------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE
  ON ALL TABLES IN SCHEMA public
  TO smartserve_app;

-- Tables created by a FUTURE migration are covered too.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO smartserve_app;

-- The application must not be able to change the schema.
REVOKE CREATE ON SCHEMA public FROM smartserve_app;
REVOKE CREATE ON SCHEMA public FROM smartserve_app_runtime;

-- Sequences: the Identity columns and the erasure-request sequence
-- are nextval()-ed by the application.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO smartserve_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO smartserve_app;

-- --- the reporting role ----------------------------------------------
-- SELECT and nothing else, in this database and in the inventory one.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO smartserve_reporting;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO smartserve_reporting;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO smartserve_reporting;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO smartserve_reporting;

-- --- the migrator role -----------------------------------------------
-- It applies migrations, so it must be able to create, alter and drop.
GRANT USAGE, CREATE ON SCHEMA public TO smartserve_migrator;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO smartserve_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON TABLES TO smartserve_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON SEQUENCES TO smartserve_migrator;
