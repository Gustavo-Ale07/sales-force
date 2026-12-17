// Module: orders — Sales Force draft orders. Statuses beyond draft/cancelled exist as columns only:
// nothing sends an order to the ERP in this slice (SNK-4, SNK-5 unresolved).
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  index,
  boolean,
  integer,
  bigint,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from './_util.js';
import { account } from './iam.js';
import { installationConfigurationVersion } from './platform.js';

export const orderStatuses = [
  'draft',
  // Discount approval (ORD-2); `rejected` stays the ERP rejection.
  'awaiting_approval',
  'approved',
  'approval_rejected',
  'queued',
  'sent',
  'rejected',
  'unknown',
] as const;
export type OrderStatus = (typeof orderStatuses)[number];

/** Dataset an order was priced against. `legacy_dev` is also the column default: fail closed for writers that do not stamp it. */
export const datasetOrigins = ['legacy_dev', 'fake', 'sankhya'] as const;
export type DatasetOrigin = (typeof datasetOrigins)[number];

export const priceStates = ['priced', 'zero', 'none'] as const;
export type PriceState = (typeof priceStates)[number];

/**
 * Where the order's discounts stand against the discount authority (DISC-2), stamped by the server on every
 * draft write. `not_evaluated` is the column default: a row that predates the rule is never read as approved.
 */
export const discountAuthorityStatuses = ['not_evaluated', 'within_authority', 'needs_manager', 'needs_director', 'blocked'] as const;
export type DiscountAuthorityStatus = (typeof discountAuthorityStatuses)[number];

/** Who built the order: the seller in the Force, or the customer from a shared link (SHARE-1). Stored only in the Force, never sent to Sankhya. */
/** `erp` = the order was born in Sankhya (Vidya, typed there), mirrored read-only by the worker (owner ruling 2026-12-03); the Force never edits, confirms, deletes or resends it. */
export const orderOrigins = ['seller', 'customer_link', 'erp'] as const;
export type OrderOrigin = (typeof orderOrigins)[number];

