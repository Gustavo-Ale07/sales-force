import { randomUUID } from 'node:crypto';
import { auditLog, integrationOrderDryRun, integrationOutbox, salesOrder } from '@salesforce/db';
import { defaultUnconfiguredConfiguration, type InstallationConfiguration } from '@salesforce/domain';
import { budgetedTransport, buildIncluirNotaBody, FakeGateway, FakeOrderBook, RequestBudget, SankhyaGatewayError, type OrderWriteRequest } from '@salesforce/sankhya';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditService } from '../../src/iam/audit.service.js';
import { requeueDeliveredOrder, ResendRefused } from '../../src/integration/order-resend.js';
import { enqueueOrderEdit, type OrderEditSnapshot } from '../../src/orders/order-edit.js';
import { enqueueOrderDelivery, requestDeliveryVerification, requeueRejectedDelivery } from '../../src/orders/order-erp-delivery.js';
import { MAX_DELIVERY_ATTEMPTS } from '../../src/integration/order-delivery.policy.js';
import {
  OrderDeliveryService,
  type OrderDeliveryGateway,
  type OrderDeliverySettings,
} from '../../src/integration/order-delivery.service.js';
import { createLogger } from '../../src/observability/logger.js';
import {
  closeAllThenStop,
  createMigratedDatabase,
  startPostgres,
  type MigratedDatabase,
  type TestPostgres,
} from '../helpers/postgres.js';

const ORIGIN_FIELD = 'AD_TESTE_ORIGEM';
const START = Date.parse('2026-10-30T12:00:00Z');

let postgres: TestPostgres;
const databases: MigratedDatabase[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
});
afterAll(async () => {
  await closeAllThenStop(
    databases.map((database) => () => database.handle.close()),
    postgres,
  );
});

const err = (kind: ConstructorParameters<typeof SankhyaGatewayError>[0], code = `t_${kind}`) =>
  new SankhyaGatewayError(kind, { code, message: `synthetic ${kind}` });

function configuration(top = 1001): InstallationConfiguration {
  const base = defaultUnconfiguredConfiguration();
  return {
    ...base,
    general: { ...base.general, enabled: true, enabledCompanyCodes: [1], defaultCompanyCode: 1 },
    sales: { ...base.sales, orderTopCode: top, eligibleOrderTopCodes: [1000, 1001], orderStockLocationCode: 209 },
  };
}

interface SeedOptions {
  env?: string | null;
  unit?: string | null;
  noPrice?: boolean;
  notes?: string;
}

interface World {
  readonly database: MigratedDatabase;
  readonly book: FakeOrderBook;
  readonly service: OrderDeliveryService;
  readonly includes: OrderWriteRequest[];
  readonly deletes: number[];
  seed(over?: SeedOptions): Promise<{ orderId: string; outboxId: string }>;
  advance(ms: number): void;
  /** The next `count` origin lookups answer "not found" even if the note exists (the ERP is still processing it). */
  hideFinds(count: number): void;
  setConfiguration(value: InstallationConfiguration): Promise<void>;
  outbox(id: string): Promise<typeof integrationOutbox.$inferSelect>;
  order(id: string): Promise<typeof salesOrder.$inferSelect>;
}

async function world(options: { mode?: 'dry_run' | 'live'; book?: FakeOrderBook; budget?: RequestBudget } = {}): Promise<World> {
  const database = await createMigratedDatabase(postgres);
  databases.push(database);
  const db = database.handle.db;
  const pool = database.handle.pool;
  const accountId = randomUUID();
  const configId = randomUUID();
  const clock = { ms: START };
  const book = options.book ?? new FakeOrderBook();
  const fake = new FakeGateway({ orders: book });
  const includes: OrderWriteRequest[] = [];
  const deletes: number[] = [];
  const hidden = { finds: 0 };
  // Every delivery call stands for one HTTP request through the budgeted transport (M3), like the real gateway.
  const charge = budgetedTransport(async () => ({ status: 200, headers: {}, body: '' }));
  const request = () => charge({ method: 'POST', url: 'https://x.test', headers: {}, body: '', timeoutMs: 1000 });
  const gateway: OrderDeliveryGateway = {
    includeOrder: async (request_, callOptions) => {
      await request();
      includes.push(request_);
      return fake.includeOrder(request_, callOptions);
    },
    confirmOrder: async (number, o) => {
      await request();
      return fake.confirmOrder(number, o);
    },
    findOrderByOrigin: async (field, id, o) => {
      await request();
      if (hidden.finds > 0) {
        hidden.finds -= 1;
        return null;
      }
      return fake.findOrderByOrigin(field, id, o);
    },
    readWrittenOrder: async (number, o) => {
      await request();
      return fake.readWrittenOrder(number, o);
    },
    readOrderStatusFacts: (numbers, o) => fake.readOrderStatusFacts(numbers, o),
    readOrderReleaseFacts: (numbers, o) => fake.readOrderReleaseFacts(numbers, o),
    readOrderStageFacts: (numbers, o) => fake.readOrderStageFacts(numbers, o),
    readOrderEditFacts: (numbers, o) => fake.readOrderEditFacts(numbers, o),
    deleteOrder: async (number, o) => {
      await request();
      deletes.push(number);
      return fake.deleteOrder(number, o);
    },
  };
  const now = () => new Date(clock.ms);
  const settings: OrderDeliverySettings = {
    mode: options.mode ?? 'live',
    originField: ORIGIN_FIELD,
    target: { environment: 'sandbox' },
  };
  const service = new OrderDeliveryService({
    db: database.handle,
    gateway,
    settings,
    ...(options.budget === undefined ? {} : { budget: options.budget }),
    audit: new AuditService(db, now),
    logger: createLogger({ level: 'silent', service: 'test' }),
    now,
  });
  await pool.query(
    `INSERT INTO account (id, email, display_name, password_hash, role) VALUES ($1, 'd@example.test', 'D', 'x', 'seller')`,
    [accountId],
  );
  await pool.query(
    `INSERT INTO installation_configuration_version (id, version_label, source_kind, payload, content_hash, synced_at, is_current)
     VALUES ($1, 'v1', 'demo', $2::jsonb, 'h', now(), true)`,
    [configId, JSON.stringify(configuration())],
  );
  const seed: World['seed'] = async (over = {}) => {
    const orderId = randomUUID();
    const outboxId = randomUUID();
    const env = over.env === undefined ? 'sandbox' : over.env;
    await pool.query(
      `INSERT INTO sales_order (id, customer_code, seller_code, created_by_account_id, status, negotiation_type_code, freight_type, notes, client_request_id, config_version_id, dataset_origin, erp_environment, external_origin_id, created_at)
       VALUES ($1, 77, 9, $2, 'queued', 11, 'FOB', $3, $4, $5, 'sankhya', $6, $8, $7)`,
      [orderId, accountId, over.notes ?? 'Entregar pela manha', randomUUID(), configId, env, new Date(START), orderId],
    );
    await pool.query(
      `INSERT INTO sales_order_item (id, order_id, line_no, product_code, product_description, unit, quantity, unit_list_price, price_state, price_table_code, price_version_id, discount_percent, estimated_line_total)
       VALUES ($1, $2, 1, 4158, 'P', $3, 0.2, $4, $5, 1, 1, 8, $6)`,
      [
        randomUUID(),
        orderId,
        over.unit === undefined ? 'PT' : over.unit,
        over.noPrice === true ? null : '10',
        over.noPrice === true ? 'none' : 'priced',
        over.noPrice === true ? null : '1.84',
      ],
    );
    await pool.query(
      `INSERT INTO integration_outbox (id, aggregate_type, aggregate_id, operation, payload, origin_id, status, next_attempt_at, created_at)
       VALUES ($1, 'sales_order', $2, 'send_order', '{}', $4, 'pending', $3, $3)`,
      [outboxId, orderId, new Date(clock.ms), orderId],
    );
    return { orderId, outboxId };
  };
  return {
    database,
    book,
    service,
    includes,
    deletes,
    seed,
    advance: (ms) => {
      clock.ms += ms;
    },
    hideFinds: (count) => {
      hidden.finds = count;
    },
    setConfiguration: async (value) => {
      await pool.query(`UPDATE installation_configuration_version SET payload = $1::jsonb`, [JSON.stringify(value)]);
    },
    outbox: async (id) => {
      const [row] = await db.select().from(integrationOutbox).where(eq(integrationOutbox.id, id));
      if (row === undefined) throw new Error('outbox row missing');
      return row;
    },
    order: async (id) => {
      const [row] = await db.select().from(salesOrder).where(eq(salesOrder.id, id));
      if (row === undefined) throw new Error('order missing');
      return row;
    },
  };
}

