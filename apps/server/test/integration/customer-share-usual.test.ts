import { randomUUID } from 'node:crypto';
import { auditLog, customerShareLink, salesOrder } from '@salesforce/db';
import { DEMO_ACCOUNT_EMAILS, DEMO_CONFIGURATION, getDemoDataset } from '@salesforce/sankhya';
import { USUAL_ITEMS_THROTTLE } from '../../src/customer-share/customer-share.service.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_ORIGIN } from '../helpers/auth.js';
import { NO_SERVER_CODE } from '../helpers/auth-app.js';
import { startCommercialApp, type CommercialApp, type Json } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

// "Itens de sempre" pelo link do cliente (SHARE-1, PROPOSED decisions.md §3.57). Synthetic data only.
const dataset = getDemoDataset();
const SELLER_1 = 103;
const SELLER_2 = 107; // seller2 of the demo accounts (commercial-fixture: manager 101, seller1 103, seller2 107)
const QUOTATION_TOP = 9001; // demo configuration quotationTopCode
const HEADERS = { 'x-server-code': NO_SERVER_CODE } as const;

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
let customer1: number;
let codes: number[] = [];
let hiddenCode: number;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  const c1 = dataset.customers.find((c) => c.sellerCode === SELLER_1 && c.active && !c.blocked && c.priceTableCode === 21);
  if (c1 === undefined) throw new Error('fixture lacks an orderable customer');
  customer1 = c1.code;
  await reset();
  const probe = await ctx.call('seller1', 'POST', `/customers/${customer1}/share-links`);
  const page = await publicGet(probe.body.token as string);
  const items = JSON.parse(page.body).items as Json[];
  codes = items.slice(0, 5).map((item) => item.code as number);
  const listed = new Set(items.map((item) => item.code as number));
  const hidden = dataset.products.find((p) => !listed.has(p.code));
  if (codes.length < 5 || hidden === undefined) throw new Error('fixture lacks products');
  hiddenCode = hidden.code;
});

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const sql = (text: string, params: unknown[] = []) => ctx.database.handle.pool.query(text, params);
const publicGet = (token: string) => ctx.app.inject({ method: 'GET', url: `/api/v1/public/share/${token}`, headers: HEADERS });
const publicSend = (token: string, body: unknown) =>
  ctx.app.inject({
    method: 'POST',
    url: `/api/v1/public/share/${token}/order`,
    headers: { ...HEADERS, origin: TEST_ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });

async function reset(): Promise<void> {
  await sql('delete from notification');
  await sql('delete from sales_order');
  await sql('delete from customer_share_link');
  await sql('delete from auth_throttle');
}

let clockTick = 0;
/** Inserts a past order of the customer with its lines. Defaults: ERP number set (a valid history order), no TOP. */
async function pastOrder(
  lines: [number, string][],
  opts: { erpNumber?: number | null; topCode?: number | null; removed?: boolean; status?: string } = {},
): Promise<string> {
  const id = randomUUID();
  clockTick += 1;
  const createdAt = new Date(Date.UTC(2026, 0, 1, 0, clockTick));
  await sql(
    `insert into sales_order (id, client_request_id, customer_code, seller_code, created_by_account_id, config_version_id, status, origin, erp_number, erp_removed_at, top_code, created_at, updated_at, dataset_origin, erp_environment)
     values ($1, $2, $3, $4, $5, $6, $7, 'seller', $8, $9, $10, $11, $11, 'sankhya', 'sandbox')`,
    [
      id,
      randomUUID(),
      customer1,
      SELLER_1,
      ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.seller1],
      ctx.accounts.configVersionId,
      opts.status ?? 'sent',
      opts.erpNumber === undefined ? 5000 + clockTick : opts.erpNumber,
      opts.removed === true ? createdAt : null,
      opts.topCode ?? null,
      createdAt,
    ],
  );
  let lineNo = 0;
  for (const [productCode, quantity] of lines) {
    lineNo += 1;
    await sql(
      `insert into sales_order_item (id, order_id, line_no, product_code, product_description, quantity, unit_list_price, price_state, estimated_line_total)
       values ($1, $2, $3, $4, 'Produto sintetico', $5, 10, 'priced', 10)`,
      [randomUUID(), id, lineNo, productCode, quantity],
    );
  }
  return id;
}

const availability = async (who: 'seller1' | 'seller2' = 'seller1') => ctx.call(who, 'GET', `/customers/${customer1}/usual-items`);
const createUsual = (who: 'seller1' | 'seller2' | 'manager' = 'seller1') => ctx.call(who, 'POST', `/customers/${customer1}/share-links/usual`);

