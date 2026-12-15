import { Decimal as BaseDecimal } from 'decimal.js';
import { billingCommission, isBillingOnlySeller, itemCommission, type CommissionRule } from './commission-rules.js';
import type { DecimalString } from './money.js';

/**
 * Commission of the management panel. The money paid is the sum of what the ERP's own rule already computed; the mirrored
 * rules only say in which registered band each of those items falls, price what the ERP has not computed (forecast of the
 * billing rule, drafts, simulations) and never replace an ERP value. Exact decimal arithmetic only; returns make values
 * negative.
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

/** Items of one note with the same parent group and discount, as the ERP function paid them. */
export interface CommissionLine {
  readonly sellerCode: number;
  /** Parent product group; 0 = unknown. */
  readonly productGroup: number;
  readonly discountPercent: DecimalString;
  readonly promo: boolean;
  readonly items: number;
  readonly base: DecimalString;
  readonly commission: DecimalString;
}

export interface CommissionAmounts {
  readonly invoiced: DecimalString;
  readonly conventional: DecimalString;
  readonly promo: DecimalString;
  readonly billing: DecimalString;
  /** conventional + promo + billing */
  readonly payable: DecimalString;
  /** Invoiced plus the orders still in the company. */
  readonly forecast: DecimalString;
}

/** One band of a registered rule, with what fell in it. */
export interface CommissionBand {
  readonly ruleCode: number | null;
  readonly ruleName: string;
  /** Product groups the rule is restricted to; empty = general rule. */
  readonly groups: string[];
  /** The previous band's ceiling; null = first band. */
  readonly floorPercent: DecimalString | null;
  /** Inclusive; null = above the last band. */
  readonly ceilingPercent: DecimalString | null;
  readonly ratePercent: DecimalString;
  readonly base: DecimalString;
  readonly value: DecimalString;
}

/** The seller's commission is calculated outside the Force (configuration): the Force shows and sums none of it. */
export const isCommissionOutsideSeller = (outsideSellerCodes: ReadonlySet<number> | undefined, sellerCode: number): boolean =>
  outsideSellerCodes?.has(sellerCode) === true;

export interface CommissionSeller extends Omit<CommissionAmounts, 'conventional' | 'promo' | 'billing' | 'payable' | 'forecast'> {
  readonly sellerCode: number;
  /** True: every commission field is null, no bands, and the seller is out of the totals (except invoiced). */
  readonly outsideForce: boolean;
  readonly conventional: DecimalString | null;
  readonly promo: DecimalString | null;
  readonly billing: DecimalString | null;
  readonly payable: DecimalString | null;
  readonly forecast: DecimalString | null;
  /** Value-weighted over every item (promo included); null when the base is zero. */
  readonly averageDiscountPercent: string | null;
  /** Conventional commission only; general rule first, then by ceiling. */
  readonly bands: CommissionBand[];
  readonly promoBase: DecimalString;
}

interface Sums {
  invoiced: Dec;
  conventional: Dec;
  promo: Dec;
  billing: Dec;
  forecast: Dec;
}

interface Raw extends Sums {
  base: Dec;
  discountWeight: Dec;
  promoBase: Dec;
  openBase: Dec;
  openCommission: Dec;
  lines: CommissionLine[];
}

const fixed = (value: Dec, places: number): string => (value.isZero() ? ZERO : value).toFixed(places).replace(/^-(0(\.0+)?)$/, '$1');
const money = (value: Dec): DecimalString => fixed(value, 2);
const percent = (value: DecimalString | null): DecimalString | null => (value === null ? null : new Decimal(value).toFixed(2));

const emptySums = (): Sums => ({ invoiced: ZERO, conventional: ZERO, promo: ZERO, billing: ZERO, forecast: ZERO });

const amountsOf = (sums: Sums): CommissionAmounts => ({
  invoiced: money(sums.invoiced),
  conventional: money(sums.conventional),
  promo: money(sums.promo),
  billing: money(sums.billing),
  payable: money(sums.conventional.plus(sums.promo).plus(sums.billing)),
  forecast: money(sums.forecast),
});

/** Base of the conventional total line: the sum of the band bases (signed). */
export const commissionBaseTotal = (bands: readonly Pick<CommissionBand, 'base'>[]): DecimalString =>
  money(bands.reduce((sum, band) => sum.plus(band.base), ZERO));

