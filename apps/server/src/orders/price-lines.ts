import type { PriceReviewLine } from '@salesforce/contracts';
import { pricesDiffer, type InstallationConfiguration } from '@salesforce/domain';
import type { DraftBuilder } from './draft-builder.js';

interface ReviewedLine {
  readonly lineNo: number;
  readonly productCode: number;
  readonly productDescription: string;
  readonly unit: string;
  readonly quantity: string;
  readonly discountPercent: string;
  readonly unitListPrice: string | null;
}

interface PricedCustomer {
  readonly code: number;
  readonly sellerCode: number | null;
  readonly priceTableCode: number | null;
}

/** Lines whose stored table price differs from the table of today (P-09). Used by the review and by the send gate. */
export async function changedPriceLines(
  builder: DraftBuilder,
  configuration: InstallationConfiguration,
  customer: PricedCustomer,
  order: { readonly negotiationTypeCode: number | null; readonly notes: string | null },
  items: readonly ReviewedLine[],
): Promise<PriceReviewLine[]> {
  const request = (lines: typeof items) => ({
    customer: { code: customer.code, sellerCode: customer.sellerCode, priceTableCode: customer.priceTableCode },
    negotiationTypeCode: order.negotiationTypeCode,
    notes: order.notes,
    items: lines.map((item) => ({ productCode: item.productCode, quantity: item.quantity, discountPercent: item.discountPercent })),
  });
  const priceOf = new Map<number, string | null>();
  const all = await builder.build(request(items), configuration);
  if (all.ok) {
    for (const built of all.draft.items) priceOf.set(built.productCode, built.unitListPrice);
  } else {
    // One line without a price (or unknown) fails the whole build: ask line by line so each one gets its own answer.
    for (const item of items) {
      const one = await builder.build(request([item]), configuration);
      priceOf.set(item.productCode, one.ok ? (one.draft.items[0]?.unitListPrice ?? null) : null);
    }
  }
  return items
    .filter((item) => pricesDiffer(item.unitListPrice, priceOf.get(item.productCode) ?? null))
    .map((item) => ({
      lineNo: item.lineNo,
      productCode: item.productCode,
      productDescription: item.productDescription,
      unit: item.unit,
      quantity: item.quantity,
      previousUnitPrice: item.unitListPrice,
      currentUnitPrice: priceOf.get(item.productCode) ?? null,
    }));
}
