import { compareDecimalStrings, normalizeDecimalString, roundQuantityUpToStep, sumQuantities, type DecimalString } from './money.js';

/** Orders considered for the "itens de sempre" of a customer (owner rule 2026-12-14, PROPOSED). */
export const USUAL_ITEMS_ORDER_WINDOW = 3;
/** A product is usual when it shows up in at least this many of those orders. */
export const USUAL_ITEMS_MIN_APPEARANCES = 2;

export interface UsualOrderLine {
  readonly productCode: number;
  readonly quantity: DecimalString;
}

/** One past order of the customer; the caller passes the most recent first. */
export interface UsualOrder {
  readonly orderId: string;
  readonly lines: readonly UsualOrderLine[];
}

export interface UsualItem {
  readonly productCode: number;
  readonly quantity: DecimalString;
}

export interface UsualItemsInput {
  /** Most recent first; only the first USUAL_ITEMS_ORDER_WINDOW are used. */
  readonly orders: readonly UsualOrder[];
  /** The CURRENT selling step of the product (`null`/absent = hundredths). */
  readonly stepOf: (productCode: number) => string | null | undefined;
}

/**
 * "Itens de sempre": products present in at least 2 of the customer's last 3 orders. Lines of one product inside one order add
 * up and count as one appearance. The quantity is the most common one among the orders where the product appears (a tie takes
 * the most recent of the tied orders), then rounded UP to the current selling step. Order: the lines of the most recent order
 * first, then the others by code. Pure and deterministic; prices and sellability are decided by the caller.
 */
export function usualItemsOf(input: UsualItemsInput): UsualItem[] {
  const orders = input.orders.slice(0, USUAL_ITEMS_ORDER_WINDOW);
  if (orders.length < USUAL_ITEMS_MIN_APPEARANCES) return [];

  // Per product: its total quantity in each order where it appears, most recent order first.
  const perProduct = new Map<number, DecimalString[]>();
  const perOrderFirstSeen: number[] = [];
  orders.forEach((order, index) => {
    const totals = new Map<number, DecimalString[]>();
    for (const line of order.lines) {
      const list = totals.get(line.productCode) ?? [];
      list.push(line.quantity);
      totals.set(line.productCode, list);
    }
    for (const [productCode, quantities] of totals) {
      const list = perProduct.get(productCode) ?? [];
      list.push(sumQuantities(quantities));
      perProduct.set(productCode, list);
    }
    if (index === 0) {
      for (const line of order.lines) if (!perOrderFirstSeen.includes(line.productCode)) perOrderFirstSeen.push(line.productCode);
    }
  });

  const usual: UsualItem[] = [];
  for (const [productCode, quantities] of perProduct) {
    if (quantities.length < USUAL_ITEMS_MIN_APPEARANCES) continue;
    usual.push({ productCode, quantity: roundQuantityUpToStep(modeOf(quantities), input.stepOf(productCode)) });
  }

  const recentRank = new Map(perOrderFirstSeen.map((code, rank) => [code, rank] as const));
  return usual.sort((a, b) => {
    const ra = recentRank.get(a.productCode);
    const rb = recentRank.get(b.productCode);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.productCode - b.productCode;
  });
}

/** Most common value; a tie goes to the one that appears first (the list is most recent first). */
function modeOf(quantities: readonly DecimalString[]): DecimalString {
  let best: DecimalString = normalizeDecimalString(quantities[0] as DecimalString);
  let bestCount = 0;
  for (const candidate of quantities) {
    const normalized = normalizeDecimalString(candidate);
    const count = quantities.filter((other) => compareDecimalStrings(other, normalized) === 0).length;
    if (count > bestCount) {
      best = normalized;
      bestCount = count;
    }
  }
  return best;
}
