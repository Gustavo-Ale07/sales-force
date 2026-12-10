import {
  erpCustomer,
  erpPanelCommission,
  erpPanelCommissionBilling,
  erpPanelCommissionNote,
  erpPanelDocument,
  erpPanelInvoicedWeek,
  erpPanelOrderBalance,
  erpPanelPurchaseMonth,
  erpPanelSeller,
  syncState,
} from '@salesforce/db';
import { randomUUID } from 'node:crypto';
import { ManagementDetailSchema, type ManagementDetail, type ManagementDetailCard } from '@salesforce/contracts';
import { invoicedWeeksFromDocuments, orderBalancesFromDocuments, commissionBucketsFromNotes } from '@salesforce/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_PASSWORD, createTestAccount } from '../helpers/auth.js';
import { loginCookie, startAuthApp } from '../helpers/auth-app.js';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/** Detail behind the number cards: it must add up to what each tab shows. Synthetic values; clock 2026-09-21. */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

const SEPTEMBER = '2026-09-01';
const WEEK = '2026-09-21';

type Doc = { id: number; seller: number; customer: number; amount: string; month?: string; week?: string; order?: number; earlier?: boolean; billed?: string };

const INVOICES: Doc[] = [
  { id: 1, seller: 103, customer: 9001, amount: '1000.10', week: '2026-09-07', order: 501 },
  { id: 2, seller: 103, customer: 9002, amount: '200.20', week: WEEK, order: 502, earlier: true },
  { id: 3, seller: 107, customer: 9005, amount: '300.30', week: WEEK },
  { id: 4, seller: 0, customer: 999_999, amount: '50.00', week: '2026-09-14' },
  { id: 5, seller: 103, customer: 9001, amount: '777.00', month: '2026-08-01', week: '2026-08-03' },
];
const ORDERS: Doc[] = [
  { id: 601, seller: 103, customer: 9001, amount: '400.40' },
  { id: 602, seller: 107, customer: 9005, amount: '60.00', month: '2026-08-01' },
  // Billed within September: no longer open.
  { id: 502, seller: 103, customer: 9002, amount: '200.20', month: '2026-08-01', billed: SEPTEMBER },
];
const NOTES = [
  { nunota: 1, seller: 103, customer: 9001, rate: '3.00', promo: false, commission: '30.00' },
  { nunota: 1, seller: 103, customer: 9001, rate: '5.00', promo: false, commission: '5.50' },
  { nunota: 1, seller: 103, customer: 9001, rate: '3.00', promo: true, commission: '7.00' },
  { nunota: 3, seller: 107, customer: 9005, rate: '3.00', promo: false, commission: '-4.00' },
];

