import type { MirrorEntity } from './mirror-entities.js';

/**
 * Default cron of each mirror job. These are the frequencies PROPOSED by the spec (RF-SNK-1) and
 * recorded in `docs/sankhya-spike.md` §4; they stay proposals until the Sankhya request limits are
 * measured (S0.2, spike §5). Overridable per installation with the `SYNC_CRON_*` variables.
 */
export const DEFAULT_MIRROR_CRONS = {
  sellers: '*/15 * * * *',
  /** RT-1 (owner ruling 2026-11-25): short reference cycles so the clients stop depending on a manual refresh. */
  customers: '*/5 * * * *',
  products: '*/10 * * * *',
  prices: '*/5 * * * *',
  /** Open receivable titles (read-only financial information, D-I): every 30 minutes. */
  openTitles: '*/30 * * * *',
  /** Sales history (read-only aggregates over a 12-month window, heavy ERP read): once a day, off-hours (PROPOSED). */
  salesHistory: '15 3 * * *',
  /** Address registry (cities, neighborhoods, streets): changes rarely, read every 6 hours. */
  addresses: '20 */6 * * *',
  /** Seller goals, sales and positivation reads (whole-snapshot replace): every 5 minutes, the cycle of the order mirror, so the Realizado follows the orders (owner 2026-12-04). */
  goals: '*/5 * * * *',
  /** Management panel: sales and open orders (36-month aggregates). */
  panel: '*/15 * * * *',
  /** Management panel: products per seller and seller identity. */
  panelSlow: '40 * * * *',
  /** Management panel: purchases per customer (whole history). */
  panelPurchases: '7 * * * *',
  /** Management panel: customer x product of 13 months, heavy read, three times a day (UTC hours). */
  panelCustomerProducts: '23 8,15,23 * * *',
  /** Management panel: commission through the ERP functions, three times a day (UTC hours). */
  panelCommission: '52 9,14,19 * * *',
  /** Management panel: item sales of 13 months (ABC curve). Same 15-minute cadence as the invoiced so both close during the open month (owner 2026-12-09; one read takes about 45 s), offset by 8 minutes from it. */
  panelItemSales: '8,23,38,53 * * * *',
  ownerStock: '12,42 * * * *',
  ownerSales: '18 * * * *',
} as const;

export interface MirrorScheduleSettings {
  readonly SYNC_MIRROR_ENABLED: boolean;
  readonly SYNC_CRON_SELLERS: string;
  readonly SYNC_CRON_CUSTOMERS: string;
  readonly SYNC_CRON_PRODUCTS: string;
  readonly SYNC_CRON_PRICES: string;
  /** Open receivable titles; defaults to `DEFAULT_MIRROR_CRONS.openTitles` when absent. */
  readonly SYNC_CRON_OPEN_TITLES?: string;
  /** Sales history; defaults to `DEFAULT_MIRROR_CRONS.salesHistory` when absent. */
  readonly SYNC_CRON_SALES_HISTORY?: string;
  /** True only when at least one sale TOP is configured (CFG-3). Absent/false = the sales-history entities have no schedule. */
  readonly SALES_HISTORY_CONFIGURED?: boolean;
  /** Targeted login-directory mirror (`sellers` + `directoryUsers` only). Independent of `SYNC_MIRROR_ENABLED`. */
  readonly AUTH_DIRECTORY_SYNC_ENABLED?: boolean;
  readonly AUTH_DIRECTORY_SYNC_CRON?: string;
}

/** The only entities the Sankhya-only login needs: the user -> seller relation and the seller list. Read-only. */
export const AUTH_DIRECTORY_ENTITIES = ['sellers', 'directoryUsers'] as const satisfies readonly MirrorEntity[];

/** Entities to enqueue once when the worker starts, so the first login never waits for the first cron tick. */
export function startupSyncEntities(settings: Partial<MirrorScheduleSettings>): readonly MirrorEntity[] {
  return settings.AUTH_DIRECTORY_SYNC_ENABLED === true ? AUTH_DIRECTORY_ENTITIES : [];
}

/** `null` = the entity has no schedule (disabled); it can still be run by hand (`sync:once`). */
export type MirrorSchedules = Readonly<Record<MirrorEntity, string | null>>;