const ops = (book: FakeOrderBook) => book.calls.map((c) => c.operation);

describe('dry run (D-6)', () => {
  it('D-Z: the dry run is terminal, releases the origin id, returns the order to draft and is never picked again', async () => {
    const w = await world({ mode: 'dry_run' });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'dry_run', originId: null, nextAttemptAt: null });
    expect((await w.order(orderId)).status).toBe('draft');
    expect((await w.service.runDue()).processed).toBe(0);
    // A new "Enviar ao Sankhya" creates a NEW record for the same order (the old one never blocks it).
    await w.database.handle.db.transaction(async (tx) => {
      const [order] = await tx.select().from(salesOrder).where(eq(salesOrder.id, orderId));
      await enqueueOrderDelivery(tx, order!, new Date());
    });
    const rows = await w.database.handle.db.select().from(integrationOutbox).where(eq(integrationOutbox.aggregateId, orderId));
    expect(rows.map((r) => r.status).sort()).toEqual(['dry_run', 'pending']);
  });

  it('stores the sanitized payload, calls nothing and parks the row', async () => {
    const w = await world({ mode: 'dry_run' });
    const { orderId, outboxId } = await w.seed({ notes: 'Segredo do cliente 11 99999-0000' });
    const summary = await w.service.runDue();
    expect(summary.processed).toBe(1);
    expect(w.book.calls).toEqual([]);
    expect(w.book.orders).toEqual([]);
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'dry_run', nextAttemptAt: null, lastStep: 'dry_run' });
    expect((await w.order(orderId)).status).toBe('draft');
    const [record] = await w.database.handle.db.select().from(integrationOrderDryRun);
    expect(record?.orderId).toBe(orderId);
    const text = JSON.stringify(record?.payload);
    expect(text).not.toContain('Segredo');
    expect(text).not.toContain('99999');
    expect(text).toMatch(/sha256:[0-9a-f]{64}/);
    expect(text).toContain(ORIGIN_FIELD);
    expect((await w.service.runDue()).processed).toBe(0);
    expect(await w.database.handle.db.select().from(integrationOrderDryRun)).toHaveLength(1);
  });

  it('leaves no credential text in the dry-run record or the outbox row', async () => {
    const w = await world({ mode: 'dry_run' });
    const { outboxId } = await w.seed({});
    await w.service.runDue();
    const [record] = await w.database.handle.db.select().from(integrationOrderDryRun);
    const forbidden = /authorization|bearer|x-token|client_secret|password|basicauth/i;
    expect(JSON.stringify(record)).not.toMatch(forbidden);
    expect(JSON.stringify(await w.outbox(outboxId))).not.toMatch(forbidden);
  });

  it('purges records older than 30 days and keeps newer ones', async () => {
    const w = await world({ mode: 'dry_run' });
    await w.seed();
    await w.service.runDue();
    w.advance(31 * 24 * 3600_000);
    const second = await w.seed();
    await w.service.runDue();
    expect(await w.service.purgeDryRuns()).toBe(1);
    const left = await w.database.handle.db.select().from(integrationOrderDryRun);
    expect(left.map((r) => r.orderId)).toEqual([second.orderId]);
  });

  it('a configuration problem rejects the order instead of storing a broken payload', async () => {
    const w = await world({ mode: 'dry_run' });
    const { orderId, outboxId } = await w.seed({ unit: null });
    await w.service.runDue();
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'rejected', lastErrorClass: 'validation' });
    expect((await w.order(orderId)).status).toBe('rejected');
    expect(await w.database.handle.db.select().from(integrationOrderDryRun)).toHaveLength(0);
  });
});

