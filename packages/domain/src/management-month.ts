import { Decimal as BaseDecimal } from 'decimal.js';
import type { DecimalString } from './money.js';

/**
 * Work calendar and month figures of the management panel (owner 2026-12-17). Pure functions, exact decimals, today injected.
 * Weekends are never worked; the manager registers holidays, vacations and half days.
 */

const Decimal = BaseDecimal.clone({ precision: 40, rounding: BaseDecimal.ROUND_HALF_UP });

export const NONWORKING_KINDS = ['holiday', 'vacation', 'half'] as const;
export type NonworkingKind = (typeof NONWORKING_KINDS)[number];

/** `YYYY-MM-DD` to what that day is. A day that is not listed is a normal one. */
export type WorkCalendar = ReadonlyMap<string, NonworkingKind>;

const NO_CALENDAR: WorkCalendar = new Map();

/** Weight of one day: 0, 0.5 or 1. */
export function workWeight(day: string, calendar: WorkCalendar = NO_CALENDAR): number {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return 0;
  const kind = calendar.get(day);
  return kind === undefined ? 1 : kind === 'half' ? 0.5 : 0;
}

export function daysOfMonth(month: string): string[] {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  return Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

export function workedDays(days: readonly string[], calendar: WorkCalendar = NO_CALENDAR): number {
  return days.reduce((sum, day) => sum + workWeight(day, calendar), 0);
}

/** The day of `month` on which `worked` days of work are complete; the last day when the month has fewer. */
export function dayOfWorked(month: string, worked: number, calendar: WorkCalendar = NO_CALENDAR): string {
  const days = daysOfMonth(month);
  let sum = 0;
  for (const day of days) {
    sum += workWeight(day, calendar);
    if (worked > 0 && sum >= worked) return day;
  }
  return worked > 0 ? (days[days.length - 1] as string) : `${month}-00`;
}

export interface DayValue {
  readonly day: string;
  readonly value: DecimalString;
}

export interface MonthForecast {
  readonly expected: DecimalString;
  /** `null` with fewer than three closed worked days: there is no spread to speak of. */
  readonly low: DecimalString | null;
  readonly high: DecimalString | null;
  readonly goalPercent: string | null;
  readonly closedDays: number;
  readonly remainingDays: number;
  /** Accumulated invoiced value by worked day, this month against the previous one. */
  readonly curve: readonly { readonly workDay: number; readonly current: DecimalString | null; readonly previous: DecimalString | null }[];
}

/** Value per worked day: what was invoiced on a day without work goes to the next worked one (or the last). */
function byWorkDay(days: readonly string[], values: ReadonlyMap<string, InstanceType<typeof Decimal>>, calendar: WorkCalendar) {
  const out: { day: string; weight: number; value: InstanceType<typeof Decimal> }[] = [];
  let pending = new Decimal(0);
  for (const day of days) {
    const value = values.get(day) ?? new Decimal(0);
    const weight = workWeight(day, calendar);
    if (weight === 0) {
      pending = pending.plus(value);
      continue;
    }
    out.push({ day, weight, value: value.plus(pending) });
    pending = new Decimal(0);
  }
  const last = out[out.length - 1];
  if (last !== undefined) last.value = last.value.plus(pending);
  return out;
}

const sums = (rows: readonly DayValue[]) => {
  const map = new Map<string, InstanceType<typeof Decimal>>();
  for (const row of rows) map.set(row.day, (map.get(row.day) ?? new Decimal(0)).plus(row.value));
  return map;
};

/**
 * "Deve fechar em": invoiced up to yesterday plus the average per closed worked day times the days still to work (today
 * included, it is not closed), never below what is already invoiced. The likely range moves the average by one standard error.
 * `null` while no worked day is closed.
 */
export function monthForecast(input: {
  readonly month: string;
  readonly today: string;
  readonly current: readonly DayValue[];
  readonly previous: readonly DayValue[];
  readonly goal: DecimalString | null;
  readonly calendar?: WorkCalendar;
}): MonthForecast | null {
  const { month, today, goal, calendar = NO_CALENDAR } = input;
  if (today.slice(0, 7) !== month) return null;
  const values = sums(input.current);
  const days = daysOfMonth(month);
  const closed = days.filter((day) => day < today && workWeight(day, calendar) > 0);
  const closedDays = workedDays(closed, calendar);
  if (closedDays === 0) return null;
  const remainingDays = workedDays(days.filter((day) => day >= today), calendar);

  let untilYesterday = new Decimal(0);
  let invoiced = new Decimal(0);
  for (const [day, value] of values) {
    invoiced = invoiced.plus(value);
    if (day < today) untilYesterday = untilYesterday.plus(value);
  }
  const average = untilYesterday.div(closedDays);
  const close = (perDay: InstanceType<typeof Decimal>) => Decimal.max(invoiced, untilYesterday.plus(perDay.times(remainingDays)));
  const expected = close(average);

  // Full-day rate of each closed worked day, for the spread.
  const rates = byWorkDay(days.filter((day) => day < today), values, calendar).map((row) => row.value.div(row.weight));
  let low: InstanceType<typeof Decimal> | null = null;
  let high: InstanceType<typeof Decimal> | null = null;
  if (rates.length >= 3) {
    const mean = rates.reduce((sum, rate) => sum.plus(rate), new Decimal(0)).div(rates.length);
    const variance = rates.reduce((sum, rate) => sum.plus(rate.minus(mean).pow(2)), new Decimal(0)).div(rates.length - 1);
    const error = variance.sqrt().div(new Decimal(rates.length).sqrt());
    low = close(Decimal.max(0, average.minus(error)));
    high = close(average.plus(error));
  }

  const accumulate = (rows: ReturnType<typeof byWorkDay>) => {
    let sum = new Decimal(0);
    return rows.map((row) => ({ day: row.day, total: (sum = sum.plus(row.value)).toFixed(2) }));
  };
  const now = accumulate(byWorkDay(days, values, calendar));
  const before = accumulate(byWorkDay(daysOfMonth(previousMonthKey(month)), sums(input.previous), calendar));
  const curve = Array.from({ length: Math.max(now.length, before.length) }, (_, i) => ({
    workDay: i + 1,
    current: now[i] !== undefined && now[i].day <= today ? now[i].total : null,
    previous: before[i]?.total ?? null,
  }));

  return {
    expected: expected.toFixed(2),
    low: low?.toFixed(2) ?? null,
    high: high?.toFixed(2) ?? null,
    goalPercent: goal === null || !new Decimal(goal).gt(0) ? null : expected.times(100).div(goal).toFixed(1),
    closedDays,
    remainingDays,
    curve,
  };
}

function previousMonthKey(month: string): string {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7));
  return index === 1 ? `${year - 1}-12` : `${year}-${String(index - 1).padStart(2, '0')}`;
}

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

