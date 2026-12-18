// Module: Force configuration (owner ruling 2026-11-27: every Force setting lives in the Force database and is edited on the
// site; the ERP is only a data source). Singleton installation parameters and per-seller discount rules.
import { sql } from 'drizzle-orm';
import { check, date, index, integer, numeric, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { account } from './iam.js';
import { inList } from './_util.js';

export const discountRuleTargetKinds = ['product', 'subgroup', 'group', 'none'] as const;

/** Days without work (holiday, vacation, half day) registered by the manager; used by the management panel. */
export const workDayOff = pgTable(
  'work_day_off',
  {
    day: date('day', { mode: 'string' }).primaryKey(),
    kind: text('kind').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => account.id),
  },
  // `worked`: the manager says the day is worked, against an automatic holiday.
  (t) => [check('work_day_off_kind_chk', sql`${t.kind} in ('holiday', 'vacation', 'half', 'worked')`)],
);

/** Installation-wide Force parameters (single row, seeded by the migration). Edited in Configuracoes of the site. */
export const forceConfig = pgTable(
  'force_config',
  {
    id: smallint('id').primaryKey().default(1),
    /** Days the app may stay without a synchronization (offline lock). */
    maxDaysWithoutSync: integer('max_days_without_sync').notNull().default(7),
    /** Price table of a new customer when the seller picks none (must exist in the ERP price-table mirror). */
    defaultPriceTableCode: integer('default_price_table_code').notNull().default(5),
    /** Below the negotiation type's own minimum: refuse (`block`) or ask (`warn`). Starts as `warn`. */
    negotiationMinimumAction: text('negotiation_minimum_action').notNull().default('warn'),
    /** Seller codes whose commission is calculated outside the Force (empty by default; set by a manager). */
    commissionOutsideSellers: integer('commission_outside_sellers').array().notNull().default(sql`'{}'::integer[]`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => account.id),
  },
  (t) => [
    check('force_config_negotiation_action_chk', sql`${t.negotiationMinimumAction} in ('block', 'warn')`),
    check('force_config_singleton_chk', sql`${t.id} = 1`),
    check('force_config_max_days_chk', sql`${t.maxDaysWithoutSync} between 1 and 60`),
    check('force_config_price_table_chk', sql`${t.defaultPriceTableCode} >= 0`),
  ],
);

/**
 * Per-seller discount ceiling. `seller_code` is the Sankhya seller code (same key as account_seller_link and the ERP mirrors); there
 * is no rule without a seller. `target_kind = 'none'` is the seller's general rule (no target code).
 */
export const sellerDiscountRule = pgTable(
  'seller_discount_rule',
  {
    /** UUIDv7 generated outside PostgreSQL (DATA-1). */
    id: uuid('id').primaryKey(),
    sellerCode: integer('seller_code').notNull(),
    targetKind: text('target_kind').notNull(),
    /** Product or group code; NULL for the general rule. */
    targetCode: integer('target_code'),
    maxPercent: numeric('max_percent', { precision: 7, scale: 4 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => account.id),
  },
  (t) => [
    check('seller_discount_rule_kind_chk', sql`${t.targetKind} in (${inList(discountRuleTargetKinds)})`),
    check(
      'seller_discount_rule_target_chk',
      sql`(${t.targetKind} = 'none' and ${t.targetCode} is null) or (${t.targetKind} <> 'none' and ${t.targetCode} is not null and ${t.targetCode} > 0)`,
    ),
    check('seller_discount_rule_percent_chk', sql`${t.maxPercent} >= 0 and ${t.maxPercent} <= 100`),
    // 0 = the default rule "Todos os representantes" (general kind only): it applies to a seller without a general rule of its own.
    check('seller_discount_rule_seller_chk', sql`${t.sellerCode} > 0 or (${t.sellerCode} = 0 and ${t.targetKind} = 'none')`),
    // One rule per (seller, target kind, target): the general rule has a NULL code, so it is folded to 0 in the key.
    uniqueIndex('seller_discount_rule_target_uidx').on(t.sellerCode, t.targetKind, sql`coalesce(${t.targetCode}, 0)`),
    // Serves: the seller's own rules (sync of the app, order revalidation) and the manager's filter by seller.
    index('seller_discount_rule_seller_idx').on(t.sellerCode),
  ],
);

/** Minimum order value per seller (owner 2026-12-10). `seller_code` 0 = "Todos os representantes". */
export const minimumOrderRule = pgTable(
  'minimum_order_rule',
  {
    /** UUIDv7 generated outside PostgreSQL (DATA-1). */
    id: uuid('id').primaryKey(),
    /** 'seller' | 'state' | 'city' (owner 2026-12-10). A place rule holds the UF and, for a city, its name. */
    scope: text('scope').notNull().default('seller'),
    sellerCode: integer('seller_code'),
    state: text('state'),
    city: text('city'),
    minimumValue: numeric('minimum_value', { precision: 14, scale: 2 }).notNull(),
    action: text('action').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => account.id),
  },
  (t) => [
    check('minimum_order_rule_seller_chk', sql`${t.sellerCode} >= 0`),
    check('minimum_order_rule_value_chk', sql`${t.minimumValue} > 0`),
    check('minimum_order_rule_action_chk', sql`${t.action} in ('block', 'warn')`),
    check(
      'minimum_order_rule_scope_chk',
      sql`(${t.scope} = 'seller' and ${t.sellerCode} is not null and ${t.state} is null and ${t.city} is null)
        or (${t.scope} = 'state' and ${t.sellerCode} is null and ${t.state} is not null and ${t.city} is null)
        or (${t.scope} = 'city' and ${t.sellerCode} is null and ${t.state} is not null and ${t.city} is not null)`,
    ),
    uniqueIndex('minimum_order_rule_seller_uidx').on(t.sellerCode),
    uniqueIndex('minimum_order_rule_state_uidx').on(t.state).where(sql`${t.scope} = 'state'`),
    uniqueIndex('minimum_order_rule_city_uidx').on(t.state, t.city).where(sql`${t.scope} = 'city'`),
  ],
);
