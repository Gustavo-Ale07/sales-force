import { Inject, Injectable } from '@nestjs/common';
import {
  erpCustomer,
  erpListPrice,
  erpPriceTable,
  erpPriceTableVersion,
  erpProduct,
  erpSeller,
  erpPanelSeller,
  erpCarrier,
  erpCity,
  erpNeighborhood,
  erpStreet,
  erpPostalCode,
  erpIpiRate,
  erpOpenTitle,
  erpProductGroup,
  syncState,
  type Database,
} from '@salesforce/db';
import { subtreeOf, visibleGroups, type GroupNode, type GroupRow } from './product-groups.js';
import type { CustomerSegmentWindows, CustomerScope, IpiRate, OpenTitle, PriceTableVersion } from '@salesforce/domain';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, not, or, sql, type SQL } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';
import { containsText, digitsOf, eqInt, fitsPgInt, inSellerCodes, offsetOf, sellerFilterCodes } from '../platform/sql.js';

/**
 * Read side of the ERP mirror (`erp_*`). The mirror tables are written only by the worker's sync
 * jobs; the API reads them here and nowhere else. Every customer/seller list takes the caller's scope
 * as an argument: there is no unscoped customer query in this class (P-21). No cost, margin or
 * commission column exists in the mirror, and none is selected here (P-20).
 */

/** Raw `blocked_raw` values read as "blocked" (`S` = the ERP flag, `true`/`1` for booleans). NEEDS VALIDATION (S4). */
const BLOCKED_RAW_VALUES = ['S', 'TRUE', '1'] as const;
const blockedSql = sql`coalesce(upper(trim(${erpCustomer.blockedRaw})) in ('S', 'TRUE', '1'), false)`;

export function isBlockedRaw(raw: string | null): boolean {
  return raw !== null && (BLOCKED_RAW_VALUES as readonly string[]).includes(raw.trim().toUpperCase());
}

export interface Page {
  readonly page: number;
  readonly pageSize: number;
}

export interface CustomerRow {
  readonly code: number;
  readonly name: string;
  readonly tradeName: string | null;
  readonly taxId: string | null;
  readonly phone?: string | null;
  readonly email?: string | null;
  readonly city?: string | null;
  readonly state?: string | null;
  readonly personType?: string | null;
  readonly postalCode?: string | null;
  readonly street?: string | null;
  readonly addressNumber?: string | null;
  readonly complement?: string | null;
  readonly neighborhood?: string | null;
  readonly active: boolean;
  readonly blockedRaw: string | null;
  readonly sellerCode: number | null;
  readonly sellerName: string | null;
  readonly priceTableCode: number | null;
  readonly priceTableName: string | null;
  readonly creditLimit: string | null;
  readonly monthlyCreditLimit: string | null;
  readonly blockReason: string | null;
  readonly situation: string | null;
  readonly syncedAt: Date;
}

export interface CustomerStateRow {
  readonly code: number;
  readonly name: string;
  readonly active: boolean;
  readonly blockedRaw: string | null;
  readonly sellerCode: number | null;
  /** The customer's own price table (`null` = the configured fallback decides). */
  readonly priceTableCode: number | null;
  /** Not deleted and flagged as a customer. */
  readonly live: boolean;
}

export interface CustomerListFilter {
  readonly scope: CustomerScope;
  readonly search?: string | undefined;
  readonly sellerCode?: number | undefined;
  readonly sellerCodes?: readonly number[] | undefined;
  readonly hasPriceTable?: boolean | undefined;
  /** Initial of the name (`A`-`Z`, accents folded; `#` = anything else). */
  readonly initial?: string | undefined;
  readonly sort: 'name' | '-name' | 'code' | '-code';
  readonly extra?: CustomerExtraFilter | undefined;
}

/** Filters of the button Filtro and of the purchase-segment cards (all optional). Dates are business dates (America/Sao_Paulo). */
export interface CustomerExtraFilter {
  readonly segment?: 'month' | 'week' | 'today' | 'no_orders_30d' | 'never' | undefined;
  readonly personType?: 'F' | 'J' | undefined;
  readonly state?: string | undefined;
  readonly city?: string | undefined;
  /** Only customers with an overdue title; the caller passes it only where the installation shows overdue titles. */
  readonly overdueOnly?: boolean | undefined;
  /** Situação, several at once (any matches): overdue title, no overdue title, no seller. `overdue` is passed only where overdue titles are shown. */
  readonly situations?: readonly ('overdue' | 'current' | 'no_seller')[] | undefined;
  /** Vendas: bought / did not buy inside `purchaseFrom`..`purchaseTo`, or no purchase in the six months up to `windows.today`. */
  readonly purchase?: 'bought' | 'not_bought' | 'idle_6m' | undefined;
  readonly purchaseFrom?: string | undefined;
  readonly purchaseTo?: string | undefined;
  /** Grupo: group codes of the customer's seller in the management panel. */
  readonly groupCodes?: readonly number[] | undefined;
  readonly codeFrom?: number | undefined;
  readonly codeTo?: number | undefined;
  readonly nameContains?: string | undefined;
  readonly windows: CustomerSegmentWindows;
  /** Quote TOP codes: a quote is never a purchase. */
  readonly quoteTopCodes: readonly number[];
}

export interface CustomerSegmentCounts {
  readonly total: number;
  readonly month: number;
  readonly week: number;
  readonly today: number;
  readonly noOrders30d: number;
  readonly never: number;
}

export type CustomerLetterFilter = Omit<CustomerListFilter, 'sort' | 'initial'>;

/**
 * Purchase facts of the customer (correlated subqueries): the latest sent sale document (not a quote, not removed) as a business
 * date, the monthly totals of the current month and any purchase at all.
 */
function purchaseFacts(extra: CustomerExtraFilter): { last: SQL; monthTotals: SQL; ever: SQL } {
  const quotes = extra.quoteTopCodes.length === 0 ? sql`true` : sql`so.top_code is null or not (so.top_code in (${sql.join(extra.quoteTopCodes.map((code) => sql`${code}`), sql`, `)}))`;
  const last = sql`(select max((so.created_at at time zone 'America/Sao_Paulo')::date) from sales_order so where so.customer_code = ${erpCustomer.code} and so.status = 'sent' and so.erp_removed_at is null and (${quotes}))`;
  const monthTotals = sql`exists (select 1 from erp_panel_purchase_month pm where pm.customer_code = ${erpCustomer.code} and pm.month = ${extra.windows.monthStart}::date and pm.documents > 0)`;
  const ever = sql`(${last} is not null or exists (select 1 from erp_panel_purchase_month pm where pm.customer_code = ${erpCustomer.code} and pm.documents > 0))`;
  return { last, monthTotals, ever };
}

