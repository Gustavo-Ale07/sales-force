import {
  auditLog,
  erpPanelBalance,
  erpPanelBalanceOrder,
  erpPanelInvoicedWeek,
  erpPanelOrderBalance,
  erpPanelProductMonth,
  erpPanelSeller,
  erpSellerGoal,
  syncState,
} from '@salesforce/db';
import { ManagementMonthSchema, ManagementSellerDetailSchema } from '@salesforce/contracts';
import { eq } from 'drizzle-orm';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canUseManagementPanel } from '../../src/iam/management-access.js';
import { TEST_PASSWORD, createTestAccount } from '../helpers/auth.js';
import { loginCookie, startAuthApp, type AuthApp } from '../helpers/auth-app.js';
import { startCommercialApp, type CommercialApp, type Who } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/**
 * Management panel: manager only (optionally only the listed logins), its figures, the audited export, and proof that none of
 * its data reaches any other response. The test clock is 2026-09-21 (a Monday). All values are synthetic.
 */
const PATHS = ['/management/month', '/management/sellers/103', '/management/month.xlsx'] as const;
/** Values that exist ONLY in the panel tables: any appearance elsewhere is a leak. */
const MARKERS = ['918273', 'MARCADOR', 'Marcador'];

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

async function seedPanel(app: Pick<AuthApp, 'database' | 'clock'>): Promise<void> {
  const db = app.database.handle.db;
  const syncedAt = app.clock.fn();
  await db.insert(erpPanelSeller).values([
    { sellerCode: 103, nickname: 'APELIDO MARCADOR', userName: 'ZULMIRA DA MARCADOR', supervisorCode: 101, supervisorName: 'CHEFE MARCADOR', regionName: null, groupCode: 2, groupName: 'GRUPO MARCADOR', syncedAt },
    { sellerCode: 107, nickname: 'ANTONIO MARCADOR', userName: null, supervisorCode: null, supervisorName: null, regionName: 'SUL MARCADOR', groupCode: null, groupName: null, syncedAt },
  ]);
  await db.insert(erpPanelInvoicedWeek).values([
    { sellerCode: 103, month: '2026-09-01', weekStart: '2026-09-21', invoiced: '918273.00', invoicedFromEarlier: '273.00', syncedAt },
    { sellerCode: 103, month: '2026-08-01', weekStart: '2026-08-03', invoiced: '918273.00', invoicedFromEarlier: '0.00', syncedAt },
    { sellerCode: 107, month: '2026-09-01', weekStart: '2026-09-07', invoiced: '100.00', invoicedFromEarlier: '0.00', syncedAt },
  ]);
  await db.insert(erpPanelOrderBalance).values([
    { sellerCode: 103, orderMonth: '2020-01-01', billedMonth: null, amount: '918.27', syncedAt },
    { sellerCode: 103, orderMonth: '2026-08-01', billedMonth: '2026-09-01', amount: '5000.00', syncedAt },
  ]);
  await db.insert(erpPanelProductMonth).values([
    { sellerCode: 103, month: '2026-09-01', productCode: 999999, amount: '918273.00', syncedAt },
    { sellerCode: 103, month: '2026-08-01', productCode: 999999, amount: '1.00', syncedAt },
  ]);
  await db.insert(erpSellerGoal).values({ sellerCode: 103, month: '2026-09-01', revenueTarget: '1000000.00', quantityTarget: '0', goalScope: 'general', syncedAt });
  for (const entity of ['managementInvoiced', 'managementOrders', 'managementSellers']) {
    await db.insert(syncState).values({ entity, status: 'succeeded', lastSuccessAt: syncedAt, lastAttemptAt: syncedAt, rowCount: 1 });
  }
}

const get = (who: Who, url: string) => ctx.call(who, 'GET', url);

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

