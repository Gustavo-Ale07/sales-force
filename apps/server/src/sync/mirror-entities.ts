import {
  erpCustomer,
  erpDirectoryUser,
  erpOwnerExcludedItem,
  erpOwnerOrderLine,
  erpOwnerSoldProduct,
  erpOwnerStock,
  erpCarrier,
  erpCity,
  erpNeighborhood,
  erpStreet,
  erpPostalCode,
  erpIpiRate,
  erpOpenTitle,
  erpListPrice,
  erpPriceTable,
  erpPriceTableVersion,
  erpProduct,
  erpProductGroup,
  erpSalesHistoryCustomerProduct,
  erpSalesHistoryMonthly,
  erpPositivationOrder,
  erpSaleOrderTotal,
  erpSellerGoal,
  erpSeller,
  erpPanelInvoicedWeek,
  erpPanelBalance,
  erpPanelBalanceOrder,
  erpPanelOrderBalance,
  erpPanelProductMonth,
  erpPanelSeller,
  erpPanelPurchaseMonth,
  erpPanelCustomerProductMonth,
  erpPanelCommission,
  erpPanelCommissionBilling,
  erpPanelCommissionNote,
  erpPanelDocument,
  erpPanelCommissionLine,
  erpPanelItemSale,
  erpPanelProductName,
  erpCommissionRule,
  erpCommissionBand,
  erpCommissionRuleGroup,
  erpCommissionRuleSeller,
  erpCommissionCheck,
} from '@salesforce/db';
import {
  checkCommissionLines,
  classifySalesHistoryTop,
  commissionBucketsFromNotes,
  commissionNotesFromLines,
  invoicedWeeksFromDocuments,
  mergeCommissionLines,
  orderBalancesFromDocuments,
} from '@salesforce/domain';
import type { MergedCommissionLine, PanelCommissionLine, PanelDocument } from '@salesforce/domain';
import { eq, sql, type SQL } from 'drizzle-orm';
import type { Carrier, City, Neighborhood, Street, PostalCodeEntry, Customer, OpenTitle, DirectoryUser, ListPrice, PriceTable, PriceTableVersion, Product, ProductGroup, Seller } from '@salesforce/domain';
import { salesHistoryReadConfig, type SalesHistorySyncConfig } from './sales-history-config.js';
import {
  SankhyaGatewayError,
  type GatewayDescription,
  type ManagementCommissionRule,
  type ManagementSellerConfig,
  type ReadEntity,
  type ReadOptions,
  type ReadScope,
  type SankhyaReadPort,
  type Snapshot,
} from '@salesforce/sankhya';
import type { PgTable } from 'drizzle-orm/pg-core';
import { businessDay } from '../management/context.service.js';
import type { Queryable } from './sync-state.js';

/**
 * Mirror entities of Phase 0 (roadmap WP 0.8, Q-02): sellers, customers/portfolio, products and price
 * tables. Financial titles, sales documents and goals are NOT mirrored here (Q-02 is open).
 *
 * Each spec maps the Sales Force-shaped gateway output onto the columns of one `erp_*` table. Only
 * columns the gateway actually provides are written: a column the gateway does not deliver yet (for
 * example `erp_customer.city`) is left untouched, never defaulted.
 */
export const MIRROR_ENTITIES = [
  'sellers',
  'customers',
  'products',
  'priceTables',
  'priceTableVersions',
  'listPrices',
  // Appended last: the entity lock key is the position in this list (never reorder).
  'directoryUsers',
  'carriers',
  'ipiRates',
  'openTitles',
  'productGroups',
  'salesHistoryMonthly',
  'salesHistoryCustomerProduct',
  // ERP address registry for the customer registration (appended: never reorder, the lock key is the position).
  'cities',
  'neighborhoods',
  'streets',
  'postalCodes',
  // Seller goals (RF-GOL-1), appended: never reorder, the lock key is the position.
  'sellerGoals',
  // Installation parameters and seller discount rules registered inside the ERP (AD_FORCECFG / AD_FORCELIMDESC), appended: never reorder.
  // Billed mobility orders for the goal positivation (read-only), appended: never reorder.
  'positivationOrders',
  // Month totals of the sale orders (realized of the goals, owner ruling 2026-12-02), appended: never reorder.
  'saleOrderTotals',
  // Management panel summaries (manager only; never part of any device sync), appended: never reorder.
  'managementInvoiced',
  'managementOrders',
  'managementProducts',
  'managementSellers',
  // Management panel tabs (customers, regions, commission), appended: never reorder.
  'managementPurchases',
  'managementCustomerProducts',
  'managementCommission',
  // Invoiced item value of the ABC curve (manager only), appended: never reorder.
  'managementItemSales',
  // Owner view (own permission; never part of any device sync), appended: never reorder.
  'ownerStock',
  'ownerSoldProducts',
  'ownerOrderLines',
  'ownerExcludedItems',
] as const satisfies readonly ReadEntity[];

export type MirrorEntity = (typeof MIRROR_ENTITIES)[number];

/**
 * Entities mirrored as an ATOMIC SNAPSHOT REPLACEMENT instead of a hash-diff upsert (sales history): the whole window is read
 * into memory, then the table is emptied and refilled in ONE transaction. They have no content hash, soft delete or seen table.
 */
export const SNAPSHOT_REPLACE_ENTITIES = ['salesHistoryMonthly', 'salesHistoryCustomerProduct', 'sellerGoals', 'positivationOrders', 'saleOrderTotals', 'managementInvoiced', 'managementOrders', 'managementProducts', 'managementSellers', 'managementPurchases', 'managementCustomerProducts', 'managementCommission', 'managementItemSales', 'ownerStock', 'ownerSoldProducts', 'ownerOrderLines', 'ownerExcludedItems'] as const satisfies readonly MirrorEntity[];
export type SnapshotReplaceEntity = (typeof SNAPSHOT_REPLACE_ENTITIES)[number];
export type RowMirrorEntity = Exclude<MirrorEntity, SnapshotReplaceEntity>;

export function isSnapshotReplaceEntity(entity: MirrorEntity): entity is SnapshotReplaceEntity {
  return (SNAPSHOT_REPLACE_ENTITIES as readonly string[]).includes(entity);
}

export function isMirrorEntity(value: string): value is MirrorEntity {
  return (MIRROR_ENTITIES as readonly string[]).includes(value);
}

/** Queue of one entity's mirror job (`sync.mirror.<entity>`). */
export const MIRROR_QUEUE_PREFIX = 'sync.mirror.';
export function mirrorQueueName(entity: MirrorEntity): string {
  return `${MIRROR_QUEUE_PREFIX}${entity}`;
}

/**
 * What the sync may call: the read port only. The write port (`SankhyaWritePort`) is deliberately
 * not part of this type, so nothing in the sync can reach `submitOrder` (SNK-4, SNK-6).
 */
export type MirrorGateway = SankhyaReadPort & { describe(): GatewayDescription };

/** One mapped source row: its integer key and the columns to write (Drizzle property names). */
export interface MirrorRow {
  readonly key: readonly number[];
  readonly content: Readonly<Record<string, unknown>>;
}

