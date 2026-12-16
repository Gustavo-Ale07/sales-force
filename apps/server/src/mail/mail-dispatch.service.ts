import { outboundEmail, type Database, type OutboundEmailRow } from '@salesforce/db';
import { unbilledProducts } from '@salesforce/domain';
import { and, asc, eq, inArray, lt, lte, sql } from 'drizzle-orm';
import type { MailSettings } from '../config/mail-env.js';
import { AUDIT_ACTIONS, AuditService, type AuditAction, type AuditWriter } from '../iam/audit.service.js';
import type { Logger } from '../observability/logger.js';
import { decodeReleaseDetail } from '../orders/release-events.js';
import { ensureTrackingCode } from '../order-tracking/tracking-code.js';
import type { Clock } from '../platform/tokens.js';
import { planDelivery } from './delivery-plan.js';
import { ORDER_STATUS_DISABLED, syncMailActivation } from './mail-activation.js';
import { OrderEmailSender } from './order-email-request.js';
import { classifyMailFailure, mailBackoffSeconds, MAX_MAIL_ATTEMPTS } from './mail-errors.js';
import { OrderMailDataReader, type OrderMailData } from './order-mail-data.js';
import type { MailTransport, OrderPdfRenderer, OutgoingMail } from './ports.js';
import { parseRecipients } from './recipients.js';
import { renderOrderConfirmed } from './templates/order-confirmed.js';
import { renderOrderInvoiced } from './templates/order-invoiced.js';
import { renderOrderReceived } from './templates/order-received.js';
import type { RenderedEmail } from './templates/layout.js';

/** Rows claimed per cycle. */
const BATCH = 10;
/** A row in `sending` for longer than this means the process died between the send and the record (see `sweepStale`). */
export const SENDING_LEASE_MS = 15 * 60_000;
/** The invoiced e-mail waits this long for the billing reading (items of the invoice) before it goes without the missing-items box. */
export const BILLING_WAIT_MS = 30 * 60_000;
const BILLING_RECHECK_SECONDS = 60;

export interface MailRunSummary {
  readonly sent: number;
  readonly skipped: number;
  readonly failed: number;
  readonly rescheduled: number;
}

const EMPTY: MailRunSummary = { sent: 0, skipped: 0, failed: 0, rescheduled: 0 };

type Outcome = 'sent' | 'skipped' | 'failed' | 'rescheduled';

export interface MailDispatchDeps {
  readonly db: Database;
  /** `null` = e-mail OFF: `run()` touches nothing, rows stay `pending`, no error and no log. */
  readonly settings: MailSettings | null;
  readonly transport: MailTransport;
  readonly pdf: OrderPdfRenderer;
  readonly now: Clock;
  readonly logger: Logger;
}

/**
 * Sends the queued customer e-mails (`outbound_email`). Duplicate protection, in layers: the unique `<kind>:<order>` key means one row
 * per e-mail; the `pending -> sending` claim is atomic (`FOR UPDATE SKIP LOCKED`) so two cycles never hold the same row; `sent` is
 * recorded right after the transport accepts the message.
 *
 * Residual risk, chosen on purpose: if the process dies after the SMTP server accepted the message and before `sent` is recorded, the
 * row stays `sending`. A `sending` row past its lease is NEVER resent: it is closed as `failed` with class `unknown` (and audited), so
 * an operator can look at it. The opposite choice (resend) could mail a customer twice; this one can, at worst, leave one e-mail
 * unsent, visibly. Likewise a timeout during the message transfer (SMTP `DATA`) is `unknown`, not retried.
 */
export class MailDispatchService {
  private readonly reader: OrderMailDataReader;
  private readonly auditTrail: AuditService;
  private readonly requests: OrderEmailSender;
  private inFlight: Promise<MailRunSummary> | null = null;
  private activation: Promise<void> | null = null;

  constructor(private readonly deps: MailDispatchDeps) {
    this.reader = new OrderMailDataReader(deps.db);
    this.auditTrail = new AuditService(deps.db, deps.now);
    this.requests = new OrderEmailSender({ db: deps.db, transport: deps.transport, now: deps.now, logger: deps.logger, leaseMs: SENDING_LEASE_MS });
  }

