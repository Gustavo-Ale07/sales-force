import {
  auditLog,
  erpCity,
  erpCustomer,
  erpPanelCustomerProductMonth,
  erpPanelDocument,
  erpPanelSeller,
} from '@salesforce/db';
import { ManagementRegionsSchema, type ManagementRegions } from '@salesforce/contracts';
import { eq } from 'drizzle-orm';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_PASSWORD, createTestAccount } from '../helpers/auth.js';
import { loginCookie, startAuthApp } from '../helpers/auth-app.js';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/** "Regiões" of the management panel. The test clock is 2026-09-21. All values are synthetic. */
const PATHS = ['/management/regions', '/management/regions.xlsx'] as const;

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

async function seed(): Promise<void> {
  const db = ctx.database.handle.db;
  const syncedAt = ctx.clock.fn();
  const mirror = { contentHash: 'x', syncedAt };
  await db.insert(erpCity).values([
    { code: 9001, name: 'RIO BRANCO', uf: 'AC', ibge: '1200401', ...mirror },
    { code: 9002, name: 'XAPURI', uf: 'AC', ibge: '1200708', ...mirror },
  ]);
  const customer = (code: number, state: string, city: string | null, neighborhood: string | null, sellerCode: number) => ({
    code,
    name: `MARCADOR ${code}`,
    state,
    city,
    neighborhood,
    sellerCode,
    active: true,
    isCustomer: true,
    ...mirror,
  });
  await db.insert(erpCustomer).values([
    customer(9001, 'AC', 'RIO BRANCO', 'CENTRO', 103),
    customer(9002, 'AC', 'Rio Branco ', 'Centro', 107),
    customer(9003, 'AC', 'RIO BRANCO', null, 103),
    customer(9004, 'AC', 'RIO BRANCO', 'BOSQUE', 103),
    customer(9005, 'BA', 'SALVADOR', 'BARRA', 107),
  ]);
  await db.insert(erpPanelSeller).values([
    { sellerCode: 103, nickname: 'ZULMIRA', userName: null, supervisorCode: null, supervisorName: null, regionName: 'ACRE', groupCode: 2, groupName: 'GRUPO A', syncedAt },
    { sellerCode: 107, nickname: 'ANTONIO', userName: null, supervisorCode: null, supervisorName: null, regionName: null, groupCode: null, groupName: null, syncedAt },
  ]);
  let nunota = 0;
  // Two invoices per customer, adding up to the amount.
  const purchase = (customerCode: number, amount: string, month = '2026-09-01') =>
    [(Number(amount) - 10).toFixed(2), '10.00'].map((part) => {
      nunota += 1;
      return { kind: 'invoice', nunota, number: nunota, sellerCode: 103, customerCode, date: month, month, weekStart: month, amount: part, orderNunota: null, fromEarlier: false, billedMonth: null, syncedAt };
    });
  await db.insert(erpPanelDocument).values([
    ...purchase(9001, '600.00'),
    ...purchase(9002, '200.00'),
    ...purchase(9003, '100.00'),
    ...purchase(9005, '100.00'),
    // Not in the customer mirror: counts in the country only.
    ...purchase(999_999, '50.00'),
    ...purchase(9004, '7777.00', '2026-08-01'),
  ]);
  const line = (customerCode: number, productCode: number, amount: string) => ({ month: '2026-09-01', customerCode, productCode, amount, syncedAt });
  await db.insert(erpPanelCustomerProductMonth).values([line(9001, 999_999, '600.00'), line(9002, 999_999, '100.00'), line(9005, 999_998, '100.00')]);
}

async function regions(query = ''): Promise<ManagementRegions> {
  const { status, body } = await ctx.call('manager', 'GET', `/management/regions${query}`);
  expect(status, query).toBe(200);
  expect(ManagementRegionsSchema.safeParse(body).success, query).toBe(true);
  return body as ManagementRegions;
}

const cents = (values: readonly { value: string }[]) => values.reduce((sum, item) => sum + Math.round(Number(item.value) * 100), 0);