describe('EDIT-1: the worker never inserts into the outbox (force_worker has no INSERT there)', () => {
  it('without the order send_order row the edit is refused before any ERP call, nothing deleted, no row created', async () => {
    const w = await world();
    const { orderId, outboxId } = await w.seed();
    const pool = w.database.handle.pool;
    await pool.query(`DELETE FROM integration_outbox WHERE id = $1`, [outboxId]);
    const editId = randomUUID();
    const payload = {
      edit: {
        oldErpNumber: 4242,
        previousStatus: 'sent',
        actorAccountId: null,
        operator: 'os:tester',
        snapshot: {
          header: { customerCode: 77, sellerCode: 9, negotiationTypeCode: 11, topCode: null, carrierCode: null, freightType: 'FOB', discountAboveLimitAccepted: false, notes: null, estimatedTotal: '0', discountAuthority: 'seller', configVersionId: randomUUID() },
          items: [],
        },
      },
    };
    await pool.query(
      `INSERT INTO integration_outbox (id, aggregate_type, aggregate_id, operation, payload, origin_id, status, next_attempt_at, created_at)
       VALUES ($1, 'sales_order', $2, 'edit_order', $3::jsonb, $4, 'pending', '2000-01-01', '2000-01-01')`,
      [editId, orderId, JSON.stringify(payload), `edit:${randomUUID()}`],
    );
    await w.service.runDue();
    expect(w.deletes).toHaveLength(0);
    expect(await w.outbox(editId)).toMatchObject({ status: 'rejected' });
    expect((await w.outbox(editId)).lastErrorMessage).toContain('send_row_missing');
    expect((await w.order(orderId)).status).toBe('sent');
    const sends = await pool.query(`SELECT 1 FROM integration_outbox WHERE aggregate_id = $1 AND operation = 'send_order'`, [orderId]);
    expect(sends.rowCount).toBe(0);
  });
});

describe('M1: re-queue of a delivered order (roteiro step 3)', () => {
  it('SNK-4: the same outbox row and origin are re-run, the ERP finds the note and only links it', async () => {
    const w = await world();
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    const sent = await w.order(orderId);
    expect(sent.status).toBe('sent');
    const before = await w.outbox(outboxId);

    const audit = new AuditService(w.database.handle.db, () => new Date());
    const result = await requeueDeliveredOrder(w.database.handle, audit, orderId, new Date(0));
    expect(result).toEqual({ outboxId, originId: before.originId, erpNumber: sent.erpNumber });
    expect(await w.order(orderId)).toMatchObject({ status: 'queued', erpNumber: sent.erpNumber });
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'pending', originId: before.originId });

    await w.service.runDue();
    expect(w.book.orders).toHaveLength(1);
    expect(w.includes).toHaveLength(1);
    expect(w.book.count('include')).toBe(1);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', erpNumber: sent.erpNumber });
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'confirmed', originId: before.originId });
    const rows = await w.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'order.erp_resend_requested'));
    expect(rows).toHaveLength(1);
  });

  it('a re-queued old delivery starts a new clock: it is never flagged "stuck" the moment it is re-queued (order 26539)', async () => {
    const w = await world();
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    const pool = w.database.handle.pool;
    // The delivery was made long ago: its original creation is far beyond the escalation limit.
    await pool.query(`UPDATE integration_outbox SET created_at = $2 WHERE id = $1`, [outboxId, new Date(START - 3 * 24 * 3_600_000)]);
    const audit = new AuditService(w.database.handle.db, () => new Date());
    await requeueDeliveredOrder(w.database.handle, audit, orderId, new Date(START));
    await (w.service as unknown as { reviveAndEscalateStuck(): Promise<void> }).reviveAndEscalateStuck();
    expect((await w.order(orderId)).status).toBe('queued');
    const stuck = await pool.query(`SELECT 1 FROM audit_log WHERE action = 'order.erp_unknown'`);
    expect(stuck.rowCount).toBe(0);
  });

  it('refuses an order that was not delivered and an unknown id', async () => {
    const w = await world();
    const { orderId } = await w.seed();
    const audit = new AuditService(w.database.handle.db, () => new Date());
    await expect(requeueDeliveredOrder(w.database.handle, audit, orderId, new Date(0))).rejects.toMatchObject({ reason: 'order_not_sent' });
    await expect(requeueDeliveredOrder(w.database.handle, audit, randomUUID(), new Date())).rejects.toBeInstanceOf(ResendRefused);
  });
});

describe('M3: request budget', () => {
  it('a full delivery is 3 requests (find, include, reread) and fits a budget of 3', async () => {
    const budget = new RequestBudget(3);
    const w = await world({ budget });
    const { orderId } = await w.seed();
    await w.service.runDue();
    expect(budget.used).toBe(3);
    expect(budget.exhausted).toBe(true);
    expect((await w.order(orderId)).status).toBe('sent');
  });

  it('stops at the limit: the row goes back to pending with reason budget_exhausted, no attempt is consumed and nothing is resent', async () => {
    const budget = new RequestBudget(2);
    const w = await world({ budget });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect(budget.used).toBe(2);
    expect(w.book.orders).toHaveLength(1);
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'pending', lastErrorClass: 'budget_exhausted', attemptCount: 0 });
    expect((await w.order(orderId)).status).toBe('queued');
    // A later sweep does nothing while the budget stays exhausted.
    expect((await w.service.runDue()).processed).toBe(0);
    expect(budget.used).toBe(2);
    expect(w.book.count('include')).toBe(1);
  });
});

// Retry delays carry +-20% jitter (withJitter uses Math.random): fixed at the middle so the tests can advance the clock exactly.
beforeEach(() => { vi.spyOn(Math, 'random').mockReturnValue(0.5); });
afterEach(() => { vi.restoreAllMocks(); });

