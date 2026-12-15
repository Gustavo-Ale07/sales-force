import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { account } from './iam.js';

/**
 * "Enviar para o cliente" (owner 2026-12-15): the document of an order still being assembled, kept so the customer can open it
 * through a link. Nothing here is an order and nothing goes to the ERP. The link is a bearer secret: only the SHA-256 of the token is
 * stored; the link is read-only, expires (7 days) and shows only this document. The document is the domain allow-list of the order
 * document (never cost, margin or the customer's tax id), already validated by the contract when it was saved.
 */
export const orderPreviewLink = pgTable(
  'order_preview_link',
  {
    id: uuid('id').primaryKey(),
    /** SHA-256 of the token, lower-case hex (64 chars). */
    tokenHash: text('token_hash').notNull(),
    customerCode: integer('customer_code').notNull(),
    createdByAccountId: uuid('created_by_account_id')
      .notNull()
      .references(() => account.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Document model and the brand lines printed with it (JSON as validated by the contract). */
    document: jsonb('document').notNull(),
  },
  (t) => [
    check('order_preview_link_hash_chk', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check('order_preview_link_expiry_chk', sql`${t.expiresAt} > ${t.createdAt}`),
    uniqueIndex('order_preview_link_token_hash_uq').on(t.tokenHash),
    // Serves: the clean-up of expired links.
    index('order_preview_link_expires_idx').on(t.expiresAt),
  ],
);
