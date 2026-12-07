import { randomUUID } from 'node:crypto';
import { erpCustomer, notification } from '@salesforce/db';
import { DEMO_ACCOUNT_EMAILS, getDemoDataset } from '@salesforce/sankhya';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/observability/logger.js';
import {
  NotificationSweepService,
  type PushMessage,
  type PushSender,
  type PushTicket,
} from '../../src/notifications/notification-sweep.service.js';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

const dataset = getDemoDataset();
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
let customer1: number;
let customerName: string;

class FakeSender implements PushSender {
  readonly sent: PushMessage[] = [];
  async send(messages: readonly PushMessage[]): Promise<readonly PushTicket[]> {
    this.sent.push(...messages);
    return messages.map(() => 'ok' as const);
  }
}

const db = () => ctx.database.handle.db;
const pool = () => ctx.database.handle.pool;
const sender = new FakeSender();
const sweep = () =>
  new NotificationSweepService({ db: db(), sender, now: ctx.clock.fn, logger: createLogger({ level: 'silent', service: 'worker' }) });
const idOf = (who: 'seller1' | 'manager') => ctx.accounts.ids[DEMO_ACCOUNT_EMAILS[who]]!;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  customer1 = dataset.customers.find((c) => c.sellerCode === 103 && c.active && !c.blocked)!.code;
  const [row] = await db().select({ name: erpCustomer.name }).from(erpCustomer).where(eq(erpCustomer.code, customer1));
  customerName = row!.name;
});

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

/** Inserts an order of the seller (or of another origin / account) and returns its id and draft number. */
async function newOrder(opts: { status?: string; origin?: string; accountId?: string; erpNumber?: number; erpRemovedAt?: Date; updatedAt?: Date; erpEnvironment?: string } = {}) {
  const id = randomUUID();
  const created = await pool().query(
    `insert into sales_order (id, client_request_id, customer_code, seller_code, created_by_account_id, config_version_id, status, origin, erp_number, erp_removed_at, updated_at, dataset_origin, erp_environment)
     values ($1, $2, $3, 103, $4, $5, $6, $7, $8, $9, $10, 'sankhya', $11) returning draft_number`,
    [id, randomUUID(), customer1, opts.accountId ?? idOf('seller1'), ctx.accounts.configVersionId, opts.status ?? 'sent', opts.origin ?? 'seller', opts.erpNumber ?? null, opts.erpRemovedAt ?? null, opts.updatedAt ?? new Date('2026-01-01T00:00:00Z'), opts.erpEnvironment ?? 'sandbox'],
  );
  return { id, draft: created.rows[0].draft_number as number };
}

async function setStage(orderId: string, stage: string, at: Date): Promise<void> {
  await pool().query(
    `insert into sales_order_erp_stage (order_id, nunota, stage, label, content_hash, updated_at, checked_at)
     values ($1, 1, $2, $2, $3, $4, $4)
     on conflict (order_id) do update set stage = excluded.stage, content_hash = excluded.content_hash, updated_at = excluded.updated_at, checked_at = excluded.checked_at`,
    [orderId, stage, `${stage}-${at.toISOString()}`, at],
  );
}

const notesOf = (orderId: string, accountId = idOf('seller1')) =>
  db().select().from(notification).where(eq(notification.refId, orderId)).then((rows) => rows.filter((r) => r.accountId === accountId));

const minutes = (n: number) => n * 60_000;
let oldOrderId: string;
let oldStageOrderId: string;

