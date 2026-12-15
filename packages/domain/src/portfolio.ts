import { Decimal as BaseDecimal } from 'decimal.js';
import type { DecimalString } from './money.js';

/**
 * Customer portfolio situation, from monthly purchase totals. Month granularity: with `gap` = reference month minus the month of the
 * last purchase up to it (0 = bought in the reference month),
 *  - active:  gap 0 to 2 ("less than 3 months");
 *  - at risk: gap 3 to 6;
 *  - stopped: gap 7 to 24.
 * More than 24 months without buying (owner rule 2026-12-08) leaves the portfolio: no situation, in no number.
 * A customer passes into stopped in exactly one month (gap 7). Reactivated = bought in the month after more than 6 full months
 * without a purchase (previous purchase 8 or more months before, even one that had already left the portfolio). New = the first
 * purchase ever is in the month. A customer that never bought up to the reference month has no situation at all.
 */
const AT_RISK_FROM = 3;
const STOPPED_FROM = 7;
const STOPPED_UNTIL = 24;
/** Calendar months of the "used to buy per month" window (and its divisor), ending at the month of the last purchase. */
const USUAL_WINDOW = 12;

const Decimal = BaseDecimal.clone({ precision: 40, rounding: BaseDecimal.ROUND_HALF_UP });

export type PortfolioStatus = 'active' | 'atRisk' | 'stopped';

export interface PortfolioPurchase {
  /** `YYYY-MM` (a `YYYY-MM-DD` of the month is accepted). */
  readonly month: string;
  readonly amount: DecimalString;
  readonly documents: number;
}

/** One customer's purchases, oldest first, with the month as a running index. */
export type PortfolioHistory = readonly { readonly index: number; readonly amount: DecimalString }[];

export interface PortfolioSituation {
  readonly status: PortfolioStatus;
  /** Whole months since the last purchase (0 = bought in the reference month). */
  readonly monthsSince: number;
  readonly isNew: boolean;
  /** Full months without a purchase before returning in the reference month; null when not reactivated. */
  readonly reactivatedAfter: number | null;
  /** Passed into stopped in the reference month. */
  readonly justStopped: boolean;
  /** Bought in the reference month; null when it did not. */
  readonly purchased: DecimalString | null;
}

export interface PortfolioTally {
  readonly counts: { active: number; atRisk: number; stopped: number; total: number };
  readonly newCustomers: number;
  readonly reactivated: number;
  readonly justStopped: number;
  /** Customers that bought in the month. */
  readonly served: number;
}

const monthIndex = (month: string): number => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

/** A row without document and without value is not a purchase. */
export function portfolioHistory(purchases: readonly PortfolioPurchase[]): PortfolioHistory {
  return purchases
    .filter((row) => row.documents > 0 || new Decimal(row.amount).gt(0))
    .map((row) => ({ index: monthIndex(row.month), amount: row.amount }))
    .sort((a, b) => a.index - b.index);
}

/** Position of the last purchase at or before `reference`, -1 when there is none. */
function lastAt(history: PortfolioHistory, reference: number): number {
  let at = history.length - 1;
  while (at >= 0 && (history[at]?.index ?? 0) > reference) at -= 1;
  return at;
}

export function portfolioSituation(history: PortfolioHistory, month: string): PortfolioSituation | null {
  const reference = monthIndex(month);
  const at = lastAt(history, reference);
  const last = history[at];
  if (last === undefined) return null;
  const gap = reference - last.index;
  if (gap > STOPPED_UNTIL) return null;
  const before = history[at - 1];
  const boughtNow = gap === 0;
  // Gap of the previous purchase as it was at the end of the previous month.
  const returned = boughtNow && before !== undefined && reference - 1 - before.index >= STOPPED_FROM;
  return {
    status: gap < AT_RISK_FROM ? 'active' : gap < STOPPED_FROM ? 'atRisk' : 'stopped',
    monthsSince: gap,
    isNew: boughtNow && before === undefined,
    reactivatedAfter: returned ? reference - before.index - 1 : null,
    justStopped: gap === STOPPED_FROM,
    purchased: boughtNow ? last.amount : null,
  };
}