describe('access', () => {
  it('refuses seller and admin', async () => {
    for (const path of PATHS) {
      for (const who of ['seller1', 'admin'] as const) expect((await ctx.call(who, 'GET', path)).status, `${who} ${path}`).toBe(403);
    }
  });

  it('refuses a manager outside the login list', async () => {
    const closers: (() => Promise<unknown>)[] = [];
    try {
      const app = await startAuthApp(postgres, closers, { managementPanelLogins: ['sup'] });
      await createTestAccount(app.database.handle, { username: 'outro.gerente', role: 'manager' }, app.clock.fn);
      const cookie = await loginCookie(app, 'outro.gerente', TEST_PASSWORD);
      for (const path of PATHS) {
        expect((await app.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } })).statusCode, path).toBe(403);
      }
    } finally {
      for (const close of closers.reverse()) await close();
    }
  });

  it('shows no number while the invoices were never read', async () => {
    expect(await regions()).toMatchObject({ syncedAt: null, value: '0.00', products: [], sellers: [] });
  });
});

describe('drill-down', () => {
  beforeAll(seed);

  it('adds up at every level', async () => {
    const country = await regions();
    expect(country).toMatchObject({ month: '2026-09', level: 'country', value: '1050.00' });
    expect(cents(country.areas)).toBe(105_000);
    expect(cents(country.macroRegions)).toBe(105_000);
    expect(country.areas[0]).toMatchObject({ key: 'AC', value: '900.00', share: '85.7' });
    expect(country.areas.find((a) => a.key === '')).toMatchObject({ name: 'Sem estado', value: '50.00' });

    const state = await regions('?uf=AC');
    expect(state).toMatchObject({ level: 'state', value: '900.00', share: '85.7' });
    expect(state.areas.map((a) => [a.name, a.ibge, a.value])).toEqual([
      ['Rio Branco', '1200401', '900.00'],
      ['Xapuri', '1200708', '0.00'],
    ]);
    expect(state.sellers).toEqual([
      { sellerCode: 103, name: 'Zulmira', region: 'Acre' },
      { sellerCode: 107, name: 'Antonio', region: null },
    ]);

    const city = await regions('?uf=AC&city=Rio%20Branco');
    expect(city).toMatchObject({ level: 'city', value: '900.00', share: '100.0' });
    expect(city.areas.map((a) => [a.name, a.value])).toEqual([
      ['Centro', '800.00'],
      ['Sem bairro', '100.00'],
      ['Bosque', '0.00'],
    ]);
    expect(cents(city.areas)).toBe(90_000);

    const neighborhood = await regions('?uf=AC&city=Rio%20Branco&neighborhood=Centro');
    expect(neighborhood).toMatchObject({ level: 'neighborhood', value: '800.00', share: '88.9' });
    expect(cents(neighborhood.customers)).toBe(80_000);
    expect(neighborhood.customers[0]).toEqual({ customerCode: 9001, name: 'Marcador 9001', orders: 2, value: '600.00' });
    expect(neighborhood.products).toEqual([{ productCode: 999_999, name: '999999', value: '700.00', share: '87.5' }]);
  });

  it('filters by the portfolio seller of the customer', async () => {
    const filtered = await regions('?group=2');
    expect(filtered.value).toBe('700.00');
    expect(filtered.groupOptions).toEqual([{ code: 2, name: 'Grupo a' }]);
  });

  it('refuses a city without its state and a month outside the selectable ones', async () => {
    expect((await ctx.call('manager', 'GET', '/management/regions?city=Rio')).status).toBe(400);
    expect((await ctx.call('manager', 'GET', '/management/regions?uf=AC&neighborhood=Centro')).status).toBe(400);
    expect((await ctx.call('manager', 'GET', '/management/regions?month=2020-01')).status).toBe(400);
  });

  it('exports the open level and audits it without content', async () => {
    const sheetOf = async (query: string) => {
      const response = await ctx.app.inject({ method: 'GET', url: `/api/v1/management/regions.xlsx${query}`, headers: { cookie: ctx.cookies.manager } });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-disposition']).toBe('attachment; filename="gestao-regioes-2026-09.xlsx"');
      expect(response.headers['cache-control']).toBe('no-store');
      const [sheet] = (await readXlsxFile(response.rawPayload)) as { data: unknown[][] }[];
      return sheet?.data;
    };
    expect(await sheetOf('?uf=AC')).toEqual([
      ['Cidade', 'Faturado', 'Participação'],
      ['Acre', 900, 85.7],
      ['Rio Branco', 900, 100],
    ]);
    expect(await sheetOf('?uf=AC&city=Rio%20Branco&neighborhood=Centro')).toEqual([
      ['Cliente', 'Pedidos', 'Faturado'],
      ['Centro', 4, 800],
      ['Marcador 9001', 2, 600],
      ['Marcador 9002', 2, 200],
    ]);
    const rows = await ctx.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'data.exported'));
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).toContain('management_regions');
    expect(JSON.stringify(rows)).not.toContain('Marcador');
  });
});