describe('access rule', () => {
  it('admits only managers, and only the listed logins when a list exists', () => {
    const manager = { role: 'manager', username: 'Sup' } as const;
    expect(canUseManagementPanel(manager, null)).toBe(true);
    expect(canUseManagementPanel(manager, ['sup'])).toBe(true);
    expect(canUseManagementPanel(manager, ['outro'])).toBe(false);
    expect(canUseManagementPanel(manager, [])).toBe(false);
    for (const role of ['admin', 'seller', 'technical', 'operations'] as const) {
      expect(canUseManagementPanel({ role, username: 'sup' }, null)).toBe(false);
      expect(canUseManagementPanel({ role, username: 'sup' }, ['sup'])).toBe(false);
    }
  });

  it('refuses seller and admin on all three routes', async () => {
    for (const path of PATHS) {
      for (const who of ['seller1', 'seller2', 'admin'] as const) {
        const response = await get(who, path);
        expect(response.status, `${who} ${path}`).toBe(403);
        for (const marker of MARKERS) expect(response.response.body).not.toContain(marker);
      }
    }
  });

  it('shows no number while the summary was never read', async () => {
    const response = await get('manager', '/management/month');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ month: '2026-09', syncedAt: null, sellers: [], referenceDate: '2026-09-21', weekStart: '2026-09-21' });
    expect((await get('manager', '/management/sellers/103')).status).toBe(404);
  });

  it('applies the login list to the routes and to the session hint', async () => {
    const closers: (() => Promise<unknown>)[] = [];
    try {
      const app = await startAuthApp(postgres, closers, { managementPanelLogins: ['sup'] });
      const cookies: string[] = [];
      for (const username of ['SUP', 'outro.gerente']) {
        await createTestAccount(app.database.handle, { username, role: 'manager' }, app.clock.fn);
        cookies.push(await loginCookie(app, username, TEST_PASSWORD));
      }
      const [listed, other] = cookies as [string, string];
      const call = (cookie: string, url: string) => app.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { cookie } });
      for (const path of ['/management/month', '/management/month.xlsx']) {
        expect((await call(listed, path)).statusCode, path).toBe(200);
        expect((await call(other, path)).statusCode, path).toBe(403);
      }
      expect((await call(other, '/management/sellers/103')).statusCode).toBe(403);
      expect((await call(listed, '/auth/session')).json().account.managementPanel).toBe(true);
      expect((await call(other, '/auth/session')).json().account.managementPanel).toBeUndefined();
    } finally {
      for (const close of closers.reverse()) await close();
    }
  });

  it('without a login list every manager of the group gets in, a seller never reaches the panel or any commission route', async () => {
    const closers: (() => Promise<unknown>)[] = [];
    try {
      const app = await startAuthApp(postgres, closers, { managementPanelLogins: null });
      const cookies: string[] = [];
      for (const username of ['sup', 'outro.gerente']) {
        await createTestAccount(app.database.handle, { username, role: 'manager' }, app.clock.fn);
        cookies.push(await loginCookie(app, username, TEST_PASSWORD));
      }
      for (const cookie of cookies) {
        for (const path of ['/management/month', '/management/commission', '/management/products']) {
          const response = await app.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
          expect(response.statusCode, path).toBe(200);
        }
        expect((await app.app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie } })).json().account.managementPanel).toBe(true);
      }
    } finally {
      for (const close of closers.reverse()) await close();
    }
    const orderId = '01900000-0000-7000-8000-000000000001';
    for (const who of ['seller1', 'seller2'] as const) {
      for (const path of ['/management/commission', '/management/products', '/management/products.xlsx', `/management/orders/${orderId}/commission`, '/management/detail?card=commissionPayable']) {
        const response = await get(who, path);
        expect(response.status, `${who} ${path}`).toBe(403);
        for (const marker of MARKERS) expect(response.response.body).not.toContain(marker);
      }
      expect((await ctx.call(who, 'POST', '/management/commission/simulate', { sellerCode: 103, lines: [{ productCode: null, gross: '100', discountPercent: '0' }], scenarios: [{ discountPercent: null }] })).status, who).toBe(403);
    }
  });

  it('marks the session of a manager only', async () => {
    expect((await get('manager', '/auth/session')).body.account.managementPanel).toBe(true);
    for (const who of ['seller1', 'admin'] as const) expect((await get(who, '/auth/session')).body.account.managementPanel).toBeUndefined();
  });
});

