import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MIGRATION_LOCK_KEY,
  MigrationError,
  createDb,
  readiness,
  runMigrations,
} from '../src/index.js';
import { defaultMigrationsDir } from '../src/migrate/files.js';
import { startPostgres, type TestPostgres } from './helpers.js';

const ALL_MIGRATIONS = [
  '0000_initial_schema',
  '0001_auth_throttle',
  '0002_sales_order_client_request_hash',
  '0003_customer_order_template',
  '0004_sales_order_item_discount_percent',
  '0005_sales_order_erp_binding',
  '0006_account_seller_link_seller_code_check',
  '0007_account_role_technical',
  '0008_account_external_user_id',
  '0009_product_media',
  '0010_product_media_thumbnail',
  '0011_directory_user_mirror',
  '0012_sales_order_discount_authority',
  '0013_sales_order_approval',
  '0014_sales_order_top',
  '0015_erp_carrier_and_order_carrier',
  '0016_order_delivery',
  '0017_order_erp_status',

  '0018_order_erp_status_detail',


  '0019_configuration_version_current_guard',
  '0020_erp_ipi_rate_and_product_ipi_code',
  '0021_erp_open_title_and_customer_financial_fields',
  '0022_sales_order_expedicao',
  '0023_erp_ipi_rate_rate_missing',
  '0024_order_delete_cancelled_data',
  '0025_order_status_drop_cancelled', '0026_outbox_status_dry_run', '0027_dry_run_parked_to_terminal', '0028_sync_refresh', '0029_sync_refresh_progress_at', '0030_order_freight_type', '0031_erp_product_group', '0032_erp_product_quantity_step', '0033_erp_sales_history', '0034_customer_registration', '0035_customer_registration_refusal', '0036_customer_registration_delete_guard', '0037_customer_registration_update_guard', '0038_customer_registration_update_guard_clamp', '0039_customer_outbox_guard', '0040_order_erp_stage', '0041_release_queue_pending', '0042_account_role_operations', '0043_erp_product_max_discount', '0044_order_discount_above_limit_accepted', '0045_account_photo', '0046_order_stage_barred', '0047_order_release_level', '0048_customer_registration_corrects', '0049_order_erp_removed', '0050_erp_address_registry', '0051_erp_postal_code', '0052_cnpj_lookup_cache', '0053_device', '0054_device_setting', '0055_activity_task', '0056_notification_push_device', '0057_erp_product_barcode', '0058_erp_seller_goal', '0059_erp_seller_max_discount', '0060_erp_force_config', '0061_erp_seller_goal_scope', '0062_erp_positivation_order', '0063_force_config_and_seller_discount_rule', '0064_server_code', '0065_order_edit_history', '0066_erp_customer_registry', '0067_customer_share_link', '0068_customer_price_version', '0069_order_erp_ipi_amount', '0070_erp_user_photo', '0071_erp_sale_order_total', '0072_erp_directory_user_group', '0073_sales_order_origin_erp', '0074_external_mirror_account', '0075_push_receipts', '0076_management_panel', '0077_management_tabs', '0078_management_documents', '0079_management_round3', '0080_external_order_document', '0081_panel_product_name', '0082_seller_discount_rule_default', '0083_minimum_order', '0084_minimum_order_places', '0085_panel_previous_balance', '0086_order_tracking', '0087_outbound_email', '0088_share_link_prefill_usual', '0089_sales_order_customer_created_idx', '0090_force_config_commission_outside', '0091_sales_order_company_load_order', '0092_order_preview_link', '0093_order_email_request', '0094_learn', '0095_learn_seed', '0096_learn_media', '0097_quote_conversion_mark', '0098_quote_conversion_backfill', '0099_management_work_days', '0100_owner_view', '0101_owner_notification', '0102_owner_removed_items_email', '0103_owner_digest_addresses',
];
const N = ALL_MIGRATIONS.length;

let pgc: TestPostgres;
const quiet = { log: () => undefined };

beforeAll(async () => {
  pgc = await startPostgres();
});
afterAll(async () => {
  await pgc?.stop();
});

async function query<T extends pg.QueryResultRow>(url: string, sql: string, params: unknown[] = []) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(sql, params)).rows;
  } finally {
    await c.end();
  }
}