  /**
   * Records whether e-mail is on, once per process and before anything is sent: turning it on discards the backlog
   * (`mail-activation.ts`). A failure is retried by the next call, so nothing is claimed before the marker is written.
   */
  activate(): Promise<void> {
    this.activation ??= syncMailActivation(this.deps.db, { mail: this.deps.settings !== null, orderStatus: this.deps.settings?.orderStatusEnabled === true }, this.deps.now()).then(
      ({ discarded }) => {
        if (discarded > 0) this.deps.logger.warn({ discarded }, 'customer e-mail turned on: older waiting e-mails were discarded');
      },
      (error: unknown) => {
        this.activation = null;
        throw error;
      },
    );
    return this.activation;
  }

  /** Concurrent calls (cron + short trigger) join the cycle in progress. */
  run(): Promise<MailRunSummary> {
    const { settings } = this.deps;
    if (settings === null) {
      return this.activate()
        .then(() => this.requests.expire())
        .then(() => EMPTY);
    }
    if (this.inFlight !== null) return this.inFlight;
    const current = this.activate()
      .then(() => this.runOnce(settings))
      .finally(() => {
        this.inFlight = null;
      });
    this.inFlight = current;
    return current;
  }

  private async runOnce(settings: MailSettings): Promise<MailRunSummary> {
    // What a person is waiting for goes first.
    await this.requests.run(settings);
    await this.sweepStale();
    const totals = { sent: 0, skipped: 0, failed: 0, rescheduled: 0 };
    if (!settings.orderStatusEnabled) {
      // Switched off: what the order events queue is closed unsent, so turning it on later never releases a backlog.
      await this.deps.db.update(outboundEmail).set({ status: 'failed', lastErrorClass: ORDER_STATUS_DISABLED }).where(eq(outboundEmail.status, 'pending'));
      return totals;
    }
    for (;;) {
      const rows = await this.claim();
      if (rows.length === 0) break;
      for (const row of rows) {
        const outcome = await this.process(row, settings);
        totals[outcome] += 1;
      }
      if (rows.length < BATCH) break;
    }
    return totals;
  }

  /** `pending` and due -> `sending`, atomically; the attempt is counted at the claim. */
  private async claim(): Promise<OutboundEmailRow[]> {
    const now = this.deps.now();
    return this.deps.db.transaction(async (tx) => {
      const due = await tx
        .select({ id: outboundEmail.id })
        .from(outboundEmail)
        .where(and(eq(outboundEmail.status, 'pending'), lte(outboundEmail.nextAttemptAt, now)))
        .orderBy(asc(outboundEmail.nextAttemptAt), asc(outboundEmail.id))
        .limit(BATCH)
        .for('update', { skipLocked: true });
      if (due.length === 0) return [];
      return tx
        .update(outboundEmail)
        .set({ status: 'sending', claimedAt: now, attempts: sql`${outboundEmail.attempts} + 1` })
        .where(
          and(
            inArray(
              outboundEmail.id,
              due.map((row) => row.id),
            ),
            eq(outboundEmail.status, 'pending'),
          ),
        )
        .returning();
    });
  }

  /** Rows left in `sending` by a process that died: closed as `failed` / `unknown`, never resent. */
  private async sweepStale(): Promise<void> {
    const now = this.deps.now();
    const stale = await this.deps.db
      .update(outboundEmail)
      .set({ status: 'failed', lastErrorClass: 'unknown' })
      .where(and(eq(outboundEmail.status, 'sending'), lt(outboundEmail.claimedAt, new Date(now.getTime() - SENDING_LEASE_MS))))
      .returning({ id: outboundEmail.id, kind: outboundEmail.kind, orderId: outboundEmail.orderId });
    for (const row of stale) {
      await this.audit(this.deps.db, AUDIT_ACTIONS.orderEmailFailed, { kind: row.kind, orderId: row.orderId, status: 'failed', errorClass: 'unknown' }, now);
      this.deps.logger.warn({ emailId: row.id, orderId: row.orderId, kind: row.kind, errorClass: 'unknown' }, 'customer e-mail left in sending by a stopped process; closed, not resent');
    }
  }

