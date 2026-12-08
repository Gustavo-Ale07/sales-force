import { Decimal as BaseDecimal } from 'decimal.js';
import type { DecimalString } from './money.js';

/**
 * Tab "Comissão" of the management panel: sums of what the ERP's own commission rule already computed. No rate or band is
 * decided here. Exact decimal arithmetic only; returns make values negative.
 */

const Decimal = BaseDecimal.clone({ precision: 40, rounding: BaseDecimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof Decimal>;

const ZERO = new Decimal(0);

/** Item commission of one seller in the month, by applied rate and promo operation. */
export interface CommissionItemBucket {
  readonly sellerCode: number;
  readonly ratePercent: DecimalString;
  readonly promo: boolean;
  readonly discountFrom: DecimalString;
  readonly discountTo: DecimalString;
  readonly base: DecimalString;
  /** Sum of (discount percent x item value). */
  readonly discountWeight: DecimalString;
  readonly commission: DecimalString;
}

export interface CommissionAmounts {
  readonly invoiced: DecimalString;
  readonly conventional: DecimalString;
  readonly promo: DecimalString;
  readonly billing: DecimalString;
  /** conventional + promo + billing */
  readonly payable: DecimalString;
}

export interface CommissionBand {
  readonly ratePercent: DecimalString;
  readonly discountFrom: DecimalString;
  readonly discountTo: DecimalString;
  readonly base: DecimalString;
  readonly value: DecimalString;
}

export interface CommissionSeller extends CommissionAmounts {
  readonly sellerCode: number;
  /** Value-weighted over every item (promo included); null when the base is zero. */
  readonly averageDiscountPercent: string | null;
  /** Conventional commission only, highest rate first. */
  readonly bands: CommissionBand[];
  readonly promoBase: DecimalString;
}

interface Sums {
  invoiced: Dec;
  conventional: Dec;
  promo: Dec;
  billing: Dec;
}

interface Raw extends Sums {
  base: Dec;
  discountWeight: Dec;
  promoBase: Dec;
  bands: Map<string, { discountFrom: Dec; discountTo: Dec; base: Dec; value: Dec }>;
}

const fixed = (value: Dec, places: number): string => (value.isZero() ? ZERO : value).toFixed(places).replace(/^-(0(\.0+)?)$/, '$1');
const money = (value: Dec): DecimalString => fixed(value, 2);

const emptySums = (): Sums => ({ invoiced: ZERO, conventional: ZERO, promo: ZERO, billing: ZERO });

const amountsOf = (sums: Sums): CommissionAmounts => ({
  invoiced: money(sums.invoiced),
  conventional: money(sums.conventional),
  promo: money(sums.promo),
  billing: money(sums.billing),
  payable: money(sums.conventional.plus(sums.promo).plus(sums.billing)),
});

/** Base of the conventional total line: the sum of the band bases (signed). */
export const commissionBaseTotal = (bands: readonly Pick<CommissionBand, 'base'>[]): DecimalString =>
  money(bands.reduce((sum, band) => sum.plus(band.base), ZERO));

/**
 * Sellers are those with any item or billing row; invoiced value alone does not list anyone. The total is the sum of the
 * listed sellers. The inputs are already of one month (and of the filtered sellers).
 */
export function commissionPanel(input: {
  readonly items: readonly CommissionItemBucket[];
  readonly billing: readonly { readonly sellerCode: number; readonly commission: DecimalString }[];
  readonly invoiced: readonly { readonly sellerCode: number; readonly invoiced: DecimalString }[];
}): { sellers: CommissionSeller[]; total: CommissionAmounts } {
  const bySeller = new Map<number, Raw>();
  const rawOf = (sellerCode: number): Raw => {
    let raw = bySeller.get(sellerCode);
    if (raw === undefined) {
      bySeller.set(sellerCode, (raw = { ...emptySums(), base: ZERO, discountWeight: ZERO, promoBase: ZERO, bands: new Map() }));
    }
    return raw;
  };

  for (const item of input.items) {
    const raw = rawOf(item.sellerCode);
    raw.base = raw.base.plus(item.base);
    raw.discountWeight = raw.discountWeight.plus(item.discountWeight);
    if (item.promo) {
      raw.promo = raw.promo.plus(item.commission);
      raw.promoBase = raw.promoBase.plus(item.base);
      continue;
    }
    raw.conventional = raw.conventional.plus(item.commission);
    const rate = new Decimal(item.ratePercent).toFixed(2);
    const band = raw.bands.get(rate);
    raw.bands.set(rate, {
      discountFrom: band === undefined ? new Decimal(item.discountFrom) : Decimal.min(band.discountFrom, item.discountFrom),
      discountTo: band === undefined ? new Decimal(item.discountTo) : Decimal.max(band.discountTo, item.discountTo),
      base: (band?.base ?? ZERO).plus(item.base),
      value: (band?.value ?? ZERO).plus(item.commission),
    });
  }
  for (const line of input.billing) {
    const raw = rawOf(line.sellerCode);
    raw.billing = raw.billing.plus(line.commission);
  }
  for (const sale of input.invoiced) {
    const raw = bySeller.get(sale.sellerCode);
    if (raw !== undefined) raw.invoiced = raw.invoiced.plus(sale.invoiced);
  }

  const total = emptySums();
  const sellers = [...bySeller.entries()]
    .sort(([a], [b]) => a - b)
    .map(([sellerCode, raw]): CommissionSeller => {
      total.invoiced = total.invoiced.plus(raw.invoiced);
      total.conventional = total.conventional.plus(raw.conventional);
      total.promo = total.promo.plus(raw.promo);
      total.billing = total.billing.plus(raw.billing);
      return {
        sellerCode,
        ...amountsOf(raw),
        averageDiscountPercent: raw.base.isZero() ? null : fixed(raw.discountWeight.div(raw.base), 1),
        bands: [...raw.bands.entries()]
          .sort(([a], [b]) => new Decimal(b).comparedTo(a))
          .map(([ratePercent, band]) => ({
            ratePercent,
            discountFrom: band.discountFrom.toFixed(2),
            discountTo: band.discountTo.toFixed(2),
            base: money(band.base),
            value: money(band.value),
          })),
        promoBase: money(raw.promoBase),
      };
    });
  return { sellers, total: amountsOf(total) };
}
