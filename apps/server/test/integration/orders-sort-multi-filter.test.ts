import { randomUUID } from 'node:crypto';
import { OrdersResponseSchema } from '@salesforce/contracts';
import { erpCustomer, salesOrder, salesOrderErpStage } from '@salesforce/db';
import { getDemoDataset } from '@salesforce/sankhya';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp, type Json } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/**
 * `GET /orders` sorting by customer / createdAt / stage and the multi filters `statuses=` / `stages=` (owner ruling 2026-12-09).
 * Sorting and filtering are applied by the server over the WHOLE list: page 1 of a small page proves it, `total` follows the filter,
 * scope is unchanged.
 */
const dataset = getDemoDataset();
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
const ids: Record<string, string> = {};
const keyOf = new Map<string, string>();
const draftNumberOf = new Map<string, number>();

/** Situations in flow order, one order each (the extra `invoicedOld` ties with `invoiced`). `ghost` has a customer missing from the mirror. */
const FLOW = [
  'draft',
  'awaiting_approval',
  'approved',
  'ghost', // approval_rejected, customer without a mirror row (name NULL)
  'queued',
  'rejected',
  'unknown',
  'sentUnread',
  'quotation',
  'received',
  'in_review',
  'financial_check',
  'in_dispatch',
  'in_invoicing',
  'invoiced',
  'barred',
] as const;
const NAMES = ['ALFA TESTE', 'BETA TESTE', 'GAMA TESTE'];
const GHOST_CODE = 987654321;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  const customers = dataset.customers.filter((c) => c.sellerCode === 103 && c.active && !c.blocked && c.priceTableCode === 21).slice(0, 3);
  expect(customers.length).toBe(3);
  const customer2 = dataset.customers.find((c) => c.sellerCode === 107 && c.active && !c.blocked && c.priceTableCode === 21)!.code;
  const products = (await ctx.call('manager', 'GET', `/products?customerCode=${customers[0]!.code}&pageSize=5&sellable=true`)).body.items as Json[];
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
    keyOf.set(ids[key]!, key);
  };
  const all = [...FLOW, 'invoicedOld'];
  for (const [index, key] of all.entries()) await make(key, 'seller1', customers[index % 3]!.code);
  await make('foreign', 'seller2', customer2);

  const { db } = ctx.database.handle;
  for (const [index, customer] of customers.entries()) await db.update(erpCustomer).set({ name: NAMES[index]! }).where(eq(erpCustomer.code, customer.code));
  await db.execute(sql`alter table sales_order disable trigger sales_order_binding_immutable_trg`);
  const base = Date.UTC(2026, 10, 1);
  const sankhya = { datasetOrigin: 'sankhya' as const, erpEnvironment: 'fake' };
  const status: Record<string, string> = {
    draft: 'draft',
    awaiting_approval: 'awaiting_approval',
    approved: 'approved',
    ghost: 'approval_rejected',
    queued: 'queued',
    rejected: 'rejected',
    unknown: 'unknown',
  };
  let nunota = 8000;
  for (const [index, key] of [...all, 'foreign'].entries()) {
    const createdAt = new Date(base + index * 3_600_000);
    // `invoicedOld` is older than `invoiced` in updatedAt (the tie-break of the stage sort is updatedAt desc).
    const updatedAt = key === 'invoicedOld' ? new Date(base - 86_400_000) : new Date(base + 10 * 86_400_000 + index * 60_000);
    const stageKey = key === 'invoicedOld' ? 'invoiced' : key === 'foreign' ? 'in_review' : key;
    const stored = status[key];
    const set: Record<string, unknown> = { createdAt, updatedAt, ...sankhya };
    set.status = stored ?? 'sent';
    if (stored === undefined) set.erpNumber = ++nunota;
    if (key === 'ghost') set.customerCode = GHOST_CODE;
    await db.update(salesOrder).set(set).where(eq(salesOrder.id, ids[key]!));
    if (stored === undefined && key !== 'sentUnread') {
      await db.insert(salesOrderErpStage).values({
        orderId: ids[key]!,
        nunota,
        stage: stageKey,
        label: stageKey,
        contentHash: `h-${key}`,
        updatedAt,
        checkedAt: updatedAt,
      });
    }
  }
  const rows = await db.select({ id: salesOrder.id, n: salesOrder.draftNumber }).from(salesOrder).where(inArray(salesOrder.id, Object.values(ids)));
  for (const row of rows) draftNumberOf.set(row.id, row.n);
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

