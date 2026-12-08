import { Inject, Injectable } from '@nestjs/common';
import { erpCity, erpCustomer, erpPanelCustomerProductMonth, erpPanelPurchaseMonth, syncState, type Database } from '@salesforce/db';
import { eq, isNull } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';

/** Reads of the "Regiões" tab. No row scope, like the rest of the panel: access is checked before any of them. */
@Injectable()
export class RegionsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Last success of the purchases read; null while it never happened. */
  async syncedAt(): Promise<Date | null> {
    const [row] = await this.db.select({ at: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, 'managementPurchases'));
    return row?.at ?? null;
  }

  purchases(month: string) {
    return this.db
      .select({ customerCode: erpPanelPurchaseMonth.customerCode, amount: erpPanelPurchaseMonth.amount, documents: erpPanelPurchaseMonth.documents })
      .from(erpPanelPurchaseMonth)
      .where(eq(erpPanelPurchaseMonth.month, `${month}-01`));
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
