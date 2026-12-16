import { randomUUID } from 'node:crypto';
import { DEMO_ACCOUNT_EMAILS, FakeGateway, FakeOrderBook, getDemoDataset } from '@salesforce/sankhya';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MailSettings } from '../../src/config/mail-env.js';
import { OrderErpStatusService } from '../../src/integration/order-erp-status.service.js';
import { InMemoryMailTransport } from '../../src/mail/in-memory-mail-transport.js';
import { BILLING_WAIT_MS, MailDispatchService, SENDING_LEASE_MS } from '../../src/mail/mail-dispatch.service.js';
import { enqueueOrderEmail } from '../../src/mail/outbound-email.queue.js';
import { NoOrderPdfRenderer, type OrderPdfRenderer } from '../../src/mail/ports.js';
import { createLogger } from '../../src/observability/logger.js';
import { encodeReleaseDetail } from '../../src/orders/release-events.js';
import { TEST_ORIGIN } from '../helpers/auth.js';
import { NO_SERVER_CODE } from '../helpers/auth-app.js';
import { startCommercialApp, type CommercialApp, type Json } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/**
 * Customer e-mails against real PostgreSQL: queue (hooks), dispatcher (claim, send, retry, never twice), the staging redirect.
 * Fake transport and fake gateway only; the addresses are synthetic.
 */
const dataset = getDemoDataset();
const T0 = Date.parse('2026-12-10T12:00:00.000Z');
const MIN = 60_000;
const CUSTOMER_EMAIL = 'compras@cliente.example';
const REPRESENTATIVE_EMAIL = DEMO_ACCOUNT_EMAILS.seller1;
const TAX_ID = '12345678000199';

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
let customer1: number;
const clock = { ms: T0 };

const settings: MailSettings = {
  smtp: { host: 'smtp.example.com', port: 587, security: 'starttls', user: 'user', password: 'secret-password-1', name: 'force.example.com' },
  fromName: 'Empresa Teste – Pedidos',
  fromAddress: 'pedidos@example.com',
  publicOrigin: 'https://force.example.com',
  redirectAllTo: null,
  orderStatusEnabled: true,
};

const sql = (text: string, params: unknown[] = []) => ctx.database.handle.pool.query(text, params);
const silent = createLogger({ level: 'silent', service: 'test' });

function dispatcher(transport: InMemoryMailTransport, over: Partial<{ settings: MailSettings | null; pdf: OrderPdfRenderer }> = {}) {
  return new MailDispatchService({
    db: ctx.database.handle.db,
    settings: 'settings' in over ? (over.settings ?? null) : settings,
    transport,
    pdf: over.pdf ?? new NoOrderPdfRenderer(),
    now: () => new Date(clock.ms),
    logger: silent,
  });
}

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  customer1 = dataset.customers.find((c) => c.sellerCode === 103 && c.active && !c.blocked && c.priceTableCode === 21)!.code;
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

async function reset(email: string | null = CUSTOMER_EMAIL): Promise<void> {
  clock.ms = T0;
  // E-mail already on: what a test queues afterwards is not backlog (turning on discards backlog, tested below).
  await dispatcher(new InMemoryMailTransport()).activate();
  await sql('delete from sales_order');
  await sql('delete from customer_share_link');
  await sql('delete from auth_throttle');
  await sql('delete from audit_log');
  await sql('update erp_customer set email = $2, tax_id = $3 where code = $1', [customer1, email, TAX_ID]);
}

