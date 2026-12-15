import { randomUUID } from 'node:crypto';
import { account, salesOrder, salesOrderItem } from '@salesforce/db';
import { SankhyaGatewayError, type ExternalOrder, type ExternalOrderItem } from '@salesforce/sankhya';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXTERNAL_MIRROR_ACCOUNT_EMAIL, ExternalOrderMirrorService } from '../../src/integration/external-order-mirror.service.js';
import { createLogger } from '../../src/observability/logger.js';
import { closeAllThenStop, createMigratedDatabase, startPostgres, type MigratedDatabase, type TestPostgres } from '../helpers/postgres.js';

/** Mirror of the orders born in Sankhya (owner 2026-12-03): synthetic data, stub reader, real PostgreSQL. */
const NOW0 = Date.parse('2026-12-03T12:00:00Z');
let postgres: TestPostgres;
const databases: MigratedDatabase[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
});
afterAll(async () => {
  await closeAllThenStop(databases.map((d) => () => d.handle.close()), postgres);
});

const header = (erpNumber: number, over: Partial<ExternalOrder> = {}): ExternalOrder => ({
  erpNumber,
  customerCode: 77,
  sellerCode: 103,
  topCode: 1001,
  negotiatedAt: '2026-11-20',
  totalAmount: '200.00',
  ipiAmount: null,
  negotiationTypeCode: null,
  changedAt: null,
  freightAmount: null,
  freightType: null,
  carrierCode: null,
  carrierName: null,
  notes: null,
  companyCode: null,
  loadOrder: null,
  ...over,
});
const line = (erpNumber: number, lineNo: number, over: Partial<ExternalOrderItem> = {}): ExternalOrderItem => ({
  erpNumber,
  lineNo,
  productCode: 500 + lineNo,
  description: `Produto ${lineNo}`,
  unit: 'UN',
  quantity: '2',
  unitPrice: '100.00',
  discountPercent: null,
  lineTotal: '200.00',
  ipiAmount: null,
  ...over,
});

async function world(erpEnvironment: string | null = 'sandbox') {
  const database = await createMigratedDatabase(postgres);
  databases.push(database);
  await database.handle.pool.query(
    `INSERT INTO installation_configuration_version (id, version_label, source_kind, payload, content_hash, synced_at, is_current)
     VALUES ($1, 'v1', 'demo', '{}'::jsonb, 'h', now(), true)`,
    [randomUUID()],
  );
  const source = {
    headers: [] as ExternalOrder[],
    lines: [] as ExternalOrderItem[],
    fail: false,
    sinces: [] as string[],
  };
  let nowMs = NOW0;
  const gateway = {
    async *readExternalOrders(options: { since: string }) {
      source.sinces.push(options.since);
      if (source.fail) throw new SankhyaGatewayError('unavailable', { code: 'down', message: 'down' });
      yield source.headers;
    },
    async *readExternalOrderItems() {
      yield source.lines;
    },
  };
  const service = new ExternalOrderMirrorService({
    db: database.handle,
    gateway,
    logger: createLogger({ level: 'silent', service: 'test' }),
    now: () => new Date(nowMs),
    erpEnvironment,
  });
  const order = async (erpNumber: number) => (await database.handle.db.select().from(salesOrder).where(eq(salesOrder.erpNumber, erpNumber)))[0];
  const items = async (id: string) => database.handle.db.select().from(salesOrderItem).where(eq(salesOrderItem.orderId, id)).orderBy(asc(salesOrderItem.lineNo));
  return {
    database,
    source,
    service,
    order,
    items,
    advance: (ms: number) => {
      nowMs += ms;
    },
    set: (h: ExternalOrder[], l: ExternalOrderItem[]) => {
      source.headers = h;
      source.lines = l;
    },
  };
}

