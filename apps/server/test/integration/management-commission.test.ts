import { auditLog, erpPanelCommission, erpPanelCommissionBilling, erpPanelInvoicedWeek, erpPanelSeller, syncState } from '@salesforce/db';
import { ManagementCommissionSchema } from '@salesforce/contracts';
import { eq } from 'drizzle-orm';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_PASSWORD, createTestAccount } from '../helpers/auth.js';
import { loginCookie, startAuthApp } from '../helpers/auth-app.js';
import { startCommercialApp, type CommercialApp, type Who } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/** Tab "Comissão": manager only, its sums, the audited export and no leak elsewhere. Synthetic values; clock 2026-09-21. */
const PATHS = ['/management/commission', '/management/commission.xlsx'] as const;
/** Values that exist ONLY in the commission tables: any appearance elsewhere is a leak. */
const MARKERS = ['731973', '613379'];

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

const get = (who: Who, url: string) => ctx.call(who, 'GET', url);

async function seed(): Promise<void> {
  const db = ctx.database.handle.db;
  const syncedAt = ctx.clock.fn();
  await db.insert(erpPanelSeller).values([
    { sellerCode: 103, nickname: 'ZULMIRA', userName: null, supervisorCode: 101, supervisorName: 'CHEFE', regionName: 'SUL', groupCode: 2, groupName: 'GRUPO', syncedAt },
    { sellerCode: 107, nickname: 'ANTONIO', userName: null, supervisorCode: null, supervisorName: null, regionName: null, groupCode: null, groupName: null, syncedAt },
  ]);
  await db.insert(erpPanelInvoicedWeek).values([
    { sellerCode: 103, month: '2026-09-01', weekStart: '2026-09-07', invoiced: '4000.10', invoicedFromEarlier: '0.00', syncedAt },
    { sellerCode: 103, month: '2026-09-01', weekStart: '2026-09-14', invoiced: '500.20', invoicedFromEarlier: '0.00', syncedAt },
  ]);
  const item = { sellerCode: 103, month: '2026-09-01', promo: false, discountFrom: '0.00', syncedAt };
  await db.insert(erpPanelCommission).values([
    { ...item, ratePercent: '3.00', discountFrom: '10.10', discountTo: '12.00', base: '1000.00', discountWeight: '11000.0000', commission: '30.00' },
    { ...item, ratePercent: '10.00', discountTo: '5.00', base: '3000.00', discountWeight: '6000.0000', commission: '731973.11' },
    { ...item, ratePercent: '3.00', promo: true, discountTo: '20.00', base: '500.00', discountWeight: '10000.0000', commission: '15.00' },
    { ...item, sellerCode: 107, ratePercent: '5.00', discountTo: '0.00', base: '-100.00', discountWeight: '0.0000', commission: '-5.00' },
    { ...item, month: '2026-08-01', ratePercent: '5.00', discountTo: '0.00', base: '10.00', discountWeight: '0.0000', commission: '0.50' },
  ]);
  await db.insert(erpPanelCommissionBilling).values({ sellerCode: 103, month: '2026-09-01', commission: '613379.00', syncedAt });
}

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  await seed();
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