interface Item {
  readonly id: string;
  readonly customerName: string;
  readonly draftNumber: number;
}
const page = async (who: 'seller1' | 'seller2' | 'manager' | 'admin', query: string): Promise<{ items: Item[]; total: number }> => {
  const response = await ctx.call(who, 'GET', `/orders?${query}`);
  expect(response.status).toBe(200);
  const parsed = OrdersResponseSchema.parse(response.body);
  return { items: parsed.items as unknown as Item[], total: parsed.total };
};
const keys = (items: Item[]): string[] => items.map((item) => keyOf.get(item.id) ?? '?');
const sorted = (...list: string[]): string[] => list.map((key) => ids[key]!).sort();
const idsOf = async (who: 'seller1' | 'seller2' | 'manager', query: string): Promise<{ ids: string[]; total: number }> => {
  const result = await page(who, query);
  return { ids: result.items.map((item) => item.id).sort(), total: result.total };
};
/** Walks every page of `sort` with a small page size and returns the keys in order, proving the sort spans the whole list. */
const walk = async (sort: string, pageSize = 4): Promise<string[]> => {
  const out: string[] = [];
  const first = await page('seller1', `sort=${sort}&pageSize=${pageSize}&page=1`);
  expect(first.total).toBe(FLOW.length + 1);
  expect(first.total).toBeGreaterThan(pageSize);
  for (let p = 1; (p - 1) * pageSize < first.total; p += 1) out.push(...keys((await page('seller1', `sort=${sort}&pageSize=${pageSize}&page=${p}`)).items));
  return out;
};

describe('GET /orders?sort=stage|-stage', () => {
  const sentFlow = ['received', 'in_review', 'financial_check', 'in_dispatch', 'in_invoicing', 'invoiced'];

  it('orders by the flow, not alphabetically: pre-send statuses first, then the Sankhya stages; ties by updatedAt desc; spans pages', async () => {
    const expected = [...FLOW.slice(0, 15).flatMap((key) => (key === 'invoiced' ? ['invoiced', 'invoicedOld'] : [key])), 'barred'];
    const asc = await walk('stage');
    expect(asc).toEqual(expected);
    // Page 1 of a small page already holds the first of the whole flow (not the first of an unsorted page).
    expect(keys((await page('seller1', 'sort=stage&pageSize=2&page=1')).items)).toEqual(['draft', 'awaiting_approval']);
    const received = asc.indexOf('received');
    const positions = sentFlow.map((key) => asc.indexOf(key));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(received).toBeGreaterThan(asc.indexOf('queued'));
    expect(asc.indexOf('sentUnread')).toBeLessThan(received);
  });

  it('-stage is the exact reverse of the ranks and still breaks ties by updatedAt desc', async () => {
    const desc = await walk('-stage');
    expect(desc).toEqual(['barred', 'invoiced', 'invoicedOld', ...FLOW.slice(0, 14).reverse()]);
    expect(keys((await page('seller1', 'sort=-stage&pageSize=1&page=1')).items)).toEqual(['barred']);
  });
});

describe('GET /orders?sort=customer|-customer', () => {
  it('orders by the customer name over the whole list, NULL names last in both directions, ties by draft number', async () => {
    for (const sort of ['customer', '-customer']) {
      const order = await walk(sort);
      expect(order.at(-1)).toBe('ghost');
      const rest = (await page('seller1', `sort=${sort}&pageSize=100`)).items.slice(0, -1);
      const names = rest.map((item) => item.customerName);
      expect(names).toEqual(sort === 'customer' ? [...names].sort() : [...names].sort().reverse());
      expect(new Set(names).size).toBe(3);
      for (let i = 1; i < rest.length; i += 1) {
        if (rest[i]!.customerName !== rest[i - 1]!.customerName) continue;
        const a = draftNumberOf.get(rest[i - 1]!.id)!;
        const b = draftNumberOf.get(rest[i]!.id)!;
        expect(sort === 'customer' ? a < b : a > b).toBe(true);
      }
      // Page 1 of a small page is already the first customer of the whole list.
      const first = (await page('seller1', `sort=${sort}&pageSize=2&page=1`)).items;
      expect(first.map((item) => item.customerName)).toEqual(Array(2).fill(sort === 'customer' ? NAMES[0] : NAMES[2]));
    }
  });
});

describe('GET /orders?sort=createdAt|-createdAt', () => {
  it('orders by creation time over the whole list, both directions', async () => {
    const created = [...FLOW, 'invoicedOld'];
    expect(await walk('createdAt')).toEqual(created);
    expect(await walk('-createdAt')).toEqual([...created].reverse());
    expect(keys((await page('seller1', 'sort=-createdAt&pageSize=1&page=1')).items)).toEqual(['invoicedOld']);
  });
});

