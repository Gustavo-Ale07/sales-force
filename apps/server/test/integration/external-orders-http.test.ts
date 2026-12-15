import { randomUUID } from 'node:crypto';
import { getDemoDataset, type ExternalOrder, type ExternalOrderItem } from '@salesforce/sankhya';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExternalOrderMirrorService } from '../../src/integration/external-order-mirror.service.js';
import { createLogger } from '../../src/observability/logger.js';
import { startCommercialApp, TEST_DATASET, type CommercialApp, type Json, type Who } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/**
 * Orders born in Sankhya (owner 2026-12-03): visible inside the seller scope (also with `mine=true`), read-only for the Force.
 * Real PostgreSQL, real HTTP stack, stub ERP reader.
 */
const dataset = getDemoDataset();
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
const erpIds: Record<string, string> = {};
let forceId = '';
const NUMBERS = { a1: 880001, a2: 880002, b1: 880003 } as const;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  const customerOf = (seller: number) => dataset.customers.find((c) => c.sellerCode === seller && c.active && !c.blocked && c.priceTableCode === 21)!.code;
  const c103 = customerOf(103);
  const c107 = customerOf(107);
  const now = new Date();
  const day = new Date(now.getTime() - 3 * 24 * 3600_000).toISOString().slice(0, 10);
  const h = (erpNumber: number, customerCode: number, sellerCode: number): ExternalOrder => ({
    erpNumber,
    customerCode,
    sellerCode,
    topCode: 1001,
    negotiatedAt: day,
    totalAmount: '200.00',
    ipiAmount: null,
    negotiationTypeCode: null,
    changedAt: null,
    freightAmount: null,
    freightType: null,
    carrierCode: null,
    carrierName: null,
    notes: null,
    companyCode: erpNumber === NUMBERS.a2 ? 2 : 1,
    loadOrder: erpNumber === NUMBERS.a2 ? 7700 : null,
    // a2 carries the whole document, as the ERP gives it
    ...(erpNumber === NUMBERS.a2 ? { totalAmount: '234.50', ipiAmount: '19.50', freightAmount: '15.00', freightType: 'FOB' as const, carrierCode: 6129, carrierName: 'Transportadora sintetica', notes: 'entregar cedo' } : {}),
  });
  const l = (erpNumber: number): ExternalOrderItem => ({
    erpNumber,
    lineNo: 1,
    productCode: 501,
    description: 'Produto sintetico',
    unit: 'UN',
    quantity: '2',
    unitPrice: '100.00',
    discountPercent: null,
    lineTotal: '200.00',
    ipiAmount: erpNumber === NUMBERS.a2 ? '19.50' : null,
  });
  const headers = [h(NUMBERS.a1, c103, 103), h(NUMBERS.a2, c103, 103), h(NUMBERS.b1, c107, 107)];
  const mirror = new ExternalOrderMirrorService({
    db: ctx.database.handle,
    gateway: {
      async *readExternalOrders() {
        yield headers;
      },
      async *readExternalOrderItems() {
        yield headers.map((x) => l(x.erpNumber));
      },
    },
    logger: createLogger({ level: 'silent', service: 'test' }),
    now: () => now,
    erpEnvironment: TEST_DATASET.environment,
  });
  expect((await mirror.runOnce()).updated).toBe(3);
  for (const [key, n] of Object.entries(NUMBERS)) {
    const row = await ctx.database.handle.pool.query(`SELECT id FROM sales_order WHERE erp_number = $1`, [n]);
    erpIds[key] = row.rows[0].id as string;
  }

  const products = (await ctx.call('manager', 'GET', `/products?customerCode=${c103}&pageSize=5&sellable=true`)).body.items as Json[];
  const created = await ctx.call('seller1', 'POST', '/orders', {
    clientRequestId: randomUUID(),
    customerCode: c103,
    negotiationTypeCode: 2,
    notes: null,
    items: [{ productCode: products[0]!.code, quantity: '1' }],
  });
  expect(created.status).toBe(201);
  forceId = created.body.id as string;
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const list = async (who: Who, query: string): Promise<{ items: Json[]; ids: string[] }> => {
  const response = await ctx.call(who, 'GET', `/orders?${query}&pageSize=100`);
  expect(response.status).toBe(200);
  const items = response.body.items as Json[];
  return { items, ids: items.map((i) => i.id as string) };
};

