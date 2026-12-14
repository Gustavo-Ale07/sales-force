import { randomInt } from 'node:crypto';
import { orderStageEvent, orderStageEventStages, orderTracking, type Database } from '@salesforce/db';
import { generateTrackingCode } from '@salesforce/domain';
import { eq } from 'drizzle-orm';
import { uuidv7 } from '../platform/ids.js';

/** What the helpers need from a database handle or an open transaction (the worker and the API share them). */
export type TrackingExecutor = Pick<Database, 'select' | 'insert'>;

const MAX_ATTEMPTS = 8;

/**
 * The public tracking code of an order, created once and idempotently (`PLC-XXXXXX`, CSPRNG, never derived from the order number).
 * A collision on the unique code silently inserts nothing (no abort of an enclosing transaction) and is retried with a new
 * code. The code is a bearer secret: this function never logs it, and callers must never log or audit it.
 *
 * Called when the order gets its number in Sankhya (the worker), and by whoever needs the code for a message (e-mail).
 */
export async function ensureTrackingCode(
  executor: TrackingExecutor,
  orderId: string,
  now: Date,
  random: (exclusiveMax: number) => number = randomInt,
): Promise<string> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const [existing] = await executor.select({ code: orderTracking.code }).from(orderTracking).where(eq(orderTracking.orderId, orderId));
    if (existing !== undefined) return existing.code;
    // No conflict target: a lost race for the order AND a code collision both insert nothing; the next read tells which.
    await executor.insert(orderTracking).values({ orderId, code: generateTrackingCode(random), createdAt: now }).onConflictDoNothing();
  }
  const [last] = await executor.select({ code: orderTracking.code }).from(orderTracking).where(eq(orderTracking.orderId, orderId));
  if (last !== undefined) return last.code;
  throw new Error('could not allocate a tracking code');
}

/** Records the first time an order reached a stage (idempotent; stages the public history does not know are ignored). */
export async function recordStageEvent(executor: TrackingExecutor, orderId: string, stage: string, at: Date): Promise<void> {
  if (!(orderStageEventStages as readonly string[]).includes(stage)) return;
  await executor
    .insert(orderStageEvent)
    .values({ id: uuidv7(at.getTime()), orderId, stage, occurredAt: at })
    .onConflictDoNothing();
}
