-- Least-privilege PostgreSQL roles for staging (owner decision 2026-10-02; DATA-2, STACK-2, P-21).
--
-- Roles (all LOGIN, NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT, no membership in each other):
--   force_migrator  DDL and migrations (`db:migrate`), pg-boss schema install (`queue:install`). OWNS every schema
--                   object. Used by the one-shot jobs only, never by a long-running service.
--   force_api       Runtime of the API process (and the operator account CLI that runs in the api container).
--   force_worker    Runtime of the Worker process (mirror sync, heartbeat, pg-boss) and `sync-once`.
--   force_backup    READ ONLY: `backup` (pg_dump) and the live-side identity read of `restore-check`. Created NOLOGIN, then
--                   made LOGIN with its password. CONNECT on the database + membership in pg_read_all_data (SELECT on
--                   every table/sequence, USAGE on every schema, also on objects created later). INHERIT is required for
--                   that membership to apply, so this is the one role without NOINHERIT; it is a member of no other role.
--                   No write, no DDL, no CREATE, no TEMPORARY, no ownership, no BYPASSRLS (the schema uses no row-level
--                   security; if it ever does, pg_dump as this role fails loudly instead of dumping a partial copy).
-- No role here is a superuser and no credential is shared between services. The admin who runs this file
-- (CREATEROLE + ability to GRANT on the database) is not one of the four and must not be used by any service.
--
-- USAGE (idempotent: safe to re-run before the first migration, after any migration and after queue:install).
-- Passwords are supplied at run time and are NOT in this file. psql substitutes them as quoted literals:
--   psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 \
--        -v migrator_password="$MIGRATOR_PW" -v api_password="$API_PW" -v worker_password="$WORKER_PW" \
--        -v backup_password="$BACKUP_PW" \
--        -f deploy/staging/db-roles.sql
--   (a pre-hashed SCRAM verifier, `SCRAM-SHA-256$...`, is accepted as the value and keeps the clear password out of
--    server statement logs; a missing variable stops the script before anything is changed.)
-- Optional: -v adopt_existing=on  re-owns objects of an already populated database (created earlier by another
--   role, e.g. the compose POSTGRES_USER) to force_migrator. Run it once, deliberately, after a backup; it changes
--   owners only, it drops and rewrites nothing.
--
-- ORDER OF A DEPLOY: 1 this file -> 2 migrate (as force_migrator) -> 3 queue:install (as force_migrator) -> 4 start
--   api and worker (as force_api / force_worker). Re-running step 1 after 2 and 3 is optional (default privileges
--   already cover what the migrator creates in `pgboss`); it is required after a migration that adds a TABLE to
--   `public` (see "New tables" below).
--
-- PRIVILEGE MATRIX, schema `public` (derived from what apps/server does today; S select, I insert, U update, D delete)
--   table                                 force_api   force_worker   evidence
--   account                               S I U       - (cols id, status: S)   iam/account.repository (create, rehash, status), session join, demo-accounts check; account CLI. Worker: notification sweep joins push_device to account.status (push only to active accounts); never the hash or any other column
--   session                               S I U D     -              iam/session.repository
--   account_photo                         S I U D     iam/account-photo.repository (profile photo metadata, one row per account; the bytes are in the object store; D: photo removal)
--   account_seller_link                   S I U D     S              account.repository (upsert); account CLI; D: removal of an automatic (sankhya_auto) link when the ERP relation ends. Worker: the notification sweep reads it to find the seller account of an order born in Sankhya (removal notice)
--   auth_throttle                         S I U D     -              iam/throttle.repository (clear on success/unlock, purge)
--   audit_log                             I           -              iam/audit.service. Append-only: no S/U/D (never read by code)
--   installation_configuration_version    S           S I U(is_current)  configuration.repository (read); worker mirror-scope + sync.configuration (CFG-8, UNDETERMINED 1)
--   sync_state                            S           S I U          worker: sync-state, heartbeat. API reads (integration summary, /configuration)
--   sync_refresh                          S I U       S U            D-AB B3 + D-AD: API inserts the request, reads progress and closes a stuck one (expiry); worker claims it and writes the steps
--   erp_directory_user (ERP user code + seller code only),
--   erp_carrier (carrier code, name, active flag),
--   erp_city, erp_neighborhood, erp_street, erp_postal_code (ERP address registry for the customer registration picker and the CEP lookup),
--   erp_force_config, erp_force_discount_limit (AD_FORCECFG / AD_FORCELIMDESC: parameters and seller discount rules registered inside the ERP, read-only mirror),
--   erp_ipi_rate (IPI rate by ERP code, display estimate only),
--   erp_open_title (open receivable titles, read-only financial information),
--   erp_seller, erp_customer, erp_product, erp_product_group,
--   erp_price_table, erp_price_table_version,
--   erp_list_price                        S           S I U          worker mirror-writer upserts + soft delete (no DELETE). API is read-only (mirror.repository)
--   erp_sales_history_monthly, erp_seller_goal, erp_positivation_order, erp_sale_order_total,
--   erp_sales_history_customer_product    S           S I D          sales-history snapshots (stage D): the worker REPLACES the whole window in one transaction (DELETE + INSERT, no UPDATE). API is read-only (sales-history repository)
--   erp_panel_invoiced_week, erp_panel_order_balance,
--   erp_panel_product_month, erp_panel_seller, erp_panel_purchase_month, erp_panel_customer_product_month, erp_panel_commission, erp_panel_commission_billing, erp_panel_document, erp_panel_commission_note, erp_commission_rule, erp_commission_band, erp_commission_rule_group, erp_commission_rule_seller, erp_commission_check, erp_panel_commission_line, erp_panel_item_sale, erp_panel_product_name
--                                         S           S I D          management panel summaries (manager only): the worker replaces each snapshot; API is read-only (management repository)
--   erp_panel_balance, erp_panel_balance_order
--                                         S           S I            previous balance taken once per month: the worker only adds; never replaced
--                                         + column UPDATE (synced_at) on erp_customer for force_api only: templates.repository takes
--                                           SELECT ... FOR SHARE on the customer row, and PostgreSQL requires an UPDATE privilege for any
--                                           row lock. Smallest grant that satisfies it; no other erp_* column is writable by the API.
--   product_media                         S           S I U D     worker product-photo job writes metadata (DELETE: orphan cleanup); API reads it to serve photos
--   erp_user_photo                        S           S I U D     worker user-photo job mirrors TSIUSU.FOTO (rendition metadata; DELETE: photo removed in the ERP); API reads it as the avatar fallback
--   sales_order                           S I U D     -              orders.repository (status moves are UPDATEs; DELETE only for an order that never reached Sankhya, D-Y)
--   sales_order_item                      S I U D     S I U D      orders.repository (lines are replaced: DELETE + INSERT; worker UPDATE: adoptErpPrices writes the Sankhya price)
--   sales_order_approval                  S I U       -              orders approvals (discount approval requests: INSERT on submit, UPDATE on decision or invalidation; never deleted)
--   sales_order_erp_stage                 S           S I U D       worker writes the last known Sankhya stage of a delivered order (cascades with the order); API reads it for the order DTO
--   sales_order_erp_history               S           S I          worker records each NUNOTA replaced by an order edit (delete and recreate, 0065); API reads it for the order DTO
--   sales_order_release_pending           S           S I U D     worker mirrors the pending Sankhya release lines (release queue; DELETE when a line is released); API reads it for the queue
--   customer_order_template               S I U       -              templates.repository
--   customer_order_template_item          S I U D     -              templates.repository (items replaced)
--   customer_registration                 S I         S D + U(cols)  api: INSERT of the registration request (hourly-limit count, idempotent replay and open-document lookup read it); worker: reads the status and closes it (confirmed/rejected/unknown) on delivery through a COLUMN grant UPDATE (status, erp_customer_code, rejection_code, updated_at) only; DELETE by the 30-day retention of rejected rows. The API never updates or deletes
--   customer_registration_refusal         S I         S D            api: INSERT of a duplicate-document refusal and the hourly-limit count; carries no document data (account, reason, time). Worker: DELETE by the 24-hour purge (reads only to select by age), never inserts or updates
--   cnpj_lookup_cache                     S I U       -              cnpj.service: cache of the public CNPJ lookup (no worker access)
--   device                                S I U       -              device.repository: registration, approval, last-seen/last-sync
--   device_setting                        S I U       -              device.repository: installation-wide device settings (offline max days)
--   force_config                          S I U       -              force-config.repository: installation parameters (days without sync, default price table), single row
--   server_code                           S I D       -              server-code.repository: SHA-256 of the X-Server-Code secret, one active row (rotation = delete + insert in one transaction)
--   seller_discount_rule                  S I U D     -              force-config.repository: per-seller discount ceilings edited on the site
--   minimum_order_rule                    S I U D     -              force-config.repository: per-seller minimum order values edited on the site
--   activity_task                         S I U       S U            tasks.repository (api); the notification sweep reads due tasks and flags the reminder sent (worker S U)
--   notification                          S I U       S I U          api marks as read and inserts the "Pedido do cliente" notice of a customer-link order (SHARE-1, same transaction); the notification sweep creates and pushes them (worker S I U)
--   customer_share_link                   S I U       -              customer-share.repository (SHARE-1): link of a customer order page; only the SHA-256 of the token is stored; UPDATE = first open, use, revoke; never deleted
--   learn_module / learn_lesson           S I U D       -              learn module ("Aprender"): training content edited by admin and manager (audited)
--   learn_watched                         S I D         -              learn module: "assistida" of each account
--   work_day_off                          S I U D       S              days without work of the management panel (manager, audited); the worker reads it for worked days
--   owner_view_access                     S I U D       S U            owner view: who may see it (administrator, audited); the worker marks the day of the 7h summary
--   owner_digest_address                  S I U D       S U            further e-mails of the 7h summary (owner view grantors); the worker marks the day sent
--   sales_order_sent_item                 S I D         S              items of an order as sent to the ERP (replaced only by a resend)
--   erp_owner_stock / _sold_product / _order_line / _excluded_item  S  S I D  owner view mirrors, replaced by the worker (read-only ERP reads)
--   order_preview_link                    S I         -              order-preview.service ("Enviar para o cliente"): link to the PDF of an order being assembled; only the SHA-256 of the token is stored; never updated; deleted only by the cascade of its order
--   order_tracking                        S I         S I            tracking-code service (public tracking page): code PLC-XXXXXX created once when the order gets its Sankhya number (worker on delivery; api for the e-mail/link); the code is a bearer secret, never logged or audited; API reads it on the public page
--   order_stage_event                     S I         S I            first time an order reaches a stage (worker: stage read and delivery; api: reads for the public timeline); no UPDATE or DELETE, rows go with the order
--   order_email_request                   S I         S U            mail module: "Enviar para o cliente" by e-mail. api: INSERT of the request (address, order, requester) and status reads. worker: sends, closes and clears the address
--   outbound_email                        S I         S I U          mail module: queue of customer e-mails (kind, order, status; NO content, NO address). api: INSERT of 'order_received' in the submit transaction; worker: INSERT of 'order_confirmed'/'order_invoiced', claims and closes rows (mail.dispatch). account: the worker also reads (id, email, status) by column grant (Reply-To of the representative)
--   customer_price_version                S I U D     S           price-version module (PRICEVER-1): version of the price table chosen for a customer + valid-until; the worker only reads it
--   push_device                           S I U       S U            api registers the Expo token; the sweep disables dead tokens (worker S U)
--   integration_outbox                    S I U D     S U            api: INSERT on submit (same transaction as order -> queued); DELETE with its order (D-Y, never-delivered orders only; the dry-run record goes by cascade);
--                                                                      Row guard (migration 0039, trigger integration_outbox_customer_guard): rows of aggregate customer_registration are never deleted by any role and never updated by force_api (the grants stay table-wide because order rows share the table); updated_at is clamped and a status change restarts the 30-day clock; origin_id and aggregate binding are immutable once set.
--                                                                       worker: claims and closes deliveries (SNK-7). The order gate trigger reads sales_order as the invoking role.
--   integration_order_dry_run             -           S I D          worker: dry-run payload record (SNK-7 D-6); DELETE by the 30-day purge. The API reads only order_id, created_at and payload_hash (column grant, D-Z), never the payload
--   sales_order, sales_order_item         (above)     S I U on sales_order   worker: reads the order to build the payload; UPDATE status and erp_number on delivery; INSERT only for the mirror of the orders born in Sankhya (ORD-ALL, origin 'erp'; never DELETE)
--   audit_log                             I           I              worker records delivery outcomes (order.erp_*), append-only
--   schema_migration                      S           -              packages/db readiness() for /ready. Written only by force_migrator
--   Everything else in `public` (future tables included): force_migrator only (deny by default).
--   Also: force_worker gets TEMPORARY on the database (the mirror writer keeps a session-temporary table of seen keys).
--   Neither api nor worker has CREATE on any schema, ownership of anything, TRUNCATE, REFERENCES or TRIGGER.
--
-- PRIVILEGE MATRIX, schema `pgboss` (pg-boss 12.x; only the worker runs pg-boss, the API has no queue code)
--   force_migrator: owner (queue:install creates the schema, tables, functions and one table per queue)
--   force_worker:   USAGE on the schema; SELECT, INSERT, UPDATE, DELETE on all tables (and, through default
--                   privileges, on every table the migrator creates later: partitions of new queues, schema upgrades);
--                   USAGE, SELECT on sequences; EXECUTE on functions. No CREATE on the schema, no TRUNCATE.
--   force_api:      nothing.
--   See UNDETERMINED 3 for the part of pg-boss maintenance that needs more than DML.
--
-- NEW TABLES: default privileges give api and worker NOTHING on new `public` tables on purpose. A migration that
--   adds a table must add its line to the matrix above and to the GRANT block below in the same change; until then
--   the services cannot touch it (fail closed). Adding columns, indexes, constraints and triggers to an existing
--   table needs no new grant.
--
-- UNDETERMINED (reported to the owner, not guessed):
--   1. Who writes installation_configuration_version in staging: the one-shot `config-bootstrap` command
--      (apps/server) run as force_migrator writes the base file version; the dev `seed` refuses staging/production.
--      CFG-8 (Part 2): the WORKER now also writes it, only through the `sync.configuration` job (enabled by
--      CONFIG_SYNC_FROM_SANKHYA=1 or `sync:once sync.configuration`): INSERT of a new version and UPDATE restricted
--      to the column `is_current` (column-level grant). The API still only reads. Versions are never updated
--      otherwise and never deleted. A deploy that carries this change needs the roles file re-applied
--      (SF_RUN_DB_ROLES=1 on the next deploy).
--   2. integration_outbox: grants added by SNK-7 (see the matrix). Enqueue stays OFF by default (API
--      ERP_ORDER_ENQUEUE_ENABLED) and the worker sends nothing unless SANKHYA_ORDER_WRITE_ENABLED=true.
--   3. pg-boss 12 maintenance (supervise) may issue DDL (queue_stats partitions, BAM index builds, partition
--      drops). With migrate=false/createSchema=false the worker only needs DML in the tests run so far; verify on
--      the staging pg-boss version after the first long run (apps/server restricted-roles test covers start,
--      work, schedule, heartbeat and graceful stop).
--   4. Backup/restore: `backup` and the live side of `restore-check` use force_backup (backup.env). The RESTORE
--      TARGET is a different matter and is NOT created here: it is a scratch database, usually on another server,
--      with its own credential (restore-test.env) that owns that scratch database and has no access to the live
--      one. On the same server, the administrator creates, once and separately (never force_backup, never
--      force_migrator): CREATE ROLE force_restore LOGIN PASSWORD '...'; CREATE DATABASE sf_restore_test OWNER
--      force_restore; REVOKE ALL ON DATABASE sf_restore_test FROM PUBLIC. force_backup gets no write anywhere.
--   5. Managed providers (V-04/V-15) may not allow GRANT CREATE ON DATABASE or REVOKE on the public schema from the
--      provided admin; validate this file on the provider before relying on it.