describe('availability', () => {
  it('needs at least 2 valid orders: 0, 1, 2 and 3 orders', async () => {
    await reset();
    expect((await availability()).body).toEqual({ available: false });
    await pastOrder([[codes[0]!, '1']]);
    expect((await availability()).body).toEqual({ available: false });
    await pastOrder([[codes[0]!, '1']]);
    expect((await availability()).body).toEqual({ available: true });
    await pastOrder([[codes[0]!, '1']]);
    expect((await availability()).body).toEqual({ available: true });
  });

  it('never counts drafts, quotes or orders removed from the ERP', async () => {
    await reset();
    await pastOrder([[codes[0]!, '1']]);
    await pastOrder([[codes[0]!, '1']], { erpNumber: null, status: 'draft' });
    await pastOrder([[codes[0]!, '1']], { topCode: QUOTATION_TOP });
    await pastOrder([[codes[0]!, '1']], { removed: true });
    expect((await availability()).body).toEqual({ available: false });
    await pastOrder([[codes[0]!, '1']]);
    expect((await availability()).body).toEqual({ available: true });
  });

  it('is a 404 for a seller outside the portfolio, and the body carries no product or quantity', async () => {
    await reset();
    await pastOrder([[codes[0]!, '1']]);
    await pastOrder([[codes[0]!, '1']]);
    expect((await availability('seller2')).status).toBe(404);
    expect(Object.keys((await availability()).body)).toEqual(['available']);
  });
});

describe('usual link', () => {
  it('answers 409 no_usual_items with fewer than 2 orders and when no product repeats', async () => {
    await reset();
    await pastOrder([[codes[0]!, '1']]);
    const few = await createUsual();
    expect(few.status).toBe(409);
    expect(few.body.details.reason).toBe('no_usual_items');
    expect(few.body.message).toContain('Link para o cliente montar');
    await pastOrder([[codes[1]!, '1']]);
    const none = await createUsual();
    expect(none.status).toBe(409);
    expect(none.body.details.reason).toBe('no_usual_items');
    expect(none.body.message).toContain('Nenhum produto se repetiu');
    expect(await ctx.database.handle.db.select().from(customerShareLink)).toHaveLength(0);
  });

  it('opens with the computed cart: mode, sales step, order, out-of-sale products left out; an ordinary link has an empty cart', async () => {
    await reset();
    const [a, b, c, d] = [codes[0]!, codes[1]!, codes[2]!, codes[3]!];
    await sql('update erp_product set quantity_step = 6 where code = $1', [b]);
    try {
      // oldest -> newest: the newest order lists c, a (so c comes first), b in 2 of 3 with quantity 2 (step 6 -> 6), d only once, hidden repeated.
      await pastOrder([[a, '10'], [b, '2'], [hiddenCode, '3'], [d, '1']]);
      await pastOrder([[a, '5'], [b, '2'], [hiddenCode, '3']]);
      await pastOrder([[c, '4'], [a, '5'], [b, '4'], [c, '3'], [hiddenCode, '3']]);

      const made = await createUsual();
      expect(made.status).toBe(201);
      const page = JSON.parse((await publicGet(made.body.token as string)).body);
      // c is in the newest order only (7 total) and in no other: not usual. a: 5 (mode of 10,5,5). b: 2,2,4 -> mode 2 -> 6.
      expect(page.cart).toEqual([
        { productCode: a, quantity: '5' },
        { productCode: b, quantity: '6' },
      ]);
      const listed = new Set((page.items as Json[]).map((item) => item.code as number));
      for (const line of page.cart as Json[]) expect(listed.has(line.productCode)).toBe(true);

      const ordinary = await ctx.call('seller1', 'POST', `/customers/${customer1}/share-links`);
      const ordinaryPage = JSON.parse((await publicGet(ordinary.body.token as string)).body);
      expect(ordinaryPage.cart).toEqual([]);

      // A product that is no longer on sale or has no price leaves the cart (recomputed at read time).
      await sql('update erp_product set quantity_step = null where code = $1', [b]);
      const again = JSON.parse((await publicGet(made.body.token as string)).body);
      expect(again.cart).toEqual([
        { productCode: a, quantity: '5' },
        { productCode: b, quantity: '2' },
      ]);
    } finally {
      await sql('update erp_product set quantity_step = null where code = $1', [b]);
    }
  });

  it('audits the created link with usualItems and still creates the normal draft on send', async () => {
    await reset();
    await pastOrder([[codes[0]!, '2']]);
    await pastOrder([[codes[0]!, '2']]);
    const made = await createUsual();
    expect(made.status).toBe(201);
    const token = made.body.token as string;
    const audits = (await ctx.database.handle.db.select().from(auditLog)).filter(
      (row) => row.action === 'share_link.created' && JSON.stringify(row).includes(made.body.link.id as string),
    );
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0]?.detail)).toContain('"usualItems":true');
    expect(JSON.stringify(audits)).not.toContain(token);

    const page = JSON.parse((await publicGet(token)).body);
    expect(page.cart).toEqual([{ productCode: codes[0], quantity: '2' }]);
    const sent = await publicSend(token, { items: [{ productCode: codes[0], quantity: '3' }] });
    expect(sent.statusCode).toBe(200);
    const orders = (await ctx.database.handle.db.select().from(salesOrder)).filter((o) => o.origin === 'customer_link');
    expect(orders).toHaveLength(1);
    expect(orders[0]?.status).toBe('draft');
  });

  it('keeps the scope and the limit of the ordinary link: other portfolio is 404, 10 active links is 409', async () => {
    await reset();
    await pastOrder([[codes[0]!, '2']]);
    await pastOrder([[codes[0]!, '2']]);
    expect((await createUsual('seller2')).status).toBe(404);
    expect((await createUsual('manager')).status).toBe(201);
    for (let n = 0; n < 9; n += 1) expect((await createUsual()).status).toBe(201);
    const over = await createUsual();
    expect(over.status).toBe(409);
    expect(over.body.details?.reason).toBeUndefined();
  });
});

