import { ConfigurationResponseSchema, OrderEntryConfigurationSchema } from '@salesforce/contracts';
import { DEMO_CONFIGURATION } from '@salesforce/sankhya';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InstallationConfigurationRepository } from '../../src/configuration/configuration.repository.js';
import { createTestAccount, TEST_PASSWORD } from '../helpers/auth.js';
import { loginCookie, startAuthApp, type AuthApp } from '../helpers/auth-app.js';
import { createMigratedDatabase, startPostgres, type MigratedDatabase, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/**
 * `GET /order-entry/configuration` (getOrderEntryConfiguration): the minimal slice the "Novo pedido"
 * screen reads, open to seller/manager/admin — unlike `GET /configuration` (admin-only, kept as a
 * regression guard here). The actual security property under test is the response SHAPE: it must
 * never leak syncStates/gateway/integration or any customers/pricing/financial/features key.
 */

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
});

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const DATASET = { environment: 'sandbox', datasetId: 'plac-sandbox-real-1' } as const;

async function setupApp(dataset: typeof DATASET | null = null): Promise<{ ctx: AuthApp; database: MigratedDatabase }> {
  const database = await createMigratedDatabase(postgres);
  opened.push(() => database.handle.close());
  const repository = new InstallationConfigurationRepository(database.handle.db);
  await repository.saveSnapshot(DEMO_CONFIGURATION, new Date('2026-09-18T00:00:00.000Z'));
  const ctx = await startAuthApp(postgres, opened, { database, dataset });
  return { ctx, database };
}

const ORDER_ENTRY_URL = '/api/v1/order-entry/configuration';
const CONFIGURATION_URL = '/api/v1/configuration';

describe('GET /api/v1/order-entry/configuration (getOrderEntryConfiguration)', () => {
  it.each(['seller', 'manager', 'admin'] as const)(
    'gives a signed-in %s exactly the order-entry slice, nothing more',
    async (role) => {
      const { ctx } = await setupApp(DATASET);
      await createTestAccount(ctx.database.handle, { username: `oe-${role}@example.test`, role });
      const cookie = await loginCookie(ctx, `oe-${role}@example.test`, TEST_PASSWORD);

      const response = await ctx.app.inject({ method: 'GET', url: ORDER_ENTRY_URL, headers: { cookie } });
      expect(response.statusCode).toBe(200);

      const body: unknown = response.json();
      const parsed = OrderEntryConfigurationSchema.parse(body);
      expect(parsed).toEqual({
        dataset: { environment: 'sandbox', datasetId: 'plac-sandbox-real-1' },
        general: { enabled: true, erpSubmissionEnabled: false, clientCreationEnabled: false, clientEditEnabled: false },
        sales: {
          defaultNegotiationTypeCode: 2,
          negotiationTypes: [
            { code: 2, label: 'À vista (demonstração)' },
            { code: 3, label: '28 dias (demonstração)' },
          ],
          orderBehavior: { allowDraftWithoutPrice: false },
          discountAuthorityMode: 'erp',
          orderTops: {
            defaultTopCode: 9000,
            quotationTopCode: 9001,
            eligibleTopCodes: [9000, 9001],
            quoteTopCodes: [],
            options: [
              { code: 9000, name: 'Tipo de operação', isQuote: false },
              { code: 9001, name: 'Tipo de operação', isQuote: true },
            ],
            newDocumentTopCode: 9001,
          },
        },
        products: { productWithoutPrice: { orderable: false } },
      });

      // The actual security property: no admin/integration-scoped key ever leaks into this payload.
      expect(Object.keys(body as Record<string, unknown>).sort()).toEqual(['dataset', 'general', 'products', 'sales']);
      const asRecord = body as Record<string, unknown>;
      expect(asRecord).not.toHaveProperty('syncStates');
      expect(asRecord).not.toHaveProperty('gateway');
      expect(asRecord).not.toHaveProperty('integration');
      expect(asRecord).not.toHaveProperty('contentHash');
      expect(asRecord['sales']).not.toHaveProperty('orderTopCode');
      expect(asRecord['sales']).not.toHaveProperty('quotationTopCode');
      expect(asRecord['sales']).not.toHaveProperty('confirmationBehavior');
      expect(Object.keys(asRecord)).not.toContain('customers');
      expect(Object.keys(asRecord)).not.toContain('pricing');
      expect(Object.keys(asRecord)).not.toContain('financial');
      expect(Object.keys(asRecord)).not.toContain('features');
      expect(Object.keys(asRecord)).not.toContain('source');
      expect(Object.keys(asRecord)).not.toContain('schemaVersion');
    },
  );

  it('CFG-7 (D6): the seller slice has no secret, cost or margin key at any depth, and answers 200 (no 403) on this path', async () => {
    const { ctx } = await setupApp(DATASET);
    await createTestAccount(ctx.database.handle, { username: 'oe-deep@example.test', role: 'seller' });
    const cookie = await loginCookie(ctx, 'oe-deep@example.test', TEST_PASSWORD);
    const response = await ctx.app.inject({ method: 'GET', url: ORDER_ENTRY_URL, headers: { cookie } });
    expect(response.statusCode).toBe(200);
    const keys: string[] = [];
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value !== null && typeof value === 'object') {
        for (const [key, inner] of Object.entries(value)) {
          keys.push(key);
          walk(inner);
        }
      }
    };
    walk(response.json());
    const forbidden = /cost|custo|margin|margem|secret|segredo|token|password|senha|credential|apikey/i;
    expect(keys.filter((key) => forbidden.test(key))).toEqual([]);
    expect(response.body).not.toMatch(forbidden);
  });

  it('returns dataset null when the installation declares no identity', async () => {
    const { ctx } = await setupApp(null);
    await createTestAccount(ctx.database.handle, { username: 'oe-null@example.test', role: 'seller' });
    const cookie = await loginCookie(ctx, 'oe-null@example.test', TEST_PASSWORD);
    const response = await ctx.app.inject({ method: 'GET', url: ORDER_ENTRY_URL, headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect((response.json() as Record<string, unknown>)['dataset']).toBeNull();
  });

  it('is 401 without a session', async () => {
    const { ctx } = await setupApp();
    const response = await ctx.app.inject({ method: 'GET', url: ORDER_ENTRY_URL });
    expect(response.statusCode).toBe(401);
  });
});