async function seedOrder(over: { erpNumber?: number | null; origin?: string; detail?: string | null } = {}): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO sales_order (id, customer_code, seller_code, created_by_account_id, status, negotiation_type_code, client_request_id, config_version_id, dataset_origin, erp_environment, external_origin_id, erp_number, estimated_total, created_at, updated_at, origin, erp_status_detail)
     VALUES ($1, $2, 103, $3, 'sent', 2, $4, $5, 'sankhya', 'sandbox', $10, $6, '1500.00', $7, $7, $8, $9)`,
    [id, customer1, ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.seller1], randomUUID(), ctx.accounts.configVersionId, over.erpNumber === undefined ? 9201 : over.erpNumber, new Date(T0 - 60 * MIN), over.origin ?? 'seller', over.detail ?? null, id],
  );
  for (const [lineNo, productCode, quantity] of [[1, 1001, '10'], [2, 1002, '5']] as const) {
    await sql(
      `INSERT INTO sales_order_item (id, order_id, line_no, product_code, product_description, unit, quantity, price_state, unit_list_price, estimated_line_total)
       VALUES ($1, $2, $3, $4, $5, 'UN', $6, 'priced', 100, $7)`,
      [randomUUID(), id, lineNo, productCode, lineNo === 1 ? 'Parafuso sextavado' : 'Porca travante', quantity, quantity === '10' ? '1000.00' : '500.00'],
    );
  }
  return id;
}

const rowOf = async (orderId: string, kind: string) =>
  (await sql('select status, attempts, next_attempt_at, last_error_class, sent_at from outbound_email where order_id = $1 and kind = $2', [orderId, kind])).rows[0] as
    | { status: string; attempts: number; next_attempt_at: Date; last_error_class: string | null; sent_at: Date | null }
    | undefined;
const countOf = async (orderId: string, kind?: string) =>
  Number((await sql('select count(*)::int as n from outbound_email where order_id = $1 and ($2::text is null or kind = $2)', [orderId, kind ?? null])).rows[0].n);

describe('queue: the order_received e-mail comes with the customer send', () => {
  it('enqueues exactly one row per order and never a second one for a repeated send', async () => {
    await reset();
    const created = await ctx.call('seller1', 'POST', `/customers/${customer1}/share-links`);
    const token = created.body.token as string;
    const page = await ctx.app.inject({ method: 'GET', url: `/api/v1/public/share/${token}`, headers: { 'x-server-code': NO_SERVER_CODE } });
    const items = JSON.parse(page.body).items as Json[];
    const send = () =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/v1/public/share/${token}/order`,
        headers: { 'x-server-code': NO_SERVER_CODE, origin: TEST_ORIGIN, 'content-type': 'application/json' },
        payload: JSON.stringify({ items: [{ productCode: items[0]?.code, quantity: '2' }] }),
      });
    expect((await send()).statusCode).toBe(200);
    expect((await send()).statusCode).toBe(200);
    const rows = (await sql(`select kind, status, dedupe_key, order_id from outbound_email`)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'order_received', status: 'pending' });
    expect(rows[0].dedupe_key).toBe(`order_received:${rows[0].order_id}`);

    // The worker builds and sends it: customer address, the representative as Reply-To, no price/tax data of the registry.
    const transport = new InMemoryMailTransport();
    expect(await dispatcher(transport).run()).toMatchObject({ sent: 1 });
    expect(transport.sent).toHaveLength(1);
    const mail = transport.sent[0]!;
    expect(mail.to).toEqual([CUSTOMER_EMAIL]);
    expect(mail.replyTo).toBe(REPRESENTATIVE_EMAIL);
    expect(mail.subject).toBe('Recebemos seu pedido');
    expect(mail.from).toEqual({ name: settings.fromName, address: settings.fromAddress });
    expect(mail.attachments).toEqual([]);
    expect(mail.html + mail.text).not.toContain(TAX_ID);
    expect((await rowOf(rows[0].order_id, 'order_received'))?.status).toBe('sent');
    // Audit: kind, order and status only; no address, no content.
    const audit = (await sql(`select detail from audit_log where action = 'order_email.sent'`)).rows;
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('example');
    // A second cycle sends nothing.
    expect(await dispatcher(transport).run()).toMatchObject({ sent: 0 });
    expect(transport.sent).toHaveLength(1);
  });

  it('never queues for an order born in Sankhya', async () => {
    await reset();
    const external = await seedOrder({ origin: 'erp' });
    for (const kind of ['order_received', 'order_confirmed', 'order_invoiced'] as const) {
      expect(await enqueueOrderEmail(ctx.database.handle.db, kind, external, new Date(T0))).toBe(false);
    }
    expect(await countOf(external)).toBe(0);
    const own = await seedOrder();
    expect(await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', own, new Date(T0))).toBe(true);
    expect(await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', own, new Date(T0))).toBe(false);
    expect(await countOf(own)).toBe(1);
  });
});

