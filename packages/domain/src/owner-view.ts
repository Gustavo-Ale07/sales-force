import { Decimal } from 'decimal.js';

/** Calculations of the owner view ("Visão do dono"). Pure; money and quantities as decimal strings. */

const ZERO = new Decimal(0);
const money = (value: Decimal): string => value.toFixed(2);
const sum = (values: Iterable<Decimal>): Decimal => {
  let total = ZERO;
  for (const value of values) total = total.plus(value);
  return total;
};
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const percent = (current: Decimal, base: Decimal): string | null => (base.gt(0) ? current.minus(base).times(100).div(base).toFixed(1) : null);
const add = <K>(map: Map<K, Decimal>, key: K, value: Decimal): void => {
  map.set(key, (map.get(key) ?? ZERO).plus(value));
};
const largest = <T extends { readonly value: Decimal }>(items: T[]): T[] => items.sort((a, b) => b.value.comparedTo(a.value));

export interface OpenReceivable {
  readonly customerCode: number;
  readonly dueDate: string;
  readonly amount: string;
  readonly paidAmount: string;
}

/**
 * Open receivable titles at `today`. Overdue by age (up to 30, 31 to 90, more than 90 days) and what falls due from today to
 * 30 days ahead.
 */
export function receivablesSummary(titles: readonly OpenReceivable[], today: string) {
  const buckets = { upTo30: ZERO, from31To90: ZERO, over90: ZERO, next30: ZERO };
  const debtors = new Map<number, { value: Decimal; days: number }>();
  const coming = new Map<number, { value: Decimal; dueDate: string }>();
  const recent = new Map<number, Decimal>();
  for (const title of titles) {
    const open = new Decimal(title.amount).minus(title.paidAmount);
    if (!open.gt(0)) continue;
    const age = daysBetween(title.dueDate, today);
    if (age > 0) {
      const bucket = age <= 30 ? 'upTo30' : age <= 90 ? 'from31To90' : 'over90';
      buckets[bucket] = buckets[bucket].plus(open);
      if (bucket === 'upTo30') recent.set(title.customerCode, (recent.get(title.customerCode) ?? ZERO).plus(open));
      const debtor = debtors.get(title.customerCode);
      debtors.set(title.customerCode, { value: (debtor?.value ?? ZERO).plus(open), days: Math.max(debtor?.days ?? 0, age) });
    } else if (age >= -30) {
      buckets.next30 = buckets.next30.plus(open);
      const next = coming.get(title.customerCode);
      coming.set(title.customerCode, {
        value: (next?.value ?? ZERO).plus(open),
        dueDate: next === undefined || title.dueDate < next.dueDate ? title.dueDate : next.dueDate,
      });
    }
  }
  return {
    overdue: money(sum([buckets.upTo30, buckets.from31To90, buckets.over90])),
    upTo30: money(buckets.upTo30),
    from31To90: money(buckets.from31To90),
    over90: money(buckets.over90),
    next30: money(buckets.next30),
    /** Who is behind `upTo30`. */
    recent: largest([...recent].map(([customerCode, value]) => ({ customerCode, value }))).map((r) => ({ customerCode: r.customerCode, value: money(r.value) })),
    debtors: largest([...debtors].map(([customerCode, d]) => ({ customerCode, value: d.value, days: d.days }))).map((d) => ({
      customerCode: d.customerCode,
      value: money(d.value),
      days: d.days,
    })),
    coming: largest([...coming].map(([customerCode, c]) => ({ customerCode, value: c.value, dueDate: c.dueDate }))).map((c) => ({
      customerCode: c.customerCode,
      value: money(c.value),
      dueDate: c.dueDate,
    })),
  };
}

export const PRODUCTION_TOP = 100;
export const PRODUCTION_SHORT_DAYS = 7;

export interface SoldProduct {
  readonly productCode: number;
  readonly quantity: string;
  readonly value: string;
}
export interface ProductStock {
  readonly productCode: number;
  readonly onHand: string;
  readonly reserved: string;
}

/**
 * Among the best sellers (by value) of the window: those with no free stock and those whose free stock lasts less than seven
 * worked days at the average sale per worked day. A product without a stock row has none.
 */
