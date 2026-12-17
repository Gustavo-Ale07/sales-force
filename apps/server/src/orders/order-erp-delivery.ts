import { integrationOutbox, salesOrder, salesOrderItem, salesOrderSentItem } from '@salesforce/db';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from '../platform/ids.js';
import type { Executor, OrderRow } from './orders.repository.js';

/**
 * API side of the ERP delivery (SNK-7). The API never talks to Sankhya: it only writes the business record of
 * the delivery (`integration_outbox`) in the SAME transaction that moves the order to `queued`, and the worker
 * delivers it. Both functions run inside the caller's transaction on rows the caller has already locked.
 */

export const ORDER_DELIVERY_AGGREGATE = 'sales_order';
export const ORDER_DELIVERY_OPERATION = 'send_order';

/**
 * Queues an order: status `queued`, the order id becomes its ERP origin id (SNK-4, one id for the whole life of
 * the order), and one outbox row due now. Returns the updated order.
 */
export async function enqueueOrderDelivery(tx: Executor, order: OrderRow, at: Date): Promise<OrderRow> {
  const [row] = await tx
    .update(salesOrder)
    .set({ status: 'queued', externalOriginId: order.id, version: order.version + 1, updatedAt: at })
    .where(eq(salesOrder.id, order.id))
    .returning();
  if (row === undefined) throw new Error('Order vanished during an update inside its own transaction');
  await tx.insert(integrationOutbox).values({
    id: uuidv7(at.getTime()),
    aggregateType: ORDER_DELIVERY_AGGREGATE,
    aggregateId: order.id,
    operation: ORDER_DELIVERY_OPERATION,
    payload: {},
    originId: order.id,
    status: 'pending',
    nextAttemptAt: at,
    createdAt: at,
    updatedAt: at,
  });
  await snapshotSentItems(tx, order.id, at);
  return row;
}

/**
 * The items as sent, for "Dava para ter vendido mais": later ERP changes rewrite the order's items. A resend replaces the
 * snapshot, since nothing of a refused attempt reached the ERP.
 */
async function snapshotSentItems(tx: Executor, orderId: string, at: Date): Promise<void> {
  await tx.delete(salesOrderSentItem).where(eq(salesOrderSentItem.orderId, orderId));
  await tx.execute(sql`
    insert into ${salesOrderSentItem} (order_id, line_no, product_code, quantity, net_unit_price, sent_at)
    select order_id, line_no, product_code, quantity, round(coalesce(unit_list_price, 0) * (100 - discount_percent) / 100, 6), ${at.toISOString()}::timestamptz
    from ${salesOrderItem} where order_id = ${orderId}`);
}

/**
 * D-AA: the seller's "Reenviar" after a terminal failure. The SAME outbox row (same id and origin id, SNK-4) goes back
 * to `pending`; the worker asks the ERP by origin before any write, so no second note can be created. Only a row that
 * is `rejected` qualifies (never a dry run, never an ambiguous `unknown`). Returns null when there is nothing to resend.
 */
export async function requeueRejectedDelivery(tx: Executor, order: OrderRow, at: Date): Promise<OrderRow | null> {
  const [outbox] = await tx
    .select()
    .from(integrationOutbox)
    .where(
      and(
        eq(integrationOutbox.aggregateType, ORDER_DELIVERY_AGGREGATE),
        eq(integrationOutbox.aggregateId, order.id),
        eq(integrationOutbox.operation, ORDER_DELIVERY_OPERATION),
      ),
    )
    .orderBy(desc(integrationOutbox.createdAt))
    .limit(1)
    .for('update');
  if (outbox === undefined || outbox.status !== 'rejected' || outbox.originId === null) return null;
  // The manual decision to send again closes the previous verify-only window; the worker still looks the origin id up first.
  // With no note in the ERP, the header frozen by the refused attempt is dropped too: the seller may have corrected the order.
  const payload = order.erpNumber === null ? sql`${integrationOutbox.payload} - 'reconcileSince' - 'frozen'` : sql`${integrationOutbox.payload} - 'reconcileSince'`;
  await tx
    .update(integrationOutbox)
    .set({ status: 'pending', nextAttemptAt: at, lastStep: 'verifying_origin', lastErrorClass: null, lastErrorMessage: null, updatedAt: at, payload })
    .where(eq(integrationOutbox.id, outbox.id));
  const [row] = await tx
    .update(salesOrder)
    .set({ status: 'queued', version: order.version + 1, updatedAt: at })
    .where(eq(salesOrder.id, order.id))
    .returning();
  if (row !== undefined && order.erpNumber === null) await snapshotSentItems(tx, order.id, at);
  return row ?? null;
}