export const salesOrder = pgTable(
  'sales_order',
  {
    id: uuid('id').primaryKey(),
    /** Human-facing sequential draft number (identity; not an id). */
    draftNumber: integer('draft_number').generatedAlwaysAsIdentity().notNull(),
    /** Customer code as mirrored (no FK: mirror rows are soft-deleted and owned by another module). */
    customerCode: integer('customer_code').notNull(),
    sellerCode: integer('seller_code'),
    createdByAccountId: uuid('created_by_account_id')
      .notNull()
      .references(() => account.id),
    status: text('status').notNull().default('draft'),
    negotiationTypeCode: integer('negotiation_type_code'),
    /** TOP the order carries (D-A): an eligible order TOP or the quotation TOP. Null on drafts saved before it existed. */
    topCode: integer('top_code'),
    /** ERP status as last read by the worker (P2): code and label are Vidya-compatible; null until the first read. */
    erpStatusCode: integer('erp_status_code'),
    erpStatusLabel: text('erp_status_label'),
    /** Invoice number once the ERP issued one (null before). */
    erpInvoiceNumber: bigint('erp_invoice_number', { mode: 'number' }),
    erpStatusCheckedAt: timestamp('erp_status_checked_at', { withTimezone: true }),
    /** ERP release (TSILIB) event codes as last read, ascending and comma-separated (e.g. "2,13,44"); null until read. D6b. */
    erpStatusDetail: text('erp_status_detail'),
    /** Quotation this order was duplicated from ("Duplicar como pedido"); traceability only, no state depends on it. */
    sourceOrderId: uuid('source_order_id'),
    /** Turned from a quotation into an order here: it keeps the quoted prices, so the send does not compare them with the table. */
    convertedFromQuote: boolean('converted_from_quote').notNull().default(false),
    /** Optional carrier chosen on the order (D-C); validated against the carrier mirror, no FK (mirror rows are soft-deleted). */
    carrierCode: integer('carrier_code'),
    /** Freight chosen on the order: CIF, FOB or SEM_FRETE (never a default). Null while the draft has none; required to send. */
    freightType: text('freight_type'),
    /** D-O: ERP "expedição" flag, stamped at creation from sales.expedicaoDefault; never a seller input. Born false. */
    /** Informational mark: the seller confirmed a discount above the product limit. Never gates anything server-side; absent = false. */
    discountAboveLimitAccepted: boolean('discount_above_limit_accepted').notNull().default(false),
    expedicao: boolean('expedicao').notNull().default(false),
    notes: text('notes'),
    /** SHARE-1: `customer_link` = created by the customer from a shared link (a draft owned by the seller who generated it). */
    origin: text('origin').notNull().default('seller'),
    /** The link that produced the order (null for a seller order); set only together with `origin = 'customer_link'`. */
    customerShareLinkId: uuid('customer_share_link_id').references((): AnyPgColumn => customerShareLink.id, { onDelete: 'set null' }),
    /** Estimate from list prices only (sum of priced lines); the ERP computes the final value. */
    estimatedTotal: numeric('estimated_total', { precision: 14, scale: 2 }).notNull().default('0'),
    /** IPI Sankhya stored on the note (adopted after an ERP-priced write or on an IPI-free TOP, owner rule 2026-12-01); null = the Force estimate applies. */
    erpIpiAmount: numeric('erp_ipi_amount', { precision: 14, scale: 2 }),
    /** Only on orders born in the ERP (read-only mirror): freight value and carrier name as the ERP has them. */
    erpFreightAmount: numeric('erp_freight_amount', { precision: 14, scale: 2 }),
    erpCarrierName: text('erp_carrier_name'),
    /** Company (TGFCAB.CODEMP) and load order (TGFCAB.ORDEMCARGA) of the note as the ERP last reported them; null = not read yet or none. Read-only mirror, never edited. */
    companyCode: integer('company_code'),
    loadOrder: integer('load_order'),
    /** Discount authority routing computed by the server from the stored lines and the saving account's role (DISC-2). */
    discountAuthority: text('discount_authority').notNull().default('not_evaluated'),
    /** Optimistic concurrency counter. */
    version: integer('version').notNull().default(1),
    /** Client-generated idempotency key for creation. */
    clientRequestId: uuid('client_request_id').notNull(),
    /** SHA-256 (hex) of the canonical create payload: a replay with the same id but another payload is a conflict. NULL only for rows that predate the column. */
    clientRequestHash: text('client_request_hash'),
    /** Unresolved integration point (SNK-5): never populated today. */
    externalOriginId: text('external_origin_id'),
    /** ERP order number (NUNOTA) once known; null until sent, immutable afterwards (SNK-7 S9). */
    erpNumber: bigint('erp_number', { mode: 'number' }),
    /** Set when the ERP order (erp_number) was confirmed missing in Sankhya: the row leaves client lists but is kept for audit. Null = present. */
    erpRemovedAt: timestamp('erp_removed_at', { withTimezone: true }),
    /** Consecutive confirmed-absent ERP readings; reset to 0 when the order is seen again. */
    erpMissingChecks: smallint('erp_missing_checks').notNull().default(0),
    configVersionId: uuid('config_version_id')
      .notNull()
      .references(() => installationConfigurationVersion.id),
    /** Server-stamped at creation, never client input, immutable (trigger). Only 'sankhya' can ever be sent to the ERP. */
    datasetOrigin: text('dataset_origin').notNull().default('legacy_dev'),
    /** ERP environment the dataset came from (dev, sandbox, homologation, production); NULL = unbound, never eligible. */
    erpEnvironment: text('erp_environment'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('sales_order_dataset_origin_chk', sql`${t.datasetOrigin} in (${inList(datasetOrigins)})`),
    check(
      'sales_order_erp_environment_chk',
      sql`${t.erpEnvironment} is null or (${t.erpEnvironment} <> '' and ${t.datasetOrigin} = 'sankhya')`,
    ),
    // Structural ERP gate: no ERP-side status (queued/sent/rejected/unknown) exists for an order that is not a bound Sankhya order.
    check(
      'sales_order_erp_eligibility_chk',
      sql`${t.status} not in ('queued', 'sent', 'rejected', 'unknown') or (${t.datasetOrigin} = 'sankhya' and ${t.erpEnvironment} is not null)`,
    ),
    check('sales_order_discount_authority_chk', sql`${t.discountAuthority} in (${inList(discountAuthorityStatuses)})`),
    check('sales_order_status_chk', sql`${t.status} in (${inList(orderStatuses)})`),
    // NUNOTA is an integer in Sankhya; the column is write-once (trigger sales_order_erp_number_immutable, migration 0016).
    check('sales_order_erp_number_chk', sql`${t.erpNumber} is null or (${t.erpNumber} > 0 and ${t.erpNumber} <= 2147483647)`),
    check('sales_order_estimated_total_chk', sql`${t.estimatedTotal} >= 0`),
    check('sales_order_version_chk', sql`${t.version} >= 1`),
    check('sales_order_origin_chk', sql`${t.origin} in (${inList(orderOrigins)})`),
    check('sales_order_origin_link_chk', sql`${t.origin} <> 'customer_link' or ${t.customerShareLinkId} is not null`),
    // Idempotent creation. Serves: POST /orders replay lookup.
    uniqueIndex('sales_order_client_request_id_uq').on(t.clientRequestId),
    // Multiple NULLs allowed; a non-null origin id can never be reused (SNK-4).
    uniqueIndex('sales_order_external_origin_id_uq').on(t.externalOriginId),
    // Serves: search by draft number.
    uniqueIndex('sales_order_draft_number_uq').on(t.draftNumber),
    // Serves: orders of a customer, newest first (customer detail, filter customerCode).
    index('sales_order_customer_updated_idx').on(t.customerCode, t.updatedAt.desc()),
    // Serves: the customer's order history by creation date (itens de sempre, recentOrdersWithItems). Expand-only (0089).
    index('sales_order_customer_created_idx').on(t.customerCode, t.createdAt.desc()),
    // Serves: orders list filtered by status, newest first.
    index('sales_order_status_updated_idx').on(t.status, t.updatedAt.desc()),
    // Serves: orders list scoped to a seller account, newest first.
    index('sales_order_created_by_updated_idx').on(t.createdByAccountId, t.updatedAt.desc()),
    // Serves: unfiltered orders list (manager/admin), newest first; dashboard recent orders.
    index('sales_order_updated_idx').on(t.updatedAt.desc()),
    // Serves: seller-scoped listing/dashboard by seller code.
    index('sales_order_seller_updated_idx').on(t.sellerCode, t.updatedAt.desc()),
    index('sales_order_config_version_id_idx').on(t.configVersionId),
  ],
);

export const salesOrderItem = pgTable(
  'sales_order_item',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    productCode: integer('product_code').notNull(),
    /** Snapshot of the description at the time of the draft. */
    productDescription: text('product_description').notNull(),
    unit: text('unit'),
    /** Quantity precision NEEDS VALIDATION (S2). */
    quantity: numeric('quantity', { precision: 14, scale: 4 }).notNull(),
    /** List price (not a transactional price). NULL exactly when price_state = 'none'. */
    unitListPrice: numeric('unit_list_price', { precision: 18, scale: 6 }),
    priceState: text('price_state').notNull(),
    priceTableCode: integer('price_table_code'),
    priceVersionId: integer('price_version_id'),
    /** Percentage discount on the list price (0 = none). Whether it needs approval is not stored here (P-10; R35/R36). */
    discountPercent: numeric('discount_percent', { precision: 5, scale: 2 }).notNull().default('0'),
    estimatedLineTotal: numeric('estimated_line_total', { precision: 14, scale: 2 }),
    /** Only on lines of orders born in the ERP: the ERP's IPI of the line. */
    erpIpiAmount: numeric('erp_ipi_amount', { precision: 14, scale: 2 }),
  },
  (t) => [
    check('sales_order_item_quantity_chk', sql`${t.quantity} > 0`),
    check('sales_order_item_line_no_chk', sql`${t.lineNo} > 0`),
    check('sales_order_item_price_state_chk', sql`${t.priceState} in (${inList(priceStates)})`),
    check(
      'sales_order_item_unit_list_price_chk',
      sql`${t.unitListPrice} is null or ${t.unitListPrice} >= 0`,
    ),
    // "no price" (none) is distinct from "zero price" (zero): the price value and state must agree.
    check(
      'sales_order_item_price_state_consistency_chk',
      sql`(${t.priceState} = 'none' and ${t.unitListPrice} is null and ${t.estimatedLineTotal} is null)
        or (${t.priceState} = 'zero' and ${t.unitListPrice} is not null and ${t.unitListPrice} = 0)
        or (${t.priceState} = 'priced' and ${t.unitListPrice} is not null and ${t.unitListPrice} > 0 and ${t.estimatedLineTotal} is not null)`,
    ),
    check('sales_order_item_discount_percent_chk', sql`${t.discountPercent} >= 0 and ${t.discountPercent} <= 99.99`),
    check(
      'sales_order_item_estimated_line_total_chk',
      sql`${t.estimatedLineTotal} is null or ${t.estimatedLineTotal} >= 0`,
    ),
    // Serves: load items of an order in line order; guarantees stable line numbers.
    uniqueIndex('sales_order_item_order_line_uq').on(t.orderId, t.lineNo),
    // Serves: "orders containing product X" lookups.
    index('sales_order_item_product_code_idx').on(t.productCode),
  ],
);

