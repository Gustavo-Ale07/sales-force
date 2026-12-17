import { Decimal as BaseDecimal } from 'decimal.js';
import type { ManagementOrderBalance, ManagementSalesBucket } from './management.js';
import type { DecimalString } from './money.js';

/**
 * The documents behind the management panel's sums, and the sums derived from them: the panel's summaries are never read
 * apart from the documents, so a card and its detail list add up. Exact decimal arithmetic only. A document keeps its
 * signed value; only the invoiced and order summaries are never negative.
 */

const Decimal = BaseDecimal.clone({ precision: 40, rounding: BaseDecimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof Decimal>;
const ZERO = new Decimal(0);

/** One invoice or one sales order. */
export interface PanelDocument {
  readonly documentId: number;
  readonly number: number;
  readonly sellerCode: number;
  readonly customerCode: number;
  /** `YYYY-MM-DD`. */
  readonly date: string;
  /** `YYYY-MM`. */
  readonly month: string;
  /** Monday of the week of `date`. */
  readonly weekStart: string;
  readonly amount: DecimalString;
  /** Order to open: an order's own id; for an invoice, the order it came from. */
  readonly orderId: number | null;
  /** Invoice only: `YYYY-MM-DD` of that order, when the ERP has one. */
  readonly orderDate?: string | null;
  /** Invoice only: it came from an order of an earlier month. */
  readonly fromEarlier: boolean;
  /** Order only: month it was first invoiced; `null` = still open. */
  readonly billedMonth: string | null;
}

/** Commission of one note at one applied rate and promo flag. Returns make values negative. */
export interface PanelCommissionNote {
  readonly documentId: number;
  readonly number: number;
  readonly sellerCode: number;
  readonly customerCode: number;
  readonly date: string;
  readonly month: string;
  readonly ratePercent: DecimalString;
  readonly promo: boolean;
  readonly discountFrom: DecimalString;
  readonly discountTo: DecimalString;
  readonly base: DecimalString;
  readonly discountWeight: DecimalString;
  readonly commission: DecimalString;
}

/**
 * Items of one note (invoiced) or one open order with the same parent product group, item discount, promo flag and effective
 * rate, as the ERP function paid them. The note rows and the stored lines are both derived from these.
 */
export interface PanelCommissionLine {
  readonly documentId: number;
  readonly number: number;
  readonly sellerCode: number;
  readonly customerCode: number;
  readonly date: string;
  readonly month: string;
  readonly promo: boolean;
  /** Parent group of the products; 0 = unknown. */
  readonly productGroup: number;
  readonly discountPercent: DecimalString;
  readonly ratePercent: DecimalString;
  readonly items: number;
  readonly base: DecimalString;
  readonly discountWeight: DecimalString;
  readonly commission: DecimalString;
}

/** A line without the effective-rate split. */
export type MergedCommissionLine = Omit<PanelCommissionLine, 'ratePercent'>;

export interface PanelCommissionBucket {
  readonly sellerCode: number;
  readonly month: string;
  readonly ratePercent: DecimalString;
  readonly promo: boolean;
  readonly discountFrom: DecimalString;
  readonly discountTo: DecimalString;
  readonly base: DecimalString;
  readonly discountWeight: DecimalString;
  readonly commission: DecimalString;
}

/** Groups in a stable order (by key text), whatever order the rows arrive in. */
function groups<T>(rows: readonly T[], keyOf: (row: T) => string): T[][] {
  const byKey = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = byKey.get(key);
    if (group === undefined) byKey.set(key, [row]);
    else group.push(row);
  }
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, group]) => group);
}

const code = (value: number): string => String(value).padStart(10, '0');
const total = <T>(rows: readonly T[], valueOf: (row: T) => DecimalString): Dec => rows.reduce((sum, row) => sum.plus(valueOf(row)), ZERO);
const neverNegative = (value: Dec): DecimalString => Decimal.max(value.toDecimalPlaces(2), ZERO).toFixed();