  private async process(row: OutboundEmailRow, settings: MailSettings): Promise<Outcome> {
    const now = this.deps.now();
    try {
      const data = await this.reader.load(row.orderId);
      if (data === null || data.order.origin === 'erp' || ((row.kind === 'order_confirmed' || row.kind === 'order_invoiced') && data.order.erpNumber === null)) {
        return await this.close(row, 'failed', 'order_unavailable', now);
      }
      const recipients = parseRecipients(data.customerEmail);
      // "No e-mail, no sending, no error": nothing to log as an error either.
      if (recipients.length === 0) return await this.close(row, 'skipped_no_recipient', null, now);

      const built = await this.build(row, data, settings, now);
      if (built === 'wait') return await this.reschedule(row, now, BILLING_RECHECK_SECONDS, true);
      const plan = planDelivery({ recipients, replyTo: data.replyTo, redirectAllTo: settings.redirectAllTo });
      // The notice depends on the plan; the plan on the recipients: render with the final notice.
      const message = built.render(plan.notice);
      const mail: OutgoingMail = {
        from: { name: settings.fromName, address: settings.fromAddress },
        to: plan.to,
        replyTo: plan.replyTo,
        subject: `${plan.subjectPrefix}${message.subject}`,
        html: message.html,
        text: message.text,
        attachments: built.attachments,
      };
      await this.deps.transport.send(mail);
    } catch (error) {
      return this.fail(row, error, now);
    }
    // The message is out. Record it at once; a failure here leaves `sending` (never resent, see the class comment).
    try {
      return await this.close(row, 'sent', null, this.deps.now());
    } catch (error) {
      this.deps.logger.error({ emailId: row.id, orderId: row.orderId, kind: row.kind, errorName: error instanceof Error ? error.name : 'unknown' }, 'customer e-mail sent but not recorded; the row stays in sending and will not be resent');
      return 'sent';
    }
  }

  private async build(
    row: OutboundEmailRow,
    data: OrderMailData,
    settings: MailSettings,
    now: Date,
  ): Promise<{ render: (notice: string | null) => RenderedEmail; attachments: OutgoingMail['attachments'] } | 'wait'> {
    const companyName = settings.fromName;
    const base = { companyName, customerName: data.customerName };
    const erpNumber = data.order.erpNumber;

    if (row.kind === 'order_invoiced') {
      const billing = decodeReleaseDetail(data.order.erpStatusDetail)?.billing;
      const hasReading = billing !== undefined && billing.items.length > 0;
      // The items of the invoice come from a separate reading: wait a little for it, then go without the missing-items box.
      if (!hasReading && now.getTime() - row.createdAt.getTime() < BILLING_WAIT_MS) return 'wait';
      const unbilled =
        hasReading && billing !== undefined
          ? unbilledProducts(
              data.items.map((item) => ({ lineNo: item.lineNo, productCode: item.productCode, description: item.productDescription, quantity: item.quantity })),
              billing.items.map((item) => ({ sequence: item.sequence, productCode: item.productCode, invoiced: item.invoiced })),
            )
          : [];
      const trackUrl = await this.trackUrl(data, settings, now);
      return {
        attachments: [],
        render: (notice) =>
          renderOrderInvoiced({
            ...base,
            orderNumber: erpNumber ?? 0,
            invoiceNumber: data.invoiceNumber,
            carrierName: data.carrierName,
            invoiceTotal: billing?.invoiceTotal ?? null,
            unbilled: unbilled.map((item) => ({ description: item.description, quantity: item.quantity })),
            trackUrl: trackUrl.url,
            notice,
          }),
      };
    }

    const document = await this.document(data, settings, now);
    const attachments: OutgoingMail['attachments'] = document.pdf === null ? [] : [{ filename: document.filename, content: document.pdf, contentType: 'application/pdf' }];
    if (row.kind === 'order_received') {
      return {
        attachments,
        render: (notice) =>
          renderOrderReceived({
            ...base,
            createdAt: data.order.createdAt.toISOString(),
            itemCount: data.items.length,
            total: document.total,
            isPartial: document.isPartial,
            hasAttachment: attachments.length > 0,
            notice,
          }),
      };
    }
    const track = await this.trackUrl(data, settings, now);
    return {
      attachments,
      render: (notice) =>
        renderOrderConfirmed({
          ...base,
          orderNumber: erpNumber ?? 0,
          trackingCode: track.code,
          trackUrl: track.url,
          lookupUrl: `${settings.publicOrigin}/acompanhar`,
          hasAttachment: attachments.length > 0,
          notice,
        }),
    };
  }

  private async trackUrl(data: OrderMailData, settings: MailSettings, now: Date): Promise<{ code: string; url: string }> {
    const code = await ensureTrackingCode(this.deps.db, data.order.id, now);
    return { code, url: `${settings.publicOrigin}/acompanhar/${encodeURIComponent(code)}` };
  }