async function seed(): Promise<void> {
  const db = ctx.database.handle.db;
  const syncedAt = ctx.clock.fn();
  const seller = (sellerCode: number, nickname: string, groupCode: number | null) => ({
    sellerCode,
    nickname,
    userName: null,
    supervisorCode: null,
    supervisorName: null,
    regionName: null,
    groupCode,
    groupName: groupCode === null ? null : 'GRUPO',
    syncedAt,
  });
  await db.insert(erpPanelSeller).values([seller(103, 'ZULMIRA', 2), seller(107, 'ANTONIO', null)]);
  const customer = (code: number, state: string, city: string, neighborhood: string, sellerCode: number) => ({
    code,
    name: `MARCADOR ${code}`,
    state,
    city,
    neighborhood,
    sellerCode,
    active: true,
    isCustomer: true,
    contentHash: 'x',
    syncedAt,
  });
  await db.insert(erpCustomer).values([
    customer(9001, 'AC', 'RIO BRANCO', 'CENTRO', 103),
    customer(9002, 'AC', 'Rio Branco ', 'Centro', 107),
    customer(9005, 'BA', 'SALVADOR', 'BARRA', 107),
    customer(9006, 'BA', 'SALVADOR', 'BARRA', 103),
    customer(9007, 'BA', 'SALVADOR', 'BARRA', 103),
  ]);

  const document = (kind: 'invoice' | 'order', d: Doc) => ({
    kind,
    nunota: d.id,
    number: d.id * 10,
    sellerCode: d.seller,
    customerCode: d.customer,
    date: d.month ?? '2026-09-10',
    month: d.month ?? SEPTEMBER,
    weekStart: d.week ?? '2026-09-07',
    amount: d.amount,
    orderNunota: kind === 'order' ? d.id : (d.order ?? null),
    fromEarlier: d.earlier ?? false,
    billedMonth: d.billed ?? null,
    syncedAt,
  });
  const invoices = INVOICES.map((d) => document('invoice', d));
  const orders = ORDERS.map((d) => document('order', d));
  await db.insert(erpPanelDocument).values([...invoices, ...orders]);

  // The summaries, derived from the documents exactly as the sync does.
  const asDomain = (rows: ReturnType<typeof document>[]) =>
    rows.map(({ nunota, orderNunota, month, billedMonth, ...row }) => ({
      ...row,
      documentId: nunota,
      orderId: orderNunota,
      month: month.slice(0, 7),
      billedMonth: billedMonth?.slice(0, 7) ?? null,
    }));
  await db.insert(erpPanelInvoicedWeek).values(invoicedWeeksFromDocuments(asDomain(invoices)).map((row) => ({ ...row, month: `${row.month}-01`, syncedAt })));
  await db.insert(erpPanelOrderBalance).values(
    orderBalancesFromDocuments(asDomain(orders)).map((row) => ({
      ...row,
      orderMonth: `${row.orderMonth}-01`,
      billedMonth: row.billedMonth === null ? null : `${row.billedMonth}-01`,
      syncedAt,
    })),
  );

  const notes = NOTES.map((n) => ({
    documentId: n.nunota,
    number: n.nunota * 10,
    sellerCode: n.seller,
    customerCode: n.customer,
    date: '2026-09-10',
    month: '2026-09',
    ratePercent: n.rate,
    promo: n.promo,
    discountFrom: '0.00',
    discountTo: '1.00',
    base: '100.00',
    discountWeight: '0.0000',
    commission: n.commission,
  }));
  await db.insert(erpPanelCommissionNote).values(notes.map(({ documentId, month, ...n }) => ({ ...n, nunota: documentId, month: `${month}-01`, syncedAt })));
  await db.insert(erpPanelCommission).values(commissionBucketsFromNotes(notes).map((row) => ({ ...row, month: `${row.month}-01`, syncedAt })));
  await db.insert(erpPanelCommissionBilling).values([
    { sellerCode: 103, month: SEPTEMBER, commission: '100.00', syncedAt },
    { sellerCode: 107, month: SEPTEMBER, commission: '11.11', syncedAt },
  ]);

  // 9001 new, 9002 reactivated, 9005 active, 9006 at risk, 9007 stopped.
  const purchase = (customerCode: number, month: string, amount: string) => ({ customerCode, month, amount, documents: 1, syncedAt });
  await db.insert(erpPanelPurchaseMonth).values([
    purchase(9001, SEPTEMBER, '1000.10'),
    purchase(9002, '2025-11-01', '10.00'),
    purchase(9002, SEPTEMBER, '200.20'),
    purchase(9005, '2026-08-01', '5.00'),
    purchase(9005, SEPTEMBER, '300.30'),
    purchase(9006, '2026-05-01', '80.00'),
    purchase(9007, '2025-10-01', '40.00'),
  ]);

  await db.insert(syncState).values(
    ['managementInvoiced', 'managementOrders', 'managementSellers', 'managementPurchases', 'managementCommission'].map((entity) => ({
      entity,
      status: 'succeeded' as const,
      lastSuccessAt: syncedAt,
      lastAttemptAt: syncedAt,
      rowCount: 1,
    })),
  );
}

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  await seed();
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const cents = (values: readonly string[]) => values.reduce((sum, value) => sum + Math.round(Number(value) * 100), 0);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function tab(path: string): Promise<any> {
  const { status, body } = await ctx.call('manager', 'GET', path);
  expect(status, path).toBe(200);
  return body;
}

/** The detail of a card, already checked against its own sum rules. */
async function detail(card: ManagementDetailCard, query = ''): Promise<ManagementDetail> {
  const body = (await tab(`/management/detail?card=${card}${query}`)) as ManagementDetail;
  expect(ManagementDetailSchema.safeParse(body).success, card).toBe(true);
  expect(cents(body.bySeller.map((row) => row.value)), `${card} bySeller`).toBe(cents([body.total]));
  if (body.unit === 'count') expect(body.items.length, `${card} items`).toBe(Number(body.total));
  else if (card !== 'monthSales') expect(cents(body.items.map((item) => item.value)), `${card} items`).toBe(cents([body.total]));
  return body;
}

