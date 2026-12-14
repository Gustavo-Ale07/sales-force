import { randomUUID } from 'node:crypto';
import { erpCustomer, orderStageEvent, orderTracking } from '@salesforce/db';
import { DEMO_ACCOUNT_EMAILS, getDemoDataset } from '@salesforce/sankhya';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TRACKING_CODE_ALPHABET } from '@salesforce/domain';
import { OrderTrackingService, TRACKING_MISS_DELAY } from '../../src/order-tracking/order-tracking.service.js';
import { ensureTrackingCode, recordStageEvent } from '../../src/order-tracking/tracking-code.js';
import { maskShareToken } from '../../src/observability/logger.js';
import { NO_SERVER_CODE } from '../helpers/auth-app.js';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

const dataset = getDemoDataset();
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
let customer1: number;
let customerRow: typeof erpCustomer.$inferSelect;

const db = () => ctx.database.handle.db;
const pool = () => ctx.database.handle.pool;
const idOf = (who: 'seller1') => ctx.accounts.ids[DEMO_ACCOUNT_EMAILS[who]]!;
const get = (code: string, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'GET', url: `/api/v1/public/tracking/${encodeURIComponent(code)}`, headers: { 'x-server-code': NO_SERVER_CODE, ...headers } });

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  customer1 = dataset.customers.find((c) => c.sellerCode === 103 && c.active && !c.blocked)!.code;
  const [row] = await db().select().from(erpCustomer).where(eq(erpCustomer.code, customer1));
  customerRow = row!;
});

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

async function newOrder(opts: { erpNumber?: number | null; erpRemovedAt?: Date; createdAt?: Date; items?: number; invoice?: number } = {}) {
  const id = randomUUID();
  await pool().query(
    `insert into sales_order (id, client_request_id, customer_code, seller_code, created_by_account_id, config_version_id, status, erp_number, erp_removed_at, created_at, dataset_origin, erp_environment, erp_invoice_number)
     values ($1, $2, $3, 103, $4, $5, 'sent', $6, $7, $8, 'sankhya', 'sandbox', $9)`,
    [id, randomUUID(), customer1, idOf('seller1'), ctx.accounts.configVersionId, opts.erpNumber === undefined ? 910001 : opts.erpNumber, opts.erpRemovedAt ?? null, opts.createdAt ?? new Date('2026-12-01T15:00:00Z'), opts.invoice ?? null],
  );
  for (let line = 1; line <= (opts.items ?? 2); line += 1) {
    await pool().query(
      `insert into sales_order_item (id, order_id, line_no, product_code, product_description, quantity, price_state, unit_list_price, estimated_line_total)
       values ($1, $2, $3, $4, 'Produto sigiloso do pedido', 3, 'priced', 329218.107, 987654.32)`,
      [randomUUID(), id, line, 1000 + line],
    );
  }
  return id;
}

async function setStage(orderId: string, stage: string, at: Date, invoiceNumber: number | null = null): Promise<void> {
  await pool().query(
    `insert into sales_order_erp_stage (order_id, nunota, stage, label, content_hash, updated_at, checked_at, invoice_number)
     values ($1, 1, $2, $2, $3, $4, $4, $5)
     on conflict (order_id) do update set stage = excluded.stage, content_hash = excluded.content_hash, updated_at = excluded.updated_at, checked_at = excluded.checked_at, invoice_number = excluded.invoice_number`,
    [orderId, stage, `${stage}-${at.toISOString()}`, at, invoiceNumber],
  );
}

async function reset(): Promise<void> {
  await pool().query('delete from sales_order');
  await pool().query('delete from auth_throttle');
}

/** The body of a 404 differs only by the request id of the exchange. */
const sameBody = (text: string): string => text.replace(/"requestId":"[^"]+"/, '"requestId":"x"');

const at = (hour: number) => new Date(Date.UTC(2026, 11, 2, hour));