  /** The order document: the total shown in the e-mail and, when a PDF engine exists, the attachment. A failure of the document never blocks the e-mail. */
  private async document(
    data: OrderMailData,
    settings: MailSettings,
    now: Date,
  ): Promise<{ total: string; isPartial: boolean; pdf: Buffer | null; filename: string }> {
    const built = await this.reader.orderDetailAndHtml(data, settings.fromName, now);
    const filename = `pedido-${data.order.erpNumber ?? 'recebido'}.pdf`;
    let pdf: Buffer | null = null;
    try {
      pdf = await this.deps.pdf.render(built.html);
      if (pdf === null) this.deps.logger.info({ orderId: data.order.id }, 'no PDF engine installed; the e-mail goes without the order PDF');
    } catch (error) {
      this.deps.logger.warn({ orderId: data.order.id, errorName: error instanceof Error ? error.name : 'unknown' }, 'order PDF failed; the e-mail goes without it');
    }
    return { total: built.detail.totals.estimatedTotal, isPartial: built.detail.totals.isPartial, pdf, filename };
  }

  /** Terminal states reached without an error: `sent`, `skipped_no_recipient`, or a closed `failed`. Audited when sent or failed. */
  private async close(row: OutboundEmailRow, status: 'sent' | 'skipped_no_recipient' | 'failed', errorClass: string | null, at: Date): Promise<Outcome> {
    await this.deps.db.transaction(async (tx) => {
      const updated = await tx
        .update(outboundEmail)
        .set({ status, lastErrorClass: errorClass, ...(status === 'sent' ? { sentAt: at } : {}) })
        .where(and(eq(outboundEmail.id, row.id), eq(outboundEmail.status, 'sending')))
        .returning({ id: outboundEmail.id });
      if (updated.length === 0) return;
      if (status === 'sent') await this.audit(tx, AUDIT_ACTIONS.orderEmailSent, { kind: row.kind, orderId: row.orderId, status: 'sent' }, at);
      if (status === 'failed') await this.audit(tx, AUDIT_ACTIONS.orderEmailFailed, { kind: row.kind, orderId: row.orderId, status: 'failed', errorClass: errorClass ?? 'unknown' }, at);
    });
    if (status === 'failed') this.deps.logger.warn({ emailId: row.id, orderId: row.orderId, kind: row.kind, errorClass }, 'customer e-mail given up');
    return status === 'sent' ? 'sent' : status === 'failed' ? 'failed' : 'skipped';
  }

  private async fail(row: OutboundEmailRow, error: unknown, now: Date): Promise<Outcome> {
    const failure = classifyMailFailure(error);
    if (failure.kind === 'transient' && row.attempts < MAX_MAIL_ATTEMPTS) {
      this.deps.logger.warn({ emailId: row.id, orderId: row.orderId, kind: row.kind, attempts: row.attempts, errorClass: failure.errorClass }, 'customer e-mail failed; will retry');
      return this.reschedule(row, now, mailBackoffSeconds(row.attempts), false, failure.errorClass);
    }
    // Permanent, unknown, or out of attempts: closed (never retried blindly).
    return this.close(row, 'failed', failure.kind === 'transient' ? `${failure.errorClass}_exhausted` : failure.errorClass, now);
  }

  /** Back to `pending` for a later cycle. `keepAttempt` gives the attempt back (waiting is not a failure). */
  private async reschedule(row: OutboundEmailRow, now: Date, seconds: number, keepAttempt: boolean, errorClass: string | null = null): Promise<Outcome> {
    await this.deps.db
      .update(outboundEmail)
      .set({
        status: 'pending',
        nextAttemptAt: new Date(now.getTime() + seconds * 1000),
        lastErrorClass: errorClass,
        ...(keepAttempt ? { attempts: sql`greatest(${outboundEmail.attempts} - 1, 0)` } : {}),
      })
      .where(and(eq(outboundEmail.id, row.id), eq(outboundEmail.status, 'sending')));
    return 'rescheduled';
  }

  private async audit(writer: AuditWriter, action: AuditAction, detail: Record<string, string>, _at: Date): Promise<void> {
    await this.auditTrail.record({ action, actorAccountId: null, detail }, writer);
  }
}