/** Installation configuration of the commission mirror (names of ERP functions, never literals). */
export interface PanelCommissionConfig {
  readonly commissionFunction: string;
  readonly billingFunction: string | null;
  readonly promoTopCodes: readonly number[];
  /** Header table of the commission rules; `null` = no rule tables (no forecast). */
  readonly ruleTable: string | null;
}

export interface MirrorReadContext {
  readonly gateway: MirrorGateway;
  /** Installation-derived read limits (see `deriveReadScope`); absent = unscoped read. */
  readonly scope?: ReadScope;
  readonly description: GatewayDescription;
  /** Sales-history configuration (CFG-3); only the sales-history entities read it. */
  readonly salesHistory?: SalesHistorySyncConfig;
  /** Sale-order TOPs of the goals realized (SALES_ORDER_REALIZED_TOPS); read by saleOrderTotals and managementOrders. */
  readonly saleOrderTops?: readonly number[];
  /** Manager group and optional seller-group source; only managementSellers reads it. */
  readonly panelSellers?: ManagementSellerConfig;
  /** TOPs of the imported purchase history; only managementPurchases reads it. */
  readonly legacyHistoryTops?: readonly number[];
  /** ERP commission functions and promo TOPs; only managementCommission reads it. `null`/absent = not configured. */
  readonly panelCommission?: PanelCommissionConfig | null;
  readonly signal?: AbortSignal;
  readonly warn: (message: string) => void;
  /** D-V: rows left out per eligibility criterion (counts only); recorded in `sync_state` and the run log. */
  readonly excluded?: (entity: string, countsByCriterion: Readonly<Record<string, number>>) => void;
}

export interface MirrorEntitySpec {
  readonly entity: MirrorEntity;
  /** Gateway read that must be `supported` for this entity to run. */
  readonly requires: readonly ReadEntity[];
  /** The mirror table. Every mirror table carries the common columns `contentHash`, `syncedAt`, `deletedAt`. */
  readonly table: PgTable;
  /** Drizzle property names of the primary key columns (one or two integer columns). */
  readonly keyProps: readonly [string] | readonly [string, string];
  /** Mapped batches, in source order. The iteration is COMPLETE only when it finishes without throwing. */
  read(context: MirrorReadContext): AsyncIterable<readonly MirrorRow[]>;
}

// ---------------------------------------------------------------------------------------------
// Value guards (decimal-safe: values stay decimal strings from the gateway to the numeric column)
// ---------------------------------------------------------------------------------------------

function invalid(entity: MirrorEntity, column: string, problem: string): SankhyaGatewayError {
  // Never the value: it may be personal or commercial data.
  return new SankhyaGatewayError('validation', {
    code: 'mirror_value_out_of_range',
    message: `${entity}: column ${column} ${problem}. The row was rejected before writing; the mirror was not changed by this value.`,
  });
}

/**
 * A decimal string that fits `numeric(precision, scale)` WITHOUT rounding. PostgreSQL would round an
 * over-scaled value silently; money is never rounded by storage (DATA-3).
 */
export function fitsNumeric(value: string, precision: number, scale: number): boolean {
  const canonical = canonicalPlainDecimal(value);
  if (canonical === null) return false;
  const [integer = '', fraction = ''] = canonical.split('.');
  return integer.length <= precision - scale && fraction.length <= scale;
}

/**
 * Canonical form of an unsigned plain decimal string (`"2.5000"` -> `"2.5"`, `"007"` -> `"7"`), or
 * `null` when malformed. The same amount always hashes identically, whatever the representation.
 */
export function canonicalPlainDecimal(value: string): string | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return null;
  const integer = (match[1] ?? '').replace(/^0+(?=\d)/, '');
  const fraction = (match[2] ?? '').replace(/0+$/, '');
  return fraction === '' ? integer : `${integer}.${fraction}`;
}

function decimalColumn(
  entity: MirrorEntity,
  column: string,
  value: string | null,
  precision: number,
  scale: number,
): string | null {
  if (value === null) return null;
  if (!fitsNumeric(value, precision, scale)) {
    throw invalid(entity, column, `does not fit numeric(${precision},${scale}) without rounding`);
  }
  return canonicalPlainDecimal(value);
}

function keyColumn(entity: MirrorEntity, column: string, value: number): number {
  if (!Number.isInteger(value) || value < -2_147_483_648 || value > 2_147_483_647) {
    throw invalid(entity, column, 'is not a 32-bit integer key');
  }
  return value;
}

/** Digits only (CPF/CNPJ), as the mirror column documents; an empty result means "not reported". */
export function digitsOnly(value: string | null): string | null {
  if (value === null) return null;
  const digits = value.replace(/\D/g, '');
  return digits === '' ? null : digits;
}

function instant(entity: MirrorEntity, column: string, iso: string): Date {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw invalid(entity, column, 'is not a valid timestamp');
  return date;
}

// ---------------------------------------------------------------------------------------------
// Specs
// ---------------------------------------------------------------------------------------------

function mapped<T>(
  snapshot: Snapshot<T>,
  toRow: (row: T) => MirrorRow,
): AsyncIterable<readonly MirrorRow[]> {
  return {
    async *[Symbol.asyncIterator]() {
      for await (const batch of snapshot) yield batch.map(toRow);
    },
  };
}

function readOptions(context: MirrorReadContext): ReadOptions {
  return {
    ...(context.signal === undefined ? {} : { signal: context.signal }),
    ...(context.scope === undefined ? {} : { scope: context.scope }),
    onWarning: context.warn,
    // D-V: how many rows each eligibility criterion left out, reported in the sync warnings of the run.
    onExcluded: (entity, counts) => {
      const parts = Object.entries(counts).map(([criterion, n]) => `${criterion}: ${n}`);
      context.warn(`${entity}: left out by eligibility - ${parts.length === 0 ? 'none' : parts.join('; ')}`);
      context.excluded?.(entity, counts);
    },
  };
}

const sellers: MirrorEntitySpec = {
  entity: 'sellers',
  requires: ['sellers'],
  table: erpSeller,
  keyProps: ['code'],
  read: (context) =>
    mapped<Seller>(context.gateway.readSellers(readOptions(context)), (row) => ({
      key: [keyColumn('sellers', 'code', row.code)],
      content: { name: row.name, active: row.active, maxDiscountPercent: decimalColumn('sellers', 'maxDiscountPercent', row.maxDiscountPercent ?? null, 7, 4) },
    })),
};