describe('tracking code', () => {
  it('is created once per order, has the PLC-XXXXXX shape, never repeats across orders and is idempotent', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910001 });
    const b = await newOrder({ erpNumber: 910002 });
    const codeA = await ensureTrackingCode(db(), a, at(8));
    const codeA2 = await ensureTrackingCode(db(), a, at(9));
    const codeB = await ensureTrackingCode(db(), b, at(8));
    expect(codeA).toMatch(/^PLC-[2-9A-HJKMNP-Z]{6}$/);
    expect(codeA2).toBe(codeA);
    expect(codeB).not.toBe(codeA);
    expect(await db().select().from(orderTracking)).toHaveLength(2);
    // Never derived from the order number.
    expect(codeA).not.toContain('910001');
  });

  it('retries on a collision instead of failing or aborting the surrounding transaction', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910001 });
    const b = await newOrder({ erpNumber: 910002 });
    const taken = await ensureTrackingCode(db(), a, at(8));
    // A random source that first collides with A's code, then yields another one.
    const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    const wanted = [...taken.slice(4)].map((char) => alphabet.indexOf(char));
    const sequence = [...wanted, ...[0, 1, 2, 3, 4, 5]];
    let index = 0;
    const code = await db().transaction(async (tx) => ensureTrackingCode(tx, b, at(8), () => sequence[index++]!));
    expect(code).not.toBe(taken);
    expect(code).toBe('PLC-234567');
  });

  it('records a stage event once per order and stage, and ignores a stage the public history does not know', async () => {
    await reset();
    const a = await newOrder();
    await recordStageEvent(db(), a, 'in_review', at(8));
    await recordStageEvent(db(), a, 'in_review', at(9));
    await recordStageEvent(db(), a, 'not_a_stage', at(9));
    const rows = await db().select().from(orderStageEvent).where(eq(orderStageEvent.orderId, a));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.occurredAt.toISOString()).toBe(at(8).toISOString());
  });
});

