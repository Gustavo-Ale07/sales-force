import { auditLog, erpCustomer, erpPanelDocument, erpPanelSeller } from '@salesforce/db';
import {
  DaysOffSchema,
  ManagementOutlookSchema,
  ManagementOverdueSchema,
  ManagementRegionEvolutionSchema,
  type DaysOff,
  type ManagementOutlook,
  type ManagementOverdue,
  type ManagementRegionEvolution,
} from '@salesforce/contracts';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/** "Deve fechar em", "Já devia ter comprado", state evolution and days off. The test clock is 2026-09-21. All values are synthetic. */
const READS = ['/management/outlook', '/management/overdue', '/management/regions/evolution?uf=AC', '/management/days-off'] as const;

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  await seed();
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

async function seed(): Promise<void> {
  const db = ctx.database.handle.db;
  const syncedAt = ctx.clock.fn();
  const mirror = { contentHash: 'x', syncedAt };
  const customer = (code: number, state: string) => ({ code, name: `MARCADOR ${code}`, state, city: 'CIDADE', sellerCode: 103, active: true, isCustomer: true, ...mirror });
  await db.insert(erpCustomer).values([customer(9001, 'AC'), customer(9002, 'BA')]);
  await db.insert(erpPanelSeller).values([
    { sellerCode: 103, nickname: 'ZULMIRA', userName: null, supervisorCode: null, supervisorName: null, regionName: null, groupCode: null, groupName: null, syncedAt },
  ]);
  let nunota = 0;
  const invoice = (customerCode: number, date: string, amount: string, orderDate: string | null = null) => {
    nunota += 1;
    return { kind: 'invoice', nunota, number: nunota, sellerCode: 103, customerCode, date, month: `${date.slice(0, 7)}-01`, weekStart: date, amount, orderNunota: null, orderDate, fromEarlier: false, billedMonth: null, syncedAt };
  };
  await db.insert(erpPanelDocument).values([
    // Buys every month up to May and then stops.
    invoice(9001, '2026-02-10', '100.00'),
    invoice(9001, '2026-03-10', '200.00'),
    invoice(9001, '2026-04-10', '300.00'),
    invoice(9001, '2026-05-10', '400.00'),
    invoice(9002, '2026-08-03', '1000.00'),
    invoice(9002, '2026-09-01', '500.00', '2026-08-28'),
    invoice(9002, '2026-09-02', '300.00', '2026-09-02'),
  ]);
}

async function read<T>(path: string, schema: { safeParse(value: unknown): { success: boolean } }): Promise<T> {
  const { status, body } = await ctx.call('manager', 'GET', path);
  expect(status, path).toBe(200);
  expect(schema.safeParse(body).success, path).toBe(true);
  return body as T;
}

describe('management insight', () => {
  it('is the manager only, on every read and on the calendar write', async () => {
    for (const path of READS) expect((await ctx.call('seller1', 'GET', path)).status, path).toBe(403);
    expect((await ctx.call('seller1', 'PUT', '/management/days-off/2026-09-07', { kind: 'holiday' })).status).toBe(403);
  });

  it('registers and clears a day without work, audited', async () => {
    const set = await ctx.call('manager', 'PUT', '/management/days-off/2026-09-07', { kind: 'holiday' });
    expect(set.status).toBe(200);
    expect((await read<DaysOff>('/management/days-off', DaysOffSchema)).days).toEqual([{ day: '2026-09-07', kind: 'holiday' }]);
    await ctx.call('manager', 'PUT', '/management/days-off/2026-09-07', { kind: null });
    expect((await read<DaysOff>('/management/days-off', DaysOffSchema)).days).toEqual([]);
    const audit = await ctx.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'management.day_off_changed'));
    expect(audit).toHaveLength(2);
  });

  it('forecasts the month in progress and reads the days from order to invoice', async () => {
    const outlook = await read<ManagementOutlook>('/management/outlook?month=2026-09', ManagementOutlookSchema);
    expect(outlook.forecast).not.toBeNull();
    expect(Number(outlook.forecast!.expected)).toBeGreaterThan(800);
    expect(outlook.forecast!.closedDays).toBeGreaterThan(0);
    expect(outlook.leadTimes).toEqual([{ month: '2026-09', medianDays: 2, invoices: 2 }]);
  });

  it('lists who is past their own buying interval', async () => {
    const overdue = await read<ManagementOverdue>('/management/overdue', ManagementOverdueSchema);
    expect(overdue.total).toBe(1);
    expect(overdue.items[0]).toMatchObject({ customerCode: 9001, lastPurchase: '2026-05-10', averageOrder: '250.00', sellerName: 'Zulmira' });
  });

  it('shows one state month by month and day by day', async () => {
    const evolution = await read<ManagementRegionEvolution>('/management/regions/evolution?uf=BA', ManagementRegionEvolutionSchema);
    expect(evolution.months.at(-1)).toEqual({ month: '2026-09', value: '800.00' });
    expect(evolution.days).toEqual([
      { day: '2026-09-01', value: '500.00' },
      { day: '2026-09-02', value: '300.00' },
    ]);
  });
});
