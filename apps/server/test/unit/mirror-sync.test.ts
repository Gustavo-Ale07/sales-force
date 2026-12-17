import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_RETURN_TOP, DEMO_SALE_TOP, FakeGateway, getDemoDataset, SankhyaGatewayError, type GatewayDescription } from '@salesforce/sankhya';
import { describe, expect, it } from 'vitest';
import { contentHash } from '../../src/sync/content-hash.js';
import { describeSyncFailure } from '../../src/sync/failure.js';
import {
  canonicalPlainDecimal,
  digitsOnly,
  fitsNumeric,
  MIRROR_ENTITIES,
  MIRROR_SPECS,
  SNAPSHOT_REPLACE_SPECS,
  isSnapshotReplaceEntity,
  mirrorQueueName,
  type MirrorGateway,
  type MirrorRow,
} from '../../src/sync/mirror-entities.js';
import { mirrorLockObjectId } from '../../src/sync/entity-lock.js';
import type { SalesHistorySyncConfig } from '../../src/sync/sales-history-config.js';
import { DEFAULT_MIRROR_CRONS, mirrorSchedulesFromSettings, startupSyncEntities } from '../../src/sync/schedules.js';
import { PermanentJobError, TransientJobError } from '../../src/worker/job-contract.js';
import { QUEUE_NAMES, QUEUE_REGISTRY } from '../../src/worker/queues.js';

// Synthetic TOPs of the fake gateway; the sales-history configuration is always caller-supplied (CFG-3).
const SALES_HISTORY: SalesHistorySyncConfig = {
  tops: { saleTopCodes: [DEMO_SALE_TOP], returnTopCodes: [DEMO_RETURN_TOP] },
  statusCodes: ['L'],
  dateField: 'DTNEG',
  windowMonths: 12,
};

async function collect(entity: keyof typeof MIRROR_SPECS, gateway: MirrorGateway): Promise<MirrorRow[]> {
  const rows: MirrorRow[] = [];
  for await (const batch of MIRROR_SPECS[entity].read({ gateway, description: gateway.describe(), warn: () => undefined })) {
    rows.push(...batch);
  }
  return rows;
}

async function countAny(entity: (typeof MIRROR_ENTITIES)[number], gateway: MirrorGateway): Promise<number> {
  if (!isSnapshotReplaceEntity(entity)) return (await collect(entity, gateway)).length;
  let n = 0;
  const context = { gateway, description: gateway.describe(), warn: () => undefined, salesHistory: SALES_HISTORY, saleOrderTops: [DEMO_SALE_TOP], panelCommission: { commissionFunction: 'FN_TESTE', billingFunction: null, promoTopCodes: [], ruleTable: null } };
  for await (const batch of SNAPSHOT_REPLACE_SPECS[entity].read(context)) n += batch.length;
  return n;
}

async function collectRows(entity: 'salesHistoryMonthly' | 'salesHistoryCustomerProduct', config: SalesHistorySyncConfig | undefined, gateway = new FakeGateway()) {
  const rows: Record<string, unknown>[] = [];
  const context = { gateway, description: gateway.describe(), warn: () => undefined, ...(config === undefined ? {} : { salesHistory: config }) };
  for await (const batch of SNAPSHOT_REPLACE_SPECS[entity].read(context)) rows.push(...batch);
  return rows;
}