/** The registered bands the invoiced lines fall in. Without mirrored rules there is no band to name. */
function bandsOf(lines: readonly CommissionLine[], rules: readonly CommissionRule[], groupNames: ReadonlyMap<number, string>): CommissionBand[] {
  if (rules.length === 0) return [];
  const bands = new Map<string, { rule: CommissionRule | null; floor: DecimalString | null; ceiling: DecimalString | null; rate: DecimalString; base: Dec; value: Dec }>();
  for (const line of lines) {
    const found = itemCommission(rules, {
      sellerCode: line.sellerCode,
      groupCode: line.productGroup === 0 ? null : line.productGroup,
      // Only a rule banded by item value reads it, and then the lines of a group are taken as equal items.
      value: new Decimal(line.base).abs().div(Math.max(1, line.items)).toFixed(2),
      discountPercent: line.discountPercent,
    });
    const floor = percent(found.floor);
    const ceiling = percent(found.ceiling);
    const rate = new Decimal(found.ratePercent).toFixed(2);
    const key = `${found.rule?.code ?? '-'}|${floor ?? '-'}|${ceiling ?? '-'}|${rate}`;
    const band = bands.get(key) ?? { rule: found.rule, floor, ceiling, rate, base: ZERO, value: ZERO };
    bands.set(key, { ...band, base: band.base.plus(line.base), value: band.value.plus(line.commission) });
  }
  // General rule first, then each restricted rule, "no rule" last; inside a rule by ceiling, "above the last" at the end.
  const rank = (rule: CommissionRule | null): number => (rule === null ? 2 : rule.groups.length === 0 ? 0 : 1);
  const limit = (ceiling: DecimalString | null): number => (ceiling === null ? Number.MAX_SAFE_INTEGER : Number(ceiling));
  return [...bands.values()]
    .sort((a, b) => rank(a.rule) - rank(b.rule) || (a.rule?.code ?? 0) - (b.rule?.code ?? 0) || limit(a.ceiling) - limit(b.ceiling))
    .map((band) => ({
      ruleCode: band.rule?.code ?? null,
      ruleName: band.rule?.name ?? 'Sem regra',
      groups: (band.rule?.groups ?? []).map((code) => groupNames.get(code) ?? String(code)),
      floorPercent: band.floor,
      ceilingPercent: band.ceiling,
      ratePercent: band.rate,
      base: money(band.base),
      value: money(band.value),
    }));
}

/**
 * Sellers are those with any item, billing or open-order row; invoiced value alone does not list anyone. The total is the sum
 * of the listed sellers. The inputs are already of one month (open orders: of that month or earlier) and of the filtered sellers.
 *
 * Forecast = conventional + promo + the open orders' item commission + the billing commission over invoiced plus open value
 * (the ERP's own billing figure while there is no open value or no billing rule covers the seller).
 */