describe('orders born in Sankhya: listing and scope', () => {
  it('a seller sees the ERP orders of their own code, with or without mine=true, and never another seller', async () => {
    for (const query of ['', 'mine=true']) {
      const { ids } = await list('seller1', query);
      expect(ids).toEqual(expect.arrayContaining([erpIds.a1, erpIds.a2]));
      expect(ids).not.toContain(erpIds.b1);
    }
    expect((await list('seller1', 'mine=true')).ids).toContain(forceId);
    for (const query of ['', 'mine=true']) {
      const { ids } = await list('seller2', query);
      expect(ids).toContain(erpIds.b1);
      expect(ids).not.toContain(erpIds.a1);
      expect(ids).not.toContain(erpIds.a2);
      expect(ids).not.toContain(forceId);
    }
    // asking for another seller through the filter never widens the scope
    expect((await list('seller1', 'sellerCode=107')).ids).toEqual([]);
    expect((await list('seller2', 'sellerCode=103')).ids).toEqual([]);
  });

  it('a seller cannot read, refresh or otherwise reach the detail of another seller\'s ERP order', async () => {
    expect((await ctx.call('seller1', 'GET', `/orders/${erpIds.b1}`)).status).toBe(404);
    expect((await ctx.call('seller2', 'GET', `/orders/${erpIds.a1}`)).status).toBe(404);
    expect((await ctx.call('seller1', 'GET', `/orders/${erpIds.a1}`)).status).toBe(200);
  });

  it('the Vendas filters narrow on the server: company, load order, operation, total, number and customer name', async () => {
    expect((await list('manager', 'companyCodes=2')).ids).toEqual([erpIds.a2]);
    expect((await list('manager', 'loadOrderFrom=7000&loadOrderTo=8000')).ids).toEqual([erpIds.a2]);
    expect((await list('manager', 'loadOrderFrom=7701')).ids).toEqual([]);
    expect((await list('manager', 'totalFrom=234.5&totalTo=234.5')).ids).toEqual([erpIds.a2]);
    expect((await list('manager', 'totalTo=199.99')).ids).not.toContain(erpIds.a1);
    expect((await list('manager', `orderNumberFrom=${NUMBERS.a2}&orderNumberTo=${NUMBERS.a2}`)).ids).toEqual([erpIds.a2]);
    expect((await list('manager', 'topCodes=1001')).ids).toEqual(expect.arrayContaining([erpIds.a1, erpIds.a2, erpIds.b1]));
    expect((await list('manager', 'topCodes=1')).ids).toEqual([]);
    expect((await list('manager', 'customerName=zzzz-nao-existe')).ids).toEqual([]);
    const options = (await ctx.call('manager', 'GET', '/orders/filter-options')).body;
    expect(options.companies.map((c: { code: number }) => c.code)).toEqual(expect.arrayContaining([1, 2]));
    expect(options.operations.find((o: { code: number }) => o.code === 1001)?.name).toEqual(expect.any(String));
  });

  it('the manager sees every ERP order and narrows by sellerCode', async () => {
    const all = (await list('manager', '')).ids;
    expect(all).toEqual(expect.arrayContaining([erpIds.a1, erpIds.a2, erpIds.b1, forceId]));
    const only103 = (await list('manager', 'sellerCode=103')).ids;
    expect(only103).toEqual(expect.arrayContaining([erpIds.a1, erpIds.a2, forceId]));
    expect(only103).not.toContain(erpIds.b1);
    expect((await list('manager', 'sellerCode=107')).ids).toContain(erpIds.b1);
  });

  it('the list item and the detail carry external true and canEdit false; a Force order carries neither', async () => {
    const { items } = await list('seller1', '');
    const erp = items.find((i) => i.id === erpIds.a1)!;
    expect(erp.external).toBe(true);
    expect(erp.canEdit).not.toBe(true);
    expect(erp.status).toBe('sent');
    const force = items.find((i) => i.id === forceId)!;
    expect(force.external).toBeUndefined();

    const detail = (await ctx.call('seller1', 'GET', `/orders/${erpIds.a1}`)).body;
    expect(detail.external).toBe(true);
    expect(detail.canEdit).not.toBe(true);
    expect(detail.canConvert).not.toBe(true);
    expect(detail.erpNumber).toBe(NUMBERS.a1);
    expect(detail.items).toHaveLength(1);
  });
});