describe('ExternalOrderMirrorService.runOnce', () => {
  it('inserts new orders with items, read-only shape, ERP environment and a single disabled technical mirror account', async () => {
    const w = await world();
    w.set(
      [header(9001, { totalAmount: '300.00', ipiAmount: '5.00' }), header(9002, { sellerCode: null })],
      [
        line(9001, 1),
        line(9001, 2, { unitPrice: '0', lineTotal: '0', discountPercent: '150' }),
        line(9001, 3, { discountPercent: '12.5' }),
        line(9002, 1),
      ],
    );
    expect(await w.service.runOnce()).toEqual({ checked: 2, updated: 2 });
    expect(w.source.sinces[0]).toBe('2026-10-04'); // 60 days before the injected clock

    const order = (await w.order(9001))!;
    expect(order).toMatchObject({
      origin: 'erp',
      status: 'sent',
      customerCode: 77,
      sellerCode: 103,
      topCode: 1001,
      erpEnvironment: 'sandbox',
      datasetOrigin: 'sankhya',
      erpNumber: 9001,
    });
    expect(Number(order.estimatedTotal)).toBe(300);
    expect(Number(order.erpIpiAmount)).toBe(5);
    expect(order.createdAt.toISOString().slice(0, 10)).toBe('2026-11-20'); // DTNEG
    expect((await w.order(9002))!.sellerCode).toBeNull();

    const rows = await w.items(order.id);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ lineNo: 1, productCode: 501, priceState: 'priced' });
    expect(Number(rows[0]!.estimatedLineTotal)).toBe(200);
    expect(rows[1]).toMatchObject({ priceState: 'zero', estimatedLineTotal: null });
    expect(Number(rows[1]!.unitListPrice)).toBe(0);
    expect(Number(rows[1]!.discountPercent)).toBe(99.99); // limited
    expect(Number(rows[2]!.discountPercent)).toBe(12.5);

    const mirror = await w.database.handle.db.select().from(account).where(sql`lower(${account.email}) = ${EXTERNAL_MIRROR_ACCOUNT_EMAIL}`);
    expect(mirror).toHaveLength(1);
    expect(mirror[0]).toMatchObject({ status: 'disabled', role: 'technical' });
    expect(order.createdByAccountId).toBe(mirror[0]!.id);
    expect((await w.order(9002))!.createdByAccountId).toBe(mirror[0]!.id);
  });

  it('reuses the mirror account across runs and service instances', async () => {
    const w = await world();
    w.set([header(9101)], [line(9101, 1)]);
    await w.service.runOnce();
    w.set([header(9101), header(9102)], [line(9101, 1), line(9102, 1)]);
    await w.service.runOnce();
    const count = await w.database.handle.pool.query(`SELECT count(*)::int AS n FROM account WHERE lower(email) = $1`, [EXTERNAL_MIRROR_ACCOUNT_EMAIL]);
    expect(count.rows[0].n).toBe(1);
  });

  it('a second identical read changes nothing and keeps updatedAt', async () => {
    const w = await world();
    w.set([header(9201)], [line(9201, 1), line(9201, 2)]);
    await w.service.runOnce();
    const before = (await w.order(9201))!;
    w.advance(5 * 60_000);
    expect(await w.service.runOnce()).toEqual({ checked: 1, updated: 0 });
    const after = (await w.order(9201))!;
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    expect(await w.items(after.id)).toHaveLength(2);
  });

  it('a changed total or changed items update the order and bump updatedAt', async () => {
    const w = await world();
    w.set([header(9301)], [line(9301, 1)]);
    await w.service.runOnce();
    const first = (await w.order(9301))!;

    w.advance(5 * 60_000);
    w.set([header(9301, { totalAmount: '250.00' })], [line(9301, 1)]);
    expect(await w.service.runOnce()).toEqual({ checked: 1, updated: 1 });
    const second = (await w.order(9301))!;
    expect(Number(second.estimatedTotal)).toBe(250);
    expect(second.updatedAt.getTime()).toBeGreaterThan(first.updatedAt.getTime());
    expect(second.id).toBe(first.id);

    w.advance(5 * 60_000);
    w.set([header(9301, { totalAmount: '250.00' })], [line(9301, 1), line(9301, 2, { quantity: '5', lineTotal: '500.00' })]);
    expect(await w.service.runOnce()).toEqual({ checked: 1, updated: 1 });
    const third = (await w.order(9301))!;
    expect(third.updatedAt.getTime()).toBeGreaterThan(second.updatedAt.getTime());
    expect((await w.items(third.id)).map((i) => i.productCode)).toEqual([501, 502]);
  });

  it('follows the negotiation and the last change made in Sankhya', async () => {
    const w = await world();
    w.set([header(9401, { negotiationTypeCode: 11, changedAt: '2026-11-20T09:15:00-03:00' })], [line(9401, 1)]);
    await w.service.runOnce();
    const first = (await w.order(9401))!;
    expect(first.negotiationTypeCode).toBe(11);
    expect(first.updatedAt.toISOString()).toBe('2026-11-20T12:15:00.000Z');
    w.advance(5 * 60_000);
    expect(await w.service.runOnce()).toEqual({ checked: 1, updated: 0 });

    w.set([header(9401, { negotiationTypeCode: 12, changedAt: '2026-11-23T07:47:58-03:00' })], [line(9401, 1)]);
    expect(await w.service.runOnce()).toEqual({ checked: 1, updated: 1 });
    const second = (await w.order(9401))!;
    expect(second.negotiationTypeCode).toBe(12);
    expect(second.updatedAt.toISOString()).toBe('2026-11-23T10:47:58.000Z');
    expect(second.version).toBe(first.version + 1);
  });

  it('never touches an order born in the Force that shares the ERP number', async () => {
    const w = await world();
    const pool = w.database.handle.pool;
    const accountId = randomUUID();
    const configId = (await pool.query(`SELECT id FROM installation_configuration_version LIMIT 1`)).rows[0].id as string;
    await pool.query(`INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 's@example.test', 'S', 'x', 'seller')`, [accountId]);
    const id = randomUUID();
    await pool.query(
      `INSERT INTO sales_order (id, customer_code, seller_code, created_by_account_id, status, negotiation_type_code, client_request_id, config_version_id, dataset_origin, erp_environment, external_origin_id, erp_number, estimated_total)
       VALUES ($1, 55, 9, $2, 'sent', 11, $3, $4, 'sankhya', 'sandbox', $5, 9401, 10)`,
      [id, accountId, randomUUID(), configId, id],
    );
    await pool.query(`INSERT INTO sales_order_item (id, order_id, line_no, product_code, product_description, unit, quantity, unit_list_price, price_state, discount_percent, estimated_line_total) VALUES ($1, $2, 1, 1, 'X', 'UN', 1, 10, 'priced', 0, 10)`, [randomUUID(), id]);
    const before = (await w.order(9401))!;
    w.set([header(9401, { customerCode: 99, totalAmount: '999.00' })], [line(9401, 1), line(9401, 2)]);
    expect(await w.service.runOnce()).toEqual({ checked: 1, updated: 0 });
    const after = (await w.order(9401))!;
    expect(after).toEqual(before);
    expect(after.origin).not.toBe('erp');
    expect(await w.items(id)).toHaveLength(1);
    // and, absent from the ERP, it is never flagged removed either
    w.set([], []);
    await w.service.runOnce();
    await w.service.runOnce();
    expect((await w.order(9401))!.erpRemovedAt).toBeNull();
  });

  it('absent once stays visible, absent twice is flagged removed, back again is restored (with audit)', async () => {
    const w = await world();
    w.set([header(9501), header(9502)], [line(9501, 1), line(9502, 1)]);
    await w.service.runOnce();

    w.set([header(9502)], [line(9502, 1)]);
    expect(await w.service.runOnce()).toEqual({ checked: 1, updated: 0 });
    expect((await w.order(9501))!.erpRemovedAt).toBeNull();

    w.advance(5 * 60_000);
    expect(await w.service.runOnce()).toEqual({ checked: 1, updated: 1 });
    const removed = (await w.order(9501))!;
    expect(removed.erpRemovedAt).not.toBeNull();
    expect((await w.order(9502))!.erpRemovedAt).toBeNull();

    // already removed: further absences are not counted again
    expect(await w.service.runOnce()).toEqual({ checked: 1, updated: 0 });

    w.advance(5 * 60_000);
    w.set([header(9501), header(9502)], [line(9501, 1), line(9502, 1)]);
    expect(await w.service.runOnce()).toEqual({ checked: 2, updated: 1 });
    const restored = (await w.order(9501))!;
    expect(restored.erpRemovedAt).toBeNull();
    expect(restored.erpMissingChecks).toBe(0);
    expect(restored.id).toBe(removed.id);

    const audits = await w.database.handle.pool.query(`SELECT action FROM audit_log WHERE action IN ('order.erp_removed','order.erp_restored')`);
    expect(audits.rows.map((r: { action: string }) => r.action).sort()).toEqual(['order.erp_removed', 'order.erp_restored']);
  });

  it('a single missed read followed by a reappearance resets the miss counter', async () => {
    const w = await world();
    w.set([header(9601), header(9602)], [line(9601, 1), line(9602, 1)]);
    await w.service.runOnce();
    w.set([header(9602)], [line(9602, 1)]);
    await w.service.runOnce();
    expect((await w.order(9601))!.erpMissingChecks).toBe(1);
    w.set([header(9601), header(9602)], [line(9601, 1), line(9602, 1)]);
    await w.service.runOnce();
    expect((await w.order(9601))!.erpMissingChecks).toBe(0);
    w.set([header(9602)], [line(9602, 1)]);
    await w.service.runOnce();
    expect((await w.order(9601))!.erpRemovedAt).toBeNull(); // misses must be consecutive
  });

  it('a mass absence (> 20 and > 30%) removes nothing: the read looks partial', async () => {
    const w = await world();
    const numbers = Array.from({ length: 25 }, (_, i) => 9700 + i);
    w.set(numbers.map((n) => header(n)), numbers.map((n) => line(n, 1)));
    await w.service.runOnce();
    w.set([header(9700), header(9701)], [line(9700, 1), line(9701, 1)]);
    for (let i = 0; i < 3; i += 1) {
      expect(await w.service.runOnce()).toEqual({ checked: 2, updated: 0 });
    }
    const removed = await w.database.handle.pool.query(`SELECT count(*)::int AS n FROM sales_order WHERE erp_removed_at IS NOT NULL`);
    expect(removed.rows[0].n).toBe(0);
  });

  it('a small absence among many mirrored orders (<= 30%) is still removed after two reads', async () => {
    const w = await world();
    const numbers = Array.from({ length: 30 }, (_, i) => 9800 + i);
    w.set(numbers.map((n) => header(n)), numbers.map((n) => line(n, 1)));
    await w.service.runOnce();
    const keep = numbers.slice(0, 25);
    w.set(keep.map((n) => header(n)), keep.map((n) => line(n, 1)));
    await w.service.runOnce();
    expect(await w.service.runOnce()).toEqual({ checked: 25, updated: 5 });
  });

  it('a failed read keeps everything and reports failed with the classified failure', async () => {
    const w = await world();
    w.set([header(9901)], [line(9901, 1)]);
    await w.service.runOnce();
    w.source.fail = true;
    const run = await w.service.runOnce();
    expect(run).toMatchObject({ checked: 0, updated: 0, failed: true, failure: { errorClass: 'unavailable', errorCode: 'down' } });
    expect(await w.service.runOnce()).toMatchObject({ failed: true }); // a failing read is never counted as absence
    const kept = (await w.order(9901))!;
    expect(kept.erpRemovedAt).toBeNull();
    expect(kept.erpMissingChecks).toBe(0);
  });

  it.each([[null], ['']])('without an ERP environment (%j) it reads nothing and writes nothing', async (environment) => {
    const w = await world(environment);
    w.set([header(9951)], [line(9951, 1)]);
    expect(await w.service.runOnce()).toEqual({ checked: 0, updated: 0 });
    expect(w.source.sinces).toEqual([]);
    const count = await w.database.handle.pool.query(`SELECT (SELECT count(*)::int FROM sales_order) AS orders, (SELECT count(*)::int FROM account) AS accounts`);
    expect(count.rows[0]).toEqual({ orders: 0, accounts: 1 }); // the technical mirror account comes from migration 0074
  });
});
