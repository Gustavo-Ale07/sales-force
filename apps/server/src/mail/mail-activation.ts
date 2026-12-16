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
export const DISCARDED_BEFORE_ACTIVATION = 'discarded_before_activation';

export async function readMailEnabled(db: Database): Promise<boolean> {
  const [row] = await db.select({ since: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, MAIL_ACTIVATION_ENTITY));
  return row !== undefined && row.since !== null;
}

/** Writes the marker to match the worker's configuration; returns how many waiting e-mails the activation closed. */
export async function syncMailActivation(db: Database, enabled: boolean, now: Date): Promise<{ readonly discarded: number }> {
  return db.transaction(async (tx) => {
    await tx.insert(syncState).values({ entity: MAIL_ACTIVATION_ENTITY, status: 'idle', lastAttemptAt: now }).onConflictDoNothing();
    const [row] = await tx
      .select({ since: syncState.lastSuccessAt })
      .from(syncState)
      .where(eq(syncState.entity, MAIL_ACTIVATION_ENTITY))
      .for('update');
    if (!enabled) {
      await tx.update(syncState).set({ status: 'idle', lastSuccessAt: null, lastAttemptAt: now }).where(eq(syncState.entity, MAIL_ACTIVATION_ENTITY));
      return { discarded: 0 };
    }
    // Already on: a restart discards nothing.
    if (row !== undefined && row.since !== null) return { discarded: 0 };
    await tx.update(syncState).set({ status: 'succeeded', lastSuccessAt: now, lastAttemptAt: now }).where(eq(syncState.entity, MAIL_ACTIVATION_ENTITY));
    const queued = await tx
      .update(outboundEmail)
      .set({ status: 'failed', lastErrorClass: DISCARDED_BEFORE_ACTIVATION })
      .where(and(eq(outboundEmail.status, 'pending'), lte(outboundEmail.createdAt, now)))
      .returning({ id: outboundEmail.id });
    const requested = await tx
      .update(orderEmailRequest)
      .set({ status: 'failed', recipient: sql`null`, lastErrorClass: DISCARDED_BEFORE_ACTIVATION })
      .where(and(eq(orderEmailRequest.status, 'pending'), lte(orderEmailRequest.createdAt, now)))
      .returning({ id: orderEmailRequest.id });
    return { discarded: queued.length + requested.length };
  });
}