const customers: MirrorEntitySpec = {
  entity: 'customers',
  requires: ['customers'],
  table: erpCustomer,
  keyProps: ['code'],
  read: (context) =>
    mapped<Customer>(context.gateway.readCustomers(readOptions(context)), (row) => ({
      key: [keyColumn('customers', 'code', row.code)],
      content: {
        name: row.name,
        tradeName: row.tradeName,
        taxId: digitsOnly(row.document),
        sellerCode: row.sellerCode,
        // NULL stays NULL: "no resolved price table", never a default table (CFG-4).
        priceTableCode: row.priceTableCode,
        creditLimit: decimalColumn('customers', 'creditLimit', row.creditLimit, 14, 2),
        active: row.active,
        // The customer snapshot lists customers only (the adapter filters the source flag).
        isCustomer: true,
        // The gateway exposes the flag as a boolean; the raw source code is not visible here.
        // Its business meaning stays configuration/domain territory (NEEDS VALIDATION S4).
        blockedRaw: row.blocked ? 'true' : 'false',
        // Read-only financial information (D-I): reported as is, absent = NULL.
        monthlyCreditLimit: decimalColumn('customers', 'monthlyCreditLimit', row.monthlyCreditLimit ?? null, 14, 2),
        blockReason: row.blockReason ?? null,
        situation: row.situation ?? null,
        // Registry data (spike §9.70) only when the source provided it; a source without it leaves the columns untouched.
        ...(row.registry === undefined
          ? {}
          : {
              phone: row.registry.phone,
              email: row.registry.email,
              city: row.registry.city,
              state: row.registry.state,
              postalCode: row.registry.postalCode,
              street: row.registry.street,
              addressNumber: row.registry.number,
              complement: row.registry.complement,
              neighborhood: row.registry.neighborhood,
            }),
      },
    })),
};

const products: MirrorEntitySpec = {
  entity: 'products',
  requires: ['products'],
  table: erpProduct,
  keyProps: ['code'],
  read: (context) => ({
    async *[Symbol.asyncIterator]() {
      // Group names are denormalized onto the product (`erp_product.group_name`). The group list is
      // small; when the gateway cannot read it yet, the name stays NULL and the code is still mirrored.
      const groupNames = new Map<number, string>();
      if (context.description.capabilities.reads.productGroups === 'supported') {
        for await (const batch of context.gateway.readProductGroups(readOptions(context))) {
          for (const group of batch) groupNames.set(group.code, group.name);
        }
      } else {
        context.warn('productGroups is not implemented by the gateway; group names are not mirrored');
      }
      yield* mapped<Product>(context.gateway.readProducts(readOptions(context)), (row) => ({
        key: [keyColumn('products', 'code', row.code)],
        content: {
          description: row.description,
          reference: row.reference,
          brand: row.brand,
          unit: row.unit,
          groupCode: row.groupCode,
          groupName: row.groupCode === null ? null : (groupNames.get(row.groupCode) ?? null),
          usageCode: row.usageCode,
          ipiCode: row.ipiCode ?? null,
          quantityStep: row.quantityStep ?? null,
          maxDiscountPercent: row.maxDiscountPercent ?? null,
          barcode: row.barcode ?? null,
          active: row.active,
        },
      }));
    },
  }),
};

const priceTables: MirrorEntitySpec = {
  entity: 'priceTables',
  requires: ['priceTables'],
  table: erpPriceTable,
  keyProps: ['code'],
  read: (context) =>
    mapped<PriceTable>(context.gateway.readPriceTables(readOptions(context)), (row) => ({
      key: [keyColumn('priceTables', 'code', row.code)],
      content: {
        name: row.name,
        active: row.active,
        originTableCode: row.originTableCode,
        percent: decimalColumn('priceTables', 'percent', row.percent, 12, 6),
      },
    })),
};

const priceTableVersions: MirrorEntitySpec = {
  entity: 'priceTableVersions',
  requires: ['priceTableVersions'],
  table: erpPriceTableVersion,
  keyProps: ['versionId'],
  read: (context) =>
    mapped<PriceTableVersion>(context.gateway.readPriceTableVersions(readOptions(context)), (row) => ({
      key: [keyColumn('priceTableVersions', 'versionId', row.versionId)],
      content: {
        tableCode: row.tableCode,
        effectiveFrom: instant('priceTableVersions', 'effectiveFrom', row.effectiveFrom),
      },
    })),
};

/**
 * List prices (P-09): only rows that exist in the ERP are written, an explicit zero stays `0`, a
 * product without a row has no row here (missing is never converted to zero). A row that
 * disappears from the source is soft-deleted, i.e. becomes "no price" again.
 */
const listPrices: MirrorEntitySpec = {
  entity: 'listPrices',
  requires: ['listPrices'],
  table: erpListPrice,
  keyProps: ['versionId', 'productCode'],
  read: (context) =>
    mapped<ListPrice>(context.gateway.readListPrices(readOptions(context)), (row) => ({
      key: [keyColumn('listPrices', 'versionId', row.versionId), keyColumn('listPrices', 'productCode', row.productCode)],
      content: { unitPrice: decimalColumn('listPrices', 'unitPrice', row.unitPrice, 18, 6) },
    })),
};


/**
 * Official ERP user -> seller relation. Only the user code and the seller code are mirrored. A user that disappears from the
 * source is soft-deleted by the mirror writer, which is how the identity module notices a removed ERP user.
 */
const directoryUsers: MirrorEntitySpec = {
  entity: 'directoryUsers',
  requires: ['directoryUsers'],
  table: erpDirectoryUser,
  keyProps: ['code'],
  read: (context) =>
    mapped<DirectoryUser>(context.gateway.readDirectoryUsers(readOptions(context)), (row) => ({
      key: [keyColumn('directoryUsers', 'code', row.code)],
      content: {
        sellerCode: row.sellerCode === null ? null : keyColumn('directoryUsers', 'sellerCode', row.sellerCode),
        groupCode: row.groupCode === null ? null : keyColumn('directoryUsers', 'groupCode', row.groupCode),
      },
    })),
};

/** Carriers (transportadoras): the optional carrier of an order is validated against this mirror (D-C). */
const carriers: MirrorEntitySpec = {
  entity: 'carriers',
  requires: ['carriers'],
  table: erpCarrier,
  keyProps: ['code'],
  read: (context) =>
    mapped<Carrier>(context.gateway.readCarriers(readOptions(context)), (row) => ({
      key: [keyColumn('carriers', 'code', row.code)],
      content: { name: row.name, active: row.active },
    })),
};

/** City registry: the customer registration picks the city code from this mirror (an unknown code is refused, P-08). */
const cities: MirrorEntitySpec = {
  entity: 'cities',
  requires: ['cities'],
  table: erpCity,
  keyProps: ['code'],
  read: (context) =>
    mapped<City>(context.gateway.readCities(readOptions(context)), (row) => ({
      key: [keyColumn('cities', 'code', row.code)],
      content: { name: row.name, uf: row.uf, ibge: row.ibge },
    })),
};

/** Neighborhood registry (optional on the registration; code 0 = none). */
const neighborhoods: MirrorEntitySpec = {
  entity: 'neighborhoods',
  requires: ['neighborhoods'],
  table: erpNeighborhood,
  keyProps: ['code'],
  read: (context) =>
    mapped<Neighborhood>(context.gateway.readNeighborhoods(readOptions(context)), (row) => ({
      key: [keyColumn('neighborhoods', 'code', row.code)],
      content: { name: row.name },
    })),
};

