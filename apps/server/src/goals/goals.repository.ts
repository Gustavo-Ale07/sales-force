import { Inject, Injectable } from '@nestjs/common';
import { erpPanelPurchaseMonth, erpPositivationOrder, erpSaleOrderTotal, erpSellerGoal, syncState, type Database } from '@salesforce/db';
import { portfolioHistory, portfolioSituation, type PortfolioPurchase } from '@salesforce/domain';
import type { CustomerScope, PositivationOrder, SaleOrderTotal, SellerGoal } from '@salesforce/domain';
import { and, eq, lte, max, type SQL } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';
import { inSellerCodes } from '../platform/sql.js';

/** Read side of the seller-goal mirror (TGFMET, read-only). The scope is pushed into the query on the goal's seller (P-21). */
@Injectable()
export class GoalsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Customers that are in the portfolio of the month: bought in the last 24 months up to it (the same rule as the management panel
   * "Carteira", owner 2026-12-09: Positivação and Carteira share one base). `null` while the purchases were never read (no filter then).
   */
  async portfolioMemberCodes(month: string): Promise<Set<number> | null> {
    const [state] = await this.db.select({ at: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, 'managementPurchases'));
    if (state?.at == null) return null;
    const rows = await this.db
      .select({ customerCode: erpPanelPurchaseMonth.customerCode, month: erpPanelPurchaseMonth.month, amount: erpPanelPurchaseMonth.amount, documents: erpPanelPurchaseMonth.documents })
      .from(erpPanelPurchaseMonth)
      .where(lte(erpPanelPurchaseMonth.month, `${month}-01`));
    const byCustomer = new Map<number, PortfolioPurchase[]>();
    for (const row of rows) {
      const list = byCustomer.get(row.customerCode);
      if (list === undefined) byCustomer.set(row.customerCode, [row]);
      else list.push(row);
    }
    const members = new Set<number>();
    for (const [code, purchases] of byCustomer) if (portfolioSituation(portfolioHistory(purchases), month) !== null) members.add(code);
    return members;
  }

  async monthGoals(scope: CustomerScope, month: string): Promise<SellerGoal[]> {
    const conditions: (SQL | undefined)[] = [
      eq(erpSellerGoal.month, `${month}-01`),
      scope.kind === 'all' ? undefined : inSellerCodes(erpSellerGoal.sellerCode, scope.sellerCodes),
    ];
    const rows = await this.db
      .select({
        sellerCode: erpSellerGoal.sellerCode,
        month: erpSellerGoal.month,
        revenueTarget: erpSellerGoal.revenueTarget,
        quantityTarget: erpSellerGoal.quantityTarget,
        goalScope: erpSellerGoal.goalScope,
      })
      .from(erpSellerGoal)
      .where(and(...conditions));
    return rows.map((row) => ({
      sellerCode: row.sellerCode,
      month: row.month.slice(0, 7),
      revenueTarget: row.revenueTarget,
      quantityTarget: row.quantityTarget,
      scope: row.goalScope === 'general' ? 'general' : 'products',
    }));
  }

  /** When the goal mirror was last replaced (null while empty). */
  async syncedAt(): Promise<Date | null> {
    const [row] = await this.db.select({ at: max(erpSellerGoal.syncedAt) }).from(erpSellerGoal);
    return row?.at ?? null;
  }

  /**
   * Billed mobility orders of the month (goal positivation). Not narrowed by seller on purpose: a portfolio customer is positivated by an
   * order of any seller (the domain counts only the portfolio of the scope). Month rows are small (one per customer and order).
   */
  async monthPositivationOrders(month: string): Promise<PositivationOrder[]> {
    const rows = await this.db
      .select({
        customerCode: erpPositivationOrder.customerCode,
        sellerCode: erpPositivationOrder.sellerCode,
        month: erpPositivationOrder.month,
        orderNumber: erpPositivationOrder.orderNumber,
      })
      .from(erpPositivationOrder)
      .where(eq(erpPositivationOrder.month, `${month}-01`));
    return rows.map((row) => ({ ...row, month: row.month.slice(0, 7) }));
  }

  /**
   * Month totals of the sale orders (realized of the goals; owner ruling 2026-12-02). Not narrowed by seller here: the domain filters by
   * the scope's seller codes, like the old billed-notes buckets.
   */
  async monthSaleOrderTotals(month: string): Promise<SaleOrderTotal[]> {
    const rows = await this.db
      .select({
        sellerCode: erpSaleOrderTotal.sellerCode,
        month: erpSaleOrderTotal.month,
        orderCount: erpSaleOrderTotal.orderCount,
        totalAmount: erpSaleOrderTotal.totalAmount,
      })
      .from(erpSaleOrderTotal)
      .where(eq(erpSaleOrderTotal.month, `${month}-01`));
    return rows.map((row) => ({ ...row, month: row.month.slice(0, 7) }));
  }

  /** When the sale-order mirror was last replaced (null while never synced). */
  async saleOrdersSyncedAt(): Promise<Date | null> {
    const [row] = await this.db.select({ at: max(erpSaleOrderTotal.syncedAt) }).from(erpSaleOrderTotal);
    return row?.at ?? null;
  }

  /** When the positivation mirror was last replaced (null while never synced: the table keeps up to 12 months, so a synced mirror is never empty in practice). */
  async positivationSyncedAt(): Promise<Date | null> {
    const [row] = await this.db.select({ at: max(erpPositivationOrder.syncedAt) }).from(erpPositivationOrder);
    return row?.at ?? null;
  }
}