describe('access and query', () => {
  it('refuses seller and admin', async () => {
    for (const who of ['seller1', 'admin'] as const) {
      expect((await ctx.call(who, 'GET', '/management/detail?card=invoiced')).status, who).toBe(403);
    }
  });

  it('refuses a manager outside the login list', async () => {
    const closers: (() => Promise<unknown>)[] = [];
    try {
      const app = await startAuthApp(postgres, closers, { managementPanelLogins: ['sup'] });
      await createTestAccount(app.database.handle, { username: 'outro.detalhe', role: 'manager' }, app.clock.fn);
      const cookie = await loginCookie(app, 'outro.detalhe', TEST_PASSWORD);
      const response = await app.app.inject({ method: 'GET', url: '/api/v1/management/detail?card=invoiced', headers: { cookie } });
      expect(response.statusCode).toBe(403);
    } finally {
      for (const close of closers.reverse()) await close();
    }
  });

  it('takes an area only for the invoiced card, with its parents', async () => {
    for (const query of ['card=openOrders&uf=AC', 'card=invoiced&city=Rio', 'card=invoiced&uf=AC&neighborhood=Centro', 'card=nope', '']) {
      expect((await ctx.call('manager', 'GET', `/management/detail?${query}`)).status, query).toBe(400);
    }
  });
});

describe('month cards', () => {
  const FIELDS = [
    ['invoiced', 'invoiced'],
    ['invoicedWeek', 'week'],
    ['openOrders', 'openOrders'],
    ['previousBalance', 'previousBalance'],
    ['monthSales', 'monthSales'],
  ] as const;

  it('equal the month tab, whole, filtered and per representative', async () => {
    const month = await tab('/management/month');
    const filtered = await tab('/management/month?group=2');
    for (const [card, field] of FIELDS) {
      expect((await detail(card)).total, card).toBe(month.total[field]);
      expect((await detail(card, '&group=2')).total, card).toBe(filtered.total[field]);
      for (const row of month.sellers) {
        expect((await detail(card, `&seller=${row.sellerCode}`)).total, `${card} ${row.sellerCode}`).toBe(row.figures[field]);
      }
    }
  });

  it('lists the documents behind each number', async () => {
    const invoiced = await detail('invoiced');
    expect(invoiced.total).toBe('1550.60');
    expect(invoiced.items[0]).toEqual({
      key: 'invoice-1',
      kind: 'document',
      number: 10,
      customerCode: 9001,
      customerName: 'MARCADOR 9001',
      sellerName: 'Zulmira',
      date: '2026-09-10',
      value: '1000.10',
      orderId: null,
    });
    expect((await detail('invoicedWeek')).items.map((item) => item.number)).toEqual([30, 20]);
    expect((await detail('previousBalance')).items.map((item) => [item.number, item.value])).toEqual([[502, '200.20'], [602, '60.00']]);
    // An order shows its ERP single number, as in "Vendas".
    expect((await detail('openOrders')).items.map((item) => item.number)).toEqual([601, 602]);
    const sales = await detail('monthSales');
    expect(sales.items).toEqual([]);
    expect(sales.parts.map((part) => [part.card, part.sign])).toEqual([['invoiced', 1], ['openOrders', 1], ['previousBalance', -1]]);
    expect(sales.parts.reduce((sum, part) => sum + part.sign * cents([part.value]), 0)).toBe(cents([sales.total]));
    for (const part of sales.parts) expect((await detail(part.card)).total).toBe(part.value);
  });
});

