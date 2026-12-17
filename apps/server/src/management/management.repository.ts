import { Inject, Injectable } from '@nestjs/common';
import {
  erpPanelBalance,
  erpPanelBalanceOrder,
  erpPanelInvoicedWeek,
  erpPanelOrderBalance,
  erpPanelProductMonth,
  erpPanelSeller,
  erpSeller,
  erpSellerGoal,
  syncState,
  type Database,
} from '@salesforce/db';
import { shiftMonth } from '@salesforce/domain';
import type { ManagementFrozenBalance, ManagementOrderBalance, ManagementProductBucket, ManagementSalesBucket, SellerGoal } from '@salesforce/domain';
import { and, eq, gt, inArray, isNotNull, isNull, lte, or, type AnyColumn } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';
import { panelProductNames } from './product-names.js';

export type PanelSellerRecord = typeof erpPanelSeller.$inferSelect;

export interface FrozenBalance extends ManagementFrozenBalance {
  readonly rows: readonly (typeof erpPanelBalanceOrder.$inferSelect)[];
}

/** Entities that must have been read once before the panel shows any number. */
const REQUIRED_ENTITIES = ['managementInvoiced', 'managementOrders', 'managementSellers'];

const monthKey = (day: string): string => day.slice(0, 7);

/** Orders open at the end of the month (the rule of `managementMonthRows`), for the balances and for the documents behind them. */
export const openAtMonth = (orderMonth: AnyColumn, billedMonth: AnyColumn, month: string) =>
  and(lte(orderMonth, `${month}-01`), or(isNull(billedMonth), gt(billedMonth, `${month}-01`)));

/**
 * Reads of the management panel summaries. They have no row scope on purpose: the panel shows every seller to the one profile
 * allowed in (checked by the service before any read). The goals service reads the month through `month-rows.ts` and narrows it to
 * the caller's sellers before anything leaves the server; no other module reads these tables.
 */
@Injectable()
export class ManagementRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Oldest last success of the required reads; `null` while any of them never succeeded. */
  async syncedAt(): Promise<Date | null> {
    const rows = await this.db.select({ at: syncState.lastSuccessAt }).from(syncState).where(inArray(syncState.entity, REQUIRED_ENTITIES));
    const times = rows.flatMap((row) => (row.at === null ? [] : [row.at]));
    if (times.length !== REQUIRED_ENTITIES.length) return null;
    return new Date(Math.min(...times.map((time) => time.getTime())));
  }

  /** First month with invoiced sales in the summary (`YYYY-MM`), `null` while empty. Earlier months are unknown, not zero. */
  async historyStart(): Promise<string | null> {
    const [row] = await this.db.select({ month: erpPanelInvoicedWeek.month }).from(erpPanelInvoicedWeek).orderBy(erpPanelInvoicedWeek.month).limit(1);
    return row === undefined ? null : monthKey(row.month);
  }

  async sales(filter: { month: string } | { sellerCode: number }): Promise<ManagementSalesBucket[]> {
    const rows = await this.db
      .select()
      .from(erpPanelInvoicedWeek)
      .where('month' in filter ? eq(erpPanelInvoicedWeek.month, `${filter.month}-01`) : eq(erpPanelInvoicedWeek.sellerCode, filter.sellerCode));
    return rows.map((row) => ({
      sellerCode: row.sellerCode,
      month: monthKey(row.month),
      weekStart: row.weekStart,
      invoiced: row.invoiced,
      invoicedFromEarlier: row.invoicedFromEarlier,
    }));
  }

  /** Orders open at the end of the month or of the one before it (the previous balance), or every balance of one seller. */
  async orders(filter: { month: string } | { sellerCode: number }): Promise<ManagementOrderBalance[]> {
    const table = erpPanelOrderBalance;
    const rows = await this.db
      .select()
      .from(table)
      .where(
        'month' in filter
          ? or(openAtMonth(table.orderMonth, table.billedMonth, filter.month), openAtMonth(table.orderMonth, table.billedMonth, shiftMonth(filter.month, -1)))
          : eq(table.sellerCode, filter.sellerCode),
      );
    return rows.map((row) => ({
      sellerCode: row.sellerCode,
      orderMonth: monthKey(row.orderMonth),
      billedMonth: row.billedMonth === null ? null : monthKey(row.billedMonth),
      amount: row.amount,
    }));
  }

  /** The previous balance taken at the turn of the month, order by order; `null` when none was taken for it. */
  async frozen(month: string): Promise<FrozenBalance | null> {
    const day = `${month}-01`;
    const [taken] = await this.db.select({ month: erpPanelBalance.month }).from(erpPanelBalance).where(eq(erpPanelBalance.month, day));
    if (taken === undefined) return null;
    const rows = await this.db.select().from(erpPanelBalanceOrder).where(eq(erpPanelBalanceOrder.month, day));
    return { month, rows };
  }

  async goals(filter: { month: string } | { sellerCode: number }): Promise<SellerGoal[]> {
    const rows = await this.db
      .select()
      .from(erpSellerGoal)
      .where('month' in filter ? eq(erpSellerGoal.month, `${filter.month}-01`) : eq(erpSellerGoal.sellerCode, filter.sellerCode));
    return rows.map((row) => ({
      sellerCode: row.sellerCode,
      month: monthKey(row.month),
      revenueTarget: row.revenueTarget,
      quantityTarget: row.quantityTarget,
      scope: row.goalScope === 'general' ? 'general' : 'products',
    }));
  }

  async products(sellerCode: number, months: readonly string[]): Promise<ManagementProductBucket[]> {
    const rows = await this.db
      .select()
      .from(erpPanelProductMonth)
      .where(
        and(
          eq(erpPanelProductMonth.sellerCode, sellerCode),
          inArray(erpPanelProductMonth.month, months.map((month) => `${month}-01`)),
        ),
      );
    return rows.map((row) => ({ sellerCode: row.sellerCode, month: monthKey(row.month), productCode: row.productCode, value: row.amount }));
  }

  async sellers(): Promise<Map<number, PanelSellerRecord>> {
    const rows = await this.db.select().from(erpPanelSeller);
    return new Map(rows.map((row) => [row.sellerCode, row]));
  }

  /** Sellers no longer active in the ERP: kept out of the per-representative lists unless they have a value to show. */
  async inactiveSellers(): Promise<Set<number>> {
    const rows = await this.db
      .select({ code: erpSeller.code })
      .from(erpSeller)
      .where(or(eq(erpSeller.active, false), isNotNull(erpSeller.deletedAt)));
    return new Set(rows.map((row) => row.code));
  }

  async productNames(codes: readonly number[]): Promise<Map<number, string>> {
    return panelProductNames(this.db, codes);
  }
}
