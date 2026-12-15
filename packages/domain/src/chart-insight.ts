import { Decimal as BaseDecimal } from 'decimal.js';
import type { DecimalString } from './money.js';

/**
 * Figures the interactive charts show on hover or touch (Gestão, Início): the same arithmetic on the site and in the app, exact
 * decimals only. A goal that is missing, zero or malformed is "no goal" and yields no percent at all.
 */

const Decimal = BaseDecimal.clone({ precision: 40, rounding: BaseDecimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof Decimal>;

const PLAIN_DECIMAL = /^-?\d+(\.\d+)?$/;

function parse(value: string | null | undefined): Dec | null {
  if (value === null || value === undefined || !PLAIN_DECIMAL.test(value)) return null;
  return new Decimal(value);
}

const onePlace = (value: Dec): string => {
  const text = value.toFixed(1);
  return text === '-0.0' ? '0.0' : text;
};

export interface GoalComparison {
  /** Difference against the goal in percent of the goal, one decimal, signed (negative below). */
  readonly percent: string;
  /** From the rounded percent: `equal` when it shows as zero. */
  readonly direction: 'above' | 'below' | 'equal';
}

/** `(value − goal) / goal × 100`: green above, red below. `null` without a usable (positive) goal. */
export function goalComparison(value: DecimalString, goal: DecimalString | null): GoalComparison | null {
  const amount = parse(value);
  const target = parse(goal);
  if (amount === null || target === null || !target.gt(0)) return null;
  const percent = onePlace(amount.minus(target).times(100).div(target));
  if (percent === '0.0') return { percent, direction: 'equal' };
  return { percent, direction: percent.startsWith('-') ? 'below' : 'above' };
}

/** `value / goal × 100`, one decimal. `null` without a usable (positive) goal. */
export function goalAttainmentPercent(value: DecimalString, goal: DecimalString | null): string | null {
  const amount = parse(value);
  const target = parse(goal);
  if (amount === null || target === null || !target.gt(0)) return null;
  return onePlace(amount.times(100).div(target));
}

/** 1-based position of `values[index]` among `values`, highest first; equal values share the position. `null` when out of range or malformed. */
export function rankPositionOf(values: readonly DecimalString[], index: number): number | null {
  if (!Number.isInteger(index) || index < 0 || index >= values.length) return null;
  const parsed = values.map(parse);
  const own = parsed[index];
  if (own === null || own === undefined) return null;
  let ahead = 0;
  for (const other of parsed) {
    if (other === null) return null;
    if (other.gt(own)) ahead += 1;
  }
  return ahead + 1;
}