/** Street registry (optional on the registration; code 0 = none). */
const streets: MirrorEntitySpec = {
  entity: 'streets',
  requires: ['streets'],
  table: erpStreet,
  keyProps: ['code'],
  read: (context) =>
    mapped<Street>(context.gateway.readStreets(readOptions(context)), (row) => ({
      key: [keyColumn('streets', 'code', row.code)],
      content: { name: row.name, kind: row.kind },
    })),
};

/** Postal codes (TSICEP): the CEP -> city/neighborhood/street links. The CEP (8 digits) is the integer key; 0 = no link. */
const postalCodes: MirrorEntitySpec = {
  entity: 'postalCodes',
  requires: ['postalCodes'],
  table: erpPostalCode,
  keyProps: ['cep'],
  read: (context) =>
    mapped<PostalCodeEntry>(context.gateway.readPostalCodes(readOptions(context)), (row) => ({
      key: [keyColumn('postalCodes', 'cep', row.cep)],
      content: { cityCode: row.cityCode, neighborhoodCode: row.neighborhoodCode, streetCode: row.streetCode },
    })),
};

/** IPI rates (TGFIPI): display estimate of the IPI only (D-D). A handful of rows, read in full on every run. */
const ipiRates: MirrorEntitySpec = {
  entity: 'ipiRates',
  requires: ['ipiRates'],
  table: erpIpiRate,
  keyProps: ['code'],
  read: (context) => ({
    async *[Symbol.asyncIterator]() {
      const withoutRate: number[] = [];
      for await (const batch of context.gateway.readIpiRates(readOptions(context))) {
        yield batch.map((row) => {
          if (row.rateMissing === true) withoutRate.push(row.code);
          return {
            key: [keyColumn('ipiRates', 'code', row.code)],
            content: {
              description: row.description,
              percentual: decimalColumn('ipiRates', 'percentual', row.percentual, 9, 4),
              byTariff: row.byTariff,
              rateMissing: row.rateMissing === true,
            },
          };
        });
      }
      // H1: reported once per run (count and codes); a code without a rate is valid data, not a failure.
      if (withoutRate.length > 0) context.warn(`ipiRates: ${withoutRate.length} IPI code(s) without a rate (stored as 0.00, flagged rate_missing): ${withoutRate.join(', ')}`);
    },
  }),
};

/**
 * Open receivable titles (read-only financial information, D-I). A complete snapshot every run: a settled title is absent from the
 * next one and reconciliation soft-deletes it, so each run is a full replacement.
 */
const openTitles: MirrorEntitySpec = {
  entity: 'openTitles',
  requires: ['openTitles'],
  table: erpOpenTitle,
  keyProps: ['nufin'],
  read: (context) =>
    mapped<OpenTitle>(context.gateway.readOpenTitles(readOptions(context)), (row) => ({
      key: [keyColumn('openTitles', 'nufin', row.nufin)],
      content: {
        customerCode: keyColumn('openTitles', 'customerCode', row.customerCode),
        companyCode: row.companyCode,
        documentNumber: row.documentNumber,
        dueDate: row.dueDate,
        amount: decimalColumn('openTitles', 'amount', row.amount, 14, 2),
        paidAmount: decimalColumn('openTitles', 'paidAmount', row.paidAmount, 14, 2),
      },
    })),
};

/**
 * Product group hierarchy (TGFGRU): code, name, parent, degree, analytic and active flags. A complete snapshot every run (a
 * few hundred rows). Group 0 ("sem grupo") is never read (`CODGRUPOPROD > 0`). The hierarchy is the parent link, never a code prefix.
 */
const productGroups: MirrorEntitySpec = {
  entity: 'productGroups',
  requires: ['productGroups'],
  table: erpProductGroup,
  keyProps: ['code'],
  read: (context) =>
    mapped<ProductGroup>(context.gateway.readProductGroups(readOptions(context)), (row) => ({
      key: [keyColumn('productGroups', 'code', row.code)],
      content: {
        name: row.name,
        parentCode: row.parentCode === null ? null : keyColumn('productGroups', 'parentCode', row.parentCode),
        degree: keyColumn('productGroups', 'degree', row.degree),
        analytic: row.analytic,
        active: row.active,
      },
    })),
};

/** Spec of an atomic-replacement entity: rows are complete table rows (Drizzle property names) without `syncedAt`. */
export interface SnapshotReplaceSpec {
  readonly entity: SnapshotReplaceEntity;
  readonly requires: readonly ReadEntity[];
  readonly table: PgTable;
  read(context: MirrorReadContext): AsyncIterable<readonly Readonly<Record<string, unknown>>[]>;
  /**
   * The rows read are documents: they go to `detail.table` (only the rows matching `where` are replaced) and `table` holds the
   * summary derived from them, in the same transaction.
   */
  readonly detail?: {
    readonly table: PgTable;
    readonly where?: SQL;
    rows(read: readonly Readonly<Record<string, unknown>>[]): readonly Readonly<Record<string, unknown>>[];
    summary(read: readonly Readonly<Record<string, unknown>>[]): readonly Readonly<Record<string, unknown>>[];
  };
  /**
   * Further tables of the same entity, built from the rows read and further reads, replaced in the same transaction. Any of
   * them may legitimately be empty. Runs before the transaction (the gateway is never called inside one). `report` is logged
   * with the run: counts and flags only.
   */
  related?(context: MirrorReadContext, read: readonly Readonly<Record<string, unknown>>[]): Promise<RelatedSnapshot>;
  /** Runs last inside the replace transaction, over the rows just written. `at` is the run's finish time. */
  after?(tx: Queryable, at: Date): Promise<void>;
}

export interface RelatedSnapshot {
  readonly targets: readonly { readonly table: PgTable; readonly rows: readonly Readonly<Record<string, unknown>>[] }[];
  readonly report?: Readonly<Record<string, number | boolean>>;
}

function salesHistoryConfigOf(entity: MirrorEntity, context: MirrorReadContext): SalesHistorySyncConfig {
  if (context.salesHistory === undefined) {
    throw new SankhyaGatewayError('validation', {
      code: 'sales_history_not_configured',
      message: `${entity}: the sales-history TOP configuration is missing; the read was refused.`,
    });
  }
  return context.salesHistory;
}

/** `YYYY-MM` from the gateway -> the first day of the month, the stored `date`. */
function monthStart(entity: MirrorEntity, month: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw invalid(entity, 'month', 'is not a YYYY-MM month');
  return `${month}-01`;
}

function topKindOf(entity: MirrorEntity, topCode: number, config: SalesHistorySyncConfig): 'sale' | 'return' {
  const kind = classifySalesHistoryTop(topCode, config.tops);
  // The read is filtered to the configured TOPs, so any other code means a broken read: fail closed, never drop silently.
  if (kind === 'other') throw invalid(entity, 'topCode', 'is neither a configured sale TOP nor a configured return TOP');
  return kind;
}

function nonNegativeCount(entity: MirrorEntity, column: string, value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 2_147_483_647) throw invalid(entity, column, 'is not a non-negative 32-bit integer');
  return value;
}