export function commissionPanel(input: {
  readonly items: readonly CommissionItemBucket[];
  readonly billing: readonly { readonly sellerCode: number; readonly commission: DecimalString }[];
  readonly invoiced: readonly { readonly sellerCode: number; readonly invoiced: DecimalString }[];
  /** Invoiced lines, for the bands (promo ones are ignored). */
  readonly lines?: readonly CommissionLine[];
  /** Lines of the orders still in the company. */
  readonly open?: readonly Pick<CommissionLine, 'sellerCode' | 'base' | 'commission'>[];
  readonly rules?: readonly CommissionRule[];
  readonly groupNames?: ReadonlyMap<number, string>;
  /** Sellers whose commission is calculated outside the Force; prevails over any rule. */
  readonly outsideSellerCodes?: ReadonlySet<number>;
}): { sellers: CommissionSeller[]; total: CommissionAmounts } {
  const rules = input.rules ?? [];
  const outside = (sellerCode: number): boolean => isCommissionOutsideSeller(input.outsideSellerCodes, sellerCode);
  const bySeller = new Map<number, Raw>();
  const rawOf = (sellerCode: number): Raw => {
    let raw = bySeller.get(sellerCode);
    if (raw === undefined) {
      raw = { ...emptySums(), base: ZERO, discountWeight: ZERO, promoBase: ZERO, openBase: ZERO, openCommission: ZERO, lines: [] };
      bySeller.set(sellerCode, raw);
    }
    return raw;
  };

  for (const item of input.items) {
    const raw = rawOf(item.sellerCode);
    raw.base = raw.base.plus(item.base);
    // Billing-only seller: the base still feeds the billing forecast, but no item commission or discount figure is kept.
    // Outside the Force: the discount figure stays, no commission is kept.
    if (isBillingOnlySeller(rules, item.sellerCode) && !outside(item.sellerCode)) continue;
    raw.discountWeight = raw.discountWeight.plus(item.discountWeight);
    if (outside(item.sellerCode)) continue;
    if (item.promo) {
      raw.promo = raw.promo.plus(item.commission);
      raw.promoBase = raw.promoBase.plus(item.base);
    } else {
      raw.conventional = raw.conventional.plus(item.commission);
    }
  }
  for (const line of input.billing) {
    const raw = rawOf(line.sellerCode);
    if (!outside(line.sellerCode)) raw.billing = raw.billing.plus(line.commission);
  }
  for (const line of input.open ?? []) {
    const raw = rawOf(line.sellerCode);
    raw.openBase = raw.openBase.plus(line.base);
    if (!isBillingOnlySeller(rules, line.sellerCode)) raw.openCommission = raw.openCommission.plus(line.commission);
  }
  for (const line of input.lines ?? [])
    if (!line.promo && !isBillingOnlySeller(rules, line.sellerCode) && !outside(line.sellerCode)) bySeller.get(line.sellerCode)?.lines.push(line);
  for (const sale of input.invoiced) {
    const raw = bySeller.get(sale.sellerCode);
    if (raw !== undefined) raw.invoiced = raw.invoiced.plus(sale.invoiced);
  }

  const total = emptySums();
  const sellers = [...bySeller.entries()]
    .sort(([a], [b]) => a - b)
    .map(([sellerCode, raw]): CommissionSeller => {
      if (outside(sellerCode)) {
        total.invoiced = total.invoiced.plus(raw.invoiced);
        return {
          sellerCode,
          outsideForce: true,
          invoiced: money(raw.invoiced),
          conventional: null,
          promo: null,
          billing: null,
          payable: null,
          forecast: null,
          averageDiscountPercent: raw.base.isZero() ? null : fixed(raw.discountWeight.div(raw.base), 1),
          bands: [],
          promoBase: money(ZERO),
        };
      }
      const billingRule = rules.some((rule) => rule.kind === 'billing' && (rule.sellers.length === 0 || rule.sellers.includes(sellerCode)));
      const billingForecast =
        raw.openBase.isZero() || !billingRule
          ? raw.billing
          : new Decimal(billingCommission(rules, sellerCode, Decimal.max(ZERO, raw.base.plus(raw.openBase)).toFixed(2)));
      raw.forecast = raw.conventional.plus(raw.promo).plus(billingForecast).plus(raw.openCommission);
      for (const field of ['invoiced', 'conventional', 'promo', 'billing', 'forecast'] as const) total[field] = total[field].plus(raw[field]);
      return {
        sellerCode,
        outsideForce: false,
        ...amountsOf(raw),
        averageDiscountPercent: raw.base.isZero() || isBillingOnlySeller(rules, sellerCode) ? null : fixed(raw.discountWeight.div(raw.base), 1),
        bands: bandsOf(raw.lines, rules, input.groupNames ?? new Map()),
        promoBase: money(raw.promoBase),
      };
    });
  return { sellers, total: amountsOf(total) };
}

export interface ForecastLine {
  /** Parent group of the product; null = unknown or no product. */
  readonly groupCode: number | null;
  /** Item value after discount. */
  readonly base: DecimalString;
  readonly discountPercent: DecimalString;
}

/** Commission of lines the ERP has not computed (an order being edited, a simulation), item by item as the ERP does. */
export function forecastCommission(
  rules: readonly CommissionRule[],
  sellerCode: number,
  lines: readonly ForecastLine[],
  outsideSellerCodes?: ReadonlySet<number>,
): {
  lines: { ratePercent: DecimalString; commission: DecimalString; ruleName: string | null }[];
  base: DecimalString;
  commission: DecimalString;
  /** Commission over base; null when the base is zero. */
  ratePercent: DecimalString | null;
} {
  let base = ZERO;
  let commission = ZERO;
  const priced = lines.map((line) => {
    const found = isCommissionOutsideSeller(outsideSellerCodes, sellerCode)
      ? { rule: null, ratePercent: '0', commission: '0.00' }
      : itemCommission(rules, { sellerCode, groupCode: line.groupCode, value: line.base, discountPercent: line.discountPercent });
    base = base.plus(line.base);
    commission = commission.plus(found.commission);
    return { ratePercent: new Decimal(found.ratePercent).toFixed(2), commission: found.commission, ruleName: found.rule?.name ?? null };
  });
  return {
    lines: priced,
    base: money(base),
    commission: money(commission),
    ratePercent: base.isZero() ? null : fixed(commission.times(100).div(base), 2),
  };
}

/** Value after a percentage discount, in cents. */
export const discountedValue = (gross: DecimalString, discountPercent: DecimalString): DecimalString =>
  money(new Decimal(gross).times(new Decimal(100).minus(discountPercent)).div(100));
