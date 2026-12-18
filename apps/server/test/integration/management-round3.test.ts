import { randomUUID } from 'node:crypto';
import {
  CommissionSimulationSchema,
  ManagementCommissionSchema,
  ManagementDetailSchema,
  ManagementOrderCommissionSchema,
  ManagementProductsSchema,
  routes,
  type ManagementDetail,
} from '@salesforce/contracts';
import {
  auditLog,
  erpCommissionBand,
  erpCommissionCheck,
  erpCommissionRule,
  erpCommissionRuleGroup,
  erpCommissionRuleSeller,
  erpCustomer,
  erpPanelCommission,
  erpPanelCommissionBilling,
  erpPanelCommissionLine,
  erpPanelInvoicedWeek,
  erpPanelItemSale,
  erpPanelProductMonth,
  erpPanelPurchaseMonth,
  erpPanelSeller,
  erpProduct,
  erpProductGroup,
  erpSeller,
  erpSellerGoal,
  syncState,
} from '@salesforce/db';
import { eq } from 'drizzle-orm';
import readXlsxFile from 'read-excel-file/node';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROUTE_POLICY } from '../../src/iam/policy.js';
import { TEST_PASSWORD, createTestAccount } from '../helpers/auth.js';
import { loginCookie, startAuthApp } from '../helpers/auth-app.js';
import { restrictedKeys, startCommercialApp, type CommercialApp, type Who } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/**
 * Panel round 3: ABC curve, commission bands and forecast, order commission, simulator, the new card details, the active
 * seller rule and the proof that no commission reaches a seller. Synthetic values; clock 2026-09-21.
 */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

const SELLER = 103;
const OTHER = 107;
/** Inactive in the ERP: with value, and with none. */
const OLD_WITH_VALUE = 990;
const OLD_EMPTY = 991;
const PRODUCTS = [880001, 880002, 880003];
const CUSTOMERS = [980001, 980002, 980003];
const SEPTEMBER = '2026-09-01';

/** Texts and values that exist ONLY in commission data: any appearance in a seller payload is a leak. */
const MARKERS = ['REGRA-SECRETA', '7.3190', '7.319', '731973.11', '613379', '424242.42', '515151.51'];

const ORDER_ID = randomUUID();

const get = (who: Who, url: string) => ctx.call(who, 'GET', url);
const cents = (values: readonly string[]) => values.reduce((sum, value) => sum + Math.round(Number(value) * 100), 0);

