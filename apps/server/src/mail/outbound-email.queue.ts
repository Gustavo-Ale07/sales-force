import { outboundEmail, salesOrder, type Database } from '@salesforce/db';
import { eq } from 'drizzle-orm';
import { uuidv7 } from '../platform/ids.js';

export type OutboundEmailKind = 'order_received' | 'order_confirmed' | 'order_invoiced';

/** What enqueueing needs from a database handle or an open transaction (the API and the worker share it). */
export type MailQueueExecutor = Pick<Database, 'select' | 'insert'>;

export function emailDedupeKey(kind: OutboundEmailKind, orderId: string): string {
  return `${kind}:${orderId}`;
}

/**
 * Enqueues the e-mail of `kind` for an order, once: the unique dedupe key turns every repeat into a no-op. No content is stored: the
 * worker builds the message at send time. Orders born in Sankhya (`origin = 'erp'`) never get e-mail. Call it inside the transaction
 * of the event that causes the e-mail, so the e-mail exists if and only if the event does. Returns whether a row was created.
 */
export async function enqueueOrderEmail(executor: MailQueueExecutor, kind: OutboundEmailKind, orderId: string, now: Date): Promise<boolean> {
  const [order] = await executor.select({ origin: salesOrder.origin }).from(salesOrder).where(eq(salesOrder.id, orderId));
  if (order === undefined || order.origin === 'erp') return false;
  const created = await executor
    .insert(outboundEmail)
    .values({ id: uuidv7(now.getTime()), kind, orderId, dedupeKey: emailDedupeKey(kind, orderId), status: 'pending', attempts: 0, nextAttemptAt: now, createdAt: now })
    .onConflictDoNothing()
    .returning({ id: outboundEmail.id });
  return created.length > 0;
}