describe('queue: the invoiced stage comes with the order_invoiced e-mail', () => {
  it('queues once when the stage first reads invoiced, never for an erp-born order', async () => {
    await reset();
    const own = await seedOrder({ erpNumber: 9301 });
    const external = await seedOrder({ erpNumber: 9302, origin: 'erp' });
    const book = new FakeOrderBook();
    const fake = new FakeGateway({ orders: book });
    const service = new OrderErpStatusService({ db: ctx.database.handle, gateway: fake as never, logger: silent as never, now: () => new Date(clock.ms) });
    const invoiced = { found: true, codtipoper: 4242, statusNota: 'L', pending: 'S', orderCargo: 7, pendingReleases: [], hasInvoiceLink: true, invoiceNumber: 5001 };
    book.stageFacts.set(9301, invoiced);
    book.stageFacts.set(9302, invoiced);
    await service.runStageOnce();
    clock.ms += 10 * MIN;
    await service.runStageOnce();
    expect(await countOf(own, 'order_invoiced')).toBe(1);
    expect(await countOf(external)).toBe(0);
  });
});

describe('dispatcher', () => {
  it('confirmed: carries the tracking code in the link, the lookup page and the Reply-To; creates the code once', async () => {
    await reset();
    const id = await seedOrder();
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', id, new Date(T0));
    const transport = new InMemoryMailTransport();
    await dispatcher(transport).run();
    const mail = transport.sent[0]!;
    expect(mail.subject).toBe('Seu pedido foi confirmado');
    const code = (await sql('select code from order_tracking where order_id = $1', [id])).rows[0].code as string;
    expect(code).toMatch(/^PLC-[2-9A-HJKMNP-Z]{6}$/);
    expect(mail.html).toContain(`https://force.example.com/acompanhar/${code}`);
    expect(mail.html).toContain('https://force.example.com/acompanhar');
    expect(mail.text).toContain(`Código de acompanhamento: ${code}`);
    expect(mail.html).toContain('Acompanhar pedido');
    expect((await sql('select count(*)::int as n from order_tracking where order_id = $1', [id])).rows[0].n).toBe(1);
  });

  it('invoiced: lists what the invoice does not cover, with the invoice number, carrier and value', async () => {
    await reset();
    const detail = encodeReleaseDetail([], new Date(T0), {
      state: null,
      invoicedAt: '2026-12-10',
      nfeAuthorized: true,
      invoiceTotal: '1300.00',
      items: [
        { sequence: 1, productCode: 1001, invoiced: '10', cut: '0' },
        { sequence: 2, productCode: 1002, invoiced: '3', cut: '2' },
      ],
    });
    const id = await seedOrder({ erpNumber: 9401, detail });
    await sql(`update sales_order set erp_carrier_name = 'Transportes Exemplo' where id = $1`, [id]);
    await sql(
      `insert into sales_order_erp_stage (order_id, nunota, stage, label, content_hash, updated_at, checked_at, invoice_number) values ($1, 9401, 'invoiced', 'Faturado', 'h', now(), now(), 5001)`,
      [id],
    );
    await enqueueOrderEmail(ctx.database.handle.db, 'order_invoiced', id, new Date(T0));
    const transport = new InMemoryMailTransport();
    await dispatcher(transport).run();
    const mail = transport.sent[0]!;
    expect(mail.subject).toBe('Seu pedido foi faturado');
    expect(mail.html).toContain('Itens que não foram enviados');
    expect(mail.html).toContain('Porca travante');
    expect(mail.html).not.toContain('Parafuso sextavado');
    expect(mail.text).toContain('Porca travante — 2');
    expect(mail.html).toContain('5001');
    expect(mail.html).toContain('Transportes Exemplo');
    expect(mail.html).toContain('R$ 1.300,00');
    expect(mail.attachments).toEqual([]);
    expect(mail.html + mail.text).not.toContain(TAX_ID);
  });

  it('invoiced: without the billing items it waits, then goes without the box and without the value line', async () => {
    await reset();
    const id = await seedOrder({ erpNumber: 9402 });
    await enqueueOrderEmail(ctx.database.handle.db, 'order_invoiced', id, new Date(T0));
    const transport = new InMemoryMailTransport();
    expect(await dispatcher(transport).run()).toMatchObject({ rescheduled: 1, sent: 0 });
    expect(await rowOf(id, 'order_invoiced')).toMatchObject({ status: 'pending', attempts: 0 });
    clock.ms += BILLING_WAIT_MS + MIN;
    expect(await dispatcher(transport).run()).toMatchObject({ sent: 1 });
    expect(transport.sent[0]?.html).not.toContain('Itens que não foram enviados');
    expect(transport.sent[0]?.html).not.toContain('Valor da nota');
  });

  it('PDF engine: order_received and order_confirmed carry pedido-<number>.pdf, order_invoiced does not', async () => {
    await reset();
    const bytes = Buffer.from('%PDF-1.7 synthetic');
    const rendered: string[] = [];
    const pdf: OrderPdfRenderer = {
      render: async (html) => {
        rendered.push(html);
        return bytes;
      },
    };
    const id = await seedOrder({
      erpNumber: 9501,
      detail: encodeReleaseDetail([], new Date(T0), {
        state: null,
        invoicedAt: '2026-12-10',
        nfeAuthorized: true,
        invoiceTotal: '1500.00',
        items: [{ sequence: 1, productCode: 1001, invoiced: '10', cut: '0' }],
      }),
    });
    await sql(
      `insert into sales_order_erp_stage (order_id, nunota, stage, label, content_hash, updated_at, checked_at, invoice_number) values ($1, 9501, 'invoiced', 'Faturado', 'h', now(), now(), 5002)`,
      [id],
    );
    for (const kind of ['order_received', 'order_confirmed', 'order_invoiced'] as const) await enqueueOrderEmail(ctx.database.handle.db, kind, id, new Date(T0));
    const transport = new InMemoryMailTransport();
    expect(await dispatcher(transport, { pdf }).run()).toMatchObject({ sent: 3 });
    const bySubject = (subject: string) => transport.sent.find((mail) => mail.subject === subject)!;
    for (const subject of ['Recebemos seu pedido', 'Seu pedido foi confirmado']) {
      expect(bySubject(subject).attachments).toEqual([{ filename: 'pedido-9501.pdf', content: bytes, contentType: 'application/pdf' }]);
    }
    expect(bySubject('Seu pedido foi faturado').attachments).toEqual([]);
    expect(rendered).toHaveLength(2);
    expect(rendered[0]).toContain('<html');
  });

  it('a customer without a usable address: skipped_no_recipient, nothing sent, no error', async () => {
    for (const email of [null, 'not-an-address', 'a@b']) {
      await reset(email);
      const id = await seedOrder();
      await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', id, new Date(T0));
      const transport = new InMemoryMailTransport();
      expect(await dispatcher(transport).run()).toMatchObject({ skipped: 1, sent: 0, failed: 0 });
      expect(transport.sent).toHaveLength(0);
      expect(await rowOf(id, 'order_confirmed')).toMatchObject({ status: 'skipped_no_recipient', last_error_class: null });
    }
  });

  it('several addresses in the registry: valid ones only, de-duplicated, at most three', async () => {
    await reset('a@x.example; b@x.example, A@X.EXAMPLE lixo c@x.example d@x.example');
    const id = await seedOrder();
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', id, new Date(T0));
    const transport = new InMemoryMailTransport();
    await dispatcher(transport).run();
    expect(transport.sent[0]?.to).toEqual(['a@x.example', 'b@x.example', 'c@x.example']);
  });

  it('with no SMTP configured the rows stay pending, untouched, with no error', async () => {
    await reset();
    const id = await seedOrder();
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', id, new Date(T0));
    const transport = new InMemoryMailTransport();
    expect(await dispatcher(transport, { settings: null }).run()).toEqual({ sent: 0, skipped: 0, failed: 0, rescheduled: 0 });
    expect(await rowOf(id, 'order_confirmed')).toMatchObject({ status: 'pending', attempts: 0, last_error_class: null });
    expect(transport.sent).toHaveLength(0);
  });

  it('never sends twice, even with concurrent cycles in separate dispatchers', async () => {
    await reset();
    const ids: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      const id = await seedOrder({ erpNumber: 9500 + n });
      ids.push(id);
      await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', id, new Date(T0));
    }
    const transport = new InMemoryMailTransport();
    transport.delayMs = 30;
    const results = await Promise.all([dispatcher(transport).run(), dispatcher(transport).run(), dispatcher(transport).run()]);
    expect(results.reduce((sum, r) => sum + r.sent, 0)).toBe(6);
    expect(transport.sent).toHaveLength(6);
    expect(new Set(transport.sent.map((m) => m.text)).size).toBe(6);
    for (const id of ids) expect((await rowOf(id, 'order_confirmed'))?.status).toBe('sent');
  });

  it('a transient failure is rescheduled with backoff and sent on the next due cycle; a permanent one is closed', async () => {
    await reset();
    const id = await seedOrder();
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', id, new Date(T0));
    const transport = new InMemoryMailTransport();
    transport.failures.push({ code: 'ECONNECTION', message: 'connect to 10.0.0.1 failed for a@b.example' });
    expect(await dispatcher(transport).run()).toMatchObject({ rescheduled: 1, sent: 0 });
    const first = await rowOf(id, 'order_confirmed');
    expect(first).toMatchObject({ status: 'pending', attempts: 1, last_error_class: 'connection' });
    expect(first?.next_attempt_at.getTime()).toBe(T0 + 60_000);
    expect(await dispatcher(transport).run()).toMatchObject({ sent: 0 });
    clock.ms = T0 + 61_000;
    expect(await dispatcher(transport).run()).toMatchObject({ sent: 1 });
    expect(transport.sent).toHaveLength(1);
    expect(await rowOf(id, 'order_confirmed')).toMatchObject({ status: 'sent', attempts: 2, last_error_class: null });

    await reset();
    const refused = await seedOrder();
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', refused, new Date(T0));
    transport.failures.push({ code: 'EENVELOPE', responseCode: 550, message: 'mailbox x@y.example unavailable' });
    expect(await dispatcher(transport).run()).toMatchObject({ failed: 1 });
    expect(await rowOf(refused, 'order_confirmed')).toMatchObject({ status: 'failed', last_error_class: 'recipient_refused' });
    const failedAudit = (await sql(`select detail from audit_log where action = 'order_email.failed'`)).rows;
    expect(JSON.stringify(failedAudit)).not.toContain('y.example');
  });

  it('gives up after 8 transient attempts', async () => {
    await reset();
    const id = await seedOrder();
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', id, new Date(T0));
    const transport = new InMemoryMailTransport();
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      transport.failures.push({ code: 'ETIMEDOUT' });
      clock.ms += 2 * 3_600_000;
      await dispatcher(transport).run();
    }
    expect(await rowOf(id, 'order_confirmed')).toMatchObject({ status: 'failed', attempts: 8, last_error_class: 'connection_exhausted' });
    expect(transport.sent).toHaveLength(0);
  });

  it('a row left in sending by a stopped process is closed as unknown and never resent', async () => {
    await reset();
    const id = await seedOrder();
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', id, new Date(T0));
    await sql(`update outbound_email set status = 'sending', attempts = 1, claimed_at = $2 where order_id = $1`, [id, new Date(T0 - SENDING_LEASE_MS - MIN)]);
    const transport = new InMemoryMailTransport();
    await dispatcher(transport).run();
    expect(transport.sent).toHaveLength(0);
    expect(await rowOf(id, 'order_confirmed')).toMatchObject({ status: 'failed', last_error_class: 'unknown' });
  });

  it('staging: every message goes to the one internal address, marked, with no real Reply-To and no hint of the original', async () => {
    await reset();
    const id = await seedOrder();
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', id, new Date(T0));
    const transport = new InMemoryMailTransport();
    await dispatcher(transport, { settings: { ...settings, redirectAllTo: 'interno@example.com' } }).run();
    const mail = transport.sent[0]!;
    expect(mail.to).toEqual(['interno@example.com']);
    expect(mail.replyTo).toBeNull();
    expect(mail.subject).toBe('[STAGING] Seu pedido foi confirmado');
    expect(mail.html).toContain('Destinatário original: 1 endereço(s) ocultado(s)');
    expect(mail.text).toContain('Destinatário original: 1 endereço(s) ocultado(s)');
    expect(mail.html + mail.text + JSON.stringify(mail.to)).not.toContain(CUSTOMER_EMAIL);
    expect(mail.html + mail.text).not.toContain(REPRESENTATIVE_EMAIL);
  });
});