function dayColumn(entity: MirrorEntity, column: string, value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(new Date(`${value}T00:00:00Z`).getTime())) {
    throw invalid(entity, column, 'is not a YYYY-MM-DD date');
  }
  return value;
}

function requiredDecimal(entity: MirrorEntity, column: string, value: string, precision: number, scale: number): string {
  const out = decimalColumn(entity, column, value, precision, scale);
  if (out === null) throw invalid(entity, column, 'is missing');
  return out;
}

/** `requiredDecimal` for columns that may be negative (returns in the commission). */
function signedDecimalColumn(entity: MirrorEntity, column: string, value: string, precision: number, scale: number): string {
  const negative = value.startsWith('-');
  const magnitude = requiredDecimal(entity, column, negative ? value.slice(1) : value, precision, scale);
  return negative && magnitude !== '0' ? `-${magnitude}` : magnitude;
}

function mappedPlain<T>(snapshot: Snapshot<T>, toRow: (row: T) => Readonly<Record<string, unknown>>): AsyncIterable<readonly Readonly<Record<string, unknown>>[]> {
  return {
    async *[Symbol.asyncIterator]() {
      for await (const batch of snapshot) yield batch.map(toRow);
    },
  };
}

const salesHistoryMonthly: SnapshotReplaceSpec = {
  entity: 'salesHistoryMonthly',
  requires: ['salesHistoryMonthly'],
  table: erpSalesHistoryMonthly,
  read: (context) => {
    const config = salesHistoryConfigOf('salesHistoryMonthly', context);
    return mappedPlain(
      context.gateway.readSalesHistoryMonthly({ ...readOptions(context), config: salesHistoryReadConfig(config) }),
      (row) => ({
        customerCode: keyColumn('salesHistoryMonthly', 'customerCode', row.customerCode),
        sellerCode: keyColumn('salesHistoryMonthly', 'sellerCode', row.sellerCode),
        month: monthStart('salesHistoryMonthly', row.month),
        topCode: keyColumn('salesHistoryMonthly', 'topCode', row.topCode),
        topKind: topKindOf('salesHistoryMonthly', row.topCode, config),
        noteCount: nonNegativeCount('salesHistoryMonthly', 'noteCount', row.noteCount),
        totalAmount: requiredDecimal('salesHistoryMonthly', 'totalAmount', row.totalAmount, 14, 2),
      }),
    );
  },
};

const salesHistoryCustomerProduct: SnapshotReplaceSpec = {
  entity: 'salesHistoryCustomerProduct',
  requires: ['salesHistoryCustomerProduct'],
  table: erpSalesHistoryCustomerProduct,
  read: (context) => {
    const config = salesHistoryConfigOf('salesHistoryCustomerProduct', context);
    return mappedPlain(
      context.gateway.readSalesHistoryCustomerProduct({ ...readOptions(context), config: salesHistoryReadConfig(config) }),
      (row) => ({
        customerCode: keyColumn('salesHistoryCustomerProduct', 'customerCode', row.customerCode),
        productCode: keyColumn('salesHistoryCustomerProduct', 'productCode', row.productCode),
        topCode: keyColumn('salesHistoryCustomerProduct', 'topCode', row.topCode),
        topKind: topKindOf('salesHistoryCustomerProduct', row.topCode, config),
        noteCount: nonNegativeCount('salesHistoryCustomerProduct', 'noteCount', row.noteCount),
        quantity: requiredDecimal('salesHistoryCustomerProduct', 'quantity', row.quantity, 18, 6),
        netAmount: requiredDecimal('salesHistoryCustomerProduct', 'netAmount', row.netAmount, 14, 2),
        lastSaleDate: dayColumn('salesHistoryCustomerProduct', 'lastSaleDate', row.lastSaleDate),
      }),
    );
  },
};

const sellerGoals: SnapshotReplaceSpec = {
  entity: 'sellerGoals',
  requires: ['sellerGoals'],
  table: erpSellerGoal,
  read: (context) =>
    mappedPlain(context.gateway.readSellerGoals(readOptions(context)), (row) => ({
      sellerCode: keyColumn('sellerGoals', 'sellerCode', row.sellerCode),
      month: monthStart('sellerGoals', row.month),
      revenueTarget: requiredDecimal('sellerGoals', 'revenueTarget', row.revenueTarget, 14, 2),
      quantityTarget: requiredDecimal('sellerGoals', 'quantityTarget', row.quantityTarget, 18, 6),
      goalScope: row.scope === 'general' ? 'general' : 'products',
    })),
};

const positivationOrders: SnapshotReplaceSpec = {
  entity: 'positivationOrders',
  requires: ['positivationOrders'],
  table: erpPositivationOrder,
  read: (context) =>
    mappedPlain(context.gateway.readPositivationOrders(readOptions(context)), (row) => ({
      customerCode: keyColumn('positivationOrders', 'customerCode', row.customerCode),
      sellerCode: keyColumn('positivationOrders', 'sellerCode', row.sellerCode),
      month: monthStart('positivationOrders', row.month),
      orderNumber: keyColumn('positivationOrders', 'orderNumber', row.orderNumber),
    })),
};

const saleOrderTotals: SnapshotReplaceSpec = {
  entity: 'saleOrderTotals',
  requires: ['saleOrderTotals'],
  table: erpSaleOrderTotal,
  read: (context) => {
    const topCodes = context.saleOrderTops ?? [];
    if (topCodes.length === 0) {
      throw new SankhyaGatewayError('validation', {
        code: 'sale_order_tops_not_configured',
        message: 'saleOrderTotals: SALES_ORDER_REALIZED_TOPS is missing; the read was refused.',
      });
    }
    return mappedPlain(context.gateway.readSaleOrderTotals({ ...readOptions(context), config: { topCodes } }), (row) => ({
      sellerCode: keyColumn('saleOrderTotals', 'sellerCode', row.sellerCode),
      month: monthStart('saleOrderTotals', row.month),
      orderCount: nonNegativeCount('saleOrderTotals', 'orderCount', row.orderCount),
      totalAmount: requiredDecimal('saleOrderTotals', 'totalAmount', row.totalAmount, 14, 2),
    }));
  },
};

/** A validated panel document, still in the domain shape (the summaries are derived from these). */
function panelDocument(entity: MirrorEntity, row: PanelDocument): PanelDocument {
  return {
    documentId: keyColumn(entity, 'nunota', row.documentId),
    number: nonNegativeCount(entity, 'number', row.number),
    sellerCode: keyColumn(entity, 'sellerCode', row.sellerCode),
    customerCode: keyColumn(entity, 'customerCode', row.customerCode),
    date: dayColumn(entity, 'date', row.date),
    month: monthStart(entity, row.month).slice(0, 7),
    weekStart: dayColumn(entity, 'weekStart', row.weekStart),
    amount: signedDecimalColumn(entity, 'amount', row.amount, 16, 2),
    orderId: row.orderId === null ? null : keyColumn(entity, 'orderNunota', row.orderId),
    orderDate: row.orderDate == null ? null : dayColumn(entity, 'orderDate', row.orderDate),
    fromEarlier: row.fromEarlier,
    billedMonth: row.billedMonth === null ? null : monthStart(entity, row.billedMonth).slice(0, 7),
  };
}