describe('GET /api/v1/configuration stays admin-only (regression guard)', () => {
  it.each(['seller', 'manager'] as const)('is still 403 for %s', async (role) => {
    const { ctx } = await setupApp();
    await createTestAccount(ctx.database.handle, { username: `cfg-${role}@example.test`, role });
    const cookie = await loginCookie(ctx, `cfg-${role}@example.test`, TEST_PASSWORD);

    const response = await ctx.app.inject({ method: 'GET', url: CONFIGURATION_URL, headers: { cookie } });
    expect(response.statusCode).toBe(403);
  });

  it('is still 200 for admin, with the full admin payload', async () => {
    const { ctx } = await setupApp();
    await createTestAccount(ctx.database.handle, { username: 'cfg-admin@example.test', role: 'admin' });
    const cookie = await loginCookie(ctx, 'cfg-admin@example.test', TEST_PASSWORD);

    const response = await ctx.app.inject({ method: 'GET', url: CONFIGURATION_URL, headers: { cookie } });
    expect(response.statusCode).toBe(200);
    const parsed = ConfigurationResponseSchema.parse(response.json());
    expect(parsed.configuration.sales.negotiationTypes).toEqual([
      { code: 2, label: 'À vista (demonstração)' },
      { code: 3, label: '28 dias (demonstração)' },
    ]);
  });
});

describe('CFG-8 provenance visibility', () => {
  const sankhyaSnapshot = {
    ...DEMO_CONFIGURATION,
    source: {
      kind: 'sankhya' as const,
      version: 'sankhya-overlay:demo-base',
      syncedAt: '2026-10-30T12:00:00.000Z',
      base: { kind: 'bootstrap-file' as const, version: 'demo-base' },
    },
    provenance: {
      'customers.historyDays': { table: 'AD_TVDYCFGFRC', column: 'DIASCONSULTAVENDAS', readAt: '2026-10-30T12:00:00.000Z' },
      'pricing.fallbackStrategy': { source: 'base' as const },
    },
  };

  async function setupSankhyaApp(): Promise<AuthApp> {
    const database = await createMigratedDatabase(postgres);
    opened.push(() => database.handle.close());
    await new InstallationConfigurationRepository(database.handle.db).saveSnapshot(sankhyaSnapshot, new Date('2026-10-30T12:00:00.000Z'));
    return startAuthApp(postgres, opened, { database, dataset: null });
  }

  it('GET /configuration serves source.kind, source.base and provenance to the admin', async () => {
    const ctx = await setupSankhyaApp();
    await createTestAccount(ctx.database.handle, { username: 'prov-admin@example.test', role: 'admin' });
    const cookie = await loginCookie(ctx, 'prov-admin@example.test', TEST_PASSWORD);
    const response = await ctx.app.inject({ method: 'GET', url: CONFIGURATION_URL, headers: { cookie } });
    expect(response.statusCode).toBe(200);
    const parsed = ConfigurationResponseSchema.parse(response.json());
    expect(parsed.configuration.source.kind).toBe('sankhya');
    expect(parsed.configuration.source.base).toEqual({ kind: 'bootstrap-file', version: 'demo-base' });
    expect(parsed.configuration.provenance?.['customers.historyDays']).toMatchObject({ table: 'AD_TVDYCFGFRC' });
    expect(parsed.configuration.provenance?.['pricing.fallbackStrategy']).toEqual({ source: 'base' });
  });

  it.each(['seller', 'manager'] as const)('%s gets no provenance or source on any configuration path', async (role) => {
    const ctx = await setupSankhyaApp();
    await createTestAccount(ctx.database.handle, { username: `prov-${role}@example.test`, role });
    const cookie = await loginCookie(ctx, `prov-${role}@example.test`, TEST_PASSWORD);
    const slice = await ctx.app.inject({ method: 'GET', url: ORDER_ENTRY_URL, headers: { cookie } });
    expect(slice.statusCode).toBe(200);
    expect(slice.body).not.toMatch(/provenance|AD_TVDYCFGFRC|sankhya-overlay|bootstrap-file/);
    const full = await ctx.app.inject({ method: 'GET', url: CONFIGURATION_URL, headers: { cookie } });
    expect(full.statusCode).toBe(403);
    expect(full.body).not.toMatch(/provenance|AD_TVDYCFGFRC/);
  });
});
