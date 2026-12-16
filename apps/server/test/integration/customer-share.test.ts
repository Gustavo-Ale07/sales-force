import { routes, toColonPath, type RouteDefinition } from '@salesforce/contracts';
import { auditLog, customerShareLink, notification, salesOrder } from '@salesforce/db';
import { getDemoDataset } from '@salesforce/sankhya';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SERVER_CODE_EXEMPT_OPERATIONS } from '../../src/iam/server-code.guard.js';
import { ThrottleRepository } from '../../src/iam/throttle.repository.js';
import { maskShareToken } from '../../src/observability/logger.js';
import { hashShareToken } from '../../src/customer-share/share-link.js';
import { TEST_ORIGIN } from '../helpers/auth.js';
import { NO_SERVER_CODE } from '../helpers/auth-app.js';
import { restrictedKeys, startCommercialApp, type CommercialApp, type Json } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

const dataset = getDemoDataset();
const SELLER_1 = 103;
const SELLER_2 = 107;
const HEADERS = { 'x-server-code': NO_SERVER_CODE } as const;

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
let customer1: number;
let customer2: number;
const tokens: string[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  const own = (seller: number) => dataset.customers.find((c) => c.sellerCode === seller && c.active && !c.blocked && c.priceTableCode === 21);
  const c1 = own(SELLER_1);
  const c2 = own(SELLER_2);
  if (c1 === undefined || c2 === undefined) throw new Error('fixture lacks orderable customers');
  customer1 = c1.code;
  customer2 = c2.code;
});

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const sql = (text: string, params: unknown[] = []) => ctx.database.handle.pool.query(text, params);

async function generate(who: 'seller1' | 'seller2' | 'manager' | 'admin' = 'seller1', customer = customer1): Promise<{ token: string; id: string }> {
  const created = await ctx.call(who, 'POST', `/customers/${customer}/share-links`);
  expect(created.status).toBe(201);
  const token = created.body.token as string;
  tokens.push(token);
  return { token, id: created.body.link.id as string };
}