describe('management commission', () => {
  it('refuses seller and admin on JSON and spreadsheet', async () => {
    for (const path of PATHS) {
      for (const who of ['seller1', 'seller2', 'admin'] as const) {
        const response = await get(who, path);
        expect(response.status, `${who} ${path}`).toBe(403);
        for (const marker of MARKERS) expect(response.response.body).not.toContain(marker);
      }
    }
  });

  it('refuses a manager outside the login list', async () => {
    const closers: (() => Promise<unknown>)[] = [];
    try {
      const app = await startAuthApp(postgres, closers, { managementPanelLogins: ['sup'] });
      const cookies: string[] = [];
      for (const username of ['sup', 'outro.gerente']) {
        await createTestAccount(app.database.handle, { username, role: 'manager' }, app.clock.fn);
        cookies.push(await loginCookie(app, username, TEST_PASSWORD));
      }
      const [listed, other] = cookies as [string, string];
      for (const path of PATHS) {
        const call = (cookie: string) => app.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
        expect((await call(listed)).statusCode, path).toBe(200);
        expect((await call(other)).statusCode, path).toBe(403);
      }
    } finally {
      for (const close of closers.reverse()) await close();
    }
  });

  it('shows no number while the commission was never read', async () => {
    const { status, body } = await get('manager', '/management/commission');
    expect(status).toBe(200);
    expect(body).toMatchObject({ month: '2026-09', syncedAt: null, sellers: [], total: { payable: '0.00' } });
  });

  it('serves the sums of the month, alphabetical', async () => {
    const syncedAt = ctx.clock.fn();
    await ctx.database.handle.db
      .insert(syncState)
      .values({ entity: 'managementCommission', status: 'succeeded', lastSuccessAt: syncedAt, lastAttemptAt: syncedAt, rowCount: 1 });
    const { status, body } = await get('manager', '/management/commission');
    expect(status).toBe(200);
    expect(ManagementCommissionSchema.safeParse(body).success).toBe(true);
    expect(body.syncedAt).toBe(syncedAt.toISOString());
    expect(body.sellers.map((s: { name: string }) => s.name)).toEqual(['Antonio', 'Zulmira']);
    expect(body.sellers[0]).toMatchObject({ region: null, invoiced: '0.00', conventional: '-5.00', billing: '0.00', payable: '-5.00' });
    expect(body.sellers[1]).toMatchObject({
      sellerCode: 103,
      region: 'Sul',
      invoiced: '4500.30',
      conventional: '732003.11',
      promo: '15.00',
      billing: '613379.00',
      payable: '1345397.11',
      averageDiscountPercent: '6.0',
      promoBase: '500.00',
      // No mirrored rule here: there is no registered band to name, and nothing open to forecast.
      bands: [],
      forecast: '1345397.11',
    });
    expect(body.total).toEqual({ invoiced: '4500.30', conventional: '731998.11', promo: '15.00', billing: '613379.00', payable: '1345392.11', forecast: '1345392.11' });
  });

  it('filters by group and refuses an unavailable month', async () => {
    const { body } = await get('manager', '/management/commission?group=2');
    expect(body.sellers.map((s: { sellerCode: number }) => s.sellerCode)).toEqual([103]);
    expect(body.total.payable).toBe('1345397.11');
    expect(body.groupOptions).toEqual([{ code: 2, name: 'Grupo' }]);
    expect((await get('manager', '/management/commission?month=2020-01')).status).toBe(400);
  });

  it('exports a spreadsheet and audits it without content', async () => {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/v1/management/commission.xlsx', headers: { cookie: ctx.cookies.manager } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe('attachment; filename="gestao-comissao-2026-09.xlsx"');
    expect(response.headers['cache-control']).toBe('no-store');
    const [sheet] = (await readXlsxFile(response.rawPayload)) as { data: unknown[][] }[];
    expect(sheet?.data[0]).toEqual(['Representante', 'Região', 'Faturado', 'Desconto médio', 'Convencional', 'Promo', 'Faturamento', 'A pagar', 'Previsto']);
    expect(sheet?.data.slice(1).map((row) => row[0])).toEqual(['Geral', 'Antonio', 'Zulmira']);
    expect(sheet?.data[3]?.[7]).toBe(1345397.11);
    const rows = await ctx.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'data.exported'));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).toContain('management_commission');
    for (const marker of MARKERS) expect(JSON.stringify(rows[0])).not.toContain(marker);
  });

  it('keeps a seller with commission outside the Force listed, blank, out of the totals and the export', async () => {
    expect((await ctx.call('manager', 'PUT', '/force-config/commission-outside-sellers', { sellerCodes: [103] })).status).toBe(200);
    try {
      const { body } = await get('manager', '/management/commission');
      expect(ManagementCommissionSchema.safeParse(body).success).toBe(true);
      const outside = body.sellers.find((s: { sellerCode: number }) => s.sellerCode === 103);
      expect(outside).toMatchObject({
        outsideForce: true,
        invoiced: '4500.30',
        averageDiscountPercent: '6.0',
        conventional: null,
        promo: null,
        billing: null,
        payable: null,
        forecast: null,
        bands: [],
      });
      expect(body.sellers.find((s: { sellerCode: number }) => s.sellerCode === 107)).toMatchObject({ outsideForce: false, conventional: '-5.00' });
      expect(body.total).toEqual({ invoiced: '4500.30', conventional: '-5.00', promo: '0.00', billing: '0.00', payable: '-5.00', forecast: '-5.00' });

      const detail = await get('manager', '/management/detail?card=commissionConventional');
      expect(detail.status).toBe(200);
      expect(JSON.stringify(detail.body)).not.toContain('731973');

      const response = await ctx.app.inject({ method: 'GET', url: '/api/v1/management/commission.xlsx', headers: { cookie: ctx.cookies.manager } });
      const [sheet] = (await readXlsxFile(response.rawPayload)) as { data: unknown[][] }[];
      const row = sheet?.data.find((r) => r[0] === 'Zulmira');
      expect(row?.[2]).toBe(4500.3);
      expect(row?.slice(4).every((cell) => cell === null)).toBe(true);
    } finally {
      await ctx.call('manager', 'PUT', '/force-config/commission-outside-sellers', { sellerCodes: [] });
    }
  });

  it('puts no commission in any response a device reads, nor in the seller portfolio', async () => {
    const paths = [
      '/auth/session', '/goals', '/orders', '/dashboard', '/customers', '/products', '/product-groups',
      '/sync/status', '/app-config', '/notifications', '/tasks', '/portfolio/mine', '/management/month',
    ];
    for (const who of ['seller1', 'manager'] as const) {
      for (const path of paths) {
        const response = await get(who, path);
        expect(response.status, `${who} ${path}`).not.toBe(500);
        expect(response.response.body, `${who} ${path}`).not.toMatch(/commission|comiss/i);
        for (const marker of MARKERS) expect(response.response.body, `${who} ${path}`).not.toContain(marker);
      }
    }
  });
});