/** Approval levels a request can wait for (DISC-3: the seller level never needs an approver). */
export const approvalLevels = ['manager', 'director'] as const;
export type ApprovalLevel = (typeof approvalLevels)[number];

/** `invalidated` = the order was edited or discarded while the request was pending (ORD-1). */
export const approvalDecisions = ['pending', 'approved', 'rejected', 'invalidated'] as const;
export type ApprovalDecision = (typeof approvalDecisions)[number];

/** Stage codes of an order following Sankhya (mirrors the domain `OrderStageCode`; the worker only writes the ones read from Sankhya). */
export const orderErpStageCodes = [
  'received',
  'in_review',
  'financial_check',
  'in_dispatch',
  'in_invoicing',
  'invoiced',
  'quotation',
  'barred',
] as const;

/**
 * Last known Sankhya stage of an order already delivered (one row per order, written only by the worker). Stage and label
 * come from the domain classification of TGFCAB / TSILIB / TGFVAR facts; `updated_at` moves only when the content hash changes,
 * `checked_at` on every successful read, and the `last_error_*` columns hold the last failed read (the stage is kept). A
 * mirror of the ERP state, not business data of the Force: nothing here is ever edited by a user. (Order status following Sankhya.)
 */
export const salesOrderErpStage = pgTable(
  'sales_order_erp_stage',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    /** NUNOTA of the order note (equal to sales_order.erp_number). */
    nunota: bigint('nunota', { mode: 'number' }).notNull(),
    stage: text('stage').notNull(),
    label: text('label').notNull(),
    pendingSector: text('pending_sector'),
    /** NUMNOTA of the invoice, once invoiced. */
    invoiceNumber: bigint('invoice_number', { mode: 'number' }),
    contentHash: text('content_hash').notNull(),
    /**
     * Release level read from TSILIB (owner decision 2026-11-25): 'awaiting' (`awaitedLevel` = lowest SEQCASCATA of a pending EVENTO 44
     * line), 'none' (lines exist, none pending with a level) or 'not_confirmed' (no TSILIB line yet). Null = never read with this
     * version. Not part of `contentHash`: a level change never moves `updatedAt`.
     */
    releaseState: text('release_state'),
    awaitedLevel: integer('awaited_level'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
    lastErrorClass: text('last_error_class'),
    lastErrorCode: text('last_error_code'),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  },
  (t) => [
    check('sales_order_erp_stage_stage_chk', sql`${t.stage} in (${inList(orderErpStageCodes)})`),
    check('sales_order_erp_stage_release_chk', sql`(${t.releaseState} is null or ${t.releaseState} in ('awaiting', 'none', 'not_confirmed')) and ((${t.releaseState} = 'awaiting') = (${t.awaitedLevel} is not null)) and (${t.awaitedLevel} is null or ${t.awaitedLevel} >= 0)`),
    check('sales_order_erp_stage_error_chk', sql`(${t.lastErrorCode} is null) = (${t.lastErrorAt} is null)`),
    index('sales_order_erp_stage_due_idx').on(t.stage, t.checkedAt),
  ],
);
export type SalesOrderErpStageRow = typeof salesOrderErpStage.$inferSelect;
export type NewSalesOrderErpStageRow = typeof salesOrderErpStage.$inferInsert;