describe('orders born in Sankhya: the document as the ERP has it', () => {
  it('the total is the ERP total, with the items, IPI, freight, carrier and notes read from the ERP', async () => {
    const detail = (await ctx.call('manager', 'GET', `/orders/${erpIds.a2}`)).body;
    expect(detail.erpDocument).toEqual({ total: '234.50', ipiAmount: '19.50', freightAmount: '15.00', carrierName: 'Transportadora sintetica' });
    expect(detail.estimatedTotal).toBe('234.50');
    expect(detail.freightType).toBe('FOB');
    expect(detail.notes).toBe('entregar cedo');
    expect(detail.items[0]).toMatchObject({ quantity: '2', unitListPrice: '100', estimatedLineTotal: '200.00', erpIpiAmount: '19.50' });
    // items + IPI + freight add up to the ERP total
    const sum = Number(detail.items[0].estimatedLineTotal) + Number(detail.erpDocument.ipiAmount) + Number(detail.erpDocument.freightAmount);
    expect(sum.toFixed(2)).toBe(detail.erpDocument.total);
  });

  it('what the ERP did not give stays null, never a default; a Force order has no ERP document', async () => {
    const detail = (await ctx.call('manager', 'GET', `/orders/${erpIds.a1}`)).body;
    expect(detail.erpDocument).toEqual({ total: '200.00', ipiAmount: null, freightAmount: null, carrierName: null });
    expect(detail.freightType).toBeNull();
    expect(detail.items[0].erpIpiAmount).toBeNull();
    const force = (await ctx.call('manager', 'GET', `/orders/${forceId}`)).body;
    expect(force.erpDocument).toBeUndefined();
    expect(force.items[0].erpIpiAmount).toBeUndefined();
  });
});

describe('orders born in Sankhya: every mutation is refused and changes nothing', () => {
  const snapshot = async (): Promise<string> => {
    const pool = ctx.database.handle.pool;
    const orders = await pool.query(`SELECT id, status, version, updated_at, estimated_total, erp_number, erp_removed_at FROM sales_order WHERE origin = 'erp' ORDER BY id`);
    const items = await pool.query(`SELECT i.id, i.quantity, i.unit_list_price FROM sales_order_item i JOIN sales_order o ON o.id = i.order_id WHERE o.origin = 'erp' ORDER BY i.id`);
    const outbox = await pool.query(`SELECT count(*)::int AS n FROM integration_outbox`);
    const deleted = await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'order.%' AND action NOT IN ('order.erp_removed','order.erp_restored') AND detail->>'orderId' = ANY($1)`, [Object.values(erpIds)]);
    return JSON.stringify([orders.rows, items.rows, outbox.rows, deleted.rows]);
  };
  const body = (): Json => ({ expectedVersion: 1, customerCode: 1, negotiationTypeCode: 2, notes: null, items: [{ productCode: 1, quantity: '1' }] });

  const cases: [string, 'POST' | 'PUT' | 'DELETE', (id: string) => string, () => unknown][] = [
    ['replace (PUT)', 'PUT', (id) => `/orders/${id}`, body],
    ['edit (POST /edit)', 'POST', (id) => `/orders/${id}/edit`, () => ({ ...body(), clientRequestId: randomUUID() })],
    ['delete', 'DELETE', (id) => `/orders/${id}`, () => undefined],
    ['convert', 'POST', (id) => `/orders/${id}/convert`, () => ({ clientRequestId: randomUUID(), expectedVersion: 1, topCode: 1001 })],
    ['submit', 'POST', (id) => `/orders/${id}/submit`, () => undefined],
    ['verify-delivery', 'POST', (id) => `/orders/${id}/verify-delivery`, () => undefined],
  ];

  it.each(cases)('%s of an ERP order answers order_not_editable and leaves database and outbox untouched', async (_name, method, url, payload) => {
    const before = await snapshot();
    for (const who of ['seller1', 'manager'] as const) {
      const response = await ctx.call(who, method, url(erpIds.a1!), payload());
      expect(response.status).toBe(409);
      expect(response.body.error?.code ?? response.body.code).toBe('order_not_editable');
    }
    expect(await snapshot()).toBe(before);
  });

  it('another seller still gets 404 (not order_not_editable) for a mutation of an ERP order out of their scope', async () => {
    const response = await ctx.call('seller2', 'DELETE', `/orders/${erpIds.a1}`);
    expect(response.status).toBe(404);
  });

  it('a Force order of the same seller is still mutable (the refusal is specific to origin erp)', async () => {
    const response = await ctx.call('seller1', 'DELETE', `/orders/${forceId}`);
    expect(response.status).toBe(204);
  });
});