describe('live delivery', () => {
  it('verifies the origin, includes, rereads (never confirms, D-AJ) and ends sent with the ERP number', async () => {
    const w = await world();
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect(ops(w.book)).toEqual(['find', 'include', 'read']);
    expect(w.book.orders).toHaveLength(1);
    expect(w.book.orders[0]?.request).toMatchObject({
      originId: orderId,
      originField: ORIGIN_FIELD,
      companyCode: 1,
      topCode: 1001,
      stockLocationCode: 209,
      customerCode: 77,
      negotiationTypeCode: 11,
    });
    expect(w.book.orders[0]?.confirmed).toBe(false);
    const order = await w.order(orderId);
    expect(order).toMatchObject({ status: 'sent', erpNumber: w.book.orders[0]?.erpOrderNumber });
    expect(await w.outbox(outboxId)).toMatchObject({
      status: 'confirmed',
      lastStep: 'confirmed',
      nextAttemptAt: null,
      erpReference: String(order.erpNumber),
    });
    const audit = await w.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'order.erp_sent'));
    expect(audit).toHaveLength(1);
    // Customer e-mail "pedido confirmado": one queued row and the public tracking code, created with the number.
    const queued = await w.database.handle.pool.query(`SELECT kind, status FROM outbound_email WHERE order_id = $1`, [orderId]);
    expect(queued.rows).toEqual([{ kind: 'order_confirmed', status: 'pending' }]);
    const codes = await w.database.handle.pool.query(`SELECT code FROM order_tracking WHERE order_id = $1`, [orderId]);
    expect(codes.rows).toHaveLength(1);
  });

  describe('confirmation after the include (erp.confirmAfterInclude; confirmarNota NEEDS VALIDATION in the Sandbox)', () => {
    const enabled = (): InstallationConfiguration => {
      const base = configuration();
      return { ...base, erp: { ...(base.erp ?? {}), confirmAfterInclude: true } };
    };

    it('off by default: the note is included and never confirmed', async () => {
      const w = await world();
      await w.seed();
      await w.service.runDue();
      expect(w.book.count('confirm')).toBe(0);
    });

    it('on: include, reread, confirm, sent', async () => {
      const w = await world();
      await w.setConfiguration(enabled());
      const { orderId, outboxId } = await w.seed();
      await w.service.runDue();
      expect(ops(w.book)).toEqual(['find', 'include', 'read', 'confirm']);
      expect(w.book.orders[0]?.confirmed).toBe(true);
      expect(await w.order(orderId)).toMatchObject({ status: 'sent' });
      expect((await w.outbox(outboxId)).status).toBe('confirmed');
    });

    it('D-4: a quotation is included and never confirmed, even with the confirmation on (order 27041)', async () => {
      const w = await world();
      const base = configuration(1000);
      await w.setConfiguration({ ...base, sales: { ...base.sales, quotationTopCode: 1000 }, erp: { ...(base.erp ?? {}), confirmAfterInclude: true } });
      const { orderId, outboxId } = await w.seed();
      await w.service.runDue();
      expect(w.book.orders[0]?.request.topCode).toBe(1000);
      expect(w.book.count('confirm')).toBe(0);
      expect(w.book.orders[0]?.confirmed).toBe(false);
      expect(await w.order(orderId)).toMatchObject({ status: 'sent' });
      expect((await w.outbox(outboxId)).status).toBe('confirmed');
    });

    it('pending release is not an error: the order is sent, the note stays unconfirmed', async () => {
      const w = await world();
      await w.setConfiguration(enabled());
      w.book.script('confirm', { kind: 'release_pending' });
      const { orderId, outboxId } = await w.seed();
      await w.service.runDue();
      expect(w.book.orders[0]?.confirmed).toBe(false);
      expect(await w.order(orderId)).toMatchObject({ status: 'sent' });
      expect(await w.outbox(outboxId)).toMatchObject({ status: 'confirmed', lastErrorMessage: null });
    });

    it('insufficient stock: parked with the readable reason, never re-included; the confirmation can be repeated', async () => {
      const w = await world();
      await w.setConfiguration(enabled());
      w.book.script('confirm', { kind: 'error', error: new SankhyaGatewayError('validation', { code: 'erp_refused_confirmation', message: 'The ERP did not confirm the order: Estoque insuficiente.' }) });
      const { orderId, outboxId } = await w.seed();
      await w.service.runDue();
      const parked = await w.outbox(outboxId);
      expect(parked).toMatchObject({ status: 'unknown', nextAttemptAt: null });
      expect(parked.lastErrorMessage).toContain('Estoque insuficiente');
      expect(await w.order(orderId)).toMatchObject({ status: 'unknown' });
      const requested = await w.database.handle.db.transaction(async (tx) =>
        requestDeliveryVerification(tx, await w.order(orderId), new Date(START)),
      );
      expect(requested).toEqual({ kind: 'requested', outboxId });
      await w.service.runDue();
      expect(w.book.count('include')).toBe(1);
      expect(w.book.orders).toHaveLength(1);
      expect(w.book.orders[0]?.confirmed).toBe(true);
      expect(await w.order(orderId)).toMatchObject({ status: 'sent' });
    });

    it('already confirmed in the ERP: no confirmation call at all', async () => {
      const w = await world();
      await w.setConfiguration(enabled());
      w.book.script('include', { kind: 'created_then_error', error: err('unavailable', 'http_503') });
      await w.seed();
      await w.service.runDue();
      w.book.orders[0]!.confirmed = true;
      w.advance(31_000);
      await w.service.runDue();
      expect(w.book.count('confirm')).toBe(0);
    });

    it('timeout: the note stays included and only the confirmation is repeated', async () => {
      const w = await world();
      await w.setConfiguration(enabled());
      w.book.script('confirm', { kind: 'error', error: err('temporary', 'timeout') });
      const { orderId, outboxId } = await w.seed();
      await w.service.runDue();
      expect(await w.outbox(outboxId)).toMatchObject({ status: 'unknown', lastErrorClass: 'temporary' });
      w.advance(31_000);
      await w.service.runDue();
      expect(w.book.count('include')).toBe(1);
      expect(w.book.count('confirm')).toBe(2);
      expect(w.book.orders).toHaveLength(1);
      expect(await w.order(orderId)).toMatchObject({ status: 'sent' });
    });
  });

  it('SNK-4: an include whose answer was lost is found by origin and linked, never sent twice', async () => {
    const w = await world();
    w.book.script('include', { kind: 'created_then_error', error: err('unavailable', 'http_503') });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'unknown', lastErrorClass: 'unavailable' });
    expect(await w.order(orderId)).toMatchObject({ status: 'unknown', erpNumber: null });
    expect(w.book.orders).toHaveLength(1);
    expect((await w.service.runDue()).processed).toBe(0);
    w.advance(61_000);
    await w.service.runDue();
    expect(w.book.count('include')).toBe(1);
    expect(w.book.orders).toHaveLength(1);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', erpNumber: w.book.orders[0]?.erpOrderNumber });
    expect((await w.outbox(outboxId)).status).toBe('confirmed');
  });

  it('Verificar agora: an unknown delivery verified at once finds the note by origin and links it; no second include, no second outbox row', async () => {
    const w = await world();
    w.book.script('include', { kind: 'created_then_error', error: err('unavailable', 'http_503') });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect(await w.order(orderId)).toMatchObject({ status: 'unknown', erpNumber: null });
    expect((await w.service.runDue()).processed).toBe(0); // not due for 30 s on its own
    const requested = await w.database.handle.db.transaction(async (tx) =>
      requestDeliveryVerification(tx, await w.order(orderId), new Date(START)),
    );
    expect(requested).toEqual({ kind: 'requested', outboxId });
    await w.service.runDue();
    expect(w.book.count('include')).toBe(1);
    expect(w.book.orders).toHaveLength(1);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', erpNumber: w.book.orders[0]?.erpOrderNumber });
    expect((await w.outbox(outboxId)).status).toBe('confirmed');
    const rows = await w.database.handle.db.select().from(integrationOutbox).where(eq(integrationOutbox.aggregateId, orderId));
    expect(rows).toHaveLength(1);
  });

  it('G2: after an include timeout the attempts only verify by origin each minute; a note that appears on the 3rd verification is adopted, never included again', async () => {
    const w = await world();
    w.book.script('include', { kind: 'created_then_error', error: err('temporary', 'timeout') });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect(w.book.count('include')).toBe(1);
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'unknown', lastErrorClass: 'temporary' });
    expect((await w.outbox(outboxId)).payload).toMatchObject({ reconcileSince: new Date(START).toISOString() });
    w.hideFinds(2);
    for (let i = 1; i <= 2; i += 1) {
      w.advance(60_000);
      await w.service.runDue();
      expect(w.book.count('include')).toBe(1);
      expect(await w.outbox(outboxId)).toMatchObject({ status: 'unknown', lastErrorClass: 'reconciling' });
      expect((await w.order(orderId)).status).toBe('unknown');
    }
    w.advance(60_000);
    await w.service.runDue();
    expect(w.book.count('include')).toBe(1);
    expect(w.book.orders).toHaveLength(1);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', erpNumber: w.book.orders[0]?.erpOrderNumber });
    expect((await w.outbox(outboxId)).status).toBe('confirmed');
  });

  it('G2: when the reconciliation window ends without the note, the delivery fails with a masked reason (manual resend) and nothing was included twice', async () => {
    const w = await world();
    w.book.script('include', { kind: 'error', error: err('temporary', 'timeout') });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    w.hideFinds(1000);
    for (let i = 0; i < 9; i += 1) {
      w.advance(60_000);
      await w.service.runDue();
      expect((await w.outbox(outboxId)).status).toBe('unknown');
    }
    expect(w.book.count('include')).toBe(1);
    w.advance(60_000);
    await w.service.runDue();
    const row = await w.outbox(outboxId);
    expect(row).toMatchObject({ status: 'rejected', nextAttemptAt: null, lastErrorClass: 'timeout' });
    expect(row.lastErrorMessage).toContain('include_timeout_unconfirmed');
    expect(await w.order(orderId)).toMatchObject({ status: 'rejected', erpNumber: null });
    expect(w.book.count('include')).toBe(1);
    w.advance(3600_000);
    expect((await w.service.runDue()).processed).toBe(0);
  });

  it.each([
    ["HTTP 502", err("unavailable", "http_502")],
    ["HTTP 503", err("unavailable", "http_503")],
    ["HTTP 504", err("unavailable", "http_504")],
    ["a cut connection", err("unavailable", "network_error")],
    ["HTTP 500", err("temporary", "http_500")],
  ])("after %s on the include, a note that only appears minutes later is adopted and a second one is never created", async (_label, failure) => {
    const w = await world();
    // The gateway gave up but Sankhya is still creating the note (observed in the Sandbox: three copies of one order).
    w.book.script("include", { kind: "created_then_error", error: failure });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect((await w.outbox(outboxId)).payload).toMatchObject({ reconcileSince: new Date(START).toISOString() });
    w.hideFinds(4);
    for (let i = 0; i < 5; i += 1) {
      w.advance(60_000);
      await w.service.runDue();
    }
    expect(w.book.count("include")).toBe(1);
    expect(w.book.orders).toHaveLength(1);
    expect(await w.order(orderId)).toMatchObject({ status: "sent", erpNumber: w.book.orders[0]?.erpOrderNumber });
  });

  it("after a 504, a note that never appears ends in failure for a manual decision; the resend looks the origin id up before including", async () => {
    const w = await world();
    w.book.script("include", { kind: "error", error: err("unavailable", "http_504") });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    for (let i = 0; i < 12; i += 1) {
      w.advance(60_000);
      await w.service.runDue();
    }
    expect(await w.outbox(outboxId)).toMatchObject({ status: "rejected", nextAttemptAt: null });
    expect(w.book.count("include")).toBe(1);
    const findsBefore = w.book.count("find");
    await w.database.handle.db.transaction(async (tx) => requeueRejectedDelivery(tx, await w.order(orderId), new Date(START + 3_600_000)));
    w.advance(3_600_000);
    await w.service.runDue();
    expect(w.book.count("find")).toBeGreaterThan(findsBefore);
    expect(w.book.count("include")).toBe(2);
    expect(w.book.orders).toHaveLength(1);
    expect((await w.order(orderId)).status).toBe("sent");
  });

  it("a worker that stopped in the middle of the include only verifies afterwards", async () => {
    const w = await world();
    const { outboxId } = await w.seed();
    await w.database.handle.db
      .update(integrationOutbox)
      .set({ status: "processing", lastStep: "sending", attemptCount: 1, updatedAt: new Date(START - 3_600_000) })
      .where(eq(integrationOutbox.id, outboxId));
    await w.service.runDue();
    expect(w.book.count("include")).toBe(0);
    expect((await w.outbox(outboxId)).status).toBe("unknown");
  });

  it('K2: three notes with the same origin id (live case NUNOTA 2495-2497): none adopted, nothing included, the delivery fails as ambiguous_origin with the numbers logged and audited', async () => {
    const w = await world();
    w.book.script('include', { kind: 'created_then_error', error: err('temporary', 'timeout') });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    const request = w.book.orders[0]?.request;
    if (request === undefined) throw new Error('the first note was not created');
    w.book.include(request);
    w.book.include(request); // the ERP finished the other timed-out includes late
    const numbers = w.book.orders.map((note) => note.erpOrderNumber);
    expect(numbers).toHaveLength(3);
    w.advance(60_000);
    await w.service.runDue();
    const row = await w.outbox(outboxId);
    expect(row).toMatchObject({ status: 'rejected', nextAttemptAt: null, lastErrorClass: 'permanent' });
    expect(row.lastErrorMessage).toContain('ambiguous_origin');
    expect(await w.order(orderId)).toMatchObject({ status: 'rejected', erpNumber: null });
    expect(w.includes).toHaveLength(1); // no new include
    expect(w.book.orders).toHaveLength(3);
    const audit = await w.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'order.erp_rejected'));
    expect(JSON.stringify(audit.map((entry) => entry.detail))).toContain(`"erpOrderNumbers":"${numbers.join(',')}"`);
    // Nothing is retried afterwards.
    w.advance(3600_000);
    expect((await w.service.runDue()).processed).toBe(0);
    expect(w.includes).toHaveLength(1);
  });

  it('K3: the ops resend refuses an order whose delivery found several notes by origin', async () => {
    const w = await world();
    w.book.script('include', { kind: 'created_then_error', error: err('temporary', 'timeout') });
    const { orderId } = await w.seed();
    await w.service.runDue();
    const request = w.book.orders[0]?.request;
    if (request === undefined) throw new Error('the first note was not created');
    w.book.include(request);
    w.advance(60_000);
    await w.service.runDue();
    const audit = new AuditService(w.database.handle.db, () => new Date());
    await expect(requeueDeliveredOrder(w.database.handle, audit, orderId, new Date(0))).rejects.toMatchObject({ reason: 'ambiguous_origin' });
  });

  it('a manual resend of a refused order (no ERP note) sends what the order says now, not the header of the refused attempt', async () => {
    const w = await world();
    w.book.script('include', { kind: 'error', error: err('validation', 'erp_refused_order') });
    const { orderId } = await w.seed();
    await w.service.runDue();
    await w.database.handle.db.update(salesOrder).set({ topCode: 1000 }).where(eq(salesOrder.id, orderId));
    await w.database.handle.db.transaction(async (tx) => requeueRejectedDelivery(tx, await w.order(orderId), new Date(START + 1_000)));
    w.advance(31_000);
    await w.service.runDue();
    expect(w.includes).toHaveLength(2);
    expect(w.includes[1]?.topCode).toBe(1000);
    expect(w.includes[1]?.originId).toBe(orderId);
  });

  it('an include the ERP refused to take (rate limit) is retried once with the same origin id and the frozen header', async () => {
    const w = await world();
    w.book.script('include', { kind: 'error', error: err('rate_limit') });
    const { orderId } = await w.seed();
    await w.service.runDue();
    await w.setConfiguration(configuration(1000));
    w.advance(31_000);
    await w.service.runDue();
    expect(w.includes).toHaveLength(2);
    expect(w.includes[1]).toEqual(w.includes[0]);
    expect(w.includes[0]?.originId).toBe(orderId);
    expect(w.includes[0]?.topCode).toBe(1001);
    expect(w.book.orders).toHaveLength(1);
    expect((await w.order(orderId)).status).toBe('sent');
  });

  it('a business refusal is final: rejected at once, never retried', async () => {
    const w = await world();
    w.book.script('include', { kind: 'error', error: err('validation', 'erp_refused_order') });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'rejected', nextAttemptAt: null, lastErrorClass: 'validation' });
    expect(await w.order(orderId)).toMatchObject({ status: 'rejected', erpNumber: null });
    w.advance(3600_000);
    expect((await w.service.runDue()).processed).toBe(0);
    expect(w.book.count('include')).toBe(1);
  });

  it('exhausted attempts on a temporary error never reject: the order keeps waiting at the slowest cadence, nothing is included (policy 15f157f2)', async () => {
    const w = await world();
    for (let i = 0; i < MAX_DELIVERY_ATTEMPTS; i += 1) w.book.script('find', { kind: 'error', error: err('unavailable') });
    const { orderId, outboxId } = await w.seed();
    for (let i = 0; i < MAX_DELIVERY_ATTEMPTS; i += 1) {
      await w.service.runDue();
      w.advance(16 * 60_000);
    }
    expect(await w.outbox(outboxId)).toMatchObject({
      status: 'pending',
      lastErrorClass: 'unavailable',
      attemptCount: MAX_DELIVERY_ATTEMPTS - 1, // the capped retry does not consume an attempt
    });
    expect((await w.order(orderId)).status).toBe('unknown'); // it waits (never rejected); the include was never called
    expect((await w.outbox(outboxId)).nextAttemptAt).not.toBeNull();
    expect(w.book.count('include')).toBe(0);
  });

  it('an authentication failure waits 15 minutes and does not consume an attempt', async () => {
    const w = await world();
    w.book.script('find', { kind: 'error', error: err('auth') });
    const { outboxId } = await w.seed();
    await w.service.runDue();
    const row = await w.outbox(outboxId);
    expect(row).toMatchObject({ status: 'pending', attemptCount: 0, lastErrorClass: 'auth' });
    expect(row.nextAttemptAt?.getTime()).toBe(START + 15 * 60_000);
  });

  it('D-AJ: an order parked with its number linked (not_implemented) resolves to sent on the next cycle without re-including', async () => {
    const w = await world();
    w.book.script('read', { kind: 'error', error: err('permanent', 'not_implemented') });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'unknown', nextAttemptAt: null });
    expect(await w.order(orderId)).toMatchObject({ status: 'unknown' });
    expect((await w.order(orderId)).erpNumber).toBe(w.book.orders[0]?.erpOrderNumber);
    w.advance(3600_000);
    expect((await w.service.runDue()).processed).toBe(1);
    expect(w.book.count('include')).toBe(1);
    expect(w.book.orders).toHaveLength(1);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', erpNumber: w.book.orders[0]?.erpOrderNumber });
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'confirmed', nextAttemptAt: null });
  });

  it('D-7: an ERP that ignored the discount makes the order fail, keeping its number', async () => {
    const w = await world({ book: new FakeOrderBook({ ignoreDiscount: true }) });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'rejected', lastErrorClass: 'validation' });
    const order = await w.order(orderId);
    expect(order.status).toBe('rejected');
    expect(order.erpNumber).toBe(w.book.orders[0]?.erpOrderNumber);
  });

  it('D-7: an ERP price different from the table price makes the order fail', async () => {
    const w = await world({ book: new FakeOrderBook({ priceOf: () => '11' }) });
    const { orderId } = await w.seed();
    await w.service.runDue();
    expect((await w.order(orderId)).status).toBe('rejected');
  });

  it('D-AK: the mirror table price changed between creating and sending: the note is written, then rejected as price_divergence with its number kept and no resend', async () => {
    const w = await world();
    const { orderId, outboxId } = await w.seed();
    const pool = w.database.handle.pool;
    await pool.query(`INSERT INTO erp_price_table_version (version_id, table_code, effective_from, content_hash, synced_at) VALUES (1, 1, '2026-01-01T00:00:00Z', 'h', now())`);
    await pool.query(`INSERT INTO erp_list_price (version_id, product_code, unit_price, content_hash, synced_at) VALUES (1, 4158, '12', 'h', now())`);
    await w.service.runDue();
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'rejected', lastErrorClass: 'validation' });
    expect((await w.outbox(outboxId)).lastErrorMessage).toMatch(/^price_divergence: The table price changed after the order was created/);
    const order = await w.order(orderId);
    expect(order.status).toBe('rejected');
    expect(order.erpNumber).toBe(w.book.orders[0]?.erpOrderNumber);
    await w.service.runDue();
    expect(w.book.orders).toHaveLength(1);
  });

  it('D-AK: a mirror price equal to the one sent does not reject the order', async () => {
    const w = await world();
    const { orderId } = await w.seed();
    const pool = w.database.handle.pool;
    await pool.query(`INSERT INTO erp_price_table_version (version_id, table_code, effective_from, content_hash, synced_at) VALUES (1, 1, '2026-01-01T00:00:00Z', 'h', now())`);
    await pool.query(`INSERT INTO erp_list_price (version_id, product_code, unit_price, content_hash, synced_at) VALUES (1, 4158, '10', 'h', now())`);
    await w.service.runDue();
    expect((await w.order(orderId)).status).toBe('sent');
  });

  it('refuses an order bound to another ERP environment before any call', async () => {
    const w = await world();
    const { orderId, outboxId } = await w.seed({ env: 'production' });
    await w.service.runDue();
    expect(w.book.calls).toEqual([]);
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'rejected' });
    expect((await w.order(orderId)).status).toBe('rejected');
  });

  it('refuses a line without price before any call', async () => {
    const w = await world();
    const { outboxId } = await w.seed({ noPrice: true });
    await w.service.runDue();
    expect(w.book.calls).toEqual([]);
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'rejected' });
  });

  it('recovers a row left processing by a dead worker as unknown and verifies it by origin (no resend)', async () => {
    const w = await world();
    const { orderId, outboxId } = await w.seed();
    w.book.include({
      originId: orderId,
      originField: ORIGIN_FIELD,
      customerCode: 77,
      sellerCode: 9,
      companyCode: 1,
      topCode: 1001,
      negotiationTypeCode: 11,
      carrierCode: null,
      freightType: 'FOB',
      expedicao: false,
      stockLocationCode: 209,
      orderDate: '2026-10-30',
      notes: null,
      items: [{ productCode: 4158, quantity: '0.2', unit: 'PT', discountPercent: '8', listUnitPrice: '10' }],
    });
    w.book.calls.length = 0;
    await w.database.handle.pool.query(
      `UPDATE integration_outbox SET status = 'processing', attempt_count = 1, updated_at = $2 WHERE id = $1`,
      [outboxId, new Date(START - 11 * 60_000)],
    );
    const summary = await w.service.runDue();
    expect(summary.recovered).toBe(1);
    expect(w.book.count('include')).toBe(0);
    expect(w.book.orders).toHaveLength(1);
    expect((await w.order(orderId)).status).toBe('sent');
  });

  it('two sweeps at once never deliver the same order twice', async () => {
    const w = await world();
    const ids = await Promise.all([w.seed(), w.seed(), w.seed()]);
    await Promise.all([w.service.runDue(), w.service.runDue()]);
    expect(w.book.count('include')).toBe(3);
    expect(w.book.orders).toHaveLength(3);
    for (const { orderId } of ids) expect((await w.order(orderId)).status).toBe('sent');
  });
});