describe('Force order link', () => {
  it('offers the order that has the ERP number, unless it was removed from the ERP', async () => {
    const insert = async (erpNumber: number, removed: boolean): Promise<string> => {
      const id = randomUUID();
      await ctx.database.handle.pool.query(
        `INSERT INTO sales_order (id, customer_code, seller_code, created_by_account_id, status, negotiation_type_code, client_request_id, config_version_id, dataset_origin, erp_environment, external_origin_id, erp_number, erp_removed_at, estimated_total, created_at, updated_at)
         VALUES ($1, 9001, 103, $2, 'sent', 2, $3, $4, 'sankhya', 'sandbox', $5, $6, $7, '1.00', $8, $8)`,
        [id, Object.values(ctx.accounts.ids)[0], randomUUID(), ctx.accounts.configVersionId, id, erpNumber, removed ? ctx.clock.fn() : null, ctx.clock.fn()],
      );
      return id;
    };
    const fromNote = await insert(501, false);
    const open = await insert(601, false);
    await insert(502, true);
    const orderIds = async (card: ManagementDetailCard) => new Map((await detail(card)).items.map((item) => [item.key, item.orderId]));
    expect((await orderIds('invoiced')).get('invoice-1')).toBe(fromNote);
    expect((await orderIds('invoiced')).get('invoice-2')).toBeNull();
    expect((await orderIds('openOrders')).get('order-601')).toBe(open);
    expect((await orderIds('commissionPayable')).get('note-1-103')).toBe(fromNote);
  });
});

describe('regions', () => {
  it('equals the regions tab at every area', async () => {
    for (const area of ['&uf=AC', '&uf=AC&city=Rio%20Branco', '&uf=AC&city=rio%20branco&neighborhood=CENTRO', '&uf=BA', '&uf=AC&group=2']) {
      const regions = await tab(`/management/regions?${area.slice(1)}`);
      expect((await detail('invoiced', area)).total, area).toBe(regions.value);
    }
    expect((await detail('invoiced', '&uf=AC')).total).toBe('1200.30');
    expect((await tab('/management/regions')).value).toBe((await detail('invoiced')).total);
  });

  it('follows the regions rule for the whole country, with and without a filter', async () => {
    for (const filter of ['', '&group=2']) {
      const regions = await tab(`/management/regions?${filter.slice(1)}`);
      const listed = await detail('invoiced', `&scope=region${filter}`);
      expect(listed.total, filter).toBe(regions.value);
    }
  });
});

describe('customer cards', () => {
  it('equal the customers tab and list the whole of it', async () => {
    for (const query of ['', '&group=2']) {
      const customers = await tab(`/management/customers?${query.slice(1)}`);
      for (const card of ['newCustomers', 'reactivated', 'atRisk', 'stopped'] as const) {
        expect((await detail(card, query)).total, `${card}${query}`).toBe(String(customers[card].value));
      }
    }
    expect((await detail('newCustomers')).items).toMatchObject([{ kind: 'customer', customerCode: 9001, date: '2026-09', value: '1000.10' }]);
    expect((await detail('reactivated')).items).toMatchObject([{ customerCode: 9002, date: '2026-09', value: '200.20' }]);
    expect((await detail('atRisk')).items).toMatchObject([{ customerCode: 9006, date: '2026-05', value: '6.67', sellerName: 'Zulmira' }]);
    expect((await detail('stopped')).items).toMatchObject([{ customerCode: 9007, date: '2025-10', value: '3.33' }]);
    expect((await detail('stopped', '&seller=107')).total).toBe('0');
  });
});

describe('commission cards', () => {
  const FIELDS = [
    ['commissionConventional', 'conventional'],
    ['commissionPromo', 'promo'],
    ['commissionBilling', 'billing'],
    ['commissionPayable', 'payable'],
  ] as const;

  it('equal the commission tab, whole, filtered and per representative', async () => {
    const commission = await tab('/management/commission');
    const filtered = await tab('/management/commission?group=2');
    for (const [card, field] of FIELDS) {
      expect((await detail(card)).total, card).toBe(commission.total[field]);
      expect((await detail(card, '&group=2')).total, card).toBe(filtered.total[field]);
      for (const row of commission.sellers) {
        expect((await detail(card, `&seller=${row.sellerCode}`)).total, `${card} ${row.sellerCode}`).toBe(row[field]);
      }
    }
  });

  it('has one item per note and one billing item per representative', async () => {
    const payable = await detail('commissionPayable');
    expect(payable.items.map((item) => [item.kind, item.number, item.value])).toEqual([
      ['billing', null, '100.00'],
      ['document', 10, '42.50'],
      ['billing', null, '11.11'],
      ['document', 30, '-4.00'],
    ]);
    expect((await detail('commissionBilling')).items.map((item) => item.kind)).toEqual(['billing', 'billing']);
    expect((await detail('commissionPromo')).items.map((item) => item.value)).toEqual(['7.00']);
  });
});
