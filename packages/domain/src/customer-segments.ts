/**
 * Purchase-segment windows of the customer list cards (today, this week, this month, last 30 days), in America/Sao_Paulo
 * (UTC-3, no daylight saving since 2019). Pure: the clock is injected. Dates are `YYYY-MM-DD` calendar dates of the business zone.
 */
const SAO_PAULO_OFFSET_HOURS = -3;

export interface CustomerSegmentWindows {
  /** Today's business date. */
  readonly today: string;
  /** Monday of the current week (weeks run Monday to Sunday). */
  readonly weekStart: string;
  /** First day of the current month. */
  readonly monthStart: string;
  /** The business date 30 days before today: a purchase on or after it is "within the last 30 days". */
  readonly thirtyDaysAgo: string;
}

function isoDate(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

const DAY_MS = 86_400_000;

export function customerSegmentWindows(now: Date): CustomerSegmentWindows {
  // Shift to business wall-clock time, then read the UTC fields as the Sao Paulo calendar.
  const local = new Date(now.getTime() + SAO_PAULO_OFFSET_HOURS * 3_600_000);
  const dayMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const sinceMonday = (local.getUTCDay() + 6) % 7;
  return {
    today: isoDate(dayMs),
    weekStart: isoDate(dayMs - sinceMonday * DAY_MS),
    monthStart: isoDate(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1)),
    thirtyDaysAgo: isoDate(dayMs - 30 * DAY_MS),
  };
}

export interface CustomerPurchaseFacts {
  /** Business date of the latest purchase (sent sale document), or `null`. */
  readonly lastPurchaseDate: string | null;
  /** Bought in the current month according to the monthly totals (documents > 0). */
  readonly boughtThisMonthByTotals: boolean;
  /** Any purchase at all (documents or monthly totals). */
  readonly everBought: boolean;
}

export type CustomerPurchaseSegments = Readonly<Record<'month' | 'week' | 'today' | 'noOrders30d' | 'never', boolean>>;

export function customerPurchaseSegments(facts: CustomerPurchaseFacts, windows: CustomerSegmentWindows): CustomerPurchaseSegments {
  const last = facts.lastPurchaseDate;
  return {
    today: last !== null && last >= windows.today,
    week: last !== null && last >= windows.weekStart,
    month: facts.boughtThisMonthByTotals || (last !== null && last >= windows.monthStart),
    noOrders30d: facts.everBought && (last === null || last < windows.thirtyDaysAgo) && !facts.boughtThisMonthByTotals,
    never: !facts.everBought,
  };
}
