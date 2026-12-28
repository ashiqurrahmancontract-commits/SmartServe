-- =====================================================================
-- SmartServe — privilege verification
-- =====================================================================
--
-- Run this AFTER db/provision-roles.sql. It prints the effective
-- privileges so they can be read and checked by eye.
--
--   psql -U postgres -d postgres -f db/verify-privileges.sql
--
-- WHAT TO LOOK FOR
--
--   smartserve_reporting  must show ONLY "r" (SELECT). If it shows
--                         "w" (write) or "W" (write WITHOUT grant),
--                         STOP — the reporting role can write and
--                         FR-RPT-5's database-level guarantee is gone.
--
--   smartserve_app        must show "arwd" (all four) and must NOT
--                         be able to CREATE or DROP.
--
--   smartserve_migrator   must show "arwdDxt" (the full set).
--
-- The column "can create schema objects" is the important one for
-- the application role: it must be false.
--
-- This script only reads. It changes nothing.

\echo ''
\echo '=== Roles ==='
SELECT rolname,
       rolcanlogin   AS "login",
       rolsuper      AS superuser,
       rolcreatedb   AS createdb,
       rolcreaterole AS createrole,
       rolbypassrls  AS bypassrls
  FROM pg_roles
 WHERE rolname LIKE 'smartserve%'
 ORDER BY rolname;

\echo ''
\echo '=== Role memberships ==='
SELECT r.rolname AS "member",
       g.rolname AS "member of",
       m.admin_option
  FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.member
  JOIN pg_roles g ON g.oid = m.roleid
 WHERE r.rolname LIKE 'smartserve%'
 ORDER BY 1, 2;

\echo ''
\echo '=== Table privileges in smartserve_auth ==='
\connect smartserve_auth
SELECT table_name,
       grantee,
       string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
  FROM information_schema.table_privileges
 WHERE table_schema = 'public'
   AND grantee LIKE 'smartserve%'
 GROUP BY table_name, grantee
 ORDER BY grantee, table_name;

\echo ''
\echo '=== Schema privileges in smartserve_auth ==='
SELECT nspname AS schema,
       grantee,
       string_agg(nspprivilege, ',' ORDER BY nspprivilege) AS privileges
  FROM information_schema.usage_privileges
 WHERE object_schema = 'public'
   AND grantee LIKE 'smartserve%'
 GROUP BY nspname, grantee
 ORDER BY grantee;

\echo ''
\echo '=== Table privileges in smartserve_inventory ==='
\connect smartserve_inventory
SELECT table_name,
       grantee,
       string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
  FROM information_schema.table_privileges
 WHERE table_schema = 'public'
   AND grantee LIKE 'smartserve%'
 GROUP BY table_name, grantee
 ORDER BY grantee, table_name;

\echo ''
\echo '=== Sequence privileges in smartserve_inventory ==='
SELECT sequence_name,
       grantee,
       string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
  FROM information_schema.usage_privileges
 WHERE object_schema = 'public'
   AND grantee LIKE 'smartserve%'
 GROUP BY sequence_name, grantee
 ORDER BY grantee, sequence_name;

\connect postgres

\echo ''
\echo '=== Per-role summary (has_table_privilege) ==='
\connect smartserve_auth
SELECT 'smartserve_app'::text AS role_name,
       has_table_privilege('smartserve_app', 'AspNetUsers', 'SELECT')          AS can_select,
       has_table_privilege('smartserve_app', 'AspNetUsers', 'INSERT')          AS can_insert,
       has_table_privilege('smartserve_app', 'AspNetUsers', 'UPDATE')          AS can_update,
       has_table_privilege('smartserve_app', 'AspNetUsers', 'DELETE')          AS can_delete,
       has_schema_privilege('smartserve_app', 'public', 'CREATE')              AS can_create_schema_objects,
       has_schema_privilege('smartserve_app', 'public', 'USAGE')               AS can_use_schema
UNION ALL
SELECT 'smartserve_reporting',
       has_table_privilege('smartserve_reporting', 'AspNetUsers', 'SELECT'),
       has_table_privilege('smartserve_reporting', 'AspNetUsers', 'INSERT'),
       has_table_privilege('smartserve_reporting', 'AspNetUsers', 'UPDATE'),
       has_table_privilege('smartserve_reporting', 'AspNetUsers', 'DELETE'),
       has_schema_privilege('smartserve_reporting', 'public', 'CREATE'),
       has_schema_privilege('smartserve_reporting', 'public', 'USAGE');

\connect smartserve_inventory
SELECT 'smartserve_app'::text AS role_name,
       has_table_privilege('smartserve_app', 'Ingredients', 'SELECT')          AS can_select,
       has_table_privilege('smartserve_app', 'Ingredients', 'INSERT')          AS can_insert,
       has_table_privilege('smartserve_app', 'Ingredients', 'UPDATE')          AS can_update,
       has_table_privilege('smartserve_app', 'Ingredients', 'DELETE')          AS can_delete,
       has_schema_privilege('smartserve_app', 'public', 'CREATE')              AS can_create_schema_objects,
       has_schema_privilege('smartserve_app', 'public', 'USAGE')               AS can_use_schema
UNION ALL
SELECT 'smartserve_reporting',
       has_table_privilege('smartserve_reporting', 'Ingredients', 'SELECT'),
       has_table_privilege('smartserve_reporting', 'Ingredients', 'INSERT'),
       has_table_privilege('smartserve_reporting', 'Ingredients', 'UPDATE'),
       has_table_privilege('smartserve_reporting', 'Ingredients', 'DELETE'),
       has_schema_privilege('smartserve_reporting', 'public', 'CREATE'),
       has_schema_privilege('smartserve_reporting', 'public', 'USAGE');

\connect postgres

\echo ''
\echo 'Expected:'
\echo '  smartserve_app        SELECT/INSERT/UPDATE/DELETE = true, can_create_schema_objects = false'
\echo '  smartserve_reporting  SELECT = true, INSERT/UPDATE/DELETE = false, can_create_schema_objects = false'