describe('order step notifications', () => {
  it('the first run writes the baseline and never notifies history already in a step or rejected', async () => {
    const old = await newOrder({ erpNumber: 7001 });
    await setStage(old.id, 'in_dispatch', new Date(ctx.clock.fn().getTime() - minutes(30)));
    const rejected = await newOrder({ status: 'rejected', updatedAt: new Date(ctx.clock.fn().getTime() - minutes(10)) });
    oldOrderId = old.id;
    oldStageOrderId = rejected.id;
    const first = await sweep().run();
    expect(first.generated).toBe(0);
    ctx.clock.advance(minutes(1));
    await sweep().run();
    expect(await notesOf(old.id)).toHaveLength(0);
    expect(await notesOf(rejected.id)).toHaveLength(0);
  });

  it('each step after the baseline notifies once with the right text, title with number and customer, and never repeats', async () => {
    expect((await ctx.call('seller1', 'PUT', '/push-devices', { token: 'ExponentPushToken[stagetoken0001]', platform: 'android' })).status).toBe(204);
    const order = await newOrder({ erpNumber: 55123 });
    const steps: [string, string, string][] = [
      ['received', 'order:%:stage:sent', 'Pedido enviado. Agora está em conferência.'],
      ['financial_check', 'order:%:stage:financial_check', 'Seu pedido passou pela conferência e está na conferência financeira.'],
      ['in_dispatch', 'order:%:stage:in_dispatch', 'Seu pedido foi liberado e está na expedição.'],
      ['in_invoicing', 'order:%:stage:in_invoicing', 'Seu pedido está no faturamento.'],
      ['invoiced', 'order:%:invoiced', 'Parabéns! Seu pedido foi faturado.'],
    ];
    let expected = 0;
    for (const [stage, key, body] of steps) {
      ctx.clock.advance(minutes(2));
      await setStage(order.id, stage, ctx.clock.fn());
      ctx.clock.advance(minutes(1));
      await sweep().run();
      await sweep().run(); // repeated sweep must not duplicate
      expected += 1;
      const rows = await notesOf(order.id);
      expect(rows).toHaveLength(expected);
      const row = rows.find((r) => r.dedupeKey === key.replace('%', order.id))!;
      expect(row.body).toBe(body);
      expect(row.refType).toBe('order');
      expect(row.title.startsWith('Pedido 55123 · ')).toBe(true);
      expect(row.title).toContain(customerName.slice(0, 8));
      expect(`${row.title} ${row.body}`).not.toMatch(/R\$|custo|margem/i);
    }
    expect(sender.sent.filter((m) => m.data.refId === order.id)).toHaveLength(5);
  });

  it('a received then in_review order is notified once as sent, and a skipped step is not invented', async () => {
    const order = await newOrder({ erpNumber: 55124 });
    ctx.clock.advance(minutes(2));
    await setStage(order.id, 'received', ctx.clock.fn());
    ctx.clock.advance(minutes(1));
    await sweep().run();
    ctx.clock.advance(minutes(2));
    await setStage(order.id, 'in_review', ctx.clock.fn());
    ctx.clock.advance(minutes(1));
    await sweep().run();
    ctx.clock.advance(minutes(2));
    await setStage(order.id, 'in_invoicing', ctx.clock.fn()); // skipped financial_check and in_dispatch
    ctx.clock.advance(minutes(1));
    await sweep().run();
    expect((await notesOf(order.id)).map((r) => r.dedupeKey).sort()).toEqual([`order:${order.id}:stage:in_invoicing`, `order:${order.id}:stage:sent`].sort());
  });

  it('quotation and Force-side stages never notify', async () => {
    const order = await newOrder({ erpNumber: 55125 });
    ctx.clock.advance(minutes(2));
    await setStage(order.id, 'quotation', ctx.clock.fn());
    ctx.clock.advance(minutes(1));
    await sweep().run();
    expect(await notesOf(order.id)).toHaveLength(0);
  });

  it('errors notify once: barred, rejected and removed in Sankhya', async () => {
    const barred = await newOrder({ erpNumber: 55130 });
    ctx.clock.advance(minutes(2));
    await setStage(barred.id, 'barred', ctx.clock.fn());
    const rejected = await newOrder({ status: 'sent' });
    const removed = await newOrder({ erpNumber: 55131 });
    ctx.clock.advance(minutes(1));
    await pool().query(`update sales_order set status = 'rejected', updated_at = $2 where id = $1`, [rejected.id, ctx.clock.fn()]);
    await pool().query(`update sales_order set erp_removed_at = $2, updated_at = $2 where id = $1`, [removed.id, ctx.clock.fn()]);
    ctx.clock.advance(minutes(1));
    await sweep().run();
    await sweep().run();
    expect((await notesOf(barred.id)).map((r) => r.body)).toEqual(['A liberação do seu pedido foi reprovada. Abra para ver.']);
    expect((await notesOf(rejected.id)).map((r) => r.body)).toEqual(['O pedido não foi aceito. Abra para ver o motivo.']);
    expect((await notesOf(removed.id)).map((r) => r.body)).toEqual(['Seu pedido foi excluído no Sankhya.']);
    expect((await notesOf(rejected.id))[0]!.title).toBe(`Pedido ${rejected.draft} · ${customerName}`.slice(0, 60));
  });

  it('never notifies for ERP-born orders, nor the manager for a seller order; baseline history stays silent', async () => {
    const erpOrder = await newOrder({ origin: 'erp', erpNumber: 55140 });
    const sellerOrder = await newOrder({ erpNumber: 55141 });
    ctx.clock.advance(minutes(2));
    await setStage(erpOrder.id, 'invoiced', ctx.clock.fn());
    await setStage(sellerOrder.id, 'invoiced', ctx.clock.fn());
    ctx.clock.advance(minutes(1));
    await sweep().run();
    expect(await notesOf(erpOrder.id)).toHaveLength(0);
    expect(await notesOf(sellerOrder.id)).toHaveLength(1);
    expect(await notesOf(sellerOrder.id, idOf('manager'))).toHaveLength(0);
    // Orders already in a step (or rejected) when the baseline was written stay silent.
    expect(await notesOf(oldOrderId)).toHaveLength(0);
    expect(await notesOf(oldStageOrderId)).toHaveLength(0);
  });

  const removeAt = (ids: string[]) => pool().query('update sales_order set erp_removed_at = $2, updated_at = $2 where id = any($1::uuid[])', [ids, ctx.clock.fn()]);
  const history = (orderId: string, erpNumber: number) =>
    pool().query('insert into sales_order_erp_history (id, order_id, erp_number, replaced_at) values ($1, $2, $3, $4)', [randomUUID(), orderId, erpNumber, ctx.clock.fn()]);
  const editCommand = (orderId: string, oldErpNumber: number, status: string) =>
    pool().query(
      `insert into integration_outbox (id, aggregate_type, aggregate_id, operation, payload, origin_id, status) values ($1, 'sales_order', $2, 'edit_order', $3::jsonb, $4, $5)`,
      [randomUUID(), orderId, JSON.stringify({ edit: { oldErpNumber } }), `edit:${randomUUID()}`, status],
    );

  it('a common deletion warns the linked seller even with another note of the same customer created together (owner 2026-12-07)', async () => {
    const deleted = await newOrder({ origin: 'erp', erpNumber: 16638 });
    const sibling = await newOrder({ origin: 'erp', erpNumber: 16639 });
    await pool().query('update sales_order set created_at = $2 where id = any($1::uuid[])', [[deleted.id, sibling.id], ctx.clock.fn()]);
    ctx.clock.advance(minutes(2));
    await removeAt([deleted.id]);
    ctx.clock.advance(minutes(1));
    await sweep().run();
    await sweep().run();
    expect((await notesOf(deleted.id)).map((r) => r.body)).toEqual(['Seu pedido foi excluído no Sankhya.']);
    expect(await notesOf(deleted.id, idOf('manager'))).toHaveLength(0);
    expect(await notesOf(sibling.id)).toHaveLength(0);
  });

  it('a deleted quotation is announced as orçamento, born in the Force or in Sankhya', async () => {
    const [config] = (await pool().query('select payload from installation_configuration_version where is_current')).rows;
    const quoteTop = (config.payload.sales.quotationTopCode ?? config.payload.sales.quoteTopCodes?.[0]) as number;
    expect(quoteTop).toBeGreaterThan(0);
    const mirrored = await newOrder({ origin: 'erp', erpNumber: 16660 });
    const own = await newOrder({ erpNumber: 16661 });
    await pool().query('update sales_order set top_code = $2 where id = any($1::uuid[])', [[mirrored.id, own.id], quoteTop]);
    ctx.clock.advance(minutes(2));
    await removeAt([mirrored.id, own.id]);
    ctx.clock.advance(minutes(1));
    await sweep().run();
    for (const [order, number] of [[mirrored, 16660], [own, 16661]] as const) {
      const [row] = await notesOf(order.id);
      expect(row!.title.startsWith(`Orçamento ${number} · `)).toBe(true);
      expect(row!.body).toBe('Seu orçamento foi excluído no Sankhya.');
    }
  });

  it('a note the Force replaced never warns, even captured as an ERP-born row; another environment does not count', async () => {
    const forceOrder = await newOrder({ erpNumber: 17002 });
    const mirroredOld = await newOrder({ origin: 'erp', erpNumber: 17001 });
    await history(forceOrder.id, 17001);
    const otherEnvironment = await newOrder({ origin: 'erp', erpNumber: 17003, erpEnvironment: 'production' });
    await history(forceOrder.id, 17003);
    ctx.clock.advance(minutes(2));
    await removeAt([mirroredOld.id, otherEnvironment.id]);
    ctx.clock.advance(minutes(1));
    await sweep().run();
    expect(await notesOf(mirroredOld.id)).toHaveLength(0);
    expect(await notesOf(otherEnvironment.id)).toHaveLength(1);
  });

  it('while an edit is open (note already deleted, history not yet written) nothing is announced; a refused edit does not hide a deletion', async () => {
    const inFlight = await newOrder({ status: 'queued', erpNumber: 17010 });
    const mirroredInFlight = await newOrder({ origin: 'erp', erpNumber: 17010 });
    await editCommand(inFlight.id, 17010, 'processing');
    const refused = await newOrder({ erpNumber: 17011 });
    const mirroredRefused = await newOrder({ origin: 'erp', erpNumber: 17011 });
    await editCommand(refused.id, 17011, 'rejected');
    ctx.clock.advance(minutes(2));
    await removeAt([mirroredInFlight.id, mirroredRefused.id]);
    ctx.clock.advance(minutes(1));
    await sweep().run();
    expect(await notesOf(mirroredInFlight.id)).toHaveLength(0);
    expect(await notesOf(mirroredRefused.id)).toHaveLength(1);
  });

  it('a Force order really deleted warns its creator and the seller, once each, even after an earlier edit', async () => {
    const order = await newOrder({ erpNumber: 17021, accountId: idOf('manager') });
    await history(order.id, 17020);
    ctx.clock.advance(minutes(2));
    await removeAt([order.id]);
    ctx.clock.advance(minutes(1));
    await sweep().run();
    await sweep().run();
    expect(await notesOf(order.id)).toHaveLength(1);
    expect(await notesOf(order.id, idOf('manager'))).toHaveLength(1);
  });
});
