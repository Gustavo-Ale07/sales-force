import { Decimal as BaseDecimal } from 'decimal.js';
import type { DecimalString } from './money.js';

/**
 * The ERP's two commission functions applied to the rules mirrored from the ERP (docs/sankhya-spike.md §9.79), for what the
 * ERP has not computed: drafts and simulations. Every sync compares this with the function's own results
 * (`checkCommissionLines`); while they disagree no forecast is shown. Nothing here is a rule of ours.
 */

const Decimal = BaseDecimal.clone({ precision: 40, rounding: BaseDecimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof Decimal>;
const ZERO = new Decimal(0);

export interface CommissionRuleBand {
  readonly rate: DecimalString;
  readonly rateType: 'percent' | 'fixed';
  /** What the ceiling is compared with. */
  readonly basis: 'discount' | 'value';
  /** Inclusive upper limit of the band. */
  readonly ceiling: DecimalString;
}

/** An active rule. Empty `groups`/`sellers` = not restricted. */
export interface CommissionRule {
  readonly code: number;
  readonly name: string;
  readonly kind: 'item' | 'billing';
  /** Parent product groups. */
  readonly groups: readonly number[];
  readonly sellers: readonly number[];
  readonly bands: readonly CommissionRuleBand[];
}

const money = (value: Dec): DecimalString => (value.isZero() ? ZERO : value).toFixed(2);
const sorted = (bands: readonly CommissionRuleBand[]): CommissionRuleBand[] =>
  [...bands].sort((a, b) => new Decimal(a.ceiling).comparedTo(b.ceiling));

/** The most specific rule that covers the seller (and, for items, the parent group); ties go to the smallest code. */
function pick(rules: readonly CommissionRule[], kind: CommissionRule['kind'], sellerCode: number, groupCode: number | null): CommissionRule | null {
  const specificity = (rule: CommissionRule): number => (kind === 'item' && rule.groups.length > 0 ? 1 : 0) + (rule.sellers.length > 0 ? 1 : 0);
  const applicable = rules.filter(
    (rule) =>
      rule.kind === kind &&
      (kind !== 'item' || rule.groups.length === 0 || (groupCode !== null && rule.groups.includes(groupCode))) &&
      (rule.sellers.length === 0 || rule.sellers.includes(sellerCode)),
  );
  return applicable.sort((a, b) => specificity(b) - specificity(a) || a.code - b.code)[0] ?? null;
}

/**
 * A seller explicitly linked (listed in `sellers`) to a billing rule takes part only in that rule: no item commission at all.
 * A billing rule without sellers (general rule) never makes anyone billing-only. Rules given are the active ones.
 */
export const isBillingOnlySeller = (rules: readonly CommissionRule[], sellerCode: number): boolean =>
  rules.some((rule) => rule.kind === 'billing' && rule.sellers.includes(sellerCode));

export const itemCommissionRule =(rules: readonly CommissionRule[], sellerCode: number, groupCode: number | null): CommissionRule | null =>
  pick(rules, 'item', sellerCode, groupCode);

const amountOf = (band: CommissionRuleBand | null, value: Dec): Dec => {
  if (band === null) return ZERO;
  return band.rateType === 'percent' ? value.times(band.rate).div(100).toDecimalPlaces(2) : new Decimal(band.rate);
};

export interface ItemCommissionInput {
  readonly sellerCode: number;
  /** Parent group of the product; null = unknown. */
  readonly groupCode: number | null;
  /** Item value after discount. */
  readonly value: DecimalString;
  readonly discountPercent: DecimalString;
}

export interface ItemCommission {
  readonly rule: CommissionRule | null;
  /** The previous band's ceiling; null for the first band. */
  readonly floor: DecimalString | null;
  /** null = above the last band of the rule (or no rule): nothing is paid. */
  readonly ceiling: DecimalString | null;
  /** Percent paid by the band; "0" when nothing is paid or the band pays a fixed amount. */
  readonly ratePercent: DecimalString;
  readonly commission: DecimalString;
}

export function itemCommission(rules: readonly CommissionRule[], input: ItemCommissionInput): ItemCommission {
  const rule = isBillingOnlySeller(rules, input.sellerCode) ? null : itemCommissionRule(rules, input.sellerCode, input.groupCode);
  if (rule === null) return { rule, floor: null, ceiling: null, ratePercent: '0', commission: '0.00' };
  const bands = sorted(rule.bands);
  const discount = bands.some((band) => band.basis === 'discount');
  const compared = new Decimal(discount || bands.length === 0 ? input.discountPercent : input.value);
  const index = bands.findIndex((band) => new Decimal(band.ceiling).greaterThanOrEqualTo(compared));
  const band = index < 0 ? null : bands[index]!;
  const previous = index < 0 ? bands.at(-1) : bands[index - 1];
  return {
    rule,
    floor: previous?.ceiling ?? null,
    ceiling: band?.ceiling ?? null,
    ratePercent: band?.rateType === 'percent' ? band.rate : '0',
    commission: money(amountOf(band, new Decimal(input.value))),
  };
}

/** Commission over the seller's invoicing of a month; above the last band the last one keeps paying (unlike items). */
export function billingCommission(rules: readonly CommissionRule[], sellerCode: number, total: DecimalString): DecimalString {
  const rule = pick(rules, 'billing', sellerCode, null);
  if (rule === null) return '0.00';
  const bands = sorted(rule.bands);
  const value = new Decimal(total);
  const band = bands.find((candidate) => new Decimal(candidate.ceiling).greaterThanOrEqualTo(value)) ?? bands.at(-1) ?? null;
  return money(amountOf(band, value));
}

/** Items of one note with the same parent group and discount, as the ERP function paid them. Returns are negative. */
export interface CommissionCheckLine {
  readonly sellerCode: number;
  readonly groupCode: number | null;
  readonly discountPercent: DecimalString;
  readonly items: number;
  readonly base: DecimalString;
  readonly commission: DecimalString;
}

/**
 * Counts the lines the mirrored rules do not reproduce. The ERP rounds each item, so half a cent per item is tolerated.
 * Rules that band by item value cannot be checked on grouped lines and are skipped.
 */
export function checkCommissionLines(
  rules: readonly CommissionRule[],
  lines: readonly CommissionCheckLine[],
): { checked: number; mismatched: number } {
  let checked = 0;
  let mismatched = 0;
  for (const line of lines) {
    if (isBillingOnlySeller(rules, line.sellerCode)) continue;
    const rule = itemCommissionRule(rules, line.sellerCode, line.groupCode);
    if (rule !== null && rule.bands.some((band) => band.basis === 'value')) continue;
    checked += 1;
    const sign = new Decimal(line.base).isNegative() ? -1 : 1;
    const base = new Decimal(line.base).abs();
    const computed = itemCommission(rules, { ...line, value: base.toFixed(2) });
    const fixedBand = computed.ceiling !== null && computed.ratePercent === '0';
    const expected = (fixedBand ? new Decimal(computed.commission).times(line.items) : new Decimal(computed.commission)).times(sign);
    const tolerance = new Decimal(line.items).times('0.005').plus('0.005');
    if (expected.minus(line.commission).abs().greaterThan(tolerance)) mismatched += 1;
  }
  return { checked, mismatched };
}
