import { erpPanelInvoicedWeek, erpPanelItemSale, erpPanelSeller, syncState } from '@salesforce/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/**
 * The curve of the month and the "Faturado" card of the month are the same number (owner 2026-12-09: a fixed R$ 295.40 apart in
 * December came from one note whose value differs from its items). The read of the item sales spreads the value of each note over
 * its items (`managementItemSaleSpec`), so the products of a month always add up to the invoiced of the month; this proves the
 * panel shows the two as one, whole and per seller. Synthetic values only. The test clock is 2026-09-21.
 */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

const cents = (value: string) => Math.round(Number(value) * 100);

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  const db = ctx.database.handle.db;
  const syncedAt = ctx.clock.fn();
  await db.insert(erpPanelSeller).values([
    { sellerCode: 103, nickname: 'VENDEDOR A', userName: null, supervisorCode: null, supervisorName: null, regionName: null, groupCode: null, groupName: null, syncedAt },
    { sellerCode: 107, nickname: 'VENDEDOR B', userName: null, supervisorCode: null, supervisorName: null, regionName: null, groupCode: null, groupName: null, syncedAt },
  ]);
  const week = (sellerCode: number, weekStart: string, invoiced: string) => ({ sellerCode, month: '2026-09-01', weekStart, invoiced, invoicedFromEarlier: '0.00', syncedAt });
  await db.insert(erpPanelInvoicedWeek).values([week(103, '2026-09-07', '2476.42'), week(103, '2026-09-14', '1000.01'), week(107, '2026-09-14', '333.33')]);
  const sale = (sellerCode: number, customerCode: number, productCode: number, amount: string) => ({ month: '2026-09-01', sellerCode, customerCode, productCode, amount, syncedAt });
  // Item values as the read of the ERP delivers them: the share of each item in its note value, in cents.
  await db.insert(erpPanelItemSale).values([
    sale(103, 5001, 1, '1500.40'),
    sale(103, 5001, 2, '976.02'),
    sale(103, 5002, 1, '1000.01'),
    sale(107, 5003, 3, '200.00'),
    sale(107, 5003, 1, '133.33'),
  ]);
  for (const entity of ['managementInvoiced', 'managementOrders', 'managementSellers', 'managementItemSales']) {
    await db.insert(syncState).values({ entity, status: 'succeeded', lastSuccessAt: syncedAt, lastAttemptAt: syncedAt, rowCount: 1 });
  }
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

describe('curve of the month and invoiced of the month', () => {
  it('close to the cent, whole and per seller', async () => {
    const month = await ctx.call('manager', 'GET', '/management/month');
    expect(month.status).toBe(200);
    const curve = await ctx.call('manager', 'GET', '/management/products');
    expect(curve.status).toBe(200);
    expect(cents(month.body.total.invoiced)).toBe(380976);
    expect(curve.body.total).toBe(month.body.total.invoiced);
    expect(curve.body.classes.reduce((sum: number, entry: { value: string }) => sum + cents(entry.value), 0)).toBe(cents(month.body.total.invoiced));
    for (const seller of month.body.sellers as { sellerCode: number; figures: { invoiced: string } }[]) {
      const own = await ctx.call('manager', 'GET', `/management/products?seller=${seller.sellerCode}`);
      expect(own.status, String(seller.sellerCode)).toBe(200);
      expect(own.body.total, String(seller.sellerCode)).toBe(seller.figures.invoiced);
    }
  });
});