async function seed(): Promise<void> {
  const db = ctx.database.handle.db;
  const syncedAt = ctx.clock.fn();
  const mirror = { contentHash: 'x', syncedAt };

  await db.insert(erpSeller).values([
    { code: OLD_WITH_VALUE, name: 'ANTIGO COM VALOR', active: false, ...mirror },
    { code: OLD_EMPTY, name: 'ANTIGO VAZIO', active: false, ...mirror },
  ]);
  const panelSeller = (sellerCode: number, nickname: string) => ({ sellerCode, nickname, syncedAt });
  await db.insert(erpPanelSeller).values([
    panelSeller(SELLER, 'ZULMIRA'),
    panelSeller(OTHER, 'ANTONIO'),
    panelSeller(OLD_WITH_VALUE, 'ANTIGO COM VALOR'),
    panelSeller(OLD_EMPTY, 'ANTIGO VAZIO'),
  ]);

  await db.insert(erpProductGroup).values([
    { code: 880500, name: 'GRUPO PAI', parentCode: null, degree: 1, analytic: false, active: true, ...mirror },
    { code: 880501, name: 'SUBGRUPO', parentCode: 880500, degree: 2, analytic: true, active: true, ...mirror },
    { code: 880600, name: 'OUTRO PAI', parentCode: null, degree: 1, analytic: false, active: true, ...mirror },
    { code: 880601, name: 'OUTRO SUB', parentCode: 880600, degree: 2, analytic: true, active: true, ...mirror },
  ]);
  const product = (code: number, groupCode: number) => ({ code, description: `PRODUTO ${code}`, groupCode, usageCode: 'R', active: true, ...mirror });
  await db.insert(erpProduct).values([product(880001, 880501), product(880002, 880601), product(880003, 880601)]);
  await db.insert(erpCustomer).values(
    CUSTOMERS.map((code, index) => ({
      code,
      name: `CLIENTE ${code}`,
      sellerCode: index === 2 ? OLD_EMPTY : SELLER,
      active: true,
      isCustomer: true,
      ...mirror,
    })),
  );

  // Wallet: one bought this month, one stopped, the third (of an inactive seller) stopped as well.
  const buy = (customerCode: number, month: string) => ({ customerCode, month: `${month}-01`, amount: '10.00', documents: 1, syncedAt });
  await db.insert(erpPanelPurchaseMonth).values([buy(980001, '2026-09'), buy(980002, '2025-10'), buy(980003, '2025-10')]);

  const week = (sellerCode: number, month: string, invoiced: string) => ({
    sellerCode,
    month: `${month}-01`,
    weekStart: `${month}-07`,
    invoiced,
    invoicedFromEarlier: '0.00',
    syncedAt,
  });
  await db.insert(erpPanelInvoicedWeek).values([
    week(SELLER, '2026-09', '1200.00'),
    week(SELLER, '2026-08', '1000.00'),
    week(SELLER, '2026-03', '1000.00'),
    week(OLD_WITH_VALUE, '2026-09', '50.00'),
  ]);
  await db.insert(erpSellerGoal).values([
    { sellerCode: OLD_EMPTY, month: SEPTEMBER, revenueTarget: '900.00', quantityTarget: '0', goalScope: 'general', syncedAt },
  ]);
  await db.insert(erpPanelProductMonth).values([
    { sellerCode: SELLER, month: SEPTEMBER, productCode: 880001, amount: '900.00', syncedAt },
    { sellerCode: SELLER, month: SEPTEMBER, productCode: 880002, amount: '300.00', syncedAt },
  ]);

  const sale = (month: string, sellerCode: number, customerCode: number, productCode: number, amount: string) => ({
    month: `${month}-01`,
    sellerCode,
    customerCode,
    productCode,
    amount,
    syncedAt,
  });
  await db.insert(erpPanelItemSale).values([
    sale('2026-09', SELLER, 980001, 880001, '700.00'),
    sale('2026-09', OTHER, 980002, 880001, '100.00'),
    sale('2026-09', SELLER, 980001, 880002, '150.00'),
    sale('2026-09', SELLER, 980001, 880003, '50.00'),
    sale('2026-07', OTHER, 980002, 880003, '2000.00'),
  ]);

  // Commission: general rule, a restricted one over the parent group of 880001, and a billing rule for SELLER.
  await db.insert(erpCommissionRule).values([
    { code: 1, name: 'REGRA-SECRETA GERAL', kind: 'item', syncedAt },
    { code: 2, name: 'REGRA-SECRETA GRUPO', kind: 'item', syncedAt },
    { code: 5, name: 'REGRA-SECRETA FATURAMENTO', kind: 'billing', syncedAt },
  ]);
  const band = (ruleCode: number, id: number, rate: string, ceiling: string, basis = 'discount') => ({
    ruleCode,
    id,
    rate,
    rateType: 'percent',
    basis,
    ceiling,
    syncedAt,
  });
  await db.insert(erpCommissionBand).values([
    band(1, 1, '10', '0'),
    band(1, 2, '7.319', '5.1'),
    band(2, 1, '4', '10'),
    band(5, 1, '1', '100000000', 'value'),
  ]);
  await db.insert(erpCommissionRuleGroup).values({ ruleCode: 2, groupCode: 880500, syncedAt });
  await db.insert(erpCommissionRuleSeller).values({ ruleCode: 5, sellerCode: 9990001, syncedAt });

  await db.insert(erpPanelCommission).values({
    sellerCode: SELLER,
    month: SEPTEMBER,
    ratePercent: '10.00',
    promo: false,
    discountFrom: '0.00',
    discountTo: '3.00',
    base: '1000.00',
    discountWeight: '0.0000',
    commission: '731973.11',
    syncedAt,
  });
  await db.insert(erpPanelCommissionBilling).values({ sellerCode: SELLER, month: SEPTEMBER, commission: '613379.00', syncedAt });
  const line = (source: string, nunota: number, sellerCode: number, over: Partial<typeof erpPanelCommissionLine.$inferInsert>) => ({
    source,
    nunota,
    number: nunota,
    sellerCode,
    customerCode: 980001,
    date: '2026-09-10',
    month: SEPTEMBER,
    promo: false,
    productGroup: 0,
    discountPercent: '0',
    items: 1,
    base: '1000.00',
    commission: '731973.11',
    syncedAt,
    ...over,
  });
  await db.insert(erpPanelCommissionLine).values([
    line('invoice', 1, SELLER, {}),
    line('open', 2, SELLER, { base: '500.00', commission: '424242.42' }),
    // An older open order counts; a later one does not.
    line('open', 3, OTHER, { month: '2026-08-01', base: '10.00', commission: '515151.51' }),
    line('open', 4, OTHER, { month: '2026-10-01', base: '10.00', commission: '999.00' }),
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

  // An order of SELLER: 880001 (restricted rule) at 8 % and 880002 (general rule) at 3 %.
  const pool = ctx.database.handle.pool;
  await pool.query(
    `INSERT INTO sales_order (id, customer_code, seller_code, created_by_account_id, status, client_request_id, config_version_id, estimated_total, created_at, updated_at)
     VALUES ($1, 980001, $2, $3, 'draft', $4, $5, '1214.00', $6, $6)`,
    [ORDER_ID, SELLER, ctx.accounts.ids['seller1'] ?? Object.values(ctx.accounts.ids)[0], randomUUID(), ctx.accounts.configVersionId, syncedAt],
  );
  for (const [lineNo, productCode, quantity, price, discount, total] of [
    [1, 880001, '10', '100', '8', '920.00'],
    [2, 880002, '3', '101.0309', '3', '294.00'],
  ] as const) {
    await pool.query(
      `INSERT INTO sales_order_item (id, order_id, line_no, product_code, product_description, quantity, unit_list_price, price_state, discount_percent, estimated_line_total)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'priced', $8, $9)`,
      [randomUUID(), ORDER_ID, lineNo, productCode, `PRODUTO ${productCode}`, quantity, price, discount, total],
    );
  }
}

const setCheck = async (ok: boolean) => {
  const db = ctx.database.handle.db;
  await db.delete(erpCommissionCheck);
  await db.insert(erpCommissionCheck).values({ id: 1, ok, checked: 10, mismatched: ok ? 0 : 3, syncedAt: ctx.clock.fn() });
};

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  await seed();
  await setCheck(true);
}, 240_000);

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const SIMULATION = {
  sellerCode: SELLER,
  lines: [
    { productCode: 880001, gross: '1000.00', discountPercent: '8' },
    { productCode: null, gross: '100.00', discountPercent: '3' },
  ],
  scenarios: [{ discountPercent: null }, { discountPercent: '0' }],
};

