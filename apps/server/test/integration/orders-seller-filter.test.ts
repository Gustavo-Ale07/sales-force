import { randomUUID } from 'node:crypto';
import { OrdersResponseSchema } from '@salesforce/contracts';
import { getDemoDataset } from '@salesforce/sankhya';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp, type Json } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/**
 * `GET /orders?sellerCode=` / `sellerCodes=` (owner 2026-12-03): the manager narrows Vendas to one or several sellers; the filter
 * lives inside the scope, so it never widens it: a seller that asks for another seller gets nothing, and `mine` is not needed for it.
 */
const dataset = getDemoDataset();
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
const ids: Record<string, string> = {};

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  const customerOf = (seller: number) => dataset.customers.find((c) => c.sellerCode === seller && c.active && !c.blocked && c.priceTableCode === 21)!.code;
  const customer1 = customerOf(103);
  const customer2 = customerOf(107);
  const products = (await ctx.call('manager', 'GET', `/products?customerCode=${customer1}&pageSize=5&sellable=true`)).body.items as Json[];
  const make = async (key: string, who: 'seller1' | 'seller2', customerCode: number): Promise<void> => {
    const created = await ctx.call(who, 'POST', '/orders', {
      clientRequestId: randomUUID(),
      customerCode,
      negotiationTypeCode: 2,
      notes: null,
      items: [{ productCode: products[0]!.code, quantity: '1' }],
    });
    expect(created.status).toBe(201);
    ids[key] = created.body.id as string;
  };
  await make('a1', 'seller1', customer1);
  await make('a2', 'seller1', customer1);
  await make('b1', 'seller2', customer2);
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const list = async (who: 'seller1' | 'seller2' | 'manager', query: string): Promise<{ ids: string[]; total: number }> => {
  const response = await ctx.call(who, 'GET', `/orders?${query}`);
  expect(response.status).toBe(200);
  const parsed = OrdersResponseSchema.parse(response.body);
  return { ids: parsed.items.map((item) => item.id).sort(), total: parsed.total };
};
const sorted = (...keys: string[]): string[] => keys.map((key) => ids[key]!).sort();

describe('GET /orders?sellerCode=', () => {
  it('the manager sees every seller without a filter and narrows to one or to several', async () => {
    expect((await list('manager', 'pageSize=100')).ids).toEqual(expect.arrayContaining(sorted('a1', 'a2', 'b1')));
    expect(await list('manager', 'sellerCode=103&pageSize=100')).toEqual({ ids: sorted('a1', 'a2'), total: 2 });
    expect(await list('manager', 'sellerCode=107&pageSize=100')).toEqual({ ids: sorted('b1'), total: 1 });
    expect((await list('manager', 'sellerCodes=103,107&pageSize=100')).ids).toEqual(sorted('a1', 'a2', 'b1'));
  });

  it('a seller never reaches another seller through the filter, and keeps their own', async () => {
    expect((await list('seller1', 'pageSize=100')).ids).not.toContain(ids.b1);
    expect(await list('seller1', 'sellerCode=107&pageSize=100')).toEqual({ ids: [], total: 0 });
    expect(await list('seller1', 'sellerCodes=103,107&pageSize=100')).toEqual({ ids: sorted('a1', 'a2'), total: 2 });
    expect(await list('seller2', 'sellerCode=103&pageSize=100')).toEqual({ ids: [], total: 0 });
  });
});
