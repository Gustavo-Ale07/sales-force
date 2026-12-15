import { CustomerSegmentsResponseSchema, CustomersResponseSchema } from '@salesforce/contracts';
import { erpPanelPurchaseMonth } from '@salesforce/db';
import { customerSegmentWindows } from '@salesforce/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp, type Json } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/** `GET /customers/segments` (cards) and `GET /customers?segment=` plus the extra filters: same scope as the list. */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  // One customer of seller1 bought this month (monthly totals).
  const list = await ctx.call('seller1', 'GET', '/customers?pageSize=1');
  const code = (list.body.items as Json[])[0]!.code as number;
  const { monthStart } = customerSegmentWindows(ctx.clock.fn());
  await ctx.database.handle.db.insert(erpPanelPurchaseMonth).values({ customerCode: code, month: monthStart, amount: '100.00', documents: 1, syncedAt: new Date() });
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const total = async (who: 'manager' | 'seller1' | 'seller2', path: string): Promise<number> =>
  CustomersResponseSchema.parse((await ctx.call(who, 'GET', path)).body).total;

describe('segmentos de compra dos clientes', () => {
  it('counts match the list filtered by each segment, and the seller sees only their portfolio', async () => {
    for (const who of ['manager', 'seller1', 'seller2'] as const) {
      const response = await ctx.call(who, 'GET', '/customers/segments');
      expect(response.status).toBe(200);
      const counts = CustomerSegmentsResponseSchema.parse(response.body);
      expect(counts.total).toBe(await total(who, '/customers?pageSize=1'));
      expect(counts.month).toBe(await total(who, '/customers?segment=month&pageSize=1'));
      expect(counts.week).toBe(await total(who, '/customers?segment=week&pageSize=1'));
      expect(counts.today).toBe(await total(who, '/customers?segment=today&pageSize=1'));
      expect(counts.noOrders30d).toBe(await total(who, '/customers?segment=no_orders_30d&pageSize=1'));
      expect(counts.never).toBe(await total(who, '/customers?segment=never&pageSize=1'));
      expect(counts.never + counts.noOrders30d + counts.month).toBeLessThanOrEqual(counts.total);
    }
    const manager = CustomerSegmentsResponseSchema.parse((await ctx.call('manager', 'GET', '/customers/segments')).body);
    const seller = CustomerSegmentsResponseSchema.parse((await ctx.call('seller1', 'GET', '/customers/segments')).body);
    expect(seller.total).toBeLessThan(manager.total);
    expect(seller.month).toBeGreaterThanOrEqual(1);
  });

  it('personType and state filters narrow the list and the counts', async () => {
    const all = await total('manager', '/customers?pageSize=1');
    const f = await total('manager', '/customers?personType=F&pageSize=1');
    const j = await total('manager', '/customers?personType=J&pageSize=1');
    expect(f + j).toBeLessThanOrEqual(all);
    const counts = CustomerSegmentsResponseSchema.parse((await ctx.call('manager', 'GET', '/customers/segments?personType=J')).body);
    expect(counts.total).toBe(j);
  });

  it('rejects an unknown segment and a bad person type', async () => {
    expect((await ctx.call('manager', 'GET', '/customers?segment=zzz')).status).toBe(400);
    expect((await ctx.call('manager', 'GET', '/customers?personType=X')).status).toBe(400);
  });
});