describe('public tracking page', () => {
  it('one code never gives access to another order; one wrong character is the same 404 as an unknown or malformed code', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910001 });
    const b = await newOrder({ erpNumber: 910002 });
    await setStage(a, 'in_review', at(9));
    await setStage(b, 'in_dispatch', at(10));
    const codeA = await ensureTrackingCode(db(), a, at(8));
    const codeB = await ensureTrackingCode(db(), b, at(8));

    const viewA = await get(codeA);
    const viewB = await get(codeB);
    expect(viewA.statusCode).toBe(200);
    expect(JSON.parse(viewA.body).orderNumber).toBe(910001);
    expect(JSON.parse(viewB.body).orderNumber).toBe(910002);
    expect(viewA.body).not.toContain('910002');
    expect(viewB.body).not.toContain('910001');

    // Lower case, no hyphen, spaces: the same order.
    expect(JSON.parse((await get(codeA.toLowerCase().replace('-', ' '))).body).orderNumber).toBe(910001);

    const flip = codeA.slice(0, -1) + (codeA.endsWith('Z') ? '2' : 'Z');
    const wrong = await get(flip);
    const unknown = await get('PLC-ZZZZZZ');
    const malformed = await get('not-a-code');
    const empty = await get('%20');
    for (const response of [wrong, unknown, malformed, empty]) {
      expect(response.statusCode).toBe(404);
      expect(sameBody(response.body)).toBe(sameBody(unknown.body));
    }
    expect(wrong.body).not.toContain('910001');
  });

  it('answers only with the allowed fields: nothing of price, address, tax id, contact or item description', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910001, items: 3, invoice: 55501 });
    await setStage(a, 'invoiced', at(11), 55501);
    await recordStageEvent(db(), a, 'received', at(8));
    await recordStageEvent(db(), a, 'invoiced', at(11));
    const code = await ensureTrackingCode(db(), a, at(8));
    const response = await get(code);
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      ['carrierName', 'customerName', 'history', 'inAnalysis', 'invoiceNumber', 'itemCount', 'orderDate', 'orderNumber', 'seller', 'steps'].sort(),
    );
    expect(body['itemCount']).toBe(3);
    expect(body['invoiceNumber']).toBe(55501);
    expect(body['customerName']).toBe(customerRow.name);
    expect(body['orderDate']).toBe('2026-12-01');
    expect(Object.keys((body['seller'] ?? {}) as object).sort()).toEqual(['name', 'whatsappUrl']);
    expect((body['seller'] as { whatsappUrl: unknown }).whatsappUrl).toBeNull();
    const text = response.body;
    for (const forbidden of [customerRow.taxId, customerRow.email, customerRow.phone, customerRow.street, customerRow.postalCode, 'Produto sigiloso', '987654', '1001']) {
      if (forbidden !== null && forbidden !== undefined && forbidden !== '') expect(text, String(forbidden)).not.toContain(forbidden);
    }
    const keys = (text.match(/"([A-Za-z]+)":/g) ?? []).join(' ');
    expect(keys).not.toMatch(/price|total|amount|valor|cost|margin|margem|taxId|cnpj|email|phone|address|street|description/i);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('shows the steps and the history; an order that predates the history uses its creation date as "Recebido"', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910001 });
    await setStage(a, 'in_dispatch', at(12));
    await recordStageEvent(db(), a, 'sent_to_force', at(8));
    await recordStageEvent(db(), a, 'in_review', at(9));
    await recordStageEvent(db(), a, 'financial_check', at(10));
    await recordStageEvent(db(), a, 'in_dispatch', at(12));
    const body = JSON.parse((await get(await ensureTrackingCode(db(), a, at(8)))).body);
    expect(body.steps.map((s: { key: string; state: string }) => `${s.key}:${s.state}`)).toEqual([
      'received:done',
      'review:done',
      'separation:current',
      'invoiced:upcoming',
    ]);
    expect(body.history).toEqual([
      { label: 'Recebido', at: at(8).toISOString() },
      { label: 'Em conferência', at: at(9).toISOString() },
      { label: 'Em separação', at: at(12).toISOString() },
    ]);
    expect(body.invoiceNumber).toBeNull();
    expect(body.inAnalysis).toBe(false);

    const old = await newOrder({ erpNumber: 910002, createdAt: new Date('2026-11-20T13:00:00Z') });
    await setStage(old, 'in_review', at(9));
    const oldBody = JSON.parse((await get(await ensureTrackingCode(db(), old, at(8)))).body);
    expect(oldBody.history).toEqual([{ label: 'Recebido', at: '2026-11-20T13:00:00.000Z' }]);
    expect(oldBody.steps[1].state).toBe('current');
  });

  it('an order held by the ERP (barred) is only "em análise", never named, on the last step reached', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910001 });
    await recordStageEvent(db(), a, 'received', at(8));
    await recordStageEvent(db(), a, 'in_review', at(9));
    await recordStageEvent(db(), a, 'barred', at(10));
    await setStage(a, 'barred', at(10));
    const body = JSON.parse((await get(await ensureTrackingCode(db(), a, at(8)))).body);
    expect(body.inAnalysis).toBe(true);
    expect(body.steps.map((s: { state: string }) => s.state)).toEqual(['done', 'current', 'upcoming', 'upcoming']);
    expect(body.history.map((h: { label: string }) => h.label)).toEqual(['Recebido', 'Em conferência']);
    expect(JSON.stringify(body)).not.toMatch(/barred|barrad|reprov|erro|error|recus/i);
  });

  it('an order without a number, a removed order and an order with no stage at all are the same 404', async () => {
    await reset();
    const draft = await newOrder({ erpNumber: null });
    const removed = await newOrder({ erpNumber: 910003, erpRemovedAt: at(9) });
    await setStage(removed, 'in_review', at(9));
    const noStage = await newOrder({ erpNumber: 910004 });
    const codes = [await ensureTrackingCode(db(), draft, at(8)), await ensureTrackingCode(db(), removed, at(8)), await ensureTrackingCode(db(), noStage, at(8))];
    const unknown = await get('PLC-ZZZZZZ');
    for (const code of codes) {
      const response = await get(code);
      expect(response.statusCode).toBe(404);
      expect(sameBody(response.body)).toBe(sameBody(unknown.body));
    }
  });

  it('throttles per address with a bodiless 429, and creates no per-code row for a malformed code', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910001 });
    await setStage(a, 'in_review', at(9));
    const code = await ensureTrackingCode(db(), a, at(8));
    let last = 200;
    let body = 'x';
    for (let n = 0; n < 60; n += 1) {
      const response = await get(code);
      last = response.statusCode;
      body = response.body;
      if (last === 429) break;
    }
    expect(last).toBe(429);
    expect(body).toBe('');
    await reset();
    await get('not-a-code');
    expect((await pool().query("select key from auth_throttle where key like 'track:code:%'")).rowCount).toBe(0);
    expect((await pool().query("select key from auth_throttle where key like 'track:ip:%'")).rowCount).toBe(1);
  });

  it('slows failed lookups progressively installation-wide, never refuses them, and never delays a hit', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910002 });
    await setStage(a, 'in_review', at(9));
    const code = await ensureTrackingCode(db(), a, at(8));
    // Record the waits instead of waiting for them.
    const waits: number[] = [];
    const service = ctx.app.get(OrderTrackingService) as unknown as { sleep: (ms: number) => Promise<void> };
    const original = service.sleep;
    service.sleep = (ms) => {
      waits.push(ms);
      return Promise.resolve();
    };
    try {
      // Well-formed codes that exist nowhere, from many addresses (each stays under its own per-address limit).
      for (let n = 0; n < 61; n += 1) {
        const unknown = `PLC-${TRACKING_CODE_ALPHABET[n % 31]}${TRACKING_CODE_ALPHABET[Math.floor(n / 31)]}ZZZZ`;
        const response = await ctx.app.inject({
          method: 'GET',
          url: `/api/v1/public/tracking/${unknown}`,
          headers: { 'x-server-code': NO_SERVER_CODE },
          remoteAddress: `10.20.${Math.floor(n / 200)}.${(n % 200) + 1}`,
        });
        expect(response.statusCode).toBe(404);
      }
      // The first misses of the minute answer at once; later ones wait longer each time, up to the cap.
      expect(waits.length).toBe(61 - TRACKING_MISS_DELAY.freeMisses);
      expect(waits).toEqual([...waits].sort((x, y) => x - y));
      expect(waits[0]).toBe(TRACKING_MISS_DELAY.stepMs);
      expect(waits[waits.length - 1]).toBe(TRACKING_MISS_DELAY.capMs);
      // A real customer from another address is served, with no wait, while the guessing goes on.
      waits.length = 0;
      const served = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/public/tracking/${code}`,
        headers: { 'x-server-code': NO_SERVER_CODE },
        remoteAddress: '10.99.0.1',
      });
      expect(served.statusCode).toBe(200);
      expect(waits).toEqual([]);
    } finally {
      service.sleep = original;
    }
  });

  it('holds at most a bounded number of waiting misses: the excess is refused, a hit is still served', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910003 });
    await setStage(a, 'in_review', at(9));
    const code = await ensureTrackingCode(db(), a, at(8));
    const service = ctx.app.get(OrderTrackingService) as unknown as { sleep: (ms: number) => Promise<void> };
    const original = service.sleep;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    service.sleep = () => gate;
    try {
      // Put the minute past the free misses (the waits are held, so run them as one group).
      const total = TRACKING_MISS_DELAY.freeMisses + TRACKING_MISS_DELAY.maxWaiting + 6;
      const pending = Array.from({ length: total }, (_, n) =>
        ctx.app.inject({
          method: 'GET',
          url: `/api/v1/public/tracking/PLC-${TRACKING_CODE_ALPHABET[n % 31]}${TRACKING_CODE_ALPHABET[Math.floor(n / 31)]}YYYY`,
          headers: { 'x-server-code': NO_SERVER_CODE },
          remoteAddress: `10.30.${Math.floor(n / 200)}.${(n % 200) + 1}`,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      // A real customer is served while the waiting ones are held.
      const served = await ctx.app.inject({ method: 'GET', url: `/api/v1/public/tracking/${code}`, headers: { 'x-server-code': NO_SERVER_CODE }, remoteAddress: '10.99.0.2' });
      expect(served.statusCode).toBe(200);
      release();
      const statuses = (await Promise.all(pending)).map((response) => response.statusCode);
      expect(statuses.filter((s) => s === 404).length).toBe(TRACKING_MISS_DELAY.freeMisses + TRACKING_MISS_DELAY.maxWaiting);
      expect(statuses.filter((s) => s === 429).length).toBe(6);
    } finally {
      release();
      service.sleep = original;
    }
  });

  it('never writes the code to the logs, the throttle keys or the audit trail', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910001 });
    await setStage(a, 'in_review', at(9));
    const code = await ensureTrackingCode(db(), a, at(8));
    await get(code);
    await get('PLC-ZZZZZZ');
    const text = JSON.stringify(ctx.capture.lines());
    expect(text).not.toContain(code);
    expect(maskShareToken(`/api/v1/public/tracking/${code}`)).not.toContain(code);
    const keys = await pool().query('select key from auth_throttle');
    expect(JSON.stringify(keys.rows)).not.toContain(code);
    const audit = await pool().query('select detail from audit_log');
    expect(JSON.stringify(audit.rows)).not.toContain(code);
  });

  it('is reachable without the server code (the customer has none) and without a session', async () => {
    await reset();
    const a = await newOrder({ erpNumber: 910001 });
    await setStage(a, 'received', at(9));
    const code = await ensureTrackingCode(db(), a, at(8));
    const response = await ctx.app.inject({ method: 'GET', url: `/api/v1/public/tracking/${code}` });
    expect(response.statusCode).toBe(200);
  });
});
