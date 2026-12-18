import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/index.js';
import { startPostgres, type TestPostgres } from './helpers.js';

/**
 * deploy/staging/db-roles.sql against a real PostgreSQL: applied between the migrations (as the
 * migrator role) and the runtime, it must leave exactly the documented privilege matrix.
 */
const ROLES_SQL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../deploy/staging/db-roles.sql');
const PASSWORDS = {
  force_migrator: `m-${randomBytes(6).toString('hex')}`,
  force_api: `a-${randomBytes(6).toString('hex')}`,
  force_worker: `w-${randomBytes(6).toString('hex')}`,
  force_backup: `b-${randomBytes(6).toString('hex')}`,
};
type Role = keyof typeof PASSWORDS;
type Priv = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'TRUNCATE' | 'REFERENCES' | 'TRIGGER';
const ALL_PRIVS: Priv[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

const S: Priv[] = ['SELECT'];
const SI: Priv[] = ['SELECT', 'INSERT'];
const SIU: Priv[] = ['SELECT', 'INSERT', 'UPDATE'];
const SIUD: Priv[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
const MIRROR = ['erp_seller', 'erp_directory_user', 'erp_carrier', 'erp_city', 'erp_neighborhood', 'erp_street', 'erp_postal_code', 'erp_force_config', 'erp_force_discount_limit', 'erp_ipi_rate', 'erp_open_title', 'erp_customer', 'erp_product', 'erp_product_group', 'erp_price_table', 'erp_price_table_version', 'erp_list_price'];
const SID: Priv[] = ['SELECT', 'INSERT', 'DELETE'];
// Atomic snapshot-replacement mirrors (sales history): the worker deletes and re-inserts the whole window in one transaction.
const REPLACED_MIRROR = ['erp_panel_invoiced_week', 'erp_panel_order_balance', 'erp_panel_product_month', 'erp_panel_seller', 'erp_sales_history_monthly', 'erp_seller_goal', 'erp_positivation_order', 'erp_sale_order_total', 'erp_sales_history_customer_product', 'erp_commission_band', 'erp_commission_check', 'erp_commission_rule', 'erp_commission_rule_group', 'erp_commission_rule_seller', 'erp_panel_commission', 'erp_panel_commission_billing', 'erp_panel_commission_line', 'erp_panel_commission_note', 'erp_panel_customer_product_month', 'erp_panel_document', 'erp_panel_item_sale', 'erp_panel_product_name', 'erp_panel_purchase_month'];

/** The matrix documented in db-roles.sql. A table absent here must have no api/worker privilege at all. */
const EXPECTED: Record<string, { api: Priv[]; worker: Priv[] }> = {
  account: { api: SIU, worker: [] },
  session: { api: SIUD, worker: [] },
  account_photo: { api: SIUD, worker: [] },
  account_seller_link: { api: SIUD, worker: ['SELECT'] },
  auth_throttle: { api: SIUD, worker: [] },
  audit_log: { api: ['INSERT'], worker: ['INSERT'] },
  // Worker: INSERT + column-level UPDATE (is_current) only (CFG-8); the column grant is checked below.
  installation_configuration_version: { api: S, worker: ['SELECT', 'INSERT'] },
  sync_state: { api: S, worker: SIU },
  sync_refresh: { api: SIU, worker: ['SELECT', 'UPDATE'] },
  sales_order: { api: SIUD, worker: ['SELECT', 'INSERT', 'UPDATE'] },
  sales_order_item: { api: SIUD, worker: SIUD },
  sales_order_approval: { api: SIU, worker: [] },
  // Order stage (0040): the worker writes the last known Sankhya stage; the API only reads it.
  sales_order_erp_stage: { api: S, worker: SIUD },
  // Order edit history (0065): the worker records each replaced NUNOTA; the API only reads it for the order DTO.
  sales_order_erp_history: { api: S, worker: ['SELECT', 'INSERT'] },
  // Release queue (0041): the worker mirrors the pending lines and deletes the released ones; the API only reads.
  sales_order_release_pending: { api: S, worker: SIUD },
  customer_order_template: { api: SIU, worker: [] },
  customer_order_template_item: { api: SIUD, worker: [] },
  // Worker: SELECT + DELETE (30-day retention of rejected rows) + column-level UPDATE (status, erp_customer_code,
  // rejection_code, updated_at) only; the column grant is checked below.
  customer_registration: { api: ['SELECT', 'INSERT'], worker: ['SELECT', 'DELETE'] },
  // Worker: SELECT + DELETE for the 24-hour purge; never inserts or updates.
  customer_registration_refusal: { api: ['SELECT', 'INSERT'], worker: ['SELECT', 'DELETE'] },
  integration_outbox: { api: SIUD, worker: ['SELECT', 'UPDATE'] },
  integration_order_dry_run: { api: [], worker: ['SELECT', 'INSERT', 'DELETE'] },
  product_media: { api: S, worker: SIUD },
  erp_user_photo: { api: S, worker: SIUD },
  cnpj_lookup_cache: { api: ['SELECT', 'INSERT', 'UPDATE'], worker: [] },
  device: { api: ['SELECT', 'INSERT', 'UPDATE'], worker: [] },
  device_setting: { api: ['SELECT', 'INSERT', 'UPDATE'], worker: [] },
  force_config: { api: SIU, worker: [] },
  server_code: { api: ['SELECT', 'INSERT', 'DELETE'], worker: [] },
  seller_discount_rule: { api: SIUD, worker: [] },
  minimum_order_rule: { api: SIUD, worker: [] },
  activity_task: { api: ['SELECT', 'INSERT', 'UPDATE'], worker: ['SELECT', 'UPDATE'] },
  customer_share_link: { api: SIU, worker: [] },
  order_preview_link: { api: SI, worker: [] },
  learn_module: { api: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'], worker: [] },
  learn_lesson: { api: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'], worker: [] },
  learn_watched: { api: ['SELECT', 'INSERT', 'DELETE'], worker: [] },
  work_day_off: { api: SIUD, worker: S },
  owner_view_access: { api: SIUD, worker: ['SELECT', 'UPDATE'] },
  owner_digest_address: { api: SIUD, worker: ['SELECT', 'UPDATE'] },
  sales_order_sent_item: { api: SID, worker: S },
  erp_owner_stock: { api: S, worker: SID },
  erp_owner_sold_product: { api: S, worker: SID },
  erp_owner_order_line: { api: S, worker: SID },
  erp_owner_excluded_item: { api: S, worker: SID },
  order_email_request: { api: ['SELECT', 'INSERT'], worker: ['SELECT', 'UPDATE'] },
  customer_price_version: { api: SIUD, worker: S },
  order_tracking: { api: ['SELECT', 'INSERT'], worker: ['SELECT', 'INSERT'] },
  order_stage_event: { api: ['SELECT', 'INSERT'], worker: ['SELECT', 'INSERT'] },
  outbound_email: { api: ['SELECT', 'INSERT'], worker: ['SELECT', 'INSERT', 'UPDATE'] },
  notification: { api: SIU, worker: ['SELECT', 'INSERT', 'UPDATE'] },
  push_device: { api: ['SELECT', 'INSERT', 'UPDATE'], worker: ['SELECT', 'UPDATE'] },
  schema_migration: { api: S, worker: [] },
  ...Object.fromEntries(MIRROR.map((t) => [t, { api: S, worker: SIU }])),
  ...Object.fromEntries(REPLACED_MIRROR.map((t) => [t, { api: S, worker: SID }])),
  // Previous balance of the panel: taken once per month, only ever added to.
  erp_panel_balance: { api: S, worker: ['SELECT', 'INSERT'] },
  erp_panel_balance_order: { api: S, worker: ['SELECT', 'INSERT'] },
};

let pgc: TestPostgres;
let dbName: string;
let adminDbUrl: string;

beforeAll(async () => {
  pgc = await startPostgres();
  adminDbUrl = await pgc.createDatabase();
  dbName = new URL(adminDbUrl).pathname.slice(1);
  const first = await applyRolesSql(dbName);
  expect(first.exitCode, first.output).toBe(0);
  const result = await runMigrations(roleUrl('force_migrator'), { log: () => undefined });
  expect(result.applied.length).toBeGreaterThan(0);
  // Second pass, as the deploy order allows: grants on the tables that now exist.
  await applyRolesSql(dbName);
});
afterAll(async () => {
  await pgc?.stop();
});

function roleUrl(role: Role, database = dbName): string {
  const u = new URL(pgc.adminUrl);
  u.username = role;
  u.password = PASSWORDS[role];
  u.pathname = `/${database}`;
  return u.toString();
}

async function applyRolesSql(database: string, extra: string[] = [], omit: string[] = []) {
  const target = '/tmp/db-roles.sql';
  await pgc.container.copyContentToContainer([{ content: await readFile(ROLES_SQL, 'utf8'), target }]);
  const vars = Object.entries({
    migrator_password: PASSWORDS.force_migrator,
    api_password: PASSWORDS.force_api,
    worker_password: PASSWORDS.force_worker,
    backup_password: PASSWORDS.force_backup,
  }).filter(([k]) => !omit.includes(k));
  return pgc.container.exec([
    'psql', '-U', pgc.container.getUsername(), '-d', database, '-v', 'ON_ERROR_STOP=1',
    ...vars.flatMap(([k, v]) => ['-v', `${k}=${v}`]),
    ...extra, '-f', target,
  ]);
}

async function as<T extends pg.QueryResultRow = pg.QueryResultRow>(url: string, sql: string, params: unknown[] = []) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(sql, params)).rows;
  } finally {
    await c.end();
  }
}

/** Runs a statement as a role and returns the SQLSTATE of the failure (undefined = it succeeded). */
async function sqlState(role: Role, sql: string): Promise<string | undefined> {
  try {
    await as(roleUrl(role), sql);
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code ?? 'unknown';
  }
}
const DENIED = '42501';

describe('db-roles.sql', () => {
  it('creates three plain login roles, not superusers, with no memberships', async () => {
    const rows = await as<{ rolname: string; rolsuper: boolean; rolcreatedb: boolean; rolcreaterole: boolean; rolreplication: boolean; rolbypassrls: boolean; rolcanlogin: boolean; rolinherit: boolean }>(
      adminDbUrl,
      `SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin, rolinherit FROM pg_roles WHERE rolname LIKE 'force\\_%' ORDER BY rolname`,
    );
    expect(rows.map((r) => r.rolname)).toEqual(['force_api', 'force_backup', 'force_migrator', 'force_worker']);
    for (const r of rows) {
      // force_backup needs INHERIT for its pg_read_all_data membership to apply; the others are NOINHERIT.
      expect(r).toMatchObject({ rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, rolcanlogin: true, rolinherit: r.rolname === 'force_backup' });
    }
    // The only membership of any force_* role is force_backup -> pg_read_all_data.
    expect(await as(adminDbUrl, `SELECT m.rolname AS member, g.rolname AS grp FROM pg_auth_members am JOIN pg_roles m ON m.oid = am.member JOIN pg_roles g ON g.oid = am.roleid WHERE m.rolname LIKE 'force\\_%'`)).toEqual([{ member: 'force_backup', grp: 'pg_read_all_data' }]);
  });

  it('backup: reads every table (also ones added later) and pg_dump works; cannot write, DDL, create or connect elsewhere', async () => {
    for (const sql of ['SELECT count(*) FROM account', 'SELECT count(*) FROM audit_log', 'SELECT count(*) FROM integration_outbox', 'SELECT count(*) FROM schema_migration']) {
      expect(await sqlState('force_backup', sql), sql).toBeUndefined();
    }
    await as(roleUrl('force_migrator'), 'CREATE TABLE t_backup_later (id int); CREATE TABLE pgboss.t_backup_later (id int)');
    expect(await sqlState('force_backup', 'SELECT * FROM pgboss.t_backup_later')).toBeUndefined();
    expect(await sqlState('force_backup', 'SELECT * FROM t_backup_later')).toBeUndefined();
    await as(roleUrl('force_migrator'), 'DROP TABLE t_backup_later; DROP TABLE pgboss.t_backup_later');
    for (const sql of [
      `INSERT INTO audit_log DEFAULT VALUES`,
      'UPDATE account SET email = email',
      'DELETE FROM session',
      'TRUNCATE session',
      'CREATE TABLE t_ddl (id int)',
      'CREATE TEMPORARY TABLE t_tmp (id int)',
      'CREATE SCHEMA s_ddl',
      'DROP TABLE account',
      'ALTER TABLE account ADD COLUMN x int',
      'CREATE TABLE pgboss.t_ddl (id int)',
    ]) {
      expect(await sqlState('force_backup', sql), sql).toBe(DENIED);
    }
    const dump = await pgc.container.exec(['pg_dump', '-h', 'localhost', '-U', 'force_backup', '-d', dbName, '--format=custom', '--no-owner', '--no-privileges', '--file=/tmp/backup-role.dump'], {
      env: { PGPASSWORD: PASSWORDS.force_backup },
    });
    expect(dump.exitCode, dump.output).toBe(0);
    const listed = await pgc.container.exec(['pg_restore', '--list', '/tmp/backup-role.dump']);
    expect(listed.exitCode, listed.output).toBe(0);
    expect(listed.output).toMatch(/TABLE public account/);
  });

  it('matches the documented privilege matrix table by table (and covers every table)', async () => {
    const tables = (await as<{ t: string }>(adminDbUrl, `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).map((r) => r.t);
    // A new table without a matrix line fails here: add it to EXPECTED and to db-roles.sql.
    expect(tables.sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const table of tables) {
      for (const [role, key] of [['force_api', 'api'], ['force_worker', 'worker']] as const) {
        const granted = (await as<{ p: string; ok: boolean }>(
          adminDbUrl,
          `SELECT p, has_table_privilege($1, 'public.' || quote_ident($2), p) AS ok FROM unnest($3::text[]) AS p`,
          [role, table, ALL_PRIVS],
        )).filter((r) => r.ok).map((r) => r.p);
        expect(granted.sort(), `${role} on ${table}`).toEqual([...EXPECTED[table]![key]].sort());
      }
    }
    // The migrator owns everything it created.
    const foreign = await as(adminDbUrl, `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'S', 'v') AND pg_get_userbyid(c.relowner) <> 'force_migrator'`);
    expect(foreign).toEqual([]);
  });

  it('worker: UPDATE on customer_registration is column-level (status, erp_customer_code, rejection_code, updated_at) and nothing wider', async () => {
    const updatable = async (role: string) =>
      (await as<{ c: string }>(
        adminDbUrl,
        `SELECT column_name AS c FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'customer_registration' AND grantee = $1 AND privilege_type = 'UPDATE' ORDER BY column_name`,
        [role],
      )).map((r) => r.c);
    expect(await updatable('force_worker')).toEqual(['erp_customer_code', 'rejection_code', 'status', 'updated_at']);
    expect(await updatable('force_api')).toEqual([]);
    expect(await sqlState('force_worker', `UPDATE customer_registration SET status = status, erp_customer_code = erp_customer_code, rejection_code = rejection_code, updated_at = updated_at`)).toBeUndefined();
    for (const column of ['tax_id', 'name', 'origin_key', 'request_hash', 'seller_code', 'created_by_account_id', 'client_request_id', 'created_at', 'id']) {
      expect(await sqlState('force_worker', `UPDATE customer_registration SET ${column} = ${column}`), column).toBe(DENIED);
    }
    expect(await sqlState('force_worker', 'INSERT INTO customer_registration DEFAULT VALUES')).toBe(DENIED);
    expect(await sqlState('force_worker', 'DELETE FROM customer_registration WHERE false')).toBeUndefined();
    expect(await sqlState('force_worker', 'DELETE FROM customer_registration_refusal WHERE false')).toBeUndefined();
    expect(await sqlState('force_worker', 'UPDATE customer_registration_refusal SET reason = reason')).toBe(DENIED);
    expect(await sqlState('force_worker', 'INSERT INTO customer_registration_refusal DEFAULT VALUES')).toBe(DENIED);
  });

  it('worker: DELETE on customer_registration is limited by a trigger to rejected rows older than 30 days', async () => {
    const accountId = '0194a1b2-7c3d-7e4f-8a5b-6c7d8e9f0a01';
    await as(adminDbUrl, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'del@example.test', 'D', 'x', 'seller') ON CONFLICT DO NOTHING`, [accountId]);
    const seed = async (n: number, status: string, age: string) => {
      const id = `0194a1b2-7c3d-7e4f-8a5b-6c7d8e9f1${String(n).padStart(3, '0')}`;
      await as(
        adminDbUrl,
        `INSERT INTO customer_registration (id, client_request_id, request_hash, created_by_account_id, origin_key, status, tax_id, name, erp_customer_code, created_at, updated_at)
         VALUES ($1, $1, 'h', $2, $6, $3, '11222333000181', 'Cliente', $4, now() - $5::interval, now() - $5::interval)`,
        [id, accountId, status, status === 'confirmed' ? 1000 + n : null, age, `force:${id}`],
      );
      return id;
    };
    const remove = (id: string) => sqlState('force_worker', `DELETE FROM customer_registration WHERE id = '${id}'`);
    const exists = async (id: string) => (await as(adminDbUrl, 'SELECT 1 FROM customer_registration WHERE id = $1', [id])).length === 1;

    const kept = [
      await seed(1, 'confirmed', '90 days'),
      await seed(2, 'pending', '90 days'),
      await seed(3, 'unknown', '90 days'),
      await seed(4, 'rejected', '29 days'),
    ];
    for (const id of kept) {
      expect(await remove(id), id).toBeDefined();
      expect(await exists(id), id).toBe(true);
    }
    const old = await seed(5, 'rejected', '31 days');
    expect(await remove(old)).toBeUndefined();
    expect(await exists(old)).toBe(false);
  });

  it('worker: cannot unsettle a confirmed row, and updated_at never goes backwards, so the delete guard cannot be bypassed through UPDATE', async () => {
    const accountId = '0194a1b2-7c3d-7e4f-8a5b-6c7d8e9f0a02';
    await as(adminDbUrl, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'upd@example.test', 'U', 'x', 'seller') ON CONFLICT DO NOTHING`, [accountId]);
    const seed = async (n: number, status: string, age: string) => {
      const id = `0194a1b2-7c3d-7e4f-8a5b-6c7d8e9f2${String(n).padStart(3, '0')}`;
      await as(
        adminDbUrl,
        `INSERT INTO customer_registration (id, client_request_id, request_hash, created_by_account_id, origin_key, status, tax_id, name, erp_customer_code, created_at, updated_at)
         VALUES ($1, $1, 'h', $2, $6, $3, '11222333000181', 'Cliente', $4, now() - $5::interval, now() - $5::interval)`,
        [id, accountId, status, status === 'confirmed' ? 2000 + n : null, age, `force:${id}`],
      );
      return id;
    };
    const run = (sql: string) => sqlState('force_worker', sql);
    const confirmed = await seed(1, 'confirmed', '90 days');
    // Confirmed never moves to another status (rejected would make it deletable).
    expect(await run(`UPDATE customer_registration SET status = 'rejected', erp_customer_code = NULL, updated_at = now() WHERE id = '${confirmed}'`)).toBeDefined();
    // No backdating: the value is clamped to the stored one (no rejection, so clock skew cannot break a settle), never walked back.
    const stamp = async (id: string) => (await as<{ t: string }>(adminDbUrl, 'SELECT updated_at::text AS t FROM customer_registration WHERE id = $1', [id]))[0]!.t;
    const before = await stamp(confirmed);
    expect(await run(`UPDATE customer_registration SET updated_at = now() - interval '120 days' WHERE id = '${confirmed}'`)).toBeUndefined();
    expect(await stamp(confirmed)).toBe(before);
    const steps = Array.from({ length: 100 }, () => `UPDATE customer_registration SET updated_at = updated_at - interval '30 seconds' WHERE id = '${confirmed}'`);
    expect(await run(steps.join(';'))).toBeUndefined();
    expect(await stamp(confirmed)).toBe(before);
    const pending = await seed(2, 'pending', '1 day');
    const pendingBefore = await stamp(pending);
    expect(await run(`UPDATE customer_registration SET updated_at = now() - interval '90 days' WHERE id = '${pending}'`)).toBeUndefined();
    expect(await stamp(pending)).toBe(pendingBefore);
    // The bypass attempt: reject, backdate, delete. The date stays recent, so the delete is still denied.
    const victim = await seed(3, 'pending', '1 day');
    expect(await run(`UPDATE customer_registration SET status = 'rejected', rejection_code = 'x', updated_at = now() - interval '90 days' WHERE id = '${victim}'`)).toBeUndefined();
    expect(await run(`DELETE FROM customer_registration WHERE id = '${victim}'`)).toBeDefined();
    expect((await as(adminDbUrl, 'SELECT 1 FROM customer_registration WHERE id = ANY($1)', [[confirmed, victim]])).length).toBe(2);
    // Not pushed into the future either (a row that never ages would escape the purge); a confirmed code never changes.
    expect(await run(`UPDATE customer_registration SET updated_at = now() + interval '400 days' WHERE id = '${pending}'`)).toBeUndefined();
    const aged = (await as<{ ok: boolean }>(adminDbUrl, `SELECT updated_at <= now() + interval '1 minute' AS ok FROM customer_registration WHERE id = $1`, [pending]))[0]!.ok;
    expect(aged).toBe(true);
    expect(await run(`UPDATE customer_registration SET erp_customer_code = 9999 WHERE id = '${confirmed}'`)).toBeDefined();
    // Legitimate transitions keep working.
    expect(await run(`UPDATE customer_registration SET status = 'unknown', updated_at = now() WHERE id = '${pending}'`)).toBeUndefined();
    expect(await run(`UPDATE customer_registration SET status = 'confirmed', erp_customer_code = 3001, updated_at = now() WHERE id = '${pending}'`)).toBeUndefined();
    expect(await run(`UPDATE customer_registration SET status = 'rejected', rejection_code = 'duplicate_document', updated_at = now() WHERE id = '${victim}'`)).toBeUndefined();
    expect(await run(`UPDATE customer_registration SET status = status, updated_at = updated_at WHERE id = '${confirmed}'`)).toBeUndefined();
  });

  it('integration_outbox: customer_registration rows are never deleted, never rewritten by the API, never backdated; order rows keep working', async () => {
    const seed = async (n: number, aggregate: string, status: string, age: string) => {
      const id = `0194a1b2-7c3d-7e4f-8a5b-6c7d8e9f3${String(n).padStart(3, '0')}`;
      await as(
        adminDbUrl,
        `INSERT INTO integration_outbox (id, aggregate_type, aggregate_id, operation, payload, origin_id, status, created_at, updated_at)
         VALUES ($1, $2, $1, $3, '{"k":"v"}'::jsonb, $4, $5, now() - $6::interval, now() - $6::interval)`,
        [id, aggregate, aggregate === 'customer_registration' ? 'customer.upsert' : 'other.op', `force:ob:${id}`, status, age],
      );
      return id;
    };
    const stamp = async (id: string) => (await as<{ t: string }>(adminDbUrl, 'SELECT updated_at::text AS t FROM integration_outbox WHERE id = $1', [id]))[0]!.t;
    const exists = async (id: string) => (await as(adminDbUrl, 'SELECT 1 FROM integration_outbox WHERE id = $1', [id])).length === 1;
    const customer = await seed(1, 'customer_registration', 'rejected', '90 days');
    const pending = await seed(2, 'customer_registration', 'pending', '1 day');
    const order = await seed(3, 'other_aggregate', 'pending', '90 days');

    // DELETE: denied for every role (the owner included) on customer rows; allowed on order rows.
    for (const role of ['force_api', 'force_worker', 'force_migrator'] as const) {
      expect(await sqlState(role, `DELETE FROM integration_outbox WHERE id = '${customer}'`), role).toBeDefined();
    }
    expect(await exists(customer)).toBe(true);
    expect(await sqlState('force_api', `DELETE FROM integration_outbox WHERE id = '${order}'`)).toBeUndefined();
    expect(await exists(order)).toBe(false);

    // The API never updates a customer row; its order flows are untouched.
    expect(await sqlState('force_api', `UPDATE integration_outbox SET payload = '{"x":1}'::jsonb WHERE id = '${pending}'`)).toBeDefined();
    expect(await sqlState('force_api', `UPDATE integration_outbox SET updated_at = now() WHERE id = '${customer}'`)).toBeDefined();
    expect((await as<{ p: string }>(adminDbUrl, `SELECT payload::text AS p FROM integration_outbox WHERE id = $1`, [pending]))[0]!.p).toBe('{"k": "v"}');
    const apiOrder = await seed(4, 'other_aggregate', 'pending', '1 day');
    expect(await sqlState('force_api', `UPDATE integration_outbox SET status = 'processing', updated_at = now() WHERE id = '${apiOrder}'`)).toBeUndefined();

    // updated_at is clamped: never backwards, never beyond now() + 1 minute.
    const before = await stamp(customer);
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET updated_at = now() - interval '200 days' WHERE id = '${customer}'`)).toBeUndefined();
    expect(await stamp(customer)).toBe(before);
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET updated_at = now() + interval '400 days' WHERE id = '${pending}'`)).toBeUndefined();
    expect((await as<{ ok: boolean }>(adminDbUrl, `SELECT updated_at <= now() + interval '1 minute' AS ok FROM integration_outbox WHERE id = $1`, [pending]))[0]!.ok).toBe(true);

    // Origin key (once set) and the aggregate binding never change.
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET origin_id = 'force:other' WHERE id = '${customer}'`)).toBeDefined();
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET aggregate_id = gen_random_uuid() WHERE id = '${customer}'`)).toBeDefined();
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET aggregate_type = 'sales_order' WHERE id = '${customer}'`)).toBeDefined();

    // A status change restarts the clock.
    const stuck = await seed(5, 'customer_registration', 'pending', '90 days');
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET status = 'rejected', updated_at = now() - interval '90 days' WHERE id = '${stuck}'`)).toBeUndefined();
    expect((await as<{ ok: boolean }>(adminDbUrl, `SELECT updated_at > now() - interval '1 minute' AS ok FROM integration_outbox WHERE id = $1`, [stuck]))[0]!.ok).toBe(true);

    // Legitimate worker transitions and the retention clearing keep working (clearing does not bump updated_at).
    const live = await seed(6, 'customer_registration', 'pending', '1 day');
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET status = 'processing', attempt_count = attempt_count + 1, last_step = 'sending', updated_at = now() WHERE id = '${live}'`)).toBeUndefined();
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET status = 'confirmed', erp_reference = '77', last_error_message = NULL, updated_at = now() WHERE id = '${live}'`)).toBeUndefined();
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET payload = '{"purged":true}'::jsonb, last_error_message = NULL WHERE id = '${customer}'`)).toBeUndefined();
    expect(await stamp(customer)).toBe(before);
    const noOrigin = await seed(7, 'customer_registration', 'pending', '1 day');
    await as(adminDbUrl, `ALTER TABLE integration_outbox DISABLE TRIGGER integration_outbox_customer_guard`);
    await as(adminDbUrl, `UPDATE integration_outbox SET origin_id = NULL WHERE id = $1`, [noOrigin]);
    await as(adminDbUrl, `ALTER TABLE integration_outbox ENABLE TRIGGER integration_outbox_customer_guard`);
    expect(await sqlState('force_worker', `UPDATE integration_outbox SET origin_id = 'force:set-once' WHERE id = '${noOrigin}'`)).toBeUndefined();
  });

  it('customer_registration: a status change restarts the 30-day clock (updated_at = now())', async () => {
    const accountId = '0194a1b2-7c3d-7e4f-8a5b-6c7d8e9f0a04';
    await as(adminDbUrl, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'rs@example.test', 'R', 'x', 'seller') ON CONFLICT DO NOTHING`, [accountId]);
    const id = '0194a1b2-7c3d-7e4f-8a5b-6c7d8e9f4001';
    await as(
      adminDbUrl,
      `INSERT INTO customer_registration (id, client_request_id, request_hash, created_by_account_id, origin_key, status, tax_id, name, created_at, updated_at)
       VALUES ($1, $1, 'h', $2, 'force:restart', 'pending', '11222333000181', 'Cliente', now() - interval '90 days', now() - interval '90 days')`,
      [id, accountId],
    );
    expect(await sqlState('force_worker', `UPDATE customer_registration SET status = 'rejected', rejection_code = 'x', updated_at = now() - interval '90 days' WHERE id = '${id}'`)).toBeUndefined();
    expect((await as<{ ok: boolean }>(adminDbUrl, `SELECT updated_at > now() - interval '1 minute' AS ok FROM customer_registration WHERE id = $1`, [id]))[0]!.ok).toBe(true);
    expect(await sqlState('force_worker', `DELETE FROM customer_registration WHERE id = '${id}'`)).toBeDefined();
  });

  it('customer registry columns (0066): the API reads them, only the worker writes them, no new grant needed', async () => {
    const columns = 'postal_code, street, address_number, complement, neighborhood';
    expect(await sqlState('force_api', `SELECT ${columns} FROM erp_customer`)).toBeUndefined();
    expect(await sqlState('force_api', `UPDATE erp_customer SET street = 'x'`)).toBeDefined();
    expect(await sqlState('force_worker', `SELECT ${columns} FROM erp_customer`)).toBeUndefined();
    expect(await sqlState('force_worker', `UPDATE erp_customer SET street = street, postal_code = postal_code WHERE false`)).toBeUndefined();
  });

  it('api: reads and writes only its own data; cannot DDL, truncate, drop, alter or write the mirror', async () => {
    expect(await sqlState('force_api', 'SELECT count(*) FROM erp_customer')).toBeUndefined();
    expect(await sqlState('force_api', 'SELECT count(*) FROM session')).toBeUndefined();
    expect(await sqlState('force_api', `INSERT INTO auth_throttle (key, window_started_at) VALUES ('k', now())`)).toBeUndefined();
    expect(await sqlState('force_api', `DELETE FROM auth_throttle WHERE key = 'k'`)).toBeUndefined();
    for (const sql of [
      'CREATE TABLE t_ddl (id int)',
      'CREATE TEMPORARY TABLE t_tmp (id int)',
      'CREATE SCHEMA s_ddl',
      'DROP TABLE account',
      'ALTER TABLE account ADD COLUMN x int',
      'ALTER TABLE account DROP CONSTRAINT account_role_chk',
      'TRUNCATE session',
      'CREATE INDEX i_ddl ON account (email)',
      'CREATE EXTENSION IF NOT EXISTS pgcrypto',
      `INSERT INTO erp_customer DEFAULT VALUES`,
      `UPDATE erp_product SET description = 'x'`,
      'DELETE FROM erp_list_price',
      `UPDATE sync_state SET status = 'idle'`,
      'SELECT count(*) FROM audit_log',
      'UPDATE audit_log SET action = action',
      'DELETE FROM audit_log',
      'SELECT payload FROM integration_order_dry_run',
      'SELECT count(*) FROM pgboss.job',
      'UPDATE schema_migration SET hash = hash',
      'DELETE FROM schema_migration',
    ]) {
      expect(await sqlState('force_api', sql), sql).toBe(DENIED);
    }
    // D-Y: the API deletes an order that never reached Sankhya, with its delivery record.
    expect(await sqlState('force_api', 'DELETE FROM sales_order WHERE false')).toBeUndefined();
    expect(await sqlState('force_api', 'DELETE FROM integration_outbox WHERE false')).toBeUndefined();
  });

  it('worker: writes the mirror, sync_state, outbox delivery state and order ERP state only; cannot read credentials/sessions; cannot DDL', async () => {
    expect(await sqlState('force_worker', 'SELECT count(*) FROM erp_customer')).toBeUndefined();
    expect(await sqlState('force_worker', 'SELECT count(*) FROM installation_configuration_version')).toBeUndefined();
    expect(await sqlState('force_worker', `UPDATE sync_state SET status = status`)).toBeUndefined();
    // CFG-8: the sync.configuration job switches `is_current` (column grant) and inserts versions; FOR UPDATE needs that grant.
    expect(await sqlState('force_worker', 'UPDATE installation_configuration_version SET is_current = is_current')).toBeUndefined();
    expect(await sqlState('force_worker', 'SELECT id FROM installation_configuration_version FOR UPDATE')).toBeUndefined();
    // notifications.sweep: push goes to active accounts only, so the worker reads account id and status (columns only).
    expect(await sqlState('force_worker', "SELECT p.id FROM push_device p JOIN account a ON a.id = p.account_id WHERE a.status = 'active'")).toBeUndefined();
    expect(await sqlState('force_worker', 'UPDATE account SET status = status')).toBe(DENIED);
    // mail.dispatch: the Reply-To is the representative's e-mail (column grant id, email, status; the password hash stays unreadable).
    expect(await sqlState('force_worker', 'SELECT a.email FROM account a JOIN account_seller_link l ON l.account_id = a.id')).toBeUndefined();
    expect(await sqlState('force_worker', 'UPDATE erp_product SET description = description')).toBeUndefined();
    // The mirror writer keeps a session-temporary table of the keys seen.
    expect(await sqlState('force_worker', 'CREATE TEMPORARY TABLE sf_seen (k0 int); TRUNCATE sf_seen')).toBeUndefined();
    for (const sql of [
      'SELECT count(*) FROM session',
      'SELECT password_hash FROM account',
      'SELECT count(*) FROM auth_throttle',
      'SELECT count(*) FROM audit_log',
      'DELETE FROM sales_order',
      'INSERT INTO integration_outbox DEFAULT VALUES',
      'DELETE FROM integration_outbox',
      'SELECT count(*) FROM customer_order_template',
      'SELECT count(*) FROM schema_migration',
      'DELETE FROM erp_customer',
      'TRUNCATE erp_customer',
      "UPDATE installation_configuration_version SET payload = '{}'",
      'UPDATE installation_configuration_version SET content_hash = content_hash',
      'DELETE FROM installation_configuration_version',
      'CREATE TABLE t_ddl (id int)',
      'CREATE SCHEMA s_ddl',
      'DROP TABLE erp_product',
      'ALTER TABLE erp_product ADD COLUMN x int',
      'DROP SCHEMA pgboss',
    ]) {
      expect(await sqlState('force_worker', sql), sql).toBe(DENIED);
    }
  });

  it('migrator: can migrate (re-run is a no-op), alter and create; tables it adds later start closed to api and worker', async () => {
    const again = await runMigrations(roleUrl('force_migrator'), { log: () => undefined });
    expect(again.applied).toEqual([]);
    expect(await sqlState('force_migrator', 'CREATE TABLE t_new (id int)')).toBeUndefined();
    expect(await sqlState('force_migrator', 'ALTER TABLE t_new ADD COLUMN x int')).toBeUndefined();
    expect(await sqlState('force_api', 'SELECT * FROM t_new')).toBe(DENIED);
    expect(await sqlState('force_worker', 'SELECT * FROM t_new')).toBe(DENIED);
    expect(await sqlState('force_migrator', 'DROP TABLE t_new')).toBeUndefined();
  });

  it('pgboss: objects the migrator installs later reach the worker through default privileges only', async () => {
    expect(await sqlState('force_migrator', 'CREATE TABLE pgboss.t_job (id int)')).toBeUndefined();
    expect(await sqlState('force_worker', 'INSERT INTO pgboss.t_job VALUES (1)')).toBeUndefined();
    expect(await sqlState('force_worker', 'DELETE FROM pgboss.t_job')).toBeUndefined();
    expect(await sqlState('force_worker', 'TRUNCATE pgboss.t_job')).toBe(DENIED);
    expect(await sqlState('force_worker', 'CREATE TABLE pgboss.t_ddl (id int)')).toBe(DENIED);
    expect(await sqlState('force_worker', 'DROP TABLE pgboss.t_job')).toBe(DENIED);
    expect(await sqlState('force_api', 'SELECT * FROM pgboss.t_job')).toBe(DENIED);
    await as(roleUrl('force_migrator'), 'DROP TABLE pgboss.t_job');
  });

  it('is idempotent: a second run leaves the same ACLs, and nobody else can connect', async () => {
    const acl = () => as(adminDbUrl, `SELECT n.nspname, c.relname, c.relacl::text AS acl FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public', 'pgboss') AND c.relkind = 'r' ORDER BY 1, 2`);
    const before = await acl();
    const run = await applyRolesSql(dbName);
    expect(run.exitCode).toBe(0);
    expect(await acl()).toEqual(before);

    await as(adminDbUrl, `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'someone_else') THEN CREATE ROLE someone_else LOGIN PASSWORD 'x'; END IF; END $$`);
    const u = new URL(roleUrl('force_api'));
    u.username = 'someone_else';
    u.password = 'x';
    await expect(as(u.toString(), 'SELECT 1')).rejects.toMatchObject({ code: DENIED });
  });

  it('stops before changing anything when a password variable is missing', async () => {
    const other = await pgc.createDatabase();
    const run = await applyRolesSql(new URL(other).pathname.slice(1), [], ['api_password']);
    expect(run.exitCode).not.toBe(0);
    expect(run.output).toMatch(/api_password/);
    expect(await as(other, `SELECT 1 FROM pg_namespace WHERE nspname = 'pgboss'`)).toEqual([]);
  });

  it('adopt_existing=on re-owns objects of a database created by another role', async () => {
    const adopted = await pgc.createDatabase();
    const name = new URL(adopted).pathname.slice(1);
    await as(adopted, 'CREATE TABLE legacy_owned (id int)');
    const run = await applyRolesSql(name, ['-v', 'adopt_existing=on']);
    expect(run.exitCode).toBe(0);
    expect(await as(adopted, `SELECT pg_get_userbyid(relowner) AS o FROM pg_class WHERE relname = 'legacy_owned'`)).toEqual([{ o: 'force_migrator' }]);
  });
});