describe('turning e-mail on', () => {
  it('with the automatic e-mails switched off nothing is sent, and turning them on later sends only what is born afterwards', async () => {
    await reset();
    const transport = new InMemoryMailTransport();
    const switchedOff = { settings: { ...settings, orderStatusEnabled: false } };
    await dispatcher(transport, switchedOff).run();
    const whileOff = await seedOrder({ erpNumber: 9301 });
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', whileOff, new Date(clock.ms));
    clock.ms += MIN;
    expect(await dispatcher(transport, switchedOff).run()).toMatchObject({ sent: 0 });
    expect(transport.sent).toHaveLength(0);
    expect(await rowOf(whileOff, 'order_confirmed')).toMatchObject({ status: 'failed', last_error_class: 'order_status_disabled' });

    clock.ms += MIN;
    await dispatcher(transport).run();
    clock.ms += MIN;
    const fresh = await seedOrder({ erpNumber: 9302 });
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', fresh, new Date(clock.ms + 1));
    clock.ms += MIN;
    await dispatcher(transport).run();
    expect(await rowOf(fresh, 'order_confirmed')).toMatchObject({ status: 'sent' });
    expect(transport.sent).toHaveLength(1);
  });

  const off = () => dispatcher(new InMemoryMailTransport(), { settings: null }).run();

  it('discards what was waiting, sends only what is born afterwards, and a restart discards nothing', async () => {
    await reset();
    await off();
    expect((await ctx.call('seller1', 'GET', '/mail/status')).body).toEqual({ enabled: false });
    const old = await seedOrder();
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', old, new Date(clock.ms));

    clock.ms += MIN;
    const transport = new InMemoryMailTransport();
    expect(await dispatcher(transport).run()).toMatchObject({ sent: 0 });
    expect(await rowOf(old, 'order_confirmed')).toMatchObject({ status: 'failed', last_error_class: 'discarded_before_activation' });
    expect((await ctx.call('seller1', 'GET', '/mail/status')).body).toEqual({ enabled: true });

    clock.ms += MIN;
    const fresh = await seedOrder({ erpNumber: 9202 });
    await enqueueOrderEmail(ctx.database.handle.db, 'order_confirmed', fresh, new Date(clock.ms));
    clock.ms += MIN;
    // A new process with e-mail still on.
    expect(await dispatcher(transport).run()).toMatchObject({ sent: 1 });
    expect(transport.sent).toHaveLength(1);
  });
});