/**
 * Public tracking code of an order (`PLC-XXXXXX`, random, never derived from the order number). Created once, when the order
 * gets its Sankhya number (idempotent). The code is a bearer secret of the public tracking page: never logged, never audited.
 */
export const orderTracking = pgTable(
  'order_tracking',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('order_tracking_code_uq').on(t.code),
    check('order_tracking_code_chk', sql`${t.code} ~ '^PLC-[2-9A-HJKMNP-Z]{6}$'`),
  ],
);
export type OrderTrackingRow = typeof orderTracking.$inferSelect;

/** Stage a tracking event may record: the ERP stages plus the Force-side 'sent_to_force' (number received on delivery). */
export const orderStageEventStages = ['sent_to_force', ...orderErpStageCodes] as const;

/**
 * History of stage changes of an order (one row per order and stage, the first time it was reached; no back-fill of older
 * orders). Feeds the public tracking timeline only.
 */
export const orderStageEvent = pgTable(
  'order_stage_event',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    stage: text('stage').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('order_stage_event_order_stage_uq').on(t.orderId, t.stage),
    check('order_stage_event_stage_chk', sql`${t.stage} in (${inList(orderStageEventStages)})`),
  ],
);
export type OrderStageEventRow = typeof orderStageEvent.$inferSelect;

