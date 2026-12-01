// Module: PRICEVER-1 (owner rule 2026-12-01). A customer is bound to a price TABLE in Sankhya; the Force can pin ONE customer to an
// older VERSION of that table until a date. Force-only data: never written to Sankhya, never touched by the ERP mirror sync.
// No row = "Vigente" (the version Sankhya picks by validity).
import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { account } from './iam.js';

export const customerPriceVersion = pgTable(
  'customer_price_version',
  {
    /** Sankhya customer code (CODPARC), same key as the ERP mirrors. One choice per customer. */
    customerCode: integer('customer_code').primaryKey(),
    /** The chosen `erp_price_table_version.version_id` (mirror ids, not a foreign key: the mirror is rewritten by sync). */
    priceTableVersionId: integer('price_table_version_id').notNull(),
    /** Last day the choice applies (inclusive, Brasilia calendar day); after it the customer is back to the current version. */
    validUntil: date('valid_until', { mode: 'string' }).notNull(),
    /** Optimistic concurrency counter (`expectedVersion`). */
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedByAccountId: uuid('updated_by_account_id')
      .notNull()
      .references(() => account.id),
  },
  (t) => [
    check('customer_price_version_version_chk', sql`${t.version} >= 1`),
    // Serves: the sync read of the active exceptions (all customers with a choice not yet expired).
    index('customer_price_version_valid_until_idx').on(t.validUntil),
    index('customer_price_version_updated_by_idx').on(t.updatedByAccountId),
  ],
);
export type CustomerPriceVersionRow = typeof customerPriceVersion.$inferSelect;
