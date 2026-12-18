import { sql } from 'drizzle-orm';
import { boolean, date, integer, numeric, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { account } from './iam.js';
import { salesOrder } from './orders.js';

/** Who may see the owner view ("Visão do dono"): a permission per person, apart from the role, granted by an administrator. */
export const ownerViewAccess = pgTable('owner_view_access', {
  accountId: uuid('account_id')
    .primaryKey()
    .references(() => account.id),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull(),
  grantedBy: uuid('granted_by')
    .notNull()
    .references(() => account.id),
  /** The person's own choice of the 7h summary. */
  digestEnabled: boolean('digest_enabled').notNull().default(true),
  /** Day of the last summary sent, so a retried job does not send it twice. */
  digestSentOn: date('digest_sent_on', { mode: 'string' }),
  /** Where this person's summary is e-mailed, registered with the permission. Personal data: never logged or audited. */
  email: text('email'),
  emailSentOn: date('email_sent_on', { mode: 'string' }),
});

/**
 * Further addresses of the 7h summary. With an account: another address of a person with the owner view. Without: a person who
 * only receives the e-mail (no account in the Force, no access to the screen). One row per address. Personal data: never logged
 * or audited.
 */
export const ownerDigestAddress = pgTable('owner_digest_address', {
  address: text('address').primaryKey(),
  accountId: uuid('account_id').references(() => account.id),
  /** Day of the last e-mail sent to this address. */
  sentOn: date('sent_on', { mode: 'string' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => account.id),
});

/** The items of an order as first sent to the ERP, kept because later ERP changes rewrite the order's items. */
export const salesOrderSentItem = pgTable(
  'sales_order_sent_item',
  {
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    productCode: integer('product_code').notNull(),
    quantity: numeric('quantity', { precision: 14, scale: 4 }).notNull(),
    netUnitPrice: numeric('net_unit_price', { precision: 18, scale: 6 }).notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ name: 'sales_order_sent_item_pk', columns: [t.orderId, t.lineNo] })],
);

export const erpOwnerStock = pgTable('erp_owner_stock', {
  productCode: integer('product_code').primaryKey(),
  onHand: numeric('on_hand', { precision: 18, scale: 4 }).notNull(),
  reserved: numeric('reserved', { precision: 18, scale: 4 }).notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

export const erpOwnerSoldProduct = pgTable('erp_owner_sold_product', {
  productCode: integer('product_code').primaryKey(),
  quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
  amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

/** Products taken off orders that were later invoiced (`TGFITE_EXC`, last removal of each product per order). */
export const erpOwnerExcludedItem = pgTable(
  'erp_owner_excluded_item',
  {
    nunota: integer('nunota').notNull(),
    productCode: integer('product_code').notNull(),
    invoiceDay: date('invoice_day').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ name: 'erp_owner_excluded_item_pk', columns: [t.nunota, t.productCode] })],
);

export const erpOwnerOrderLine = pgTable(
  'erp_owner_order_line',
  {
    nunota: integer('nunota').notNull(),
    sequence: integer('sequence').notNull(),
    productCode: integer('product_code').notNull(),
    invoiceDay: date('invoice_day', { mode: 'string' }).notNull(),
    orderedQuantity: numeric('ordered_quantity', { precision: 18, scale: 4 }).notNull(),
    deliveredQuantity: numeric('delivered_quantity', { precision: 18, scale: 4 }).notNull(),
    unitNet: numeric('unit_net', { precision: 18, scale: 6 }).notNull(),
    closed: boolean('closed').notNull().default(sql`false`),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  // Serves: the month's cut items and the comparison with the order sent by the Force (by order number).
  (t) => [primaryKey({ name: 'erp_owner_order_line_pk', columns: [t.nunota, t.sequence] })],
);