\set ON_ERROR_STOP on

\if :{?migrator_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'db-roles.sql: set -v migrator_password=... (a clear password or a SCRAM verifier)'; END $$;
\endif
\if :{?api_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'db-roles.sql: set -v api_password=... (a clear password or a SCRAM verifier)'; END $$;
\endif
\if :{?worker_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'db-roles.sql: set -v worker_password=... (a clear password or a SCRAM verifier)'; END $$;
\endif
\if :{?backup_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'db-roles.sql: set -v backup_password=... (a clear password or a SCRAM verifier)'; END $$;
\endif
\if :{?adopt_existing}
\else
  \set adopt_existing off
\endif

SELECT current_database() AS dbname \gset
SELECT set_config('sf.adopt_existing', :'adopt_existing', false) \gset

BEGIN;

-- 1. Roles. Created without a password inside the DO block (psql does not substitute variables inside $$ ...
--    $$); the password is set right after, outside it. Attributes are re-asserted on every run.
DO $roles$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['force_migrator', 'force_api', 'force_worker'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I LOGIN', r);
    END IF;
    EXECUTE format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT', r);
  END LOOP;
END
$roles$;

-- force_backup: NOLOGIN first, LOGIN only together with its password (below). INHERIT so that pg_read_all_data applies.
DO $backup_role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'force_backup') THEN
    CREATE ROLE force_backup NOLOGIN;
  END IF;
  ALTER ROLE force_backup NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
END
$backup_role$;

ALTER ROLE force_migrator PASSWORD :'migrator_password';
ALTER ROLE force_api PASSWORD :'api_password';
ALTER ROLE force_worker PASSWORD :'worker_password';
ALTER ROLE force_backup LOGIN PASSWORD :'backup_password';

-- The only membership force_backup has is pg_read_all_data; drop any other one granted by hand.
DO $membership$
DECLARE m record;
BEGIN
  FOR m IN SELECT r.rolname FROM pg_auth_members am JOIN pg_roles r ON r.oid = am.roleid
            WHERE am.member = 'force_backup'::regrole AND r.rolname <> 'pg_read_all_data'
  LOOP
    EXECUTE format('REVOKE %I FROM force_backup', m.rolname);
  END LOOP;
END
$membership$;
GRANT pg_read_all_data TO force_backup;

-- 2. Database level: nobody connects by default; only the three roles do. CREATE lets the migrator install
--    pg_trgm (a trusted extension) and the pgboss schema. TEMPORARY only for the worker.
REVOKE ALL ON DATABASE :"dbname" FROM PUBLIC;
REVOKE ALL ON DATABASE :"dbname" FROM force_api, force_worker, force_migrator, force_backup;
GRANT CONNECT ON DATABASE :"dbname" TO force_backup;
GRANT CONNECT, CREATE, TEMPORARY ON DATABASE :"dbname" TO force_migrator;
GRANT CONNECT ON DATABASE :"dbname" TO force_api;
GRANT CONNECT, TEMPORARY ON DATABASE :"dbname" TO force_worker;

-- 3. Schemas. `public`: only USAGE for the runtime roles; the migrator may create. `pgboss` is created here,
--    owned by the migrator, so default privileges can be attached before pg-boss installs into it
--    (pg-boss uses CREATE SCHEMA IF NOT EXISTS).
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM force_api, force_worker, force_migrator, force_backup;
GRANT USAGE, CREATE ON SCHEMA public TO force_migrator;
GRANT USAGE ON SCHEMA public TO force_api, force_worker;

CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION force_migrator;
REVOKE ALL ON SCHEMA pgboss FROM PUBLIC;
REVOKE ALL ON SCHEMA pgboss FROM force_api, force_worker, force_backup;
GRANT USAGE ON SCHEMA pgboss TO force_worker;

-- 4. Optional adoption of objects created earlier by another role (see header). Owners only.
DO $adopt$
DECLARE o record;
BEGIN
  IF current_setting('sf.adopt_existing', true) IS DISTINCT FROM 'on' THEN
    RETURN;
  END IF;
  FOR o IN
    SELECT format('ALTER %s %s OWNER TO force_migrator',
                  CASE c.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,
                  c.oid::regclass) AS cmd
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'pgboss') AND c.relkind IN ('r', 'p', 'S', 'v', 'm')
       AND pg_get_userbyid(c.relowner) <> 'force_migrator'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('e', 'a'))
    UNION ALL
    SELECT format('ALTER %s %s OWNER TO force_migrator', CASE p.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END, p.oid::regprocedure)
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'pgboss') AND p.prokind IN ('f', 'p')
       AND pg_get_userbyid(p.proowner) <> 'force_migrator'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE o.cmd;
  END LOOP;
END
$adopt$;

-- 5. Reset, then grant exactly the matrix (idempotent). Resetting revokes anything granted by hand since.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM force_api, force_worker, force_backup;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, force_api, force_worker, force_backup;
REVOKE ALL ON ALL TABLES IN SCHEMA pgboss FROM PUBLIC, force_api, force_worker, force_backup;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA pgboss FROM PUBLIC, force_api, force_worker, force_backup;

-- public: the matrix, as data. A table that does not exist yet (this file run before the first migration) is
-- skipped; re-running the file after the migrations grants it.
DO $grants$
DECLARE g record;
BEGIN
  FOR g IN
    SELECT * FROM (VALUES
      ('account',                            'force_api',    'SELECT, INSERT, UPDATE'),
      ('account_seller_link',                'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('account_seller_link',                'force_worker', 'SELECT'),
      ('account_photo',                      'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('session',                            'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('auth_throttle',                      'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('sales_order_item',                   'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('customer_order_template_item',       'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('sales_order',                        'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('sales_order_approval',               'force_api',    'SELECT, INSERT, UPDATE'),
      ('sales_order_erp_stage',              'force_api',    'SELECT'),
      ('sales_order_erp_history',            'force_api',    'SELECT'),
      ('sales_order_release_pending',        'force_api',    'SELECT'),
      ('integration_outbox',               'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('customer_order_template',            'force_api',    'SELECT, INSERT, UPDATE'),
      ('customer_registration',              'force_api',    'SELECT, INSERT'),
      ('customer_registration_refusal',      'force_api',    'SELECT, INSERT'),
      ('cnpj_lookup_cache',               'force_api',    'SELECT, INSERT, UPDATE'),
      ('device',                          'force_api',    'SELECT, INSERT, UPDATE'),
      ('device_setting',                  'force_api',    'SELECT, INSERT, UPDATE'),
      ('force_config',                    'force_api',    'SELECT, INSERT, UPDATE'),
      ('server_code',                     'force_api',    'SELECT, INSERT, DELETE'),
      ('seller_discount_rule',            'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('minimum_order_rule',              'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('activity_task',                   'force_api',    'SELECT, INSERT, UPDATE'),
      ('notification',                    'force_api',    'SELECT, INSERT, UPDATE'),
      ('customer_share_link',             'force_api',    'SELECT, INSERT, UPDATE'),
      ('order_preview_link',              'force_api',    'SELECT, INSERT'),
      ('learn_module',                    'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('learn_lesson',                    'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('learn_watched',                   'force_api',    'SELECT, INSERT, DELETE'),
      ('work_day_off',                    'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('work_day_off',                    'force_worker', 'SELECT'),
      ('owner_view_access',               'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('owner_view_access',               'force_worker', 'SELECT, UPDATE'),
      ('owner_digest_address',            'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('owner_digest_address',            'force_worker', 'SELECT, UPDATE'),
      ('sales_order_sent_item',           'force_api',    'SELECT, INSERT, DELETE'),
      ('sales_order_sent_item',           'force_worker', 'SELECT'),
      ('erp_owner_stock',                 'force_api',    'SELECT'),
      ('erp_owner_stock',                 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_owner_sold_product',          'force_api',    'SELECT'),
      ('erp_owner_sold_product',          'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_owner_order_line',            'force_api',    'SELECT'),
      ('erp_owner_order_line',            'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_owner_excluded_item',         'force_api',    'SELECT'),
      ('erp_owner_excluded_item',         'force_worker', 'SELECT, INSERT, DELETE'),
      ('order_tracking',                  'force_api',    'SELECT, INSERT'),
      ('order_tracking',                  'force_worker', 'SELECT, INSERT'),
      ('order_stage_event',               'force_api',    'SELECT, INSERT'),
      ('order_stage_event',               'force_worker', 'SELECT, INSERT'),
      ('order_email_request',             'force_api',    'SELECT, INSERT'),
      ('order_email_request',             'force_worker', 'SELECT, UPDATE'),
      ('outbound_email',                  'force_api',    'SELECT, INSERT'),
      ('outbound_email',                  'force_worker', 'SELECT, INSERT, UPDATE'),
      ('customer_price_version',          'force_api',    'SELECT, INSERT, UPDATE, DELETE'),
      ('customer_price_version',          'force_worker', 'SELECT'),
      ('push_device',                     'force_api',    'SELECT, INSERT, UPDATE'),
      ('audit_log',                          'force_api',    'INSERT'),
      ('installation_configuration_version', 'force_api',    'SELECT'),
      ('sync_state',                         'force_api',    'SELECT'),
      ('sync_refresh',                       'force_api',    'SELECT, INSERT, UPDATE'),
      ('schema_migration',                   'force_api',    'SELECT'),
      ('erp_seller',                         'force_api',    'SELECT'),
      ('erp_directory_user',                 'force_api',    'SELECT'),
      ('erp_carrier',                        'force_api',    'SELECT'),
      ('erp_city',                           'force_api',    'SELECT'),
      ('erp_neighborhood',                   'force_api',    'SELECT'),
      ('erp_street',                         'force_api',    'SELECT'),
      ('erp_postal_code',                    'force_api',    'SELECT'),
      ('erp_force_config',                   'force_api',    'SELECT'),
      ('erp_force_discount_limit',           'force_api',    'SELECT'),
      ('erp_ipi_rate',                       'force_api',    'SELECT'),
      ('erp_open_title',                     'force_api',    'SELECT'),
      ('erp_customer',                       'force_api',    'SELECT'),
      ('erp_product',                        'force_api',    'SELECT'),
      ('erp_product_group',                  'force_api',    'SELECT'),
      ('erp_sales_history_monthly',          'force_api',    'SELECT'),
      ('erp_seller_goal',                    'force_api',    'SELECT'),
      ('erp_positivation_order',             'force_api',    'SELECT'),
      ('erp_sale_order_total',                'force_api',    'SELECT'),
      ('erp_sales_history_customer_product', 'force_api',    'SELECT'),
      ('erp_panel_invoiced_week',            'force_api',    'SELECT'),
      ('erp_panel_order_balance',            'force_api',    'SELECT'),
      ('erp_panel_product_month',            'force_api',    'SELECT'),
      ('erp_panel_seller',                   'force_api',    'SELECT'),
      ('erp_panel_purchase_month', 'force_api',    'SELECT'),
      ('erp_panel_customer_product_month', 'force_api',    'SELECT'),
      ('erp_panel_commission', 'force_api',    'SELECT'),
      ('erp_panel_commission_billing', 'force_api',    'SELECT'),
      ('erp_panel_document', 'force_api',    'SELECT'),
      ('erp_panel_balance', 'force_api',    'SELECT'),
      ('erp_panel_balance_order', 'force_api',    'SELECT'),
      ('erp_panel_commission_note', 'force_api',    'SELECT'),
      ('erp_commission_rule', 'force_api',    'SELECT'),
      ('erp_commission_band', 'force_api',    'SELECT'),
      ('erp_commission_rule_group', 'force_api',    'SELECT'),
      ('erp_commission_rule_seller', 'force_api',    'SELECT'),
      ('erp_commission_check', 'force_api',    'SELECT'),
      ('erp_panel_commission_line', 'force_api',    'SELECT'),
      ('erp_panel_item_sale', 'force_api',    'SELECT'),
      ('erp_panel_product_name', 'force_api',    'SELECT'),
      ('erp_price_table',                    'force_api',    'SELECT'),
      ('erp_price_table_version',            'force_api',    'SELECT'),
      ('erp_list_price',                     'force_api',    'SELECT'),
      ('product_media',                      'force_api',    'SELECT'),
      ('erp_user_photo',                     'force_api',    'SELECT'),
      ('installation_configuration_version', 'force_worker', 'SELECT, INSERT'),
      ('integration_outbox',                 'force_worker', 'SELECT, UPDATE'),
      ('integration_order_dry_run',          'force_worker', 'SELECT, INSERT, DELETE'),
      ('sales_order',                        'force_worker', 'SELECT, INSERT, UPDATE'),
      ('sales_order_item',                   'force_worker', 'SELECT, INSERT, UPDATE, DELETE'),
      ('sales_order_erp_stage',              'force_worker', 'SELECT, INSERT, UPDATE, DELETE'),
      ('sales_order_erp_history',            'force_worker', 'SELECT, INSERT'),
      ('sales_order_release_pending',        'force_worker', 'SELECT, INSERT, UPDATE, DELETE'),
      ('audit_log',                          'force_worker', 'INSERT'),
      ('sync_state',                         'force_worker', 'SELECT, INSERT, UPDATE'),
      ('sync_refresh',                       'force_worker', 'SELECT, UPDATE'),
      ('customer_registration',              'force_worker', 'SELECT, DELETE'),
      ('customer_registration_refusal',      'force_worker', 'SELECT, DELETE'),
      ('erp_seller',                         'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_directory_user',                 'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_carrier',                        'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_city',                           'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_neighborhood',                   'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_street',                         'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_postal_code',                    'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_force_config',                   'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_force_discount_limit',           'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_ipi_rate',                       'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_open_title',                     'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_customer',                       'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_product',                        'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_product_group',                  'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_sales_history_monthly',          'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_seller_goal',                    'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_positivation_order',             'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_sale_order_total',               'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_sales_history_customer_product', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_invoiced_week',            'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_order_balance',            'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_product_month',            'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_seller',                   'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_purchase_month', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_customer_product_month', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_commission', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_commission_billing', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_document', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_balance', 'force_worker', 'SELECT, INSERT'),
      ('erp_panel_balance_order', 'force_worker', 'SELECT, INSERT'),
      ('erp_panel_commission_note', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_commission_rule', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_commission_band', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_commission_rule_group', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_commission_rule_seller', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_commission_check', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_commission_line', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_item_sale', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_panel_product_name', 'force_worker', 'SELECT, INSERT, DELETE'),
      ('erp_price_table',                    'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_price_table_version',            'force_worker', 'SELECT, INSERT, UPDATE'),
      ('erp_list_price',                     'force_worker', 'SELECT, INSERT, UPDATE'),
      ('activity_task',                   'force_worker', 'SELECT, UPDATE'),
      ('notification',                    'force_worker', 'SELECT, INSERT, UPDATE'),
      ('push_device',                     'force_worker', 'SELECT, UPDATE'),
      ('product_media',                      'force_worker', 'SELECT, INSERT, UPDATE, DELETE'),
      ('erp_user_photo',                     'force_worker', 'SELECT, INSERT, UPDATE, DELETE')
    ) AS m(tbl, grantee, privs)
  LOOP
    IF to_regclass(format('public.%I', g.tbl)) IS NOT NULL THEN
      EXECUTE format('GRANT %s ON public.%I TO %I', g.privs, g.tbl, g.grantee);
    END IF;
  END LOOP;
END
$grants$;

DO $lock$
BEGIN
  -- D-Z: the API shows when an order was last simulated (orders.repository latestDryRunOf): three columns only, never the payload.
  IF to_regclass('public.integration_order_dry_run') IS NOT NULL THEN
    GRANT SELECT (order_id, created_at, payload_hash) ON public.integration_order_dry_run TO force_api;
  END IF;
  -- notifications.sweep (push dispatch) reads the account status; the customer e-mails (mail.dispatch) read the representative's
  -- e-mail for the Reply-To and the role of who asked for an order by e-mail. Column grant only, never the password hash or other columns.
  IF to_regclass('public.account') IS NOT NULL THEN
    GRANT SELECT (id, email, status, role) ON public.account TO force_worker;
  END IF;
  IF to_regclass('public.erp_customer') IS NOT NULL THEN
    GRANT UPDATE (synced_at) ON public.erp_customer TO force_api;
  END IF;
  -- CFG-8: the worker switches the current configuration version (insert the new one, clear the old `is_current`);
  -- it can change nothing else of an existing version (payload and hash stay immutable for it).
  IF to_regclass('public.installation_configuration_version') IS NOT NULL THEN
    GRANT UPDATE (is_current) ON public.installation_configuration_version TO force_worker;
  END IF;
  -- D-AR: the worker closes a registration (status, ERP code, stable rejection code) and nothing else of it.
  IF to_regclass('public.customer_registration') IS NOT NULL THEN
    GRANT UPDATE (status, erp_customer_code, rejection_code, updated_at) ON public.customer_registration TO force_worker;
  END IF;
END
$lock$;

-- pgboss: force_worker (objects that exist now; later ones by default privileges below)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO force_worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO force_worker;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO force_worker;

-- 6. Default privileges for what force_migrator creates later.
--    public: none for api/worker (deny by default, see NEW TABLES); previous defaults are cleared.
ALTER DEFAULT PRIVILEGES FOR ROLE force_migrator IN SCHEMA public REVOKE ALL ON TABLES FROM force_api, force_worker, force_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE force_migrator IN SCHEMA public REVOKE ALL ON SEQUENCES FROM force_api, force_worker, force_backup;
--    (force_backup reads everything, new objects included, through pg_read_all_data, not through grants.)
--    pgboss: everything the migrator installs there is the worker's to use (DML only).
ALTER DEFAULT PRIVILEGES FOR ROLE force_migrator IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO force_worker;
ALTER DEFAULT PRIVILEGES FOR ROLE force_migrator IN SCHEMA pgboss GRANT USAGE, SELECT ON SEQUENCES TO force_worker;
ALTER DEFAULT PRIVILEGES FOR ROLE force_migrator IN SCHEMA pgboss GRANT EXECUTE ON FUNCTIONS TO force_worker;
--    Functions and types: PostgreSQL's default (EXECUTE/USAGE to PUBLIC) is kept: the trigger and pgboss
--    functions are harmless without table privileges.

COMMIT;
