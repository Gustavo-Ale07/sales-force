import { Decimal as BaseDecimal } from 'decimal.js';
import type { DecimalString } from './money.js';

/**
 * ABC curve of products by invoiced value (owner definition 2026-12-08): A = the products that add up to the first 80 %,
 * B = the next 15 %, C = the last 5 %. The product that crosses a limit belongs to the class it started in.
 */

const Decimal = BaseDecimal.clone({ precision: 40, rounding: BaseDecimal.ROUND_HALF_UP });
const ZERO = new Decimal(0);

export type AbcCategory = 'A' | 'B' | 'C';
export type AbcPeriod = 'month' | 'quarter' | 'semester' | 'year';

export interface AbcItem {
  readonly productCode: number;
  readonly value: DecimalString;
  /** Percent of the total, two decimals. */
  readonly share: string;
  readonly cumulative: string;
  readonly abc: AbcCategory;
}

export interface AbcSummary {
  readonly abc: AbcCategory;
  readonly count: number;
  readonly value: DecimalString;
  readonly share: string | null;
}

/** Products with no positive value are left out. Largest first; ties by product code. */
export function abcCurve(sales: readonly { readonly productCode: number; readonly value: DecimalString }[]): {
  total: DecimalString;
  items: AbcItem[];
  classes: AbcSummary[];
} {
  const byProduct = new Map<number, InstanceType<typeof Decimal>>();
  for (const sale of sales) byProduct.set(sale.productCode, (byProduct.get(sale.productCode) ?? ZERO).plus(sale.value));
  const ordered = [...byProduct.entries()]
    .filter(([, value]) => value.greaterThan(0))
    .sort(([a, x], [b, y]) => y.comparedTo(x) || a - b);
  const total = ordered.reduce((sum, [, value]) => sum.plus(value), ZERO);

  let running = ZERO;
  const items = ordered.map(([productCode, value]): AbcItem => {
    const before = running.times(100).div(total);
    running = running.plus(value);
    return {
      productCode,
      value: value.toFixed(2),
      share: value.times(100).div(total).toFixed(2),
      cumulative: running.times(100).div(total).toFixed(2),
      abc: before.lessThan(80) ? 'A' : before.lessThan(95) ? 'B' : 'C',
    };
  });
  const classes = (['A', 'B', 'C'] as const).map((abc): AbcSummary => {
    const own = items.filter((item) => item.abc === abc);
    const value = own.reduce((sum, item) => sum.plus(item.value), ZERO);
    return { abc, count: own.length, value: value.toFixed(2), share: total.isZero() ? null : value.times(100).div(total).toFixed(2) };
  });
  return { total: total.toFixed(2), items, classes };
}

/**
 * Months (`YYYY-MM`, oldest first) of a period ending at `month`: quarter and semester are rolling, year is January to
 * `month`.
 */
export function abcPeriodMonths(month: string, period: AbcPeriod): string[] {
  const year = Number(month.slice(0, 4));
  const last = Number(month.slice(5, 7));
  const count = period === 'month' ? 1 : period === 'quarter' ? 3 : period === 'semester' ? 6 : last;
  return Array.from({ length: count }, (_, index) => {
    const serial = year * 12 + (last - 1) - (count - 1 - index);
    return `${Math.floor(serial / 12)}-${String((serial % 12) + 1).padStart(2, '0')}`;
  });
}
