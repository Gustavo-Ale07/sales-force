import { auditLog, erpCustomer, erpPanelDocument, erpPanelPurchaseMonth, erpPanelSeller, syncState } from '@salesforce/db';
import { ManagementCustomersSchema, MyPortfolioSchema } from '@salesforce/contracts';
import { eq } from 'drizzle-orm';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_PASSWORD, createTestAccount } from '../helpers/auth.js';
import { loginCookie, startAuthApp } from '../helpers/auth-app.js';
import { startCommercialApp, type CommercialApp, type Who } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/**
 * Panel tab "Clientes" and the seller's own portfolio. The test clock is 2026-09. The demo mirror's customers have no purchase rows,
 * so only the synthetic customers seeded here have a situation.
 */
const PANEL_PATHS = ['/management/customers', '/management/customers.xlsx'] as const;

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
/** Seller codes the demo accounts are linked to. */
let first: number;
let second: number;

const get = (who: Who, url: string) => ctx.call(who, 'GET', url);

const customer = (code: number, sellerCode: number | null, over: { active?: boolean } = {}) => ({
  code,
  contentHash: `h${code}`,
  name: `CARTEIRA ${code}`,
  city: 'RECIFE',
  phone: `8199${code}`,
  sellerCode,
  active: true,
  isCustomer: true,
  syncedAt: ctx.clock.fn(),
  ...over,
});

async function seed(): Promise<void> {
  const db = ctx.database.handle.db;
  const syncedAt = ctx.clock.fn();
  const sellerCodeOf = async (who: Who) => (await get(who, '/auth/session')).body.account.sellerCodes[0] as number;
  first = await sellerCodeOf('seller1');
  second = await sellerCodeOf('seller2');
  await db.insert(erpCustomer).values([
    customer(990001, first), // new in September
    customer(990002, first), // reactivated
    customer(990003, first), // at risk (May)
    customer(990004, first), // stopped (January)
    customer(990005, second), // at risk, other seller
    customer(990006, null), // stopped, no seller
    customer(990007, first), // never bought
    customer(990008, first, { active: false }), // inactive
  ]);
  const buy = (customerCode: number, month: string, amount: string) => ({ customerCode, month: `${month}-01`, amount, documents: 1, syncedAt });
  await db.insert(erpPanelPurchaseMonth).values([
    buy(990001, '2026-09', '50.00'),
    buy(990002, '2025-12', '10.00'),
    buy(990002, '2026-09', '700.00'),
    buy(990003, '2026-04', '100.00'),
    buy(990003, '2026-05', '300.00'),
    buy(990004, '2026-01', '900.00'),
    buy(990005, '2026-05', '1000.00'),
    buy(990006, '2025-11', '40.00'),
    buy(990008, '2026-05', '5000.00'),
  ]);
  await db.insert(erpPanelSeller).values([{ sellerCode: first, nickname: 'PRIMEIRO', syncedAt }]);
}

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  await seed();
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

describe('before the purchases were ever read', () => {
  it('says so instead of counting', async () => {
    const panel = await get('manager', '/management/customers');
    expect(panel.status).toBe(200);
    expect(panel.body).toMatchObject({ syncedAt: null, counts: { total: 0 }, bySeller: [] });
    const mine = await get('seller1', '/portfolio/mine');
    expect(mine.body).toMatchObject({ syncedAt: null, atRisk: [], stopped: [] });
    expect((await get('manager', `/management/sellers/${first}`)).status).toBe(404);
  });
});

