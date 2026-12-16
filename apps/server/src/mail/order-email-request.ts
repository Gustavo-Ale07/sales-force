import { account, accountSellerLink, orderEmailRequest, type Database, type OrderEmailRequestRow } from '@salesforce/db';
import { resolveCustomerScopeOutcome, type AccountRole } from '@salesforce/domain';
import { and, asc, eq, inArray, lt } from 'drizzle-orm';
import type { MailSettings } from '../config/mail-env.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import { ROUTE_POLICY, toScopeActor } from '../iam/policy.js';
import type { Logger } from '../observability/logger.js';
import { customerDocumentModel, findReachableOrder } from '../order-preview/order-preview-document.js';
import { renderOrderPdf } from '../order-preview/order-pdf.js';
import type { Clock } from '../platform/tokens.js';
import { planDelivery } from './delivery-plan.js';
import { classifyMailFailure } from './mail-errors.js';
import { OrderMailDataReader } from './order-mail-data.js';
import type { MailTransport } from './ports.js';
import { renderOrderCopy } from './templates/order-copy.js';

const BATCH = 5;
/** A person is waiting: a request older than this is closed unsent, with the address erased. */
export const ORDER_EMAIL_MAX_PENDING_MS = 60 * 60_000;

export interface OrderEmailSummary {
  readonly sent: number;
  readonly failed: number;
}

export interface OrderEmailDeps {
  readonly db: Database;
  readonly transport: MailTransport;
  readonly now: Clock;
  readonly logger: Logger;
  /** A `sending` row claimed longer ago than this is a process that died: closed, never resent. */
  readonly leaseMs: number;
}

/**
 * Sends the e-mails a person asked for (`order_email_request`). One attempt: the person is waiting and sees the failure, and an
 * automatic retry could reach the customer twice. Access is checked again here, with what the requester can see NOW. The address is
 * cleared when the request closes and is never logged.
 */
export class OrderEmailSender {
  private readonly reader: OrderMailDataReader;
  private readonly auditTrail: AuditService;

  constructor(private readonly deps: OrderEmailDeps) {
    this.reader = new OrderMailDataReader(deps.db);
    this.auditTrail = new AuditService(deps.db, deps.now);
  }

  async run(settings: MailSettings): Promise<OrderEmailSummary> {
    await this.sweepStale();
    await this.expire();
    const totals = { sent: 0, failed: 0 };
    for (;;) {
      const rows = await this.claim();
      for (const row of rows) totals[await this.process(row, settings)] += 1;
      if (rows.length < BATCH) return totals;
    }
  }

  /** Closes what waited too long, also while e-mail is off. */
  async expire(): Promise<void> {
    const limit = new Date(this.deps.now().getTime() - ORDER_EMAIL_MAX_PENDING_MS);
    await this.deps.db.transaction(async (tx) => {
      const expired = await tx
        .update(orderEmailRequest)
        .set({ status: 'failed', recipient: null, lastErrorClass: 'expired' })
        .where(and(eq(orderEmailRequest.status, 'pending'), lt(orderEmailRequest.createdAt, limit)))
        .returning({ id: orderEmailRequest.id, orderId: orderEmailRequest.orderId });
      for (const row of expired) {
        const detail = { kind: 'on_demand', requestId: row.id, orderId: row.orderId, status: 'failed', errorClass: 'expired' };
        await this.auditTrail.record({ action: AUDIT_ACTIONS.orderEmailFailed, actorAccountId: null, detail }, tx);
      }
    });
  }

  private async claim(): Promise<OrderEmailRequestRow[]> {
    const now = this.deps.now();
    return this.deps.db.transaction(async (tx) => {
      const due = await tx
        .select({ id: orderEmailRequest.id })
        .from(orderEmailRequest)
        .where(eq(orderEmailRequest.status, 'pending'))
        .orderBy(asc(orderEmailRequest.createdAt), asc(orderEmailRequest.id))
        .limit(BATCH)
        .for('update', { skipLocked: true });
      if (due.length === 0) return [];
      return tx
        .update(orderEmailRequest)
        .set({ status: 'sending', claimedAt: now })
        .where(
          and(
            inArray(
              orderEmailRequest.id,
              due.map((row) => row.id),
            ),
            eq(orderEmailRequest.status, 'pending'),
          ),
        )
        .returning();
    });
  }

  private async sweepStale(): Promise<void> {
    const limit = new Date(this.deps.now().getTime() - this.deps.leaseMs);
    const stale = await this.deps.db
      .select()
      .from(orderEmailRequest)
      .where(and(eq(orderEmailRequest.status, 'sending'), lt(orderEmailRequest.claimedAt, limit)));
    for (const row of stale) await this.close(row, 'failed', 'unknown');
  }