function medianOf(sorted: readonly number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[middle] as number) : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** Median days from the order to its invoice, per invoice month. Invoices without a known order date are left out. */
export function invoiceLeadTimes(rows: readonly { readonly invoiceDay: string; readonly orderDay: string | null }[]): { month: string; medianDays: number; invoices: number }[] {
  const byMonth = new Map<string, number[]>();
  for (const { invoiceDay, orderDay } of rows) {
    if (orderDay === null) continue;
    const month = invoiceDay.slice(0, 7);
    const list = byMonth.get(month) ?? [];
    list.push(Math.max(0, dayNumber(invoiceDay) - dayNumber(orderDay)));
    byMonth.set(month, list);
  }
  return [...byMonth]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, days]) => ({ month, medianDays: medianOf(days.sort((a, b) => a - b)), invoices: days.length }));
}

export const OVERDUE_MIN_PURCHASES = 4;

export interface OverduePurchase {
  readonly customerCode: number;
  readonly lastPurchase: string;
  readonly intervalDays: number;
  readonly lateDays: number;
  readonly averageOrder: DecimalString;
}

/**
 * "Já devia ter comprado": customers with at least four purchase days whose time without buying passed their own normal
 * interval (median of the gaps). Several invoices on one day are one purchase. Largest delay first.
 */
export function overdueCustomers(
  invoices: readonly { readonly customerCode: number; readonly day: string; readonly value: DecimalString }[],
  referenceDay: string,
): OverduePurchase[] {
  const byCustomer = new Map<number, Map<string, InstanceType<typeof Decimal>>>();
  for (const invoice of invoices) {
    if (invoice.day > referenceDay) continue;
    let days = byCustomer.get(invoice.customerCode);
    if (days === undefined) byCustomer.set(invoice.customerCode, (days = new Map()));
    days.set(invoice.day, (days.get(invoice.day) ?? new Decimal(0)).plus(invoice.value));
  }
  const out: OverduePurchase[] = [];
  for (const [customerCode, days] of byCustomer) {
    if (days.size < OVERDUE_MIN_PURCHASES) continue;
    const dates = [...days.keys()].sort();
    const gaps = dates.slice(1).map((date, i) => dayNumber(date) - dayNumber(dates[i] as string));
    const intervalDays = Math.round(medianOf(gaps.sort((a, b) => a - b)));
    const lastPurchase = dates[dates.length - 1] as string;
    const lateDays = dayNumber(referenceDay) - dayNumber(lastPurchase) - intervalDays;
    if (lateDays <= 0) continue;
    const total = [...days.values()].reduce((sum, value) => sum.plus(value), new Decimal(0));
    out.push({ customerCode, lastPurchase, intervalDays, lateDays, averageOrder: total.div(days.size).toFixed(2) });
  }
  return out.sort((a, b) => b.lateDays - a.lateDays || a.customerCode - b.customerCode);
}
