import { erpPanelProductName, erpProduct, type Database } from '@salesforce/db';
import { inArray } from 'drizzle-orm';

/**
 * Description of each product for the panel: the ERP catalogue description, else the name read together with the item sales
 * (`erp_panel_product_name`, for products the catalogue mirror does not have). Whole text, never shortened. A code in neither is
 * absent from the result: the caller keeps the code as the label.
 */
export async function panelProductNames(db: Database, codes: readonly number[]): Promise<Map<number, string>> {
  const unique = [...new Set(codes)];
  const names = new Map<number, string>();
  if (unique.length === 0) return names;
  const [catalogue, fallback] = await Promise.all([
    db.select({ code: erpProduct.code, name: erpProduct.description }).from(erpProduct).where(inArray(erpProduct.code, unique)),
    db.select({ code: erpPanelProductName.productCode, name: erpPanelProductName.name }).from(erpPanelProductName).where(inArray(erpPanelProductName.productCode, unique)),
  ]);
  for (const row of fallback) if (row.name.trim() !== '') names.set(row.code, row.name.trim());
  for (const row of catalogue) if (row.name.trim() !== '') names.set(row.code, row.name.trim());
  return names;
}