  private async process(row: OrderEmailRequestRow, settings: MailSettings): Promise<'sent' | 'failed'> {
    try {
      const recipient = row.recipient;
      const order = await this.reachableByRequester(row);
      if (recipient === null || order === null) return await this.close(row, 'failed', 'order_unavailable');
      const data = await this.reader.load(row.orderId);
      const model = await customerDocumentModel(this.deps.db, this.reader, order, row.customerCode);
      if (data === null || model === null) return await this.close(row, 'failed', 'order_unavailable');
      // Without the attachment there is nothing to send: a rendering failure fails the request.
      const pdf = await renderOrderPdf(model, { brandName: settings.fromName, issuedAt: this.deps.now().toISOString() });
      const plan = planDelivery({ recipients: [recipient], replyTo: data.replyTo, redirectAllTo: settings.redirectAllTo });
      const message = renderOrderCopy({
        companyName: settings.fromName,
        customerName: data.customerName,
        kind: model.kind === 'quote' ? 'quote' : 'order',
        statusLabel: model.statusLabel,
        notice: plan.notice,
      });
      await this.deps.transport.send({
        from: { name: settings.fromName, address: settings.fromAddress },
        to: plan.to,
        replyTo: plan.replyTo,
        subject: `${plan.subjectPrefix}${message.subject}`,
        html: message.html,
        text: message.text,
        attachments: [{ filename: `${model.kind === 'quote' ? 'orcamento' : 'pedido'}-${model.erpNumber ?? 'nao-confirmado'}.pdf`, content: pdf, contentType: 'application/pdf' }],
      });
    } catch (error) {
      // The class only: a provider message can carry the address.
      return this.close(row, 'failed', classifyMailFailure(error).errorClass);
    }
    try {
      return await this.close(row, 'sent', null);
    } catch (error) {
      this.deps.logger.error({ requestId: row.id, orderId: row.orderId, errorName: error instanceof Error ? error.name : 'unknown' }, 'order e-mail sent but not recorded; the request stays in sending and will not be resent');
      return 'sent';
    }
  }

  /** The order, only while the requester is active, keeps a role that may send it and still reaches it and its customer. */
  private async reachableByRequester(row: OrderEmailRequestRow) {
    const [owner] = await this.deps.db
      .select({ status: account.status, role: account.role, username: account.email })
      .from(account)
      .where(eq(account.id, row.requestedByAccountId))
      .limit(1);
    if (owner === undefined || owner.status !== 'active') return null;
    if (!(ROUTE_POLICY['sendOrderEmail']?.roles as readonly string[] | undefined)?.includes(owner.role)) return null;
    const sellerCodes = (
      await this.deps.db
        .select({ sellerCode: accountSellerLink.sellerCode })
        .from(accountSellerLink)
        .where(eq(accountSellerLink.accountId, row.requestedByAccountId))
    ).map((link) => link.sellerCode);
    const data = await this.reader.load(row.orderId);
    const configuration = data?.configuration ?? null;
    if (configuration === null || !configuration.general.enabled) return null;
    const outcome = resolveCustomerScopeOutcome(toScopeActor({ role: owner.role as AccountRole, username: owner.username, sellerCodes }), configuration);
    return outcome.ok ? findReachableOrder(this.deps.db, outcome.scope, row.orderId) : null;
  }

  private async close(row: OrderEmailRequestRow, status: 'sent' | 'failed', errorClass: string | null): Promise<'sent' | 'failed'> {
    const at = this.deps.now();
    await this.deps.db.transaction(async (tx) => {
      const updated = await tx
        .update(orderEmailRequest)
        .set({ status, recipient: null, lastErrorClass: errorClass, ...(status === 'sent' ? { sentAt: at } : {}) })
        .where(and(eq(orderEmailRequest.id, row.id), eq(orderEmailRequest.status, 'sending')))
        .returning({ id: orderEmailRequest.id });
      if (updated.length === 0) return;
      const detail = { kind: 'on_demand', requestId: row.id, orderId: row.orderId, status, ...(errorClass === null ? {} : { errorClass }) };
      await this.auditTrail.record({ action: status === 'sent' ? AUDIT_ACTIONS.orderEmailSent : AUDIT_ACTIONS.orderEmailFailed, actorAccountId: null, detail }, tx);
    });
    if (status === 'failed') this.deps.logger.warn({ requestId: row.id, orderId: row.orderId, errorClass }, 'order e-mail request failed');
    return status;
  }
}