/** "Verificar agora": at most one request per order in this interval. */
export const VERIFY_NOW_INTERVAL_MS = 60_000;

export type VerifyDeliveryResult = { readonly kind: 'requested'; readonly outboxId: string } | { readonly kind: 'too_soon'; readonly retryAfterSeconds: number } | { readonly kind: 'nothing_to_verify' };

/**
 * "Verificar agora": an ambiguous (`unknown`) delivery is made due immediately on the SAME outbox row (same id and origin
 * id, SNK-4). Nothing is created and the status stays `unknown`: the worker asks the ERP by origin before any write, so no
 * second row and no second note can come out of it. Rate limited per order through `payload.lastVerifyRequestedAt`.
 */
export async function requestDeliveryVerification(tx: Executor, order: OrderRow, at: Date): Promise<VerifyDeliveryResult> {
  const [outbox] = await tx
    .select()
    .from(integrationOutbox)
    .where(
      and(
        eq(integrationOutbox.aggregateType, ORDER_DELIVERY_AGGREGATE),
        eq(integrationOutbox.aggregateId, order.id),
        eq(integrationOutbox.operation, ORDER_DELIVERY_OPERATION),
      ),
    )
    .orderBy(desc(integrationOutbox.createdAt))
    .limit(1)
    .for('update');
  if (outbox === undefined || outbox.status !== 'unknown' || outbox.originId === null) return { kind: 'nothing_to_verify' };
  const raw = (outbox.payload as { lastVerifyRequestedAt?: unknown } | null)?.lastVerifyRequestedAt;
  const last = typeof raw === 'string' ? new Date(raw).getTime() : Number.NaN;
  if (Number.isFinite(last) && at.getTime() - last < VERIFY_NOW_INTERVAL_MS) {
    return { kind: 'too_soon', retryAfterSeconds: Math.max(1, Math.ceil((VERIFY_NOW_INTERVAL_MS - (at.getTime() - last)) / 1000)) };
  }
  await tx
    .update(integrationOutbox)
    .set({
      nextAttemptAt: at,
      lastStep: 'verifying_origin',
      payload: sql`${integrationOutbox.payload} || ${JSON.stringify({ lastVerifyRequestedAt: at.toISOString() })}::jsonb`,
      updatedAt: at,
    })
    .where(eq(integrationOutbox.id, outbox.id));
  return { kind: 'requested', outboxId: outbox.id };
}

/**
 * D-Y: removes the delivery records of an order that is being deleted. Refuses (`busy`) when a delivery is still
 * live (pending, processing or unknown): a send may be queued, in flight or already in the ERP. Terminal rows
 * (rejected, with their dry-run records by cascade) are deleted with the order.
 */
export async function deleteOrderDeliveries(tx: Executor, orderId: string): Promise<'deleted' | 'busy'> {
  const live = await tx
    .select({ id: integrationOutbox.id })
    .from(integrationOutbox)
    .where(
      and(
        eq(integrationOutbox.aggregateType, ORDER_DELIVERY_AGGREGATE),
        eq(integrationOutbox.aggregateId, orderId),
        inArray(integrationOutbox.status, ['pending', 'processing', 'unknown']),
      ),
    )
    .limit(1);
  if (live.length > 0) return 'busy';
  await tx
    .delete(integrationOutbox)
    .where(and(eq(integrationOutbox.aggregateType, ORDER_DELIVERY_AGGREGATE), eq(integrationOutbox.aggregateId, orderId)));
  return 'deleted';
}
