import { Inject, Injectable } from '@nestjs/common';
import type { MailStatus, OrderEmailRequestCreated, OrderEmailRequestStatus } from '@salesforce/contracts';
import { orderEmailRequest, type Database } from '@salesforce/db';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { AppError } from '../http/app-error.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService } from '../iam/policy.service.js';
import { ThrottleRepository } from '../iam/throttle.repository.js';
import { readMailEnabled } from '../mail/mail-activation.js';
import { ORDER_EMAIL_MAX_PENDING_MS } from '../mail/order-email-request.js';
import { isValidMailAddress } from '../mail/recipients.js';
import { findReachableOrder } from '../order-preview/order-preview-document.js';
import { uuidv7 } from '../platform/ids.js';
import { CLOCK, DATABASE, type Clock } from '../platform/tokens.js';

/** Requests per account in each window, and for the whole installation in a day. */
export const ORDER_EMAIL_THROTTLE = { perMinute: 5, perHour: 60, perDay: 100, installationPerDay: 500 } as const;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

type Problem = OrderEmailRequestStatus['problem'];

/** What the person can do about a stored error class. */
export function problemOf(errorClass: string | null): Exclude<Problem, null> {
  if (errorClass === 'smtp_auth') return 'auth';
  if (errorClass === 'connection' || errorClass === 'smtp_4xx' || errorClass === 'expired') return 'unavailable';
  if (errorClass === 'recipient_refused') return 'recipient_rejected';
  return 'unknown';
}

/**
 * "Enviar para o cliente" by e-mail, API side: validates, checks the scope and queues. SMTP belongs to the worker alone
 * (STACK-2); nothing here talks to it, and the address is never logged or audited.
 */
@Injectable()
export class MailRequestsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ThrottleRepository) private readonly throttle: ThrottleRepository,
  ) {}

  async status(): Promise<MailStatus> {
    return { enabled: await readMailEnabled(this.db) };
  }

  async create(user: CurrentUser, orderId: string, to: string): Promise<OrderEmailRequestCreated> {
    const now = this.clock();
    await this.limit(`mail:order:min:${user.accountId}`, now, MINUTE_MS, ORDER_EMAIL_THROTTLE.perMinute);
    await this.limit(`mail:order:hour:${user.accountId}`, now, HOUR_MS, ORDER_EMAIL_THROTTLE.perHour);
    await this.limit(`mail:order:day:${user.accountId}`, now, DAY_MS, ORDER_EMAIL_THROTTLE.perDay);
    const address = to.trim().toLowerCase();
    if (!isValidMailAddress(address)) {
      throw new AppError('validation_failed', { message: 'Informe um e-mail válido.', details: { issues: [{ path: 'to', code: 'invalid_email' }] } });
    }
    const { scope } = await this.policy.accessContext(user);
    const order = await findReachableOrder(this.db, scope, orderId);
    if (order === null) throw new AppError('not_found');
    if (!(await readMailEnabled(this.db))) throw new AppError('conflict', { message: 'O envio de e-mail não está ligado nesta instalação.' });
    try {
      return { requestId: await this.queue(user.accountId, orderId, order.customerCode, address, now) };
    } catch (error) {
      if (error instanceof AppError) throw error;
      // A driver error quotes the statement parameters, the address among them: neither its message nor it as a cause goes on.
      const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
      // eslint-disable-next-line preserve-caught-error -- the caught error carries the address
      throw new Error(`order e-mail request not recorded${typeof code === 'string' ? ` (${code})` : ''}`);
    }
  }

  /** The request still open for the same person, order and address is returned again; only a new one counts for the installation. */
  private async queue(accountId: string, orderId: string, customerCode: number, address: string, now: Date): Promise<string> {
    return this.db.transaction(async (tx) => {
      // Two taps at once must not both find nothing.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mail-request:${accountId}:${orderId}`}))`);
      const [open] = await tx
        .select({ id: orderEmailRequest.id })
        .from(orderEmailRequest)
        .where(
          and(
            eq(orderEmailRequest.requestedByAccountId, accountId),
            eq(orderEmailRequest.orderId, orderId),
            eq(orderEmailRequest.recipient, address),
            eq(orderEmailRequest.customerCode, customerCode),
            inArray(orderEmailRequest.status, ['pending', 'sending']),
            gt(orderEmailRequest.createdAt, new Date(now.getTime() - ORDER_EMAIL_MAX_PENDING_MS)),
          ),
        )
        .limit(1);
      if (open !== undefined) return open.id;
      await this.limit('mail:order:day:installation', now, DAY_MS, ORDER_EMAIL_THROTTLE.installationPerDay);
      const id = uuidv7();
      await tx.insert(orderEmailRequest).values({ id, orderId, customerCode, recipient: address, requestedByAccountId: accountId, createdAt: now });
      await this.audit.record({ action: AUDIT_ACTIONS.orderEmailRequested, actorAccountId: accountId, detail: { requestId: id, orderId } }, tx);
      return id;
    });
  }

  /** Only the account that asked, and only while it still reaches the order. */
  async read(user: CurrentUser, requestId: string): Promise<OrderEmailRequestStatus> {
    const [row] = await this.db
      .select({ orderId: orderEmailRequest.orderId, status: orderEmailRequest.status, errorClass: orderEmailRequest.lastErrorClass })
      .from(orderEmailRequest)
      .where(and(eq(orderEmailRequest.id, requestId), eq(orderEmailRequest.requestedByAccountId, user.accountId)))
      .limit(1);
    if (row === undefined) throw new AppError('not_found');
    const { scope } = await this.policy.accessContext(user);
    if ((await findReachableOrder(this.db, scope, row.orderId)) === null) throw new AppError('not_found');
    const status = row.status as OrderEmailRequestStatus['status'];
    return { status, problem: status === 'failed' ? problemOf(row.errorClass) : null };
  }

  private async limit(key: string, now: Date, windowMs: number, max: number): Promise<void> {
    const bucket = await this.throttle.bumpWindow(key, now, windowMs);
    if (bucket.count <= max) return;
    const left = Math.ceil((bucket.windowStartedAt.getTime() + windowMs - now.getTime()) / 1000);
    throw new AppError('rate_limited', { retryAfterSeconds: Math.max(1, left) });
  }
}