export function invoicedWeeksFromDocuments(documents: readonly PanelDocument[]): ManagementSalesBucket[] {
  return groups(documents, (d) => `${code(d.sellerCode)}/${d.month}/${d.weekStart}`).map((group) => {
    const first = group[0] as PanelDocument;
    return {
      sellerCode: first.sellerCode,
      month: first.month,
      weekStart: first.weekStart,
      invoiced: neverNegative(total(group, (d) => d.amount)),
      invoicedFromEarlier: neverNegative(total(group.filter((d) => d.fromEarlier), (d) => d.amount)),
    };
  });
}

export function orderBalancesFromDocuments(documents: readonly PanelDocument[]): ManagementOrderBalance[] {
  return groups(documents, (d) => `${code(d.sellerCode)}/${d.month}/${d.billedMonth ?? '9999-99'}`).map((group) => {
    const first = group[0] as PanelDocument;
    return { sellerCode: first.sellerCode, orderMonth: first.month, billedMonth: first.billedMonth, amount: neverNegative(total(group, (d) => d.amount)) };
  });
}

export function commissionNotesFromLines(lines: readonly PanelCommissionLine[]): PanelCommissionNote[] {
  const rate = (l: PanelCommissionLine): string => new Decimal(l.ratePercent).toFixed();
  return groups(lines, (l) => `${code(l.documentId)}/${rate(l)}/${l.promo ? 1 : 0}`).map((group) => {
    const first = group[0] as PanelCommissionLine;
    const discounts = group.map((l) => new Decimal(l.discountPercent));
    return {
      documentId: first.documentId,
      number: first.number,
      sellerCode: first.sellerCode,
      customerCode: first.customerCode,
      date: first.date,
      month: first.month,
      ratePercent: rate(first),
      promo: first.promo,
      discountFrom: Decimal.min(...discounts).toDecimalPlaces(2).toFixed(),
      discountTo: Decimal.max(...discounts).toDecimalPlaces(2).toFixed(),
      base: total(group, (l) => l.base).toFixed(),
      discountWeight: total(group, (l) => l.discountWeight).toFixed(),
      commission: total(group, (l) => l.commission).toFixed(),
    };
  });
}

export function mergeCommissionLines(lines: readonly PanelCommissionLine[]): MergedCommissionLine[] {
  const key = (l: PanelCommissionLine): string =>
    `${code(l.documentId)}/${l.productGroup}/${new Decimal(l.discountPercent).toFixed()}/${l.promo ? 1 : 0}`;
  return groups(lines, key).map((group) => {
    // The applied rate only splits the note rows; a stored line has none.
    const first: Omit<PanelCommissionLine, 'ratePercent'> & { ratePercent?: unknown } = { ...(group[0] as PanelCommissionLine) };
    delete first.ratePercent;
    return {
      ...first,
      items: group.reduce((sum, l) => sum + l.items, 0),
      base: total(group, (l) => l.base).toFixed(),
      discountWeight: total(group, (l) => l.discountWeight).toFixed(),
      commission: total(group, (l) => l.commission).toFixed(),
    };
  });
}

export function commissionBucketsFromNotes(notes: readonly PanelCommissionNote[]): PanelCommissionBucket[] {
  const rate = (n: PanelCommissionNote): string => new Decimal(n.ratePercent).toFixed();
  return groups(notes, (n) => `${code(n.sellerCode)}/${n.month}/${rate(n)}/${n.promo ? 1 : 0}`).map((group) => {
    const first = group[0] as PanelCommissionNote;
    return {
      sellerCode: first.sellerCode,
      month: first.month,
      ratePercent: rate(first),
      promo: first.promo,
      discountFrom: Decimal.min(...group.map((n) => n.discountFrom)).toFixed(),
      discountTo: Decimal.max(...group.map((n) => n.discountTo)).toFixed(),
      base: total(group, (n) => n.base).toFixed(),
      discountWeight: total(group, (n) => n.discountWeight).toFixed(),
      commission: total(group, (n) => n.commission).toFixed(),
    };
  });
}