/**
 * Release queue ("Aguardando liberação", docs/implementation/release-queue.md): one row per pending Sankhya release line (TSILIB with
 * DHLIB null) and sector that must release it, mirrored by the worker from the same read as the order stage. The Force never
 * releases: a row leaves the table when Sankhya no longer lists the line as pending. Written only by the worker.
 * `requested_at` (TSILIB request time) stays null until its column is validated (spike 9.61); `first_seen_at` is when the Force first read the
 * line as pending; `notified_at` is the hook for a later notification (set by the notifier, never by this read).
 */
export const salesOrderReleasePending = pgTable(
  'sales_order_release_pending',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    nunota: bigint('nunota', { mode: 'number' }).notNull(),
    /** TSILIB.EVENTO. */
    event: integer('event').notNull(),
    /** TSILIB.SEQCASCATA; null when the line has none. */
    cascadeSequence: integer('cascade_sequence'),
    /** Sector name from the installation configuration (`erp.orderStage`). */
    sector: text('sector').notNull(),
    /** TSILIB.CODUSULIB: the Sankhya user the line is assigned to; null = not assigned / not read. */
    assignedUserCode: integer('assigned_user_code'),
    requestedAt: timestamp('requested_at', { withTimezone: true }),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
  },
  (t) => [
    // One row per line and sector; NULL cascade sequences compare equal. Serves: the per-order replace of a read.
    unique('sales_order_release_pending_line_uq').on(t.orderId, t.event, t.sector, t.cascadeSequence).nullsNotDistinct(),
    // Serves: the queue of one sector, and the count per sector.
    index('sales_order_release_pending_sector_idx').on(t.sector, t.firstSeenAt),
    // Serves: "assigned to me" filter.
    index('sales_order_release_pending_assignee_idx').on(t.assignedUserCode),
  ],
);
export type SalesOrderReleasePendingRow = typeof salesOrderReleasePending.$inferSelect;

/**
 * One discount approval request per submission of an order above its owner authority (DISC-2..6). Append-only history:
 * a decided or invalidated row is never reopened, a new submission creates a new row. At most one is pending per order.
 */
/**
 * Edit = delete and recreate (owner ruling 2026-11-27): the Force order keeps its id and origin id, but its Sankhya note is
 * replaced. One row per REPLACED note (the previous NUNOTA), written by the worker in the same transaction that clears or
 * replaces `sales_order.erp_number`. A row for (order, NUNOTA) is the only thing that lets the write-once trigger of
 * `erp_number` release that number. Never deleted except by the cascade of the order.
 */
export const salesOrderErpHistory = pgTable(
  'sales_order_erp_history',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    /** The NUNOTA that was deleted in Sankhya. */
    erpNumber: bigint('erp_number', { mode: 'number' }).notNull(),
    /** Who requested the edit. */
    editedByAccountId: uuid('edited_by_account_id').references(() => account.id),
    replacedAt: timestamp('replaced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    check('sales_order_erp_history_number_chk', sql`${t.erpNumber} > 0 and ${t.erpNumber} <= 2147483647`),
    uniqueIndex('sales_order_erp_history_order_number_uq').on(t.orderId, t.erpNumber),
    index('sales_order_erp_history_order_idx').on(t.orderId, t.replacedAt),
  ],
);
export type SalesOrderErpHistoryRow = typeof salesOrderErpHistory.$inferSelect;

