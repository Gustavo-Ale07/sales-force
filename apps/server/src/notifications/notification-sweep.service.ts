import {
  account,
  accountSellerLink,
  activityTask,
  customerRegistration,
  erpCustomer,
  installationConfigurationVersion,
  integrationOutbox,
  notification,
  pushDevice,
  salesOrder,
  salesOrderErpHistory,
  salesOrderErpStage,
  syncState,
  type Database,
} from '@salesforce/db';
import {
  customerNotification,
  documentKindOf,
  isReminderDue,
  orderNotification,
  orderNotificationEventOfStage,
  pushMessageOf,
  taskReminderNotification,
  type DocumentTopRules,
  type NotificationContent,
  type OrderNotificationEvent,
} from '@salesforce/domain';
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { validateInstallationConfiguration } from '../configuration/validate.js';
import type { Logger } from '../observability/logger.js';
import { ORDER_EDIT_OPERATION } from '../orders/order-edit.js';
import { uuidv7 } from '../platform/ids.js';
import type { Clock } from '../platform/tokens.js';

/** What a push needs: only the stored title and body, never anything else. */
export interface PushMessage {
  readonly to: string;
  readonly title: string;
  readonly body: string;
  readonly data: { readonly refType: string; readonly refId: string };
}
export type PushTicketStatus = 'ok' | 'device_not_registered' | 'failed';
/** A ticket is a bare status (simple fakes) or a status with the Expo ticket id / provider message (never the token). */
export type PushTicket = PushTicketStatus | { readonly status: PushTicketStatus; readonly id?: string; readonly message?: string };
/** Delivery receipt of a ticket: `error` carries Expo's `details.error` code (DeviceNotRegistered, InvalidCredentials, ...). */
export interface PushReceipt {
  readonly status: 'ok' | 'error';
  readonly error?: string;
  readonly message?: string;
}

/** Port to the Expo push service; the real adapter is `ExpoPushSender`, tests use a fake (no network in tests). */
export interface PushSender {
  send(messages: readonly PushMessage[]): Promise<readonly PushTicket[]>;
  /** Reads delivery receipts by ticket id; ids Expo has no receipt for yet are absent from the map. */
  receipts?(ids: readonly string[]): Promise<ReadonlyMap<string, PushReceipt>>;
}

const RECEIPT_MIN_AGE_MS = 60_000;
const RECEIPT_MAX_AGE_MS = 24 * 3_600_000;
const RECEIPT_BATCH = 300;
const CREDENTIAL_ERRORS = new Set(['InvalidCredentials', 'MismatchSenderId']);

/** Events older than this are never turned into notifications by the sweep (bounds the first run after a deploy). */
export const EVENT_WINDOW_MS = 6 * 3_600_000;
export const MAX_PUSH_ATTEMPTS = 3;
/** Reserved sync_state row (`worker.` prefix: hidden from sync summaries) whose `last_success_at` is the notification baseline. */
export const ORDER_NOTIFICATION_BASELINE_ENTITY = 'worker.order_notification_baseline';
const PUSH_BATCH = 100;

export interface SweepSummary {
  readonly generated: number;
  readonly reminders: number;
  readonly pushed: number;
}

/**
 * One sweep (worker, every minute): (1) turns order and customer events into notifications, (2) fires task
 * reminders, (3) pushes pending notifications. Every step is idempotent: a notification is unique per
 * (account, dedupe key), a reminder is marked in the same transaction, a push leaves `pending` only once.
 * Recipients are the account that created the order/customer/task (a deletion in Sankhya also warns the accounts of the
 * order's seller); content comes from the domain builders, which take no cost, margin or price fields.
 */
export class NotificationSweepService {
  constructor(
    private readonly deps: {
      readonly db: Database;
      readonly sender: PushSender;
      readonly now: Clock;
      readonly logger: Logger;
      /** The owner view's 7h summary; its failure never stops the other notifications. */
      readonly digest?: { run(): Promise<number> };
    },
  ) {}

  private inFlight: Promise<SweepSummary> | null = null;

  /** Concurrent calls (cron + immediate trigger) join the run in progress: nothing is generated or pushed twice. */
  run(): Promise<SweepSummary> {
    if (this.inFlight !== null) return this.inFlight;
    const current = this.runOnce().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = current;
    return current;
  }