export function productionPriority(sold: readonly SoldProduct[], stock: readonly ProductStock[], workedDaysInWindow: number) {
  const stocks = new Map(stock.map((row) => [row.productCode, Decimal.max(new Decimal(row.onHand).minus(row.reserved), 0)]));
  const top = [...sold]
    .filter((row) => new Decimal(row.quantity).gt(0))
    .sort((a, b) => new Decimal(b.value).comparedTo(a.value) || a.productCode - b.productCode)
    .slice(0, PRODUCTION_TOP);
  const items = top.flatMap((row, rank) => {
    const free = stocks.get(row.productCode) ?? ZERO;
    const perDay = new Decimal(row.quantity).div(Math.max(workedDaysInWindow, 1));
    const days = free.div(perDay);
    const state = free.lte(0) ? ('out' as const) : days.lt(PRODUCTION_SHORT_DAYS) ? ('short' as const) : null;
    return state === null
      ? []
      : [{ productCode: row.productCode, rank: rank + 1, state, free: free.toFixed(2), perDay: perDay.toFixed(2), daysLeft: days.toFixed(1) }];
  });
  items.sort((a, b) => (a.state === b.state ? a.rank - b.rank : a.state === 'out' ? -1 : 1));
  return { total: top.length, out: items.filter((i) => i.state === 'out').length, short: items.filter((i) => i.state === 'short').length, items };
}

export const GROWTH_STATES = 5;

/** The five states that invoiced the most in `month`, each against `previous`. */
export function stateGrowth(rows: readonly { readonly uf: string; readonly month: string; readonly value: string }[], month: string, previous: string) {
  const current = new Map<string, Decimal>();
  const before = new Map<string, Decimal>();
  for (const row of rows) {
    if (row.month === month) add(current, row.uf, new Decimal(row.value));
    else if (row.month === previous) add(before, row.uf, new Decimal(row.value));
  }
  return largest([...current].map(([uf, value]) => ({ uf, value })))
    .slice(0, GROWTH_STATES)
    .map(({ uf, value }) => ({ uf, value: money(value), previous: money(before.get(uf) ?? ZERO), changePercent: percent(value, before.get(uf) ?? ZERO) }));
}

export interface ErpOrderLine {
  readonly nunota: number;
  readonly productCode: number;
  readonly invoiceDay: string;
  readonly orderedQuantity: string;
  readonly deliveredQuantity: string;
  readonly unitNet: string;
  readonly closed: boolean;
}
export interface SentLine {
  readonly nunota: number;
  readonly productCode: number;
  readonly quantity: string;
  readonly unitNet: string;
}

export interface ExcludedItem {
  readonly nunota: number;
  readonly productCode: number;
  readonly invoiceDay: string;
  readonly quantity: string;
  readonly value: string;
}

/**
 * "Pedidos que saíram incompletos" of one month (the month of the order's first invoice). An item is missing when it was
 * removed from the order (the ERP's deletion record, product no longer on the order) or, on orders sent by the Force with
 * nothing pending, when less was invoiced than the quantity first sent. Each order and product counts once.
 */
export function incompleteOrders(
  lines: readonly ErpOrderLine[],
  excluded: readonly ExcludedItem[],
  sent: readonly SentLine[],
  month: string,
  discontinued: ReadonlySet<number>,
) {
  const inMonth = lines.filter((line) => line.invoiceDay.startsWith(month));
  const invoiced = new Set(inMonth.map((line) => line.nunota));
  const missing = new Map<string, { nunota: number; productCode: number; quantity: Decimal; value: Decimal }>();
  for (const item of excluded) {
    if (!item.invoiceDay.startsWith(month) || !invoiced.has(item.nunota)) continue;
    missing.set(`${item.nunota}/${item.productCode}`, { nunota: item.nunota, productCode: item.productCode, quantity: new Decimal(item.quantity), value: new Decimal(item.value) });
  }

  const open = new Set(inMonth.filter((line) => !line.closed).map((line) => line.nunota));
  const delivered = new Map<string, Decimal>();
  for (const line of inMonth) add(delivered, `${line.nunota}/${line.productCode}`, new Decimal(line.deliveredQuantity));
  const original = new Map<string, { nunota: number; productCode: number; quantity: Decimal; unitNet: Decimal }>();
  for (const line of sent) {
    if (!invoiced.has(line.nunota) || open.has(line.nunota)) continue;
    const key = `${line.nunota}/${line.productCode}`;
    const quantity = (original.get(key)?.quantity ?? ZERO).plus(line.quantity);
    original.set(key, { nunota: line.nunota, productCode: line.productCode, quantity, unitNet: new Decimal(line.unitNet) });
  }
  for (const [key, line] of original) {
    if (missing.has(key)) continue;
    const short = line.quantity.minus(delivered.get(key) ?? ZERO);
    if (short.gt(0)) missing.set(key, { nunota: line.nunota, productCode: line.productCode, quantity: short, value: short.times(line.unitNet) });
  }

  const byProduct = new Map<number, { orders: number; quantity: Decimal; value: Decimal }>();
  for (const item of missing.values()) {
    const product = byProduct.get(item.productCode) ?? { orders: 0, quantity: ZERO, value: ZERO };
    byProduct.set(item.productCode, { orders: product.orders + 1, quantity: product.quantity.plus(item.quantity), value: product.value.plus(item.value) });
  }
  const products = [...byProduct]
    .map(([productCode, p]) => ({ productCode, ...p }))
    .sort((a, b) => b.orders - a.orders || b.value.cmp(a.value) || a.productCode - b.productCode);
  const missingOrders = new Set([...missing.values()].map((item) => item.nunota)).size;
  return {
    invoicedOrders: invoiced.size,
    missingOrders,
    percent: invoiced.size === 0 ? null : new Decimal(missingOrders).times(100).div(invoiced.size).toFixed(1),
    value: money(sum(products.map((p) => p.value))),
    discontinuedValue: money(sum(products.filter((p) => discontinued.has(p.productCode)).map((p) => p.value))),
    products: products.map((p) => ({
      productCode: p.productCode,
      orders: p.orders,
      quantity: p.quantity.toString(),
      value: money(p.value),
      discontinued: discontinued.has(p.productCode),
    })),
  };
}

