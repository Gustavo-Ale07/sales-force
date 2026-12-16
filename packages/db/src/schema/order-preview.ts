import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { account } from './iam.js';
import { salesOrder } from './orders.js';

/**
 * "Enviar para o cliente" (owner 2026-12-15): the link to read, as a PDF, a Force order still being assembled. No content is kept: the
 * document is built from the order each time the link is opened. The link is a bearer secret (only the SHA-256 of the token is stored),
 * expires in 7 days and works only while its creator still reaches the order.
 */
export const orderPreviewLink = pgTable(
  'order_preview_link',
  {
    id: uuid('id').primaryKey(),
    /** SHA-256 of the token, lower-case hex (64 chars). */
    tokenHash: text('token_hash').notNull(),
    /** A deleted draft takes its links with it. */
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    /** The customer the link was made for: the link stops opening if the order moves to another one. */
    customerCode: integer('customer_code').notNull(),
    createdByAccountId: uuid('created_by_account_id')
      .notNull()
      .references(() => account.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    check('order_preview_link_hash_chk', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check('order_preview_link_expiry_chk', sql`${t.expiresAt} > ${t.createdAt}`),
    uniqueIndex('order_preview_link_token_hash_uq').on(t.tokenHash),
    // Serves: the cascade from a deleted order.
    index('order_preview_link_order_idx').on(t.orderId),
  ],
);