describe('GET /orders?statuses=&stages=', () => {
  it('several stages: an order matching any of them, total follows the filter across pages', async () => {
    expect(await idsOf('seller1', 'stages=received,in_dispatch')).toEqual({ ids: sorted('received', 'in_dispatch'), total: 2 });
    expect(await idsOf('seller1', 'stages=invoiced,barred,quotation')).toEqual({ ids: sorted('invoiced', 'invoicedOld', 'barred', 'quotation'), total: 4 });
    const paged = await page('seller1', 'stages=invoiced,barred,quotation&pageSize=1&page=2&sort=stage');
    expect(paged.total).toBe(4);
    expect(keys(paged.items)).toEqual(['invoiced']);
  });

  it('stages accept awaiting_release and the derived sent_to_force / send_error', async () => {
    expect(await idsOf('seller1', 'stages=awaiting_release,received')).toEqual({ ids: sorted('in_review', 'financial_check', 'received'), total: 3 });
    expect(await idsOf('seller1', 'stages=sent_to_force,send_error')).toEqual({ ids: sorted('queued', 'rejected'), total: 2 });
  });

  it('several statuses: any of them, within the unsent group or alone', async () => {
    expect(await idsOf('seller1', 'statuses=draft,queued')).toEqual({ ids: sorted('draft', 'queued'), total: 2 });
    expect(await idsOf('seller1', 'statuses=approved,approval_rejected,unknown')).toEqual({ ids: sorted('approved', 'ghost', 'unknown'), total: 3 });
    const sent = await page('seller1', 'statuses=sent&pageSize=3');
    expect(sent.total).toBe(10);
    expect(sent.items.length).toBe(3);
    expect(await idsOf('seller1', 'statuses=draft&group=sent')).toEqual({ ids: [], total: 0 });
  });

  it('statuses and stages are marks of the same Situação field: an order matching any of them (group Todos), still sortable', async () => {
    expect(await idsOf('seller1', 'statuses=queued,draft&stages=received')).toEqual({ ids: sorted('queued', 'draft', 'received'), total: 3 });
    expect(await idsOf('seller1', 'statuses=draft&stages=in_dispatch')).toEqual({ ids: sorted('draft', 'in_dispatch'), total: 2 });
    const mixed = await page('seller1', 'statuses=queued&stages=in_dispatch,invoiced&sort=-stage');
    expect(keys(mixed.items)).toEqual(['invoiced', 'invoicedOld', 'in_dispatch', 'queued']);
    expect(mixed.total).toBe(4);
  });

  it('an invalid sort, status or stage is a 400', async () => {
    for (const query of ['sort=banana', 'sort=-banana', 'statuses=draft,banana', 'stages=received,banana', 'statuses=', 'stages=nope']) {
      expect((await ctx.call('seller1', 'GET', `/orders?${query}`)).status, query).toBe(400);
    }
  });
});

describe('authorization with the new parameters', () => {
  it('a seller never sees an order out of scope, whatever the sort or the multi filters', async () => {
    const foreign = ids.foreign!;
    for (const query of [
      'sort=stage&pageSize=100',
      'sort=-customer&pageSize=100',
      'sort=-createdAt&pageSize=100',
      'stages=in_review,awaiting_release,invoiced&pageSize=100',
      'statuses=sent,draft&pageSize=100',
      'stages=in_review&statuses=sent&sort=-stage',
    ]) {
      const result = await idsOf('seller1', query);
      expect(result.ids, query).not.toContain(foreign);
    }
    expect((await idsOf('seller1', 'stages=in_review')).total).toBe(1);
    expect(await idsOf('seller2', 'stages=in_review,awaiting_release&sort=-stage')).toEqual({ ids: sorted('foreign'), total: 1 });
    expect(await idsOf('seller2', 'statuses=draft,queued')).toEqual({ ids: [], total: 0 });
    expect((await page('seller2', 'sort=customer&pageSize=100')).total).toBe(1);
  });

  it('the manager sees every seller with the new parameters', async () => {
    expect(await idsOf('manager', 'stages=in_review&sort=stage')).toEqual({ ids: sorted('in_review', 'foreign'), total: 2 });
  });
});

describe('GET /orders?kind=|orderNumber=|invoiceNumber= and the named columns', () => {
  it('orderNumber is exact, inside the scope', async () => {
    const one = (await page('seller1', 'stages=invoiced&pageSize=1')).items[0] as unknown as { id: string; erpNumber: number };
    expect(one.erpNumber).toBeGreaterThan(0);
    expect((await idsOf('seller1', `orderNumber=${one.erpNumber}`)).ids).toEqual([one.id]);
    expect((await idsOf('seller1', `orderNumber=${one.erpNumber + 100000}`)).total).toBe(0);
    // Another seller's order number is invisible, never revealed.
    expect((await idsOf('seller2', `orderNumber=${one.erpNumber}`)).total).toBe(0);
  });

  it('invoiceNumber matches the order invoice number and is returned in the item', async () => {
    const { db } = ctx.database.handle;
    await db.update(salesOrder).set({ erpInvoiceNumber: 424242 }).where(eq(salesOrder.id, ids.invoiced!));
    expect((await idsOf('seller1', 'invoiceNumber=424242')).ids).toEqual([ids.invoiced]);
    const item = (await page('seller1', 'invoiceNumber=424242')).items[0] as unknown as { invoiceNumber: number | null; sellerName: string | null };
    expect(item.invoiceNumber).toBe(424242);
    expect(typeof item.sellerName).toBe('string');
    expect((await idsOf('seller2', 'invoiceNumber=424242')).total).toBe(0);
  });

  it('kind splits the list into quotes and sale orders', async () => {
    const all = (await page('seller1', 'pageSize=1')).total;
    const quotes = (await page('seller1', 'kind=quote&pageSize=1')).total;
    const sales = (await page('seller1', 'kind=order&pageSize=1')).total;
    expect(quotes + sales).toBe(all);
    expect((await ctx.call('seller1', 'GET', '/orders?kind=nota')).status).toBe(400);
  });
});
