import { Inject, Injectable } from '@nestjs/common';
import { account, customerPriceVersion, type CustomerPriceVersionRow, type Database } from '@salesforce/db';
import { and, eq, gte } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type PriceVersionExecutor = Database | Transaction;

export interface StoredPriceChoice extends CustomerPriceVersionRow {
  readonly updatedByName: string | null;
}

/** One customer's stored choice (or null). Shared by the API and the worker (which only reads). */
export async function findPriceChoice(db: PriceVersionExecutor, customerCode: number): Promise<CustomerPriceVersionRow | null> {
  const [row] = await db.select().from(customerPriceVersion).where(eq(customerPriceVersion.customerCode, customerCode)).limit(1);
  return row ?? null;
}

export type SaveOutcome =
  | { readonly kind: 'saved'; readonly row: CustomerPriceVersionRow }
  | { readonly kind: 'cleared' }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'conflict' };

/**
 * Persistence of `customer_price_version` (PRICEVER-1). Force-only data. Every change is a conditional statement guarded by the
 * version counter, so two managers cannot overwrite each other silently; the audit entry is written in the same transaction.
 */
@Injectable()
export class CustomerPriceVersionRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  find(customerCode: number): Promise<CustomerPriceVersionRow | null> {
    return findPriceChoice(this.db, customerCode);
  }

  async findWithAuthor(customerCode: number): Promise<StoredPriceChoice | null> {
    const [row] = await this.db
      .select({ choice: customerPriceVersion, updatedByName: account.displayName })
      .from(customerPriceVersion)
      .leftJoin(account, eq(account.id, customerPriceVersion.updatedByAccountId))
      .where(eq(customerPriceVersion.customerCode, customerCode))
      .limit(1);
    return row === undefined ? null : { ...row.choice, updatedByName: row.updatedByName };
  }

  /** Choices whose last day is `today` (Brasilia) or later; the caller applies the exact instant rule. */
  listNotExpired(today: string): Promise<CustomerPriceVersionRow[]> {
    return this.db.select().from(customerPriceVersion).where(gte(customerPriceVersion.validUntil, today));
  }

  /**
   * Chooses (`next` set) or clears (`next` null). `expectedVersion` null = "there must be no choice yet". A stale value is
   * `conflict`; clearing when nothing exists is `unchanged` (no audit).
   */
  async save(
    input: {
      readonly customerCode: number;
      readonly next: { readonly versionId: number; readonly validUntil: string } | null;
      readonly expectedVersion: number | null;
      readonly actorAccountId: string;
      readonly at: Date;
    },
    audit: (tx: Transaction, before: CustomerPriceVersionRow | null, after: CustomerPriceVersionRow | null) => Promise<void>,
  ): Promise<SaveOutcome> {
    return this.db.transaction(async (tx): Promise<SaveOutcome> => {
      const before = await findPriceChoice(tx, input.customerCode);
      if (input.next === null) {
        if (before === null) return input.expectedVersion === null ? { kind: 'unchanged' } : { kind: 'conflict' };
        if (input.expectedVersion !== before.version) return { kind: 'conflict' };
        const removed = await tx
          .delete(customerPriceVersion)
          .where(and(eq(customerPriceVersion.customerCode, input.customerCode), eq(customerPriceVersion.version, before.version)))
          .returning({ code: customerPriceVersion.customerCode });
        if (removed.length === 0) return { kind: 'conflict' };
        await audit(tx, before, null);
        return { kind: 'cleared' };
      }
      if (before === null) {
        if (input.expectedVersion !== null) return { kind: 'conflict' };
        const [created] = await tx
          .insert(customerPriceVersion)
          .values({
            customerCode: input.customerCode,
            priceTableVersionId: input.next.versionId,
            validUntil: input.next.validUntil,
            createdAt: input.at,
            updatedAt: input.at,
            updatedByAccountId: input.actorAccountId,
          })
          .onConflictDoNothing()
          .returning();
        if (created === undefined) return { kind: 'conflict' };
        await audit(tx, null, created);
        return { kind: 'saved', row: created };
      }
      if (input.expectedVersion !== before.version) return { kind: 'conflict' };
      const [updated] = await tx
        .update(customerPriceVersion)
        .set({
          priceTableVersionId: input.next.versionId,
          validUntil: input.next.validUntil,
          version: before.version + 1,
          updatedAt: input.at,
          updatedByAccountId: input.actorAccountId,
        })
        .where(and(eq(customerPriceVersion.customerCode, input.customerCode), eq(customerPriceVersion.version, before.version)))
        .returning();
      if (updated === undefined) return { kind: 'conflict' };
      await audit(tx, before, updated);
      return { kind: 'saved', row: updated };
    });
  }
}
