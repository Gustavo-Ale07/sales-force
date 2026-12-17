// Module: mirror — local read model of Sankhya data (Sankhya is the system of record, P-02).
//
// Conventions for every mirror table:
//  - keyed by the natural (source) key; no Sankhya-specific table/column names appear here;
//  - `content_hash`: hash of the mapped content; upserts run only when it differs;
//  - `source_changed_at`: change timestamp reported by the source, when available;
//  - `synced_at`: last time the row was confirmed by a sync run;
//  - `deleted_at`: soft delete, set by reconciliation only.
//  - No FKs between mirror tables: a sync may deliver rows in any order and the source can
//    reference codes that are absent from a snapshot; consumers treat a missing referent as unknown.
//  - NO cost, margin or commission columns exist (P-20).
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

const mirrorColumns = () => ({
  contentHash: text('content_hash').notNull(),
  sourceChangedAt: timestamp('source_changed_at', { withTimezone: true }),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const erpSeller = pgTable(
  'erp_seller',
  {
    code: integer('code').primaryKey(),
    name: text('name').notNull(),
    active: boolean('active').notNull(),
    /** Raw source seller-type code (not reliable to identify sellers, F-37). */
    typeCode: text('type_code'),
    /** TGFVEN.DESCMAX: the seller's general discount ceiling in percent; null = none registered in the ERP. */
    maxDiscountPercent: numeric('max_discount_percent', { precision: 7, scale: 4 }),
    ...mirrorColumns(),
  },
  (t) => [
    // Serves: seller filter/list (active sellers ordered by name).
    index('erp_seller_active_name_idx').on(t.active, t.name).where(sql`${t.deletedAt} is null`),
  ],
);

/** Cities of the ERP address registry (D-AR address): code, name, two-letter UF and the optional fiscal (IBGE) code. Code 0 ("none") is never mirrored. */
export const erpCity = pgTable(
  'erp_city',
  {
    code: integer('code').primaryKey(),
    name: text('name').notNull(),
    uf: text('uf').notNull(),
    ibge: text('ibge'),
    ...mirrorColumns(),
  },
  (t) => [
    // Serves: the city picker (live cities ordered by name) and the registration check that a city code exists.
    index('erp_city_name_idx').on(t.name).where(sql`${t.deletedAt} is null`),
  ],
);

/** Neighborhoods of the ERP address registry. Not linked to a city in the source. Code 0 is never mirrored. */
export const erpNeighborhood = pgTable('erp_neighborhood', {
  code: integer('code').primaryKey(),
  name: text('name').notNull(),
  ...mirrorColumns(),
});

/** Streets (logradouros) of the ERP address registry; `kind` is the free-text street type. Code 0 is never mirrored. */
export const erpStreet = pgTable('erp_street', {
  code: integer('code').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind'),
  ...mirrorColumns(),
});

/**
 * Postal codes (CEP) of the ERP registry (TSICEP) with the city, neighborhood and street each one points to (0 = none).
 * `cep` is the 8-digit code as an integer (the mirror keys are integers); the lookup restores the leading zeros.
 */
export const erpPostalCode = pgTable('erp_postal_code', {
  cep: integer('cep').primaryKey(),
  cityCode: integer('city_code').notNull(),
  neighborhoodCode: integer('neighborhood_code').notNull(),
  streetCode: integer('street_code').notNull(),
  ...mirrorColumns(),
});

/**
 * AD_FORCECFG: installation parameters the manager registers INSIDE the ERP (days without sync, default price table). The Force
 * only mirrors them, read-only; null = not filled in (the domain default applies). No cost or margin (P-20).
 */
export const erpForceConfig = pgTable('erp_force_config', {
  id: integer('id').primaryKey(),
  daysWithoutSync: integer('days_without_sync'),
  defaultPriceTableCode: integer('default_price_table_code'),
  ...mirrorColumns(),
});

/**
 * AD_FORCELIMDESC: per-seller discount rules registered inside the ERP (product row or group row; a seller's general ceiling is
 * TGFVEN.DESCMAX, mirrored on erp_seller). Read-only mirror keyed by (config_id, seq). Not a foreign key: the mirrors load independently.
 */
export const erpForceDiscountLimit = pgTable(
  'erp_force_discount_limit',
  {
    configId: integer('config_id').notNull(),
    seq: integer('seq').notNull(),
    sellerCode: integer('seller_code').notNull(),
    groupCode: integer('group_code'),
    productCode: integer('product_code'),
    percent: numeric('percent', { precision: 7, scale: 4 }).notNull(),
    ...mirrorColumns(),
  },
  (t) => [
    primaryKey({ name: 'erp_force_discount_limit_pk', columns: [t.configId, t.seq] }),
    check('erp_force_discount_limit_target_chk', sql`${t.productCode} is not null or ${t.groupCode} is not null`),
    check('erp_force_discount_limit_percent_chk', sql`${t.percent} >= 0 and ${t.percent} <= 100`),
    // Serves: the seller's own rules (sync bundle and order revalidation), live rows only.
    index('erp_force_discount_limit_seller_idx').on(t.sellerCode).where(sql`${t.deletedAt} is null`),
  ],
);

/** Carriers (partners flagged as carrier in the ERP): code, display name and active flag only (D-C). */
export const erpCarrier = pgTable('erp_carrier', {
  code: integer('code').primaryKey(),
  name: text('name').notNull(),
  active: boolean('active').notNull(),
  ...mirrorColumns(),
});

/**
 * Product group hierarchy (TGFGRU): code, name, parent, degree (1 = top level), the analytic flag (the group itself holds
 * products) and the active flag. `parent_code` is null for a top-level group; the hierarchy is read by `parent_code`, never by
 * code prefix. Group 0 ("sem grupo") is never mirrored. Complete snapshot every run. Feeds the Grupo > Subgrupo > Linha filter.
 */
export const erpProductGroup = pgTable(
  'erp_product_group',
  {
    code: integer('code').primaryKey(),
    name: text('name').notNull(),
    parentCode: integer('parent_code'),
    degree: integer('degree').notNull(),
    analytic: boolean('analytic').notNull(),
    active: boolean('active').notNull(),
    ...mirrorColumns(),
  },
  (t) => [
    // Serves: children of a group (cascading filter) and the top level (parent_code is null).
    index('erp_product_group_parent_idx').on(t.parentCode).where(sql`${t.deletedAt} is null`),
  ],
);

/**
 * IPI rates (TGFIPI): code, description, rate in percent and the tariff (pauta) flag. Used for the display ESTIMATE of the
 * IPI only (D-D); the ERP calculates the real value. Replaced in full on every run (a handful of rows).
 */
export const erpIpiRate = pgTable('erp_ipi_rate', {
  code: integer('code').primaryKey(),
  description: text('description').notNull(),
  percentual: numeric('percentual', { precision: 9, scale: 4 }).notNull(),
  byTariff: boolean('by_tariff').notNull(),
  /** The ERP code has no rate (exempt / not taxed): `percentual` is 0.00 and is not a real 0% (H1). */
  rateMissing: boolean('rate_missing').default(false).notNull(),
  ...mirrorColumns(),
});

/**
 * Open receivable titles (read-only financial information, D-I). Complete snapshot every run: a settled title is absent from the
 * next snapshot and is soft-deleted by reconciliation. `amount` is the title value, `paid_amount` what was already settled.
 * Not a foreign key to the customer: the mirrors load independently.
 */
export const erpOpenTitle = pgTable(
  'erp_open_title',
  {
    nufin: integer('nufin').primaryKey(),
    customerCode: integer('customer_code').notNull(),
    companyCode: integer('company_code'),
    documentNumber: integer('document_number'),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    paidAmount: numeric('paid_amount', { precision: 14, scale: 2 }).notNull(),
    ...mirrorColumns(),
  },
  (t) => [
    check('erp_open_title_amounts_chk', sql`${t.amount} >= 0 and ${t.paidAmount} >= 0`),
    // Serves: per-customer title list ordered by due date and the per-customer summary, live rows only.
    index('erp_open_title_customer_due_idx').on(t.customerCode, t.dueDate).where(sql`${t.deletedAt} is null`),
  ],
);

/**
 * Sales history, monthly buckets (stage D block 1): sum of the ERP note value per customer x seller x month x TOP over a rolling
 * window. Which TOPs are sales and which are returns is installation configuration; the worker classifies the TOP when it writes the
 * snapshot (`top_kind`), so readers need no TOP configuration and cannot drift from the worker. `seller_code` 0 = the note has no seller. `month` is the first day of the calendar month.
 *
 * Unlike the entity mirrors this table is an ATOMIC SNAPSHOT REPLACEMENT: each successful run deletes every row and inserts the
 * freshly read window in ONE transaction (rows that left the window disappear; a failed run changes nothing). So it carries no
 * content hash and no soft delete. Not a foreign key to customer/seller: the mirrors load independently. No cost or margin column
 * (P-20); not part of the mobile sync.
 */
// Read-only mirror of the ERP seller goals (RF-GOL-1): one row per seller and month, replaced as a whole snapshot. No cost, margin or commission (P-20).
export const erpSellerGoal = pgTable(
  'erp_seller_goal',
  {
    sellerCode: integer('seller_code').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    revenueTarget: numeric('revenue_target', { precision: 14, scale: 2 }).notNull(),
    quantityTarget: numeric('quantity_target', { precision: 18, scale: 6 }).notNull(),
    // `general` = the line without a product, `products` = the sum of the per-product lines; the domain picks one, never both (RF-GOL-1).
    goalScope: text('goal_scope').notNull().default('products'),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_seller_goal_pk', columns: [t.sellerCode, t.month, t.goalScope] }),
    check('erp_seller_goal_scope_chk', sql`${t.goalScope} in ('general', 'products')`),
    check('erp_seller_goal_values_chk', sql`${t.revenueTarget} >= 0 and ${t.quantityTarget} >= 0 and extract(day from ${t.month}) = 1`),
    // Serves: the month read of every goals request (month, then seller scope).
    index('erp_seller_goal_month_idx').on(t.month),
  ],
);

// Read-only mirror of the billed mobility orders (goal positivation): one row per customer, order and billing month, replaced as a whole snapshot. No value, cost or margin (P-20).
export const erpPositivationOrder = pgTable(
  'erp_positivation_order',
  {
    customerCode: integer('customer_code').notNull(),
    sellerCode: integer('seller_code').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    orderNumber: integer('order_number').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_positivation_order_pk', columns: [t.customerCode, t.orderNumber, t.month] }),
    check('erp_positivation_order_month_chk', sql`extract(day from ${t.month}) = 1`),
    // Serves: the month read of every goals request.
    index('erp_positivation_order_month_idx').on(t.month),
  ],
);

// Read-only mirror of the month's sale-order totals (goal REALIZED, owner ruling 2026-12-02): one row per seller and negotiation month,
// replaced as a whole snapshot. Orders of the configured TOPs that keep ERP mobility, billed or not, not cancelled. No cost or margin (P-20).
export const erpSaleOrderTotal = pgTable(
  'erp_sale_order_total',
  {
    sellerCode: integer('seller_code').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    orderCount: integer('order_count').notNull(),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_sale_order_total_pk', columns: [t.sellerCode, t.month] }),
    check('erp_sale_order_total_values_chk', sql`${t.orderCount} >= 0 and ${t.totalAmount} >= 0 and extract(day from ${t.month}) = 1`),
    // Serves: the month read of every goals request.
    index('erp_sale_order_total_month_idx').on(t.month),
  ],
);

export const erpSalesHistoryMonthly = pgTable(
  'erp_sales_history_monthly',
  {
    customerCode: integer('customer_code').notNull(),
    sellerCode: integer('seller_code').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    topCode: integer('top_code').notNull(),
    topKind: text('top_kind').notNull(),
    noteCount: integer('note_count').notNull(),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_sales_history_monthly_pk', columns: [t.customerCode, t.sellerCode, t.month, t.topCode] }),
    check('erp_sales_history_monthly_values_chk', sql`${t.topKind} in ('sale', 'return') and ${t.noteCount} >= 0 and ${t.totalAmount} >= 0 and extract(day from ${t.month}) = 1`),
    // Serves: per-seller monthly summary and the seller scope filter of every sales-history read (seller_code in (...), month range).
    index('erp_sales_history_monthly_seller_month_idx').on(t.sellerCode, t.month),
    // Serves: period reads for an unrestricted scope (month range across all sellers).
    index('erp_sales_history_monthly_month_idx').on(t.month),
  ],
);

/**
 * Sales history, customer x product buckets (stage D block 1): item quantity and net value (gross minus discount) per customer x
 * product x TOP over the same rolling window, plus the latest sale date of the bucket. Same atomic snapshot replacement as
 * `erp_sales_history_monthly` (no content hash, no soft delete). `quantity` is an aggregate sum, deliberately wider than a line
 * quantity so that one over-scaled sum can never reject a whole snapshot. No cost or margin column (P-20); not part of the mobile sync.
 */
export const erpSalesHistoryCustomerProduct = pgTable(
  'erp_sales_history_customer_product',
  {
    customerCode: integer('customer_code').notNull(),
    productCode: integer('product_code').notNull(),
    topCode: integer('top_code').notNull(),
    topKind: text('top_kind').notNull(),
    noteCount: integer('note_count').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 6 }).notNull(),
    netAmount: numeric('net_amount', { precision: 14, scale: 2 }).notNull(),
    lastSaleDate: date('last_sale_date', { mode: 'string' }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    // The key's leading column serves: everything one customer bought (the per-customer history read).
    primaryKey({ name: 'erp_sales_history_customer_product_pk', columns: [t.customerCode, t.productCode, t.topCode] }),
    check('erp_sales_history_customer_product_values_chk', sql`${t.topKind} in ('sale', 'return') and ${t.noteCount} >= 0 and ${t.quantity} >= 0 and ${t.netAmount} >= 0`),
  ],
);

/**
 * Official ERP user -> seller relation (TSIUSU.CODUSU / CODVEND), the ONLY user data mirrored: no name, e-mail, credential or
 * permission column exists. Read by the identity module to provision and reconcile seller accounts; never exposed by an endpoint.
 */
export const erpDirectoryUser = pgTable(
  'erp_directory_user',
  {
    code: integer('code').primaryKey(),
    /** `null` = the ERP user has no seller. */
    sellerCode: integer('seller_code'),
    /** TSIUSU.CODGRUPO; `null` = none/unknown. Decides the manager role at login. */
    groupCode: integer('group_code'),
    ...mirrorColumns(),
  },
  (t) => [
    // Serves: "which ERP users claim seller X" (ambiguity check at provisioning and reconciliation).
    index('erp_directory_user_seller_code_idx').on(t.sellerCode).where(sql`${t.deletedAt} is null`),
  ],
);

export const erpCustomer = pgTable(
  'erp_customer',
  {
    code: integer('code').primaryKey(),
    name: text('name').notNull(),
    tradeName: text('trade_name'),
    /** Digits only (CPF/CNPJ). */
    taxId: text('tax_id'),
    /** 'F' individual, 'J' company (raw). */
    personType: text('person_type'),
    email: text('email'),
    phone: text('phone'),
    city: text('city'),
    state: text('state'),
    /** Registry data for the order PDF (spike §9.70), as the ERP records it; NULL = not reported. */
    postalCode: text('postal_code'),
    street: text('street'),
    addressNumber: text('address_number'),
    complement: text('complement'),
    neighborhood: text('neighborhood'),
    sellerCode: integer('seller_code'),
    /** NULL = "no resolved price table" (never coerced to a default table). */
    priceTableCode: integer('price_table_code'),
    /** Credit limit as reported; NULL = not reported. */
    creditLimit: numeric('credit_limit', { precision: 14, scale: 2 }),
    active: boolean('active').notNull(),
    /** Whether the partner is flagged as a customer at the source. */
    isCustomer: boolean('is_customer').notNull(),
    /** Raw block flag exactly as reported by the source; interpretation is configuration/domain. */
    blockedRaw: text('blocked_raw'),
    /** Monthly credit limit as reported (informational, D-I); NULL = not reported. */
    monthlyCreditLimit: numeric('monthly_credit_limit', { precision: 14, scale: 2 }),
    /** Reason recorded with the block at the source (informational text). */
    blockReason: text('block_reason'),
    /** Situation code as reported (raw, informational). */
    situation: text('situation'),
    ...mirrorColumns(),
  },
  (t) => [
    check(
      'erp_customer_person_type_chk',
      sql`${t.personType} is null or ${t.personType} in ('F', 'J')`,
    ),
    check('erp_customer_credit_limit_chk', sql`${t.creditLimit} is null or ${t.creditLimit} >= 0`),
    // Customer search (name / trade name / tax id / code): trigram GIN, live rows only.
    index('erp_customer_name_trgm_idx')
      .using('gin', t.name.op('gin_trgm_ops'))
      .where(sql`${t.deletedAt} is null`),
    index('erp_customer_trade_name_trgm_idx')
      .using('gin', t.tradeName.op('gin_trgm_ops'))
      .where(sql`${t.deletedAt} is null`),
    index('erp_customer_tax_id_trgm_idx')
      .using('gin', t.taxId.op('gin_trgm_ops'))
      .where(sql`${t.deletedAt} is null`),
    // Serves: seller-scoped portfolio (role seller) with active filter, ordered by name.
    index('erp_customer_seller_active_name_idx')
      .on(t.sellerCode, t.active, t.name)
      .where(sql`${t.deletedAt} is null`),
    // Serves: manager/admin portfolio listing ordered by name, filtered by active.
    index('erp_customer_active_name_idx').on(t.active, t.name).where(sql`${t.deletedAt} is null`),
    // Serves: hasPriceTable filter and per-table customer counts.
    index('erp_customer_price_table_code_idx')
      .on(t.priceTableCode)
      .where(sql`${t.deletedAt} is null`),
  ],
);

export const erpProduct = pgTable(
  'erp_product',
  {
    code: integer('code').primaryKey(),
    description: text('description').notNull(),
    reference: text('reference'),
    brand: text('brand'),
    unit: text('unit'),
    groupCode: integer('group_code'),
    groupName: text('group_name'),
    /** Raw source usage code; "sellable" is decided by configuration (products.sellableUsageValues). */
    usageCode: text('usage_code'),
    /** ERP IPI code (TGFPRO.CODIPI) -> erp_ipi_rate.code. NULL = no IPI code. Not a foreign key: the mirrors load independently. */
    ipiCode: integer('ipi_code'),
    /** Selling step (TGFPRO.AGRUPMIN): quantities are multiples of it. NULL = no rule (step 0.01). */
    quantityStep: numeric('quantity_step', { precision: 14, scale: 4 }),
    /** Discount ceiling in percent (TGFPRO.DESCMAX). NULL = no limit registered in the ERP. Not cost/margin. */
    maxDiscountPercent: numeric('max_discount_percent', { precision: 7, scale: 4 }),
    /** Barcode (EAN) from TGFBAR. NULL = none registered. Not restricted data. */
    barcode: text('barcode'),
    active: boolean('active').notNull(),
    ...mirrorColumns(),
  },
  (t) => [
    // Product search (description / reference): trigram GIN, live rows only.
    index('erp_product_description_trgm_idx')
      .using('gin', t.description.op('gin_trgm_ops'))
      .where(sql`${t.deletedAt} is null`),
    index('erp_product_reference_trgm_idx')
      .using('gin', t.reference.op('gin_trgm_ops'))
      .where(sql`${t.deletedAt} is null`),
    // Serves: catalog listing filtered by group and active, ordered by description.
    index('erp_product_group_active_description_idx')
      .on(t.groupCode, t.active, t.description)
      .where(sql`${t.deletedAt} is null`),
    // Serves: catalog listing filtered by active, ordered by description.
    index('erp_product_active_description_idx')
      .on(t.active, t.description)
      .where(sql`${t.deletedAt} is null`),
    // Serves: sellable filter (usage code in the configured set).
    index('erp_product_usage_code_idx').on(t.usageCode).where(sql`${t.deletedAt} is null`),
  ],
);

export const erpPriceTable = pgTable(
  'erp_price_table',
  {
    code: integer('code').primaryKey(),
    name: text('name'),
    active: boolean('active').notNull(),
    originTableCode: integer('origin_table_code'),
    /** Percentage adjustment as reported. Precision NEEDS VALIDATION (S2). */
    percent: numeric('percent', { precision: 12, scale: 6 }),
    ...mirrorColumns(),
  },
  (t) => [
    // Serves: price table selector (active tables ordered by name).
    index('erp_price_table_active_name_idx')
      .on(t.active, t.name)
      .where(sql`${t.deletedAt} is null`),
  ],
);

export const erpPriceTableVersion = pgTable(
  'erp_price_table_version',
  {
    versionId: integer('version_id').primaryKey(),
    tableCode: integer('table_code').notNull(),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull(),
    ...mirrorColumns(),
  },
  (t) => [
    // Serves: effective version per table = latest effective_from <= now (F-39).
    index('erp_price_table_version_table_effective_idx')
      .on(t.tableCode, t.effectiveFrom.desc())
      .where(sql`${t.deletedAt} is null`),
  ],
);

/**
 * Absent row = "no price". An explicit row with unit_price = 0 = "zero price". Kept distinct (P-09).
 * List prices only: no cost or margin data (P-20).
 */
export const erpListPrice = pgTable(
  'erp_list_price',
  {
    versionId: integer('version_id').notNull(),
    productCode: integer('product_code').notNull(),
    unitPrice: numeric('unit_price', { precision: 18, scale: 6 }).notNull(),
    ...mirrorColumns(),
  },
  (t) => [
    primaryKey({ name: 'erp_list_price_pk', columns: [t.versionId, t.productCode] }),
    check('erp_list_price_unit_price_chk', sql`${t.unitPrice} >= 0`),
    // Serves: price of a product across versions (product detail, price-state facet).
    index('erp_list_price_product_code_idx')
      .on(t.productCode, t.versionId)
      .where(sql`${t.deletedAt} is null`),
  ],
);

// Management panel summaries (manager only): read-only monthly aggregates of the ERP, each replaced as a whole snapshot. Never part of
// any device sync. No customer, cost, margin or commission column (P-20).
export const erpPanelInvoicedWeek = pgTable(
  'erp_panel_invoiced_week',
  {
    sellerCode: integer('seller_code').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    /** Monday of the week; a week across two months has one row per month. */
    weekStart: date('week_start', { mode: 'string' }).notNull(),
    invoiced: numeric('invoiced', { precision: 16, scale: 2 }).notNull(),
    invoicedFromEarlier: numeric('invoiced_from_earlier', { precision: 16, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_panel_invoiced_week_pk', columns: [t.sellerCode, t.month, t.weekStart] }),
    check('erp_panel_invoiced_week_chk', sql`${t.invoiced} >= 0 and ${t.invoicedFromEarlier} >= 0 and extract(day from ${t.month}) = 1`),
    // Serves: the month read of the panel.
    index('erp_panel_invoiced_week_month_idx').on(t.month),
  ],
);

/** Orders not invoiced in their own month; `billed_month` null = still open. A partly invoiced order is split into portions. */
export const erpPanelOrderBalance = pgTable(
  'erp_panel_order_balance',
  {
    sellerCode: integer('seller_code').notNull(),
    orderMonth: date('order_month', { mode: 'string' }).notNull(),
    billedMonth: date('billed_month', { mode: 'string' }),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    unique('erp_panel_order_balance_uq').on(t.sellerCode, t.orderMonth, t.billedMonth).nullsNotDistinct(),
    check('erp_panel_order_balance_chk', sql`${t.amount} >= 0 and extract(day from ${t.orderMonth}) = 1`),
  ],
);

export const erpPanelProductMonth = pgTable(
  'erp_panel_product_month',
  {
    sellerCode: integer('seller_code').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    productCode: integer('product_code').notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_panel_product_month_pk', columns: [t.sellerCode, t.month, t.productCode] }),
    check('erp_panel_product_month_chk', sql`${t.amount} >= 0 and extract(day from ${t.month}) = 1`),
  ],
);

/** Seller identity as registered in the ERP (display casing is applied when read). */
export const erpPanelSeller = pgTable('erp_panel_seller', {
  sellerCode: integer('seller_code').primaryKey(),
  nickname: text('nickname').notNull(),
  userName: text('user_name'),
  supervisorCode: integer('supervisor_code'),
  supervisorName: text('supervisor_name'),
  regionName: text('region_name'),
  groupCode: integer('group_code'),
  groupName: text('group_name'),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

/**
 * What each customer bought per month: invoiced notes and, for months before the ERP held notes, the installation's imported
 * history. Source of the customer portfolio and of sales by address.
 */
export const erpPanelPurchaseMonth = pgTable(
  'erp_panel_purchase_month',
  {
    customerCode: integer('customer_code').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    documents: integer('documents').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_panel_purchase_month_pk', columns: [t.customerCode, t.month] }),
    check('erp_panel_purchase_month_chk', sql`${t.amount} >= 0 and ${t.documents} >= 0 and extract(day from ${t.month}) = 1`),
    index('erp_panel_purchase_month_month_idx').on(t.month),
  ],
);

export const erpPanelCustomerProductMonth = pgTable(
  'erp_panel_customer_product_month',
  {
    month: date('month', { mode: 'string' }).notNull(),
    customerCode: integer('customer_code').notNull(),
    productCode: integer('product_code').notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_panel_customer_product_month_pk', columns: [t.month, t.customerCode, t.productCode] }),
    check('erp_panel_customer_product_month_chk', sql`${t.amount} >= 0 and extract(day from ${t.month}) = 1`),
  ],
);

/** Commission per item as the ERP's own rule computes it, summed by applied rate. Returns make values negative. */
export const erpPanelCommission = pgTable(
  'erp_panel_commission',
  {
    sellerCode: integer('seller_code').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    ratePercent: numeric('rate_percent', { precision: 7, scale: 2 }).notNull(),
    promo: boolean('promo').notNull(),
    discountFrom: numeric('discount_from', { precision: 7, scale: 2 }).notNull(),
    discountTo: numeric('discount_to', { precision: 7, scale: 2 }).notNull(),
    base: numeric('base', { precision: 16, scale: 2 }).notNull(),
    /** Sum of (discount percent x item value), for the value-weighted average discount. */
    discountWeight: numeric('discount_weight', { precision: 22, scale: 4 }).notNull(),
    commission: numeric('commission', { precision: 16, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_panel_commission_pk', columns: [t.sellerCode, t.month, t.ratePercent, t.promo] }),
    check('erp_panel_commission_chk', sql`extract(day from ${t.month}) = 1`),
  ],
);

/** Commission the ERP computes over the month's invoicing, only for the sellers its rule covers. */
export const erpPanelCommissionBilling = pgTable(
  'erp_panel_commission_billing',
  {
    sellerCode: integer('seller_code').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    commission: numeric('commission', { precision: 16, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_panel_commission_billing_pk', columns: [t.sellerCode, t.month] }),
    check('erp_panel_commission_billing_chk', sql`extract(day from ${t.month}) = 1`),
  ],
);

/**
 * Invoices and sales orders behind the panel's sums. The weekly and order-balance summaries are computed from these rows,
 * so a card and its detail list always add up.
 */
export const erpPanelDocument = pgTable(
  'erp_panel_document',
  {
    kind: text('kind').notNull(),
    nunota: integer('nunota').notNull(),
    number: integer('number').notNull(),
    sellerCode: integer('seller_code').notNull(),
    customerCode: integer('customer_code').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    weekStart: date('week_start', { mode: 'string' }).notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    /** Order to open: an order's own number; for an invoice, the order it came from. */
    orderNunota: integer('order_nunota'),
    /** Invoice only: date of that order; null when the invoice has none or it was read before this column existed. */
    orderDate: date('order_date', { mode: 'string' }),
    /** Invoice only: it came from an order of an earlier month. */
    fromEarlier: boolean('from_earlier').notNull(),
    /** Order only: month this portion of the order was invoiced; null = the part still open. */
    billedMonth: date('billed_month', { mode: 'string' }),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    // One row per invoice; per order, one row for each month it was invoiced in and one for the open remainder.
    unique('erp_panel_document_uq').on(t.kind, t.nunota, t.billedMonth).nullsNotDistinct(),
    check('erp_panel_document_chk', sql`${t.kind} in ('invoice', 'order') and extract(day from ${t.month}) = 1`),
    index('erp_panel_document_month_idx').on(t.kind, t.month),
  ],
);

/** Months whose previous balance was taken; the balance is taken once, on the first order read of the month, and never replaced. */
export const erpPanelBalance = pgTable(
  'erp_panel_balance',
  {
    month: date('month', { mode: 'string' }).primaryKey(),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
  },
  (t) => [check('erp_panel_balance_chk', sql`extract(day from ${t.month}) = 1`)],
);

/** What was ordered before `month` and not invoiced at its turn, one row per order: the frozen "previous balance". */
export const erpPanelBalanceOrder = pgTable(
  'erp_panel_balance_order',
  {
    month: date('month', { mode: 'string' }).notNull(),
    nunota: integer('nunota').notNull(),
    sellerCode: integer('seller_code').notNull(),
    customerCode: integer('customer_code').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
  },
  (t) => [primaryKey({ name: 'erp_panel_balance_order_pk', columns: [t.month, t.nunota] })],
);

/** Commission per note and applied rate; `erp_panel_commission` is the sum of these rows. */
export const erpPanelCommissionNote = pgTable(
  'erp_panel_commission_note',
  {
    nunota: integer('nunota').notNull(),
    ratePercent: numeric('rate_percent', { precision: 7, scale: 2 }).notNull(),
    promo: boolean('promo').notNull(),
    number: integer('number').notNull(),
    sellerCode: integer('seller_code').notNull(),
    customerCode: integer('customer_code').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    discountFrom: numeric('discount_from', { precision: 7, scale: 2 }).notNull(),
    discountTo: numeric('discount_to', { precision: 7, scale: 2 }).notNull(),
    base: numeric('base', { precision: 16, scale: 2 }).notNull(),
    discountWeight: numeric('discount_weight', { precision: 22, scale: 4 }).notNull(),
    commission: numeric('commission', { precision: 16, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_panel_commission_note_pk', columns: [t.nunota, t.ratePercent, t.promo] }),
    check('erp_panel_commission_note_chk', sql`extract(day from ${t.month}) = 1`),
    index('erp_panel_commission_note_month_idx').on(t.month),
  ],
);

/** Active commission rules as registered in the ERP: `item` per sold item, `billing` over the month's invoicing. */
export const erpCommissionRule = pgTable('erp_commission_rule', {
  code: integer('code').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

export const erpCommissionBand = pgTable(
  'erp_commission_band',
  {
    ruleCode: integer('rule_code').notNull(),
    id: integer('id').notNull(),
    rate: numeric('rate', { precision: 14, scale: 4 }).notNull(),
    /** percent or fixed */
    rateType: text('rate_type').notNull(),
    /** What the ceiling compares: discount or value. */
    basis: text('basis').notNull(),
    ceiling: numeric('ceiling', { precision: 16, scale: 4 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ name: 'erp_commission_band_pk', columns: [t.ruleCode, t.id] })],
);

/** Product (parent) groups a rule is restricted to. */
export const erpCommissionRuleGroup = pgTable(
  'erp_commission_rule_group',
  { ruleCode: integer('rule_code').notNull(), groupCode: integer('group_code').notNull(), syncedAt: timestamp('synced_at', { withTimezone: true }).notNull() },
  (t) => [primaryKey({ name: 'erp_commission_rule_group_pk', columns: [t.ruleCode, t.groupCode] })],
);

export const erpCommissionRuleSeller = pgTable(
  'erp_commission_rule_seller',
  { ruleCode: integer('rule_code').notNull(), sellerCode: integer('seller_code').notNull(), syncedAt: timestamp('synced_at', { withTimezone: true }).notNull() },
  (t) => [primaryKey({ name: 'erp_commission_rule_seller_pk', columns: [t.ruleCode, t.sellerCode] })],
);

/** One row: whether the mirrored rules reproduce the ERP function on the items of the last read. */
export const erpCommissionCheck = pgTable('erp_commission_check', {
  id: integer('id').primaryKey(),
  ok: boolean('ok').notNull(),
  checked: integer('checked').notNull(),
  mismatched: integer('mismatched').notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

/**
 * Commission by the ERP function per note, product parent group, item discount and promo flag. `invoice` = invoiced sales
 * and returns; `open` = orders still in the company (forecast).
 */
export const erpPanelCommissionLine = pgTable(
  'erp_panel_commission_line',
  {
    source: text('source').notNull(),
    nunota: integer('nunota').notNull(),
    number: integer('number').notNull(),
    sellerCode: integer('seller_code').notNull(),
    customerCode: integer('customer_code').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    promo: boolean('promo').notNull(),
    /** Parent group of the products; 0 = unknown. */
    productGroup: integer('product_group').notNull(),
    discountPercent: numeric('discount_percent', { precision: 16, scale: 8 }).notNull(),
    items: integer('items').notNull(),
    base: numeric('base', { precision: 16, scale: 2 }).notNull(),
    commission: numeric('commission', { precision: 16, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_panel_commission_line_pk', columns: [t.source, t.nunota, t.productGroup, t.discountPercent, t.promo] }),
    check('erp_panel_commission_line_chk', sql`${t.source} in ('invoice', 'open') and extract(day from ${t.month}) = 1`),
    index('erp_panel_commission_line_month_idx').on(t.source, t.month),
  ],
);

/** Invoiced item value per month, representative of the note, customer and product (ABC curve). */
export const erpPanelItemSale = pgTable(
  'erp_panel_item_sale',
  {
    month: date('month', { mode: 'string' }).notNull(),
    sellerCode: integer('seller_code').notNull(),
    customerCode: integer('customer_code').notNull(),
    productCode: integer('product_code').notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'erp_panel_item_sale_pk', columns: [t.month, t.sellerCode, t.customerCode, t.productCode] }),
    check('erp_panel_item_sale_chk', sql`${t.amount} >= 0 and extract(day from ${t.month}) = 1`),
  ],
);

/** Description of every product that appears in the invoiced item sales, whether or not it is in the sellable catalog. */
export const erpPanelProductName = pgTable(
  'erp_panel_product_name',
  {
    productCode: integer('product_code').primaryKey(),
    name: text('name').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
);