/** SQL form of {@link customerPurchaseSegments} (same rules, tested in the domain). */
function segmentCondition(segment: NonNullable<CustomerExtraFilter['segment']>, extra: CustomerExtraFilter): SQL {
  const { last, monthTotals, ever } = purchaseFacts(extra);
  const w = extra.windows;
  switch (segment) {
    case 'today':
      return sql`${last} >= ${w.today}::date`;
    case 'week':
      return sql`${last} >= ${w.weekStart}::date`;
    case 'month':
      return sql`(${monthTotals} or ${last} >= ${w.monthStart}::date)`;
    case 'no_orders_30d':
      return sql`(${ever} and (${last} is null or ${last} < ${w.thirtyDaysAgo}::date) and not ${monthTotals})`;
    case 'never':
      return sql`not ${ever}`;
  }
}

/** A purchase of the customer between two business dates (inclusive): a sent non-quote order or an invoice of the panel. */
function purchasedBetween(extra: CustomerExtraFilter, from: SQL, to: SQL): SQL {
  const quotes = extra.quoteTopCodes.length === 0 ? sql`true` : sql`so.top_code is null or not (so.top_code in (${sql.join(extra.quoteTopCodes.map((code) => sql`${code}`), sql`, `)}))`;
  return sql`(exists (select 1 from sales_order so where so.customer_code = ${erpCustomer.code} and so.status = 'sent' and so.erp_removed_at is null and (${quotes}) and (so.created_at at time zone 'America/Sao_Paulo')::date between ${from} and ${to})
    or exists (select 1 from erp_panel_document d where d.customer_code = ${erpCustomer.code} and d.kind = 'invoice' and d.date between ${from} and ${to}))`;
}

function purchaseCondition(extra: CustomerExtraFilter): SQL | undefined {
  if (extra.purchase === undefined) return undefined;
  if (extra.purchase === 'idle_6m') return sql`not ${purchasedBetween(extra, sql`(${extra.windows.today}::date - interval '6 months')::date`, sql`${extra.windows.today}::date`)}`;
  if (extra.purchaseFrom === undefined || extra.purchaseTo === undefined) return undefined;
  const bought = purchasedBetween(extra, sql`${extra.purchaseFrom}::date`, sql`${extra.purchaseTo}::date`);
  return extra.purchase === 'bought' ? bought : sql`not ${bought}`;
}

function extraConditions(extra: CustomerExtraFilter | undefined, withSegment = true): (SQL | undefined)[] {
  if (extra === undefined) return [];
  const situationMarks = (extra.situations ?? []).map((situation) => {
    const overdue = sql`exists (select 1 from erp_open_title t where t.customer_code = ${erpCustomer.code} and t.deleted_at is null and t.due_date < ${extra.windows.today}::date and t.amount > t.paid_amount)`;
    if (situation === 'overdue') return overdue;
    if (situation === 'current') return sql`not ${overdue}`;
    return sql`(${erpCustomer.sellerCode} is null or ${erpCustomer.sellerCode} = 0)`;
  });
  return [
    situationMarks.length === 0 ? undefined : or(...situationMarks),
    purchaseCondition(extra),
    extra.groupCodes === undefined
      ? undefined
      : sql`exists (select 1 from erp_panel_seller ps where ps.seller_code = ${erpCustomer.sellerCode} and ps.group_code in (${sql.join(extra.groupCodes.map((code) => sql`${code}`), sql`, `)}))`,
    extra.codeFrom === undefined ? undefined : sql`${erpCustomer.code} >= ${extra.codeFrom}`,
    extra.codeTo === undefined ? undefined : sql`${erpCustomer.code} <= ${extra.codeTo}`,
    extra.nameContains === undefined ? undefined : containsText(erpCustomer.name, extra.nameContains),
    withSegment && extra.segment !== undefined ? segmentCondition(extra.segment, extra) : undefined,
    extra.personType === undefined ? undefined : eq(erpCustomer.personType, extra.personType),
    extra.state === undefined ? undefined : sql`upper(${erpCustomer.state}) = ${extra.state.toUpperCase()}`,
    extra.city === undefined ? undefined : sql`lower(btrim(${erpCustomer.city})) = lower(btrim(${extra.city}))`,
    extra.overdueOnly === true
      ? sql`exists (select 1 from erp_open_title t where t.customer_code = ${erpCustomer.code} and t.deleted_at is null and t.due_date < ${extra.windows.today}::date and t.amount > t.paid_amount)`
      : undefined,
  ];
}

/** First letter of the name as the index shows it: accents folded, `#` for anything that is not A-Z. */
const INITIAL_SQL = sql`(case when upper(translate(left(btrim(${erpCustomer.name}), 1), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')) between 'A' and 'Z' then upper(translate(left(btrim(${erpCustomer.name}), 1), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')) else '#' end)`;

export interface SellerRow {
  readonly code: number;
  readonly name: string;
  readonly active: boolean;
}

export interface ProductRow {
  readonly code: number;
  readonly description: string;
  readonly reference: string | null;
  readonly brand: string | null;
  readonly unit: string | null;
  readonly groupCode: number | null;
  readonly groupName: string | null;
  readonly usageCode: string | null;
  /** Selling step (AGRUPMIN), numeric text as stored; null = none. */
  readonly quantityStep: string | null;
  /** Discount ceiling in percent (DESCMAX), numeric text as stored; null = no limit registered. */
  readonly maxDiscountPercent: string | null;
  /** Barcode (EAN) from TGFBAR; null = none. */
  readonly barcode: string | null;
  readonly active: boolean;
}

/** A catalog row plus the price row of the effective version (`unitPrice` null = no row = "no price"). */
export interface PricedProductRow extends ProductRow {
  readonly unitPrice: string | null;
}

/** Group codes a product filter names: `groups` when present, else the single `group`. */
function groupsWanted(filter: { readonly group?: number | undefined; readonly groups?: readonly number[] | undefined }): readonly number[] {
  if (filter.groups !== undefined && filter.groups.length > 0) return filter.groups;
  return filter.group === undefined ? [] : [filter.group];
}

export type ListPriceStateFilter ='priced' | 'zero' | 'none';

/** Catalog rules already derived from the installation configuration (the caller passes them in). */
export interface ProductFilter {
  readonly search?: string | undefined;
  /** Group code; its descendants of any depth are included (resolved here by the hierarchy). `0` = "Sem grupo". */
  readonly group?: number | undefined;
  /** Several groups (each with its descendants; `0` = "Sem grupo"); wins over `group`. */
  readonly groups?: readonly number[] | undefined;
  readonly sellable?: boolean | undefined;
  /**
   * Internal diagnostic filter (dashboard only; NOT a public query parameter any more). When absent, a product is listed ONLY
   * with a price above zero in the effective version (owner ruling 2026-11-13).
   */
  readonly priceState?: ListPriceStateFilter | undefined;
  readonly sellableUsageValues: readonly string[];
  readonly showInactive: boolean;
  readonly sort: 'description' | '-description' | 'code' | '-code';
}