/**
 * "Used to buy per month" (owner rule 2026-12-09): total bought in the 12 calendar months ending at the month of the last purchase up
 * to `month` (that month included), divided by 12. Months without a purchase count as zero, also when the customer has less than
 * 12 months of history.
 */
export function usualMonthlyPurchase(history: PortfolioHistory, month: string): DecimalString {
  const at = lastAt(history, monthIndex(month));
  const last = history[at];
  if (last === undefined) return '0.00';
  let sum = new Decimal(0);
  for (let i = at; i >= 0; i -= 1) {
    const row = history[i];
    if (row === undefined || last.index - row.index >= USUAL_WINDOW) break;
    sum = sum.plus(row.amount);
  }
  return sum.dividedBy(USUAL_WINDOW).toFixed(2);
}

const normalizedName = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Generic registration inherited from the legacy system ("CLIENTE NAO IDENTIFICADO - LEGADO"): not a real customer, so it is in no
 * portfolio number or list. Name rule (case and accent insensitive): contains "LEGADO" or "NAO IDENTIFICADO".
 */
export function isGenericLegacyCustomer(...names: readonly (string | null | undefined)[]): boolean {
  return names.some((name) => {
    if (name === null || name === undefined) return false;
    const text = normalizedName(name);
    return text.includes('LEGADO') || text.includes('NAO IDENTIFICADO');
  });
}

/**
 * The day of the previous month that matches `referenceDate` (`YYYY-MM-DD`): the same day of the month, or the last day of the
 * previous month when it is shorter (31/03 → 28/02). A closed month's reference date is its last day, so it is compared whole.
 */
export function previousMonthSameDay(referenceDate: string): string {
  const year = Number(referenceDate.slice(0, 4));
  const monthIndexOfDate = Number(referenceDate.slice(5, 7)) - 1;
  const day = Number(referenceDate.slice(8, 10));
  const last = new Date(Date.UTC(year, monthIndexOfDate, 0));
  const matching = Math.min(day, last.getUTCDate());
  return `${last.toISOString().slice(0, 8)}${String(matching).padStart(2, '0')}`;
}

/** What one customer did in the month: the date of the first invoice of the month. */
export interface PortfolioFirstPurchase {
  readonly history: PortfolioHistory;
  /** `YYYY-MM-DD`; undefined when no invoice of the month is known for the customer. */
  readonly firstInvoiceDate: string | undefined;
}

/**
 * Served, new and reactivated customers of `month` counting only those whose first invoice of the month is on or before `cutoff`:
 * the previous month up to the same day of the month as the reference date (the month in progress is not compared with a whole one).
 */
export function portfolioTallyUpTo(customers: Iterable<PortfolioFirstPurchase>, month: string, cutoff: string): { served: number; newCustomers: number; reactivated: number } {
  let served = 0;
  let newCustomers = 0;
  let reactivated = 0;
  for (const { history, firstInvoiceDate } of customers) {
    if (firstInvoiceDate === undefined || firstInvoiceDate > cutoff) continue;
    const situation = portfolioSituation(history, month);
    if (situation === null || situation.purchased === null) continue;
    served += 1;
    if (situation.isNew) newCustomers += 1;
    if (situation.reactivatedAfter !== null) reactivated += 1;
  }
  return { served, newCustomers, reactivated };
}

export function portfolioTally(histories: Iterable<PortfolioHistory>, month: string): PortfolioTally {
  const counts = { active: 0, atRisk: 0, stopped: 0, total: 0 };
  let newCustomers = 0;
  let reactivated = 0;
  let justStopped = 0;
  let served = 0;
  for (const history of histories) {
    const situation = portfolioSituation(history, month);
    if (situation === null) continue;
    counts[situation.status] += 1;
    counts.total += 1;
    if (situation.isNew) newCustomers += 1;
    if (situation.reactivatedAfter !== null) reactivated += 1;
    if (situation.justStopped) justStopped += 1;
    if (situation.purchased !== null) served += 1;
  }
  return { counts, newCustomers, reactivated, justStopped, served };
}