/** Share of the invoiced value held by the ten largest customers. */
export function customerDependency(invoices: readonly { readonly customerCode: number; readonly value: string }[], top = 10) {
  const byCustomer = new Map<number, Decimal>();
  for (const row of invoices) add(byCustomer, row.customerCode, new Decimal(row.value));
  const all = largest([...byCustomer].map(([customerCode, value]) => ({ customerCode, value })));
  const total = sum(all.map((c) => c.value));
  const first = all.slice(0, top);
  return {
    percent: total.gt(0) ? sum(first.map((c) => c.value)).times(100).div(total).toFixed(1) : null,
    total: money(total),
    customers: first.map((c) => ({ customerCode: c.customerCode, value: money(c.value), percent: total.gt(0) ? c.value.times(100).div(total).toFixed(1) : '0.0' })),
  };
}

export const DROPPED_HISTORY_MONTHS = 9;
export const DROPPED_RECENT_MONTHS = 3;
export const DROPPED_MIN_MONTHS = 4;

/**
 * Active customers (bought something in the recent months) that used to buy a product group often (four or more of the nine
 * months before) and did not buy it in any of the last three. `value`: what they used to buy of the group per month.
 */
export function droppedGroups(
  rows: readonly { readonly customerCode: number; readonly groupCode: number; readonly month: string; readonly value: string }[],
  recentMonths: ReadonlySet<string>,
  historyMonths: ReadonlySet<string>,
) {
  const active = new Set<number>();
  const pairs = new Map<string, { customerCode: number; groupCode: number; months: Set<string>; value: Decimal; recent: boolean }>();
  for (const row of rows) {
    const recent = recentMonths.has(row.month);
    if (!recent && !historyMonths.has(row.month)) continue;
    if (!new Decimal(row.value).gt(0)) continue;
    if (recent) active.add(row.customerCode);
    const key = `${row.customerCode}/${row.groupCode}`;
    let pair = pairs.get(key);
    if (pair === undefined) pairs.set(key, (pair = { customerCode: row.customerCode, groupCode: row.groupCode, months: new Set(), value: ZERO, recent: false }));
    if (recent) pair.recent = true;
    else {
      pair.months.add(row.month);
      pair.value = pair.value.plus(row.value);
    }
  }
  return largest(
    [...pairs.values()]
      .filter((pair) => !pair.recent && pair.months.size >= DROPPED_MIN_MONTHS && active.has(pair.customerCode))
      .map((pair) => ({ customerCode: pair.customerCode, groupCode: pair.groupCode, months: pair.months.size, value: pair.value.div(DROPPED_HISTORY_MONTHS) })),
  ).map((pair) => ({ ...pair, value: money(pair.value) }));
}

/**
 * "De onde vem o que falta para a meta". Each customer's value appears in one place only: an overdue customer with an open
 * order or an open quote is not counted again among those who should have bought.
 */
export function goalGap(input: {
  readonly goal: string;
  readonly invoiced: string;
  readonly openOrders: readonly { readonly customerCode: number; readonly value: string }[];
  readonly quotes: readonly { readonly customerCode: number; readonly value: string }[];
  readonly overdue: readonly { readonly customerCode: number; readonly value: string }[];
}) {
  const total = (items: readonly { readonly value: string }[]) => sum(items.map((item) => new Decimal(item.value)));
  const counted = new Set([...input.openOrders, ...input.quotes].map((item) => item.customerCode));
  const overdue = input.overdue.filter((item) => !counted.has(item.customerCode));
  return {
    missing: money(Decimal.max(new Decimal(input.goal).minus(input.invoiced), 0)),
    openOrders: money(total(input.openOrders)),
    quotes: money(total(input.quotes)),
    overdueCustomers: money(total(overdue)),
    overdueCount: overdue.length,
    overdue,
  };
}