describe('content hash', () => {
  it('is independent of key order and stable across calls', () => {
    expect(contentHash({ a: 1, b: 'x' })).toBe(contentHash({ b: 'x', a: 1 }));
    expect(contentHash({ a: 1 })).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('changes when any value changes, and tells null apart from an empty string or zero', () => {
    const base = contentHash({ price: '2.5', note: null });
    expect(contentHash({ price: '2.6', note: null })).not.toBe(base);
    expect(contentHash({ price: '2.5', note: '' })).not.toBe(base);
    expect(contentHash({ price: '0', note: null })).not.toBe(contentHash({ price: null, note: null }));
  });

  it('serializes timestamps as ISO instants', () => {
    expect(contentHash({ at: new Date('2026-01-01T03:00:00.000Z') })).toBe(contentHash({ at: new Date(Date.UTC(2026, 0, 1, 3)) }));
  });
});

describe('decimal handling (DATA-3: no floating point, no silent rounding)', () => {
  it('canonicalizes the representation so the same amount hashes the same', () => {
    expect(canonicalPlainDecimal('2.5000')).toBe('2.5');
    expect(canonicalPlainDecimal('007')).toBe('7');
    expect(canonicalPlainDecimal('0.000000')).toBe('0');
    expect(canonicalPlainDecimal('-1')).toBeNull();
    expect(canonicalPlainDecimal('1e3')).toBeNull();
    expect(canonicalPlainDecimal('1,5')).toBeNull();
  });

  it('rejects values that numeric(p, s) would round or overflow', () => {
    expect(fitsNumeric('12345678901.23', 14, 2)).toBe(true);
    expect(fitsNumeric('1.234', 14, 2)).toBe(false);
    expect(fitsNumeric('1.230', 14, 2)).toBe(true);
    expect(fitsNumeric('1234567890123', 14, 2)).toBe(false);
    expect(fitsNumeric('999999999999.999999', 18, 6)).toBe(true);
    expect(fitsNumeric('1000000000000', 18, 6)).toBe(false);
  });

  it('keeps an explicit zero price distinct from a missing one (P-09)', () => {
    const gateway = new FakeGateway({
      dataset: { ...getDemoDataset(), listPrices: [{ versionId: 1, productCode: 1, unitPrice: '0.00' }] },
    });
    return collect('listPrices', gateway).then((rows) => {
      expect(rows).toHaveLength(1);
      // Zero stays "0" (a string, never a number), and only rows the ERP returned exist.
      expect(rows[0]?.content).toEqual({ unitPrice: '0' });
    });
  });

  it('refuses a price with more decimals than the column stores', async () => {
    const gateway = new FakeGateway({
      dataset: { ...getDemoDataset(), listPrices: [{ versionId: 1, productCode: 1, unitPrice: '1.1234567' }] },
    });
    const error = await collect('listPrices', gateway).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SankhyaGatewayError);
    expect((error as SankhyaGatewayError).kind).toBe('validation');
    // The value is never echoed.
    expect((error as Error).message).not.toContain('1.1234567');
  });
});

describe('mapping', () => {
  it('maps every mirror entity from the fake dataset without loss of rows', async () => {
    const dataset = getDemoDataset();
    const gateway = new FakeGateway({ batchSize: 7 });
    const expected = {
      sellers: dataset.sellers.length,
      customers: dataset.customers.length,
      products: dataset.products.length,
      productGroups: dataset.productGroups.length,
      priceTables: dataset.priceTables.length,
      priceTableVersions: dataset.priceTableVersions.length,
      listPrices: dataset.listPrices.length,
      directoryUsers: dataset.directoryUsers.length,
      // D-V: only active carriers are mirrored (the real gateway filters them, the fake follows the same rule).
      carriers: dataset.carriers.filter((c) => c.active).length,
      ipiRates: dataset.ipiRates.length,
      openTitles: dataset.openTitles.length,
      cities: dataset.cities.length,
      neighborhoods: dataset.neighborhoods.length,
      streets: dataset.streets.length,
      postalCodes: dataset.postalCodes.length,
    };
    for (const entity of MIRROR_ENTITIES) {
      if (isSnapshotReplaceEntity(entity)) {
        expect(await countAny(entity, gateway), entity).toBeGreaterThan(0);
      } else {
        expect(await countAny(entity, gateway), entity).toBe(expected[entity]);
      }
    }
  });

  it('sales history: month becomes the first day, the TOP kind comes from the configuration, amounts stay decimal strings', async () => {
    const monthly = await collectRows('salesHistoryMonthly', SALES_HISTORY);
    expect(monthly.length).toBeGreaterThan(0);
    for (const row of monthly) {
      expect(row['month']).toMatch(/^\d{4}-\d{2}-01$/);
      expect(row['topKind']).toBe(row['topCode'] === DEMO_SALE_TOP ? 'sale' : 'return');
      expect(typeof row['totalAmount']).toBe('string');
    }
    const products = await collectRows('salesHistoryCustomerProduct', SALES_HISTORY);
    expect(products.length).toBeGreaterThan(0);
    for (const row of products) {
      expect(typeof row['quantity']).toBe('string');
      expect(typeof row['netAmount']).toBe('string');
      expect(row['lastSaleDate']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('sales history: refuses to read without the TOP configuration (no silent default)', async () => {
    await expect(collectRows('salesHistoryMonthly', undefined)).rejects.toMatchObject({ kind: 'validation' });
  });

  it('sales history: a TOP that is neither sale nor return is rejected, never dropped', async () => {
    // The read config lists both sets, so a code outside them can only come from a broken read; simulate it with a narrower mapping config.
    class WideGateway extends FakeGateway {
      override readSalesHistoryMonthly(options: Parameters<FakeGateway['readSalesHistoryMonthly']>[0]) {
        return super.readSalesHistoryMonthly({ ...options, config: { ...options.config, topCodes: [DEMO_SALE_TOP, DEMO_RETURN_TOP] } });
      }
    }
    const narrower: SalesHistorySyncConfig = { ...SALES_HISTORY, tops: { saleTopCodes: [DEMO_SALE_TOP], returnTopCodes: [] } };
    await expect(collectRows('salesHistoryMonthly', narrower, new WideGateway())).rejects.toMatchObject({ kind: 'validation' });
  });

  it('mirrors an IPI code without a rate as 0.00 flagged rate_missing and warns once with count and codes (H1)', async () => {
    const warnings: string[] = [];
    const gateway = new FakeGateway({
      dataset: {
        ...getDemoDataset(),
        ipiRates: [
          { code: 5, description: 'IPI DE 3,25%', percentual: '3.25', byTariff: false },
          { code: 7, description: 'ISENTO', percentual: '0.00', byTariff: false, rateMissing: true },
          { code: 6, description: 'IPI DE 9,75%', percentual: '9.75', byTariff: false },
        ],
      },
    });
    const rows: MirrorRow[] = [];
    for await (const batch of MIRROR_SPECS.ipiRates.read({ gateway, description: gateway.describe(), warn: (message) => warnings.push(message) })) rows.push(...batch);
    expect(rows.map((row) => [row.key[0], row.content['percentual'], row.content['rateMissing']])).toEqual([
      [5, '3.25', false],
      [7, '0', true],
      [6, '9.75', false],
    ]);
    expect(warnings.filter((message) => message.includes('without a rate'))).toHaveLength(1);
    expect(warnings.join(' ')).toContain('1 IPI code(s)');
    expect(warnings.join(' ')).toContain('7');
  });

  it('keeps a customer without a price table as NULL, never a default table (CFG-4)', async () => {
    const customers = await collect('customers', new FakeGateway());
    const withoutTable = getDemoDataset().customers.filter((customer) => customer.priceTableCode === null);
    expect(withoutTable.length).toBeGreaterThan(0);
    for (const customer of withoutTable) {
      const row = customers.find((candidate) => candidate.key[0] === customer.code);
      expect(row?.content['priceTableCode']).toBeNull();
    }
  });

  it('builds the product names of the ABC curve: only products sold, trimmed, never blank', async () => {
    const gateway = new FakeGateway();
    const spec = SNAPSHOT_REPLACE_SPECS.managementItemSales;
    const context = { gateway, description: gateway.describe(), warn: () => undefined };
    const sales: Record<string, unknown>[] = [];
    for await (const batch of spec.read(context)) sales.push(...batch);
    const related = await spec.related?.(context, sales);
    const target = related?.targets[0];
    expect(target?.rows.length).toBeGreaterThan(0);
    const sold = new Set(sales.map((row) => row['productCode']));
    const codes = (target?.rows ?? []).map((row) => row['productCode']);
    expect(new Set(codes).size).toBe(codes.length);
    for (const row of target?.rows ?? []) {
      expect(sold.has(row['productCode'])).toBe(true);
      expect(row['name']).toEqual(expect.any(String));
      expect(row['name']).toBe((row['name'] as string).trim());
      expect(row['name']).not.toBe('');
    }
    // Names of products that are not in the item sales read are left out.
    const few = await spec.related?.(context, sales.slice(0, 1));
    expect(few?.targets[0]?.rows.length).toBeLessThanOrEqual(1);
  });

  it('strips the tax id to digits and reports nothing when there are none', () => {
    expect(digitsOnly('12.345.678/0001-90')).toBe('12345678000190');
    expect(digitsOnly('---')).toBeNull();
    expect(digitsOnly(null)).toBeNull();
  });

  it('fills the product group name from the group list, and leaves it NULL when the gateway cannot read groups', async () => {
    const gateway = new FakeGateway();
    const withGroups = await collect('products', gateway);
    const grouped = withGroups.find((row) => row.content['groupCode'] !== null);
    expect(grouped?.content['groupName']).toEqual(expect.any(String));

    const base = gateway.describe();
    const noGroups: MirrorGateway = {
      describe: (): GatewayDescription => ({
        ...base,
        capabilities: { ...base.capabilities, reads: { ...base.capabilities.reads, productGroups: 'not_implemented' } },
      }),
      readSellers: (o) => gateway.readSellers(o),
      readDirectoryUsers: (o) => gateway.readDirectoryUsers(o),
      readCarriers: (o) => gateway.readCarriers(o),
      readCities: (o) => gateway.readCities(o),
      readNeighborhoods: (o) => gateway.readNeighborhoods(o),
      readStreets: (o) => gateway.readStreets(o),
      readPostalCodes: (o) => gateway.readPostalCodes(o),
      readForceConfig: (o) => gateway.readForceConfig(o),
      readForceDiscountLimits: (o) => gateway.readForceDiscountLimits(o),
      readSellerGoals: (o) => gateway.readSellerGoals(o),
      readPositivationOrders: (o) => gateway.readPositivationOrders(o),
      readSaleOrderTotals: (o) => gateway.readSaleOrderTotals(o),
      readManagementInvoiced: (o) => gateway.readManagementInvoiced(o),
      readManagementOrders: (o) => gateway.readManagementOrders(o),
      readManagementProducts: (o) => gateway.readManagementProducts(o),
      readManagementSellers: (o) => gateway.readManagementSellers(o),
      readManagementPurchases: (o) => gateway.readManagementPurchases(o),
      readManagementCustomerProducts: (o) => gateway.readManagementCustomerProducts(o),
      readManagementCommission: (o) => gateway.readManagementCommission(o),
      readManagementCommissionBilling: (o) => gateway.readManagementCommissionBilling(o),
      readManagementOpenCommission: (o) => gateway.readManagementOpenCommission(o),
      readManagementCommissionRules: (o) => gateway.readManagementCommissionRules(o),
      readManagementItemSales: (o) => gateway.readManagementItemSales(o),
      readOwnerStock: (o) => gateway.readOwnerStock(o),
      readOwnerSoldProducts: (o) => gateway.readOwnerSoldProducts(o),
      readOwnerOrderLines: (o) => gateway.readOwnerOrderLines(o),
      readOwnerExcludedItems: (o) => gateway.readOwnerExcludedItems(o),
      readManagementProductNames: (o) => gateway.readManagementProductNames(o),
      readExternalOrders: (o) => gateway.readExternalOrders(o),
      readExternalOrderItems: (o) => gateway.readExternalOrderItems(o),
      readIpiRates: (o) => gateway.readIpiRates(o),
      readOpenTitles: (o) => gateway.readOpenTitles(o),
      readSalesHistoryMonthly: (o) => gateway.readSalesHistoryMonthly(o),
      readSalesHistoryCustomerProduct: (o) => gateway.readSalesHistoryCustomerProduct(o),
      readCustomers: (o) => gateway.readCustomers(o),
      readProducts: (o) => gateway.readProducts(o),
      readProductGroups: (o) => gateway.readProductGroups(o),
      readPriceTables: (o) => gateway.readPriceTables(o),
      readPriceTableVersions: (o) => gateway.readPriceTableVersions(o),
      readListPrices: (o) => gateway.readListPrices(o),
      readConfiguration: (o) => gateway.readConfiguration(o),
      readConfigurationFacts: (o) => gateway.readConfigurationFacts(o),
    };
    const warnings: string[] = [];
    const rows: MirrorRow[] = [];
    for await (const batch of MIRROR_SPECS.products.read({
      gateway: noGroups,
      description: noGroups.describe(),
      warn: (message) => warnings.push(message),
    })) {
      rows.push(...batch);
    }
    expect(rows.every((row) => row.content['groupName'] === null)).toBe(true);
    expect(rows.some((row) => row.content['groupCode'] !== null)).toBe(true);
    expect(warnings).toHaveLength(1);
  });

  it('gives the sync no way to write to Sankhya (SNK-4, SNK-6): read port only, no write or outbox reference', () => {
    const syncDir = fileURLToPath(new URL('../../src/sync/', import.meta.url));
    const files = [
      ...readdirSync(syncDir).map((name) => join(syncDir, name)),
      fileURLToPath(new URL('../../src/worker/jobs/mirror-sync.job.ts', import.meta.url)),
      fileURLToPath(new URL('../../src/sync-once.ts', import.meta.url)),
    ];
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
        .join('\n');
      expect(text, file).not.toMatch(/submitOrder|SankhyaWritePort|SankhyaGateway\b|integrationOutbox|integration_outbox/);
    }
  });
});

describe('failure classification for sync_state', () => {
  it('uses the Sankhya taxonomy and the retry flag of the gateway error', () => {
    const kinds = ['unavailable', 'rate_limit', 'temporary', 'auth', 'validation', 'permanent'] as const;
    for (const kind of kinds) {
      const failure = describeSyncFailure(new SankhyaGatewayError(kind, { code: 'x_1', message: 'clean message' }));
      expect(failure.errorClass).toBe(kind);
      expect(failure.retry).toBe(kind === 'unavailable' || kind === 'rate_limit' || kind === 'temporary');
      expect(failure.message).toBe('x_1: clean message');
    }
  });

  it('maps job errors and transient infrastructure errors', () => {
    expect(describeSyncFailure(new TransientJobError('down'))).toMatchObject({ errorClass: 'temporary', retry: true });
    expect(describeSyncFailure(new PermanentJobError('bad'))).toMatchObject({ errorClass: 'permanent', retry: false });
    expect(describeSyncFailure(Object.assign(new Error('boom'), { code: 'ECONNRESET' }))).toMatchObject({
      errorClass: 'temporary',
      retry: true,
    });
  });

  it('never stores the message of an unknown error (it can echo SQL text or personal data)', () => {
    const failure = describeSyncFailure(
      Object.assign(new Error('duplicate key value violates unique constraint (jose@example.com)'), { code: '23505' }),
    );
    expect(failure).toMatchObject({ errorClass: 'unclassified', errorCode: '23505', retry: false });
    expect(failure.message).not.toContain('jose@example.com');
    expect(failure.message.length).toBeLessThanOrEqual(500);
  });
});

describe('schedules, queues and locks', () => {
  it('schedules every entity from the settings, and none when disabled', () => {
    const settings = {
      SYNC_MIRROR_ENABLED: true,
      SYNC_CRON_SELLERS: '1 * * * *',
      SYNC_CRON_CUSTOMERS: '2 * * * *',
      SYNC_CRON_PRODUCTS: '3 * * * *',
      SYNC_CRON_PRICES: '4 * * * *',
    };
    expect(mirrorSchedulesFromSettings(settings)).toEqual({
      sellers: '1 * * * *',
      directoryUsers: '1 * * * *',
      carriers: '2 * * * *',
      ipiRates: '4 * * * *',
      openTitles: '*/30 * * * *',
      customers: '2 * * * *',
      products: '3 * * * *',
      productGroups: '3 * * * *',
      priceTables: '4 * * * *',
      priceTableVersions: '4 * * * *',
      listPrices: '4 * * * *',
      // Sales history has no schedule until its TOPs are configured (CFG-3).
      salesHistoryMonthly: null,
      salesHistoryCustomerProduct: null,
      // The address registry moves on its own slow default cycle.
      cities: '20 */6 * * *',
      neighborhoods: '20 */6 * * *',
      streets: '20 */6 * * *',
      postalCodes: '20 */6 * * *',
      sellerGoals: '*/5 * * * *',
      positivationOrders: '*/5 * * * *',
    saleOrderTotals: '*/5 * * * *',
      managementInvoiced: '*/15 * * * *',
      managementOrders: '*/15 * * * *',
      managementProducts: '40 * * * *',
      managementSellers: '40 * * * *',
      managementPurchases: '7 * * * *',
      managementCustomerProducts: '23 8,15,23 * * *',
      managementCommission: '52 9,14,19 * * *',
      managementItemSales: '8,23,38,53 * * * *',
      ownerStock: '12,42 * * * *',
      ownerSoldProducts: '18 * * * *',
      ownerOrderLines: '18 * * * *',
      ownerExcludedItems: '18 * * * *',
    });
    expect(Object.values(mirrorSchedulesFromSettings({ ...settings, SYNC_MIRROR_ENABLED: false })).every((cron) => cron === null)).toBe(
      true,
    );
  });

  it('schedules the sales-history entities daily by default once configured, on their own knob, and never with the mirror off', () => {
    const settings = { SYNC_MIRROR_ENABLED: true, SYNC_CRON_SELLERS: '1 * * * *', SYNC_CRON_CUSTOMERS: '2 * * * *', SYNC_CRON_PRODUCTS: '3 * * * *', SYNC_CRON_PRICES: '4 * * * *' };
    const configured = mirrorSchedulesFromSettings({ ...settings, SALES_HISTORY_CONFIGURED: true });
    expect(configured.salesHistoryMonthly).toBe(DEFAULT_MIRROR_CRONS.salesHistory);
    expect(configured.salesHistoryCustomerProduct).toBe(DEFAULT_MIRROR_CRONS.salesHistory);
    expect(mirrorSchedulesFromSettings({ ...settings, SALES_HISTORY_CONFIGURED: true, SYNC_CRON_SALES_HISTORY: '5 4 * * *' }).salesHistoryMonthly).toBe('5 4 * * *');
    expect(mirrorSchedulesFromSettings({ ...settings, SYNC_MIRROR_ENABLED: false, SALES_HISTORY_CONFIGURED: true }).salesHistoryMonthly).toBeNull();
  });

  it('the login-directory schedule runs ONLY sellers + directoryUsers, even with the full mirror off', () => {
    const settings = {
      SYNC_MIRROR_ENABLED: false,
      SYNC_CRON_SELLERS: '1 * * * *',
      SYNC_CRON_CUSTOMERS: '2 * * * *',
      SYNC_CRON_PRODUCTS: '3 * * * *',
      SYNC_CRON_PRICES: '4 * * * *',
      AUTH_DIRECTORY_SYNC_ENABLED: true,
      AUTH_DIRECTORY_SYNC_CRON: '*/15 * * * *',
    };
    const schedules = mirrorSchedulesFromSettings(settings);
    expect(Object.entries(schedules).filter(([, cron]) => cron !== null).map(([entity]) => entity).sort()).toEqual(['directoryUsers', 'sellers']);
    expect(schedules.sellers).toBe('*/15 * * * *');
    expect(schedules.directoryUsers).toBe('*/15 * * * *');
    expect(startupSyncEntities(settings)).toEqual(['sellers', 'directoryUsers']);
  });

  it('schedules nothing and runs no startup sync when the login directory sync is off', () => {
    const settings = { SYNC_MIRROR_ENABLED: false, SYNC_CRON_SELLERS: '1 * * * *', SYNC_CRON_CUSTOMERS: '2 * * * *', SYNC_CRON_PRODUCTS: '3 * * * *', SYNC_CRON_PRICES: '4 * * * *' };
    expect(Object.values(mirrorSchedulesFromSettings(settings)).every((cron) => cron === null)).toBe(true);
    expect(startupSyncEntities(settings)).toEqual([]);
  });

  it('has valid 5-field default crons', () => {
    for (const cron of Object.values(DEFAULT_MIRROR_CRONS)) expect(cron).toMatch(/^\S+(\s+\S+){4}$/);
  });

  it('registers one dead-lettered, retrying queue per mirror entity, valid for pg-boss names', () => {
    for (const entity of MIRROR_ENTITIES) {
      const spec = QUEUE_REGISTRY.find((candidate) => candidate.name === mirrorQueueName(entity));
      expect(spec, entity).toBeDefined();
      expect(spec?.name).toMatch(/^[\w.\-/]+$/);
      expect(spec?.options.deadLetter).toBe(QUEUE_NAMES.deadLetter);
      expect(spec?.options.retryLimit).toBeGreaterThan(0);
      expect(spec?.options.retryBackoff).toBe(true);
    }
  });

  it('gives every entity its own advisory-lock object id', () => {
    const ids = MIRROR_ENTITIES.map(mirrorLockObjectId);
    expect(new Set(ids).size).toBe(MIRROR_ENTITIES.length);
    expect(ids.every((id) => id > 0)).toBe(true);
  });
});
