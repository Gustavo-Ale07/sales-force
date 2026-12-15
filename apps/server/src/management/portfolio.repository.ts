import { Inject, Injectable } from '@nestjs/common';
import { erpCustomer, erpPanelDocument, erpPanelPurchaseMonth, syncState, type Database } from '@salesforce/db';
import { isGenericLegacyCustomer, portfolioHistory, type PortfolioHistory, type PortfolioPurchase } from '@salesforce/domain';
import { and, eq, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';
import { inSellerCodes } from '../platform/sql.js';

export interface PortfolioCustomerRecord {
  readonly customerCode: number;
  readonly name: string;
  readonly city: string | null;
  readonly phone: string | null;
  /** Portfolio seller; null when the customer has none (null or 0 in the mirror). */
  readonly sellerCode: number | null;
  /** Empty for a customer that never bought. */
  readonly history: PortfolioHistory;
}

/**
 * Active customers with their monthly purchases up to one month. `sellerCodes` null = every customer: only the management panel
 * passes null, after its access check; the seller's own portfolio always passes the codes of the caller's scope.
 */
@Injectable()
export class PortfolioRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** `null` while the purchases were never read. */
  async syncedAt(): Promise<Date | null> {
    const [row] = await this.db.select({ at: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, 'managementPurchases'));
    return row?.at ?? null;
  }

  /**
   * Date of the first invoice of each customer in `month`, read from the invoices already mirrored (no new storage).
   * `null` when the mirror holds no invoice of the month: the comparison up to the same day is then unknown.
   */
  async firstInvoiceDates(month: string): Promise<Map<number, string> | null> {
    const table = erpPanelDocument;
    const rows = await this.db
      .select({ customerCode: table.customerCode, first: sql<string>`min(${table.date})::text` })
      .from(table)
      .where(and(eq(table.kind, 'invoice'), eq(table.month, `${month}-01`)))
      .groupBy(table.customerCode);
    return rows.length === 0 ? null : new Map(rows.map((row) => [row.customerCode, row.first]));
  }

  async customers(sellerCodes: readonly number[] | null, month: string): Promise<PortfolioCustomerRecord[]> {
    const conditions: SQL[] = [isNull(erpCustomer.deletedAt), eq(erpCustomer.isCustomer, true), eq(erpCustomer.active, true)];
    if (sellerCodes !== null) conditions.push(inSellerCodes(erpCustomer.sellerCode, sellerCodes));
    const table = erpPanelPurchaseMonth;
    const [customers, purchases] = await Promise.all([
      this.db
        .select({
          customerCode: erpCustomer.code,
          name: erpCustomer.name,
          tradeName: erpCustomer.tradeName,
          city: erpCustomer.city,
          phone: erpCustomer.phone,
          sellerCode: erpCustomer.sellerCode,
        })
        .from(erpCustomer)
        .where(and(...conditions)),
      this.db
        .select({ customerCode: table.customerCode, month: table.month, amount: table.amount, documents: table.documents })
        .from(table)
        .innerJoin(erpCustomer, eq(erpCustomer.code, table.customerCode))
        .where(and(lte(table.month, `${month}-01`), ...conditions)),
    ]);
    const byCustomer = new Map<number, PortfolioPurchase[]>();
    for (const row of purchases) {
      const list = byCustomer.get(row.customerCode);
      if (list === undefined) byCustomer.set(row.customerCode, [row]);
      else list.push(row);
    }
    // The generic legacy registration is not a customer: it never enters any portfolio number or list (single place, every reader).
    return customers
      .filter((row) => !isGenericLegacyCustomer(row.name, row.tradeName))
      .map((row) => ({
        customerCode: row.customerCode,
        name: row.tradeName?.trim() || row.name,
        city: row.city,
        phone: row.phone,
        sellerCode: row.sellerCode === 0 ? null : row.sellerCode,
        history: portfolioHistory(byCustomer.get(row.customerCode) ?? []),
      }));
  }
}