describe('with purchases', () => {
  beforeAll(async () => {
    const at = ctx.clock.fn();
    await ctx.database.handle.db
      .insert(syncState)
      .values({ entity: 'managementPurchases', status: 'succeeded', lastSuccessAt: at, lastAttemptAt: at, rowCount: 1 });
  });

  it('counts the portfolio, the movement and the lists, largest first', async () => {
    const { status, body } = await get('manager', '/management/customers');
    expect(status).toBe(200);
    expect(ManagementCustomersSchema.safeParse(body).success).toBe(true);
    expect(body.counts).toEqual({ active: 2, atRisk: 2, stopped: 2, total: 6 });
    expect(body.newCustomers.value).toBe(1);
    expect(body.reactivated.value).toBe(1);
    expect(body.movement).toHaveLength(12);
    expect(body.movement.at(-1)).toEqual({ month: '2026-09', newCustomers: 1, reactivated: 1, stopped: 0 });
    // The customer without seller counts in the totals and has no row.
    expect(body.bySeller.map((row: { sellerCode: number }) => row.sellerCode).sort()).toEqual([first, second].sort());
    expect(body.bySeller[0]).toMatchObject({ sellerCode: second, activePercent: '0.0' });
    expect(body.reactivations).toMatchObject({ total: 1, value: '700.00', items: [{ customerCode: 990002, months: 8 }] });
    expect(body.atRiskList).toMatchObject({ total: 2, value: '116.66' });
    expect(body.atRiskList.items.map((item: { customerCode: number }) => item.customerCode)).toEqual([990005, 990003]);
    expect(body.atRiskList.items[1]).toMatchObject({ value: '33.33', months: 4 });
    expect(body.stoppedList.items.map((item: { customerCode: number }) => item.customerCode)).toEqual([990004, 990006]);
    expect(body.stoppedList.items[1].sellerName).toBeNull();
  });

  it('exports every list and audits it without customer data', async () => {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/v1/management/customers.xlsx', headers: { cookie: ctx.cookies.manager } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe('attachment; filename="gestao-clientes-2026-09.xlsx"');
    expect(response.headers['cache-control']).toBe('no-store');
    const [sheet] = (await readXlsxFile(response.rawPayload)) as { data: unknown[][] }[];
    expect(sheet?.data[0]).toEqual(['Situação', 'Código', 'Cliente', 'Cidade', 'Representante', 'Meses sem comprar', 'Comprou no mês', 'Compravam por mês']);
    expect(sheet?.data.slice(1).map((row) => row[1])).toEqual([990002, 990005, 990003, 990004, 990006]);
    const rows = await ctx.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'data.exported'));
    expect(JSON.stringify(rows)).toContain('management_customers');
    expect(JSON.stringify(rows)).not.toContain('CARTEIRA');
  });

  it('adds the portfolio to the representative detail', async () => {
    await ctx.database.handle.db.insert(syncState).values(
      ['managementInvoiced', 'managementOrders', 'managementSellers'].map((entity) => ({
        entity,
        status: 'succeeded' as const,
        lastSuccessAt: ctx.clock.fn(),
        lastAttemptAt: ctx.clock.fn(),
        rowCount: 0,
      })),
    );
    // The comparison with the previous month counts its invoices up to the same day of the month; one invoice of another customer makes August known.
    await ctx.database.handle.db.insert(erpPanelDocument).values({
      kind: 'invoice',
      nunota: 880001,
      number: 1,
      sellerCode: second,
      customerCode: 990006,
      date: '2026-08-01',
      month: '2026-08-01',
      weekStart: '2026-07-27',
      amount: '10.00',
      fromEarlier: false,
      syncedAt: ctx.clock.fn(),
    });
    const { body } = await get('manager', `/management/sellers/${first}`);
    expect(body.portfolio).toEqual({ counts: { active: 2, atRisk: 1, stopped: 1, total: 4 }, newCustomers: 1, reactivated: 1, served: 2, servedDelta: 2 });
  });

  it('gives a seller only their own customers, longest away first, without any value', async () => {
    const mine = await get('seller1', '/portfolio/mine');
    expect(mine.status).toBe(200);
    expect(MyPortfolioSchema.safeParse(mine.body).success).toBe(true);
    expect(mine.body).toMatchObject({ month: '2026-09', counts: { active: 2, atRisk: 1, stopped: 1, total: 4 }, newCustomers: 1, reactivated: 1 });
    expect(mine.body.atRisk).toEqual([{ customerCode: 990003, name: 'CARTEIRA 990003', city: 'RECIFE', months: 4, phone: '8199990003' }]);
    expect(mine.body.stopped.map((item: { customerCode: number }) => item.customerCode)).toEqual([990004]);
    for (const foreign of ['990005', '990006', '990008', '1000.00', '900.00', 'value', 'sellerName']) {
      expect(mine.response.body).not.toContain(foreign);
    }
    const other = await get('seller2', '/portfolio/mine');
    expect(other.body.atRisk.map((item: { customerCode: number }) => item.customerCode)).toEqual([990005]);
    expect(other.body.counts.total).toBe(1);
    // No parameter widens it.
    const asked = await get('seller2', `/portfolio/mine?sellerCode=${first}`);
    if (asked.status === 200) expect(asked.body.counts.total).toBe(1);
    expect(asked.response.body).not.toContain('990003');
  });

  it('refuses manager and admin on the own portfolio, and seller and admin on the panel tab', async () => {
    for (const who of ['manager', 'admin'] as const) expect((await get(who, '/portfolio/mine')).status, who).toBe(403);
    for (const who of ['seller1', 'seller2', 'admin'] as const) {
      for (const path of PANEL_PATHS) {
        const response = await get(who, path);
        expect(response.status, `${who} ${path}`).toBe(403);
        expect(response.response.body).not.toContain('CARTEIRA');
      }
    }
  });

  it('refuses a manager outside the login list', async () => {
    const closers: (() => Promise<unknown>)[] = [];
    try {
      const app = await startAuthApp(postgres, closers, { managementPanelLogins: ['sup'] });
      await createTestAccount(app.database.handle, { username: 'outro.gerente', role: 'manager' }, app.clock.fn);
      const cookie = await loginCookie(app, 'outro.gerente', TEST_PASSWORD);
      for (const path of PANEL_PATHS) {
        expect((await app.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } })).statusCode, path).toBe(403);
      }
    } finally {
      for (const close of closers.reverse()) await close();
    }
  });
});