export function mirrorSchedulesFromSettings(settings: MirrorScheduleSettings): MirrorSchedules {
  if (!settings.SYNC_MIRROR_ENABLED) {
    // Full mirror off: only the login directory may still run, and only sellers + directoryUsers (never customers, products or prices).
    if (settings.AUTH_DIRECTORY_SYNC_ENABLED === true) {
      const cron = settings.AUTH_DIRECTORY_SYNC_CRON ?? DEFAULT_MIRROR_CRONS.sellers;
      return { sellers: cron, customers: null, products: null, priceTables: null, priceTableVersions: null, listPrices: null, directoryUsers: cron, carriers: null, ipiRates: null, openTitles: null, productGroups: null, salesHistoryMonthly: null, salesHistoryCustomerProduct: null, cities: null, neighborhoods: null, streets: null, postalCodes: null, sellerGoals: null, positivationOrders: null, saleOrderTotals: null, managementInvoiced: null, managementOrders: null, managementProducts: null, managementSellers: null, managementPurchases: null, managementCustomerProducts: null, managementCommission: null, managementItemSales: null, ownerStock: null, ownerSoldProducts: null, ownerOrderLines: null, ownerExcludedItems: null };
    }
    return { sellers: null, customers: null, products: null, priceTables: null, priceTableVersions: null, listPrices: null, directoryUsers: null, carriers: null, ipiRates: null, openTitles: null, productGroups: null, salesHistoryMonthly: null, salesHistoryCustomerProduct: null, cities: null, neighborhoods: null, streets: null, postalCodes: null, sellerGoals: null, positivationOrders: null, saleOrderTotals: null, managementInvoiced: null, managementOrders: null, managementProducts: null, managementSellers: null, managementPurchases: null, managementCustomerProducts: null, managementCommission: null, managementItemSales: null, ownerStock: null, ownerSoldProducts: null, ownerOrderLines: null, ownerExcludedItems: null };
  }
  const salesHistoryCron = settings.SALES_HISTORY_CONFIGURED === true ? (settings.SYNC_CRON_SALES_HISTORY ?? DEFAULT_MIRROR_CRONS.salesHistory) : null;
  return {
    sellers: settings.SYNC_CRON_SELLERS,
    customers: settings.SYNC_CRON_CUSTOMERS,
    products: settings.SYNC_CRON_PRODUCTS,
    // One knob for the whole price model: tables, versions and list prices move together.
    priceTables: settings.SYNC_CRON_PRICES,
    priceTableVersions: settings.SYNC_CRON_PRICES,
    listPrices: settings.SYNC_CRON_PRICES,
    // The user -> seller relation moves with the seller list: one knob.
    directoryUsers: settings.SYNC_CRON_SELLERS,
    // Carriers are partners flagged in the same registry as customers: they move with that knob.
    carriers: settings.SYNC_CRON_CUSTOMERS,
    // IPI rates are price-side reference data: they move with the price tables (D-D).
    ipiRates: settings.SYNC_CRON_PRICES,
    // Open titles move on their own 30-minute schedule (D-I).
    openTitles: settings.SYNC_CRON_OPEN_TITLES ?? DEFAULT_MIRROR_CRONS.openTitles,
    // The group hierarchy classifies products: it moves with the product knob.
    productGroups: settings.SYNC_CRON_PRODUCTS,
    // Sales history: its own daily schedule, and only when the TOP configuration exists (the two tables move together).
    salesHistoryMonthly: salesHistoryCron,
    salesHistoryCustomerProduct: salesHistoryCron,
    // The address registry (cities, neighborhoods, streets) changes rarely: its own slow default cycle.
    cities: DEFAULT_MIRROR_CRONS.addresses,
    neighborhoods: DEFAULT_MIRROR_CRONS.addresses,
    streets: DEFAULT_MIRROR_CRONS.addresses,
    postalCodes: DEFAULT_MIRROR_CRONS.addresses,
    // Seller goals (small table, read-only mirror of the ERP goal screen): its own slow cycle.
    sellerGoals: DEFAULT_MIRROR_CRONS.goals,
    // Billed mobility orders (goal positivation): same slow cycle as the goals.
    positivationOrders: DEFAULT_MIRROR_CRONS.goals,
    // Sale-order month totals: same slow cycle (needs SALES_ORDER_REALIZED_TOPS, else the run reports not_configured).
    saleOrderTotals: DEFAULT_MIRROR_CRONS.goals,
    // Management panel (manager only): heavier aggregates, slower than the goals cycle.
    managementInvoiced: DEFAULT_MIRROR_CRONS.panel,
    managementOrders: DEFAULT_MIRROR_CRONS.panel,
    managementProducts: DEFAULT_MIRROR_CRONS.panelSlow,
    managementSellers: DEFAULT_MIRROR_CRONS.panelSlow,
    managementPurchases: DEFAULT_MIRROR_CRONS.panelPurchases,
    managementCustomerProducts: DEFAULT_MIRROR_CRONS.panelCustomerProducts,
    // Without a configured commission function the run reports not_configured.
    managementCommission: DEFAULT_MIRROR_CRONS.panelCommission,
    managementItemSales: DEFAULT_MIRROR_CRONS.panelItemSales,
    // Owner view: stock twice an hour; sales by product and invoiced order items once an hour.
    ownerStock: DEFAULT_MIRROR_CRONS.ownerStock,
    ownerSoldProducts: DEFAULT_MIRROR_CRONS.ownerSales,
    ownerOrderLines: DEFAULT_MIRROR_CRONS.ownerSales,
    ownerExcludedItems: DEFAULT_MIRROR_CRONS.ownerSales,
  };
}