function documentRow(kind: 'invoice' | 'order', document: PanelDocument): Readonly<Record<string, unknown>> {
  const { documentId, orderId, month, billedMonth, ...rest } = document;
  return { ...rest, kind, nunota: documentId, orderNunota: orderId, month: `${month}-01`, billedMonth: billedMonth === null ? null : `${billedMonth}-01` };
}

const managementInvoiced: SnapshotReplaceSpec = {
  entity: 'managementInvoiced',
  requires: ['managementInvoiced'],
  table: erpPanelInvoicedWeek,
  read: (context) =>
    mappedPlain(context.gateway.readManagementInvoiced({ ...readOptions(context), config: {} }), (row) => ({ ...panelDocument('managementInvoiced', row) })),
  detail: {
    table: erpPanelDocument,
    where: eq(erpPanelDocument.kind, 'invoice'),
    rows: (read) => (read as unknown as readonly PanelDocument[]).map((document) => documentRow('invoice', document)),
    summary: (read) =>
      invoicedWeeksFromDocuments(read as unknown as readonly PanelDocument[]).map((week) => ({
        ...week,
        month: `${week.month}-01`,
        invoiced: requiredDecimal('managementInvoiced', 'invoiced', week.invoiced, 16, 2),
        invoicedFromEarlier: requiredDecimal('managementInvoiced', 'invoicedFromEarlier', week.invoicedFromEarlier, 16, 2),
      })),
  },
};

const managementOrders: SnapshotReplaceSpec = {
  entity: 'managementOrders',
  requires: ['managementOrders'],
  table: erpPanelOrderBalance,
  read: (context) => {
    const topCodes = context.saleOrderTops ?? [];
    if (topCodes.length === 0) {
      throw new SankhyaGatewayError('validation', {
        code: 'sale_order_tops_not_configured',
        message: 'managementOrders: SALES_ORDER_REALIZED_TOPS is missing; the read was refused.',
      });
    }
    return mappedPlain(context.gateway.readManagementOrders({ ...readOptions(context), config: { topCodes } }), (row) => ({
      ...panelDocument('managementOrders', row),
    }));
  },
  detail: {
    table: erpPanelDocument,
    where: eq(erpPanelDocument.kind, 'order'),
    rows: (read) => (read as unknown as readonly PanelDocument[]).map((document) => documentRow('order', document)),
    summary: (read) =>
      orderBalancesFromDocuments(read as unknown as readonly PanelDocument[]).map((balance) => ({
        ...balance,
        orderMonth: `${balance.orderMonth}-01`,
        billedMonth: balance.billedMonth === null ? null : `${balance.billedMonth}-01`,
        amount: requiredDecimal('managementOrders', 'amount', balance.amount, 16, 2),
      })),
  },
  after: takeMonthBalance,
};

/**
 * The previous balance of the current month (owner 2026-12-11): taken once, on the first order read after the month turns, from
 * the documents just written, and never replaced. It is everything ordered before the month and not invoiced before it.
 */
async function takeMonthBalance(tx: Queryable, at: Date): Promise<void> {
  const day = `${businessDay(at).slice(0, 7)}-01`;
  const taken = await tx.insert(erpPanelBalance).values({ month: day, takenAt: at }).onConflictDoNothing().returning({ month: erpPanelBalance.month });
  if (taken.length === 0) return;
  await tx.execute(sql`
    insert into ${erpPanelBalanceOrder} (month, nunota, seller_code, customer_code, date, amount)
    select ${day}::date, nunota, min(seller_code), min(customer_code), min(date), sum(amount)
    from ${erpPanelDocument}
    where kind = 'order' and month < ${day}::date and (billed_month is null or billed_month >= ${day}::date)
    group by nunota
    having sum(amount) > 0`);
}

const managementProducts: SnapshotReplaceSpec = {
  entity: 'managementProducts',
  requires: ['managementProducts'],
  table: erpPanelProductMonth,
  read: (context) =>
    mappedPlain(context.gateway.readManagementProducts({ ...readOptions(context), config: {} }), (row) => ({
      sellerCode: keyColumn('managementProducts', 'sellerCode', row.sellerCode),
      month: monthStart('managementProducts', row.month),
      productCode: keyColumn('managementProducts', 'productCode', row.productCode),
      amount: requiredDecimal('managementProducts', 'amount', row.value, 16, 2),
    })),
};

const managementSellers: SnapshotReplaceSpec = {
  entity: 'managementSellers',
  requires: ['managementSellers'],
  table: erpPanelSeller,
  read: (context) =>
    mappedPlain(
      context.gateway.readManagementSellers({ ...readOptions(context), config: context.panelSellers ?? { managerGroupCode: null, sellerGroup: null } }),
      (row) => ({
        sellerCode: keyColumn('managementSellers', 'sellerCode', row.sellerCode),
        nickname: row.nickname,
        userName: row.userName,
        supervisorCode: row.supervisorCode,
        supervisorName: row.supervisorName,
        regionName: row.regionName,
        groupCode: row.groupCode,
        groupName: row.groupName,
      }),
    ),
};

const managementPurchases: SnapshotReplaceSpec = {
  entity: 'managementPurchases',
  requires: ['managementPurchases'],
  table: erpPanelPurchaseMonth,
  read: (context) =>
    mappedPlain(context.gateway.readManagementPurchases({ ...readOptions(context), config: { legacyTopCodes: context.legacyHistoryTops ?? [] } }), (row) => ({
      customerCode: keyColumn('managementPurchases', 'customerCode', row.customerCode),
      month: monthStart('managementPurchases', row.month),
      amount: requiredDecimal('managementPurchases', 'amount', row.amount, 16, 2),
      documents: nonNegativeCount('managementPurchases', 'documents', row.documents),
    })),
};

const managementCustomerProducts: SnapshotReplaceSpec = {
  entity: 'managementCustomerProducts',
  requires: ['managementCustomerProducts'],
  table: erpPanelCustomerProductMonth,
  read: (context) =>
    mappedPlain(context.gateway.readManagementCustomerProducts({ ...readOptions(context), config: {} }), (row) => ({
      month: monthStart('managementCustomerProducts', row.month),
      customerCode: keyColumn('managementCustomerProducts', 'customerCode', row.customerCode),
      productCode: keyColumn('managementCustomerProducts', 'productCode', row.productCode),
      amount: requiredDecimal('managementCustomerProducts', 'amount', row.amount, 16, 2),
    })),
};

function panelCommissionOf(context: MirrorReadContext): PanelCommissionConfig {
  const config = context.panelCommission ?? null;
  if (config === null) {
    throw new SankhyaGatewayError('validation', {
      code: 'commission_not_configured',
      message: 'managementCommission: the commission function is not configured; the read was refused.',
    });
  }
  return config;
}