export interface CustomerCounts {
  readonly total: number;
  readonly withoutPriceTable: number;
}

/**
 * The customer eligibility predicate compiled to SQL: the SAME rule as the domain `customerOrderBlock(...) === null` that
 * order creation and submission apply for the customer state (live row, active, not blocked; the seller check stays in
 * the order paths, see below). Lists, search, the
 * customer file, the device cache source and the send validation therefore agree on who can receive an order. The
 * installation columns of `customers.eligibility` (flags, columnIn) are applied when the mirror is ingested: a partner
 * outside them is never mirrored live (it is deactivated by the missing-row rule). Blocked, inactive and seller-less
 * partners stay in the mirror on purpose (orders already created still read their state and reason) but are never listed.
 */
export function eligibleCustomerConditions(): SQL[] {
  return [
    isNull(erpCustomer.deletedAt),
    eq(erpCustomer.isCustomer, true),
    eq(erpCustomer.active, true),
    not(blockedSql),
    // No seller condition here on purpose: a customer without a seller stays listed with the "Sem vendedor" seal and cannot
    // be chosen for an order (owner ruling 2026-11-13); order creation and send refuse it with `customer_without_seller`.
  ];
}

/** Customer seller filter: real seller codes, plus code 0 = customers with no seller (null or 0 in the mirror). Owner item 7. */
function customerSellerFilter(codes: readonly number[] | undefined): SQL | undefined {
  if (codes === undefined) return undefined;
  const real = inSellerCodes(erpCustomer.sellerCode, codes);
  return codes.includes(0) ? or(real, isNull(erpCustomer.sellerCode), eq(erpCustomer.sellerCode, 0)) : real;
}

function scopeCondition(scope: CustomerScope): SQL | undefined {
  return scope.kind === 'all' ? undefined : inSellerCodes(erpCustomer.sellerCode, scope.sellerCodes);
}