describe('figures', () => {
  beforeAll(async () => {
    await seedPanel(ctx);
  });

  it('serves the month with totals, groups, options and names in display case', async () => {
    const { status, body } = await get('manager', '/management/month');
    expect(status).toBe(200);
    expect(ManagementMonthSchema.safeParse(body).success).toBe(true);
    // Only months the ERP has sales for (the seeded data starts in August) and the current one.
    expect(body.availableMonths).toEqual(['2026-09', '2026-08']);
    expect(body.sellers.map((s: { name: string }) => s.name)).toEqual(['Antonio Marcador', 'Zulmira da Marcador']);
    expect(body.sellers[1]).toMatchObject({
      sellerCode: 103,
      region: null,
      supervisor: { code: 101, name: 'Chefe Marcador' },
      group: { code: 2, name: 'Grupo Marcador' },
      figures: { goal: '1000000.00', week: '918273.00', invoiced: '918273.00', openOrders: '918.27', total: '919191.27', previousBalance: '5918.27', monthSales: '913273.00', missing: '80808.73', attainedPercent: '91.3' },
    });
    expect(body.total).toMatchObject({ goal: '1000000.00', invoiced: '918373.00', total: '919291.27' });
    expect(body.groups).toHaveLength(1);
    expect(body.supervisorOptions).toEqual([{ code: 101, name: 'Chefe Marcador' }]);
  });

  it('shows the balance taken at the turn of the month, and sales leave out what is there of the earlier orders', async () => {
    const db = ctx.database.handle.db;
    await db.insert(erpPanelBalance).values({ month: '2026-09-01', takenAt: ctx.clock.fn() });
    await db.insert(erpPanelBalanceOrder).values({ month: '2026-09-01', nunota: 5, sellerCode: 103, customerCode: 1, date: '2026-07-10', amount: '700.00' });
    try {
      const { body } = await get('manager', '/management/month');
      expect(body.total).toMatchObject({ previousBalance: '700.00', monthSales: '913373.00' });
    } finally {
      await db.delete(erpPanelBalanceOrder);
      await db.delete(erpPanelBalance);
    }
  });

  it('filters the rows and totals but not the options', async () => {
    const { body } = await get('manager', '/management/month?group=2');
    expect(body.sellers).toHaveLength(1);
    expect(body.total.invoiced).toBe('918273.00');
    expect(body.groupOptions).toHaveLength(1);
    expect((await get('manager', '/management/month?supervisor=999')).body.sellers).toEqual([]);
  });

  it('refuses a month outside the selectable ones', async () => {
    expect((await get('manager', '/management/month?month=2020-01')).status).toBe(400);
    expect((await get('manager', '/management/month?month=2026-10')).status).toBe(400);
  });

  it('serves one representative; a product without a mirror row is named by its code', async () => {
    const { status, body } = await get('manager', '/management/sellers/103');
    expect(status).toBe(200);
    expect(ManagementSellerDetailSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ productCount: 1, productCountDelta: 0, topProducts: [{ productCode: 999999, name: '999999', value: '918273.00' }] });
    // August: its own order counts there; the older one still open does not.
    expect(body.evolution.months[7].current).toBe('923273.00');
    expect((await get('manager', '/management/sellers/424242')).status).toBe(404);
  });

  it('exports a spreadsheet and audits it without content', async () => {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/v1/management/month.xlsx', headers: { cookie: ctx.cookies.manager } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe('attachment; filename="gestao-2026-09.xlsx"');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.rawPayload.subarray(0, 2).toString('latin1')).toBe('PK');
    const [sheet] = (await readXlsxFile(response.rawPayload)) as { data: unknown[][] }[];
    expect(sheet?.data[0]).toEqual(['Representante', 'Região', 'Supervisor', 'Objetivo', 'Semana', 'Faturado', 'Na empresa', 'Total', 'Saldo anterior (pedidos até agosto)', 'Vendas de setembro', 'Atingido']);
    expect(sheet?.data.slice(1).map((row) => row[0])).toEqual(['Geral', 'Grupo Marcador', 'Antonio Marcador', 'Zulmira da Marcador']);
    expect(sheet?.data[4]?.[5]).toBe(918273);
    const rows = await ctx.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'data.exported'));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).toContain('management');
    for (const marker of MARKERS) expect(JSON.stringify(rows[0])).not.toContain(marker);
  });

  it('Início shows the Gestão figure: the team total to the manager, the own line to each seller, with the panel still closed', async () => {
    const gestao = (await get('manager', '/management/month')).body;
    const cents = (value: string) => Math.round(Number(value) * 100);
    const manager = (await get('manager', '/goals')).body;
    // The goal is measured by what was invoiced (owner 2026-12-18); the month sales sit beside it as `salesParts.sold`.
    expect(manager.total.revenue.realized).toBe(gestao.total.invoiced);
    expect(manager.salesParts.sold).toBe(gestao.total.monthSales);
    for (const who of ['seller1', 'seller2'] as const) {
      const codes: number[] = (await get(who, '/auth/session')).body.account.sellerCodes;
      const own = (await get(who, '/goals')).body;
      const lines = (gestao.sellers as { sellerCode: number; figures: { monthSales: string; invoiced: string } }[]).filter((row) => codes.includes(row.sellerCode));
      expect(cents(own.total.revenue.realized), who).toBe(lines.reduce((sum, row) => sum + cents(row.figures.invoiced), 0));
      expect(cents(own.salesParts.sold), who).toBe(lines.reduce((sum, row) => sum + cents(row.figures.monthSales), 0));
      const parts = own.salesParts as { invoiced: string; openOrders: string; previousBalance: string; sold: string };
      expect(cents(parts.invoiced) + cents(parts.openOrders) - cents(parts.previousBalance), who).toBe(cents(parts.sold));
      expect(own.bySeller).toEqual([]);
      expect((await get(who, '/management/detail?card=monthSales')).status, who).toBe(403);
    }
  });

  it('puts nothing of the panel in any other response a device reads', async () => {
    const paths = ['/auth/session', '/goals', '/orders', '/dashboard', '/customers', '/products', '/product-groups', '/sync/status', '/app-config', '/notifications', '/tasks'];
    for (const who of ['seller1', 'manager'] as const) {
      for (const path of paths) {
        const response = await get(who, path);
        expect(response.status, `${who} ${path}`).not.toBe(500);
        // /goals carries the caller's own sales figure from the panel (GOL-GESTAO): no panel name, supervisor or group, ever.
        const forbidden = path === '/goals' ? MARKERS.filter((marker) => !/^\d+$/.test(marker)) : MARKERS;
        for (const marker of forbidden) expect(response.response.body, `${who} ${path}`).not.toContain(marker);
      }
    }
  });
});
