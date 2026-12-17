import { Inject, Injectable } from '@nestjs/common';
import { erpCustomer, erpPanelDocument, type Database } from '@salesforce/db';
import { and, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';

/** Invoice reads behind the month outlook, the overdue list and the state evolution. No row scope: access is checked before. */
@Injectable()
export class InsightRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Invoiced value by day, seller and customer between two months (`YYYY-MM`), both included. */
  days(fromMonth: string, toMonth: string) {
    const table = erpPanelDocument;
    return this.db
      .select({
        day: table.date,
        sellerCode: table.sellerCode,
        customerCode: table.customerCode,
        value: sql<string>`sum(${table.amount})::text`,
      })
      .from(table)
      .where(and(eq(table.kind, 'invoice'), gte(table.month, `${fromMonth}-01`), lte(table.month, `${toMonth}-01`)))
      .groupBy(table.date, table.sellerCode, table.customerCode);
  }

  /** One row per invoice of the months, with the date of its order. */
  invoices(fromMonth: string, toMonth: string) {
    const table = erpPanelDocument;
    return this.db
      .select({ invoiceDay: table.date, orderDay: table.orderDate, sellerCode: table.sellerCode })
      .from(table)
      .where(and(eq(table.kind, 'invoice'), gte(table.month, `${fromMonth}-01`), lte(table.month, `${toMonth}-01`)));
  }

  customers() {
    return this.db
      .select({
        code: erpCustomer.code,
        name: erpCustomer.name,
        tradeName: erpCustomer.tradeName,
        city: erpCustomer.city,
        state: erpCustomer.state,
        neighborhood: erpCustomer.neighborhood,
        sellerCode: erpCustomer.sellerCode,
        active: erpCustomer.active,
        isCustomer: erpCustomer.isCustomer,
      })
      .from(erpCustomer)
      .where(isNull(erpCustomer.deletedAt));
  }
}