  private async runOnce(): Promise<SweepSummary> {
    const generated = await this.generateEvents();
    const reminders = await this.generateReminders();
    try {
      await this.deps.digest?.run();
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'owner digest failed; the next sweep retries');
    }
    const pushed = await this.dispatchPending();
    await this.checkPushReceipts();
    return { generated, reminders, pushed };
  }

  private pushInFlight: Promise<number> | null = null;

  /**
   * Only the pending-push step (the worker calls it every few seconds so a notification created by the API reaches the phone
   * at once). It shares one in-flight guard with the sweep's own push step: a concurrent call joins the run in progress, so a
   * notification is never pushed twice.
   */
  dispatchPending(): Promise<number> {
    if (this.pushInFlight !== null) return this.pushInFlight;
    const current = this.dispatchPush().finally(() => {
      this.pushInFlight = null;
    });
    this.pushInFlight = current;
    return current;
  }

  /**
   * Reads the Expo receipts of pushes sent at least 60 s ago (and less than 24 h) and records the outcome. A failure of the
   * receipt service never stops the sweep (retried next cycle). Logs carry ids and the error code only, never title, body or token.
   */
  async checkPushReceipts(): Promise<void> {
    const receipts = this.deps.sender.receipts?.bind(this.deps.sender);
    if (receipts === undefined) return;
    const now = this.deps.now();
    const rows = await this.deps.db
      .select({ id: notification.id, ticketIds: notification.pushTicketId })
      .from(notification)
      .where(
        and(
          isNotNull(notification.pushTicketId),
          isNull(notification.pushReceiptCheckedAt),
          lt(notification.pushedAt, new Date(now.getTime() - RECEIPT_MIN_AGE_MS)),
          gt(notification.pushedAt, new Date(now.getTime() - RECEIPT_MAX_AGE_MS)),
        ),
      )
      .orderBy(asc(notification.pushedAt))
      .limit(RECEIPT_BATCH);
    // push_ticket_id holds "ticket@device" pairs separated by commas (one per accepted device).
    const parsed = rows.map((row) => ({
      id: row.id,
      pairs: (row.ticketIds ?? '').split(',').filter((p) => p !== '').map((p) => {
        const [ticket = '', device = ''] = p.split('@');
        return { ticket, device };
      }),
    }));
    const ids = [...new Set(parsed.flatMap((p) => p.pairs.map((x) => x.ticket)))].slice(0, RECEIPT_BATCH);
    if (ids.length === 0) return;
    let found: ReadonlyMap<string, PushReceipt>;
    try {
      found = await receipts(ids);
    } catch (error) {
      this.deps.logger.warn({ err: error instanceof Error ? error.message : 'push_receipts_failed' }, 'push receipts unavailable');
      return;
    }
    for (const item of parsed) {
      if (item.pairs.length === 0 || item.pairs.some((p) => !found.has(p.ticket))) continue; // not ready yet; next cycle
      let state = 'ok';
      const dead: string[] = [];
      for (const pair of item.pairs) {
        const receipt = found.get(pair.ticket)!;
        if (receipt.status === 'ok') continue;
        const code = receipt.error ?? 'unknown';
        if (state === 'ok') state = `error:${code}`;
        if (CREDENTIAL_ERRORS.has(code)) {
          this.deps.logger.error({ code: 'push_credential_invalid', notificationId: item.id, error: code }, 'credencial FCM inválida para o pacote');
        } else {
          this.deps.logger.warn({ code: 'push_receipt_error', notificationId: item.id, error: code }, 'push receipt error');
        }
        if (code === 'DeviceNotRegistered' && pair.device !== '') dead.push(pair.device);
      }
      if (dead.length > 0) await this.deps.db.update(pushDevice).set({ disabledAt: now }).where(inArray(pushDevice.id, dead));
      await this.deps.db
        .update(notification)
        .set({ pushReceiptState: state, pushReceiptCheckedAt: now })
        .where(eq(notification.id, item.id));
    }
  }

  private async insert(accountId: string, content: NotificationContent, at: Date): Promise<boolean> {
    const rows = await this.deps.db
      .insert(notification)
      .values({
        id: uuidv7(at.getTime()),
        accountId,
        category: content.category,
        title: content.title,
        body: content.body,
        refType: content.refType,
        refId: content.refId,
        dedupeKey: content.dedupeKey,
        createdAt: at,
      })
      .onConflictDoNothing()
      .returning({ id: notification.id });
    return rows.length > 0;
  }

  /** Cut-off written once on the first run (never moves): history before it is never notified. */
  private async baseline(now: Date): Promise<Date> {
    await this.deps.db
      .insert(syncState)
      .values({ entity: ORDER_NOTIFICATION_BASELINE_ENTITY, status: 'idle', lastSuccessAt: now })
      .onConflictDoNothing();
    const [row] = await this.deps.db
      .select({ at: syncState.lastSuccessAt })
      .from(syncState)
      .where(eq(syncState.entity, ORDER_NOTIFICATION_BASELINE_ENTITY));
    return row?.at ?? now;
  }

  /** Quote TOPs of the current configuration; none available = every document reads as an order. */
  private async documentRules(): Promise<DocumentTopRules> {
    const [current] = await this.deps.db
      .select({ payload: installationConfigurationVersion.payload })
      .from(installationConfigurationVersion)
      .where(eq(installationConfigurationVersion.isCurrent, true));
    const validated = current === undefined ? null : validateInstallationConfiguration(current.payload);
    return validated?.ok === true ? validated.value.sales : {};
  }

  private async generateEvents(): Promise<number> {
    const now = this.deps.now();
    const since = new Date(now.getTime() - EVENT_WINDOW_MS);
    let created = 0;

    // Nothing retroactive: only changes after the persisted baseline notify (a change is the stage row's updated_at,
    // the order's updated_at for a rejection, or erp_removed_at); the window only bounds a long downtime.
    const baseline = await this.baseline(now);
    const cut = baseline.getTime() > since.getTime() ? baseline : since;
    const rules = await this.documentRules();
    const orders = await this.deps.db
      .select({
        id: salesOrder.id,
        accountId: salesOrder.createdByAccountId,
        sellerCode: salesOrder.sellerCode,
        topCode: salesOrder.topCode,
        draftNumber: salesOrder.draftNumber,
        erpNumber: salesOrder.erpNumber,
        status: salesOrder.status,
        updatedAt: salesOrder.updatedAt,
        erpRemovedAt: salesOrder.erpRemovedAt,
        customerName: erpCustomer.name,
        stage: salesOrderErpStage.stage,
        stageUpdatedAt: salesOrderErpStage.updatedAt,
      })
      .from(salesOrder)
      .leftJoin(salesOrderErpStage, eq(salesOrderErpStage.orderId, salesOrder.id))
      .leftJoin(erpCustomer, eq(erpCustomer.code, salesOrder.customerCode))
      .where(
        and(
          ne(salesOrder.origin, 'erp'),
          or(
            gt(salesOrder.erpRemovedAt, cut),
            and(eq(salesOrder.status, 'rejected'), gt(salesOrder.updatedAt, cut)),
            gt(salesOrderErpStage.updatedAt, cut),
          ),
        ),
      );
    for (const order of orders) {
      const base = { orderId: order.id, draftNumber: order.draftNumber, erpNumber: order.erpNumber, customerName: order.customerName ?? '', kind: documentKindOf(order.topCode, rules) };
      const events: OrderNotificationEvent[] = [];
      if (order.erpRemovedAt !== null) {
        if (order.erpRemovedAt.getTime() > cut.getTime()) events.push('removed');
      } else {
        if (order.status === 'rejected' && order.updatedAt.getTime() > cut.getTime()) events.push('send_failed');
        if (order.stage !== null && order.stageUpdatedAt !== null && order.stageUpdatedAt.getTime() > cut.getTime()) {
          const event = orderNotificationEventOfStage(order.stage);
          if (event !== null) events.push(event);
        }
      }
      // One notification per step: the same event twice (rejected + send_error) collapses on the dedupe key.
      for (const event of events) {
        // A deletion also warns the seller of the order when someone else created it (decisions.md 3.39).
        const recipients = new Set([order.accountId, ...(event === 'removed' ? await this.sellerAccounts(order.sellerCode) : [])]);
        for (const accountId of recipients) if (await this.insert(accountId, orderNotification({ ...base, event }), now)) created += 1;
      }
    }

    created += await this.generateErpOrderRemovals(cut, now, rules);

    const registrations = await this.deps.db
      .select({
        id: customerRegistration.id,
        accountId: customerRegistration.createdByAccountId,
        name: customerRegistration.name,
        status: customerRegistration.status,
      })
      .from(customerRegistration)
      .where(and(gte(customerRegistration.updatedAt, since), inArray(customerRegistration.status, ['confirmed', 'rejected'])));
    for (const registration of registrations) {
      const content = customerNotification({
        registrationId: registration.id,
        customerName: registration.name,
        kind: registration.status === 'confirmed' ? 'confirmed' : 'rejected',
      });
      if (await this.insert(registration.accountId, content, now)) created += 1;
    }
    return created;
  }

  /** Active accounts linked to a seller code. */
  private async sellerAccounts(sellerCode: number | null): Promise<string[]> {
    if (sellerCode === null) return [];
    const rows = await this.deps.db
      .select({ accountId: accountSellerLink.accountId })
      .from(accountSellerLink)
      .innerJoin(account, eq(account.id, accountSellerLink.accountId))
      .where(and(eq(accountSellerLink.sellerCode, sellerCode), eq(account.status, 'active')));
    return rows.map((row) => row.accountId);
  }

  /**
   * True only when the Force itself replaced this note (order edit, quotation turned into order): the number is in the edit
   * history of an order of the same ERP environment, or an edit of it is still open. The `edit_order` outbox row exists before
   * the worker deletes the note and the history row is written only after, so the open command covers that window.
   */
  private async replacedByForce(erpNumber: number, erpEnvironment: string | null): Promise<boolean> {
    const sameEnvironment = sql`${salesOrder.erpEnvironment} is not distinct from ${erpEnvironment}`;
    const history = await this.deps.db
      .select({ id: salesOrderErpHistory.id })
      .from(salesOrderErpHistory)
      .innerJoin(salesOrder, eq(salesOrder.id, salesOrderErpHistory.orderId))
      .where(and(eq(salesOrderErpHistory.erpNumber, erpNumber), sameEnvironment))
      .limit(1);
    if (history.length > 0) return true;
    const open = await this.deps.db
      .select({ id: integrationOutbox.id })
      .from(integrationOutbox)
      .innerJoin(salesOrder, eq(salesOrder.id, integrationOutbox.aggregateId))
      .where(
        and(
          eq(integrationOutbox.aggregateType, 'sales_order'),
          eq(integrationOutbox.operation, ORDER_EDIT_OPERATION),
          // Refused ('rejected') = nothing was deleted by the Force; 'confirmed' = the history row above exists.
          inArray(integrationOutbox.status, ['pending', 'processing', 'unknown']),
          sql`${integrationOutbox.payload} -> 'edit' ->> 'oldErpNumber' = ${String(erpNumber)}`,
          sameEnvironment,
        ),
      )
      .limit(1);
    return open.length > 0;
  }

  /**
   * Owner rulings 2026-12-04 and 2026-12-07 (decisions.md 3.39): the deletion in Sankhya of ANY order or quotation of a seller
   * warns that seller, even when it was not made in the Force; the only exception is a note the Force itself replaced. Orders
   * born in Sankhya belong to a technical account, so the warned accounts are the ones linked to the order's seller code.
   * Stage notifications stay Force-only.
   */
  private async generateErpOrderRemovals(cut: Date, now: Date, rules: DocumentTopRules): Promise<number> {
    const removed = await this.deps.db
      .select({
        id: salesOrder.id,
        draftNumber: salesOrder.draftNumber,
        erpNumber: salesOrder.erpNumber,
        erpEnvironment: salesOrder.erpEnvironment,
        sellerCode: salesOrder.sellerCode,
        topCode: salesOrder.topCode,
        customerName: erpCustomer.name,
      })
      .from(salesOrder)
      .leftJoin(erpCustomer, eq(erpCustomer.code, salesOrder.customerCode))
      .where(and(eq(salesOrder.origin, 'erp'), isNotNull(salesOrder.erpRemovedAt), gt(salesOrder.erpRemovedAt, cut), isNotNull(salesOrder.sellerCode)));
    let created = 0;
    for (const order of removed) {
      if (order.erpNumber !== null && (await this.replacedByForce(order.erpNumber, order.erpEnvironment))) continue;
      for (const accountId of await this.sellerAccounts(order.sellerCode)) {
        const content = orderNotification({ orderId: order.id, draftNumber: order.draftNumber, erpNumber: order.erpNumber, customerName: order.customerName ?? '', event: 'removed', kind: documentKindOf(order.topCode, rules) });
        if (await this.insert(accountId, content, now)) created += 1;
      }
    }
    return created;
  }

  private async generateReminders(): Promise<number> {
    const now = this.deps.now();
    const rows = await this.deps.db
      .select()
      .from(activityTask)
      .where(and(eq(activityTask.status, 'pending'), isNull(activityTask.remindedAt), isNotNull(activityTask.reminderLeadMinutes), lt(activityTask.dueAt, new Date(now.getTime() + 1440 * 60_000 + 1))))
      .orderBy(asc(activityTask.dueAt))
      .limit(500);
    let fired = 0;
    for (const task of rows) {
      if (!isReminderDue(task as Parameters<typeof isReminderDue>[0], now)) continue;
      const content = taskReminderNotification({ taskId: task.id, title: task.title, dueAt: task.dueAt });
      await this.deps.db.transaction(async (tx) => {
        // Mark first: a reminder is sent at most once even when two sweeps overlap.
        const marked = await tx
          .update(activityTask)
          .set({ remindedAt: now })
          .where(and(eq(activityTask.id, task.id), isNull(activityTask.remindedAt), eq(activityTask.status, 'pending')))
          .returning({ id: activityTask.id });
        if (marked.length === 0) return;
        await tx
          .insert(notification)
          .values({
            id: uuidv7(now.getTime()),
            accountId: task.assigneeAccountId,
            category: content.category,
            title: content.title,
            body: content.body,
            refType: content.refType,
            refId: content.refId,
            dedupeKey: content.dedupeKey,
            createdAt: now,
          })
          .onConflictDoNothing();
        fired += 1;
      });
    }
    return fired;
  }

  private async dispatchPush(): Promise<number> {
    const now = this.deps.now();
    const pending = await this.deps.db
      .select()
      .from(notification)
      .where(and(eq(notification.pushState, 'pending'), gte(notification.createdAt, new Date(now.getTime() - 24 * 3_600_000))))
      .orderBy(asc(notification.createdAt))
      .limit(PUSH_BATCH);
    let sent = 0;
    for (const item of pending) {
      const devices = await this.deps.db
        .select({ id: pushDevice.id, token: pushDevice.token })
        .from(pushDevice)
        .innerJoin(account, eq(account.id, pushDevice.accountId))
        .where(
          and(
            eq(pushDevice.accountId, item.accountId),
            isNull(pushDevice.disabledAt),
            eq(account.status, 'active'),
          ),
        );
      if (devices.length === 0) {
        await this.deps.db.update(notification).set({ pushState: 'skipped' }).where(eq(notification.id, item.id));
        continue;
      }
      const message = pushMessageOf(item);
      let tickets: readonly { readonly status: PushTicketStatus; readonly id?: string }[];
      try {
        const raw = await this.deps.sender.send(
          devices.map((device) => ({ to: device.token, ...message, data: { refType: item.refType, refId: item.refId } })),
        );
        tickets = raw.map((ticket) => (typeof ticket === 'string' ? { status: ticket } : ticket));
      } catch (error) {
        this.deps.logger.warn({ err: error instanceof Error ? error.message : 'push_send_failed' }, 'push dispatch failed');
        const attempts = item.pushAttempts + 1;
        await this.deps.db
          .update(notification)
          .set({ pushAttempts: attempts, pushState: attempts >= MAX_PUSH_ATTEMPTS ? 'failed' : 'pending' })
          .where(eq(notification.id, item.id));
        continue;
      }
      const dead = devices.filter((_, index) => tickets[index]?.status === 'device_not_registered').map((device) => device.id);
      if (dead.length > 0) {
        await this.deps.db.update(pushDevice).set({ disabledAt: now }).where(inArray(pushDevice.id, dead));
      }
      const anyOk = tickets.some((ticket) => ticket.status === 'ok');
      const ticketIds = devices.flatMap((device, index) => {
        const ticket = tickets[index];
        return ticket?.status === 'ok' && ticket.id !== undefined ? [`${ticket.id}@${device.id}`] : [];
      });
      await this.deps.db
        .update(notification)
        .set({
          pushState: anyOk ? 'sent' : 'failed',
          pushedAt: anyOk ? now : null,
          pushTicketId: ticketIds.length > 0 ? ticketIds.join(',') : null,
          pushAttempts: sql`${notification.pushAttempts} + 1`,
        })
        .where(eq(notification.id, item.id));
      if (anyOk) sent += 1;
    }
    return sent;
  }
}