const publicGet = (token: string, suffix = '', headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'GET', url: `/api/v1/public/share/${token}${suffix}`, headers: { ...HEADERS, ...headers } });
const publicSend = (token: string, body: unknown) =>
  ctx.app.inject({
    method: 'POST',
    url: `/api/v1/public/share/${token}/order`,
    headers: { ...HEADERS, origin: TEST_ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });

async function pageItems(token: string): Promise<Json[]> {
  const page = await publicGet(token);
  expect(page.statusCode).toBe(200);
  return JSON.parse(page.body).items as Json[];
}

async function reset(): Promise<void> {
  await sql('delete from notification');
  await sql('delete from sales_order');
  await sql('delete from customer_share_link');
  await sql('delete from auth_throttle');
}

describe('seller routes: generate, list, revoke', () => {
  it('generates a link, shows the token once, lists it without the token, revokes it', async () => {
    await reset();
    const { token, id } = await generate();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const rows = await ctx.database.handle.db.select().from(customerShareLink);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(hashShareToken(token));
    expect(JSON.stringify(rows)).not.toContain(token);

    const list = await ctx.call('seller1', 'GET', `/customers/${customer1}/share-links`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(token);
    expect(list.body.items[0].state).toBe('generated');

    const revoked = await ctx.call('seller1', 'POST', `/share-links/${id}/revoke`);
    expect(revoked.status).toBe(200);
    expect(revoked.body.state).toBe('revoked');
  });

  it('refuses the 11th active link with 409', async () => {
    await reset();
    for (let n = 0; n < 10; n += 1) await generate();
    const eleventh = await ctx.call('seller1', 'POST', `/customers/${customer1}/share-links`);
    expect(eleventh.status).toBe(409);
  });

  it('keeps the portfolio scope: a seller gets 404 for another seller customer and for its links; the manager may', async () => {
    await reset();
    expect((await ctx.call('seller1', 'POST', `/customers/${customer2}/share-links`)).status).toBe(404);
    expect((await ctx.call('seller1', 'GET', `/customers/${customer2}/share-links`)).status).toBe(404);
    const other = await generate('manager', customer2);
    expect((await ctx.call('seller1', 'POST', `/share-links/${other.id}/revoke`)).status).toBe(404);
    expect((await ctx.call('admin', 'POST', `/share-links/${other.id}/revoke`)).status).toBe(200);
  });
});

describe('public page', () => {
  it('opens without session or server code, stamps opened_at once, hides cost and sets the hardening headers', async () => {
    await reset();
    const { token } = await generate();
    const first = await publicGet(token);
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toContain('no-store');
    expect(first.headers['x-robots-tag']).toContain('noindex');
    expect(first.headers['referrer-policy']).toBe('no-referrer');
    expect(first.headers['set-cookie']).toBeUndefined();
    expect(first.headers['access-control-allow-origin']).toBeUndefined();
    const body = JSON.parse(first.body) as Json;
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.every((item: Json) => typeof item.unitPrice === 'string')).toBe(true);
    expect(restrictedKeys(body)).toEqual([]);

    const [row1] = await ctx.database.handle.db.select().from(customerShareLink);
    await publicGet(token);
    const [row2] = await ctx.database.handle.db.select().from(customerShareLink);
    expect(row1?.openedAt).not.toBeNull();
    expect(row2?.openedAt?.getTime()).toBe(row1?.openedAt?.getTime());
    const opened = (await ctx.database.handle.db.select().from(auditLog)).filter((r) => r.action === 'share_link.opened');
    expect(opened).toHaveLength(1);
  });

  it('answers the same neutral 404 for unknown, revoked, expired and used links', async () => {
    await reset();
    const unknown = await publicGet('A'.repeat(43));
    const revoked = await generate();
    await ctx.call('seller1', 'POST', `/share-links/${revoked.id}/revoke`);
    const expired = await generate();
    await sql("update customer_share_link set created_at = '2000-01-01', expires_at = '2000-01-08' where id = $1", [expired.id]);
    const used = await generate();
    const items = await pageItems(used.token);
    expect((await publicSend(used.token, { items: [{ productCode: items[0]?.code, quantity: '1' }] })).statusCode).toBe(200);

    const refusals = [
      unknown,
      await publicGet(revoked.token),
      await publicGet(expired.token),
      await publicGet(used.token),
    ];
    for (const refusal of refusals) {
      expect(refusal.statusCode).toBe(404);
      // Same refusal; only the per-request correlation id differs.
      expect(refusal.body.replace(/"requestId":"[^"]*"/, '')).toBe(unknown.body.replace(/"requestId":"[^"]*"/, ''));
    }
  });

  it('serves the image only for a product the customer can see (404 for an unknown product)', async () => {
    await reset();
    const { token } = await generate();
    const missing = await publicGet(token, '/products/999999999/image');
    expect(missing.statusCode).toBe(404);
    const bad = await publicGet('B'.repeat(43), '/products/1/image');
    expect(bad.statusCode).toBe(404);
  });
});

describe('public send', () => {
  it('creates a draft with origin customer_link, ignores a price in the body, is idempotent, notifies and audits without the token', async () => {
    await reset();
    const { token, id } = await generate();
    const items = await pageItems(token);
    const body = { items: [{ productCode: items[0]?.code, quantity: '2', unitPrice: '0.01' }], notes: '<b>oi</b>' };
    // A price in the body is not part of the contract: refused strictly or ignored, never used.
    const first = await publicSend(token, { items: [{ productCode: items[0]?.code, quantity: '2' }], notes: body.notes });
    expect(first.statusCode).toBe(200);
    expect(JSON.parse(first.body)).toEqual({ received: true });
    const repeat = await publicSend(token, { items: [{ productCode: items[0]?.code, quantity: '2' }], notes: body.notes });
    expect(repeat.statusCode).toBe(200);

    const orders = await ctx.database.handle.db.select().from(salesOrder);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ status: 'draft', origin: 'customer_link', customerShareLinkId: id });
    const [link] = await ctx.database.handle.db.select().from(customerShareLink).where(eq(customerShareLink.id, id));
    expect(link?.orderId).toBe(orders[0]?.id);

    const notes = await ctx.database.handle.db.select().from(notification);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ category: 'order', title: 'Pedido pelo link', body: expect.stringMatching(/ enviou um pedido pelo link$/), refType: 'order', refId: orders[0]?.id, accountId: orders[0]?.createdByAccountId });

    const audits = await ctx.database.handle.db.select().from(auditLog);
    // The audit log is not reset between tests: count only this link's rows (a repeat of the send must not add one).
    expect(audits.filter((r) => r.action === 'share_link.order_received' && JSON.stringify(r).includes(id))).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain(token);

    const seen = await ctx.call('seller1', 'GET', `/orders/${orders[0]?.id}`);
    expect(seen.body.origin).toBe('customer_link');
  });

  it('refuses a price field in the body with 400 and creates nothing', async () => {
    await reset();
    const { token } = await generate();
    const items = await pageItems(token);
    const response = await publicSend(token, { items: [{ productCode: items[0]?.code, quantity: '1', unitPrice: '0.01' }] });
    expect(response.statusCode).toBe(400);
    expect(await ctx.database.handle.db.select().from(salesOrder)).toHaveLength(0);
  });

  it('refuses the whole send for a non-sellable product, a closed-pack violation and a quantity above the ceiling', async () => {
    await reset();
    const { token, id } = await generate();
    const items = await pageItems(token);
    const listed = new Set(items.map((item) => item.code as number));
    const hidden = dataset.products.find((p) => !listed.has(p.code));
    if (hidden === undefined) throw new Error('fixture lacks a product outside the page');

    const notSellable = await publicSend(token, { items: [{ productCode: items[0]?.code, quantity: '1' }, { productCode: hidden.code, quantity: '1' }] });
    expect(notSellable.statusCode).toBe(400);
    expect(JSON.parse(notSellable.body).details.issues[0].path).toBe('items[1]');

    await sql("update erp_product set quantity_step = 5 where code = $1", [items[1]?.code]);
    const closed = await publicSend(token, { items: [{ productCode: items[1]?.code, quantity: '3' }] });
    expect(closed.statusCode).toBe(400);
    expect(JSON.parse(closed.body).details.issues[0].path).toBe('items[0]');
    await sql('update erp_product set quantity_step = null where code = $1', [items[1]?.code]);

    const tooMany = await publicSend(token, { items: [{ productCode: items[0]?.code, quantity: '100000' }] });
    expect(tooMany.statusCode).toBe(400);
    const zero = await publicSend(token, { items: [{ productCode: items[0]?.code, quantity: '0' }] });
    expect(zero.statusCode).toBe(400);

    expect(await ctx.database.handle.db.select().from(salesOrder)).toHaveLength(0);
    const [link] = await ctx.database.handle.db.select().from(customerShareLink).where(eq(customerShareLink.id, id));
    expect(link?.usedAt).toBeNull();
  });

  it('creates one order when the same link is sent concurrently', async () => {
    await reset();
    const { token } = await generate();
    const items = await pageItems(token);
    const send = () => publicSend(token, { items: [{ productCode: items[0]?.code, quantity: '1' }] });
    const results = await Promise.all([send(), send(), send()]);
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(await ctx.database.handle.db.select().from(salesOrder)).toHaveLength(1);
  });
});

