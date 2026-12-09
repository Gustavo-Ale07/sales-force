import { Inject, Injectable } from '@nestjs/common';
import { erpPanelItemSale, erpProduct, erpProductGroup, type Database } from '@salesforce/db';
import { and, eq, inArray, max, min, sql } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';
import { panelProductNames } from './product-names.js';

export interface ItemSale {
  readonly productCode: number;
  readonly sellerCode: number;
  readonly value: string;
}

export interface SoldProduct {
  readonly name: string;
  /** The product's own group ("subgrupo"). */
  readonly subgroup: number | null;
}

export interface ProductGroupRow {
  readonly code: number;
  readonly name: string;
  readonly parentCode: number | null;
}

/** Reads of the ABC curve. Manager-only: the access is checked before any of them. */
@Injectable()
export class ProductsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** First month with item sales (`YYYY-MM`) and when they were read; both null while there are none. */
  async coverage(): Promise<{ firstMonth: string | null; syncedAt: Date | null }> {
    const [row] = await this.db.select({ first: min(erpPanelItemSale.month), at: max(erpPanelItemSale.syncedAt) }).from(erpPanelItemSale);
    return { firstMonth: row?.first?.slice(0, 7) ?? null, syncedAt: row?.at ?? null };
  }

  /** Invoiced value per product and seller of the note, over the months. */
  sales(months: readonly string[], customerCode?: number): Promise<ItemSale[]> {
    const table = erpPanelItemSale;
    return this.db
      .select({ productCode: table.productCode, sellerCode: table.sellerCode, value: sql<string>`sum(${table.amount})::text` })
      .from(table)
      .where(
        and(
          inArray(table.month, months.map((month) => `${month}-01`)),
          customerCode === undefined ? undefined : eq(table.customerCode, customerCode),
        ),
      )
      .groupBy(table.productCode, table.sellerCode);
  }

  async products(codes: readonly number[]): Promise<Map<number, SoldProduct>> {
    if (codes.length === 0) return new Map();
    const [rows, names] = await Promise.all([
      this.db
        .select({ code: erpProduct.code, subgroup: erpProduct.groupCode })
        .from(erpProduct)
        .where(inArray(erpProduct.code, [...new Set(codes)])),
      panelProductNames(this.db, codes),
    ]);
    const result = new Map<number, SoldProduct>();
    for (const row of rows) result.set(row.code, { name: names.get(row.code) ?? String(row.code), subgroup: row.subgroup });
    // Not in the catalogue mirror: the name read with the item sales (no subgroup), else the products service falls back to the code.
    for (const [code, name] of names) if (!result.has(code)) result.set(code, { name, subgroup: null });
    return result;
  }

  async groups(): Promise<Map<number, ProductGroupRow>> {
    const rows = await this.db
      .select({ code: erpProductGroup.code, name: erpProductGroup.name, parentCode: erpProductGroup.parentCode })
      .from(erpProductGroup);
    return new Map(rows.map((row) => [row.code, row]));
  }
}