describe('an order e-mailed on request', () => {
  const TO = 'contato@cliente.example';
  const requestRow = async (id: string) =>
    (await sql('select status, recipient, last_error_class from order_email_request where id = $1', [id])).rows[0] as {
      status: string;
      recipient: string | null;
      last_error_class: string | null;
    };

  /** The API has its own clock: what it queued is pinned to the worker's "now", or it would look hours old. */
  const bornNow = (requestId: string) => sql('update order_email_request set created_at = $2 where id = $1', [requestId, new Date(clock.ms)]);

  it('is queued by the API, sent by the worker with the PDF, and the address is not kept or audited', async () => {
    await reset();
    const order = await seedOrder();
    const created = await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: TO });
    expect(created.status).toBe(202);
    const requestId = created.body.requestId as string;
    await bornNow(requestId);
    expect((await ctx.call('seller1', 'GET', `/orders/email-requests/${requestId}`)).body).toEqual({ status: 'pending', problem: null });
    expect((await ctx.call('seller2', 'GET', `/orders/email-requests/${requestId}`)).status).toBe(404);
    expect((await ctx.call('seller2', 'POST', `/orders/${order}/email`, { to: TO })).status).toBe(404);
    expect((await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: 'sem-arroba' })).status).toBe(400);

    const transport = new InMemoryMailTransport();
    await dispatcher(transport).run();
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]!.to).toEqual([TO]);
    expect(transport.sent[0]!.attachments).toMatchObject([{ filename: 'pedido-9201.pdf', contentType: 'application/pdf' }]);
    expect(await requestRow(requestId)).toEqual({ status: 'sent', recipient: null, last_error_class: null });
    expect((await ctx.call('seller1', 'GET', `/orders/email-requests/${requestId}`)).body).toEqual({ status: 'sent', problem: null });
    expect(JSON.stringify((await sql('select detail from audit_log')).rows)).not.toContain(TO);
    await dispatcher(transport).run();
    expect(transport.sent).toHaveLength(1);
  });

  it('is not sent when the requester no longer reaches the order at send time', async () => {
    await reset();
    const order = await seedOrder();
    const created = await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: TO });
    await bornNow(created.body.requestId as string);
    await sql('update sales_order set seller_code = 999999 where id = $1', [order]);
    const transport = new InMemoryMailTransport();
    await dispatcher(transport).run();
    expect(transport.sent).toHaveLength(0);
    expect(await requestRow(created.body.requestId as string)).toEqual({ status: 'failed', recipient: null, last_error_class: 'order_unavailable' });
  });

  it('gives back the request still open for the same person, order and address', async () => {
    await reset();
    const order = await seedOrder();
    const first = await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: TO });
    const again = await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: TO.toUpperCase() });
    expect(again.status).toBe(202);
    expect(again.body.requestId).toBe(first.body.requestId);
    const other = await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: 'outro@cliente.example' });
    expect(other.body.requestId).not.toBe(first.body.requestId);
    expect((await sql('select count(*)::int as n from order_email_request')).rows[0].n).toBe(2);
  });

  it('closes unsent, without the address, a request that waited more than an hour', async () => {
    await reset();
    const order = await seedOrder();
    const id = (await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: TO })).body.requestId as string;
    // The API clock is its own: age the row against the worker's.
    await sql('update order_email_request set created_at = $2 where id = $1', [id, new Date(clock.ms - 61 * MIN)]);
    const transport = new InMemoryMailTransport();
    await dispatcher(transport).run();
    expect(transport.sent).toHaveLength(0);
    expect(await requestRow(id)).toEqual({ status: 'failed', recipient: null, last_error_class: 'expired' });
    expect((await ctx.call('seller1', 'GET', `/orders/email-requests/${id}`)).body).toEqual({ status: 'failed', problem: 'unavailable' });
  });

  it.each([
    ['account', () => `mail:order:day:${ctx.accounts.ids[DEMO_ACCOUNT_EMAILS.seller1]}`, 100],
    ['installation', () => 'mail:order:day:installation', 500],
  ])('stops at the daily limit of the %s', async (_scope, key, max) => {
    await reset();
    const order = await seedOrder();
    const first = await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: TO });
    expect(first.status).toBe(202);
    await sql('update auth_throttle set failures = $2 where key = $1', [key(), max]);
    expect((await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: 'outro@cliente.example' })).status).toBe(429);
    expect((await sql('select count(*)::int as n from order_email_request')).rows[0].n).toBe(1);
  });

  it('is refused while e-mail is off', async () => {
    await reset();
    const order = await seedOrder();
    await dispatcher(new InMemoryMailTransport(), { settings: null }).run();
    expect((await ctx.call('seller1', 'POST', `/orders/${order}/email`, { to: TO })).status).toBe(409);
  });
});