describe('access to the new routes', () => {
  const calls: [string, 'GET' | 'POST', string, unknown?][] = [
    ['products', 'GET', '/management/products'],
    ['products export', 'GET', '/management/products.xlsx'],
    ['order commission', 'GET', `/management/orders/${ORDER_ID}/commission`],
    ['simulation', 'POST', '/management/commission/simulate', SIMULATION],
  ];

  it('refuses every profile that is not the manager, without data', async () => {
    for (const [label, method, url, body] of calls) {
      for (const who of ['seller1', 'seller2', 'admin'] as const) {
        const response = await ctx.call(who, method, url, body);
        expect(response.status, `${who} ${label}`).toBe(403);
        for (const marker of [...MARKERS, 'PRODUTO']) expect(response.response.body, `${who} ${label}`).not.toContain(marker);
      }
      const anonymous = await ctx.app.inject({ method, url: `/api/v1${url}`, ...(body === undefined ? {} : { payload: body as object }) });
      expect(anonymous.statusCode, `anonymous ${label}`).toBe(401);
    }
  });

  it('refuses operations, technical and a manager outside the login list', async () => {
    const closers: (() => Promise<unknown>)[] = [];
    try {
      const app = await startAuthApp(postgres, closers, { managementPanelLogins: ['sup'] });
      for (const [username, role] of [['outro.gerente3', 'manager'], ['ops3', 'operations'], ['tec3', 'technical']] as const) {
        await createTestAccount(app.database.handle, { username, role }, app.clock.fn);
        const cookie = await loginCookie(app, username, TEST_PASSWORD);
        for (const [label, method, url, body] of calls) {
          const response = await app.app.inject({
            method,
            url: `/api/v1${url}`,
            headers: { cookie },
            ...(body === undefined ? {} : { payload: body as object }),
          });
          expect(response.statusCode, `${username} ${label}`).toBe(403);
        }
      }
    } finally {
      for (const close of closers.reverse()) await close();
    }
  });

  it('refuses a cross-site simulation', async () => {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/management/commission/simulate',
      headers: { cookie: ctx.cookies.manager, origin: 'https://attacker.example' },
      payload: SIMULATION,
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('ABC curve', () => {
  const products = async (query = '') => {
    const { status, body } = await get('manager', `/management/products${query}`);
    expect(status, query).toBe(200);
    expect(ManagementProductsSchema.safeParse(body).success).toBe(true);
    return body;
  };

  it('classifies the invoiced value of the month and offers the filters', async () => {
    const body = await products();
    expect(body).toMatchObject({ month: '2026-09', period: 'month', from: '2026-09', to: '2026-09', total: '1000.00', customerName: null });
    expect(body.items.map((item: { productCode: number; value: string; abc: string }) => [item.productCode, item.value, item.abc])).toEqual([
      [880001, '800.00', 'A'],
      [880002, '150.00', 'B'],
      [880003, '50.00', 'C'],
    ]);
    expect(body.classes.map((entry: { count: number; value: string }) => [entry.count, entry.value])).toEqual([[1, '800.00'], [1, '150.00'], [1, '50.00']]);
    expect(body.productGroups.map((group: { code: number }) => group.code).sort()).toEqual([880500, 880600]);
    expect(body.productSubgroups).toContainEqual({ code: 880501, name: 'SUBGRUPO', groupCode: 880500 });
    expect(body.sellers.map((seller: { code: number }) => seller.code).sort()).toEqual([SELLER, OTHER].sort());
  });

  it('applies period and filters, covering only what the ERP has', async () => {
    expect(await products('?period=quarter')).toMatchObject({ from: '2026-07', total: '3000.00' });
    expect(await products('?period=year')).toMatchObject({ from: '2026-07', total: '3000.00' });
    expect(await products(`?seller=${OTHER}`)).toMatchObject({ total: '100.00' });
    expect(await products('?productGroup=880600')).toMatchObject({ total: '200.00' });
    expect(await products('?productSubgroup=880501')).toMatchObject({ total: '800.00' });
    expect(await products('?customer=980002')).toMatchObject({ total: '100.00', customerName: 'CLIENTE 980002' });
  });

  it('has details that equal their cards under every filter', async () => {
    for (const query of ['', '&period=quarter', `&seller=${SELLER}`, '&productGroup=880600', '&customer=980001', '&productSubgroup=880501&period=semester']) {
      const view = await products(`?${query.slice(1)}`);
      for (const abc of ['A', 'B', 'C']) {
        const { status, body } = await get('manager', `/management/detail?card=abc${abc}${query}`);
        expect(status, `${abc}${query}`).toBe(200);
        expect(ManagementDetailSchema.safeParse(body).success).toBe(true);
        const card = view.classes.find((entry: { abc: string }) => entry.abc === abc);
        const detail = body as ManagementDetail;
        expect([detail.unit, detail.total], `${abc}${query}`).toEqual(['money', card.value]);
        expect(detail.items.length).toBe(card.count);
        expect(cents(detail.items.map((item) => item.value))).toBe(cents([card.value]));
        expect(cents(detail.bySeller.map((row) => row.value))).toBe(cents([card.value]));
        expect(detail.items.every((item) => item.kind === 'product' && item.label?.startsWith('PRODUTO'))).toBe(true);
      }
    }
  });

  it('exports the table and audits it without content', async () => {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/v1/management/products.xlsx', headers: { cookie: ctx.cookies.manager } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe('attachment; filename="gestao-produtos-2026-09.xlsx"');
    expect(response.headers['cache-control']).toBe('no-store');
    const [sheet] = (await readXlsxFile(response.rawPayload)) as { data: unknown[][] }[];
    expect(sheet?.data[0]).toEqual(['Código', 'Produto', 'Valor', 'Participação', 'Participação acumulada', 'Classe']);
    expect(sheet?.data[1]).toEqual([880001, 'PRODUTO 880001', 800, 80, 80, 'A']);
    const rows = await ctx.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'data.exported'));
    expect(JSON.stringify(rows)).toContain('management_products');
    expect(JSON.stringify(rows)).not.toContain('PRODUTO');
  });
});

describe('cards of one representative', () => {
  const detail = async (query: string): Promise<ManagementDetail> => {
    const { status, body } = await get('manager', `/management/detail?${query}`);
    expect(status, query).toBe(200);
    expect(ManagementDetailSchema.safeParse(body).success).toBe(true);
    return body as ManagementDetail;
  };

  it('lists the served customers, products sold and months behind the performance, equal to the cards', async () => {
    const { body: seller } = await get('manager', `/management/sellers/${SELLER}`);

    const served = await detail(`card=servedCustomers&seller=${SELLER}`);
    expect([served.unit, served.total]).toEqual(['count', String(seller.portfolio.served)]);
    expect(served.items.map((item) => [item.kind, item.customerCode, item.value])).toEqual([['customer', 980001, '10.00']]);

    const sold = await detail(`card=productsSold&seller=${SELLER}`);
    expect([sold.unit, sold.total]).toEqual(['count', String(seller.productCount)]);
    expect(sold.items.map((item) => [item.kind, item.label, item.value])).toEqual([
      ['product', 'PRODUTO 880001', '900.00'],
      ['product', 'PRODUTO 880002', '300.00'],
    ]);

    const performance = await detail(`card=performance&seller=${SELLER}`);
    expect([performance.unit, performance.total]).toEqual(['percent', seller.performance.percent]);
    expect(performance.items.map((item) => item.date)).toEqual(['2026-07', '2026-08']);
    expect(performance.items.every((item) => item.kind === 'month')).toBe(true);
    // Months before July 2026 are ignored: 1000 / 2 prorated to the 14 of 21 worked days gone by 2026-09-21 (07/09 is a holiday) = 333.33; September (1200) is +260.0% against it.
    expect([performance.average, performance.total]).toEqual(['333.33', '260.0']);
  });

  it('needs the representative where the card is one', async () => {
    for (const card of ['productsSold', 'performance']) expect((await get('manager', `/management/detail?card=${card}`)).status).toBe(400);
  });
});

describe('inactive sellers', () => {
  const codes = (rows: { sellerCode: number }[]) => rows.map((row) => row.sellerCode);

  it('keeps one only with something to show in the month; totals keep everything', async () => {
    const month = (await get('manager', '/management/month')).body;
    expect(codes(month.sellers)).toContain(OLD_WITH_VALUE);
    expect(codes(month.sellers)).not.toContain(OLD_EMPTY);
    expect(month.total).toMatchObject({ invoiced: '1250.00', goal: '900.00' });

    const customers = (await get('manager', '/management/customers')).body;
    expect(codes(customers.bySeller)).toEqual([SELLER]);
    expect(customers.counts.stopped).toBe(2);
  });
});

describe('commission tab', () => {
  it('shows the registered bands and the forecast, also in the spreadsheet', async () => {
    const { status, body } = await get('manager', '/management/commission');
    expect(status).toBe(200);
    expect(ManagementCommissionSchema.safeParse(body).success).toBe(true);
    const seller = body.sellers.find((row: { sellerCode: number }) => row.sellerCode === SELLER);
    expect(seller.bands).toEqual([
      {
        ruleCode: 1,
        ruleName: 'REGRA-SECRETA GERAL',
        groups: [],
        floorPercent: null,
        ceilingPercent: '0.00',
        ratePercent: '10.00',
        base: '1000.00',
        value: '731973.11',
      },
    ]);
    // 731973.11 invoiced + 424242.42 open + the ERP billing figure (the billing rule is linked to another seller, so no recompute).
    expect(seller).toMatchObject({ payable: '1345352.11', forecast: '1769594.53' });
    const other = body.sellers.find((row: { sellerCode: number }) => row.sellerCode === OTHER);
    expect(other).toMatchObject({ payable: '0.00', forecast: '515151.51' });
    expect(body.total.forecast).toBe('2284746.04');

    const file = await ctx.app.inject({ method: 'GET', url: '/api/v1/management/commission.xlsx', headers: { cookie: ctx.cookies.manager } });
    const [sheet] = (await readXlsxFile(file.rawPayload)) as { data: unknown[][] }[];
    expect(sheet?.data[0]?.at(-1)).toBe('Previsto');
    expect(sheet?.data[1]?.at(-1)).toBe(2284746.04);
  });
});

describe('order commission and simulator', () => {
  it('prices the order with its current discounts', async () => {
    const { status, body } = await get('manager', `/management/orders/${ORDER_ID}/commission`);
    expect(status).toBe(200);
    expect(ManagementOrderCommissionSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ available: true, sellerCode: SELLER, sellerName: 'Zulmira', base: '1214.00', commission: '58.32' });
    expect(body.lines).toMatchObject([
      { productCode: 880001, gross: '1000.00', base: '920.00', ratePercent: '4.00', commission: '36.80', ruleName: 'REGRA-SECRETA GRUPO' },
      { productCode: 880002, gross: '303.09', base: '294.00', ratePercent: '7.32', commission: '21.52', ruleName: 'REGRA-SECRETA GERAL' },
    ]);
  });

  it('answers 404 for an unknown order', async () => {
    expect((await get('manager', `/management/orders/${randomUUID()}/commission`)).status).toBe(404);
  });

  it('simulates scenarios and writes nothing', async () => {
    const counts = async () =>
      (
        await ctx.database.handle.pool.query(
          'select (select count(*) from audit_log) as audit, (select count(*) from sales_order) as orders, (select max(version) from sales_order) as version',
        )
      ).rows[0];
    const before = await counts();
    const { status, body } = await ctx.call('manager', 'POST', '/management/commission/simulate', SIMULATION);
    expect(status).toBe(200);
    expect(CommissionSimulationSchema.safeParse(body).success).toBe(true);
    // Own discounts: 920 at 4 % + 97 at 7.319 %. No discount: 1000 at 4 % + 100 at 10 %.
    expect(body).toEqual({
      available: true,
      outsideForce: false,
      scenarios: [
        { discountPercent: null, base: '1017.00', commission: '43.90', ratePercent: '4.32' },
        { discountPercent: '0', base: '1100.00', commission: '50.00', ratePercent: '4.55' },
      ],
    });
    expect(await counts()).toEqual(before);
  });

  it('refuses a discount above 100 %', async () => {
    const response = await ctx.call('manager', 'POST', '/management/commission/simulate', { ...SIMULATION, scenarios: [{ discountPercent: '101' }] });
    expect(response.status).toBe(400);
  });

  it('gives no number while the mirrored rules do not reproduce the ERP', async () => {
    await setCheck(false);
    try {
      const order = await get('manager', `/management/orders/${ORDER_ID}/commission`);
      expect(order.body).toMatchObject({ available: false, base: '0.00', commission: '0.00', lines: [] });
      const simulation = await ctx.call('manager', 'POST', '/management/commission/simulate', SIMULATION);
      expect(simulation.body).toEqual({ available: false, outsideForce: false, scenarios: [] });
    } finally {
      await setCheck(true);
    }
  });
});

describe('nothing of commission reaches a seller or the device', () => {
  it('is absent from every payload a seller can read', async () => {
    const own = await get('seller1', `/orders/${ORDER_ID}`);
    expect(own.status).toBe(200);
    const list = await get('seller1', '/orders');
    expect(list.response.body).toContain(ORDER_ID);

    const params: Record<string, string> = { code: '980001', versionId: '1', cep: '01001000', cnpj: '00000000000191', id: ORDER_ID };
    const readable = Object.values(routes).filter(
      (route) =>
        route.method === 'get' &&
        ROUTE_POLICY[route.operationId]?.roles.includes('seller') === true &&
        // Server-sent events never end.
        route.operationId !== 'getSyncEvents',
    );
    expect(readable.length).toBeGreaterThan(20);
    let succeeded = 0;
    for (const route of readable) {
      const path = route.path.replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? randomUUID());
      const url = route.operationId.startsWith('getProduct') ? path.replace('980001', String(PRODUCTS[0])) : path;
      const response = await get('seller1', url).catch(async () => {
        const raw = await ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { cookie: ctx.cookies.seller1 } });
        return { status: raw.statusCode, body: null, response: raw };
      });
      expect(response.status, url).not.toBe(500);
      if (response.status === 200) succeeded += 1;
      for (const marker of MARKERS) expect(response.response.body, `${url} ${marker}`).not.toContain(marker);
      expect(response.response.body, url).not.toMatch(/commission|comiss/i);
      expect(restrictedKeys(response.body), url).toEqual([]);
    }
    expect(succeeded).toBeGreaterThan(10);
    expect(readable.map((route) => route.operationId)).toEqual(expect.arrayContaining(['getOrder', 'listOrders', 'getMyPortfolio', 'listProducts', 'listCustomers']));
  });

  it('is not granted to a seller by any route that carries it', () => {
    const carriers = Object.keys(ROUTE_POLICY).filter((operationId) => /Management/.test(operationId));
    expect(carriers).toEqual(
      expect.arrayContaining(['getManagementProducts', 'exportManagementProducts', 'getManagementOrderCommission', 'simulateManagementCommission']),
    );
    for (const operationId of carriers) expect(ROUTE_POLICY[operationId]?.roles, operationId).toEqual(['manager']);
  });

  it('has no table nor column in the local database of the app', () => {
    const source = fileURLToPath(new URL('../../../../packages/mobile-db/src', import.meta.url));
    for (const file of readdirSync(source)) {
      expect(readFileSync(join(source, file), 'utf8'), file).not.toMatch(/commission|comiss|erp_panel|AD_REGCOM/i);
    }
  });

  it('keeps the commission tables out of every module outside the panel and the ERP sync', () => {
    const root = fileURLToPath(new URL('../../src', import.meta.url));
    const readers = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .filter((file) => /erpCommission|erpPanelCommission/.test(readFileSync(join(root, file), 'utf8')))
      .map((file) => file.replaceAll('\\', '/').split('/')[0]);
    expect([...new Set(readers)].filter((folder) => folder !== 'management' && folder !== 'sync')).toEqual([]);
  });
});
