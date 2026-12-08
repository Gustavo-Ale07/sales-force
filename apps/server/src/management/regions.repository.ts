import { Inject, Injectable } from '@nestjs/common';
import { erpCity, erpCustomer, erpPanelCustomerProductMonth, erpPanelDocument, type Database } from '@salesforce/db';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';

/** Reads of the "Regiões" tab. No row scope, like the rest of the panel: access is checked before any of them. */
@Injectable()
export class RegionsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** When the invoices were read (the snapshot is replaced whole); null while none was ever read. */
  async syncedAt(): Promise<Date | null> {
    const [row] = await this.db
      .select({ at: erpPanelDocument.syncedAt })
      .from(erpPanelDocument)
      .where(eq(erpPanelDocument.kind, 'invoice'))
      .orderBy(desc(erpPanelDocument.syncedAt))
      .limit(1);
    return row?.at ?? null;
  }

  /** Invoiced value and number of invoices of each customer in the month. */
  purchases(month: string) {
    return this.db
      .select({
        customerCode: erpPanelDocument.customerCode,
        amount: sql<string>`sum(${erpPanelDocument.amount})::text`,
        documents: sql<number>`count(*)::int`,
      })
      .from(erpPanelDocument)
      .where(and(eq(erpPanelDocument.kind, 'invoice'), eq(erpPanelDocument.month, `${month}-01`)))
      .groupBy(erpPanelDocument.customerCode);
  }

  /** Address of every mirrored partner, removed ones included: what was invoiced to them still has a place. */
  customers() {
    return this.db
      .select({
        code: erpCustomer.code,
        name: erpCustomer.name,
        state: erpCustomer.state,
        city: erpCustomer.city,
        neighborhood: erpCustomer.neighborhood,
        sellerCode: erpCustomer.sellerCode,
        active: erpCustomer.active,
        isCustomer: erpCustomer.isCustomer,
        deletedAt: erpCustomer.deletedAt,
      })
      .from(erpCustomer);
  }

  cities() {
    return this.db.select({ name: erpCity.name, uf: erpCity.uf, ibge: erpCity.ibge }).from(erpCity).where(isNull(erpCity.deletedAt));
  }

  products(month: string) {
    return this.db
      .select({
        customerCode: erpPanelCustomerProductMonth.customerCode,
        productCode: erpPanelCustomerProductMonth.productCode,
        amount: erpPanelCustomerProductMonth.amount,
      })
      .from(erpPanelCustomerProductMonth)
      .where(eq(erpPanelCustomerProductMonth.month, `${month}-01`));
  }
}