/** A validated commission line, still in the domain shape (notes, stored lines and the rule check derive from these). */
function commissionLine(row: PanelCommissionLine): PanelCommissionLine {
  const entity = 'managementCommission';
  return {
    documentId: keyColumn(entity, 'nunota', row.documentId),
    number: nonNegativeCount(entity, 'number', row.number),
    sellerCode: keyColumn(entity, 'sellerCode', row.sellerCode),
    customerCode: keyColumn(entity, 'customerCode', row.customerCode),
    date: dayColumn(entity, 'date', row.date),
    month: monthStart(entity, row.month).slice(0, 7),
    promo: row.promo,
    productGroup: keyColumn(entity, 'productGroup', row.productGroup),
    discountPercent: signedDecimalColumn(entity, 'discountPercent', row.discountPercent, 16, 8),
    ratePercent: signedDecimalColumn(entity, 'ratePercent', row.ratePercent, 7, 2),
    items: nonNegativeCount(entity, 'items', row.items),
    base: signedDecimalColumn(entity, 'base', row.base, 16, 2),
    discountWeight: signedDecimalColumn(entity, 'discountWeight', row.discountWeight, 22, 4),
    commission: signedDecimalColumn(entity, 'commission', row.commission, 16, 2),
  };
}

function commissionNoteRows(lines: readonly PanelCommissionLine[]) {
  const entity = 'managementCommission';
  return commissionNotesFromLines(lines).map((note) => ({
    ...note,
    discountFrom: signedDecimalColumn(entity, 'discountFrom', note.discountFrom, 7, 2),
    discountTo: signedDecimalColumn(entity, 'discountTo', note.discountTo, 7, 2),
    base: signedDecimalColumn(entity, 'base', note.base, 16, 2),
    discountWeight: signedDecimalColumn(entity, 'discountWeight', note.discountWeight, 22, 4),
    commission: signedDecimalColumn(entity, 'commission', note.commission, 16, 2),
  }));
}

function storedLineRows(source: 'invoice' | 'open', lines: readonly MergedCommissionLine[]): Readonly<Record<string, unknown>>[] {
  return lines.map(({ documentId, month, discountWeight: _weight, base, commission, ...rest }) => ({
    ...rest,
    source,
    nunota: documentId,
    month: `${month}-01`,
    base: signedDecimalColumn('managementCommission', 'base', base, 16, 2),
    commission: signedDecimalColumn('managementCommission', 'commission', commission, 16, 2),
  }));
}

function commissionRuleTargets(rules: readonly ManagementCommissionRule[]): RelatedSnapshot['targets'] {
  const entity = 'managementCommission';
  const ruleCode = (rule: ManagementCommissionRule): number => keyColumn(entity, 'ruleCode', rule.code);
  return [
    { table: erpCommissionRule, rows: rules.map((rule) => ({ code: ruleCode(rule), name: rule.name, kind: rule.kind })) },
    {
      table: erpCommissionBand,
      rows: rules.flatMap((rule) =>
        rule.bands.map((band) => ({
          ruleCode: ruleCode(rule),
          id: keyColumn(entity, 'bandId', band.id),
          rate: signedDecimalColumn(entity, 'rate', band.rate, 14, 4),
          rateType: band.rateType,
          basis: band.basis,
          ceiling: signedDecimalColumn(entity, 'ceiling', band.ceiling, 16, 4),
        })),
      ),
    },
    {
      table: erpCommissionRuleGroup,
      rows: rules.flatMap((rule) => rule.groups.map((group) => ({ ruleCode: ruleCode(rule), groupCode: keyColumn(entity, 'groupCode', group) }))),
    },
    {
      table: erpCommissionRuleSeller,
      rows: rules.flatMap((rule) => rule.sellers.map((seller) => ({ ruleCode: ruleCode(rule), sellerCode: keyColumn(entity, 'sellerCode', seller) }))),
    },
  ];
}

async function drain<T>(context: MirrorReadContext, snapshot: Snapshot<T>): Promise<T[]> {
  const rows: T[] = [];
  for await (const batch of snapshot) {
    context.signal?.throwIfAborted();
    for (const row of batch) rows.push(row);
  }
  return rows;
}

/**
 * Commission, all replaced in one transaction so a forecast never mixes versions: the invoiced lines (read), the note rows
 * and month summary derived from them, the lines of the open orders, the invoicing commission, the active rules and the
 * result of checking those rules against what the ERP function paid.
 */
const managementCommission: SnapshotReplaceSpec = {
  entity: 'managementCommission',
  requires: ['managementCommission', 'managementCommissionBilling', 'managementOpenCommission', 'managementCommissionRules'],
  table: erpPanelCommission,
  read: (context) => {
    const { commissionFunction, promoTopCodes } = panelCommissionOf(context);
    return mappedPlain(context.gateway.readManagementCommission({ ...readOptions(context), config: { commissionFunction, promoTopCodes } }), (row) => ({
      ...commissionLine(row),
    }));
  },
  detail: {
    table: erpPanelCommissionNote,
    rows: (read) =>
      commissionNoteRows(read as unknown as readonly PanelCommissionLine[]).map(({ documentId, month, ...rest }) => ({
        ...rest,
        nunota: documentId,
        month: `${month}-01`,
      })),
    summary: (read) =>
      commissionBucketsFromNotes(commissionNoteRows(read as unknown as readonly PanelCommissionLine[])).map((bucket) => ({
        ...bucket,
        month: `${bucket.month}-01`,
        base: signedDecimalColumn('managementCommission', 'base', bucket.base, 16, 2),
        discountWeight: signedDecimalColumn('managementCommission', 'discountWeight', bucket.discountWeight, 22, 4),
        commission: signedDecimalColumn('managementCommission', 'commission', bucket.commission, 16, 2),
      })),
  },
  related: async (context, read) => {
    const { commissionFunction, billingFunction, promoTopCodes, ruleTable } = panelCommissionOf(context);
    const topCodes = context.saleOrderTops ?? [];
    if (topCodes.length === 0) context.warn('no sales-order operations are configured: the commission of open orders is not mirrored');
    const invoiced = mergeCommissionLines(read as unknown as readonly PanelCommissionLine[]);
    const open = mergeCommissionLines(
      (
        await drain(
          context,
          context.gateway.readManagementOpenCommission({ ...readOptions(context), config: { commissionFunction, promoTopCodes, topCodes } }),
        )
      ).map(commissionLine),
    );
    const billing = await drain(context, context.gateway.readManagementCommissionBilling({ ...readOptions(context), config: { billingFunction } }));
    const rules = await drain(context, context.gateway.readManagementCommissionRules({ ...readOptions(context), config: { ruleTable } }));
    // Without rules there is nothing to compare: nothing is checked and the forecast stays unavailable.
    const checked =
      rules.length === 0
        ? { checked: 0, mismatched: 0 }
        : checkCommissionLines(
            rules,
            [...invoiced, ...open].map((line) => ({ ...line, groupCode: line.productGroup === 0 ? null : line.productGroup })),
          );
    const check = { ...checked, ok: checked.mismatched === 0 && checked.checked > 0 };
    return {
      targets: [
        { table: erpPanelCommissionLine, rows: [...storedLineRows('invoice', invoiced), ...storedLineRows('open', open)] },
        {
          table: erpPanelCommissionBilling,
          rows: billing.map((row) => ({
            sellerCode: keyColumn('managementCommission', 'sellerCode', row.sellerCode),
            month: monthStart('managementCommission', row.month),
            commission: signedDecimalColumn('managementCommission', 'commission', row.commission, 16, 2),
          })),
        },
        ...commissionRuleTargets(rules),
        { table: erpCommissionCheck, rows: [{ id: 1, ...check }] },
      ],
      report: {
        invoiceLines: invoiced.length,
        openLines: open.length,
        rules: rules.length,
        checkedLines: check.checked,
        mismatchedLines: check.mismatched,
        forecastAvailable: check.ok,
      },
    };
  },
};

