import { orderEmailRequest, outboundEmail, syncState, type Database } from '@salesforce/db';
import { and, eq, lte, sql } from 'drizzle-orm';

/**
 * "Is e-mail on?". The worker is the only process with the `MAIL_*` settings, so it records it in one reserved `sync_state` row:
 * `last_success_at` = when sending was turned on, `null` = off. The API only reads it.
 *
 * Turning on never sends a backlog (owner 2026-12-16, "só envia o que nascer depois de ligado"): in the same transaction that writes
 * the marker, everything still waiting is closed as failed and never sent.
 */
export const MAIL_ACTIVATION_ENTITY = 'mail.activation';
/** Same idea for the automatic order e-mails, which have their own switch. */
export const ORDER_STATUS_ACTIVATION_ENTITY = 'mail.order_status_activation';
export const DISCARDED_BEFORE_ACTIVATION = 'discarded_before_activation';
export const ORDER_STATUS_DISABLED = 'order_status_disabled';

export async function readMailEnabled(db: Database): Promise<boolean> {
  const [row] = await db.select({ since: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, MAIL_ACTIVATION_ENTITY));
  return row !== undefined && row.since !== null;
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Writes one marker to match the configuration; true only on the off -> on transition. A restart is not a transition. */
async function turnMarker(tx: Tx, entity: string, enabled: boolean, now: Date): Promise<boolean> {
  await tx.insert(syncState).values({ entity, status: 'idle', lastAttemptAt: now }).onConflictDoNothing();
  const [row] = await tx.select({ since: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, entity)).for('update');
  if (!enabled) {
    await tx.update(syncState).set({ status: 'idle', lastSuccessAt: null, lastAttemptAt: now }).where(eq(syncState.entity, entity));
    return false;
  }
  if (row !== undefined && row.since !== null) return false;
  await tx.update(syncState).set({ status: 'succeeded', lastSuccessAt: now, lastAttemptAt: now }).where(eq(syncState.entity, entity));
  return true;
}

/** Writes the markers to match the worker's configuration; returns how many waiting e-mails an activation closed. */
export async function syncMailActivation(
  db: Database,
  enabled: { readonly mail: boolean; readonly orderStatus: boolean },
  now: Date,
): Promise<{ readonly discarded: number }> {
  return db.transaction(async (tx) => {
    let discarded = 0;
    if (await turnMarker(tx, MAIL_ACTIVATION_ENTITY, enabled.mail, now)) {
      const requested = await tx
        .update(orderEmailRequest)
        .set({ status: 'failed', recipient: sql`null`, lastErrorClass: DISCARDED_BEFORE_ACTIVATION })
        .where(and(eq(orderEmailRequest.status, 'pending'), lte(orderEmailRequest.createdAt, now)))
        .returning({ id: orderEmailRequest.id });
      discarded += requested.length;
    }
    if (await turnMarker(tx, ORDER_STATUS_ACTIVATION_ENTITY, enabled.mail && enabled.orderStatus, now)) {
      const queued = await tx
        .update(outboundEmail)
        .set({ status: 'failed', lastErrorClass: DISCARDED_BEFORE_ACTIVATION })
        .where(and(eq(outboundEmail.status, 'pending'), lte(outboundEmail.createdAt, now)))
        .returning({ id: outboundEmail.id });
      discarded += queued.length;
    }
    return { discarded };
  });
}