export const salesOrderApproval = pgTable(
  'sales_order_approval',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrder.id, { onDelete: 'cascade' }),
    /** Version of the order the request was made for. */
    orderVersion: integer('order_version').notNull(),
    requestedLevel: text('requested_level').notNull(),
    requestedByAccountId: uuid('requested_by_account_id')
      .notNull()
      .references(() => account.id),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
    decision: text('decision').notNull().default('pending'),
    /** Who approved or rejected; NULL while pending and when invalidated. */
    decidedByAccountId: uuid('decided_by_account_id').references(() => account.id),
    /** When it was decided or invalidated; NULL while pending. */
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Mandatory on rejection, optional on approval. */
    comment: text('comment'),
  },
  (t) => [
    check('sales_order_approval_level_chk', sql`${t.requestedLevel} in (${inList(approvalLevels)})`),
    check('sales_order_approval_decision_chk', sql`${t.decision} in (${inList(approvalDecisions)})`),
    check(
      'sales_order_approval_shape_chk',
      sql`(${t.decision} = 'pending' and ${t.decidedAt} is null and ${t.decidedByAccountId} is null)
        or (${t.decision} in ('approved', 'rejected') and ${t.decidedAt} is not null and ${t.decidedByAccountId} is not null)
        or (${t.decision} = 'invalidated' and ${t.decidedAt} is not null and ${t.decidedByAccountId} is null)`,
    ),
    check('sales_order_approval_reject_comment_chk', sql`${t.decision} <> 'rejected' or coalesce(length(btrim(${t.comment})), 0) > 0`),
    check('sales_order_approval_comment_len_chk', sql`${t.comment} is null or length(${t.comment}) <= 500`),
    // Serves: the pending request of an order, and guarantees there is at most one.
    uniqueIndex('sales_order_approval_pending_uq').on(t.orderId).where(sql`${t.decision} = 'pending'`),
    // Serves: history of an order, newest first.
    index('sales_order_approval_order_idx').on(t.orderId, t.requestedAt.desc()),
    // Serves: the approval queue of a level (W-20), oldest request first.
    index('sales_order_approval_queue_idx').on(t.requestedLevel, t.decision, t.requestedAt),
  ],
);

/**
 * "Enviar para o cliente" (SHARE-1): one row per link a seller generated for a customer of the portfolio. Only the SHA-256 (hex)
 * of the 32-byte token is stored; the token is shown once at creation. A link is answered once (`used_at`, set in the same transaction
 * that creates the order), expires 7 days after creation and can be revoked. The state shown to the seller is derived from the
 * timestamps (generated, opened, answered, expired, revoked); nothing here carries personal data of the customer.
 */
export const customerShareLink = pgTable(
  'customer_share_link',
  {
    id: uuid('id').primaryKey(),
    /** SHA-256 of the token, lower-case hex (64 chars). */
    tokenHash: text('token_hash').notNull(),
    customerCode: integer('customer_code').notNull(),
    /** The seller account that generated the link: owner of the order the customer sends. */
    createdByAccountId: uuid('created_by_account_id')
      .notNull()
      .references(() => account.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** First time the customer page was read. */
    openedAt: timestamp('opened_at', { withTimezone: true }),
    /** When the customer sent the order (one send per link). */
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    /** The order the customer sent; null until sent (and after that order is deleted). */
    orderId: uuid('order_id').references(() => salesOrder.id, { onDelete: 'set null' }),
    /** "Itens de sempre": the page opens with the cart computed from the customer's last orders (computed on every read, never stored). Expand-only (0088). */
    prefillUsual: boolean('prefill_usual').notNull().default(false),
  },
  (t) => [
    check('customer_share_link_hash_chk', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check('customer_share_link_expiry_chk', sql`${t.expiresAt} > ${t.createdAt}`),
    check('customer_share_link_order_used_chk', sql`${t.orderId} is null or ${t.usedAt} is not null`),
    // Serves: public lookup by token hash (and guarantees a hash is never reused).
    uniqueIndex('customer_share_link_token_hash_uq').on(t.tokenHash),
    // Serves: links of a customer, newest first, and the active-link count (10 per customer).
    index('customer_share_link_customer_idx').on(t.customerCode, t.createdAt.desc()),
    // Serves: the order -> link lookup of the "Pedido do cliente" badge.
    index('customer_share_link_order_idx').on(t.orderId),
    index('customer_share_link_created_by_idx').on(t.createdByAccountId),
  ],
);
export type CustomerShareLinkRow = typeof customerShareLink.$inferSelect;
export type NewCustomerShareLinkRow = typeof customerShareLink.$inferInsert;