describe('Editar pedido (2026-11-27): delete the unconfirmed note and recreate it', () => {
  const snapshot = (configVersionId: string): OrderEditSnapshot => ({
    header: {
      customerCode: 77, sellerCode: 9, negotiationTypeCode: 11, topCode: 1001, carrierCode: null, freightType: 'FOB',
      discountAboveLimitAccepted: false, notes: 'Editado', estimatedTotal: '20.00', discountAuthority: 'within_authority', configVersionId,
    },
    items: [
      { lineNo: 1, productCode: 4158, productDescription: 'P', unit: 'PT', quantity: '2', unitListPrice: '10', priceState: 'priced', priceTableCode: 1, priceVersionId: 1, discountPercent: '0', estimatedLineTotal: '20.00' },
    ],
  });

  async function sentWorld() {
    const w = await world();
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    const sent = await w.order(orderId);
    expect(sent.status).toBe('sent');
    const edit = async (clientRequestId = randomUUID()) => {
      const db = w.database.handle.db;
      const current = await w.order(orderId);
      const actor = current.createdByAccountId;
      const result = await db.transaction((tx) => enqueueOrderEdit(tx, current, { clientRequestId, actorAccountId: actor, snapshot: snapshot(current.configVersionId ?? randomUUID()) }, new Date(START)));
      return result;
    };
    return { w, orderId, outboxId, oldNumber: sent.erpNumber as number, edit };
  }

  it('PROD-GL-6: with erp.confirmAfterInclude on, the recreated note is confirmed once; a confirmation that lands in release is sent, not an error', async () => {
    const { w, orderId, outboxId, edit } = await sentWorld();
    const base = configuration();
    await w.setConfiguration({ ...base, erp: { ...(base.erp ?? {}), confirmAfterInclude: true } });
    w.book.script('confirm', { kind: 'release_pending' });
    expect((await edit()).kind).toBe('queued');
    await w.service.runDue();
    expect(w.book.count('confirm')).toBe(1);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', notes: 'Editado' });
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'confirmed', lastErrorMessage: null });
    await w.service.runDue();
    expect(w.book.count('confirm')).toBe(1);
    expect(w.book.count('include')).toBe(2);
  });

  it('PROD-GL-6: converting a quote to an order (same edit path, new TOP) with erp.confirmAfterInclude on recreates the note under the order TOP and confirms it once', async () => {
    const { w, orderId, outboxId, oldNumber } = await sentWorld();
    const base = configuration();
    await w.setConfiguration({ ...base, erp: { ...(base.erp ?? {}), confirmAfterInclude: true } });
    const current = await w.order(orderId);
    const converted = snapshot(current.configVersionId ?? randomUUID());
    converted.header.topCode = 1000;
    const queued = await w.database.handle.db.transaction((tx) => enqueueOrderEdit(tx, current, { clientRequestId: randomUUID(), actorAccountId: current.createdByAccountId, snapshot: converted }, new Date(START)));
    expect(queued.kind).toBe('queued');
    await w.service.runDue();
    expect(w.deletes).toEqual([oldNumber]);
    expect(w.book.count('confirm')).toBe(1);
    expect(w.book.orders).toHaveLength(1);
    expect(w.book.orders[0]?.request.topCode).toBe(1000);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', topCode: 1000 });
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'confirmed' });
    await w.service.runDue();
    expect(w.book.count('confirm')).toBe(1);
  });

  it('deletes the old note once, recreates it with the same origin id and keeps the old NUNOTA in the history', async () => {
    const { w, orderId, outboxId, oldNumber, edit } = await sentWorld();
    expect((await edit()).kind).toBe('queued');
    await w.service.runDue();
    expect(w.deletes).toEqual([oldNumber]);
    expect(w.book.orders).toHaveLength(1);
    expect(w.book.orders[0]?.request.originId).toBe(orderId);
    expect(w.book.orders[0]?.erpOrderNumber).not.toBe(oldNumber);
    const order = await w.order(orderId);
    expect(order).toMatchObject({ status: 'sent', erpNumber: w.book.orders[0]?.erpOrderNumber, notes: 'Editado' });
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'confirmed' });
    const history = await w.database.handle.pool.query('SELECT erp_number FROM sales_order_erp_history WHERE order_id = $1', [orderId]);
    expect(history.rows.map((r: { erp_number: number }) => Number(r.erp_number))).toEqual([oldNumber]);
    const sentAudit = await w.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'order.erp_sent'));
    expect(sentAudit.some((a) => (a.detail as Record<string, unknown> | null)?.previousErpOrderNumber === oldNumber)).toBe(true);
    // Repeated sweeps never delete or include again.
    await w.service.runDue();
    expect(w.deletes).toHaveLength(1);
    expect(w.book.count('include')).toBe(2);
  });

  it('refuses without deleting when the note was confirmed in the ERP meanwhile; the order goes back to sent', async () => {
    const { w, orderId, oldNumber, edit } = await sentWorld();
    await edit();
    const stored = w.book.orders.find((o) => o.erpOrderNumber === oldNumber);
    if (stored === undefined) throw new Error('note missing');
    stored.confirmed = true;
    await w.service.runDue();
    expect(w.deletes).toHaveLength(0);
    expect(w.book.orders).toHaveLength(1);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', erpNumber: oldNumber });
    const refused = await w.database.handle.db.select().from(auditLog).where(eq(auditLog.action, 'order.edit_refused'));
    expect(refused).toHaveLength(1);
  });

  it('edits a confirmed (L) QUOTATION note: deletes and recreates it (EDIT-1 exception 2026-11-30)', async () => {
    const { w, orderId, oldNumber, edit } = await sentWorld();
    const base = configuration();
    await w.setConfiguration({ ...base, sales: { ...base.sales, quotationTopCode: 1001 } });
    w.book.deletableConfirmedTops.add(1001);
    await edit();
    const stored = w.book.orders.find((o) => o.erpOrderNumber === oldNumber);
    if (stored === undefined) throw new Error('note missing');
    stored.confirmed = true;
    await w.service.runDue();
    expect(w.deletes).toEqual([oldNumber]);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', notes: 'Editado' });
    expect(await w.order(orderId).then((o) => o.erpNumber)).not.toBe(oldNumber);
  });

  it('still refuses a confirmed QUOTATION note that has an invoice link', async () => {
    const { w, orderId, oldNumber, edit } = await sentWorld();
    const base = configuration();
    await w.setConfiguration({ ...base, sales: { ...base.sales, quotationTopCode: 1001 } });
    w.book.deletableConfirmedTops.add(1001);
    await edit();
    const stored = w.book.orders.find((o) => o.erpOrderNumber === oldNumber);
    if (stored === undefined) throw new Error('note missing');
    stored.confirmed = true;
    w.book.stageFacts.set(oldNumber, { found: true, codtipoper: 1001, statusNota: 'L', pending: null, orderCargo: null, pendingReleases: [], releaseLines: [], hasInvoiceLink: true, invoiceNumber: 5 });
    await w.service.runDue();
    expect(w.deletes).toHaveLength(0);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', erpNumber: oldNumber });
  });

  it('resumes after a delete whose answer was lost: never deletes twice, recreates', async () => {
    const { w, orderId, oldNumber, edit } = await sentWorld();
    w.book.script('delete', { kind: 'created_then_error', error: err('temporary') });
    await edit();
    await w.service.runDue();
    // First attempt: note gone but the call failed -> retry later.
    w.advance(3600_000);
    await w.service.runDue();
    expect(w.deletes).toEqual([oldNumber]);
    expect(w.book.orders).toHaveLength(1);
    expect(await w.order(orderId)).toMatchObject({ status: 'sent', notes: 'Editado' });
    expect(await w.order(orderId).then((o) => o.erpNumber)).not.toBe(oldNumber);
  });

  it('owner rule 2026-12-01: the recreation is priced by Sankhya; a changed price neither rejects nor reprices, and the order adopts the ERP values', async () => {
    let price = '10';
    const w = await world({ book: new FakeOrderBook({ priceOf: () => price }) });
    const { orderId, outboxId } = await w.seed();
    await w.service.runDue();
    expect((await w.order(orderId)).status).toBe('sent');
    const db = w.database.handle.db;
    const current = await w.order(orderId);
    // Sankhya now prices the product at 12, and so does the mirror table (the case that used to end in price_divergence).
    price = '12';
    const pool = w.database.handle.pool;
    await pool.query(`INSERT INTO erp_price_table_version (version_id, table_code, effective_from, content_hash, synced_at) VALUES (1, 1, '2026-01-01T00:00:00Z', 'h', now())`);
    await pool.query(`INSERT INTO erp_list_price (version_id, product_code, unit_price, content_hash, synced_at) VALUES (1, 4158, '12', 'h', now())`);
    await db.transaction((tx) => enqueueOrderEdit(tx, current, { clientRequestId: randomUUID(), actorAccountId: current.createdByAccountId, snapshot: snapshot(current.configVersionId ?? randomUUID()) }, new Date(START)));
    await w.service.runDue();
    expect(await w.order(orderId)).toMatchObject({ status: 'sent' });
    expect(await w.outbox(outboxId)).toMatchObject({ status: 'confirmed', lastErrorClass: null });
    // The recreated note carries no VLRUNIT (no discount): Sankhya decides.
    expect(JSON.stringify(buildIncluirNotaBody(w.book.orders[0]?.request as OrderWriteRequest))).not.toContain('VLRUNIT');
    const lines = await pool.query('SELECT unit_list_price::text AS p, estimated_line_total::text AS t FROM sales_order_item WHERE order_id = $1', [orderId]);
    expect(lines.rows).toEqual([{ p: '12.000000', t: '24.00' }]);
    const head = await pool.query('SELECT estimated_total::text AS t FROM sales_order WHERE id = $1', [orderId]);
    expect(head.rows[0]?.t).toBe('24.00');
  });

  it('a permanent rejection of the recreation after the delete lands the order in rejected (re-editable)', async () => {
    const { w, orderId, edit } = await sentWorld();
    w.book.script('include', { kind: 'error', error: err('validation', 'erp_rejected') });
    await edit();
    await w.service.runDue();
    expect(w.book.orders).toHaveLength(0);
    expect(await w.order(orderId)).toMatchObject({ status: 'rejected', erpNumber: null });
  });
});