describe('migrations', () => {
  it('applies from an empty database and creates the expected tables', async () => {
    const url = await pgc.createDatabase();
    const result = await runMigrations(url, quiet);
    expect(result.applied).toEqual(ALL_MIGRATIONS);
    expect(result.alreadyApplied).toBe(0);

    const tables = await query<{ table_name: string }>(
      url,
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
    );
    expect(tables.map((t) => t.table_name)).toEqual(
      [
        'account',
        'account_photo',
        'account_seller_link',
        'activity_task',
        'audit_log',
        'auth_throttle',
        'cnpj_lookup_cache',
        'customer_order_template',
        'customer_order_template_item',
        'customer_price_version',
        'customer_registration',
        'customer_registration_refusal',
        'customer_share_link',
        'device',
        'device_setting',
        'erp_carrier',
        'erp_city',
        'erp_commission_band',
        'erp_commission_check',
        'erp_commission_rule',
        'erp_commission_rule_group',
        'erp_commission_rule_seller',
        'erp_customer',
        'erp_directory_user',
        'erp_force_config',
        'erp_force_discount_limit',
        'erp_ipi_rate',
        'erp_list_price',
        'erp_neighborhood',
        'erp_open_title',
        'erp_panel_balance',
        'erp_panel_balance_order',
        'erp_panel_commission',
        'erp_panel_commission_billing',
        'erp_panel_commission_line',
        'erp_panel_commission_note',
        'erp_panel_customer_product_month',
        'erp_panel_document',
        'erp_panel_invoiced_week',
        'erp_panel_item_sale',
        'erp_panel_order_balance',
        'erp_panel_product_month',
        'erp_panel_product_name',
        'erp_panel_purchase_month',
        'erp_panel_seller',
        'erp_positivation_order',
        'erp_postal_code',
        'erp_price_table',
        'erp_price_table_version',
        'erp_product',
        'erp_product_group',
        'erp_sale_order_total',
        'erp_sales_history_customer_product',
        'erp_sales_history_monthly',
        'erp_seller',
        'erp_seller_goal',
        'erp_street',
        'erp_user_photo',
        'force_config',
        'installation_configuration_version',
        'integration_order_dry_run',
        'integration_outbox',
        'learn_lesson',
        'learn_module',
        'learn_watched',
        'notification',
        'order_email_request',
        'order_preview_link',
        'order_stage_event',
        'order_tracking',
        'outbound_email',
        'product_media',
        'push_device',
        'sales_order',
        'sales_order_approval',
        'sales_order_erp_history',
        'sales_order_erp_stage',
        'sales_order_item',
        'sales_order_release_pending',
        'schema_migration',
        'seller_discount_rule',
        'minimum_order_rule',
        'server_code',
        'session',
        'sync_refresh',
        'sync_state',
        'work_day_off',
        'owner_view_access',
        'owner_digest_address',
        'sales_order_sent_item',
        'erp_owner_stock',
        'erp_owner_sold_product',
        'erp_owner_excluded_item',
        'erp_owner_order_line',
      ].sort(),
    );

    const ext = await query(url, `SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`);
    expect(ext).toHaveLength(1);
  });

  it('0088 is expand-only: customer_share_link.prefill_usual is not null and defaults to false', async () => {
    const url = await pgc.createDatabase();
    await runMigrations(url, quiet);
    const rows = await query(
      url,
      `SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'customer_share_link' AND column_name = 'prefill_usual'`,
    );
    expect(rows).toEqual([{ is_nullable: 'NO', column_default: 'false' }]);
  });

  it('0089 is expand-only: sales_order has the (customer_code, created_at DESC) history index', async () => {
    const url = await pgc.createDatabase();
    await runMigrations(url, quiet);
    const rows = await query(url, `SELECT indexdef FROM pg_indexes WHERE tablename = 'sales_order' AND indexname = 'sales_order_customer_created_idx'`);
    expect(rows).toHaveLength(1);
    expect(String(rows[0]?.indexdef)).toMatch(/\(customer_code, created_at DESC NULLS LAST\)/);
  });

  it('re-running is a no-op', async () => {
    const url = await pgc.createDatabase();
    await runMigrations(url, quiet);
    const second = await runMigrations(url, quiet);
    expect(second.applied).toEqual([]);
    expect(second.alreadyApplied).toBe(N);
    const rows = await query(url, `SELECT * FROM schema_migration`);
    expect(rows).toHaveLength(N);
  });

  it('upgrades a database at the previous version (expand-only: 0004 only adds a defaulted column and a check)', async () => {
    const url = await pgc.createDatabase();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sf-migrations-'));
    await cp(defaultMigrationsDir, dir, { recursive: true });
    // Previous release: journal without 0004.
    const journalPath = path.join(dir, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] };
    journal.entries = journal.entries.filter((e) => e.tag !== '0004_sales_order_item_discount_percent' && e.tag !== '0005_sales_order_erp_binding' && e.tag !== '0006_account_seller_link_seller_code_check' && e.tag !== '0007_account_role_technical' && e.tag !== '0008_account_external_user_id' && e.tag !== '0009_product_media' && e.tag !== '0010_product_media_thumbnail' && e.tag !== '0011_directory_user_mirror' && e.tag !== '0012_sales_order_discount_authority' && e.tag !== '0013_sales_order_approval' && e.tag !== '0014_sales_order_top' && e.tag !== '0015_erp_carrier_and_order_carrier' && e.tag !== '0016_order_delivery' && e.tag !== '0017_order_erp_status' && e.tag !== '0018_order_erp_status_detail' && e.tag !== '0019_configuration_version_current_guard' && e.tag !== '0020_erp_ipi_rate_and_product_ipi_code' && e.tag !== '0021_erp_open_title_and_customer_financial_fields' && e.tag !== '0022_sales_order_expedicao' && e.tag !== '0023_erp_ipi_rate_rate_missing' && e.tag !== '0024_order_delete_cancelled_data' && e.tag !== '0025_order_status_drop_cancelled' && e.tag !== '0026_outbox_status_dry_run' && e.tag !== '0027_dry_run_parked_to_terminal' && e.tag !== '0028_sync_refresh' && e.tag !== '0029_sync_refresh_progress_at' && e.tag !== '0030_order_freight_type' && e.tag !== '0031_erp_product_group' && e.tag !== '0032_erp_product_quantity_step' && e.tag !== '0033_erp_sales_history' && e.tag !== '0034_customer_registration' && e.tag !== '0035_customer_registration_refusal' && e.tag !== '0036_customer_registration_delete_guard' && e.tag !== '0037_customer_registration_update_guard' && e.tag !== '0038_customer_registration_update_guard_clamp' && e.tag !== '0039_customer_outbox_guard' && e.tag !== '0040_order_erp_stage' && e.tag !== '0041_release_queue_pending' && e.tag !== '0042_account_role_operations' && e.tag !== '0043_erp_product_max_discount' && e.tag !== '0044_order_discount_above_limit_accepted' && e.tag !== '0045_account_photo' && e.tag !== '0046_order_stage_barred' && e.tag !== '0047_order_release_level' && e.tag !== '0048_customer_registration_corrects' && e.tag !== '0049_order_erp_removed' && e.tag !== '0050_erp_address_registry' && e.tag !== '0051_erp_postal_code' && e.tag !== '0052_cnpj_lookup_cache' && e.tag !== '0053_device' && e.tag !== '0054_device_setting' && e.tag !== '0055_activity_task' && e.tag !== '0056_notification_push_device' && e.tag !== '0057_erp_product_barcode' && e.tag !== '0058_erp_seller_goal' && e.tag !== '0059_erp_seller_max_discount' && e.tag !== '0060_erp_force_config' && e.tag !== '0061_erp_seller_goal_scope' && e.tag !== '0062_erp_positivation_order' && e.tag !== '0063_force_config_and_seller_discount_rule' && e.tag !== '0064_server_code' && e.tag !== '0065_order_edit_history' && e.tag !== '0066_erp_customer_registry' && e.tag !== '0067_customer_share_link' && e.tag !== '0068_customer_price_version' && e.tag !== '0069_order_erp_ipi_amount' && e.tag !== '0070_erp_user_photo' && e.tag !== '0071_erp_sale_order_total' && e.tag !== '0072_erp_directory_user_group' && e.tag !== '0073_sales_order_origin_erp' && e.tag !== '0074_external_mirror_account' && e.tag !== '0075_push_receipts' && e.tag !== '0076_management_panel' && e.tag !== '0077_management_tabs' && e.tag !== '0078_management_documents' && e.tag !== '0079_management_round3' && e.tag !== '0080_external_order_document' && e.tag !== '0081_panel_product_name' && e.tag !== '0082_seller_discount_rule_default' && e.tag !== '0083_minimum_order' && e.tag !== '0084_minimum_order_places' && e.tag !== '0085_panel_previous_balance' && e.tag !== '0086_order_tracking' && e.tag !== '0087_outbound_email' && e.tag !== '0088_share_link_prefill_usual' && e.tag !== '0089_sales_order_customer_created_idx' && e.tag !== '0090_force_config_commission_outside' && e.tag !== '0091_sales_order_company_load_order' && e.tag !== '0092_order_preview_link' && e.tag !== '0093_order_email_request' && e.tag !== '0094_learn' && e.tag !== '0095_learn_seed' && e.tag !== '0096_learn_media' && e.tag !== '0097_quote_conversion_mark' && e.tag !== '0098_quote_conversion_backfill' && e.tag !== '0099_management_work_days' && e.tag !== '0100_owner_view' && e.tag !== '0101_owner_notification' && e.tag !== '0102_owner_removed_items_email' && e.tag !== '0103_owner_digest_addresses');
    await writeFile(journalPath, JSON.stringify(journal));
    const prev = await runMigrations(url, { ...quiet, migrationsDir: dir });
    expect(prev.applied).toEqual(ALL_MIGRATIONS.slice(0, 4));
    expect(await query(url, `SELECT to_regclass('public.customer_order_template') AS t`)).toEqual([{ t: 'customer_order_template' }]);

    // Existing rows must survive untouched.
    const acc = '018f0000-0000-7000-8000-000000000001';
    const cfg = '018f0000-0000-7000-8000-000000000002';
    const ord = '018f0000-0000-7000-8000-000000000003';
    await query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'u@example.test', 'U', 'x', 'seller')`, [acc]);
    await query(url, `INSERT INTO installation_configuration_version (id, version_label, source_kind, payload, content_hash, synced_at) VALUES ($1, 'v', 'demo', '{}', 'h', now())`, [cfg]);
    await query(url, `INSERT INTO sales_order (id, customer_code, created_by_account_id, client_request_id, config_version_id) VALUES ($1, 1, $2, $3, $4)`, [ord, acc, '018f0000-0000-7000-8000-000000000004', cfg]);
    await query(url, `INSERT INTO sales_order_item (id, order_id, line_no, product_code, product_description, quantity, unit_list_price, price_state, price_table_code, price_version_id, estimated_line_total) VALUES ($1, $2, 1, 10, 'P', 2, 5, 'priced', 1, 1, 10)`, ['018f0000-0000-7000-8000-000000000005', ord]);

    // Deploy the new release: only the new migration runs.
    const next = await runMigrations(url, quiet);
    expect(next.applied).toEqual(ALL_MIGRATIONS.slice(4));
    expect(next.alreadyApplied).toBe(4);
    expect(await query(url, `SELECT id FROM sales_order`)).toEqual([{ id: ord }]);
    // The existing line is kept as it was, with no discount.
    expect(await query(url, `SELECT quantity::text AS q, estimated_line_total::text AS t, discount_percent::text AS d FROM sales_order_item`)).toEqual([{ q: '2.0000', t: '10.00', d: '0.00' }]);
    await expect(query(url, `UPDATE sales_order_item SET discount_percent = 100`)).rejects.toThrow(/sales_order_item_discount_percent_chk/);
    await expect(query(url, `UPDATE sales_order_item SET discount_percent = -1`)).rejects.toThrow(/sales_order_item_discount_percent_chk/);
    await query(url, `UPDATE sales_order_item SET discount_percent = 99.99`);

    // Expand-only guard: the file only adds a defaulted NOT NULL column and a check; it never drops, renames or rewrites.
    const file = await readFile(path.join(defaultMigrationsDir, '0004_sales_order_item_discount_percent.sql'), 'utf8');
    const statements = file.split('--> statement-breakpoint').map((s) => s.trim());
    expect(statements).toHaveLength(2);
    expect(statements[0]).toMatch(/^ALTER TABLE "sales_order_item" ADD COLUMN "discount_percent" numeric\(5, 2\) DEFAULT '0' NOT NULL;$/);
    expect(statements[1]).toMatch(/^ALTER TABLE "sales_order_item" ADD CONSTRAINT "sales_order_item_discount_percent_chk" CHECK /);
    expect(file).not.toMatch(/DROP|RENAME|TYPE|TRUNCATE|DELETE/i);
  });

  it('0005 is additive: existing orders become legacy_dev, the ERP gate holds at the database', async () => {
    const url = await pgc.createDatabase();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sf-migrations-'));
    await cp(defaultMigrationsDir, dir, { recursive: true });
    const journalPath = path.join(dir, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] };
    journal.entries = journal.entries.filter((e) => e.tag !== '0005_sales_order_erp_binding' && e.tag !== '0006_account_seller_link_seller_code_check' && e.tag !== '0007_account_role_technical' && e.tag !== '0008_account_external_user_id' && e.tag !== '0009_product_media' && e.tag !== '0010_product_media_thumbnail' && e.tag !== '0011_directory_user_mirror' && e.tag !== '0012_sales_order_discount_authority' && e.tag !== '0013_sales_order_approval' && e.tag !== '0014_sales_order_top' && e.tag !== '0015_erp_carrier_and_order_carrier' && e.tag !== '0016_order_delivery' && e.tag !== '0017_order_erp_status' && e.tag !== '0018_order_erp_status_detail' && e.tag !== '0019_configuration_version_current_guard' && e.tag !== '0020_erp_ipi_rate_and_product_ipi_code' && e.tag !== '0021_erp_open_title_and_customer_financial_fields' && e.tag !== '0022_sales_order_expedicao' && e.tag !== '0023_erp_ipi_rate_rate_missing' && e.tag !== '0024_order_delete_cancelled_data' && e.tag !== '0025_order_status_drop_cancelled' && e.tag !== '0026_outbox_status_dry_run' && e.tag !== '0027_dry_run_parked_to_terminal' && e.tag !== '0028_sync_refresh' && e.tag !== '0029_sync_refresh_progress_at' && e.tag !== '0030_order_freight_type' && e.tag !== '0031_erp_product_group' && e.tag !== '0032_erp_product_quantity_step' && e.tag !== '0033_erp_sales_history' && e.tag !== '0034_customer_registration' && e.tag !== '0035_customer_registration_refusal' && e.tag !== '0036_customer_registration_delete_guard' && e.tag !== '0037_customer_registration_update_guard' && e.tag !== '0038_customer_registration_update_guard_clamp' && e.tag !== '0039_customer_outbox_guard' && e.tag !== '0040_order_erp_stage' && e.tag !== '0041_release_queue_pending' && e.tag !== '0042_account_role_operations' && e.tag !== '0043_erp_product_max_discount' && e.tag !== '0044_order_discount_above_limit_accepted' && e.tag !== '0045_account_photo' && e.tag !== '0046_order_stage_barred' && e.tag !== '0047_order_release_level' && e.tag !== '0048_customer_registration_corrects' && e.tag !== '0049_order_erp_removed' && e.tag !== '0050_erp_address_registry' && e.tag !== '0051_erp_postal_code' && e.tag !== '0052_cnpj_lookup_cache' && e.tag !== '0053_device' && e.tag !== '0054_device_setting' && e.tag !== '0055_activity_task' && e.tag !== '0056_notification_push_device' && e.tag !== '0057_erp_product_barcode' && e.tag !== '0058_erp_seller_goal' && e.tag !== '0059_erp_seller_max_discount' && e.tag !== '0060_erp_force_config' && e.tag !== '0061_erp_seller_goal_scope' && e.tag !== '0062_erp_positivation_order' && e.tag !== '0063_force_config_and_seller_discount_rule' && e.tag !== '0064_server_code' && e.tag !== '0065_order_edit_history' && e.tag !== '0066_erp_customer_registry' && e.tag !== '0067_customer_share_link' && e.tag !== '0068_customer_price_version' && e.tag !== '0072_erp_directory_user_group' && e.tag !== '0073_sales_order_origin_erp' && e.tag !== '0074_external_mirror_account' && e.tag !== '0075_push_receipts' && e.tag !== '0076_management_panel' && e.tag !== '0077_management_tabs' && e.tag !== '0078_management_documents' && e.tag !== '0079_management_round3' && e.tag !== '0080_external_order_document' && e.tag !== '0081_panel_product_name' && e.tag !== '0082_seller_discount_rule_default' && e.tag !== '0083_minimum_order' && e.tag !== '0084_minimum_order_places' && e.tag !== '0085_panel_previous_balance' && e.tag !== '0086_order_tracking' && e.tag !== '0087_outbound_email' && e.tag !== '0088_share_link_prefill_usual' && e.tag !== '0089_sales_order_customer_created_idx' && e.tag !== '0090_force_config_commission_outside' && e.tag !== '0091_sales_order_company_load_order' && e.tag !== '0092_order_preview_link' && e.tag !== '0093_order_email_request' && e.tag !== '0094_learn' && e.tag !== '0095_learn_seed' && e.tag !== '0096_learn_media' && e.tag !== '0097_quote_conversion_mark' && e.tag !== '0098_quote_conversion_backfill' && e.tag !== '0099_management_work_days' && e.tag !== '0100_owner_view' && e.tag !== '0101_owner_notification' && e.tag !== '0102_owner_removed_items_email' && e.tag !== '0103_owner_digest_addresses');
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(url, { ...quiet, migrationsDir: dir });

    const acc = '018f0000-0000-7000-8000-000000000001';
    const cfg = '018f0000-0000-7000-8000-000000000002';
    const ord = '018f0000-0000-7000-8000-000000000003';
    const sankhyaOrd = '018f0000-0000-7000-8000-00000000000b';
    const unboundOrd = '018f0000-0000-7000-8000-00000000000d';
    const outboxId = '018f0000-0000-7000-8000-00000000000f';
    const insertOutbox = (id: string, aggregateId: string) =>
      query(url, `INSERT INTO integration_outbox (id, aggregate_type, aggregate_id, operation, payload) VALUES ($1, 'sales_order', $2, 'submit', '{}')`, [id, aggregateId]);
    await query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'u@example.test', 'U', 'x', 'seller')`, [acc]);
    await query(url, `INSERT INTO installation_configuration_version (id, version_label, source_kind, payload, content_hash, synced_at) VALUES ($1, 'v', 'demo', '{}', 'h', now())`, [cfg]);
    await query(url, `INSERT INTO sales_order (id, customer_code, created_by_account_id, client_request_id, config_version_id) VALUES ($1, 1, $2, $3, $4)`, [ord, acc, '018f0000-0000-7000-8000-000000000004', cfg]);
    await query(url, `INSERT INTO sales_order (id, customer_code, created_by_account_id, client_request_id, config_version_id, status) VALUES ($1, 2, $2, $3, $4, 'cancelled')`, ['018f0000-0000-7000-8000-000000000006', acc, '018f0000-0000-7000-8000-000000000007', cfg]);

    const next = await runMigrations(url, quiet);
    expect(next.applied).toEqual(['0005_sales_order_erp_binding', '0006_account_seller_link_seller_code_check', '0007_account_role_technical', '0008_account_external_user_id', '0009_product_media', '0010_product_media_thumbnail', '0011_directory_user_mirror', '0012_sales_order_discount_authority', '0013_sales_order_approval', '0014_sales_order_top', '0015_erp_carrier_and_order_carrier', '0016_order_delivery', '0017_order_erp_status', '0018_order_erp_status_detail', '0019_configuration_version_current_guard', '0020_erp_ipi_rate_and_product_ipi_code', '0021_erp_open_title_and_customer_financial_fields', '0022_sales_order_expedicao', '0023_erp_ipi_rate_rate_missing', '0024_order_delete_cancelled_data', '0025_order_status_drop_cancelled', '0026_outbox_status_dry_run', '0027_dry_run_parked_to_terminal', '0028_sync_refresh', '0029_sync_refresh_progress_at', '0030_order_freight_type', '0031_erp_product_group', '0032_erp_product_quantity_step', '0033_erp_sales_history', '0034_customer_registration', '0035_customer_registration_refusal', '0036_customer_registration_delete_guard', '0037_customer_registration_update_guard', '0038_customer_registration_update_guard_clamp', '0039_customer_outbox_guard', '0040_order_erp_stage', '0041_release_queue_pending', '0042_account_role_operations', '0043_erp_product_max_discount', '0044_order_discount_above_limit_accepted', '0045_account_photo', '0046_order_stage_barred', '0047_order_release_level', '0048_customer_registration_corrects', '0049_order_erp_removed', '0050_erp_address_registry', '0051_erp_postal_code', '0052_cnpj_lookup_cache', '0053_device', '0054_device_setting', '0055_activity_task', '0056_notification_push_device', '0057_erp_product_barcode', '0058_erp_seller_goal', '0059_erp_seller_max_discount', '0060_erp_force_config', '0061_erp_seller_goal_scope', '0062_erp_positivation_order', '0063_force_config_and_seller_discount_rule', '0064_server_code', '0065_order_edit_history', '0066_erp_customer_registry', '0067_customer_share_link', '0068_customer_price_version', '0072_erp_directory_user_group', '0073_sales_order_origin_erp', '0074_external_mirror_account', '0075_push_receipts', '0076_management_panel', '0077_management_tabs', '0078_management_documents', '0079_management_round3', '0080_external_order_document', '0081_panel_product_name', '0082_seller_discount_rule_default', '0083_minimum_order', '0084_minimum_order_places', '0085_panel_previous_balance', '0086_order_tracking', '0087_outbound_email', '0088_share_link_prefill_usual', '0089_sales_order_customer_created_idx', '0090_force_config_commission_outside', '0091_sales_order_company_load_order', '0092_order_preview_link', '0093_order_email_request', '0094_learn', '0095_learn_seed', '0096_learn_media', '0097_quote_conversion_mark', '0098_quote_conversion_backfill', '0099_management_work_days', '0100_owner_view', '0101_owner_notification', '0102_owner_removed_items_email', '0103_owner_digest_addresses']);
    // Backfill: every pre-existing order is legacy and unbound; nothing else changed. D-Y (0024) then deletes the
    // retired `cancelled` order, so only the draft is left.
    expect(await query(url, `SELECT dataset_origin, erp_environment, status FROM sales_order ORDER BY customer_code`)).toEqual([
      { dataset_origin: 'legacy_dev', erp_environment: null, status: 'draft' },
    ]);

    // A legacy order can never be queued/sent, whatever writes it.
    await expect(query(url, `UPDATE sales_order SET status = 'queued' WHERE id = $1`, [ord])).rejects.toThrow(/sales_order_erp_eligibility_chk/);
    await expect(query(url, `UPDATE sales_order SET status = 'sent' WHERE id = $1`, [ord])).rejects.toThrow(/sales_order_erp_eligibility_chk/);
    // ... cannot be re-labelled as a Sankhya order (immutable binding) ...
    await expect(query(url, `UPDATE sales_order SET dataset_origin = 'sankhya', erp_environment = 'sandbox' WHERE id = $1`, [ord])).rejects.toThrow(/immutable/);
    // ... and cannot enter the outbox; neither can an order that does not exist.
    await expect(insertOutbox('018f0000-0000-7000-8000-000000000008', ord)).rejects.toThrow(/not eligible for ERP submission/);
    await expect(insertOutbox('018f0000-0000-7000-8000-000000000009', '018f0000-0000-7000-8000-00000000000a')).rejects.toThrow(/not eligible for ERP submission/);

    // A bound Sankhya order is accepted; a Sankhya order with no environment is not.
    await query(url, `INSERT INTO sales_order (id, customer_code, created_by_account_id, client_request_id, config_version_id, dataset_origin, erp_environment) VALUES ($1, 3, $2, $3, $4, 'sankhya', 'sandbox')`, [sankhyaOrd, acc, '018f0000-0000-7000-8000-00000000000c', cfg]);
    await query(url, `INSERT INTO sales_order (id, customer_code, created_by_account_id, client_request_id, config_version_id, dataset_origin) VALUES ($1, 4, $2, $3, $4, 'sankhya')`, [unboundOrd, acc, '018f0000-0000-7000-8000-00000000000e', cfg]);
    await insertOutbox(outboxId, sankhyaOrd);
    await expect(insertOutbox('018f0000-0000-7000-8000-000000000010', unboundOrd)).rejects.toThrow(/not eligible for ERP submission/);
    await expect(query(url, `UPDATE sales_order SET status = 'queued' WHERE id = $1`, [unboundOrd])).rejects.toThrow(/sales_order_erp_eligibility_chk/);
    await query(url, `UPDATE sales_order SET status = 'queued' WHERE id = $1`, [sankhyaOrd]);
    // Defensive re-check at claim time: an outbox row re-pointed to a legacy order cannot be claimed.
    await expect(query(url, `UPDATE integration_outbox SET aggregate_id = $1, status = 'processing' WHERE id = $2`, [ord, outboxId])).rejects.toThrow(/not eligible for ERP submission/);

    // Additive guard: no table/column drop, no data removal, no rewrite of existing constraints.
    const file = await readFile(path.join(defaultMigrationsDir, '0005_sales_order_erp_binding.sql'), 'utf8');
    expect(file).not.toMatch(/DROP\s+(TABLE|COLUMN|CONSTRAINT)|TRUNCATE|DELETE\s+FROM|RENAME|ALTER\s+COLUMN/i);
    expect(file).not.toMatch(/UPDATE\s+"?sales_order"?\s+SET/i);
  });

  it('0006 is expand-only: a legacy seller 0 link survives, new links to seller 0 are refused', async () => {
    const url = await pgc.createDatabase();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sf-migrations-'));
    await cp(defaultMigrationsDir, dir, { recursive: true });
    const journalPath = path.join(dir, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] };
    journal.entries = journal.entries.filter((e) => e.tag !== '0006_account_seller_link_seller_code_check' && e.tag !== '0007_account_role_technical' && e.tag !== '0008_account_external_user_id' && e.tag !== '0009_product_media' && e.tag !== '0010_product_media_thumbnail' && e.tag !== '0011_directory_user_mirror' && e.tag !== '0012_sales_order_discount_authority' && e.tag !== '0013_sales_order_approval' && e.tag !== '0014_sales_order_top' && e.tag !== '0015_erp_carrier_and_order_carrier' && e.tag !== '0016_order_delivery' && e.tag !== '0017_order_erp_status' && e.tag !== '0018_order_erp_status_detail' && e.tag !== '0019_configuration_version_current_guard' && e.tag !== '0020_erp_ipi_rate_and_product_ipi_code' && e.tag !== '0021_erp_open_title_and_customer_financial_fields' && e.tag !== '0022_sales_order_expedicao' && e.tag !== '0023_erp_ipi_rate_rate_missing' && e.tag !== '0024_order_delete_cancelled_data' && e.tag !== '0025_order_status_drop_cancelled' && e.tag !== '0026_outbox_status_dry_run' && e.tag !== '0027_dry_run_parked_to_terminal' && e.tag !== '0028_sync_refresh' && e.tag !== '0029_sync_refresh_progress_at' && e.tag !== '0030_order_freight_type' && e.tag !== '0031_erp_product_group' && e.tag !== '0032_erp_product_quantity_step' && e.tag !== '0033_erp_sales_history' && e.tag !== '0034_customer_registration' && e.tag !== '0035_customer_registration_refusal' && e.tag !== '0036_customer_registration_delete_guard' && e.tag !== '0037_customer_registration_update_guard' && e.tag !== '0038_customer_registration_update_guard_clamp' && e.tag !== '0039_customer_outbox_guard' && e.tag !== '0040_order_erp_stage' && e.tag !== '0041_release_queue_pending' && e.tag !== '0042_account_role_operations' && e.tag !== '0043_erp_product_max_discount' && e.tag !== '0044_order_discount_above_limit_accepted' && e.tag !== '0045_account_photo' && e.tag !== '0046_order_stage_barred' && e.tag !== '0047_order_release_level' && e.tag !== '0048_customer_registration_corrects' && e.tag !== '0049_order_erp_removed' && e.tag !== '0050_erp_address_registry' && e.tag !== '0051_erp_postal_code' && e.tag !== '0052_cnpj_lookup_cache' && e.tag !== '0053_device' && e.tag !== '0054_device_setting' && e.tag !== '0055_activity_task' && e.tag !== '0056_notification_push_device' && e.tag !== '0057_erp_product_barcode' && e.tag !== '0058_erp_seller_goal' && e.tag !== '0059_erp_seller_max_discount' && e.tag !== '0060_erp_force_config' && e.tag !== '0061_erp_seller_goal_scope' && e.tag !== '0062_erp_positivation_order' && e.tag !== '0063_force_config_and_seller_discount_rule' && e.tag !== '0064_server_code' && e.tag !== '0065_order_edit_history' && e.tag !== '0066_erp_customer_registry' && e.tag !== '0067_customer_share_link' && e.tag !== '0068_customer_price_version' && e.tag !== '0072_erp_directory_user_group' && e.tag !== '0073_sales_order_origin_erp' && e.tag !== '0074_external_mirror_account' && e.tag !== '0075_push_receipts' && e.tag !== '0076_management_panel' && e.tag !== '0077_management_tabs' && e.tag !== '0078_management_documents' && e.tag !== '0079_management_round3' && e.tag !== '0080_external_order_document' && e.tag !== '0081_panel_product_name' && e.tag !== '0082_seller_discount_rule_default' && e.tag !== '0083_minimum_order' && e.tag !== '0084_minimum_order_places' && e.tag !== '0085_panel_previous_balance' && e.tag !== '0086_order_tracking' && e.tag !== '0087_outbound_email' && e.tag !== '0088_share_link_prefill_usual' && e.tag !== '0089_sales_order_customer_created_idx' && e.tag !== '0090_force_config_commission_outside' && e.tag !== '0091_sales_order_company_load_order' && e.tag !== '0092_order_preview_link' && e.tag !== '0093_order_email_request' && e.tag !== '0094_learn' && e.tag !== '0095_learn_seed' && e.tag !== '0096_learn_media' && e.tag !== '0097_quote_conversion_mark' && e.tag !== '0098_quote_conversion_backfill' && e.tag !== '0099_management_work_days' && e.tag !== '0100_owner_view' && e.tag !== '0101_owner_notification' && e.tag !== '0102_owner_removed_items_email' && e.tag !== '0103_owner_digest_addresses');
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(url, { ...quiet, migrationsDir: dir });

    const acc = '018f0000-0000-7000-8000-000000000001';
    const acc2 = '018f0000-0000-7000-8000-000000000011';
    const cfg = '018f0000-0000-7000-8000-000000000002';
    await query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'u@example.test', 'U', 'x', 'seller'), ($2, 'v@example.test', 'V', 'x', 'seller')`, [acc, acc2]);
    await query(url, `INSERT INTO installation_configuration_version (id, version_label, source_kind, payload, content_hash, synced_at) VALUES ($1, 'v', 'demo', '{}', 'h', now())`, [cfg]);
    // A pre-0006 row with the placeholder code (what the migration must not choke on).
    await query(url, `INSERT INTO account_seller_link (account_id, seller_code, config_version_id) VALUES ($1, 0, $2)`, [acc, cfg]);

    const next = await runMigrations(url, quiet);
    expect(next.applied).toEqual(['0006_account_seller_link_seller_code_check', '0007_account_role_technical', '0008_account_external_user_id', '0009_product_media', '0010_product_media_thumbnail', '0011_directory_user_mirror', '0012_sales_order_discount_authority', '0013_sales_order_approval', '0014_sales_order_top', '0015_erp_carrier_and_order_carrier', '0016_order_delivery', '0017_order_erp_status', '0018_order_erp_status_detail', '0019_configuration_version_current_guard', '0020_erp_ipi_rate_and_product_ipi_code', '0021_erp_open_title_and_customer_financial_fields', '0022_sales_order_expedicao', '0023_erp_ipi_rate_rate_missing', '0024_order_delete_cancelled_data', '0025_order_status_drop_cancelled', '0026_outbox_status_dry_run', '0027_dry_run_parked_to_terminal', '0028_sync_refresh', '0029_sync_refresh_progress_at', '0030_order_freight_type', '0031_erp_product_group', '0032_erp_product_quantity_step', '0033_erp_sales_history', '0034_customer_registration', '0035_customer_registration_refusal', '0036_customer_registration_delete_guard', '0037_customer_registration_update_guard', '0038_customer_registration_update_guard_clamp', '0039_customer_outbox_guard', '0040_order_erp_stage', '0041_release_queue_pending', '0042_account_role_operations', '0043_erp_product_max_discount', '0044_order_discount_above_limit_accepted', '0045_account_photo', '0046_order_stage_barred', '0047_order_release_level', '0048_customer_registration_corrects', '0049_order_erp_removed', '0050_erp_address_registry', '0051_erp_postal_code', '0052_cnpj_lookup_cache', '0053_device', '0054_device_setting', '0055_activity_task', '0056_notification_push_device', '0057_erp_product_barcode', '0058_erp_seller_goal', '0059_erp_seller_max_discount', '0060_erp_force_config', '0061_erp_seller_goal_scope', '0062_erp_positivation_order', '0063_force_config_and_seller_discount_rule', '0064_server_code', '0065_order_edit_history', '0066_erp_customer_registry', '0067_customer_share_link', '0068_customer_price_version', '0072_erp_directory_user_group', '0073_sales_order_origin_erp', '0074_external_mirror_account', '0075_push_receipts', '0076_management_panel', '0077_management_tabs', '0078_management_documents', '0079_management_round3', '0080_external_order_document', '0081_panel_product_name', '0082_seller_discount_rule_default', '0083_minimum_order', '0084_minimum_order_places', '0085_panel_previous_balance', '0086_order_tracking', '0087_outbound_email', '0088_share_link_prefill_usual', '0089_sales_order_customer_created_idx', '0090_force_config_commission_outside', '0091_sales_order_company_load_order', '0092_order_preview_link', '0093_order_email_request', '0094_learn', '0095_learn_seed', '0096_learn_media', '0097_quote_conversion_mark', '0098_quote_conversion_backfill', '0099_management_work_days', '0100_owner_view', '0101_owner_notification', '0102_owner_removed_items_email', '0103_owner_digest_addresses']);
    expect(await query(url, `SELECT seller_code FROM account_seller_link`)).toEqual([{ seller_code: 0 }]);
    await expect(query(url, `INSERT INTO account_seller_link (account_id, seller_code, config_version_id) VALUES ($1, 0, $2)`, [acc2, cfg])).rejects.toThrow(/account_seller_link_seller_code_chk/);
    await expect(query(url, `INSERT INTO account_seller_link (account_id, seller_code, config_version_id) VALUES ($1, -2, $2)`, [acc2, cfg])).rejects.toThrow(/account_seller_link_seller_code_chk/);
    await query(url, `INSERT INTO account_seller_link (account_id, seller_code, config_version_id) VALUES ($1, 103, $2)`, [acc2, cfg]);
    // UPDATEs are checked against the new row version, even on a NOT VALID constraint:
    // moving a valid link to an invalid code is refused; the legacy row cannot be touched at all
    // (any UPDATE that keeps seller_code < 1 fails) until it is fixed to a valid code.
    await expect(query(url, `UPDATE account_seller_link SET seller_code = 0 WHERE account_id = $1`, [acc2])).rejects.toThrow(/account_seller_link_seller_code_chk/);
    await expect(query(url, `UPDATE account_seller_link SET seller_code = 0 WHERE account_id = $1`, [acc])).rejects.toThrow(/account_seller_link_seller_code_chk/);
    expect(await query(url, `SELECT seller_code FROM account_seller_link ORDER BY seller_code`)).toEqual([{ seller_code: 0 }, { seller_code: 103 }]);
    // Fixing the legacy row to a real seller code is allowed (the reconciliation path).
    await query(url, `UPDATE account_seller_link SET seller_code = 104 WHERE account_id = $1`, [acc]);
    expect(await query(url, `SELECT count(*)::int AS n FROM account_seller_link WHERE seller_code < 1`)).toEqual([{ n: 0 }]);

    const file = await readFile(path.join(defaultMigrationsDir, '0006_account_seller_link_seller_code_check.sql'), 'utf8');
    expect(file).toMatch(/ADD CONSTRAINT .* CHECK .* NOT VALID;?$/);
    expect(file).not.toMatch(/DROP|TRUNCATE|DELETE|RENAME|ALTER\s+COLUMN|UPDATE/i);
  });

  it('0007 is expand-only: existing accounts survive, technical is accepted, it never carries a seller link', async () => {
    const url = await pgc.createDatabase();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sf-migrations-'));
    await cp(defaultMigrationsDir, dir, { recursive: true });
    const journalPath = path.join(dir, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] };
    journal.entries = journal.entries.filter((e) => e.tag !== '0007_account_role_technical' && e.tag !== '0008_account_external_user_id' && e.tag !== '0009_product_media' && e.tag !== '0010_product_media_thumbnail' && e.tag !== '0011_directory_user_mirror' && e.tag !== '0012_sales_order_discount_authority' && e.tag !== '0013_sales_order_approval' && e.tag !== '0014_sales_order_top' && e.tag !== '0015_erp_carrier_and_order_carrier' && e.tag !== '0016_order_delivery' && e.tag !== '0017_order_erp_status' && e.tag !== '0018_order_erp_status_detail' && e.tag !== '0019_configuration_version_current_guard' && e.tag !== '0020_erp_ipi_rate_and_product_ipi_code' && e.tag !== '0021_erp_open_title_and_customer_financial_fields' && e.tag !== '0022_sales_order_expedicao' && e.tag !== '0023_erp_ipi_rate_rate_missing' && e.tag !== '0024_order_delete_cancelled_data' && e.tag !== '0025_order_status_drop_cancelled' && e.tag !== '0026_outbox_status_dry_run' && e.tag !== '0027_dry_run_parked_to_terminal' && e.tag !== '0028_sync_refresh' && e.tag !== '0029_sync_refresh_progress_at' && e.tag !== '0030_order_freight_type' && e.tag !== '0031_erp_product_group' && e.tag !== '0032_erp_product_quantity_step' && e.tag !== '0033_erp_sales_history' && e.tag !== '0034_customer_registration' && e.tag !== '0035_customer_registration_refusal' && e.tag !== '0036_customer_registration_delete_guard' && e.tag !== '0037_customer_registration_update_guard' && e.tag !== '0038_customer_registration_update_guard_clamp' && e.tag !== '0039_customer_outbox_guard' && e.tag !== '0040_order_erp_stage' && e.tag !== '0041_release_queue_pending' && e.tag !== '0042_account_role_operations' && e.tag !== '0043_erp_product_max_discount' && e.tag !== '0044_order_discount_above_limit_accepted' && e.tag !== '0045_account_photo' && e.tag !== '0046_order_stage_barred' && e.tag !== '0047_order_release_level' && e.tag !== '0048_customer_registration_corrects' && e.tag !== '0049_order_erp_removed' && e.tag !== '0050_erp_address_registry' && e.tag !== '0051_erp_postal_code' && e.tag !== '0052_cnpj_lookup_cache' && e.tag !== '0053_device' && e.tag !== '0054_device_setting' && e.tag !== '0055_activity_task' && e.tag !== '0056_notification_push_device' && e.tag !== '0057_erp_product_barcode' && e.tag !== '0058_erp_seller_goal' && e.tag !== '0059_erp_seller_max_discount' && e.tag !== '0060_erp_force_config' && e.tag !== '0061_erp_seller_goal_scope' && e.tag !== '0062_erp_positivation_order' && e.tag !== '0063_force_config_and_seller_discount_rule' && e.tag !== '0064_server_code' && e.tag !== '0065_order_edit_history' && e.tag !== '0066_erp_customer_registry' && e.tag !== '0067_customer_share_link' && e.tag !== '0068_customer_price_version' && e.tag !== '0072_erp_directory_user_group' && e.tag !== '0073_sales_order_origin_erp' && e.tag !== '0074_external_mirror_account' && e.tag !== '0075_push_receipts' && e.tag !== '0076_management_panel' && e.tag !== '0077_management_tabs' && e.tag !== '0078_management_documents' && e.tag !== '0079_management_round3' && e.tag !== '0080_external_order_document' && e.tag !== '0081_panel_product_name' && e.tag !== '0082_seller_discount_rule_default' && e.tag !== '0083_minimum_order' && e.tag !== '0084_minimum_order_places' && e.tag !== '0085_panel_previous_balance' && e.tag !== '0086_order_tracking' && e.tag !== '0087_outbound_email' && e.tag !== '0088_share_link_prefill_usual' && e.tag !== '0089_sales_order_customer_created_idx' && e.tag !== '0090_force_config_commission_outside' && e.tag !== '0091_sales_order_company_load_order' && e.tag !== '0092_order_preview_link' && e.tag !== '0093_order_email_request' && e.tag !== '0094_learn' && e.tag !== '0095_learn_seed' && e.tag !== '0096_learn_media' && e.tag !== '0097_quote_conversion_mark' && e.tag !== '0098_quote_conversion_backfill' && e.tag !== '0099_management_work_days' && e.tag !== '0100_owner_view' && e.tag !== '0101_owner_notification' && e.tag !== '0102_owner_removed_items_email' && e.tag !== '0103_owner_digest_addresses');
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(url, { ...quiet, migrationsDir: dir });

    const id = (n: number) => `018f0000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
    const cfg = '018f0000-0000-7000-8000-000000000002';
    const roles = ['admin', 'manager', 'seller'];
    for (const [i, role] of roles.entries()) {
      await query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, $2, 'U', 'x', $3)`, [id(i), `${role}@example.test`, role]);
    }
    await query(url, `INSERT INTO installation_configuration_version (id, version_label, source_kind, payload, content_hash, synced_at) VALUES ($1, 'v', 'demo', '{}', 'h', now())`, [cfg]);
    await query(url, `INSERT INTO account_seller_link (account_id, seller_code, config_version_id) VALUES ($1, 103, $2)`, [id(2), cfg]);
    // Previous release: technical is not a role yet.
    await expect(query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 't@example.test', 'T', 'x', 'technical')`, [id(9)])).rejects.toThrow(/account_role_chk/);

    const next = await runMigrations(url, quiet);
    expect(next.applied).toEqual(['0007_account_role_technical', '0008_account_external_user_id', '0009_product_media', '0010_product_media_thumbnail', '0011_directory_user_mirror', '0012_sales_order_discount_authority', '0013_sales_order_approval', '0014_sales_order_top', '0015_erp_carrier_and_order_carrier', '0016_order_delivery', '0017_order_erp_status', '0018_order_erp_status_detail', '0019_configuration_version_current_guard', '0020_erp_ipi_rate_and_product_ipi_code', '0021_erp_open_title_and_customer_financial_fields', '0022_sales_order_expedicao', '0023_erp_ipi_rate_rate_missing', '0024_order_delete_cancelled_data', '0025_order_status_drop_cancelled', '0026_outbox_status_dry_run', '0027_dry_run_parked_to_terminal', '0028_sync_refresh', '0029_sync_refresh_progress_at', '0030_order_freight_type', '0031_erp_product_group', '0032_erp_product_quantity_step', '0033_erp_sales_history', '0034_customer_registration', '0035_customer_registration_refusal', '0036_customer_registration_delete_guard', '0037_customer_registration_update_guard', '0038_customer_registration_update_guard_clamp', '0039_customer_outbox_guard', '0040_order_erp_stage', '0041_release_queue_pending', '0042_account_role_operations', '0043_erp_product_max_discount', '0044_order_discount_above_limit_accepted', '0045_account_photo', '0046_order_stage_barred', '0047_order_release_level', '0048_customer_registration_corrects', '0049_order_erp_removed', '0050_erp_address_registry', '0051_erp_postal_code', '0052_cnpj_lookup_cache', '0053_device', '0054_device_setting', '0055_activity_task', '0056_notification_push_device', '0057_erp_product_barcode', '0058_erp_seller_goal', '0059_erp_seller_max_discount', '0060_erp_force_config', '0061_erp_seller_goal_scope', '0062_erp_positivation_order', '0063_force_config_and_seller_discount_rule', '0064_server_code', '0065_order_edit_history', '0066_erp_customer_registry', '0067_customer_share_link', '0068_customer_price_version', '0072_erp_directory_user_group', '0073_sales_order_origin_erp', '0074_external_mirror_account', '0075_push_receipts', '0076_management_panel', '0077_management_tabs', '0078_management_documents', '0079_management_round3', '0080_external_order_document', '0081_panel_product_name', '0082_seller_discount_rule_default', '0083_minimum_order', '0084_minimum_order_places', '0085_panel_previous_balance', '0086_order_tracking', '0087_outbound_email', '0088_share_link_prefill_usual', '0089_sales_order_customer_created_idx', '0090_force_config_commission_outside', '0091_sales_order_company_load_order', '0092_order_preview_link', '0093_order_email_request', '0094_learn', '0095_learn_seed', '0096_learn_media', '0097_quote_conversion_mark', '0098_quote_conversion_backfill', '0099_management_work_days', '0100_owner_view', '0101_owner_notification', '0102_owner_removed_items_email', '0103_owner_digest_addresses']);
    expect(await query(url, `SELECT role FROM account ORDER BY role`)).toEqual([{ role: 'admin' }, { role: 'manager' }, { role: 'seller' }, { role: 'technical' }]);
    // The swapped constraint is validated and still rejects unknown roles.
    expect(await query(url, `SELECT convalidated FROM pg_constraint WHERE conname = 'account_role_chk'`)).toEqual([{ convalidated: true }]);
    await expect(query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'o@example.test', 'O', 'x', 'owner')`, [id(8)])).rejects.toThrow(/account_role_chk/);
    await query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 't@example.test', 'T', 'x', 'technical')`, [id(9)]);

    // technical never carries a seller link, in either direction; the other roles are unaffected.
    await expect(query(url, `INSERT INTO account_seller_link (account_id, seller_code, config_version_id) VALUES ($1, 104, $2)`, [id(9), cfg])).rejects.toThrow(/cannot carry a seller link/);
    await expect(query(url, `UPDATE account SET role = 'technical' WHERE id = $1`, [id(2)])).rejects.toThrow(/carries a seller link/);
    await query(url, `UPDATE account SET role = 'technical' WHERE id = $1`, [id(0)]);
    await query(url, `UPDATE account SET role = 'manager' WHERE id = $1`, [id(0)]);
    await query(url, `INSERT INTO account_seller_link (account_id, seller_code, config_version_id) VALUES ($1, 105, $2)`, [id(0), cfg]);
    await expect(query(url, `UPDATE account_seller_link SET account_id = $1 WHERE account_id = $2`, [id(9), id(0)])).rejects.toThrow(/cannot carry a seller link/);

    const file = await readFile(path.join(defaultMigrationsDir, '0007_account_role_technical.sql'), 'utf8');
    expect(file).not.toMatch(/DROP\s+(TABLE|COLUMN)|TRUNCATE|DELETE\s+FROM|RENAME|ALTER\s+COLUMN|UPDATE\s+"/i);
    expect(file).toMatch(/ADD CONSTRAINT "account_role_chk" .* NOT VALID;/);
  });

  it('0012 is expand-only: an existing order reads not_evaluated (never approved) and the column accepts only known states', async () => {
    const url = await pgc.createDatabase();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sf-migrations-'));
    await cp(defaultMigrationsDir, dir, { recursive: true });
    const journalPath = path.join(dir, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] };
    journal.entries = journal.entries.filter((e) => e.tag !== '0012_sales_order_discount_authority' && e.tag !== '0013_sales_order_approval' && e.tag !== '0014_sales_order_top' && e.tag !== '0015_erp_carrier_and_order_carrier' && e.tag !== '0016_order_delivery' && e.tag !== '0017_order_erp_status' && e.tag !== '0018_order_erp_status_detail' && e.tag !== '0019_configuration_version_current_guard' && e.tag !== '0020_erp_ipi_rate_and_product_ipi_code' && e.tag !== '0021_erp_open_title_and_customer_financial_fields' && e.tag !== '0022_sales_order_expedicao' && e.tag !== '0023_erp_ipi_rate_rate_missing' && e.tag !== '0024_order_delete_cancelled_data' && e.tag !== '0025_order_status_drop_cancelled' && e.tag !== '0026_outbox_status_dry_run' && e.tag !== '0027_dry_run_parked_to_terminal' && e.tag !== '0028_sync_refresh' && e.tag !== '0029_sync_refresh_progress_at' && e.tag !== '0030_order_freight_type' && e.tag !== '0031_erp_product_group' && e.tag !== '0032_erp_product_quantity_step' && e.tag !== '0033_erp_sales_history' && e.tag !== '0034_customer_registration' && e.tag !== '0035_customer_registration_refusal' && e.tag !== '0036_customer_registration_delete_guard' && e.tag !== '0037_customer_registration_update_guard' && e.tag !== '0038_customer_registration_update_guard_clamp' && e.tag !== '0039_customer_outbox_guard' && e.tag !== '0040_order_erp_stage' && e.tag !== '0041_release_queue_pending' && e.tag !== '0042_account_role_operations' && e.tag !== '0043_erp_product_max_discount' && e.tag !== '0044_order_discount_above_limit_accepted' && e.tag !== '0045_account_photo' && e.tag !== '0046_order_stage_barred' && e.tag !== '0047_order_release_level' && e.tag !== '0048_customer_registration_corrects' && e.tag !== '0049_order_erp_removed' && e.tag !== '0050_erp_address_registry' && e.tag !== '0051_erp_postal_code' && e.tag !== '0052_cnpj_lookup_cache' && e.tag !== '0053_device' && e.tag !== '0054_device_setting' && e.tag !== '0055_activity_task' && e.tag !== '0056_notification_push_device' && e.tag !== '0057_erp_product_barcode' && e.tag !== '0058_erp_seller_goal' && e.tag !== '0059_erp_seller_max_discount' && e.tag !== '0060_erp_force_config' && e.tag !== '0061_erp_seller_goal_scope' && e.tag !== '0062_erp_positivation_order' && e.tag !== '0063_force_config_and_seller_discount_rule' && e.tag !== '0064_server_code' && e.tag !== '0065_order_edit_history' && e.tag !== '0066_erp_customer_registry' && e.tag !== '0067_customer_share_link' && e.tag !== '0068_customer_price_version' && e.tag !== '0072_erp_directory_user_group' && e.tag !== '0073_sales_order_origin_erp' && e.tag !== '0074_external_mirror_account' && e.tag !== '0075_push_receipts' && e.tag !== '0076_management_panel' && e.tag !== '0077_management_tabs' && e.tag !== '0078_management_documents' && e.tag !== '0079_management_round3' && e.tag !== '0080_external_order_document' && e.tag !== '0081_panel_product_name' && e.tag !== '0082_seller_discount_rule_default' && e.tag !== '0083_minimum_order' && e.tag !== '0084_minimum_order_places' && e.tag !== '0085_panel_previous_balance' && e.tag !== '0086_order_tracking' && e.tag !== '0087_outbound_email' && e.tag !== '0088_share_link_prefill_usual' && e.tag !== '0089_sales_order_customer_created_idx' && e.tag !== '0090_force_config_commission_outside' && e.tag !== '0091_sales_order_company_load_order' && e.tag !== '0092_order_preview_link' && e.tag !== '0093_order_email_request' && e.tag !== '0094_learn' && e.tag !== '0095_learn_seed' && e.tag !== '0096_learn_media' && e.tag !== '0097_quote_conversion_mark' && e.tag !== '0098_quote_conversion_backfill' && e.tag !== '0099_management_work_days' && e.tag !== '0100_owner_view' && e.tag !== '0101_owner_notification' && e.tag !== '0102_owner_removed_items_email' && e.tag !== '0103_owner_digest_addresses');
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(url, { ...quiet, migrationsDir: dir });

    const acc = '018f0000-0000-7000-8000-000000000301';
    const cfg = '018f0000-0000-7000-8000-000000000302';
    const ord = '018f0000-0000-7000-8000-000000000303';
    await query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'a@example.test', 'A', 'x', 'seller')`, [acc]);
    await query(url, `INSERT INTO installation_configuration_version (id, version_label, source_kind, payload, content_hash, synced_at) VALUES ($1, 'v', 'demo', '{}', 'h', now())`, [cfg]);
    await query(url, `INSERT INTO sales_order (id, customer_code, created_by_account_id, client_request_id, config_version_id) VALUES ($1, 1, $2, $3, $4)`, [ord, acc, '018f0000-0000-7000-8000-000000000304', cfg]);

    const next = await runMigrations(url, quiet);
    expect(next.applied).toEqual(['0012_sales_order_discount_authority', '0013_sales_order_approval', '0014_sales_order_top', '0015_erp_carrier_and_order_carrier', '0016_order_delivery', '0017_order_erp_status', '0018_order_erp_status_detail', '0019_configuration_version_current_guard', '0020_erp_ipi_rate_and_product_ipi_code', '0021_erp_open_title_and_customer_financial_fields', '0022_sales_order_expedicao', '0023_erp_ipi_rate_rate_missing', '0024_order_delete_cancelled_data', '0025_order_status_drop_cancelled', '0026_outbox_status_dry_run', '0027_dry_run_parked_to_terminal', '0028_sync_refresh', '0029_sync_refresh_progress_at', '0030_order_freight_type', '0031_erp_product_group', '0032_erp_product_quantity_step', '0033_erp_sales_history', '0034_customer_registration', '0035_customer_registration_refusal', '0036_customer_registration_delete_guard', '0037_customer_registration_update_guard', '0038_customer_registration_update_guard_clamp', '0039_customer_outbox_guard', '0040_order_erp_stage', '0041_release_queue_pending', '0042_account_role_operations', '0043_erp_product_max_discount', '0044_order_discount_above_limit_accepted', '0045_account_photo', '0046_order_stage_barred', '0047_order_release_level', '0048_customer_registration_corrects', '0049_order_erp_removed', '0050_erp_address_registry', '0051_erp_postal_code', '0052_cnpj_lookup_cache', '0053_device', '0054_device_setting', '0055_activity_task', '0056_notification_push_device', '0057_erp_product_barcode', '0058_erp_seller_goal', '0059_erp_seller_max_discount', '0060_erp_force_config', '0061_erp_seller_goal_scope', '0062_erp_positivation_order', '0063_force_config_and_seller_discount_rule', '0064_server_code', '0065_order_edit_history', '0066_erp_customer_registry', '0067_customer_share_link', '0068_customer_price_version', '0072_erp_directory_user_group', '0073_sales_order_origin_erp', '0074_external_mirror_account', '0075_push_receipts', '0076_management_panel', '0077_management_tabs', '0078_management_documents', '0079_management_round3', '0080_external_order_document', '0081_panel_product_name', '0082_seller_discount_rule_default', '0083_minimum_order', '0084_minimum_order_places', '0085_panel_previous_balance', '0086_order_tracking', '0087_outbound_email', '0088_share_link_prefill_usual', '0089_sales_order_customer_created_idx', '0090_force_config_commission_outside', '0091_sales_order_company_load_order', '0092_order_preview_link', '0093_order_email_request', '0094_learn', '0095_learn_seed', '0096_learn_media', '0097_quote_conversion_mark', '0098_quote_conversion_backfill', '0099_management_work_days', '0100_owner_view', '0101_owner_notification', '0102_owner_removed_items_email', '0103_owner_digest_addresses']);
    expect(await query(url, `SELECT discount_authority FROM sales_order`)).toEqual([{ discount_authority: 'not_evaluated' }]);
    await expect(query(url, `UPDATE sales_order SET discount_authority = 'approved'`)).rejects.toThrow(/sales_order_discount_authority_chk/);
    await query(url, `UPDATE sales_order SET discount_authority = 'needs_director'`);

    const file = await readFile(path.join(defaultMigrationsDir, '0012_sales_order_discount_authority.sql'), 'utf8');
    expect(file).not.toMatch(/DROP|TRUNCATE|DELETE|RENAME|ALTER\s+COLUMN|UPDATE/i);
  });

  it('0013 is expand-only: existing orders keep their status, the new states and the approval table are accepted, the rules hold at the database', async () => {
    const url = await pgc.createDatabase();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sf-migrations-'));
    await cp(defaultMigrationsDir, dir, { recursive: true });
    const journalPath = path.join(dir, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] };
    journal.entries = journal.entries.filter((e) => e.tag !== '0013_sales_order_approval' && e.tag !== '0014_sales_order_top' && e.tag !== '0015_erp_carrier_and_order_carrier' && e.tag !== '0016_order_delivery' && e.tag !== '0017_order_erp_status' && e.tag !== '0018_order_erp_status_detail' && e.tag !== '0019_configuration_version_current_guard' && e.tag !== '0020_erp_ipi_rate_and_product_ipi_code' && e.tag !== '0021_erp_open_title_and_customer_financial_fields' && e.tag !== '0022_sales_order_expedicao' && e.tag !== '0023_erp_ipi_rate_rate_missing' && e.tag !== '0024_order_delete_cancelled_data' && e.tag !== '0025_order_status_drop_cancelled' && e.tag !== '0026_outbox_status_dry_run' && e.tag !== '0027_dry_run_parked_to_terminal' && e.tag !== '0028_sync_refresh' && e.tag !== '0029_sync_refresh_progress_at' && e.tag !== '0030_order_freight_type' && e.tag !== '0031_erp_product_group' && e.tag !== '0032_erp_product_quantity_step' && e.tag !== '0033_erp_sales_history' && e.tag !== '0034_customer_registration' && e.tag !== '0035_customer_registration_refusal' && e.tag !== '0036_customer_registration_delete_guard' && e.tag !== '0037_customer_registration_update_guard' && e.tag !== '0038_customer_registration_update_guard_clamp' && e.tag !== '0039_customer_outbox_guard' && e.tag !== '0040_order_erp_stage' && e.tag !== '0041_release_queue_pending' && e.tag !== '0042_account_role_operations' && e.tag !== '0043_erp_product_max_discount' && e.tag !== '0044_order_discount_above_limit_accepted' && e.tag !== '0045_account_photo' && e.tag !== '0046_order_stage_barred' && e.tag !== '0047_order_release_level' && e.tag !== '0048_customer_registration_corrects' && e.tag !== '0049_order_erp_removed' && e.tag !== '0050_erp_address_registry' && e.tag !== '0051_erp_postal_code' && e.tag !== '0052_cnpj_lookup_cache' && e.tag !== '0053_device' && e.tag !== '0054_device_setting' && e.tag !== '0055_activity_task' && e.tag !== '0056_notification_push_device' && e.tag !== '0057_erp_product_barcode' && e.tag !== '0058_erp_seller_goal' && e.tag !== '0059_erp_seller_max_discount' && e.tag !== '0060_erp_force_config' && e.tag !== '0061_erp_seller_goal_scope' && e.tag !== '0062_erp_positivation_order' && e.tag !== '0063_force_config_and_seller_discount_rule' && e.tag !== '0064_server_code' && e.tag !== '0065_order_edit_history' && e.tag !== '0066_erp_customer_registry' && e.tag !== '0067_customer_share_link' && e.tag !== '0068_customer_price_version' && e.tag !== '0072_erp_directory_user_group' && e.tag !== '0073_sales_order_origin_erp' && e.tag !== '0074_external_mirror_account' && e.tag !== '0075_push_receipts' && e.tag !== '0076_management_panel' && e.tag !== '0077_management_tabs' && e.tag !== '0078_management_documents' && e.tag !== '0079_management_round3' && e.tag !== '0080_external_order_document' && e.tag !== '0081_panel_product_name' && e.tag !== '0082_seller_discount_rule_default' && e.tag !== '0083_minimum_order' && e.tag !== '0084_minimum_order_places' && e.tag !== '0085_panel_previous_balance' && e.tag !== '0086_order_tracking' && e.tag !== '0087_outbound_email' && e.tag !== '0088_share_link_prefill_usual' && e.tag !== '0089_sales_order_customer_created_idx' && e.tag !== '0090_force_config_commission_outside' && e.tag !== '0091_sales_order_company_load_order' && e.tag !== '0092_order_preview_link' && e.tag !== '0093_order_email_request' && e.tag !== '0094_learn' && e.tag !== '0095_learn_seed' && e.tag !== '0096_learn_media' && e.tag !== '0097_quote_conversion_mark' && e.tag !== '0098_quote_conversion_backfill' && e.tag !== '0099_management_work_days' && e.tag !== '0100_owner_view' && e.tag !== '0101_owner_notification' && e.tag !== '0102_owner_removed_items_email' && e.tag !== '0103_owner_digest_addresses');
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(url, { ...quiet, migrationsDir: dir });

    const acc = '018f0000-0000-7000-8000-000000000401';
    const cfg = '018f0000-0000-7000-8000-000000000402';
    const ord = '018f0000-0000-7000-8000-000000000403';
    await query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'b@example.test', 'B', 'x', 'manager')`, [acc]);
    await query(url, `INSERT INTO installation_configuration_version (id, version_label, source_kind, payload, content_hash, synced_at) VALUES ($1, 'v', 'demo', '{}', 'h', now())`, [cfg]);
    await query(url, `INSERT INTO sales_order (id, customer_code, created_by_account_id, client_request_id, config_version_id) VALUES ($1, 1, $2, $3, $4)`, [ord, acc, '018f0000-0000-7000-8000-000000000404', cfg]);

    const next = await runMigrations(url, quiet);
    expect(next.applied).toEqual(['0013_sales_order_approval', '0014_sales_order_top', '0015_erp_carrier_and_order_carrier', '0016_order_delivery', '0017_order_erp_status', '0018_order_erp_status_detail', '0019_configuration_version_current_guard', '0020_erp_ipi_rate_and_product_ipi_code', '0021_erp_open_title_and_customer_financial_fields', '0022_sales_order_expedicao', '0023_erp_ipi_rate_rate_missing', '0024_order_delete_cancelled_data', '0025_order_status_drop_cancelled', '0026_outbox_status_dry_run', '0027_dry_run_parked_to_terminal', '0028_sync_refresh', '0029_sync_refresh_progress_at', '0030_order_freight_type', '0031_erp_product_group', '0032_erp_product_quantity_step', '0033_erp_sales_history', '0034_customer_registration', '0035_customer_registration_refusal', '0036_customer_registration_delete_guard', '0037_customer_registration_update_guard', '0038_customer_registration_update_guard_clamp', '0039_customer_outbox_guard', '0040_order_erp_stage', '0041_release_queue_pending', '0042_account_role_operations', '0043_erp_product_max_discount', '0044_order_discount_above_limit_accepted', '0045_account_photo', '0046_order_stage_barred', '0047_order_release_level', '0048_customer_registration_corrects', '0049_order_erp_removed', '0050_erp_address_registry', '0051_erp_postal_code', '0052_cnpj_lookup_cache', '0053_device', '0054_device_setting', '0055_activity_task', '0056_notification_push_device', '0057_erp_product_barcode', '0058_erp_seller_goal', '0059_erp_seller_max_discount', '0060_erp_force_config', '0061_erp_seller_goal_scope', '0062_erp_positivation_order', '0063_force_config_and_seller_discount_rule', '0064_server_code', '0065_order_edit_history', '0066_erp_customer_registry', '0067_customer_share_link', '0068_customer_price_version', '0072_erp_directory_user_group', '0073_sales_order_origin_erp', '0074_external_mirror_account', '0075_push_receipts', '0076_management_panel', '0077_management_tabs', '0078_management_documents', '0079_management_round3', '0080_external_order_document', '0081_panel_product_name', '0082_seller_discount_rule_default', '0083_minimum_order', '0084_minimum_order_places', '0085_panel_previous_balance', '0086_order_tracking', '0087_outbound_email', '0088_share_link_prefill_usual', '0089_sales_order_customer_created_idx', '0090_force_config_commission_outside', '0091_sales_order_company_load_order', '0092_order_preview_link', '0093_order_email_request', '0094_learn', '0095_learn_seed', '0096_learn_media', '0097_quote_conversion_mark', '0098_quote_conversion_backfill', '0099_management_work_days', '0100_owner_view', '0101_owner_notification', '0102_owner_removed_items_email', '0103_owner_digest_addresses']);
    expect(await query(url, `SELECT status FROM sales_order`)).toEqual([{ status: 'draft' }]);
    for (const status of ['awaiting_approval', 'approved', 'approval_rejected', 'draft']) {
      await query(url, `UPDATE sales_order SET status = $1`, [status]);
    }
    await expect(query(url, `UPDATE sales_order SET status = 'pending_approval'`)).rejects.toThrow(/sales_order_status_chk/);
    // The ERP gate is untouched: an approval state does not need a Sankhya binding, an ERP state still does.
    await expect(query(url, `UPDATE sales_order SET status = 'queued'`)).rejects.toThrow(/sales_order_erp_eligibility_chk/);

    const insert = (id: string, decision: string, extra: string, args: unknown[] = []) =>
      query(url, `INSERT INTO sales_order_approval (id, order_id, order_version, requested_level, requested_by_account_id, requested_at, decision ${extra.split('|')[0]}) VALUES ($1, $2, 1, 'manager', $3, now(), $4 ${extra.split('|')[1] ?? ''})`, [id, ord, acc, decision, ...args]);
    await insert('018f0000-0000-7000-8000-000000000411', 'pending', '|');
    // At most one pending request per order.
    await expect(insert('018f0000-0000-7000-8000-000000000412', 'pending', '|')).rejects.toThrow(/sales_order_approval_pending_uq/);
    // A rejection needs a comment; a decided row needs who and when; a pending one has neither.
    await expect(insert('018f0000-0000-7000-8000-000000000413', 'rejected', ', decided_by_account_id, decided_at|, $5, now()', [acc])).rejects.toThrow(/sales_order_approval_reject_comment_chk/);
    await expect(insert('018f0000-0000-7000-8000-000000000414', 'approved', '|')).rejects.toThrow(/sales_order_approval_shape_chk/);
    await expect(insert('018f0000-0000-7000-8000-000000000415', 'approved', ', decided_by_account_id, decided_at|, $5, now()', [acc])).resolves.toBeDefined();
    await expect(insert('018f0000-0000-7000-8000-000000000416', 'maybe', '|')).rejects.toThrow(/sales_order_approval_decision_chk/);

    const file = await readFile(path.join(defaultMigrationsDir, '0013_sales_order_approval.sql'), 'utf8');
    expect(file).not.toMatch(/DROP\s+(TABLE|COLUMN)|TRUNCATE|DELETE\s+FROM|RENAME|ALTER\s+COLUMN/i);
  });

  it('two concurrent runners do not corrupt the database (advisory lock)', async () => {
    const url = await pgc.createDatabase();
    const results = await Promise.all([
      runMigrations(url, quiet),
      runMigrations(url, quiet),
      runMigrations(url, quiet),
    ]);
    // Exactly one runner applied the migrations; the others found them applied.
    expect(results.filter((r) => r.applied.length === N)).toHaveLength(1);
    expect(results.filter((r) => r.applied.length === 0)).toHaveLength(2);
    const rows = await query(url, `SELECT * FROM schema_migration`);
    expect(rows).toHaveLength(N);
  });

  it('0040 and 0041 are expand-only: an existing order survives, the new tables enforce their rules and cascade with the order', async () => {
    const url = await pgc.createDatabase();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mig-0040-'));
    await cp(defaultMigrationsDir, dir, { recursive: true });
    const journalPath = path.join(dir, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] };
    journal.entries = journal.entries.filter((e) => e.tag !== '0040_order_erp_stage' && e.tag !== '0041_release_queue_pending' && e.tag !== '0042_account_role_operations' && e.tag !== '0043_erp_product_max_discount' && e.tag !== '0044_order_discount_above_limit_accepted' && e.tag !== '0045_account_photo' && e.tag !== '0046_order_stage_barred' && e.tag !== '0047_order_release_level' && e.tag !== '0048_customer_registration_corrects' && e.tag !== '0049_order_erp_removed' && e.tag !== '0050_erp_address_registry' && e.tag !== '0051_erp_postal_code' && e.tag !== '0052_cnpj_lookup_cache' && e.tag !== '0053_device' && e.tag !== '0054_device_setting' && e.tag !== '0055_activity_task' && e.tag !== '0056_notification_push_device' && e.tag !== '0057_erp_product_barcode' && e.tag !== '0058_erp_seller_goal' && e.tag !== '0059_erp_seller_max_discount' && e.tag !== '0060_erp_force_config' && e.tag !== '0061_erp_seller_goal_scope' && e.tag !== '0062_erp_positivation_order' && e.tag !== '0063_force_config_and_seller_discount_rule' && e.tag !== '0064_server_code' && e.tag !== '0065_order_edit_history' && e.tag !== '0066_erp_customer_registry' && e.tag !== '0067_customer_share_link' && e.tag !== '0068_customer_price_version' && e.tag !== '0072_erp_directory_user_group' && e.tag !== '0073_sales_order_origin_erp' && e.tag !== '0074_external_mirror_account' && e.tag !== '0075_push_receipts' && e.tag !== '0076_management_panel' && e.tag !== '0077_management_tabs' && e.tag !== '0078_management_documents' && e.tag !== '0079_management_round3' && e.tag !== '0080_external_order_document' && e.tag !== '0081_panel_product_name' && e.tag !== '0082_seller_discount_rule_default' && e.tag !== '0083_minimum_order' && e.tag !== '0084_minimum_order_places' && e.tag !== '0085_panel_previous_balance' && e.tag !== '0086_order_tracking' && e.tag !== '0087_outbound_email' && e.tag !== '0088_share_link_prefill_usual' && e.tag !== '0089_sales_order_customer_created_idx' && e.tag !== '0090_force_config_commission_outside' && e.tag !== '0091_sales_order_company_load_order' && e.tag !== '0092_order_preview_link' && e.tag !== '0093_order_email_request' && e.tag !== '0094_learn' && e.tag !== '0095_learn_seed' && e.tag !== '0096_learn_media' && e.tag !== '0097_quote_conversion_mark' && e.tag !== '0098_quote_conversion_backfill' && e.tag !== '0099_management_work_days' && e.tag !== '0100_owner_view' && e.tag !== '0101_owner_notification' && e.tag !== '0102_owner_removed_items_email' && e.tag !== '0103_owner_digest_addresses');
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(url, { ...quiet, migrationsDir: dir });

    const acc = '018f0000-0000-7000-8000-000000000001';
    const cfg = '018f0000-0000-7000-8000-000000000002';
    const ord = '018f0000-0000-7000-8000-000000000003';
    await query(url, `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'u@example.test', 'U', 'x', 'seller')`, [acc]);
    await query(url, `INSERT INTO installation_configuration_version (id, version_label, source_kind, payload, content_hash, synced_at) VALUES ($1, 'v', 'demo', '{}', 'h', now())`, [cfg]);
    await query(url, `INSERT INTO sales_order (id, customer_code, created_by_account_id, client_request_id, config_version_id) VALUES ($1, 1, $2, $3, $4)`, [ord, acc, '018f0000-0000-7000-8000-000000000004', cfg]);
    const before = await query(url, `SELECT * FROM sales_order`);

    const next = await runMigrations(url, quiet);
    expect(next.applied).toEqual(['0040_order_erp_stage', '0041_release_queue_pending', '0042_account_role_operations', '0043_erp_product_max_discount', '0044_order_discount_above_limit_accepted', '0045_account_photo', '0046_order_stage_barred', '0047_order_release_level', '0048_customer_registration_corrects', '0049_order_erp_removed', '0050_erp_address_registry', '0051_erp_postal_code', '0052_cnpj_lookup_cache', '0053_device', '0054_device_setting', '0055_activity_task', '0056_notification_push_device', '0057_erp_product_barcode', '0058_erp_seller_goal', '0059_erp_seller_max_discount', '0060_erp_force_config', '0061_erp_seller_goal_scope', '0062_erp_positivation_order', '0063_force_config_and_seller_discount_rule', '0064_server_code', '0065_order_edit_history', '0066_erp_customer_registry', '0067_customer_share_link', '0068_customer_price_version', '0072_erp_directory_user_group', '0073_sales_order_origin_erp', '0074_external_mirror_account', '0075_push_receipts', '0076_management_panel', '0077_management_tabs', '0078_management_documents', '0079_management_round3', '0080_external_order_document', '0081_panel_product_name', '0082_seller_discount_rule_default', '0083_minimum_order', '0084_minimum_order_places', '0085_panel_previous_balance', '0086_order_tracking', '0087_outbound_email', '0088_share_link_prefill_usual', '0089_sales_order_customer_created_idx', '0090_force_config_commission_outside', '0091_sales_order_company_load_order', '0092_order_preview_link', '0093_order_email_request', '0094_learn', '0095_learn_seed', '0096_learn_media', '0097_quote_conversion_mark', '0098_quote_conversion_backfill', '0099_management_work_days', '0100_owner_view', '0101_owner_notification', '0102_owner_removed_items_email', '0103_owner_digest_addresses']);
    // Expand-only: the existing order is byte-for-byte what it was.
    // Only 0044's defaulted column is new on the row (informational mark, false for every existing order).
    expect(await query(url, `SELECT * FROM sales_order`)).toEqual(before.map((row) => ({ ...row, discount_above_limit_accepted: false, erp_removed_at: null, erp_missing_checks: 0, origin: 'seller', customer_share_link_id: null, erp_freight_amount: null, erp_carrier_name: null, company_code: null, load_order: null, converted_from_quote: false })));

    // 0040: one stage row per order, known stages only, error columns move together, cascades with the order.
    const stage = (stageCode: string) =>
      query(url, `INSERT INTO sales_order_erp_stage (order_id, nunota, stage, label, content_hash, updated_at, checked_at) VALUES ($1, 2506, $2, 'L', 'h', now(), now())`, [ord, stageCode]);
    await expect(stage('shipped')).rejects.toThrow(/sales_order_erp_stage_stage_chk/);
    await stage('in_review');
    await expect(stage('received')).rejects.toThrow(/duplicate key|pkey/);
    await expect(query(url, `UPDATE sales_order_erp_stage SET last_error_code = 'erp_unavailable'`)).rejects.toThrow(/sales_order_erp_stage_error_chk/);
    await query(url, `UPDATE sales_order_erp_stage SET last_error_code = 'erp_unavailable', last_error_class = 'temporary', last_error_at = now()`);
    await expect(
      query(url, `INSERT INTO sales_order_erp_stage (order_id, nunota, stage, label, content_hash, updated_at, checked_at) VALUES ('018f0000-0000-7000-8000-0000000000ff', 1, 'received', 'L', 'h', now(), now())`),
    ).rejects.toThrow(/foreign key|violates/);

    // 0041: a pending line is unique per order, event, sector and cascade (NULLs equal), and cascades with the order.
    const line = (sector: string, cascade: number | null, id: string) =>
      query(
        url,
        `INSERT INTO sales_order_release_pending (id, order_id, nunota, event, cascade_sequence, sector, first_seen_at, last_seen_at) VALUES ($1, $2, 2506, 13, $3, $4, now(), now())`,
        [id, ord, cascade, sector],
      );
    await line('Pedidos', null, '018f0000-0000-7000-8000-000000000011');
    await line('Financeiro', null, '018f0000-0000-7000-8000-000000000012');
    await expect(line('Pedidos', null, '018f0000-0000-7000-8000-000000000013')).rejects.toThrow(/sales_order_release_pending_line_uq/);
    await line('Pedidos', 2, '018f0000-0000-7000-8000-000000000014');
    expect(await query(url, `SELECT count(*)::int AS n FROM sales_order_release_pending`)).toEqual([{ n: 3 }]);
    expect((await query<{ indexname: string }>(url, `SELECT indexname FROM pg_indexes WHERE tablename = 'sales_order_release_pending' ORDER BY indexname`)).map((r) => r.indexname)).toEqual(
      expect.arrayContaining(['sales_order_release_pending_sector_idx', 'sales_order_release_pending_assignee_idx']),
    );

    // 0065: erp_number stays write-once, except when the number being released has a history row of THIS order (edit = delete and recreate).
    await query(url, `UPDATE sales_order SET erp_number = 2506 WHERE id = $1`, [ord]);
    await expect(query(url, `UPDATE sales_order SET erp_number = 2600 WHERE id = $1`, [ord])).rejects.toThrow(/write-once/);
    await expect(query(url, `UPDATE sales_order SET erp_number = NULL WHERE id = $1`, [ord])).rejects.toThrow(/write-once/);
    await query(url, `INSERT INTO sales_order_erp_history (id, order_id, erp_number, replaced_at) VALUES ('018f0000-0000-7000-8000-0000000000a1', $1, 2506, now())`, [ord]);
    await expect(
      query(url, `INSERT INTO sales_order_erp_history (id, order_id, erp_number, replaced_at) VALUES ('018f0000-0000-7000-8000-0000000000a2', $1, 2506, now())`, [ord]),
    ).rejects.toThrow(/sales_order_erp_history_order_number_uq/);
    await query(url, `UPDATE sales_order SET erp_number = 2600 WHERE id = $1`, [ord]);
    // The new number is write-once again until its own history row exists.
    await expect(query(url, `UPDATE sales_order SET erp_number = 2700 WHERE id = $1`, [ord])).rejects.toThrow(/write-once/);

    // 0066 (expand-only): the customer registry columns exist, nullable, with no default.
    expect(
      (await query<{ column_name: string; is_nullable: string; column_default: string | null }>(
        url,
        `SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'erp_customer' AND column_name IN ('postal_code', 'street', 'address_number', 'complement', 'neighborhood') ORDER BY column_name`,
      )).map((c) => [c.column_name, c.is_nullable, c.column_default]),
    ).toEqual([
      ['address_number', 'YES', null],
      ['complement', 'YES', null],
      ['neighborhood', 'YES', null],
      ['postal_code', 'YES', null],
      ['street', 'YES', null],
    ]);

    // 0067 (expand-only): existing orders are born `seller`; an order of origin customer_link must point at its link; a link hash is unique.
    expect(await query<{ origin: string; customer_share_link_id: string | null }>(url, `SELECT origin, customer_share_link_id FROM sales_order WHERE id = $1`, [ord])).toEqual([
      { origin: 'seller', customer_share_link_id: null },
    ]);
    await expect(query(url, `UPDATE sales_order SET origin = 'other' WHERE id = $1`, [ord])).rejects.toThrow(/sales_order_origin_chk/);
    await expect(query(url, `UPDATE sales_order SET origin = 'customer_link' WHERE id = $1`, [ord])).rejects.toThrow(/sales_order_origin_link_chk/);
    const linkInsert = (id: string, hash: string) =>
      query(
        url,
        `INSERT INTO customer_share_link (id, token_hash, customer_code, created_by_account_id, created_at, expires_at) VALUES ($1, $2, 1, (SELECT created_by_account_id FROM sales_order WHERE id = $3), now(), now() + interval '7 days')`,
        [id, hash, ord],
      );
    await expect(linkInsert('018f0000-0000-7000-8000-0000000000b1', 'not-a-hash')).rejects.toThrow(/customer_share_link_hash_chk/);
    await linkInsert('018f0000-0000-7000-8000-0000000000b1', 'a'.repeat(64));
    await expect(linkInsert('018f0000-0000-7000-8000-0000000000b2', 'a'.repeat(64))).rejects.toThrow(/customer_share_link_token_hash_uq/);
    await query(url, `UPDATE sales_order SET origin = 'customer_link', customer_share_link_id = '018f0000-0000-7000-8000-0000000000b1' WHERE id = $1`, [ord]);
    await expect(query(url, `UPDATE customer_share_link SET order_id = $1`, [ord])).rejects.toThrow(/customer_share_link_order_used_chk/);
    await query(url, `UPDATE customer_share_link SET order_id = $1, used_at = now()`, [ord]);

    await query(url, `DELETE FROM sales_order WHERE id = $1`, [ord]);
    expect(await query(url, `SELECT order_id FROM customer_share_link`)).toEqual([{ order_id: null }]);
    expect(await query(url, `SELECT count(*)::int AS n FROM sales_order_erp_history`)).toEqual([{ n: 0 }]);
    expect(await query(url, `SELECT count(*)::int AS n FROM sales_order_erp_stage`)).toEqual([{ n: 0 }]);
    expect(await query(url, `SELECT count(*)::int AS n FROM sales_order_release_pending`)).toEqual([{ n: 0 }]);
  });

  it('the role grants of the new tables are declared in deploy/staging/db-roles.sql (API reads, worker writes; API never writes)', async () => {
    const sql = await readFile(path.resolve(import.meta.dirname, '../../../deploy/staging/db-roles.sql'), 'utf8');
    expect(sql).toMatch(/'sales_order_erp_stage',\s+'force_api',\s+'SELECT'\)/);
    expect(sql).toMatch(/'sales_order_erp_stage',\s+'force_worker',\s+'SELECT, INSERT, UPDATE, DELETE'\)/);
    expect(sql).toMatch(/'sales_order_release_pending',\s+'force_api',\s+'SELECT'\)/);
    expect(sql).toMatch(/'sales_order_release_pending',\s+'force_worker',\s+'SELECT, INSERT, UPDATE, DELETE'\)/);
  });

  it('waits for, and fails clearly on, a held migration lock', async () => {
    const url = await pgc.createDatabase();
    const holder = new pg.Client({ connectionString: url });
    await holder.connect();
    try {
      await holder.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
      const err = await runMigrations(url, { ...quiet, lockTimeoutMs: 500 }).catch((e) => e);
      expect(err).toBeInstanceOf(MigrationError);
      expect((err as Error).message).toMatch(/migration lock/);
      // Nothing was applied while the lock was held.
      expect(await query(url, `SELECT to_regclass('public.account') AS t`)).toEqual([{ t: null }]);
    } finally {
      await holder.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
      await holder.end();
    }
    // Once released, the run succeeds.
    const ok = await runMigrations(url, quiet);
    expect(ok.applied).toEqual(ALL_MIGRATIONS);
  });

  it('refuses when an applied migration file was edited', async () => {
    const url = await pgc.createDatabase();
    await runMigrations(url, quiet);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sf-migrations-'));
    await cp(defaultMigrationsDir, dir, { recursive: true });
    const file = path.join(dir, '0000_initial_schema.sql');
    await writeFile(file, (await readFile(file, 'utf8')) + '\n-- tampered\n');
    const err = await runMigrations(url, { ...quiet, migrationsDir: dir }).catch((e) => e);
    expect(err).toBeInstanceOf(MigrationError);
    expect((err as Error).message).toMatch(/already applied but its file content changed/);
  });

  it('rolls a failing migration back atomically and does not record it', async () => {
    const url = await pgc.createDatabase();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sf-migrations-'));
    await cp(defaultMigrationsDir, dir, { recursive: true });
    await writeFile(
      path.join(dir, '0006_broken.sql'),
      'CREATE TABLE ok_table (id int);\n--> statement-breakpoint\nCREATE TABLE ok_table (id int);\n',
    );
    const journalPath = path.join(dir, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
      entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
    };
    journal.entries.push({ idx: 1000, version: '7', when: Date.now(), tag: '0006_broken', breakpoints: true });
    await writeFile(journalPath, JSON.stringify(journal));

    const err = await runMigrations(url, { ...quiet, migrationsDir: dir }).catch((e) => e);
    expect(err).toBeInstanceOf(MigrationError);
    expect((err as Error).message).toMatch(/0006_broken failed and was rolled back/);
    expect(await query(url, `SELECT to_regclass('public.ok_table') AS t`)).toEqual([{ t: null }]);
    const recorded = await query<{ tag: string }>(url, `SELECT tag FROM schema_migration ORDER BY idx`);
    expect(recorded.map((r) => r.tag)).toEqual(ALL_MIGRATIONS);
  });

  it('error messages never contain the password', async () => {
    const url = new URL(await pgc.createDatabase());
    url.password = 'super-secret-pw';
    const err = await runMigrations(url.toString(), quiet).catch((e) => e);
    expect(err).toBeInstanceOf(MigrationError);
    expect(String((err as Error).message)).not.toContain('super-secret-pw');
  });

  it('readiness reports migration level before and after', async () => {
    const url = await pgc.createDatabase();
    const handle = createDb(url);
    try {
      expect(await readiness(handle.pool)).toMatchObject({
        appliedCount: 0,
        lastId: null,
        expectedCount: N,
        upToDate: false,
      });
      await runMigrations(url, quiet);
      expect(await readiness(handle.pool)).toEqual({
        appliedCount: N,
        lastId: '0103_owner_digest_addresses',
        expectedCount: N,
        upToDate: true,
      });
    } finally {
      await handle.close();
    }
  });
});