@Injectable()
export class MirrorRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /* ---------- sellers ---------- */

  async listSellers(input: {
    readonly scope: CustomerScope;
    readonly search?: string | undefined;
    readonly active?: boolean | undefined;
  }): Promise<SellerRow[]> {
    const conditions = [
      isNull(erpSeller.deletedAt),
      input.scope.kind === 'all' ? undefined : inSellerCodes(erpSeller.code, input.scope.sellerCodes),
      input.active === undefined ? undefined : eq(erpSeller.active, input.active),
      input.search === undefined ? undefined : containsText(erpSeller.name, input.search),
    ];
    return this.db
      .select({ code: erpSeller.code, name: erpSeller.name, active: erpSeller.active })
      .from(erpSeller)
      .where(and(...conditions))
      .orderBy(asc(erpSeller.name), asc(erpSeller.code));
  }

  /* ---------- customers ---------- */

  private customerSelect() {
    return this.db
      .select({
        code: erpCustomer.code,
        name: erpCustomer.name,
        tradeName: erpCustomer.tradeName,
        taxId: erpCustomer.taxId,
        phone: erpCustomer.phone,
        email: erpCustomer.email,
        city: erpCustomer.city,
        state: erpCustomer.state,
        personType: erpCustomer.personType,
        postalCode: erpCustomer.postalCode,
        street: erpCustomer.street,
        addressNumber: erpCustomer.addressNumber,
        complement: erpCustomer.complement,
        neighborhood: erpCustomer.neighborhood,
        active: erpCustomer.active,
        blockedRaw: erpCustomer.blockedRaw,
        sellerCode: erpCustomer.sellerCode,
        sellerName: erpSeller.name,
        priceTableCode: erpCustomer.priceTableCode,
        priceTableName: erpPriceTable.name,
        creditLimit: erpCustomer.creditLimit,
        monthlyCreditLimit: erpCustomer.monthlyCreditLimit,
        blockReason: erpCustomer.blockReason,
        situation: erpCustomer.situation,
        syncedAt: erpCustomer.syncedAt,
      })
      .from(erpCustomer)
      .leftJoin(erpSeller, and(eq(erpSeller.code, erpCustomer.sellerCode), isNull(erpSeller.deletedAt)))
      .leftJoin(
        erpPriceTable,
        and(eq(erpPriceTable.code, erpCustomer.priceTableCode), isNull(erpPriceTable.deletedAt)),
      );
  }

  /**
   * Customers the Force shows (owner ruling 2026-11-12, D-AQ): `ATIVO = 'S'` and `BLOQUEAR <> 'S'`. One rule for web and
   * mobile; a customer outside it disappears from every list, ficha and from the device cache at its next pull. Orders
   * and drafts already created read names through `customerNames`/`customerStates`, which do not use this rule.
   */
  private liveCustomer(): SQL[] {
    return eligibleCustomerConditions();
  }

  async listCustomers(
    filter: CustomerListFilter,
    page: Page,
  ): Promise<{ rows: CustomerRow[]; total: number }> {
    const digits = filter.search === undefined ? null : digitsOf(filter.search);
    const searchCondition =
      filter.search === undefined
        ? undefined
        : or(
            containsText(erpCustomer.name, filter.search),
            containsText(erpCustomer.tradeName, filter.search),
            digits === null ? undefined : sql`${erpCustomer.taxId} like ${`%${digits}%`}`,
            digits === null ? undefined : eqInt(erpCustomer.code, Number(digits)),
          );

    const where = and(
      ...this.liveCustomer(),
      scopeCondition(filter.scope),
      searchCondition,
      customerSellerFilter(sellerFilterCodes(filter.sellerCode, filter.sellerCodes)),
      filter.hasPriceTable === undefined
        ? undefined
        : filter.hasPriceTable
          ? isNotNull(erpCustomer.priceTableCode)
          : isNull(erpCustomer.priceTableCode),
      ...extraConditions(filter.extra),
      filter.initial === undefined ? undefined : sql`${INITIAL_SQL} = ${filter.initial}`,
    );

    const order =
      filter.sort === 'name'
        ? [asc(erpCustomer.name), asc(erpCustomer.code)]
        : filter.sort === '-name'
          ? [desc(erpCustomer.name), desc(erpCustomer.code)]
          : filter.sort === 'code'
            ? [asc(erpCustomer.code)]
            : [desc(erpCustomer.code)];

    const [rows, totals] = await Promise.all([
      this.customerSelect()
        .where(where)
        .orderBy(...order)
        .limit(page.pageSize)
        .offset(offsetOf(page.page, page.pageSize)),
      this.db.select({ total: sql<number>`count(*)::int` }).from(erpCustomer).where(where),
    ]);
    return { rows, total: totals[0]?.total ?? 0 };
  }

  /** Counts of the purchase-segment cards: same visibility, search, seller and extra filters as the list, ignoring `segment`. */
  async customerSegmentCounts(filter: CustomerLetterFilter & { readonly extra: CustomerExtraFilter }): Promise<CustomerSegmentCounts> {
    const digits = filter.search === undefined ? null : digitsOf(filter.search);
    const searchCondition =
      filter.search === undefined
        ? undefined
        : or(
            containsText(erpCustomer.name, filter.search),
            containsText(erpCustomer.tradeName, filter.search),
            digits === null ? undefined : sql`${erpCustomer.taxId} like ${`%${digits}%`}`,
            digits === null ? undefined : eqInt(erpCustomer.code, Number(digits)),
          );
    const where = and(
      ...this.liveCustomer(),
      scopeCondition(filter.scope),
      searchCondition,
      customerSellerFilter(sellerFilterCodes(filter.sellerCode, filter.sellerCodes)),
      filter.hasPriceTable === undefined ? undefined : filter.hasPriceTable ? isNotNull(erpCustomer.priceTableCode) : isNull(erpCustomer.priceTableCode),
      ...extraConditions(filter.extra, false),
    );
    const count = (segment: NonNullable<CustomerExtraFilter['segment']>) => sql<number>`(count(*) filter (where ${segmentCondition(segment, filter.extra)}))::int`;
    const [row] = await this.db
      .select({ total: sql<number>`count(*)::int`, month: count('month'), week: count('week'), today: count('today'), noOrders30d: count('no_orders_30d'), never: count('never') })
      .from(erpCustomer)
      .where(where);
    return row ?? { total: 0, month: 0, week: 0, today: 0, noOrders30d: 0, never: 0 };
  }

  /** Count of visible customers per initial letter (same visibility and filters as the list; letters with no customer are absent). */
  async customerLetters(filter: CustomerLetterFilter): Promise<{ letter: string; count: number }[]> {
    const digits = filter.search === undefined ? null : digitsOf(filter.search);
    const searchCondition =
      filter.search === undefined
        ? undefined
        : or(
            containsText(erpCustomer.name, filter.search),
            containsText(erpCustomer.tradeName, filter.search),
            digits === null ? undefined : sql`${erpCustomer.taxId} like ${`%${digits}%`}`,
            digits === null ? undefined : eqInt(erpCustomer.code, Number(digits)),
          );
    const where = and(
      ...this.liveCustomer(),
      scopeCondition(filter.scope),
      searchCondition,
      customerSellerFilter(sellerFilterCodes(filter.sellerCode, filter.sellerCodes)),
      filter.hasPriceTable === undefined
        ? undefined
        : filter.hasPriceTable
          ? isNotNull(erpCustomer.priceTableCode)
          : isNull(erpCustomer.priceTableCode),
      ...extraConditions(filter.extra),
    );
    const rows = await this.db
      .select({ letter: sql<string>`${INITIAL_SQL}`, count: sql<number>`count(*)::int` })
      .from(erpCustomer)
      .where(where)
      .groupBy(sql`${INITIAL_SQL}`);
    // "#" sorts last, like the app's index.
    return rows.sort((a, b) => (a.letter === '#' ? 1 : b.letter === '#' ? -1 : a.letter.localeCompare(b.letter)));
  }

  /**
   * One customer, only when it lies inside the scope (the scope is part of the WHERE, so an
   * out-of-scope customer is indistinguishable from a missing one).
   */
  async findCustomer(scope: CustomerScope, code: number, options: { includeHidden?: boolean } = {}): Promise<CustomerRow | null> {
    if (!fitsPgInt(code)) return null;
    const base = options.includeHidden === true ? [isNull(erpCustomer.deletedAt), eq(erpCustomer.isCustomer, true)] : this.liveCustomer();
    const [row] = await this.customerSelect()
      .where(and(...base, eq(erpCustomer.code, code), scopeCondition(scope)))
      .limit(1);
    return row ?? null;
  }

  /**
   * The distinct price table codes the customers INSIDE the scope carry, and whether any of them has none (same live-customer
   * rule and same scope condition as the customer list). Nothing else about the customers leaves the query.
   */
  async priceTableCodesInScope(scope: CustomerScope): Promise<{ codes: number[]; hasWithoutTable: boolean }> {
    const rows = await this.db
      .selectDistinct({ code: erpCustomer.priceTableCode })
      .from(erpCustomer)
      .where(and(...this.liveCustomer(), scopeCondition(scope)));
    const codes = rows.flatMap((row) => (row.code === null ? [] : [row.code]));
    return { codes, hasWithoutTable: rows.some((row) => row.code === null) };
  }

  /** PRICEVER-1: the own price table of the given customers that are inside the scope (customers outside it are simply absent). */
  async customerTablesInScope(scope: CustomerScope, codes: readonly number[]): Promise<Map<number, number | null>> {
    const usable = [...new Set(codes.filter(fitsPgInt))];
    if (usable.length === 0) return new Map();
    const rows = await this.db
      .select({ code: erpCustomer.code, priceTableCode: erpCustomer.priceTableCode })
      .from(erpCustomer)
      .where(and(...this.liveCustomer(), scopeCondition(scope), inArray(erpCustomer.code, usable)));
    return new Map(rows.map((row) => [row.code, row.priceTableCode]));
  }

  /** PRICEVER-1: stored versions by id (superseded ones included). */
  async priceTableVersionsByIds(versionIds: readonly number[]): Promise<PriceTableVersion[]> {
    const usable = [...new Set(versionIds.filter(fitsPgInt))];
    if (usable.length === 0) return [];
    const rows = await this.db
      .select({ versionId: erpPriceTableVersion.versionId, tableCode: erpPriceTableVersion.tableCode, effectiveFrom: erpPriceTableVersion.effectiveFrom })
      .from(erpPriceTableVersion)
      .where(and(inArray(erpPriceTableVersion.versionId, usable), isNull(erpPriceTableVersion.deletedAt)));
    return rows.map((row) => ({ versionId: row.versionId, tableCode: row.tableCode, effectiveFrom: row.effectiveFrom.toISOString() }));
  }

  /**
   * Open receivable titles of ONE customer (live rows, due date ascending) and when the latest of them was synced. No scope here:
   * the caller has already proved the customer visible (`findCustomer`). Read-only financial information (D-I).
   */
  async openTitlesOf(customerCode: number): Promise<{ titles: OpenTitle[]; syncedAt: Date | null }> {
    if (!fitsPgInt(customerCode)) return { titles: [], syncedAt: null };
    const rows = await this.db
      .select({
        nufin: erpOpenTitle.nufin,
        customerCode: erpOpenTitle.customerCode,
        companyCode: erpOpenTitle.companyCode,
        documentNumber: erpOpenTitle.documentNumber,
        dueDate: erpOpenTitle.dueDate,
        amount: erpOpenTitle.amount,
        paidAmount: erpOpenTitle.paidAmount,
        syncedAt: erpOpenTitle.syncedAt,
      })
      .from(erpOpenTitle)
      .where(and(eq(erpOpenTitle.customerCode, customerCode), isNull(erpOpenTitle.deletedAt)))
      .orderBy(asc(erpOpenTitle.dueDate), asc(erpOpenTitle.nufin));
    const syncedAt = rows.reduce<Date | null>((acc, r) => (acc === null || r.syncedAt > acc ? r.syncedAt : acc), null);
    return {
      titles: rows.map(({ syncedAt: _ignored, ...title }) => title),
      syncedAt,
    };
  }

  /**
   * When the open-titles read last SUCCEEDED (`sync_state.last_success_at`). Row `synced_at` only moves when a title changes
   * (hash-diff upsert), so it is "last change", not "last read": the financial stamp must use this instead.
   */
  async openTitlesReadAt(): Promise<Date | null> {
    const [row] = await this.db.select({ at: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, 'openTitles'));
    return row?.at ?? null;
  }

  /** Which of these (already scoped) customers have at least one overdue open title (due date before `today`). */
  /** Groups of the sellers that have customers inside the scope. */
  async sellerGroups(scope: CustomerScope): Promise<{ code: number; name: string }[]> {
    const rows = await this.db
      .selectDistinct({ code: erpPanelSeller.groupCode, name: erpPanelSeller.groupName })
      .from(erpPanelSeller)
      .innerJoin(erpCustomer, eq(erpCustomer.sellerCode, erpPanelSeller.sellerCode))
      .where(and(scopeCondition(scope), sql`${erpPanelSeller.groupCode} is not null`));
    return rows.flatMap((row) => (row.code === null ? [] : [{ code: row.code, name: row.name ?? `Grupo ${row.code}` }])).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }

  async overdueCustomerCodes(codes: readonly number[], today: string): Promise<Set<number>> {
    const usable = [...new Set(codes.filter(fitsPgInt))];
    if (usable.length === 0) return new Set();
    const rows = await this.db
      .selectDistinct({ customerCode: erpOpenTitle.customerCode })
      .from(erpOpenTitle)
      .where(
        and(
          inArray(erpOpenTitle.customerCode, usable),
          isNull(erpOpenTitle.deletedAt),
          lt(erpOpenTitle.dueDate, today),
          sql`${erpOpenTitle.amount} > ${erpOpenTitle.paidAmount}`,
        ),
      );
    return new Set(rows.map((r) => r.customerCode));
  }

  /** Display names of customers by code (order lists); the caller already selected visible orders. */
  async customerNames(codes: readonly number[]): Promise<Map<number, string>> {
    const usable = [...new Set(codes.filter(fitsPgInt))];
    if (usable.length === 0) return new Map();
    const rows = await this.db
      .select({ code: erpCustomer.code, name: erpCustomer.name })
      .from(erpCustomer)
      .where(inArray(erpCustomer.code, usable));
    return new Map(rows.map((row) => [row.code, row.name]));
  }

  /**
   * Current eligibility-relevant state of customers by code, WITHOUT a scope: only for orders the caller
   * already selected through the scope (order read model, submission revalidation). A code with no row
   * is absent from the map (= unavailable). Never exposes more than name, status flags and seller code.
   */
  async customerStates(codes: readonly number[]): Promise<Map<number, CustomerStateRow>> {
    const usable = [...new Set(codes.filter(fitsPgInt))];
    if (usable.length === 0) return new Map();
    const rows = await this.db
      .select({
        code: erpCustomer.code,
        name: erpCustomer.name,
        active: erpCustomer.active,
        blockedRaw: erpCustomer.blockedRaw,
        sellerCode: erpCustomer.sellerCode,
        priceTableCode: erpCustomer.priceTableCode,
        live: sql<boolean>`(${erpCustomer.deletedAt} is null and ${erpCustomer.isCustomer})`,
      })
      .from(erpCustomer)
      .where(inArray(erpCustomer.code, usable));
    return new Map(rows.map((row) => [row.code, row]));
  }

  /** The portfolio inside the scope (eligible customers with an owning seller): code and seller only, for goals/positivation. */
  async portfolioCustomers(scope: CustomerScope): Promise<{ customerCode: number; sellerCode: number }[]> {
    const rows = await this.db
      .select({ customerCode: erpCustomer.code, sellerCode: erpCustomer.sellerCode })
      .from(erpCustomer)
      .where(and(...this.liveCustomer(), scopeCondition(scope)));
    return rows.flatMap((row) => (row.sellerCode === null ? [] : [{ customerCode: row.customerCode, sellerCode: row.sellerCode }]));
  }

  async countCustomers(scope: CustomerScope): Promise<CustomerCounts> {
    const [row] = await this.db
      .select({
        total: sql<number>`count(*)::int`,
        withoutPriceTable: sql<number>`(count(*) filter (where ${erpCustomer.priceTableCode} is null))::int`,
      })
      .from(erpCustomer)
      .where(and(...this.liveCustomer(), scopeCondition(scope)));
    return {
      total: row?.total ?? 0,
      withoutPriceTable: row?.withoutPriceTable ?? 0,
    };
  }

  /* ---------- price tables ---------- */

  async priceTableName(code: number): Promise<string | null> {
    if (!fitsPgInt(code)) return null;
    const [row] = await this.db
      .select({ name: erpPriceTable.name })
      .from(erpPriceTable)
      .where(and(eq(erpPriceTable.code, code), isNull(erpPriceTable.deletedAt)));
    return row?.name ?? null;
  }

  /**
   * Price tables a customer may be assigned to: active, not deleted, named. The mirror already holds only tables with mobility
   * (AD_MOBILIDADE = 'S'; see `deriveReadScope`), so this is the mirror's active list ordered by name.
   */
  async listCustomerPriceTables(): Promise<{ code: number; name: string }[]> {
    const rows = await this.db
      .select({ code: erpPriceTable.code, name: erpPriceTable.name })
      .from(erpPriceTable)
      .where(and(eq(erpPriceTable.active, true), isNull(erpPriceTable.deletedAt), isNotNull(erpPriceTable.name)))
      .orderBy(asc(erpPriceTable.name), asc(erpPriceTable.code));
    return rows.map((row) => ({ code: row.code, name: row.name ?? '' }));
  }

  /** True when the code is an active, mirrored price table a customer may use. */
  async isCustomerPriceTable(code: number): Promise<boolean> {
    if (!fitsPgInt(code)) return false;
    const [row] = await this.db
      .select({ code: erpPriceTable.code })
      .from(erpPriceTable)
      .where(and(eq(erpPriceTable.code, code), eq(erpPriceTable.active, true), isNull(erpPriceTable.deletedAt)));
    return row !== undefined;
  }

  /** Stored versions of a table (superseded ones included; the domain picks the effective one). */
  async priceTableVersions(tableCode: number): Promise<PriceTableVersion[]> {
    if (!fitsPgInt(tableCode)) return [];
    const rows = await this.db
      .select({
        versionId: erpPriceTableVersion.versionId,
        tableCode: erpPriceTableVersion.tableCode,
        effectiveFrom: erpPriceTableVersion.effectiveFrom,
      })
      .from(erpPriceTableVersion)
      .where(and(eq(erpPriceTableVersion.tableCode, tableCode), isNull(erpPriceTableVersion.deletedAt)));
    return rows.map((row) => ({
      versionId: row.versionId,
      tableCode: row.tableCode,
      effectiveFrom: row.effectiveFrom.toISOString(),
    }));
  }

  /** Price rows of one version for the given products (an absent row = no price). */
  async listPrices(versionId: number, productCodes: readonly number[]): Promise<Map<number, string>> {
    const usable = [...new Set(productCodes.filter(fitsPgInt))];
    if (!fitsPgInt(versionId) || usable.length === 0) return new Map();
    const rows = await this.db
      .select({ productCode: erpListPrice.productCode, unitPrice: erpListPrice.unitPrice })
      .from(erpListPrice)
      .where(
        and(
          eq(erpListPrice.versionId, versionId),
          inArray(erpListPrice.productCode, usable),
          isNull(erpListPrice.deletedAt),
        ),
      );
    return new Map(rows.map((row) => [row.productCode, row.unitPrice]));
  }

  /* ---------- products ---------- */

  private productSelectFields() {
    return {
      code: erpProduct.code,
      description: erpProduct.description,
      reference: erpProduct.reference,
      brand: erpProduct.brand,
      unit: erpProduct.unit,
      groupCode: erpProduct.groupCode,
      groupName: erpProduct.groupName,
      usageCode: erpProduct.usageCode,
      quantityStep: erpProduct.quantityStep,
      maxDiscountPercent: erpProduct.maxDiscountPercent,
      barcode: erpProduct.barcode,
      active: erpProduct.active,
    };
  }

  /** Join condition for the price row of the effective version; with no version it never matches. */
  private priceJoin(versionId: number | null): SQL | undefined {
    const versionMatch = versionId === null ? sql`false` : eqInt(erpListPrice.versionId, versionId);
    return and(versionMatch, eq(erpListPrice.productCode, erpProduct.code), isNull(erpListPrice.deletedAt));
  }

  private sellableCondition(values: readonly string[]): SQL {
    const usage =
      values.length === 0 ? sql`false` : inArray(erpProduct.usageCode, [...values]);
    return sql`(${erpProduct.active} = true and ${erpProduct.usageCode} is not null and ${usage})`;
  }

  /** Group codes a group filter covers: the group and all its descendants; empty hierarchy table = the group alone (flat). */
  private async groupCodesOf(filter: Pick<ProductFilter, 'group' | 'groups'>): Promise<readonly number[] | undefined> {
    const wanted = groupsWanted(filter).filter((group) => group !== 0);
    if (wanted.length === 0) return undefined;
    const rows = await this.loadGroups();
    // `subtreeOf` always includes the group itself, so a flat hierarchy table still filters by it.
    return [...new Set(wanted.flatMap((group) => subtreeOf(rows, group)))];
  }

  private async loadGroups(): Promise<GroupRow[]> {
    return this.db
      .select({
        code: erpProductGroup.code,
        name: erpProductGroup.name,
        parentCode: erpProductGroup.parentCode,
        degree: erpProductGroup.degree,
        active: erpProductGroup.active,
      })
      .from(erpProductGroup)
      .where(isNull(erpProductGroup.deletedAt));
  }

  private groupCondition(filter: Pick<ProductFilter, 'group' | 'groups'>, groupCodes: readonly number[] | undefined): SQL | undefined {
    const wanted = groupsWanted(filter);
    if (wanted.length === 0) return undefined;
    // "Sem grupo": no group, or the ERP's group 0.
    const ungrouped = wanted.includes(0) ? or(isNull(erpProduct.groupCode), eq(erpProduct.groupCode, 0)) : undefined;
    const grouped = groupCodes === undefined || groupCodes.length === 0 ? undefined : inArray(erpProduct.groupCode, [...groupCodes]);
    return or(ungrouped, grouped);
  }

  private productWhere(filter: ProductFilter, versionId: number | null, groupCodes?: readonly number[]): SQL | undefined {
    const digits = filter.search === undefined ? null : digitsOf(filter.search);
    const searchCondition =
      filter.search === undefined
        ? undefined
        : or(
            containsText(erpProduct.description, filter.search),
            containsText(erpProduct.reference, filter.search),
            digits === null ? undefined : eqInt(erpProduct.code, Number(digits)),
          );

    // Price state of the effective version: no row / zero row / positive row (same classes as the domain).
    const hasVersion = versionId !== null;
    let priceCondition: SQL | undefined;
    if (filter.priceState === 'none') priceCondition = hasVersion ? isNull(erpListPrice.productCode) : undefined;
    else if (filter.priceState === 'zero')
      priceCondition = hasVersion ? sql`${erpListPrice.unitPrice} = 0` : sql`false`;
    else if (filter.priceState === 'priced')
      priceCondition = hasVersion ? sql`${erpListPrice.unitPrice} > 0` : sql`false`;

    const sellable = this.sellableCondition(filter.sellableUsageValues);
    return and(
      isNull(erpProduct.deletedAt),
      filter.showInactive ? undefined : eq(erpProduct.active, true),
      // Owner ruling 2026-11-13: without an explicit diagnostic price state, only products with a price above zero.
      filter.priceState !== undefined ? undefined : hasVersion ? sql`${erpListPrice.unitPrice} > 0` : sql`false`,
      this.groupCondition(filter, groupCodes),
      filter.sellable === undefined ? undefined : filter.sellable ? sellable : not(sellable),
      priceCondition,
      searchCondition,
    );
  }

  async listProducts(
    filter: ProductFilter,
    versionId: number | null,
    page: Page,
  ): Promise<{ rows: PricedProductRow[]; total: number }> {
    const groupCodes = await this.groupCodesOf(filter);
    const where = this.productWhere(filter, versionId, groupCodes);
    const order =
      filter.sort === 'description'
        ? [asc(erpProduct.description), asc(erpProduct.code)]
        : filter.sort === '-description'
          ? [desc(erpProduct.description), desc(erpProduct.code)]
          : filter.sort === 'code'
            ? [asc(erpProduct.code)]
            : [desc(erpProduct.code)];
    const [rows, total] = await Promise.all([
      this.db
        .select({ ...this.productSelectFields(), unitPrice: erpListPrice.unitPrice })
        .from(erpProduct)
        .leftJoin(erpListPrice, this.priceJoin(versionId))
        .where(where)
        .orderBy(...order)
        .limit(page.pageSize)
        .offset(offsetOf(page.page, page.pageSize)),
      this.countProducts(filter, versionId, groupCodes),
    ]);
    return { rows, total };
  }

  async countProducts(filter: ProductFilter, versionId: number | null, resolvedGroupCodes?: readonly number[]): Promise<number> {
    const groupCodes = resolvedGroupCodes ?? (await this.groupCodesOf(filter));
    const [row] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(erpProduct)
      .leftJoin(erpListPrice, this.priceJoin(versionId))
      .where(this.productWhere(filter, versionId, groupCodes));
    return row?.total ?? 0;
  }

  /** One live product with its price row in the effective version (visibility rules are the caller's). */
  async findProduct(code: number, versionId: number | null): Promise<PricedProductRow | null> {
    if (!fitsPgInt(code)) return null;
    const [row] = await this.db
      .select({ ...this.productSelectFields(), unitPrice: erpListPrice.unitPrice })
      .from(erpProduct)
      .leftJoin(erpListPrice, this.priceJoin(versionId))
      .where(and(isNull(erpProduct.deletedAt), eq(erpProduct.code, code)))
      .limit(1);
    return row ?? null;
  }

  /**
   * Live products whose code is one of `codes`, or whose reference is exactly one of `references`
   * (`=`, case-sensitive: no LIKE, no normalization), each with its price row in the effective
   * version. One parametrized query for the whole batch, ordered by code. The caller applies the
   * visibility rules and decides what an identifier resolved to.
   */
  async findProductsByIdentifiers(
    codes: readonly number[],
    references: readonly string[],
    versionId: number | null,
  ): Promise<PricedProductRow[]> {
    const usableCodes = [...new Set(codes.filter(fitsPgInt))];
    const usableReferences = [...new Set(references)];
    if (usableCodes.length === 0 && usableReferences.length === 0) return [];
    const matches = or(
      usableCodes.length === 0 ? undefined : sql`${erpProduct.code} = any(${sql.param(usableCodes)}::int[])`,
      usableReferences.length === 0 ? undefined : sql`${erpProduct.reference} = any(${sql.param(usableReferences)}::text[])`,
    );
    return this.db
      .select({ ...this.productSelectFields(), unitPrice: erpListPrice.unitPrice })
      .from(erpProduct)
      .leftJoin(erpListPrice, this.priceJoin(versionId))
      .where(and(isNull(erpProduct.deletedAt), matches))
      .orderBy(asc(erpProduct.code));
  }

  /**
   * Codes (among `codes`) of products the mirror holds only as removed rows: the product is no longer in the mobility-filtered
   * read (AD_MOBILIDADE no longer 'S', or gone from the ERP). Used to tell "Produto sem mobilidade" from "unknown" (owner ruling 2026-11-13).
   */
  async findRemovedProductCodes(codes: readonly number[]): Promise<Set<number>> {
    const usable = [...new Set(codes.filter(fitsPgInt))];
    if (usable.length === 0) return new Set();
    const live = await this.findProducts(usable);
    const liveCodes = new Set(live.map((row) => row.code));
    const rows = await this.db
      .select({ code: erpProduct.code })
      .from(erpProduct)
      .where(and(isNotNull(erpProduct.deletedAt), inArray(erpProduct.code, usable)));
    return new Set(rows.map((row) => row.code).filter((code) => !liveCodes.has(code)));
  }

  /** Live products by code (order lines). */
  async findProducts(codes: readonly number[]): Promise<ProductRow[]> {
    const usable = [...new Set(codes.filter(fitsPgInt))];
    if (usable.length === 0) return [];
    return this.db
      .select(this.productSelectFields())
      .from(erpProduct)
      .where(and(isNull(erpProduct.deletedAt), inArray(erpProduct.code, usable)));
  }


  /** Parent of every live product group (TGFGRU hierarchy, `null` at the top): the input of the discount-limit resolver. */
  async groupParentMap(): Promise<Map<number, number | null>> {
    const rows = await this.loadGroups();
    return new Map(rows.map((row) => [row.code, row.parentCode ?? null]));
  }

  /** Group and DESCMAX of the given products (the facts the per-seller discount limit resolves against). */
  async productDiscountFacts(productCodes: readonly number[]): Promise<Map<number, { groupCode: number | null; maxDiscountPercent: string | null }>> {
    const usable = [...new Set(productCodes.filter(fitsPgInt))];
    const facts = new Map<number, { groupCode: number | null; maxDiscountPercent: string | null }>();
    if (usable.length === 0) return facts;
    const rows = await this.db
      .select({ code: erpProduct.code, groupCode: erpProduct.groupCode, maxDiscountPercent: erpProduct.maxDiscountPercent })
      .from(erpProduct)
      .where(and(inArray(erpProduct.code, usable), isNull(erpProduct.deletedAt)));
    for (const row of rows) facts.set(row.code, { groupCode: row.groupCode ?? null, maxDiscountPercent: row.maxDiscountPercent ?? null });
    return facts;
  }

  /** Barcodes (EAN) of the products, for the order document. Products without one are absent. */
  async productBarcodes(productCodes: readonly number[]): Promise<Map<number, string>> {
    const usable = [...new Set(productCodes.filter(fitsPgInt))];
    const barcodes = new Map<number, string>();
    if (usable.length === 0) return barcodes;
    const rows = await this.db
      .select({ code: erpProduct.code, barcode: erpProduct.barcode })
      .from(erpProduct)
      .where(and(inArray(erpProduct.code, usable), isNull(erpProduct.deletedAt)));
    for (const row of rows) if (row.barcode !== null) barcodes.set(row.code, row.barcode);
    return barcodes;
  }

  /** IPI codes of the products and the mirrored rates (display estimate, D-D). Products without a code are absent. */
  async ipiLookup(productCodes: readonly number[]): Promise<{ codes: Map<number, number>; rates: Map<number, IpiRate> }> {
    const usable = [...new Set(productCodes.filter(fitsPgInt))];
    const codes = new Map<number, number>();
    const rates = new Map<number, IpiRate>();
    if (usable.length === 0) return { codes, rates };
    const products = await this.db
      .select({ code: erpProduct.code, ipiCode: erpProduct.ipiCode })
      .from(erpProduct)
      .where(and(isNull(erpProduct.deletedAt), inArray(erpProduct.code, usable)));
    for (const product of products) if (product.ipiCode !== null) codes.set(product.code, product.ipiCode);
    const wanted = [...new Set(codes.values())];
    if (wanted.length === 0) return { codes, rates };
    const rows = await this.db
      .select()
      .from(erpIpiRate)
      .where(and(isNull(erpIpiRate.deletedAt), inArray(erpIpiRate.code, wanted)));
    for (const row of rows) {
      rates.set(row.code, { code: row.code, percentual: row.percentual, byTariff: row.byTariff, description: row.description, rateMissing: row.rateMissing });
    }
    return { codes, rates };
  }

  /** Active carriers, ordered by name (D-C). Code and name only. */
  async listCarriers(): Promise<{ code: number; name: string }[]> {
    return this.db
      .select({ code: erpCarrier.code, name: erpCarrier.name })
      .from(erpCarrier)
      .where(and(isNull(erpCarrier.deletedAt), eq(erpCarrier.active, true)))
      .orderBy(asc(erpCarrier.name), asc(erpCarrier.code));
  }

  /** ERP cities (not deleted), ordered by UF then name. Reference data for the customer registration picker. */
  async listCities(): Promise<{ code: number; name: string; uf: string; ibge: string | null }[]> {
    return this.db
      .select({ code: erpCity.code, name: erpCity.name, uf: erpCity.uf, ibge: erpCity.ibge })
      .from(erpCity)
      .where(isNull(erpCity.deletedAt))
      .orderBy(asc(erpCity.uf), asc(erpCity.name), asc(erpCity.code));
  }

  async listNeighborhoods(): Promise<{ code: number; name: string }[]> {
    return this.db
      .select({ code: erpNeighborhood.code, name: erpNeighborhood.name })
      .from(erpNeighborhood)
      .where(isNull(erpNeighborhood.deletedAt))
      .orderBy(asc(erpNeighborhood.name), asc(erpNeighborhood.code));
  }

  async listStreets(): Promise<{ code: number; name: string; kind: string | null }[]> {
    return this.db
      .select({ code: erpStreet.code, name: erpStreet.name, kind: erpStreet.kind })
      .from(erpStreet)
      .where(isNull(erpStreet.deletedAt))
      .orderBy(asc(erpStreet.name), asc(erpStreet.code));
  }

  /**
   * The ERP's own answer for a CEP (TSICEP, mirrored): the city (name, UF) and, when the ERP links them, the neighborhood and
   * street. Null when the CEP is not mirrored or its city is gone. `street` is "TYPE NAME" when the ERP stores a type.
   */
  async findPostalCode(cep: string): Promise<{
    cityCode: number;
    city: string;
    uf: string;
    neighborhoodCode: number | null;
    neighborhood: string | null;
    streetCode: number | null;
    street: string | null;
  } | null> {
    const key = Number(cep);
    if (!/^\d{8}$/.test(cep) || !fitsPgInt(key)) return null;
    const [link] = await this.db
      .select({ cityCode: erpPostalCode.cityCode, neighborhoodCode: erpPostalCode.neighborhoodCode, streetCode: erpPostalCode.streetCode })
      .from(erpPostalCode)
      .where(and(eq(erpPostalCode.cep, key), isNull(erpPostalCode.deletedAt)))
      .limit(1);
    if (link === undefined) return null;
    const [city] = await this.db
      .select({ name: erpCity.name, uf: erpCity.uf })
      .from(erpCity)
      .where(and(eq(erpCity.code, link.cityCode), isNull(erpCity.deletedAt)))
      .limit(1);
    if (city === undefined) return null;
    const [neighborhood] =
      link.neighborhoodCode > 0
        ? await this.db
            .select({ name: erpNeighborhood.name })
            .from(erpNeighborhood)
            .where(and(eq(erpNeighborhood.code, link.neighborhoodCode), isNull(erpNeighborhood.deletedAt)))
            .limit(1)
        : [];
    const [street] =
      link.streetCode > 0
        ? await this.db
            .select({ name: erpStreet.name, kind: erpStreet.kind })
            .from(erpStreet)
            .where(and(eq(erpStreet.code, link.streetCode), isNull(erpStreet.deletedAt)))
            .limit(1)
        : [];
    return {
      cityCode: link.cityCode,
      city: city.name,
      uf: city.uf,
      neighborhoodCode: neighborhood === undefined ? null : link.neighborhoodCode,
      neighborhood: neighborhood?.name ?? null,
      streetCode: street === undefined ? null : link.streetCode,
      street: street === undefined ? null : street.kind === null ? street.name : `${street.kind} ${street.name}`,
    };
  }

  /** Whether the code is a live (not deleted) mirrored row of the address registry (validation of a registration, P-08). */
  async addressCodeExists(table: 'city' | 'neighborhood' | 'street', code: number): Promise<boolean> {
    if (!fitsPgInt(code)) return false;
    const target = table === 'city' ? erpCity : table === 'neighborhood' ? erpNeighborhood : erpStreet;
    const rows = await this.db
      .select({ code: target.code })
      .from(target)
      .where(and(eq(target.code, code), isNull(target.deletedAt)))
      .limit(1);
    return rows.length > 0;
  }

  /** Whether the code is an active, not-deleted mirrored carrier (validation of the order carrier). */
  async carrierIsActive(code: number): Promise<boolean> {
    if (!fitsPgInt(code)) return false;
    const rows = await this.db
      .select({ code: erpCarrier.code })
      .from(erpCarrier)
      .where(and(eq(erpCarrier.code, code), isNull(erpCarrier.deletedAt), eq(erpCarrier.active, true)))
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Groups for the Grupo > Subgrupo > Linha filter. While `erp_product_group` is empty (new table, before its first sync) it falls
   * back to the flat list derived from the products (`hierarchical: false`, no parent). `hasUngrouped` = some counted product has
   * no group (null or 0), which makes the client offer "Sem grupo".
   */
  async listProductGroups(showInactive: boolean): Promise<{ items: GroupNode[]; hierarchical: boolean; hasUngrouped: boolean }> {
    const counted = and(isNull(erpProduct.deletedAt), showInactive ? undefined : eq(erpProduct.active, true));
    const [rows, groups, ungrouped] = await Promise.all([
      this.db
        .select({ code: erpProduct.groupCode, name: sql<string | null>`max(${erpProduct.groupName})` })
        .from(erpProduct)
        .where(and(counted, isNotNull(erpProduct.groupCode), sql`${erpProduct.groupCode} <> 0`))
        .groupBy(erpProduct.groupCode),
      this.loadGroups(),
      this.db
        .select({ one: sql<number>`1` })
        .from(erpProduct)
        .where(and(counted, or(isNull(erpProduct.groupCode), eq(erpProduct.groupCode, 0))))
        .limit(1),
    ]);
    const hasUngrouped = ungrouped.length > 0;
    if (groups.length === 0) {
      const flat = rows.flatMap((row) =>
        row.code === null
          ? []
          : [{ code: row.code, name: row.name ?? `Grupo ${row.code}`, parentCode: null, degree: 1, hasChildren: false, subtreeCodes: [row.code] }],
      );
      flat.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.code - b.code);
      return { items: flat, hierarchical: false, hasUngrouped };
    }
    const withProducts = new Set(rows.flatMap((row) => (row.code === null ? [] : [row.code])));
    return { items: visibleGroups(groups, withProducts), hierarchical: true, hasUngrouped };
  }
}