/** ABC curve: its own entity so that its rows are never held in memory together with another large read. */
const managementItemSales: SnapshotReplaceSpec = {
  entity: 'managementItemSales',
  requires: ['managementItemSales', 'managementProductNames'],
  table: erpPanelItemSale,
  read: (context) =>
    mappedPlain(context.gateway.readManagementItemSales({ ...readOptions(context), config: {} }), (row) => ({
      month: monthStart('managementItemSales', row.month),
      sellerCode: keyColumn('managementItemSales', 'sellerCode', row.sellerCode),
      customerCode: keyColumn('managementItemSales', 'customerCode', row.customerCode),
      productCode: keyColumn('managementItemSales', 'productCode', row.productCode),
      amount: requiredDecimal('managementItemSales', 'amount', row.amount, 16, 2),
    })),
  /**
   * The names of the products of the item sales (the ABC tab shows them even for products outside the sellable catalog),
   * replaced in the same transaction. A product the ERP has no description for stores nothing.
   */
  related: async (context, read) => {
    const sold = new Set(read.map((row) => row['productCode']));
    const rows = (await drain(context, context.gateway.readManagementProductNames({ ...readOptions(context), config: {} })))
      .filter((row) => sold.has(row.productCode) && row.name.trim() !== '')
      .map((row) => ({ productCode: keyColumn('managementItemSales', 'productCode', row.productCode), name: row.name.trim() }));
    return { targets: [{ table: erpPanelProductName, rows }], report: { productNames: rows.length, productsSold: sold.size } };
  },
};

const ownerStock: SnapshotReplaceSpec = {
  entity: 'ownerStock',
  requires: ['ownerStock'],
  table: erpOwnerStock,
  read: (context) =>
    mappedPlain(context.gateway.readOwnerStock(readOptions(context)), (row) => ({
      productCode: keyColumn('ownerStock', 'productCode', row.productCode),
      onHand: signedDecimalColumn('ownerStock', 'onHand', row.onHand, 18, 4),
      reserved: signedDecimalColumn('ownerStock', 'reserved', row.reserved, 18, 4),
    })),
};

const ownerSoldProducts: SnapshotReplaceSpec = {
  entity: 'ownerSoldProducts',
  requires: ['ownerSoldProducts'],
  table: erpOwnerSoldProduct,
  read: (context) =>
    mappedPlain(context.gateway.readOwnerSoldProducts(readOptions(context)), (row) => ({
      productCode: keyColumn('ownerSoldProducts', 'productCode', row.productCode),
      quantity: requiredDecimal('ownerSoldProducts', 'quantity', row.quantity, 18, 4),
      amount: requiredDecimal('ownerSoldProducts', 'amount', row.value, 16, 2),
    })),
};

const ownerOrderLines: SnapshotReplaceSpec = {
  entity: 'ownerOrderLines',
  requires: ['ownerOrderLines'],
  table: erpOwnerOrderLine,
  read: (context) => {
    const topCodes = context.saleOrderTops ?? [];
    if (topCodes.length === 0) {
      throw new SankhyaGatewayError('validation', {
        code: 'sale_order_tops_not_configured',
        message: 'ownerOrderLines: SALES_ORDER_REALIZED_TOPS is missing; the read was refused.',
      });
    }
    return mappedPlain(context.gateway.readOwnerOrderLines({ ...readOptions(context), config: { topCodes } }), (row) => ({
      nunota: keyColumn('ownerOrderLines', 'nunota', row.documentId),
      sequence: keyColumn('ownerOrderLines', 'sequence', row.sequence),
      productCode: keyColumn('ownerOrderLines', 'productCode', row.productCode),
      invoiceDay: dayColumn('ownerOrderLines', 'invoiceDay', row.invoiceDay),
      orderedQuantity: requiredDecimal('ownerOrderLines', 'orderedQuantity', row.orderedQuantity, 18, 4),
      deliveredQuantity: requiredDecimal('ownerOrderLines', 'deliveredQuantity', row.deliveredQuantity, 18, 4),
      unitNet: requiredDecimal('ownerOrderLines', 'unitNet', row.unitNet, 18, 6),
      closed: row.closed,
    }));
  },
};

const ownerExcludedItems: SnapshotReplaceSpec = {
  entity: 'ownerExcludedItems',
  requires: ['ownerExcludedItems'],
  table: erpOwnerExcludedItem,
  read: (context) => {
    const topCodes = context.saleOrderTops ?? [];
    if (topCodes.length === 0) {
      throw new SankhyaGatewayError('validation', {
        code: 'sale_order_tops_not_configured',
        message: 'ownerExcludedItems: SALES_ORDER_REALIZED_TOPS is missing; the read was refused.',
      });
    }
    return mappedPlain(context.gateway.readOwnerExcludedItems({ ...readOptions(context), config: { topCodes } }), (row) => ({
      nunota: keyColumn('ownerExcludedItems', 'nunota', row.documentId),
      productCode: keyColumn('ownerExcludedItems', 'productCode', row.productCode),
      invoiceDay: dayColumn('ownerExcludedItems', 'invoiceDay', row.invoiceDay),
      quantity: requiredDecimal('ownerExcludedItems', 'quantity', row.quantity, 18, 4),
      amount: requiredDecimal('ownerExcludedItems', 'amount', row.value, 14, 2),
    }));
  },
};

export const SNAPSHOT_REPLACE_SPECS: Readonly<Record<SnapshotReplaceEntity, SnapshotReplaceSpec>> = {
  ownerExcludedItems,
  ownerStock,
  ownerSoldProducts,
  ownerOrderLines,
  managementPurchases,
  managementCustomerProducts,
  managementCommission,
  managementItemSales,
  salesHistoryMonthly,
  salesHistoryCustomerProduct,
  sellerGoals,
  positivationOrders,
  saleOrderTotals,
  managementInvoiced,
  managementOrders,
  managementProducts,
  managementSellers,
};

export const MIRROR_SPECS: Readonly<Record<RowMirrorEntity, MirrorEntitySpec>> = {
  sellers,
  customers,
  products,
  priceTables,
  priceTableVersions,
  listPrices,
  directoryUsers,
  carriers,
  ipiRates,
  openTitles,
  productGroups,
  cities,
  neighborhoods,
  streets,
  postalCodes,
};