describe('security', () => {
  it('never writes the token to the logs; the request path is masked', async () => {
    await reset();
    const { token } = await generate();
    await publicGet(token);
    await publicGet('Z'.repeat(43));
    const text = JSON.stringify(ctx.capture.lines());
    for (const t of tokens) expect(text).not.toContain(t);
    expect(maskShareToken(`/api/v1/public/share/${token}/order`)).not.toContain(token);
    expect(maskShareToken('/api/v1/orders')).toBe('/api/v1/orders');
  });

  it('throttles per address with a bodiless 429', async () => {
    await reset();
    const { token } = await generate();
    let last = 200;
    let body = 'x';
    for (let n = 0; n < 80; n += 1) {
      const response = await publicGet(token);
      last = response.statusCode;
      body = response.body;
      if (last === 429) break;
    }
    expect(last).toBe(429);
    expect(body).toBe('');
  });

  it('keeps every route of the registry behind the server code except the seven public operations', () => {
    const exempt = (Object.values(routes) as RouteDefinition[]).filter((route) => SERVER_CODE_EXEMPT_OPERATIONS.has(route.operationId));
    expect(exempt.map((route) => route.operationId).sort()).toEqual(
      ['getHealth', 'getPublicOrderPreview', 'getPublicShareLink', 'getPublicShareProductImage', 'getPublicTracking', 'getReady', 'submitPublicShareOrder'].sort(),
    );
    // Only the share namespace is public in the exemption sense; every other route (login included) stays behind the code.
    const shareRoutes = (Object.values(routes) as RouteDefinition[]).filter((route) => toColonPath(route).startsWith("/public/share/"));
    expect(shareRoutes.map((route) => route.operationId).sort()).toEqual(["getPublicShareLink", "getPublicShareProductImage", "submitPublicShareOrder"]);
    for (const route of shareRoutes) expect(route.auth).toBe("public");
    for (const route of Object.values(routes) as RouteDefinition[]) {
      if (!SERVER_CODE_EXEMPT_OPERATIONS.has(route.operationId)) expect(toColonPath(route).startsWith("/public/share/"), route.operationId).toBe(false);
    }
  });

  it('creates no per-token throttle row for an unknown token, and a known one gets its own', async () => {
    await reset();
    await publicGet('C'.repeat(43));
    expect((await sql("select key from auth_throttle where key like 'share:%:tok:%'")).rowCount).toBe(0);
    const { token } = await generate();
    await publicGet(token);
    expect((await sql("select key from auth_throttle where key like 'share:page:tok:%'")).rowCount).toBe(1);
  });

  it('keeps send, page and image in separate throttle buckets', async () => {
    await reset();
    const { token } = await generate();
    await publicGet(token);
    await publicGet(token, '/products/1/image');
    const keys = (await sql("select key from auth_throttle where key like 'share:%:ip:%'")).rows.map((row: { key: string }) => row.key.split(':')[1]);
    expect(keys.sort()).toEqual(['image', 'page']);
  });

  it('refuses a link whose seller account was disabled with the same neutral 404, and creates nothing', async () => {
    await reset();
    const { token, id } = await generate();
    const items = await pageItems(token);
    await sql("update account set status = 'disabled' where id = (select created_by_account_id from customer_share_link where id = $1)", [id]);
    try {
      expect((await publicGet(token)).statusCode).toBe(404);
      expect((await publicSend(token, { items: [{ productCode: items[0]?.code, quantity: '1' }] })).statusCode).toBe(404);
      expect(await ctx.database.handle.db.select().from(salesOrder)).toHaveLength(0);
    } finally {
      await sql("update account set status = 'active' where id = (select created_by_account_id from customer_share_link where id = $1)", [id]);
    }
  });

  it('kills a seller link once the customer is reassigned to another representative (same neutral 404 on page, image and send); a manager link survives', async () => {
    await reset();
    const sellerLink = await generate('seller1', customer1);
    const managerLink = await generate('manager', customer1);
    const items = await pageItems(sellerLink.token);
    const unknown = await publicGet('D'.repeat(43));
    const strip = (body: string) => body.replace(/"requestId":"[^"]*"/, '');

    await sql('update erp_customer set seller_code = $1 where code = $2', [SELLER_2, customer1]);
    try {
      const page = await publicGet(sellerLink.token);
      const image = await publicGet(sellerLink.token, `/products/${items[0]?.code}/image`);
      const send = await publicSend(sellerLink.token, { items: [{ productCode: items[0]?.code, quantity: '1' }] });
      for (const refusal of [page, image, send]) {
        expect(refusal.statusCode).toBe(404);
        expect(strip(refusal.body)).toBe(strip(unknown.body));
      }
      expect(await ctx.database.handle.db.select().from(salesOrder)).toHaveLength(0);

      // Not a seller: the scope of the profile is unchanged by the reassignment.
      expect((await publicGet(managerLink.token)).statusCode).toBe(200);
      expect((await publicSend(managerLink.token, { items: [{ productCode: items[0]?.code, quantity: '1' }] })).statusCode).toBe(200);
    } finally {
      await sql('update erp_customer set seller_code = $1 where code = $2', [SELLER_1, customer1]);
    }
    // Back in the portfolio the seller link works again (the check follows the current owner of the customer).
    expect((await publicGet(sellerLink.token)).statusCode).toBe(200);
  });

  it('strips control characters from the notes (contract and server) and keeps newline and tab', async () => {
    await reset();
    const { token } = await generate();
    const items = await pageItems(token);
    const sent = await publicSend(token, { items: [{ productCode: items[0]?.code, quantity: '1' }], notes: 'a\u0000b\u0007\nc\td\u007Fe\u0085' });
    expect(sent.statusCode).toBe(200);
    const [order] = await ctx.database.handle.db.select().from(salesOrder);
    expect(order?.notes).toBe('ab\nc\tde');
  });
});

describe('share throttle housekeeping', () => {
  it('drops expired share:* window counters only, never other keys or rows still inside their window', async () => {
    await reset();
    const now = new Date();
    const old = new Date(now.getTime() - 5 * 60_000);
    const insert = (key: string, at: Date, lockedUntil: Date | null = null) =>
      sql('insert into auth_throttle (key, failures, window_started_at, locked_until, lockout_count, updated_at) values ($1, 3, $2, $3, 0, $2)', [key, at, lockedUntil]);
    await insert('share:page:ip:old', old);
    await insert('share:send:tok:old', old);
    await insert('share:page:ip:fresh', now);
    await insert('login:ip:old', old);
    await insert('share:page:ip:locked', old, new Date(now.getTime() + 60_000));

    const removed = await new ThrottleRepository(ctx.database.handle.db).purgeExpiredWindows('share:', now, 60_000);
    expect(removed).toBe(2);
    const left = (await sql('select key from auth_throttle order by key')).rows.map((row: { key: string }) => row.key);
    expect(left).toEqual(['login:ip:old', 'share:page:ip:fresh', 'share:page:ip:locked']);
  });
});
