import { Decimal as BaseDecimal } from 'decimal.js';
import { resolveSellerGoals, type SellerGoal } from './goals.js';
import { daysOfMonth, workedDays, type WorkCalendar } from './management-month.js';
import type { DecimalString } from './money.js';

/**
 * Figures of the management panel ("Gestão"). Pure functions over monthly aggregates mirrored from the ERP; today is injected.
 * Exact decimal arithmetic only. A goal of zero or no goal is "no goal" (`null`), and then there is no percent at all.
 * No cost, margin or commission exists here.
 */

const Decimal = BaseDecimal.clone({ precision: 40, rounding: BaseDecimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof Decimal>;

const ZERO = new Decimal(0);

/** Invoiced value of one seller in one week of one month (a week across two months has one bucket per month). */
export interface ManagementSalesBucket {
  readonly sellerCode: number;
  /** `YYYY-MM`. */
  readonly month: string;
  /** Monday of the week, `YYYY-MM-DD`. */
  readonly weekStart: string;
  readonly invoiced: DecimalString;
  /** Part of `invoiced` that came from orders of earlier months. */
  readonly invoicedFromEarlier: DecimalString;
}

/**
 * Orders placed in one month and not invoiced in it: `billedMonth` null = still open. A partly invoiced order counts in parts,
 * each with the value invoiced in that month or still open.
 */
export interface ManagementOrderBalance {
  readonly sellerCode: number;
  readonly orderMonth: string;
  readonly billedMonth: string | null;
  readonly amount: DecimalString;
}

export interface ManagementProductBucket {
  readonly sellerCode: number;
  readonly month: string;
  readonly productCode: number;
  readonly value: DecimalString;
}

/** The previous balance taken at the turn of `month`, per seller; it does not change during the month. */
export interface ManagementFrozenBalance {
  readonly month: string;
  readonly rows: readonly { readonly sellerCode: number; readonly amount: DecimalString }[];
}

export interface ManagementData {
  readonly sales: readonly ManagementSalesBucket[];
  readonly orders: readonly ManagementOrderBalance[];
  readonly goals: readonly SellerGoal[];
  /** Absent or `null`: no balance was taken for the month, and the figure is computed from `orders`. */
  readonly frozen?: ManagementFrozenBalance | null;
}

export interface ManagementAmounts {
  readonly goal: DecimalString | null;
  readonly week: DecimalString;
  readonly invoiced: DecimalString;
  readonly openOrders: DecimalString;
  readonly total: DecimalString;
  readonly previousBalance: DecimalString;
  readonly monthSales: DecimalString;
  readonly missing: DecimalString | null;
  readonly invoicedPercent: string | null;
  readonly openPercent: string | null;
  readonly missingPercent: string | null;
  readonly totalPercent: string | null;
  readonly attainedPercent: string | null;
}

export interface ManagementRow {
  readonly sellerCode: number;
  readonly figures: ManagementAmounts;
}

export interface ManagementComparison {
  readonly value: DecimalString;
  readonly percent: string | null;
  readonly againstFrom: string;
  readonly againstTo: string;
}

export interface ManagementSellerAnalysis {
  readonly figures: ManagementAmounts;
  readonly performance: { readonly level: 'high' | 'medium' | 'low' | null; readonly percent: string | null };
  /** What `performance` compares with: the known months (up to six) before `month`, oldest first, and their average. */
  readonly performanceBase: { readonly average: DecimalString | null; readonly months: { month: string; value: DecimalString }[] };
  readonly productCount: number;
  readonly productCountDelta: number | null;
  readonly evolution: {
    readonly year: number;
    readonly previousYear: number;
    readonly months: { month: number; current: DecimalString | null; previous: DecimalString | null; goal: DecimalString | null }[];
  };
  readonly comparisons: { readonly quarter: ManagementComparison; readonly semester: ManagementComparison; readonly year: ManagementComparison };
  readonly topProducts: { productCode: number; value: DecimalString }[];
}

// ---- calendar (pure: every date is given) ---------------------------------------------------------

const AVAILABLE_MONTHS = 12;

export function shiftMonth(month: string, by: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  for (let month = from; month <= to; month = shiftMonth(month, 1)) months.push(month);
  return months;
}

function isoDay(utcMillis: number): string {
  return new Date(utcMillis).toISOString().slice(0, 10);
}

/**
 * `today` is `YYYY-MM-DD` in the installation's time zone. `historyStart` (`YYYY-MM`) is the first month the ERP has sales
 * for: earlier months are not offered (they are unknown, never zero).
 */
export function managementCalendar(month: string, today: string, historyStart: string | null = null): { availableMonths: string[]; referenceDate: string; weekStart: string } {
  const current = today.slice(0, 7);
  const referenceDate = month === current ? today : isoDay(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
  const reference = Date.parse(`${referenceDate}T00:00:00Z`);
  const sinceMonday = (new Date(reference).getUTCDay() + 6) % 7;
  return {
    availableMonths: Array.from({ length: AVAILABLE_MONTHS }, (_, i) => shiftMonth(current, -i)).filter(
      (of) => of === current || historyStart === null || of >= historyStart,
    ),
    referenceDate,
    weekStart: isoDay(reference - sinceMonday * 86_400_000),
  };
}

/**
 * Worked days of `month` (weekends and the registered days off do not count; a half day counts as half) and how many have
 * passed up to `today` (inclusive). `null` for a closed or future month: it is compared whole. `today` is `YYYY-MM-DD` in the
 * installation's time zone.
 */
export function businessDaysOfMonth(month: string, today: string, calendar?: WorkCalendar): { elapsed: number; total: number } | null {
  if (today.slice(0, 7) !== month) return null;
  const days = daysOfMonth(month);
  return { elapsed: workedDays(days.filter((day) => day <= today), calendar), total: workedDays(days, calendar) };
}

// ---- figures --------------------------------------------------------------------------------------

interface Raw {
  goal: Dec | null;
  week: Dec;
  invoiced: Dec;
  openOrders: Dec;
  previousBalance: Dec;
  /** Part of invoiced + open that was ordered before the month, as it stands now: what the month's sales leave out. */
  carried: Dec;
}

const emptyRaw = (): Raw => ({ goal: null, week: ZERO, invoiced: ZERO, openOrders: ZERO, previousBalance: ZERO, carried: ZERO });

const money = (value: Dec): DecimalString => value.toFixed(2);

function onePlace(value: Dec): string {
  const text = value.toFixed(1);
  return text === '-0.0' ? '0.0' : text;
}

const shareOf = (value: Dec, goal: Dec | null): string | null => (goal === null ? null : onePlace(value.times(100).div(goal)));

function amountsOf(raw: Raw): ManagementAmounts {
  const total = raw.invoiced.plus(raw.openOrders);
  const monthSales = Decimal.max(ZERO, total.minus(raw.carried));
  const missing = raw.goal === null ? null : Decimal.max(ZERO, raw.goal.minus(total));
  return {
    goal: raw.goal === null ? null : money(raw.goal),
    week: money(raw.week),
    invoiced: money(raw.invoiced),
    openOrders: money(raw.openOrders),
    total: money(total),
    previousBalance: money(raw.previousBalance),
    monthSales: money(monthSales),
    missing: missing === null ? null : money(missing),
    invoicedPercent: shareOf(raw.invoiced, raw.goal),
    openPercent: shareOf(raw.openOrders, raw.goal),
    missingPercent: missing === null ? null : shareOf(missing, raw.goal),
    totalPercent: shareOf(total, raw.goal),
    attainedPercent: shareOf(monthSales, raw.goal),
  };
}

/** The goal of each seller in each month (general line wins), only positive values. Key `seller|month`. */
function goalMap(goals: readonly SellerGoal[]): Map<string, Dec> {
  const map = new Map<string, Dec>();
  for (const goal of resolveSellerGoals(goals)) {
    const key = `${goal.sellerCode}|${goal.month}`;
    map.set(key, (map.get(key) ?? ZERO).plus(goal.revenueTarget));
  }
  for (const [key, value] of map) if (!value.gt(0)) map.delete(key);
  return map;
}

const openAt = (order: ManagementOrderBalance, month: string): boolean =>
  order.orderMonth <= month && (order.billedMonth === null || order.billedMonth > month);

function rawByMonth(data: ManagementData, month: string, weekStart: string, goals: Map<string, Dec>): Map<number, Raw> {
  const bySeller = new Map<number, Raw>();
  const rawOf = (sellerCode: number): Raw => {
    let raw = bySeller.get(sellerCode);
    if (raw === undefined) bySeller.set(sellerCode, (raw = emptyRaw()));
    return raw;
  };
  for (const sale of data.sales) {
    if (sale.month !== month) continue;
    const raw = rawOf(sale.sellerCode);
    raw.invoiced = raw.invoiced.plus(sale.invoiced);
    if (sale.weekStart === weekStart) raw.week = raw.week.plus(sale.invoiced);
  }
  const previous = shiftMonth(month, -1);
  const frozen = data.frozen?.month === month ? data.frozen : null;
  for (const row of frozen?.rows ?? []) {
    const raw = rawOf(row.sellerCode);
    raw.previousBalance = raw.previousBalance.plus(row.amount);
  }
  for (const order of data.orders) {
    // Previous balance (owner 2026-12-11): everything ordered before the month, of any earlier month, not invoiced at its turn.
    if (openAt(order, previous)) {
      const raw = rawOf(order.sellerCode);
      raw.carried = raw.carried.plus(order.amount);
      if (frozen === null) raw.previousBalance = raw.previousBalance.plus(order.amount);
    }
    if (!openAt(order, month)) continue;
    const raw = rawOf(order.sellerCode);
    raw.openOrders = raw.openOrders.plus(order.amount);
  }
  for (const [key, value] of goals) {
    const [sellerCode, goalMonth] = key.split('|');
    if (goalMonth === month) rawOf(Number(sellerCode)).goal = value;
  }
  return bySeller;
}

/** One row per seller with a goal or any non-zero value in the month. */
export function managementMonthRows(data: ManagementData, month: string, weekStart: string): ManagementRow[] {
  return [...rawByMonth(data, month, weekStart, goalMap(data.goals))]
    .filter(([, raw]) => raw.goal !== null || [raw.invoiced, raw.openOrders, raw.previousBalance, raw.carried].some((value) => !value.isZero()))
    .map(([sellerCode, raw]) => ({ sellerCode, figures: amountsOf(raw) }))
    .sort((a, b) => a.sellerCode - b.sellerCode);
}

/** Totals of the given rows; the goal is the sum of the non-null goals, `null` when none has a goal. */
export function managementTotal(rows: readonly ManagementRow[]): ManagementAmounts {
  const total = emptyRaw();
  for (const { figures } of rows) {
    if (figures.goal !== null) total.goal = (total.goal ?? ZERO).plus(figures.goal);
    total.week = total.week.plus(figures.week);
    total.invoiced = total.invoiced.plus(figures.invoiced);
    total.openOrders = total.openOrders.plus(figures.openOrders);
    total.previousBalance = total.previousBalance.plus(figures.previousBalance);
    total.carried = total.carried.plus(figures.total).minus(figures.monthSales);
  }
  return amountsOf(total);
}

/**
 * The three lines that make up "Vendas do mês": invoiced + open orders − what came over from earlier months. The last one is what was
 * actually deducted (total − month sales), so the lines always add up to the figure.
 */
export function managementSalesParts(amounts: ManagementAmounts): { invoiced: DecimalString; openOrders: DecimalString; previousBalance: DecimalString } {
  return { invoiced: amounts.invoiced, openOrders: amounts.openOrders, previousBalance: money(new Decimal(amounts.total).minus(amounts.monthSales)) };
}

// ---- one seller -----------------------------------------------------------------------------------

const variation = (value: Dec, against: Dec): string | null => (against.gt(0) ? onePlace(value.minus(against).times(100).div(against)) : null);

export function managementSellerAnalysis(
  data: ManagementData & { readonly products: readonly ManagementProductBucket[] },
  sellerCode: number,
  month: string,
  weekStart: string,
  historyStart: string | null = null,
  today: string | null = null,
  options: { readonly calendar?: WorkCalendar; /** First month (`YYYY-MM`) the performance average may use. */ readonly averageFrom?: string } = {},
): ManagementSellerAnalysis {
  const known = (of: string): boolean => historyStart === null || of >= historyStart;
  const own = <T extends { readonly sellerCode: number }>(rows: readonly T[]): T[] => rows.filter((row) => row.sellerCode === sellerCode);
  const frozen = data.frozen ? { month: data.frozen.month, rows: own(data.frozen.rows) } : null;
  const scoped: ManagementData = { sales: own(data.sales), orders: own(data.orders), goals: own(data.goals), frozen };
  const goals = goalMap(scoped.goals);

  const cache = new Map<string, Dec>();
  const monthSales = (of: string): Dec => {
    let value = cache.get(of);
    if (value === undefined) {
      const raw = rawByMonth(scoped, of, weekStart, goals).get(sellerCode) ?? emptyRaw();
      cache.set(of, (value = new Decimal(amountsOf(raw).monthSales)));
    }
    return value;
  };
  const sum = (from: string, to: string): Dec => monthsBetween(from, to).reduce((total, of) => total.plus(monthSales(of)), ZERO);

  const current = monthSales(month);
  const earlier = monthsBetween(shiftMonth(month, -6), shiftMonth(month, -1)).filter((of) => known(of) && (options.averageFrom === undefined || of >= options.averageFrom));
  const fullAverage = earlier.length === 0 ? ZERO : earlier.reduce((total, of) => total.plus(monthSales(of)), ZERO).div(earlier.length);
  // Month in progress: the average counts only the share of business days already passed (owner 2026-12-15).
  const days = today === null ? null : businessDaysOfMonth(month, today, options.calendar);
  const average = days === null || days.total === 0 ? fullAverage : fullAverage.times(days.elapsed).div(days.total);
  const percent = variation(current, average);
  const level = percent === null ? null : new Decimal(percent).gt(5) ? 'high' : new Decimal(percent).lt(-5) ? 'low' : 'medium';

  const productsOf = (of: string) => soldProducts(data.products, sellerCode, of);
  const products = productsOf(month);

  const comparison = (from: string, to: string, againstFrom: string, againstTo: string): ManagementComparison => {
    const value = sum(from, to);
    // A comparison period the ERP does not cover entirely has no variation: a partial base would mislead.
    const percent = known(againstFrom) ? variation(value, sum(againstFrom, againstTo)) : null;
    return { value: money(value), percent, againstFrom, againstTo };
  };

  const year = Number(month.slice(0, 4));
  const january = `${year}-01`;

  return {
    figures: amountsOf(rawByMonth(scoped, month, weekStart, goals).get(sellerCode) ?? emptyRaw()),
    performance: { level, percent },
    performanceBase: {
      average: percent === null ? null : money(average),
      months: earlier.map((of) => ({ month: of, value: money(monthSales(of)) })),
    },
    productCount: products.length,
    productCountDelta: known(shiftMonth(month, -1)) ? products.length - productsOf(shiftMonth(month, -1)).length : null,
    evolution: {
      year,
      previousYear: year - 1,
      months: Array.from({ length: 12 }, (_, i) => {
        const number = String(i + 1).padStart(2, '0');
        const ofYear = `${year}-${number}`;
        const target = goals.get(`${sellerCode}|${ofYear}`);
        return {
          month: i + 1,
          current: ofYear <= month && known(ofYear) ? money(monthSales(ofYear)) : null,
          previous: known(`${year - 1}-${number}`) ? money(monthSales(`${year - 1}-${number}`)) : null,
          goal: target === undefined ? null : money(target),
        };
      }),
    },
    comparisons: {
      quarter: comparison(shiftMonth(month, -2), month, shiftMonth(month, -5), shiftMonth(month, -3)),
      semester: comparison(shiftMonth(month, -5), month, shiftMonth(month, -11), shiftMonth(month, -6)),
      year: comparison(january, month, `${year - 1}-01`, shiftMonth(month, -12)),
    },
    topProducts: products.slice(0, 5),
  };
}

/** Products one seller sold in the month (positive value), largest first. Their number is "Produtos vendidos". */
export function soldProducts(
  buckets: readonly ManagementProductBucket[],
  sellerCode: number,
  month: string,
): { productCode: number; value: DecimalString }[] {
  const byProduct = new Map<number, Dec>();
  for (const row of buckets) {
    if (row.sellerCode === sellerCode && row.month === month) {
      byProduct.set(row.productCode, (byProduct.get(row.productCode) ?? ZERO).plus(row.value));
    }
  }
  return [...byProduct]
    .filter(([, value]) => value.gt(0))
    .sort(([codeA, a], [codeB, b]) => b.comparedTo(a) || codeA - codeB)
    .map(([productCode, value]) => ({ productCode, value: money(value) }));
}

// ---- names ----------------------------------------------------------------------------------------

const CONNECTORS = new Set(['a', 'da', 'das', 'de', 'do', 'dos', 'e']);

/** pt-BR display casing of a registry name; short connectors stay lowercase except at the start. */
export function displayName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('pt-BR')
    .split(' ')
    .map((word, index) =>
      index > 0 && CONNECTORS.has(word) ? word : word.replace(/(^|[.\-/('])(\p{L})/gu, (_, lead: string, letter: string) => lead + letter.toLocaleUpperCase('pt-BR')),
    )
    .join(' ');
}
