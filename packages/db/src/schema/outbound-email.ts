// Module: mail (customer e-mails about an order). A queue of "send this e-mail for this order"; NO content is stored: the worker builds
// the message from the database at send time. One row per (kind, order): the dedupe key makes the enqueue idempotent and, with the
// atomic pending -> sending transition, makes a second send of the same e-mail impossible by construction.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { inList } from './_util.js';
import { account } from './iam.js';
import { salesOrder } from './orders.js';

export const outboundEmailKinds = ['order_received', 'order_confirmed', 'order_invoiced'] as const;
export const outboundEmailStatuses = ['pending', 'sending', 'sent', 'skipped_no_recipient', 'failed'] as const;

export const outboundEmail = pgTable(
  'outbound_email',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    /** `<kind>:<orderId>`: one e-mail of each kind per order. */
    dedupeKey: text('dedupe_key').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull(),
    /** When the row went to `sending`: a stale `sending` row is a crash between the send and the record (never resent). */
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Short classified label (`transient`, `permanent`, `unknown`...); never a message, an address or content. */
    lastErrorClass: text('last_error_class'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('outbound_email_dedupe_key_uq').on(t.dedupeKey),
    // Serves: the dispatcher's claim of due rows (`status in (pending, sending)` ordered by next_attempt_at).
    index('outbound_email_due_idx').on(t.nextAttemptAt).where(sql`${t.status} in ('pending', 'sending')`),
    index('outbound_email_order_id_idx').on(t.orderId),
    check('outbound_email_kind_chk', sql`${t.kind} in (${inList(outboundEmailKinds)})`),
    check('outbound_email_status_chk', sql`${t.status} in (${inList(outboundEmailStatuses)})`),
  ],
);
export type OutboundEmailRow = typeof outboundEmail.$inferSelect;

export const orderEmailRequestStatuses = ['pending', 'sending', 'sent', 'failed'] as const;

/**
 * 'Enviar para o cliente' by e-mail (owner 2026-12-16): one row per request of a person to send the PDF of an order to an address. No
 * content is stored; the worker builds the document at send time, after checking the requester still reaches the order. The address
 * is personal data: it exists only while the request is open (cleared on `sent` and `failed`) and is never logged or audited.
 */
export const orderEmailRequest = pgTable(
  'order_email_request',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    /** The customer at the time of the request: not sent if the order moved to another one. */
    customerCode: integer('customer_code').notNull(),
    recipient: text('recipient'),
    requestedByAccountId: uuid('requested_by_account_id')
      .notNull()
      .references(() => account.id),
    status: text('status').notNull().default('pending'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    lastErrorClass: text('last_error_class'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    check('order_email_request_status_chk', sql`${t.status} in (${inList(orderEmailRequestStatuses)})`),
    check('order_email_request_recipient_chk', sql`(${t.status} in ('pending', 'sending')) = (${t.recipient} is not null)`),
    // Serves: the dispatcher's claim of pending rows (oldest first) and the sweep of stale `sending` rows.
    index('order_email_request_open_idx').on(t.createdAt).where(sql`${t.status} in ('pending', 'sending')`),
    index('order_email_request_order_idx').on(t.orderId),
  ],
);
export type OrderEmailRequestRow = typeof orderEmailRequest.$inferSelect;