describe('what counts as the customer history (decisions.md §3.57, owner 2026-12-15)', () => {
  it('a customer reassigned to another representative keeps the whole history, including the previous representative orders', async () => {
    await reset();
    await pastOrder([[codes[0]!, '2']]); // orders created under SELLER_1
    await pastOrder([[codes[0]!, '2']]);
    await sql('update erp_customer set seller_code = $1 where code = $2', [SELLER_2, customer1]);
    try {
      // Access still goes through the scope (requireForOrder): the new representative reaches the customer, the old one no longer does.
      expect((await availability('seller1')).status).toBe(404);
      expect((await availability('seller2')).body).toEqual({ available: true });
      const made = await createUsual('seller2');
      expect(made.status).toBe(201);
      const page = JSON.parse((await publicGet(made.body.token as string)).body);
      expect(page.cart).toEqual([{ productCode: codes[0], quantity: '2' }]);
    } finally {
      await sql('update erp_customer set seller_code = $1 where code = $2', [SELLER_1, customer1]);
    }
  });

  it('a quote and a bonus-TOP order never count (the bonus TOP comes from the mirrored TOP rule)', async () => {
    const BONUS_TOP = 9100;
    const rule = { code: BONUS_TOP, hasIpi: null, addsIpiToTotal: null, priceBase: null, bonus: true, quote: null, sharedDifal: null, alwaysRequiresRelease: null };
    const withBonus = { ...DEMO_CONFIGURATION, sales: { ...DEMO_CONFIGURATION.sales, topRules: [rule] } };
    const first = ctx;
    ctx = await startCommercialApp(postgres, opened, { configuration: withBonus });
    try {
      await reset();
      await pastOrder([[codes[0]!, '1']]);
      await pastOrder([[codes[0]!, '1']], { topCode: BONUS_TOP });
      await pastOrder([[codes[0]!, '1']], { topCode: QUOTATION_TOP });
      expect((await availability()).body).toEqual({ available: false });
      await pastOrder([[codes[0]!, '1']], { topCode: 9200 }); // a TOP with no rule is an ordinary sale
      expect((await availability()).body).toEqual({ available: true });
    } finally {
      ctx = first;
    }
  });
});

describe('request limit per signed-in account (429 rate_limited)', () => {
  it('the availability route answers 429 with Retry-After past its limit, and another seller is not affected', async () => {
    await reset();
    for (let n = 0; n < USUAL_ITEMS_THROTTLE.availabilityPerAccount; n += 1) expect((await availability()).status).toBe(200);
    const over = await availability();
    expect(over.status).toBe(429);
    expect(over.body.code).toBe('rate_limited');
    expect(over.body.message).toContain('Aguarde');
    expect(Number(over.response.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect((await availability('seller2')).status).toBe(404); // not throttled: the normal scope answer
    expect((await createUsual()).status).toBe(409); // another route, another bucket
  });

  it('the create route answers 429 past its limit before doing any work, and another seller is not affected', async () => {
    await reset();
    for (let n = 0; n < USUAL_ITEMS_THROTTLE.createPerAccount; n += 1) expect((await createUsual()).status).toBe(409);
    const over = await createUsual();
    expect(over.status).toBe(429);
    expect(over.body.code).toBe('rate_limited');
    expect(await ctx.database.handle.db.select().from(customerShareLink)).toHaveLength(0);
    expect((await createUsual('seller2')).status).toBe(404);
    expect((await createUsual('manager')).status).toBe(409);
  });
});
